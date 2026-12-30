"""B6 Domain Services: DST-Aware Scheduling, Atomic Occurrence Claims, Signed Webhooks, Finite Goal Monitoring & Agent Subtasks.

Non-negotiable invariants:
- Newly created schedules default to enabled=false and pin a published workflow_version_id.
- Occurrence claims use PostgreSQL `FOR UPDATE SKIP LOCKED` + UNIQUE `(workspace_id, schedule_id, occurrence_key)`
  so competing workers and restarts can NEVER duplicate a run.
- DST transitions (spring-forward nonexistent wall times, fall-back ambiguous fold=0) and host-sleep misfires
  follow explicit timezone and misfire_policy rules without runaway backfills.
- Digital employees and goal monitors recheck active membership, run.start capability, and enabled site scope
  at dispatch; they NEVER grant extra permissions or bypass B4 human approvals.
- Goal monitors are strictly finite (interval >= 60s, deadline, max_checks) and read-only by default.
- Agent subtasks enforce bounded concurrency (<=4 active per run), inherit parent scope/cancellation,
  and route any permitted write exclusively through B4 guarded execution.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.api.security import canonical_json_sha256
from z_operator.application import public_page
from z_operator.application.events import emit_run_event
from z_operator.application.local_browser import PILOT_ORIGIN
from z_operator.config import Settings, get_settings


def pilot_crm_allowed(settings: Settings, workspace_id: UUID) -> bool:
    return (
        settings.zo_free_only and settings.zo_plane == "cloud" and settings.zo_allow_cloud_runner
        and settings.zo_pilot_crm_workspace_id == str(workspace_id)
        and settings.zo_cloud_browser_provider == "none" and not settings.zo_allow_synthetic_adapters
    )


def pilot_crm_graph(nodes: list[dict[str, Any]], site_id: str) -> bool:
    """One fixed read-only path. No generic browser commands or user URLs."""
    if len(nodes) != 3 or not all(isinstance(node, dict) for node in nodes):
        return False
    if [n.get("kind") for n in nodes] != ["navigate", "extract", "verify"]:
        return False
    for i, node in enumerate(nodes):
        if (node.get("site_id") != site_id or node.get("site_origin") != PILOT_ORIGIN
                or node.get("risk") != "read" or node.get("condition_expr") or node.get("wait_seconds")
                or node.get("depends_on") != ([nodes[i - 1].get("key")] if i else [])
                or node.get("fields") != (["enquiry_id", "status"] if i else [])
                or node.get("max_items") != (500 if i == 1 else None)
                or set(node.get("arguments") or {}) - ({"frozen_scope"} if i == 0 else set())):
            return False
    return True

MAX_CONCURRENT_SUBTASKS = 4
WEBHOOK_MAX_SKEW_SECONDS = 300


def validate_timezone(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError as exc:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Invalid timezone",
            detail=f"Unknown IANA timezone '{tz_name}'.",
        ) from exc


def compute_next_cron_due(
    *,
    expression: str,
    tz_name: str,
    after_utc: datetime,
) -> datetime:
    """Compute next UTC fire time for bounded 5-field cron (M H * * * or */N * * * *) with exact DST handling.

    - Spring-forward gap (nonexistent wall time, e.g. 02:30 America/New_York): shifts forward to the
      first valid instant after the gap (03:00 EDT) without skipping or crashing.
    - Fall-back overlap (ambiguous wall time, e.g. 01:30 America/New_York): uses fold=0 (first occurrence)
      and advances strictly past after_utc so it fires exactly once.
    """
    tz = validate_timezone(tz_name)
    parts = expression.strip().split()
    if len(parts) != 5:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Invalid cron expression",
            detail="Cron expression must have 5 space-separated fields (minute hour day month weekday).",
        )
    min_f, hour_f = parts[0], parts[1]

    # Interval minute form: */N * * * *
    if min_f.startswith("*/") and hour_f == "*":
        try:
            step = int(min_f[2:])
            if step < 1 or step > 59:
                raise ValueError
        except ValueError as exc:
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid cron step", detail="Minute step must be 1..59.") from exc
        base = after_utc.astimezone(UTC).replace(second=0, microsecond=0) + timedelta(minutes=1)
        rem = base.minute % step
        if rem != 0:
            base += timedelta(minutes=(step - rem))
        return base

    # Fixed daily wall-clock time: M H * * *
    try:
        target_min = int(min_f)
        target_hour = int(hour_f)
        if not (0 <= target_min <= 59 and 0 <= target_hour <= 23):
            raise ValueError
    except ValueError as exc:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Unsupported cron fields",
            detail="Supported cron forms: '*/N * * * *' or 'M H * * *'.",
        ) from exc

    local_after = after_utc.astimezone(tz)
    for day_offset in range(0, 4):
        day = (local_after + timedelta(days=day_offset)).date()
        # Construct wall time with fold=0 (first occurrence on fall-back days)
        naive_wall = datetime(day.year, day.month, day.day, target_hour, target_min, 0, 0)
        cand_local = naive_wall.replace(tzinfo=tz, fold=0)
        cand_utc = cand_local.astimezone(UTC)
        # Detect spring-forward nonexistent wall time: round-tripping UTC -> tz yields a different wall hour/minute
        rt_local = cand_utc.astimezone(tz)
        if (rt_local.hour, rt_local.minute) != (target_hour, target_min):
            # Shift forward to the first valid minute after the DST gap
            probe = cand_utc
            for _ in range(120):
                p_loc = probe.astimezone(tz)
                if p_loc.date() == day and (p_loc.hour, p_loc.minute) >= (target_hour, target_min):
                    cand_utc = probe
                    break
                probe += timedelta(minutes=1)
        if cand_utc > after_utc:
            return cand_utc
    return after_utc + timedelta(days=1)


def _check_member_can_start_run(conn: Connection, workspace_id: UUID, member_id: UUID) -> bool:
    return bool(
        conn.execute(
            text(
                "SELECT EXISTS ("
                "  SELECT 1 FROM zo.memberships m "
                "  JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
                "  JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
                "  JOIN zo.permissions p ON p.id = rp.permission_id "
                "  WHERE m.workspace_id = :ws AND m.id = :mid AND m.status = 'active' AND p.code = 'run.start'"
                ")"
            ),
            {"ws": str(workspace_id), "mid": str(member_id)},
        ).scalar_one()
    )


def _enqueue_pinned_workflow_run(
    conn: Connection,
    *,
    workspace_id: UUID,
    owner_id: UUID,
    workflow_version_id: UUID,
    title: str,
    goal_text: str,
    occurrence_id: UUID | None = None,
    goal_id: UUID | None = None,
    employee_id: UUID | None = None,
    trigger_payload: dict[str, Any] | None = None,
) -> tuple[UUID | None, UUID | None, str | None]:
    """Unified atomic dispatch path: recheck membership/policy/employee/published workflow, then create task, plan, run, steps & job."""
    if not _check_member_can_start_run(conn, workspace_id, owner_id):
        return None, None, "OWNER_AUTHORIZATION_REVOKED"

    emp_limits: dict[str, Any] = {
        "max_steps": 40,
        "max_pages": 10,
        "max_items": 500,
        "timeout_seconds": 600,
        "max_model_calls": 20,
        "max_browser_seconds": 480,
    }
    if employee_id is not None:
        emp = (
            conn.execute(
                text("SELECT status, limits FROM zo.employees WHERE workspace_id = :ws AND id = :eid"),
                {"ws": str(workspace_id), "eid": str(employee_id)},
            )
            .mappings()
            .first()
        )
        if emp is None or emp["status"] != "active":
            return None, None, f"EMPLOYEE_NOT_ACTIVE:{emp['status'] if emp else 'missing'}"
        if isinstance(emp["limits"], dict):
            emp_limits.update(emp["limits"])

    wv = (
        conn.execute(
            text(
                "SELECT id, workflow_id, status, graph, output_schema, digest "
                "FROM zo.workflow_versions WHERE workspace_id = :ws AND id = :wvid"
            ),
            {"ws": str(workspace_id), "wvid": str(workflow_version_id)},
        )
        .mappings()
        .first()
    )
    if wv is None or wv["status"] != "published":
        return None, None, "WORKFLOW_VERSION_NOT_PUBLISHED"

    wf_graph = dict(wv["graph"]) if isinstance(wv["graph"], dict) else {}
    wf_nodes = list(wf_graph.get("nodes") or [])
    if len(wf_nodes) > int(emp_limits.get("max_steps", 40)):
        return None, None, "EMPLOYEE_STEP_LIMIT_EXCEEDED"
    pinned_site_ids: list[str] = []
    for n in wf_nodes:
        if isinstance(n, dict) and n.get("site_id"):
            sid_str = str(n["site_id"])
            if sid_str not in pinned_site_ids:
                pinned_site_ids.append(sid_str)
    if not pinned_site_ids:
        return None, None, "SCOPE_INVALIDATED"

    site_rows = (
        conn.execute(
            text("SELECT id, origin, restrictions FROM zo.site_scopes WHERE workspace_id = :ws AND id = ANY(:sids) AND enabled = true"),
            {"ws": str(workspace_id), "sids": pinned_site_ids},
        )
        .mappings()
        .all()
    )
    site_origins = {str(r["id"]): str(r["origin"]) for r in site_rows}
    pilot_crm = PILOT_ORIGIN in site_origins.values()
    if pilot_crm and (
        not pilot_crm_allowed(get_settings(), workspace_id) or len(site_origins) != 1
        or occurrence_id is None or goal_id or employee_id or trigger_payload
        or not pilot_crm_graph(wf_nodes, pinned_site_ids[0])
    ):
        return None, None, "PILOT_CRM_SCOPE_UNSUPPORTED"
    public_read = (
        not pilot_crm and len(pinned_site_ids) == 1 and len(site_rows) == 1
        and (site_rows[0]["origin"] in public_page.PAGES or public_page.enabled(get_settings()))
        and wf_nodes and isinstance(wf_nodes[0], dict) and wf_nodes[0].get("site_origin") == site_rows[0]["origin"]
        and public_page.matches(wf_nodes, pinned_site_ids[0])
    )
    public_path = public_page.approved_path(
        site_rows[0]["origin"], (site_rows[0]["restrictions"] or {}).get("allowed_paths") or []
    ) if public_read else None
    scheduled = occurrence_id is not None and goal_id is None and not trigger_payload
    monitored = (
        goal_id is not None and occurrence_id is None and isinstance(trigger_payload, dict)
        and set(trigger_payload) == {"goal_id", "check_no"} and trigger_payload["goal_id"] == str(goal_id)
    )
    if public_read and (
        not public_path or not public_page.enabled(get_settings()) or len(site_origins) != 1
        or employee_id or not (scheduled or monitored)
    ):
        return None, None, "SCOPE_INVALIDATED"
    browser_mode = "cloud" if pilot_crm or public_read else "local"
    if len(site_origins) != len(set(pinned_site_ids)):
        return None, None, "SCOPE_INVALIDATED"

    pol_row = (
        conn.execute(
            text(
                "SELECT pv.id, pv.rules FROM zo.workspace_settings ws "
                "JOIN zo.policy_versions pv ON pv.workspace_id = ws.workspace_id AND pv.id = ws.policy_id "
                "WHERE ws.workspace_id = :ws"
            ),
            {"ws": str(workspace_id)},
        )
        .mappings()
        .first()
    )
    if pol_row is None:
        return None, None, "POLICY_MISSING"
    pol_rules = pol_row["rules"] if isinstance(pol_row["rules"], dict) else {}
    allowed_sites = [str(s) for s in (pol_rules.get("allowed_site_ids") or [])]
    if allowed_sites and not set(pinned_site_ids).issubset(set(allowed_sites)):
        return None, None, "POLICY_DENIED"
    policy_id = UUID(str(pol_row["id"]))

    raw_output_spec = dict(wv["output_schema"]) if isinstance(wv["output_schema"], dict) else {}
    if "format" not in raw_output_spec:
        raw_output_spec["format"] = "json"
    if "fields" not in raw_output_spec or not raw_output_spec["fields"]:
        raw_output_spec["fields"] = [
            {"key": "enquiry_id", "label": "Enquiry ID", "type": "string", "required": True},
            {"key": "customer", "label": "Customer", "type": "string", "required": True},
            {"key": "status", "label": "Status", "type": "string", "required": True},
            {"key": "amount", "label": "Amount", "type": "integer", "required": False},
        ]
    from z_operator.contracts.b2 import normalize_stored_output_spec

    output_spec = normalize_stored_output_spec(raw_output_spec).model_dump(mode="json")

    # 1. Create pinned task (status='planned')
    task_row = (
        conn.execute(
            text(
                "INSERT INTO zo.tasks "
                "(workspace_id, owner_id, title, goal, locale, privacy, browser_mode, inference_mode, "
                " status, output_spec, limits, revision) "
                "VALUES (:ws, :own, :ttl, :gl, 'en', 'internal'::zo.privacy_class, "
                " CAST(:bm AS zo.browser_mode), 'local'::zo.inference_mode, 'planned', "
                " CAST(:os AS jsonb), CAST(:lim AS jsonb), 1) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "own": str(owner_id),
                "ttl": title[:160],
                "bm": browser_mode,
                "gl": goal_text[:2000],
                "os": json.dumps(output_spec),
                "lim": json.dumps(emp_limits),
            },
        )
        .mappings()
        .one()
    )
    task_id = UUID(str(task_row["id"]))

    for sid_str in pinned_site_ids:
        conn.execute(
            text(
                "INSERT INTO zo.task_sites (workspace_id, task_id, site_id) "
                "VALUES (:ws, :tid, :sid) ON CONFLICT (workspace_id, task_id, site_id) DO NOTHING"
            ),
            {"ws": str(workspace_id), "tid": str(task_id), "sid": sid_str},
        )

    # 2. Create pinned plan_version with frozen_scope for immutable worker execution
    plan_nodes: list[dict[str, Any]] = []
    for idx, node in enumerate(wf_nodes):
        nd = dict(node) if isinstance(node, dict) else {"key": f"step_{idx + 1}", "kind": "observe"}
        if idx == 0:
            args = dict(nd.get("arguments") or {})
            args["frozen_scope"] = {
                "site_ids": pinned_site_ids,
                "site_origins": site_origins,
                "title": title[:160],
                "goal": goal_text[:2000],
                "limits": emp_limits,
                "trigger_payload": trigger_payload or {},
            }
            if public_path:
                args["frozen_scope"]["public_path"] = public_path
            nd["arguments"] = args
        plan_nodes.append(nd)
    plan_graph = {"schema_version": int(wf_graph.get("schema_version", 1)), "nodes": plan_nodes}
    plan_digest = canonical_json_sha256(
        {
            "workflow_version_id": str(workflow_version_id),
            "graph": plan_graph,
            "expected_output": output_spec,
            "policy_id": str(policy_id),
        }
    )
    pv_row = (
        conn.execute(
            text(
                "INSERT INTO zo.plan_versions "
                "(workspace_id, task_id, version, intent_revision, policy_id, workflow_version_id, "
                " graph, expected_output, digest, authored_by) "
                "VALUES (:ws, :tid, 1, 1, :pid, :wvid, CAST(:gr AS jsonb), CAST(:eo AS jsonb), :dig, :own) "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "tid": str(task_id),
                "pid": str(policy_id),
                "wvid": str(workflow_version_id),
                "gr": json.dumps(plan_graph),
                "eo": json.dumps(output_spec),
                "dig": plan_digest,
                "own": str(owner_id),
            },
        )
        .mappings()
        .one()
    )
    plan_id = UUID(str(pv_row["id"]))

    # 3. Create queued run linked to occurrence_id / goal_id / employee_id
    timeout_s = max(60, int(emp_limits.get("timeout_seconds", 600)))
    deadline_dt = datetime.now(UTC) + timedelta(seconds=timeout_s)
    run_row = (
        conn.execute(
            text(
                "INSERT INTO zo.runs "
                "(workspace_id, task_id, plan_id, owner_id, policy_id, occurrence_id, goal_id, employee_id, "
                " kind, status, verification, browser_mode, inference_mode, deadline) "
                "VALUES (:ws, :tid, :pid, :own, :pol, :oid, :gid, :eid, "
                " 'real', 'queued'::zo.run_state, 'unknown'::zo.verification_state, "
                " CAST(:bm AS zo.browser_mode), 'local'::zo.inference_mode, :dl) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "tid": str(task_id),
                "pid": str(plan_id),
                "own": str(owner_id),
                "pol": str(policy_id),
                "oid": str(occurrence_id) if occurrence_id else None,
                "bm": browser_mode,
                "gid": str(goal_id) if goal_id else None,
                "eid": str(employee_id) if employee_id else None,
                "dl": deadline_dt,
            },
        )
        .mappings()
        .one()
    )
    run_id = UUID(str(run_row["id"]))

    # 4. Create pinned run_steps from workflow graph nodes
    for ordinal, node in enumerate(plan_nodes):
        node_key = str(node.get("key") or f"step_{ordinal + 1}")
        conn.execute(
            text(
                "INSERT INTO zo.run_steps (workspace_id, run_id, node_key, status, ordinal) "
                "VALUES (:ws, :rid, :nk, 'pending', :ord) "
                "ON CONFLICT (workspace_id, run_id, node_key) DO NOTHING"
            ),
            {"ws": str(workspace_id), "rid": str(run_id), "nk": node_key, "ord": ordinal},
        )

    # 5. Enqueue durable run.execute job atomically in the same transaction
    job_payload: dict[str, Any] = {
        "run_id": str(run_id),
        "workflow_version_id": str(workflow_version_id),
    }
    if occurrence_id is not None:
        job_payload["occurrence_id"] = str(occurrence_id)
    if pilot_crm:
        job_payload["pilot_crm"] = True
    if public_read:
        job_payload["public_read"] = True
    if goal_id is not None:
        job_payload["goal_id"] = str(goal_id)
    job_row = (
        conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, run_id, kind, dedupe_key, payload, due_at, deadline, status, max_attempts) "
                "VALUES (:ws, :rid, 'run.execute', :dk, CAST(:pl AS jsonb), now(), :dl, 'queued', 3) "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(run_id),
                "dk": f"run-execute:{run_id}",
                "pl": json.dumps(job_payload),
                "dl": deadline_dt,
            },
        )
        .mappings()
        .one()
    )
    job_id = UUID(str(job_row["id"]))
    return run_id, job_id, None


def claim_due_schedule_occurrences(
    conn: Connection,
    *,
    workspace_id: UUID,
    now_utc: datetime | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Atomically claim due schedule occurrences with SKIP LOCKED + UNIQUE occurrence_key, creating runs & jobs in one TX."""
    now = now_utc or datetime.now(UTC)
    due_rows = (
        conn.execute(
            text(
                "SELECT id, owner_id, workflow_version_id, employee_id, name, trigger_type, expression, "
                "timezone, next_due_at, end_at, max_runs, config "
                "FROM zo.schedules "
                "WHERE workspace_id = :ws AND enabled = true AND trigger_type IN ('once', 'cron') "
                "AND next_due_at IS NOT NULL AND next_due_at <= :now "
                "ORDER BY next_due_at ASC LIMIT :lim FOR UPDATE SKIP LOCKED"
            ),
            {"ws": str(workspace_id), "now": now, "lim": limit},
        )
        .mappings()
        .all()
    )

    claimed: list[dict[str, Any]] = []
    for sch in due_rows:
        sid = UUID(str(sch["id"]))
        due_at: datetime = sch["next_due_at"]
        cfg = dict(sch["config"]) if isinstance(sch["config"], dict) else {}
        misfire_policy = str(cfg.get("misfire_policy", "coalesce_one"))
        concurrency_policy = str(cfg.get("concurrency_policy", "forbid"))

        # Check end_at & max_runs termination
        if sch["end_at"] is not None and due_at > sch["end_at"]:
            conn.execute(
                text("UPDATE zo.schedules SET enabled = false, next_due_at = NULL, revision = revision + 1 WHERE workspace_id = :ws AND id = :sid"),
                {"ws": str(workspace_id), "sid": str(sid)},
            )
            continue

        prior_dispatched = int(
            conn.execute(
                text(
                    "SELECT COUNT(*) FROM zo.trigger_occurrences "
                    "WHERE workspace_id = :ws AND schedule_id = :sid AND status = 'dispatched' "
                    "AND (payload->>'test_trigger') IS DISTINCT FROM 'true' "
                    "AND (payload->>'dry_run') IS DISTINCT FROM 'true'"
                ),
                {"ws": str(workspace_id), "sid": str(sid)},
            ).scalar_one()
        )
        if sch["max_runs"] is not None and prior_dispatched >= int(sch["max_runs"]):
            conn.execute(
                text("UPDATE zo.schedules SET enabled = false, next_due_at = NULL, revision = revision + 1 WHERE workspace_id = :ws AND id = :sid"),
                {"ws": str(workspace_id), "sid": str(sid)},
            )
            continue

        # Detect host-sleep misfire (> 5 minutes late)
        is_misfire = (now - due_at) > timedelta(minutes=5)
        pre_status = "pending"
        reason: str | None = None

        if is_misfire and misfire_policy == "skip":
            pre_status = "skipped"
            reason = "MISFIRE_SKIPPED_AFTER_SLEEP"
        elif concurrency_policy == "forbid":
            active_run = conn.execute(
                text(
                    "SELECT EXISTS ("
                    "  SELECT 1 FROM zo.runs r "
                    "  JOIN zo.trigger_occurrences o ON o.workspace_id = r.workspace_id AND o.id = r.occurrence_id "
                    "  WHERE r.workspace_id = :ws AND o.schedule_id = :sid "
                    "  AND r.status IN ('queued', 'running', 'paused', 'awaiting_approval', 'verifying')"
                    ")"
                ),
                {"ws": str(workspace_id), "sid": str(sid)},
            ).scalar_one()
            if active_run:
                pre_status = "skipped"
                reason = "CONCURRENCY_FORBIDDEN"

        occ_key = f"sched:{sid}:{due_at.astimezone(UTC).isoformat()}"
        base_payload: dict[str, Any] = {
            "misfire": is_misfire,
            "reason": reason,
            "workflow_version_id": str(sch["workflow_version_id"]),
        }
        ins = (
            conn.execute(
                text(
                    "INSERT INTO zo.trigger_occurrences "
                    "(workspace_id, schedule_id, occurrence_key, due_at, payload, status) "
                    "VALUES (:ws, :sid, :ok, :due, CAST(:pl AS jsonb), :st) "
                    "ON CONFLICT (workspace_id, schedule_id, occurrence_key) DO NOTHING "
                    "RETURNING id"
                ),
                {
                    "ws": str(workspace_id),
                    "sid": str(sid),
                    "ok": occ_key,
                    "due": due_at,
                    "pl": json.dumps(base_payload),
                    "st": pre_status,
                },
            )
            .mappings()
            .first()
        )

        occ_status = pre_status
        run_id: UUID | None = None
        job_id: UUID | None = None

        if ins is not None and pre_status == "pending":
            occ_id = UUID(str(ins["id"]))
            run_id, job_id, block_reason = _enqueue_pinned_workflow_run(
                conn,
                workspace_id=workspace_id,
                owner_id=UUID(str(sch["owner_id"])),
                workflow_version_id=UUID(str(sch["workflow_version_id"])),
                title=f"Scheduled: {sch['name']}",
                goal_text=f"Scheduled execution for {sch['name']} ({occ_key})",
                occurrence_id=occ_id,
                employee_id=UUID(str(sch["employee_id"])) if sch["employee_id"] else None,
                trigger_payload=cfg.get("inputs") if isinstance(cfg.get("inputs"), dict) else {},
            )
            if block_reason is not None or run_id is None or job_id is None:
                occ_status = "blocked"
                reason = block_reason or "DISPATCH_BLOCKED"
                base_payload["reason"] = reason
            else:
                occ_status = "dispatched"
                base_payload["run_id"] = str(run_id)
                base_payload["job_id"] = str(job_id)

            conn.execute(
                text(
                    "UPDATE zo.trigger_occurrences SET status = :st, payload = CAST(:pl AS jsonb) "
                    "WHERE workspace_id = :ws AND id = :oid"
                ),
                {"ws": str(workspace_id), "oid": str(occ_id), "st": occ_status, "pl": json.dumps(base_payload)},
            )

        # Compute next_due_at cleanly (collapsing sleep backlog so we never storm)
        next_due: datetime | None = None
        keep_enabled = True
        if sch["trigger_type"] == "once":
            keep_enabled = False
        elif sch["trigger_type"] == "cron" and sch["expression"]:
            next_due = compute_next_cron_due(
                expression=str(sch["expression"]),
                tz_name=str(sch["timezone"] or "UTC"),
                after_utc=now,
            )
            if sch["end_at"] is not None and next_due > sch["end_at"]:
                keep_enabled = False
                next_due = None
            if sch["max_runs"] is not None and (prior_dispatched + (1 if occ_status == "dispatched" else 0)) >= int(sch["max_runs"]):
                keep_enabled = False
                next_due = None

        conn.execute(
            text("UPDATE zo.schedules SET next_due_at = :nd, enabled = :en, revision = revision + 1 WHERE workspace_id = :ws AND id = :sid"),
            {"ws": str(workspace_id), "sid": str(sid), "nd": next_due, "en": keep_enabled},
        )
        if ins is not None:
            claimed.append(
                {
                    "occurrence_id": UUID(str(ins["id"])),
                    "schedule_id": sid,
                    "occurrence_key": occ_key,
                    "status": occ_status,
                    "reason": reason,
                    "run_id": run_id,
                    "job_id": job_id,
                    "next_due_at": next_due,
                }
            )
    return claimed


