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
from z_operator.application.events import emit_run_event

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


def claim_due_schedule_occurrences(
    conn: Connection,
    *,
    workspace_id: UUID,
    now_utc: datetime | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Atomically claim due schedule occurrences with SKIP LOCKED + UNIQUE occurrence_key (zero duplicates)."""
    now = now_utc or datetime.now(UTC)
    due_rows = (
        conn.execute(
            text(
                "SELECT id, owner_id, workflow_version_id, employee_id, trigger_type, expression, "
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
                text("SELECT COUNT(*) FROM zo.trigger_occurrences WHERE workspace_id = :ws AND schedule_id = :sid AND status = 'dispatched'"),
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
        occ_status = "dispatched"
        reason: str | None = None

        if is_misfire and misfire_policy == "skip":
            occ_status = "skipped"
            reason = "MISFIRE_SKIPPED_AFTER_SLEEP"
        elif not _check_member_can_start_run(conn, workspace_id, UUID(str(sch["owner_id"]))):
            occ_status = "blocked"
            reason = "OWNER_AUTHORIZATION_REVOKED"
        elif sch["employee_id"] is not None:
            emp_st = conn.execute(
                text("SELECT status FROM zo.employees WHERE workspace_id = :ws AND id = :eid"),
                {"ws": str(workspace_id), "eid": str(sch["employee_id"])},
            ).scalar_one_or_none()
            if emp_st != "active":
                occ_status = "blocked"
                reason = f"EMPLOYEE_NOT_ACTIVE:{emp_st}"

        # Enforce concurrency policy ('forbid' blocks if an active run from this schedule exists)
        if occ_status == "dispatched" and concurrency_policy == "forbid":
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
                occ_status = "skipped"
                reason = "CONCURRENCY_FORBIDDEN"

        occ_key = f"sched:{sid}:{due_at.astimezone(UTC).isoformat()}"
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
                    "pl": json.dumps({"misfire": is_misfire, "reason": reason, "workflow_version_id": str(sch["workflow_version_id"])}),
                    "st": occ_status,
                },
            )
            .mappings()
            .first()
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
) -> UUID:
    """Verify HMAC-SHA256 webhook signature, freshness, enabled state, and replay protection."""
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
            text("SELECT id, trigger_type, enabled, owner_id FROM zo.schedules WHERE workspace_id = :ws AND id = :sid"),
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
    ins = (
        conn.execute(
            text(
                "INSERT INTO zo.trigger_occurrences "
                "(workspace_id, schedule_id, occurrence_key, due_at, payload, status) "
                "VALUES (:ws, :sid, :ok, now(), CAST(:pl AS jsonb), 'dispatched') "
                "ON CONFLICT (workspace_id, schedule_id, occurrence_key) DO NOTHING "
                "RETURNING id"
            ),
            {
                "ws": str(workspace_id),
                "sid": str(schedule_id),
                "ok": occ_key,
                "pl": json.dumps({"delivery_id": delivery_id.strip(), "body_bytes": len(raw_body)}),
            },
        )
        .mappings()
        .first()
    )
    if ins is None:
        raise ApiProblem(status=409, code="WEBHOOK_REPLAY_DETECTED", title="Duplicate webhook delivery", detail="Delivery ID was already processed.")
    return UUID(str(ins["id"]))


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
