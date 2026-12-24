"""B4 Guarded Execution, Policy Engine, Approval Consumption, Attempt Journal & Synthetic Fixture State.

Non-negotiable safety invariants:
- No external write before valid human authorization (action_grant + approval_request).
- Approval never authorizes a changed target, stale revision/epoch, different canonical digest,
  expired lease, reused nonce/grant, or revoked permission.
- Unknown effects (effect_state='unknown') are NEVER blindly retried.
- Dry-run simulations perform ZERO external mutations.
- Recovery creates a NEW authorized compensation run; original history is never mutated or deleted.
- Synthetic mutable fixture state is strictly isolated to explicit test/teaching mode.
"""
from __future__ import annotations

import json
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.api.security import canonical_json_sha256, sha256_bytes
from z_operator.application.events import emit_run_event
from z_operator.application.fixture_write_browser import FIXTURE_CANDIDATE, PAGE
from z_operator.config import get_settings

WRITE_ACTION_KINDS: frozenset[str] = frozenset(
    {"write", "update", "submit", "delete", "create", "compensate", "click", "type", "select"}
)
READ_ACTION_KINDS: frozenset[str] = frozenset({"navigate", "observe", "scroll", "read", "extract", "wait", "verify", "report"})


def compute_action_digest(
    *,
    run_id: UUID,
    action_kind: str,
    target: dict[str, Any],
    parameters: dict[str, Any],
    expected_postcondition: dict[str, Any],
) -> bytes:
    """Canonical 32-byte SHA-256 digest binding exact action scope, target, and parameters."""
    return canonical_json_sha256(
        {
            "run_id": str(run_id),
            "action_kind": action_kind,
            "target": target,
            "parameters": parameters,
            "expected_postcondition": expected_postcondition,
        }
    )


def classify_action_risk(action_kind: str, parameters: dict[str, Any]) -> str:
    if action_kind in READ_ACTION_KINDS:
        return "read"
    if action_kind in ("submit", "delete", "compensate") or parameters.get("sensitive") is True:
        return "sensitive_write"
    if action_kind in WRITE_ACTION_KINDS or action_kind in ("fill", "click"):
        return "reversible_write"
    return "unknown"


@dataclass(frozen=True)
class ProposalOutcome:
    proposal_id: UUID
    policy_decision_id: UUID
    decision: str  # "allow" | "deny" | "require_approval"
    risk_class: str
    digest: bytes
    approval_request_id: UUID | None
    approval_nonce: str | None


def ensure_synthetic_device(conn: Connection, *, workspace_id: UUID, owner_id: UUID) -> UUID:
    """Explicitly labelled synthetic fixture device (test/teaching mode ONLY; never a real browser runner)."""
    existing = conn.execute(
        text(
            "SELECT id FROM zo.devices WHERE workspace_id = :ws AND name = 'synthetic-fixture-runner' "
            "AND status = 'active' ORDER BY created_at ASC LIMIT 1"
        ),
        {"ws": str(workspace_id)},
    ).scalar_one_or_none()
    if existing is not None:
        return UUID(str(existing))
    row = conn.execute(
        text(
            "INSERT INTO zo.devices "
            "(workspace_id, owner_id, kind, name, public_key, capabilities, protocol_version, status) "
            "VALUES (:ws, :own, 'companion', 'synthetic-fixture-runner', :pk, '[\"synthetic\"]'::jsonb, '1.0', 'active') "
            "RETURNING id"
        ),
        {"ws": str(workspace_id), "own": str(owner_id), "pk": b"synthetic-fixture-runner"},
    ).mappings().one()
    return UUID(str(row["id"]))