def verify_and_record_webhook_trigger(
    conn: Connection,
    *,
    workspace_id: UUID,
    schedule_id: UUID,
    raw_body: bytes,
    signature_header: str | None,
    timestamp_header: str | None,
    delivery_id: str | None,
) -> dict[str, Any]:
    """Verify HMAC-SHA256 webhook signature, freshness, enabled state, replay protection, and atomically dispatch run+job."""
    if not signature_header or not timestamp_header or not delivery_id:
        raise ApiProblem(
            status=401,
            code="WEBHOOK_SIGNATURE_MISSING",
            title="Signed webhook headers required",
            detail="X-ZOperator-Signature, X-ZOperator-Timestamp, and X-ZOperator-Delivery-Id are required.",
        )

    try:
        ts_val = int(timestamp_header)
    except ValueError as exc:
        raise ApiProblem(
            status=401, code="WEBHOOK_SIGNATURE_INVALID", title="Invalid timestamp", detail="Timestamp must be Unix epoch seconds."
        ) from exc

    now_utc = datetime.now(UTC)
    if abs(int(now_utc.timestamp()) - ts_val) > WEBHOOK_MAX_SKEW_SECONDS:
        raise ApiProblem(
            status=401, code="WEBHOOK_TIMESTAMP_EXPIRED", title="Stale webhook timestamp", detail="Webhook timestamp outside +/- 300s window."
        )

    sch = (
        conn.execute(
            text(
                "SELECT id, name, trigger_type, enabled, owner_id, workflow_version_id, employee_id, max_runs, end_at, config "
                "FROM zo.schedules WHERE workspace_id = :ws AND id = :sid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "sid": str(schedule_id)},
        )
        .mappings()
        .first()
    )
    if sch is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Schedule not found", detail="Schedule not found.")
    if sch["trigger_type"] != "webhook":
        raise ApiProblem(status=409, code="INVALID_TRIGGER_TYPE", title="Not a webhook schedule", detail="Schedule trigger_type is not 'webhook'.")
    if not sch["enabled"]:
        raise ApiProblem(status=403, code="SCHEDULE_DISABLED", title="Schedule is disabled", detail="Disabled schedules reject incoming webhooks.")

    sec_row = (
        conn.execute(
            text(
                "SELECT secret_ref FROM zo.webhook_secrets "
                "WHERE workspace_id = :ws AND schedule_id = :sid AND status = 'active' "
                "ORDER BY key_version DESC LIMIT 1"
            ),
            {"ws": str(workspace_id), "sid": str(schedule_id)},
        )
        .mappings()
        .first()
    )
    if sec_row is None:
        raise ApiProblem(status=401, code="WEBHOOK_KEY_MISSING", title="No active webhook key", detail="Generate a webhook signing key first.")

    secret_plain = str(sec_row["secret_ref"]).removeprefix("local-hmac:")
    signed_msg = f"{ts_val}.".encode() + raw_body
    expected_sig = "sha256=" + hmac.new(secret_plain.encode("utf-8"), signed_msg, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_sig, signature_header.strip()):
        raise ApiProblem(status=401, code="WEBHOOK_SIGNATURE_INVALID", title="Invalid webhook signature", detail="HMAC-SHA256 verification failed.")

    occ_key = f"webhook:{delivery_id.strip()}"
    base_payload: dict[str, Any] = {
        "delivery_id": delivery_id.strip(),
        "body_bytes": len(raw_body),
        "workflow_version_id": str(sch["workflow_version_id"]),
    }
    ins = (
        conn.execute(
            text(
                "INSERT INTO zo.trigger_occurrences "
                "(workspace_id, schedule_id, occurrence_key, due_at, payload, status) "
                "VALUES (:ws, :sid, :ok, now(), CAST(:pl AS jsonb), 'pending') "
                "ON CONFLICT (workspace_id, schedule_id, occurrence_key) DO NOTHING "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "sid": str(schedule_id),
                "ok": occ_key,
                "pl": json.dumps(base_payload),
            },
        )
        .mappings()
        .first()
    )
    if ins is None:
        raise ApiProblem(status=409, code="WEBHOOK_REPLAY_DETECTED", title="Duplicate webhook delivery", detail="Delivery ID was already processed.")

    occ_id = UUID(str(ins["id"]))
    run_id, job_id, block_reason = _enqueue_pinned_workflow_run(
        conn,
        workspace_id=workspace_id,
        owner_id=UUID(str(sch["owner_id"])),
        workflow_version_id=UUID(str(sch["workflow_version_id"])),
        title=f"Webhook: {sch['name']}",
        goal_text=f"Signed webhook execution for {sch['name']} ({occ_key})",
        occurrence_id=occ_id,
        employee_id=UUID(str(sch["employee_id"])) if sch["employee_id"] else None,
        trigger_payload={"delivery_id": delivery_id.strip()},
    )
    if block_reason is not None or run_id is None or job_id is None:
        occ_status = "blocked"
        base_payload["reason"] = block_reason or "DISPATCH_BLOCKED"
    else:
        occ_status = "dispatched"
        base_payload["run_id"] = str(run_id)
        base_payload["job_id"] = str(job_id)

    conn.execute(
        text(
            "UPDATE zo.trigger_occurrences SET status = :st, payload = CAST(:pl AS jsonb) "
            "WHERE workspace_id = :ws AND id = :oid"
        ),
        {"ws": str(workspace_id), "oid": str(occ_id), "st": occ_status, "pl": json.dumps(base_payload)},
    )
    return {
        "occurrence_id": occ_id,
        "run_id": run_id,
        "job_id": job_id,
        "status": occ_status,
        "reason": block_reason,
    }


def evaluate_goal_condition(condition_spec: dict[str, Any], observed: dict[str, Any]) -> bool:
    field = str(condition_spec.get("field", ""))
    op = str(condition_spec.get("op", "eq"))
    target = condition_spec.get("value")
    present = field in observed
    val = observed.get(field)

    if op == "exists":
        return present if (target is None or bool(target)) else (not present)
    if not present:
        return False
    if op == "eq":
        return bool(val == target)
    if op == "ne":
        return bool(val != target)
    if op == "contains":
        return str(target) in str(val)
    try:
        fv, ft = float(val), float(target)  # type: ignore[arg-type]
        if op == "lt":
            return fv < ft
        if op == "lte":
            return fv <= ft
        if op == "gt":
            return fv > ft
        if op == "gte":
            return fv >= ft
    except (TypeError, ValueError):
        return False
    return False


def claim_and_run_due_goal_check(
    conn: Connection,
    *,
    workspace_id: UUID,
    goal_id: UUID,
    observed_output: dict[str, Any],
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Atomically claim a finite goal check under FOR UPDATE SKIP LOCKED and update status/history."""
    now = now_utc or datetime.now(UTC)
    gm = (
        conn.execute(
            text(
                "SELECT id, owner_id, employee_id, condition_spec, interval_seconds, deadline, "
                "max_checks, checks_done, next_check_at, status "
                "FROM zo.goal_monitors WHERE workspace_id = :ws AND id = :gid FOR UPDATE SKIP LOCKED"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        .mappings()
        .first()
    )
    if gm is None:
        return {"claimed": False, "reason": "LOCKED_OR_NOT_FOUND"}
    if gm["status"] != "active":
        return {"claimed": False, "status": str(gm["status"])}
    if gm["next_check_at"] is not None and gm["next_check_at"] > now:
        return {"claimed": False, "reason": "NOT_DUE_YET"}

    # Check deadline or budget exhaustion first
    if now >= gm["deadline"] or int(gm["checks_done"]) >= int(gm["max_checks"]):
        conn.execute(
            text(
                "UPDATE zo.goal_monitors SET status = 'expired', next_check_at = NULL, revision = revision + 1 WHERE workspace_id = :ws AND id = :gid"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        return {"claimed": True, "status": "expired", "checks_done": int(gm["checks_done"])}

    # Recheck owner authorization
    if not _check_member_can_start_run(conn, workspace_id, UUID(str(gm["owner_id"]))):
        conn.execute(
            text(
                "UPDATE zo.goal_monitors SET status = 'blocked', next_check_at = NULL, revision = revision + 1 WHERE workspace_id = :ws AND id = :gid"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        return {"claimed": True, "status": "blocked", "reason": "OWNER_AUTHORIZATION_REVOKED"}

    check_no = int(gm["checks_done"]) + 1
    met = evaluate_goal_condition(dict(gm["condition_spec"]), observed_output)
    cond_res = {"met": met, "observed": observed_output, "read_only": True}

    chk = (
        conn.execute(
            text(
                "INSERT INTO zo.monitor_checks "
                "(workspace_id, goal_id, check_no, due_at, result, condition_result, status) "
                "VALUES (:ws, :gid, :cno, :due, 'pass'::zo.verification_state, CAST(:cr AS jsonb), 'complete') "
                "RETURNING id"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id), "cno": check_no, "due": now, "cr": json.dumps(cond_res)},
        )
        .mappings()
        .one()
    )

    if met:
        new_status = "met"
        next_at = None
    elif check_no >= int(gm["max_checks"]) or (now + timedelta(seconds=int(gm["interval_seconds"]))) >= gm["deadline"]:
        new_status = "expired"
        next_at = None
    else:
        new_status = "active"
        next_at = now + timedelta(seconds=int(gm["interval_seconds"]))

    conn.execute(
        text(
            "UPDATE zo.goal_monitors SET checks_done = :cd, next_check_at = :na, status = :st, revision = revision + 1 "
            "WHERE workspace_id = :ws AND id = :gid"
        ),
        {"ws": str(workspace_id), "gid": str(goal_id), "cd": check_no, "na": next_at, "st": new_status},
    )
    return {"claimed": True, "check_id": UUID(str(chk["id"])), "check_no": check_no, "met": met, "status": new_status, "next_check_at": next_at}


def claim_due_goal_check_and_enqueue_run(
    conn: Connection,
    *,
    workspace_id: UUID,
    goal_id: UUID,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Atomically claim a due finite goal check under FOR UPDATE SKIP LOCKED and enqueue its linked workflow run."""
    now = now_utc or datetime.now(UTC)
    gm = (
        conn.execute(
            text(
                "SELECT id, owner_id, employee_id, workflow_version_id, name, condition_spec, "
                "interval_seconds, deadline, max_checks, checks_done, next_check_at, status "
                "FROM zo.goal_monitors WHERE workspace_id = :ws AND id = :gid FOR UPDATE SKIP LOCKED"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        .mappings()
        .first()
    )
    if gm is None:
        return {"claimed": False, "reason": "LOCKED_OR_NOT_FOUND"}
    if gm["status"] != "active":
        return {"claimed": False, "status": str(gm["status"])}

    # Check deadline or budget exhaustion first
    if now >= gm["deadline"] or int(gm["checks_done"]) >= int(gm["max_checks"]):
        conn.execute(
            text(
                "UPDATE zo.goal_monitors SET status = 'expired', next_check_at = NULL, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :gid"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        return {"claimed": True, "status": "expired", "checks_done": int(gm["checks_done"])}

    if gm["next_check_at"] is not None and gm["next_check_at"] > now:
        return {"claimed": False, "reason": "NOT_DUE_YET"}

    # Never overlap a second check while a previous linked check run is still pending
    pending_exists = bool(
        conn.execute(
            text(
                "SELECT EXISTS ("
                "  SELECT 1 FROM zo.monitor_checks "
                "  WHERE workspace_id = :ws AND goal_id = :gid AND status = 'pending'"
                ")"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        ).scalar_one()
    )
    if pending_exists:
        return {"claimed": False, "reason": "CHECK_IN_FLIGHT"}

    max_check_no = int(
        conn.execute(
            text("SELECT COALESCE(MAX(check_no), 0) FROM zo.monitor_checks WHERE workspace_id = :ws AND goal_id = :gid"),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        ).scalar_one()
    )
    check_no = max_check_no + 1

    run_id, job_id, block_reason = _enqueue_pinned_workflow_run(
        conn,
        workspace_id=workspace_id,
        owner_id=UUID(str(gm["owner_id"])),
        workflow_version_id=UUID(str(gm["workflow_version_id"])),
        title=f"Goal check #{check_no}: {gm['name']}",
        goal_text=f"Finite goal monitor check #{check_no} for {gm['name']}",
        goal_id=goal_id,
        employee_id=UUID(str(gm["employee_id"])) if gm["employee_id"] else None,
        trigger_payload={"goal_id": str(goal_id), "check_no": check_no},
    )

    if block_reason is not None or run_id is None or job_id is None:
        conn.execute(
            text(
                "INSERT INTO zo.monitor_checks "
                "(workspace_id, goal_id, run_id, check_no, due_at, result, condition_result, status) "
                "VALUES (:ws, :gid, NULL, :cn, :due, :res, CAST(:cr AS jsonb), 'blocked')"
            ),
            {
                "ws": str(workspace_id),
                "gid": str(goal_id),
                "cn": check_no,
                "due": now,
                "res": "unknown",
                "cr": json.dumps({"met": False, "reason": block_reason}),
            },
        )
        conn.execute(
            text(
                "UPDATE zo.goal_monitors SET status = 'blocked', next_check_at = NULL, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :gid"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        return {"claimed": True, "status": "blocked", "reason": block_reason}

    chk = (
        conn.execute(
            text(
                "INSERT INTO zo.monitor_checks "
                "(workspace_id, goal_id, run_id, check_no, due_at, status) "
                "VALUES (:ws, :gid, :rid, :cn, :due, 'pending') RETURNING id"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id), "rid": str(run_id), "cn": check_no, "due": now},
        )
        .mappings()
        .one()
    )
    next_at = now + timedelta(seconds=int(gm["interval_seconds"]))
    conn.execute(
        text(
            "UPDATE zo.goal_monitors SET next_check_at = :na, revision = revision + 1 "
            "WHERE workspace_id = :ws AND id = :gid"
        ),
        {"ws": str(workspace_id), "gid": str(goal_id), "na": next_at},
    )
    return {
        "claimed": True,
        "check_id": UUID(str(chk["id"])),
        "check_no": check_no,
        "run_id": run_id,
        "job_id": job_id,
        "status": "pending",
        "next_check_at": next_at,
    }


def finalize_goal_check_from_run(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    now_utc: datetime | None = None,
) -> dict[str, Any] | None:
    """Evaluate a pending goal monitor check strictly from its linked run's persisted output."""
    now = now_utc or datetime.now(UTC)
    chk = (
        conn.execute(
            text(
                "SELECT id, goal_id, check_no, status "
                "FROM zo.monitor_checks "
                "WHERE workspace_id = :ws AND run_id = :rid AND status = 'pending' FOR UPDATE"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    if chk is None:
        return None

    goal_id = UUID(str(chk["goal_id"]))
    gm = (
        conn.execute(
            text(
                "SELECT id, condition_spec, interval_seconds, deadline, max_checks, checks_done, status "
                "FROM zo.goal_monitors WHERE workspace_id = :ws AND id = :gid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "gid": str(goal_id)},
        )
        .mappings()
        .first()
    )
    if gm is None:
        return None

    rrow = (
        conn.execute(
            text("SELECT status, verification, result_summary FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(workspace_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    run_status = str(rrow["status"]) if rrow else "missing"
    summary = dict(rrow["result_summary"]) if (rrow and isinstance(rrow["result_summary"], dict)) else {}

    ds_rows = (
        conn.execute(
            text(
                "SELECT values_json FROM zo.dataset_rows "
                "WHERE workspace_id = :ws AND run_id = :rid ORDER BY created_at ASC"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        )
        .scalars()
        .all()
    )

    new_checks_done = min(int(gm["max_checks"]), int(gm["checks_done"]) + 1)
    met = False

    if run_status in ("failed", "blocked", "cancelled", "expired", "missing"):
        chk_status = "blocked" if run_status == "blocked" else "failed"
        cond_res: dict[str, Any] = {"met": False, "run_status": run_status, "reason": "LINKED_RUN_DID_NOT_SUCCEED"}
        result_label = "unknown" if run_status == "blocked" else "fail"
    elif not ds_rows and not summary:
        chk_status = "failed"
        cond_res = {"met": False, "run_status": run_status, "reason": "MISSING_RUN_OUTPUT"}
        result_label = "fail"
    else:
        observed_output: dict[str, Any] = {
            "run_status": run_status,
            "observed_count": int(summary.get("observed_count", len(ds_rows))),
            "verified_count": int(summary.get("verified_count", 0)),
            "failed_count": int(summary.get("failed_count", 0)),
            "row_count": len(ds_rows),
        }
        if ds_rows and isinstance(ds_rows[0], dict):
            for k, v in ds_rows[0].items():
                observed_output.setdefault(str(k), v)
        spec = dict(gm["condition_spec"]) if isinstance(gm["condition_spec"], dict) else {}
        if spec.get("op") != "exists" and spec.get("field") not in observed_output:
            chk_status = "blocked"
            result_label = "unknown"
            cond_res = {"met": False, "reason": "MISSING_CONDITION_FIELD"}
        else:
            met = evaluate_goal_condition(spec, observed_output)
            chk_status = "complete"
            result_label = "pass"
            cond_res = {"met": met, "observed": observed_output}

    conn.execute(
        text(
            "UPDATE zo.monitor_checks SET status = :st, result = :res, condition_result = CAST(:cr AS jsonb) "
            "WHERE workspace_id = :ws AND id = :cid"
        ),
        {"ws": str(workspace_id), "cid": str(chk["id"]), "st": chk_status, "res": result_label, "cr": json.dumps(cond_res)},
    )

    # A missing measurement is not a negative observation. Stop until the user resolves it.
    if chk_status != "complete":
        new_checks_done = int(gm["checks_done"])
    # Preserve user-initiated paused/stopped states.
    cur_status = str(gm["status"])
    if cur_status == "active":
        if chk_status != "complete":
            next_status = "blocked"
            next_at: datetime | None = None
        elif met:
            next_status = "met"
            next_at = None
        elif new_checks_done >= int(gm["max_checks"]) or now >= gm["deadline"]:
            next_status = "expired"
            next_at = None
        else:
            next_status = "active"
            next_at = now + timedelta(seconds=int(gm["interval_seconds"]))
    else:
        next_status = cur_status
        next_at = None

    conn.execute(
        text(
            "UPDATE zo.goal_monitors SET checks_done = :cd, status = :st, next_check_at = :na, revision = revision + 1 "
            "WHERE workspace_id = :ws AND id = :gid"
        ),
        {"ws": str(workspace_id), "gid": str(goal_id), "cd": new_checks_done, "st": next_status, "na": next_at},
    )
    return {
        "goal_id": goal_id,
        "check_id": UUID(str(chk["id"])),
        "check_status": chk_status,
        "goal_status": next_status,
        "met": met,
        "checks_done": new_checks_done,
    }


def ensure_agent_subtask(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    agent_kind: str,
    scope: dict[str, Any],
    step_id: UUID | None = None,
    parent_id: UUID | None = None,
) -> UUID:
    """Idempotently spawn or reuse a bounded specialist subtask for a real run stage (restart-safe)."""
    if step_id is None:
        existing = conn.execute(
            text(
                "SELECT id FROM zo.agent_subtasks "
                "WHERE workspace_id = :ws AND run_id = :rid AND agent_kind = :ak AND step_id IS NULL "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"ws": str(workspace_id), "rid": str(run_id), "ak": agent_kind},
        ).scalar_one_or_none()
    else:
        existing = conn.execute(
            text(
                "SELECT id FROM zo.agent_subtasks "
                "WHERE workspace_id = :ws AND run_id = :rid AND agent_kind = :ak AND step_id = :sid "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"ws": str(workspace_id), "rid": str(run_id), "ak": agent_kind, "sid": str(step_id)},
        ).scalar_one_or_none()
    if existing is not None:
        return UUID(str(existing))
    return spawn_agent_subtask(
        conn,
        workspace_id=workspace_id,
        run_id=run_id,
        agent_kind=agent_kind,
        scope=scope,
        step_id=step_id,
        parent_id=parent_id,
    )


def complete_agent_subtask(
    conn: Connection,
    *,
    workspace_id: UUID,
    subtask_id: UUID,
    status: str = "completed",
    result: dict[str, Any] | None = None,
) -> None:
    """Record actual stage result and terminal status on a specialist subtask."""
    conn.execute(
        text(
            "UPDATE zo.agent_subtasks SET status = :st, result = CAST(:res AS jsonb), revision = revision + 1 "
            "WHERE workspace_id = :ws AND id = :stid AND status IN ('pending', 'running')"
        ),
        {"ws": str(workspace_id), "stid": str(subtask_id), "st": status, "res": json.dumps(result or {})},
    )


def fail_open_subtasks(conn: Connection, *, workspace_id: UUID, run_id: UUID, reason: str) -> int:
    """Mark pending/running subtasks failed when parent run blocks or fails."""
    res = conn.execute(
        text(
            "UPDATE zo.agent_subtasks SET status = 'failed', "
            "result = COALESCE(result, '{}'::jsonb) || CAST(:res AS jsonb), revision = revision + 1 "
            "WHERE workspace_id = :ws AND run_id = :rid AND status IN ('pending', 'running')"
        ),
        {"ws": str(workspace_id), "rid": str(run_id), "res": json.dumps({"reason": reason})},
    )
    return int(res.rowcount or 0)


def spawn_agent_subtask(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    agent_kind: str,
    scope: dict[str, Any],
    step_id: UUID | None = None,
    parent_id: UUID | None = None,
) -> UUID:
    """Create a bounded specialist subtask within the parent run's permissions & concurrency limit."""
    run_row = (
        conn.execute(
            text("SELECT status FROM zo.runs WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
            {"ws": str(workspace_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    if run_row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Parent run not found.")
    if run_row["status"] in ("cancelled", "completed", "failed", "blocked", "expired"):
        raise ApiProblem(
            status=409, code="RUN_TERMINAL", title="Parent run is terminal", detail="Cannot spawn subtask on a cancelled or finished run."
        )

    active_count = int(
        conn.execute(
            text("SELECT COUNT(*) FROM zo.agent_subtasks WHERE workspace_id = :ws AND run_id = :rid AND status IN ('pending', 'running')"),
            {"ws": str(workspace_id), "rid": str(run_id)},
        ).scalar_one()
    )
    if active_count >= MAX_CONCURRENT_SUBTASKS:
        raise ApiProblem(
            status=429,
            code="SUBTASK_CONCURRENCY_EXCEEDED",
            title="Subtask concurrency limit reached",
            detail=f"At most {MAX_CONCURRENT_SUBTASKS} active subtasks are permitted per run.",
        )

    row = (
        conn.execute(
            text(
                "INSERT INTO zo.agent_subtasks "
                "(workspace_id, run_id, step_id, parent_id, agent_kind, scope, status, attempt, revision) "
                "VALUES (:ws, :rid, :sid, :pid, :ak, CAST(:sc AS jsonb), 'running', 1, 1) RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(run_id),
                "sid": str(step_id) if step_id else None,
                "pid": str(parent_id) if parent_id else None,
                "ak": agent_kind,
                "sc": json.dumps(scope),
            },
        )
        .mappings()
        .one()
    )
    return UUID(str(row["id"]))


def propagate_parent_cancellation_to_subtasks(conn: Connection, *, workspace_id: UUID, run_id: UUID) -> int:
    """Cancel all pending/running specialist subtasks when the parent run is cancelled."""
    res = conn.execute(
        text(
            "UPDATE zo.agent_subtasks SET status = 'cancelled', "
            "result = COALESCE(result, '{}'::jsonb) || '{\"reason\": \"PARENT_RUN_CANCELLED\"}'::jsonb, "
            "revision = revision + 1 "
            "WHERE workspace_id = :ws AND run_id = :rid AND status IN ('pending', 'running')"
        ),
        {"ws": str(workspace_id), "rid": str(run_id)},
    )
    count = int(res.rowcount or 0)
    if count > 0:
        emit_run_event(
            conn,
            workspace_id=workspace_id,
            run_id=run_id,
            event_type="subtasks.cancelled",
            payload={"cancelled_count": count},
        )
    return count
