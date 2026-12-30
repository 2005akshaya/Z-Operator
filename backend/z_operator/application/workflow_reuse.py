"""B5 Domain Services: Workflow DAG Validation, Sanitized Recording Events, Discovery & Skill Pinning.

Non-negotiable safety invariants:
- Workflow graphs are bounded acyclic DAGs (<=100 nodes, <=300 edges, typed branches only, no scripts/loops).
- Validation, publishing, cloning, template instantiation, recording conversion, and discovery acceptance
  NEVER launch execution or grant site permissions.
- Recording & discovery intake strictly enforce active, unexpired consent; withdrawal stops intake immediately.
- Recording events exclude secret fields, raw input values, and unrelated browsing origins.
- Approved skill versions are immutable, require prior read-only synthetic tests + exact digest match,
  and run_skill_uses records the exact approved version pinned to any run that uses it.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.api.security import canonical_json_sha256

MAX_GRAPH_NODES = 100
MAX_GRAPH_EDGES = 300

ALLOWED_WORKFLOW_ACTION_KINDS: frozenset[str] = frozenset(
    {
        "navigate",
        "observe",
        "scroll",
        "click",
        "type",
        "select",
        "read",
        "extract",
        "wait",
        "screenshot",
        "download",
        "auth_handoff",
        "submit",
        "checkpoint",
        "verify",
        "report",
        "branch",
    }
)

ALLOWED_BRANCH_OPS: frozenset[str] = frozenset({"eq", "ne", "exists", "in"})
ALLOWED_FIELD_TYPES: frozenset[str] = frozenset({"string", "integer", "decimal", "boolean", "date", "datetime"})

_SECRET_FIELD_RE = re.compile(
    r"(password|passwd|pwd|secret|token|otp|cvv|cvc|ssn|api[_-]?key|cookie|authorization|bearer|pin|credit[_-]?card)",
    re.IGNORECASE,
)
_PLACEHOLDER_RE = re.compile(r"^\{\{[a-zA-Z0-9_.-]+\}\}$")


@dataclass(frozen=True)
class GraphValidationResult:
    valid: bool
    errors: list[str]
    warnings: list[str]
    digest: bytes | None


def _has_cycle(adj: dict[str, list[str]]) -> bool:
    state: dict[str, int] = {k: 0 for k in adj}

    def dfs(node: str) -> bool:
        state[node] = 1
        for nxt in adj.get(node, []):
            st = state.get(nxt, 0)
            if st == 1:
                return True
            if st == 0 and dfs(nxt):
                return True
        state[node] = 2
        return False

    for k in adj:
        if state[k] == 0 and dfs(k):
            return True
    return False


_FIELD_KEY_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]*$")


def normalize_workflow_field_schema(schema: dict[str, Any] | None) -> dict[str, Any]:
    """Preserve workflow schema metadata while mechanically defaulting omitted field `label` to `key`."""
    if not isinstance(schema, dict):
        return {"fields": []}
    raw_fields = schema.get("fields")
    if not isinstance(raw_fields, list):
        return dict(schema)
    normalized_fields: list[Any] = []
    for f in raw_fields:
        if not isinstance(f, dict):
            normalized_fields.append(f)
            continue
        entry = dict(f)
        key = str(entry.get("key", "")).strip()
        raw_label = entry.get("label")
        if key and (not isinstance(raw_label, str) or not raw_label.strip()):
            entry["label"] = key[:120]
        if "required" not in entry:
            entry["required"] = True
        if "type" not in entry or not str(entry.get("type", "")).strip():
            entry["type"] = "string"
        normalized_fields.append(entry)
    return {**schema, "fields": normalized_fields}


def _validate_field_schema(schema: dict[str, Any], label: str) -> list[str]:
    errs: list[str] = []
    if not isinstance(schema, dict):
        return [f"{label} must be a JSON object."]
    fields = schema.get("fields", [])
    if not isinstance(fields, list):
        return [f"{label}.fields must be a list."]
    seen: set[str] = set()
    for idx, f in enumerate(fields):
        if not isinstance(f, dict):
            errs.append(f"{label}.fields[{idx}] must be an object.")
            continue
        key = str(f.get("key", "")).strip()
        ftype = str(f.get("type", "string")).strip()
        if not key:
            errs.append(f"{label}.fields[{idx}].key is required.")
        elif len(key) > 64 or not _FIELD_KEY_RE.match(key):
            errs.append(f"{label}.fields[{idx}].key '{key}' must match ^[a-zA-Z][a-zA-Z0-9_]*$ (max 64 chars).")
        elif key in seen:
            errs.append(f"{label}.fields has duplicate key '{key}'.")
        else:
            seen.add(key)
        if "label" in f and f["label"] is not None:
            if not isinstance(f["label"], str) or not (1 <= len(f["label"].strip()) <= 120):
                errs.append(f"{label}.fields[{idx}].label must be 1..120 characters when provided.")
        if ftype not in ALLOWED_FIELD_TYPES:
            errs.append(f"{label}.fields[{idx}] has unsupported type '{ftype}'.")
    return errs


def validate_workflow_graph(
    conn: Connection,
    *,
    workspace_id: UUID,
    graph: dict[str, Any],
    input_schema: dict[str, Any],
    output_schema: dict[str, Any],
) -> GraphValidationResult:
    """Deterministically validate a workflow DAG, typed branches, I/O schemas, and permitted site scopes."""
    errors: list[str] = []
    warnings: list[str] = []

    if not isinstance(graph, dict):
        return GraphValidationResult(False, ["graph must be a JSON object."], warnings, None)

    nodes = graph.get("nodes")
    if not isinstance(nodes, list) or len(nodes) == 0:
        errors.append("graph.nodes must be a non-empty list.")
        return GraphValidationResult(False, errors, warnings, None)
    if len(nodes) > MAX_GRAPH_NODES:
        errors.append(f"graph.nodes exceeds maximum bounded size ({MAX_GRAPH_NODES}).")

    edges = graph.get("edges", [])
    if not isinstance(edges, list):
        errors.append("graph.edges must be a list when provided.")
        edges = []

    seen_keys: set[str] = set()
    adj: dict[str, list[str]] = {}
    referenced_site_ids: set[str] = set()
    total_edges = 0

    for idx, node in enumerate(nodes):
        if not isinstance(node, dict):
            errors.append(f"graph.nodes[{idx}] must be an object.")
            continue
        key = str(node.get("key", "")).strip()
        kind = str(node.get("kind", "")).strip()
        if not key:
            errors.append(f"graph.nodes[{idx}].key is required.")
            continue
        if key in seen_keys:
            errors.append(f"Duplicate node key '{key}'.")
        seen_keys.add(key)
        adj.setdefault(key, [])

        if kind not in ALLOWED_WORKFLOW_ACTION_KINDS:
            errors.append(f"Node '{key}' uses disallowed action kind '{kind}'.")

        site_id = node.get("site_id")
        if site_id is not None:
            try:
                referenced_site_ids.add(str(UUID(str(site_id))))
            except ValueError:
                errors.append(f"Node '{key}' has invalid site_id '{site_id}'.")

        # Validate depends_on edges
        deps = node.get("depends_on", [])
        if not isinstance(deps, list):
            errors.append(f"Node '{key}'.depends_on must be a list.")
            deps = []
        for dep in deps:
            dkey = str(dep)
            if dkey == key:
                errors.append(f"Node '{key}' cannot depend on itself.")
            adj.setdefault(dkey, []).append(key)
            total_edges += 1

        # Validate typed branches if present
        branches = node.get("branches")
        if branches is not None:
            if not isinstance(branches, list) or len(branches) == 0:
                errors.append(f"Node '{key}'.branches must be a non-empty list.")
            else:
                for b_idx, br in enumerate(branches):
                    if not isinstance(br, dict):
                        errors.append(f"Node '{key}'.branches[{b_idx}] must be an object.")
                        continue
                    op = str(br.get("op", ""))
                    target_node = str(br.get("target", "")).strip()
                    if op not in ALLOWED_BRANCH_OPS:
                        errors.append(f"Node '{key}'.branches[{b_idx}] has unsupported branch op '{op}'.")
                    if not target_node:
                        errors.append(f"Node '{key}'.branches[{b_idx}].target is required.")
                    else:
                        if target_node == key:
                            errors.append(f"Node '{key}' branch cannot self-loop.")
                        adj[key].append(target_node)
                        total_edges += 1

    # Explicit edge list validation
    for e_idx, edge in enumerate(edges):
        if not isinstance(edge, dict):
            errors.append(f"graph.edges[{e_idx}] must be an object.")
            continue
        src = str(edge.get("from", "")).strip()
        dst = str(edge.get("to", "")).strip()
        if src not in seen_keys or dst not in seen_keys:
            errors.append(f"graph.edges[{e_idx}] references unknown node ('{src}' -> '{dst}').")
        elif src == dst:
            errors.append(f"graph.edges[{e_idx}] cannot self-loop on '{src}'.")
        else:
            adj[src].append(dst)
            total_edges += 1

    # Ensure all depends_on and branch targets exist in seen_keys
    for src, dsts in adj.items():
        if src not in seen_keys:
            errors.append(f"Unknown dependency node '{src}'.")
        for dst in dsts:
            if dst not in seen_keys:
                errors.append(f"Node '{src}' references unknown target node '{dst}'.")

    if total_edges > MAX_GRAPH_EDGES:
        errors.append(f"Graph exceeds maximum bounded edge count ({MAX_GRAPH_EDGES}).")

    if not errors and _has_cycle(adj):
        errors.append("Workflow graph contains a cycle; unbounded loops are forbidden.")

    errors.extend(_validate_field_schema(input_schema, "input_schema"))
    errors.extend(_validate_field_schema(output_schema, "output_schema"))

    # Verify all referenced site_ids exist and are enabled in zo.site_scopes
    if referenced_site_ids:
        rows = (
            conn.execute(
                text("SELECT id FROM zo.site_scopes WHERE workspace_id = :ws AND id = ANY(:sids) AND enabled = true"),
                {"ws": str(workspace_id), "sids": sorted(referenced_site_ids)},
            )
            .scalars()
            .all()
        )
        enabled_ids = {str(r) for r in rows}
        missing_sites = sorted(referenced_site_ids - enabled_ids)
        if missing_sites:
            errors.append(f"Graph references unpermitted or disabled site scope(s): {', '.join(missing_sites)}.")

    if errors:
        return GraphValidationResult(False, errors, warnings, None)

    digest = canonical_json_sha256({"graph": graph, "input_schema": input_schema, "output_schema": output_schema})
    return GraphValidationResult(True, [], warnings, digest)


def require_active_consent(
    conn: Connection,
    *,
    workspace_id: UUID,
    member_id: UUID,
    kind: str,
    consent_id: UUID | None = None,
) -> datetime:
    """Verify the member has an active, unexpired latest consent grant of `kind` (never withdrawn)."""
    now_utc = datetime.now(UTC)
    if consent_id is not None:
        c = (
            conn.execute(
                text(
                    "SELECT id, decision, created_at, expires_at FROM zo.consents "
                    "WHERE workspace_id = :ws AND id = :cid AND member_id = :mid AND kind = :k"
                ),
                {"ws": str(workspace_id), "cid": str(consent_id), "mid": str(member_id), "k": kind},
            )
            .mappings()
            .first()
        )
        if c is None or c["decision"] != "grant":
            raise ApiProblem(
                status=403,
                code="CONSENT_REQUIRED",
                title=f"Active {kind} consent required",
                detail=f"An explicit active '{kind}' consent grant owned by the member is required.",
            )
        if c["expires_at"] is not None and c["expires_at"] <= now_utc:
            raise ApiProblem(
                status=403,
                code="CONSENT_EXPIRED",
                title=f"{kind.capitalize()} consent expired",
                detail=f"Referenced '{kind}' consent has expired.",
            )

    latest = (
        conn.execute(
            text(
                "SELECT decision, created_at, expires_at FROM zo.consents "
                "WHERE workspace_id = :ws AND member_id = :mid AND kind = :k "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"ws": str(workspace_id), "mid": str(member_id), "k": kind},
        )
        .mappings()
        .first()
    )
    if latest is None or latest["decision"] != "grant" or (latest["expires_at"] is not None and latest["expires_at"] <= now_utc):
        raise ApiProblem(
            status=403,
            code="CONSENT_WITHDRAWN",
            title=f"{kind.capitalize()} consent withdrawn or inactive",
            detail=f"Operation blocked because '{kind}' consent is not currently granted.",
        )
    created: datetime = latest["created_at"]
    return created


def ingest_sanitized_recording_event(
    conn: Connection,
    *,
    workspace_id: UUID,
    recording_id: UUID,
    seq: int,
    action_kind: str,
    target: dict[str, Any],
    value_placeholder: str | None = None,
    origin: str | None = None,
    device_id: UUID | None = None,
    device_owner_id: UUID | None = None,
) -> UUID:
    """Validate & persist a sanitized recording event (synthetic in B5; MV3 capture in R2).

    Enforces: active recording status, active unexpired recording consent, permitted site origin,
    monotonic sequence, exclusion of secret fields, and no raw input values.
    """
    rec = (
        conn.execute(
            text(
                "SELECT r.id, r.owner_id, r.device_id, r.consent_at, r.site_id, r.status, s.enabled, s.origin AS site_origin "
                "FROM zo.recordings r "
                "JOIN zo.site_scopes s ON s.workspace_id = r.workspace_id AND s.id = r.site_id "
                "WHERE r.workspace_id = :ws AND r.id = :rid FOR UPDATE OF r"
            ),
            {"ws": str(workspace_id), "rid": str(recording_id)},
        )
        .mappings()
        .first()
    )
    if rec is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Recording not found", detail="Recording not found.")
    if rec["status"] != "recording":
        raise ApiProblem(
            status=409, code="RECORDING_CLOSED", title="Recording not active", detail="Cannot ingest events into a stopped or discarded recording."
        )

    # Stop intake immediately if recording consent was withdrawn
    grant_at = require_active_consent(conn, workspace_id=workspace_id, member_id=rec["owner_id"], kind="recording")
    if device_id is not None and (
        device_id != rec["device_id"] or device_owner_id != rec["owner_id"]
        or not origin or not rec["enabled"] or rec["consent_at"] != grant_at
    ):
        raise ApiProblem(status=403, code="SCOPE_DENIED", title="Recording binding is no longer valid",
                         detail="Check the paired device, recording consent and permitted site.")

    # Reject unrelated browsing origins
    if origin is not None and origin.rstrip("/") != str(rec["site_origin"]).rstrip("/"):
        raise ApiProblem(
            status=403,
            code="SITE_SCOPE_VIOLATION",
            title="Unrelated browsing origin excluded",
            detail="Recording event origin does not match the permitted site scope.",
        )

    if action_kind not in ALLOWED_WORKFLOW_ACTION_KINDS:
        raise ApiProblem(
            status=422, code="VALIDATION_FAILED", title="Unsupported action kind", detail=f"Action kind '{action_kind}' is not permitted."
        )

    # Exclude secret fields & raw input values
    target_str = json.dumps(target, sort_keys=True)
    if _SECRET_FIELD_RE.search(target_str) or target.get("input_type") == "password":
        raise ApiProblem(
            status=422,
            code="SECRET_FIELD_EXCLUDED",
            title="Secret field excluded from recording",
            detail="Password, token, OTP, and secret fields must never be recorded.",
        )
    if "raw_value" in target or "value" in target:
        raise ApiProblem(
            status=422,
            code="RAW_VALUE_EXCLUDED",
            title="Raw input value excluded",
            detail="Raw typed input values are forbidden; use parameterized value_placeholder instead.",
        )
    if value_placeholder is not None and not _PLACEHOLDER_RE.match(value_placeholder):
        raise ApiProblem(
            status=422,
            code="RAW_VALUE_EXCLUDED",
            title="Invalid value placeholder",
            detail="value_placeholder must be a parameterized token like '{{input.field_name}}'.",
        )

    last_seq = int(
        conn.execute(
            text("SELECT COALESCE(MAX(seq), 0) FROM zo.recording_events WHERE workspace_id = :ws AND recording_id = :rid"),
            {"ws": str(workspace_id), "rid": str(recording_id)},
        ).scalar_one()
    )
    if seq <= last_seq:
        raise ApiProblem(status=409, code="OUT_OF_ORDER_SEQ", title="Non-monotonic sequence", detail=f"Expected seq > {last_seq}.")

    row = (
        conn.execute(
            text(
                "INSERT INTO zo.recording_events "
                "(workspace_id, recording_id, seq, action_kind, target, value_placeholder, occurred_at) "
                "VALUES (:ws, :rid, :seq, :ak, CAST(:tgt AS jsonb), :vp, now()) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(recording_id),
                "seq": seq,
                "ak": action_kind,
                "tgt": json.dumps(target),
                "vp": value_placeholder,
            },
        )
        .mappings()
        .one()
    )
    return UUID(str(row["id"]))


def ingest_discovery_signal_and_propose(
    conn: Connection,
    *,
    workspace_id: UUID,
    member_id: UUID,
    site_id: UUID,
    consent_id: UUID,
    signal: dict[str, Any],
    min_repetitions: int = 3,
) -> tuple[UUID, UUID | None]:
    """Record a minimized consented discovery signal and deterministically generate a candidate when repeated."""
    require_active_consent(conn, workspace_id=workspace_id, member_id=member_id, kind="discovery", consent_id=consent_id)
    site_ok = (
        conn.execute(
            text("SELECT id, label FROM zo.site_scopes WHERE workspace_id = :ws AND id = :sid AND enabled = true"),
            {"ws": str(workspace_id), "sid": str(site_id)},
        )
        .mappings()
        .first()
    )
    if site_ok is None:
        raise ApiProblem(
            status=403, code="SITE_SCOPE_VIOLATION", title="Site not permitted", detail="Discovery signal site is not enabled in workspace."
        )

    sig_str = json.dumps(signal, sort_keys=True)
    if _SECRET_FIELD_RE.search(sig_str):
        raise ApiProblem(
            status=422,
            code="SECRET_FIELD_EXCLUDED",
            title="Secret field excluded",
            detail="Minimized discovery signals cannot contain secret fields.",
        )

    now_utc = datetime.now(UTC)
    srow = (
        conn.execute(
            text(
                "INSERT INTO zo.discovery_signals "
                "(workspace_id, member_id, site_id, consent_id, signal, observed_at, expires_at) "
                "VALUES (:ws, :mid, :sid, :cid, CAST(:sig AS jsonb), :obs, :exp) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "mid": str(member_id),
                "sid": str(site_id),
                "cid": str(consent_id),
                "sig": json.dumps(signal),
                "obs": now_utc,
                "exp": now_utc + timedelta(days=14),
            },
        )
        .mappings()
        .one()
    )
    sig_id = UUID(str(srow["id"]))

    pattern_key = str(signal.get("pattern_key", "")).strip()
    if not pattern_key:
        return sig_id, None

    rep_count = int(
        conn.execute(
            text(
                "SELECT COUNT(*) FROM zo.discovery_signals "
                "WHERE workspace_id = :ws AND member_id = :mid AND site_id = :sid "
                "AND signal->>'pattern_key' = :pk AND expires_at > now()"
            ),
            {"ws": str(workspace_id), "mid": str(member_id), "sid": str(site_id), "pk": pattern_key},
        ).scalar_one()
    )
    if rep_count < min_repetitions:
        return sig_id, None

    # Deduplicate active candidate for same pattern_key
    existing = conn.execute(
        text(
            "SELECT id FROM zo.discovery_candidates "
            "WHERE workspace_id = :ws AND member_id = :mid AND status = 'new' "
            "AND proposal->>'pattern_key' = :pk LIMIT 1"
        ),
        {"ws": str(workspace_id), "mid": str(member_id), "pk": pattern_key},
    ).scalar_one_or_none()
    if existing is not None:
        return sig_id, UUID(str(existing))

    steps = signal.get("steps") or [
        {"key": "observe_1", "kind": "observe", "title": f"Observe {site_ok['label']}", "site_id": str(site_id), "depends_on": []},
        {"key": "extract_1", "kind": "extract", "title": "Extract repeated sequence", "site_id": str(site_id), "depends_on": ["observe_1"]},
    ]
    proposal = {
        "pattern_key": pattern_key,
        "site_id": str(site_id),
        "graph": {"schema_version": 1, "nodes": steps},
        "input_schema": {"fields": []},
        "output_schema": {"fields": []},
    }
    cand = (
        conn.execute(
            text(
                "INSERT INTO zo.discovery_candidates "
                "(workspace_id, member_id, signal_id, title, rationale, proposal, status, revision) "
                "VALUES (:ws, :mid, :sid, :ttl, :rat, CAST(:prop AS jsonb), 'new', 1) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "mid": str(member_id),
                "sid": str(sig_id),
                "ttl": str(signal.get("title") or f"Repeated workflow on {site_ok['label']}")[:160],
                "rat": f"Observed {rep_count} consented minimized repetitions of '{pattern_key}' on {site_ok['label']}.",
                "prop": json.dumps(proposal),
            },
        )
        .mappings()
        .one()
    )
    return sig_id, UUID(str(cand["id"]))


def record_run_skill_use(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    skill_version_id: UUID,
    reason: str,
    step_id: UUID | None = None,
) -> UUID:
    """Pin an approved active skill version to a run that uses it (rejects draft/retired/disabled skills)."""
    sv = (
        conn.execute(
            text(
                "SELECT sv.id, sv.status AS sv_status, s.status AS skill_status "
                "FROM zo.skill_versions sv "
                "JOIN zo.skills s ON s.workspace_id = sv.workspace_id AND s.id = sv.skill_id "
                "WHERE sv.workspace_id = :ws AND sv.id = :svid"
            ),
            {"ws": str(workspace_id), "svid": str(skill_version_id)},
        )
        .mappings()
        .first()
    )
    if sv is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Skill version not found", detail="Skill version not found.")
    if sv["skill_status"] != "active" or sv["sv_status"] != "approved":
        raise ApiProblem(
            status=409,
            code="SKILL_NOT_ACTIVE",
            title="Skill version cannot be used",
            detail="Only approved versions of active skills can be pinned to a run.",
        )
    row = (
        conn.execute(
            text(
                "INSERT INTO zo.run_skill_uses (workspace_id, run_id, skill_version_id, step_id, reason) "
                "VALUES (:ws, :rid, :svid, :sid, :rsn) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(run_id),
                "svid": str(skill_version_id),
                "sid": str(step_id) if step_id else None,
                "rsn": reason,
            },
        )
        .mappings()
        .one()
    )
    return UUID(str(row["id"]))