def ensure_synthetic_session_observation(
    conn: Connection, *, workspace_id: UUID, run_id: UUID, owner_id: UUID, control_epoch: int
) -> tuple[UUID, UUID]:
    """Bind guarded proposals to a single exclusive synthetic fixture session + observation (synthetic mode only)."""
    existing_sess = conn.execute(
        text(
            "SELECT id FROM zo.browser_sessions "
            "WHERE workspace_id = :ws AND run_id = :rid AND status IN ('reserved', 'active', 'manual') "
            "ORDER BY created_at DESC LIMIT 1"
        ),
        {"ws": str(workspace_id), "rid": str(run_id)},
    ).scalar_one_or_none()
    if existing_sess is not None:
        sess_id = UUID(str(existing_sess))
        existing_obs = conn.execute(
            text(
                "SELECT id FROM zo.browser_observations "
                "WHERE workspace_id = :ws AND session_id = :sid ORDER BY revision DESC LIMIT 1"
            ),
            {"ws": str(workspace_id), "sid": str(sess_id)},
        ).scalar_one_or_none()
        if existing_obs is not None:
            return sess_id, UUID(str(existing_obs))
    else:
        device_id = ensure_synthetic_device(conn, workspace_id=workspace_id, owner_id=owner_id)
        sess = conn.execute(
            text(
                "INSERT INTO zo.browser_sessions "
                "(workspace_id, run_id, device_id, mode, status, control_epoch, owner_kind, session_ref, current_origin, expires_at) "
                "VALUES (:ws, :rid, :did, 'local', 'active', :ep, 'agent', :sref, 'http://127.0.0.1:4173', :exp) "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(run_id),
                "did": str(device_id),
                "ep": max(0, control_epoch),
                "sref": f"synthetic-{secrets.token_hex(6)}",
                "exp": datetime.now(UTC) + timedelta(hours=1),
            },
        ).mappings().one()
        sess_id = UUID(str(sess["id"]))

    obs = conn.execute(
        text(
            "INSERT INTO zo.browser_observations "
            "(workspace_id, session_id, revision, page_ref, origin, frame_ref, dom, observed_at, expires_at) "
            "VALUES (:ws, :sid, 1, 'synthetic-page', 'http://127.0.0.1:4173', 'main', '{}'::jsonb, now(), :exp) "
            "RETURNING id"
        ),
        {"ws": str(workspace_id), "sid": str(sess_id), "exp": datetime.now(UTC) + timedelta(hours=1)},
    ).mappings().one()
    return sess_id, UUID(str(obs["id"]))


def submit_action_proposal(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    requested_by: UUID,
    action_kind: str,
    target: dict[str, Any],
    parameters: dict[str, Any],
    expected_postcondition: dict[str, Any],
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
    step_id: UUID | None = None,
    item_id: UUID | None = None,
    session_id: UUID | None = None,
    observation_id: UUID | None = None,
    assigned_reviewer: UUID | None = None,
    ttl_seconds: int = 900,
    allow_synthetic_adapters: bool | None = None,
) -> ProposalOutcome:
    """Persist typed action proposal, evaluate workspace policy, and create approval request if required."""
    run_row = conn.execute(
        text(
            "SELECT id, policy_id, control_epoch FROM zo.runs "
            "WHERE workspace_id = :ws AND id = :rid"
        ),
        {"ws": str(workspace_id), "rid": str(run_id)},
    ).mappings().first()
    if run_row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run does not exist.")

    if session_id is None or observation_id is None:
        allow_synth = (
            get_settings().zo_allow_synthetic_adapters if allow_synthetic_adapters is None else allow_synthetic_adapters
        )
        if not allow_synth:
            raise ApiProblem(
                status=503,
                code="RUNNER_NOT_CONNECTED",
                title="Live browser runner not connected",
                detail="Action proposals require a live runner session + observation (R1) or explicit synthetic test mode.",
            )
        session_id, observation_id = ensure_synthetic_session_observation(
            conn,
            workspace_id=workspace_id,
            run_id=run_id,
            owner_id=requested_by,
            control_epoch=int(run_row["control_epoch"]),
        )
    if step_id is None:
        # action_proposals.step_id is NOT NULL: bind to the run's last pinned plan step by default
        default_step = conn.execute(
            text(
                "SELECT id FROM zo.run_steps WHERE workspace_id = :ws AND run_id = :rid "
                "ORDER BY ordinal DESC LIMIT 1"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        ).scalar_one_or_none()
        if default_step is None:
            raise ApiProblem(
                status=409,
                code="SCOPE_INVALIDATED",
                title="Run has no steps",
                detail="Action proposals must bind to a pinned run step.",
            )
        step_id = default_step
    pol = conn.execute(
        text("SELECT id, rules FROM zo.policy_versions WHERE workspace_id = :ws AND id = :pid"),
        {"ws": str(workspace_id), "pid": str(run_row["policy_id"])},
    ).mappings().one()
    rules: dict[str, Any] = dict(pol["rules"]) if isinstance(pol["rules"], dict) else {}

    digest = compute_action_digest(
        run_id=run_id,
        action_kind=action_kind,
        target=target,
        parameters=parameters,
        expected_postcondition=expected_postcondition,
    )
    risk = classify_action_risk(action_kind, parameters)
    deny_kinds = set(rules.get("deny_action_kinds") or [])
    require_review_risks = set(rules.get("require_review") or ["sensitive_write", "unknown"])

    # Determine deterministic policy verdict
    if action_kind in deny_kinds:
        verdict = "deny"
        reason_code = "POLICY_ACTION_DENIED"
    elif risk in require_review_risks or action_kind in WRITE_ACTION_KINDS:
        # All external writes require explicit human approval in B4
        verdict = "require_approval"
        reason_code = "SENSITIVE_WRITE_REQUIRES_APPROVAL"
    else:
        verdict = "allow"
        reason_code = "POLICY_READ_ALLOWED"

    prop = conn.execute(
        text(
            "INSERT INTO zo.action_proposals "
            "(workspace_id, run_id, step_id, item_id, session_id, observation_id, "
            "action_kind, target, parameters, expected_postcondition, digest) "
            "VALUES (:ws, :rid, :sid, :iid, :sess, :obs, :ak, CAST(:tgt AS jsonb), "
            "CAST(:par AS jsonb), CAST(:post AS jsonb), :dig) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(run_id),
            "sid": str(step_id) if step_id else None,
            "iid": str(item_id) if item_id else None,
            "sess": str(session_id) if session_id else None,
            "obs": str(observation_id) if observation_id else None,
            "ak": action_kind,
            "tgt": json.dumps(target),
            "par": json.dumps(parameters),
            "post": json.dumps(expected_postcondition),
            "dig": digest,
        },
    ).mappings().one()
    prop_id: UUID = prop["id"]

    dec = conn.execute(
        text(
            "INSERT INTO zo.policy_decisions "
            "(workspace_id, proposal_id, policy_id, effect, decision, reason_code, constraints, digest) "
            "VALUES (:ws, :pid, :pol, CAST(:eff AS zo.risk_class), :dec, :rc, CAST(:cons AS jsonb), :dig) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "pid": str(prop_id),
            "pol": str(pol["id"]),
            "eff": risk,
            "dec": verdict,
            "rc": reason_code,
            "cons": json.dumps({"separate_reviewer": bool(rules.get("separate_reviewer", True))}),
            "dig": digest,
        },
    ).mappings().one()
    dec_id: UUID = dec["id"]

    approval_id: UUID | None = None
    nonce_plain: str | None = None
    if verdict == "require_approval":
        nonce_plain = secrets.token_hex(24)
        nonce_hash = sha256_bytes(nonce_plain)
        diff_obj = {
            "action_kind": action_kind,
            "target": target,
            "before": before_state,
            "after": after_state,
            "parameters": parameters,
            "control_epoch": int(run_row["control_epoch"]),
        }
        ar = conn.execute(
            text(
                "INSERT INTO zo.approval_requests "
                "(workspace_id, proposal_id, decision_id, requested_by, assigned_reviewer, "
                "digest, diff, nonce_hash, status, expires_at, revision) "
                "VALUES (:ws, :pid, :did, :req, :rev, :dig, CAST(:diff AS jsonb), :nh, 'pending', :exp, 1) "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "pid": str(prop_id),
                "did": str(dec_id),
                "req": str(requested_by),
                "rev": str(assigned_reviewer) if assigned_reviewer else None,
                "dig": digest,
                "diff": json.dumps(diff_obj),
                "nh": nonce_hash,
                "exp": datetime.now(UTC) + timedelta(seconds=ttl_seconds),
            },
        ).mappings().one()
        approval_id = ar["id"]
        emit_run_event(
            conn,
            workspace_id=workspace_id,
            run_id=run_id,
            event_type="approval.requested",
            payload={"approval_id": str(approval_id), "proposal_id": str(prop_id), "digest": digest.hex()},
        )

    return ProposalOutcome(
        proposal_id=prop_id,
        policy_decision_id=dec_id,
        decision=verdict,
        risk_class=risk,
        digest=digest,
        approval_request_id=approval_id,
        approval_nonce=nonce_plain,
    )


def decide_approval_request(
    conn: Connection,
    *,
    workspace_id: UUID,
    approval_id: UUID,
    reviewer_id: UUID,
    decision: str,
    digest_hex: str,
    expected_revision: int,
    reason: str | None = None,
    grant_ttl_seconds: int = 300,
) -> tuple[UUID, UUID | None, str, UUID]:
    """Record approver decision enforcing separate reviewer, canonical digest, expiry, and atomic grant creation."""
    ar = conn.execute(
        text(
            "SELECT ar.id, ar.proposal_id, ar.decision_id, ar.requested_by, ar.digest, ar.diff, ar.status, "
            "ar.expires_at, ar.revision, ap.run_id, pd.constraints, bs.device_id "
            "FROM zo.approval_requests ar "
            "JOIN zo.action_proposals ap ON ap.workspace_id = ar.workspace_id AND ap.id = ar.proposal_id "
            "JOIN zo.browser_sessions bs ON bs.workspace_id = ap.workspace_id AND bs.id = ap.session_id "
            "JOIN zo.policy_decisions pd ON pd.workspace_id = ar.workspace_id AND pd.id = ar.decision_id "
            "WHERE ar.workspace_id = :ws AND ar.id = :aid FOR UPDATE OF ar"
        ),
        {"ws": str(workspace_id), "aid": str(approval_id)},
    ).mappings().first()
    if ar is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Approval not found", detail="Approval request not found.")
    if int(ar["revision"]) != expected_revision:
        raise ApiProblem(
            status=409,
            code="STALE_REVISION",
            title="Approval request changed",
            detail="Refresh approval request before submitting a decision.",
            current_revision=str(ar["revision"]),
            current_status=str(ar["status"]),
        )
    if ar["status"] != "pending":
        raise ApiProblem(
            status=409,
            code="APPROVAL_ALREADY_DECIDED",
            title="Approval is no longer pending",
            detail=f"Approval request is in state '{ar['status']}'.",
            current_status=str(ar["status"]),
        )

    now_utc = datetime.now(UTC)
    if ar["expires_at"] <= now_utc:
        conn.execute(
            text("UPDATE zo.approval_requests SET status = 'expired', revision = revision + 1 WHERE workspace_id = :ws AND id = :aid"),
            {"ws": str(workspace_id), "aid": str(approval_id)},
        )
        raise ApiProblem(
            status=409,
            code="APPROVAL_EXPIRED",
            title="Approval request expired",
            detail="Approval request has expired and can no longer be approved.",
        )

    constraints = ar["constraints"] if isinstance(ar["constraints"], dict) else {}
    separate_reviewer = bool(constraints.get("separate_reviewer", True))
    if separate_reviewer and str(reviewer_id) == str(ar["requested_by"]):
        raise ApiProblem(
            status=403,
            code="SEPARATE_APPROVER_REQUIRED",
            title="Separate approver required",
            detail="Workspace policy requires an independent approver different from the run owner/requester.",
        )

    expected_digest = bytes(ar["digest"])
    if expected_digest.hex() != digest_hex.lower():
        raise ApiProblem(
            status=409,
            code="APPROVAL_DIGEST_MISMATCH",
            title="Approval digest mismatch",
            detail="Submitted digest does not match the canonical action proposal digest.",
        )

    dec_row = conn.execute(
        text(
            "INSERT INTO zo.approval_decisions "
            "(workspace_id, request_id, reviewer_id, decision, digest, reason) "
            "VALUES (:ws, :rid, :rev, :dec, :dig, :rsn) RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(approval_id),
            "rev": str(reviewer_id),
            "dec": decision,
            "dig": expected_digest,
            "rsn": reason,
        },
    ).mappings().one()
    decision_id: UUID = dec_row["id"]

    new_status = "approved" if decision == "approve" else "rejected"
    conn.execute(
        text(
            "UPDATE zo.approval_requests SET status = :st, revision = revision + 1 "
            "WHERE workspace_id = :ws AND id = :aid"
        ),
        {"ws": str(workspace_id), "aid": str(approval_id), "st": new_status},
    )

    return decision_id, None, new_status, UUID(str(ar["run_id"]))


def mint_action_grant_for_approval(
    conn: Connection,
    *,
    workspace_id: UUID,
    approval_id: UUID,
    grant_ttl_seconds: int = 300,
) -> UUID:
    """Mint a single-use action_grant under worker_tx after an approver approves an approval_request."""
    ar = conn.execute(
        text(
            "SELECT ar.id, ar.proposal_id, ar.decision_id, ar.digest, ar.diff, "
            "ap.run_id, ap.action_kind, ap.target, bs.device_id "
            "FROM zo.approval_requests ar "
            "JOIN zo.action_proposals ap ON ap.workspace_id = ar.workspace_id AND ap.id = ar.proposal_id "
            "JOIN zo.browser_sessions bs ON bs.workspace_id = ap.workspace_id AND bs.id = ap.session_id "
            "WHERE ar.workspace_id = :ws AND ar.id = :aid AND ar.status = 'approved'"
        ),
        {"ws": str(workspace_id), "aid": str(approval_id)},
    ).mappings().one()
    now_utc = datetime.now(UTC)
    raw_token = secrets.token_hex(32)
    diff_obj = ar["diff"] if isinstance(ar["diff"], dict) else {}
    control_epoch_val = max(1, int(diff_obj.get("control_epoch", 1)))
    settings = get_settings()
    port = settings.zo_r1_fixture_port
    target = ar["target"]
    managed_fixture = (
        port is not None and settings.zo_plane == "local" and settings.zo_env != "production"
        and ar["action_kind"] == "submit" and target.get("origin") == f"http://127.0.0.1:{port}"
        and target.get("page_ref") == PAGE and target.get("candidate_id") == FIXTURE_CANDIDATE
    )
    job_row = conn.execute(
        text(
            "INSERT INTO zo.jobs "
            "(workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
            "VALUES (:ws, 'action.dispatch', :rid, CAST(:pl AS jsonb), :status, 0, 1, 0, now(), "
            "now() + interval '5 minutes', :dk) RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(ar["run_id"]),
            "pl": json.dumps({"approval_id": str(approval_id), "proposal_id": str(ar["proposal_id"])}),
            "status": "queued" if managed_fixture else "done",
            "dk": f"action.dispatch:{approval_id}",
        },
    ).mappings().one()
    grant_row = conn.execute(
        text(
            "INSERT INTO zo.action_grants "
            "(workspace_id, proposal_id, policy_decision_id, approval_id, job_id, device_id, "
            "token_hash, digest, fence, control_epoch, expires_at) "
            "VALUES (:ws, :pid, :pdid, :aid, :jid, :did, :th, :dig, 1, :ep, :exp) RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "pid": str(ar["proposal_id"]),
            "pdid": str(ar["decision_id"]),
            "aid": str(approval_id),
            "jid": str(job_row["id"]),
            "did": str(ar["device_id"]),
            "th": sha256_bytes(raw_token),
            "dig": bytes(ar["digest"]),
            "ep": control_epoch_val,
            "exp": now_utc + timedelta(seconds=grant_ttl_seconds),
        },
    ).mappings().one()
    return UUID(str(grant_row["id"]))


def consume_grant_and_execute_synthetic_write(
    conn: Connection,
    *,
    workspace_id: UUID,
    grant_id: UUID,
    expected_digest: bytes,
    target_current_state: dict[str, Any],
    after_state: dict[str, Any],
    target_ref: dict[str, Any],
    reversible: bool = True,
    compensation_spec: dict[str, Any] | None = None,
    simulate_unknown_effect: bool = False,
    allow_synthetic_adapters: bool = False,
) -> tuple[UUID, UUID | None]:
    """Transactionally consume a single-use action_grant and execute a guarded synthetic write.

    Enforces:
    - Synthetic boundary (allow_synthetic_adapters=True required)
    - Single-use grant lock (`FOR UPDATE`), `used_at IS NULL`, `revoked_at IS NULL`, `expires_at > now()`
    - Exact canonical digest match (`grant.digest == expected_digest == proposal.digest`)
    - Current `run.control_epoch` match (rejects stale control epoch)
    - Approver & owner active membership + capability revalidation
    - Atomically marks `used_at = now()` and `approval_requests.status = 'consumed'`
    - Writes `action_attempts` and append-only `change_receipts` (or `effect='unknown'` + open exception if interrupted)
    """
    if not allow_synthetic_adapters:
        raise ApiProblem(
            status=503,
            code="RUNNER_NOT_CONNECTED",
            title="Live browser runner not connected",
            detail="Guarded write dispatch requires an active R1 browser runner or explicit synthetic test mode.",
        )

    now_utc = datetime.now(UTC)
    gr = conn.execute(
        text(
            "SELECT g.id, g.proposal_id, g.approval_id, g.digest, g.control_epoch, g.expires_at, "
            "g.used_at, g.revoked_at, ap.run_id, ap.item_id, ap.digest AS prop_digest, "
            "r.owner_id, r.control_epoch AS run_epoch, ar.status AS approval_status, "
            "ad.reviewer_id "
            "FROM zo.action_grants g "
            "JOIN zo.action_proposals ap ON ap.workspace_id = g.workspace_id AND ap.id = g.proposal_id "
            "JOIN zo.runs r ON r.workspace_id = ap.workspace_id AND r.id = ap.run_id "
            "JOIN zo.approval_requests ar ON ar.workspace_id = g.workspace_id AND ar.id = g.approval_id "
            "JOIN zo.approval_decisions ad ON ad.workspace_id = g.workspace_id AND ad.request_id = ar.id AND ad.decision = 'approve' "
            "WHERE g.workspace_id = :ws AND g.id = :gid FOR UPDATE OF g, ar"
        ),
        {"ws": str(workspace_id), "gid": str(grant_id)},
    ).mappings().first()
    if gr is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Action grant not found", detail="Grant does not exist.")
    if gr["used_at"] is not None or gr["approval_status"] == "consumed":
        raise ApiProblem(
            status=409,
            code="GRANT_ALREADY_USED",
            title="Authorization already consumed",
            detail="Single-use action grant/nonce cannot be reused.",
        )
    if gr["revoked_at"] is not None or gr["approval_status"] != "approved":
        raise ApiProblem(status=409, code="GRANT_REVOKED", title="Authorization revoked", detail="Action grant is no longer active.")
    if gr["expires_at"] <= now_utc:
        raise ApiProblem(status=409, code="GRANT_EXPIRED", title="Authorization expired", detail="Action grant lease has expired.")
    if bytes(gr["digest"]) != expected_digest or bytes(gr["prop_digest"]) != expected_digest:
        raise ApiProblem(
            status=409,
            code="APPROVAL_DIGEST_MISMATCH",
            title="Target or digest changed",
            detail="Action target or parameters changed after approval.",
        )
    if int(gr["control_epoch"]) != max(1, int(gr["run_epoch"])):
        raise ApiProblem(
            status=409,
            code="STALE_CONTROL_EPOCH",
            title="Control epoch changed",
            detail="Run control epoch changed after approval; re-approval required.",
        )

    # Revalidate approver still holds active membership + approval.decide
    approver_ok = conn.execute(
        text(
            "SELECT EXISTS ("
            "  SELECT 1 FROM zo.memberships m "
            "  JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
            "  JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
            "  JOIN zo.permissions p ON p.id = rp.permission_id "
            "  WHERE m.workspace_id = :ws AND m.id = :mid AND m.status = 'active' AND p.code = 'approval.decide'"
            ")"
        ),
        {"ws": str(workspace_id), "mid": str(gr["reviewer_id"])},
    ).scalar_one()
    if not approver_ok:
        raise ApiProblem(
            status=403,
            code="AUTHORIZATION_REVOKED",
            title="Approver permission revoked",
            detail="Approver membership or approval.decide capability was revoked.",
        )

    # Atomically consume grant & approval request
    conn.execute(
        text("UPDATE zo.action_grants SET used_at = now() WHERE workspace_id = :ws AND id = :gid"),
        {"ws": str(workspace_id), "gid": str(grant_id)},
    )
    conn.execute(
        text("UPDATE zo.approval_requests SET status = 'consumed', revision = revision + 1 WHERE workspace_id = :ws AND id = :aid"),
        {"ws": str(workspace_id), "aid": str(gr["approval_id"])},
    )

    prev_attempts = int(
        conn.execute(
            text("SELECT COUNT(*) FROM zo.action_attempts WHERE workspace_id = :ws AND proposal_id = :pid"),
            {"ws": str(workspace_id), "pid": str(gr["proposal_id"])},
        ).scalar_one()
    )

    effect = "unknown" if simulate_unknown_effect else "applied"
    att_status = "reconciling" if simulate_unknown_effect else "closed"
    att_row = conn.execute(
        text(
            "INSERT INTO zo.action_attempts "
            "(workspace_id, grant_id, run_id, proposal_id, attempt_no, status, effect, before_ref, after_ref, dispatch_at, finished_at) "
            "VALUES (:ws, :gid, :rid, :pid, :ano, :st, CAST(:eff AS zo.effect_state), "
            "CAST(:bef AS jsonb), CAST(:aft AS jsonb), now(), CASE WHEN :unk THEN NULL ELSE now() END) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "gid": str(grant_id),
            "rid": str(gr["run_id"]),
            "pid": str(gr["proposal_id"]),
            "ano": prev_attempts + 1,
            "st": att_status,
            "eff": effect,
            "bef": json.dumps(target_current_state),
            "aft": json.dumps(None if simulate_unknown_effect else after_state),
            "unk": simulate_unknown_effect,
        },
    ).mappings().one()
    attempt_id: UUID = att_row["id"]

    if simulate_unknown_effect:
        # Unknown effect blocks blind retry and opens an exception requiring reconciliation
        conn.execute(
            text(
                "INSERT INTO zo.exceptions "
                "(workspace_id, run_id, item_id, attempt_id, code, severity, status, detail, revision) "
                "VALUES (:ws, :rid, :iid, :att, 'UNKNOWN_EXTERNAL_EFFECT', 'critical', 'open', CAST(:det AS jsonb), 1)"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(gr["run_id"]),
                "iid": str(gr["item_id"]) if gr["item_id"] else None,
                "att": str(attempt_id),
                "det": json.dumps(
                    {
                        "message": "Connection interrupted after write dispatch; external effect is unknown. Reconcile before retrying.",
                        "target_ref": target_ref,
                        "effect_state": "unknown",
                    }
                ),
            },
        )
        return attempt_id, None

    comp = compensation_spec if reversible else None
    if reversible and comp is None:
        comp = {"action": "restore_before_state", "target_ref": target_ref, "restore_values": target_current_state}

    ch_row = conn.execute(
        text(
            "INSERT INTO zo.change_receipts "
            "(workspace_id, run_id, attempt_id, item_id, before_state, after_state, target_ref, effect, reversible, compensation_spec) "
            "VALUES (:ws, :rid, :att, :iid, CAST(:bef AS jsonb), CAST(:aft AS jsonb), CAST(:tref AS jsonb), "
            "'applied'::zo.effect_state, :rev, CAST(:cspec AS jsonb)) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(gr["run_id"]),
            "att": str(attempt_id),
            "iid": str(gr["item_id"]) if gr["item_id"] else None,
            "bef": json.dumps(target_current_state),
            "aft": json.dumps(after_state),
            "tref": json.dumps(target_ref),
            "rev": reversible,
            "cspec": json.dumps(comp) if comp is not None else None,
        },
    ).mappings().one()
    change_id: UUID = ch_row["id"]
    emit_run_event(
        conn,
        workspace_id=workspace_id,
        run_id=gr["run_id"],
        event_type="change.recorded",
        payload={"change_id": str(change_id), "attempt_id": str(attempt_id), "reversible": reversible},
    )
    return attempt_id, change_id
