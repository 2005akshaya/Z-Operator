"""R3 Control, Takeover, Lost-ACK/Crash Reconciliation & Local Browser Recovery."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.application.events import emit_run_event
from z_operator.application.fixture_write_browser import (
    FixtureConflictError,
    FixtureStatus,
    browser_fixture_compensate,
    browser_fixture_status,
)
from z_operator.application.runner_journal import RunnerAttemptJournal


def apply_runner_control_stopped(
    conn: Connection,
    *,
    workspace_id: UUID,
    device_id: UUID,
    session_id: UUID,
    run_id: UUID,
    job_id: UUID,
    fence: int,
    control_epoch: int,
    command_id: UUID,
    in_flight: bool,
    unknown_attempt_ids: list[UUID],
) -> dict[str, Any]:
    """Validate fence & control_epoch, apply pending control command, update session ownership, and flag unknown effects."""
    run_row = (
        conn.execute(
            text(
                "SELECT id, status, control_epoch FROM zo.runs "
                "WHERE workspace_id = :ws AND id = :rid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    if run_row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run does not exist.")
    if int(run_row["control_epoch"]) != control_epoch:
        raise ApiProblem(
            status=409,
            code="STALE_CONTROL_EPOCH",
            title="Stale control epoch",
            detail=f"Expected control_epoch {run_row['control_epoch']}, got {control_epoch}.",
        )

    sess_row = (
        conn.execute(
            text(
                "SELECT id, device_id, control_epoch, owner_kind, status FROM zo.browser_sessions "
                "WHERE workspace_id = :ws AND id = :sid AND run_id = :rid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "sid": str(session_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    if sess_row is None or UUID(str(sess_row["device_id"])) != device_id:
        raise ApiProblem(status=403, code="SCOPE_DENIED", title="Session device mismatch", detail="Runner does not own this session.")
    if int(sess_row["control_epoch"]) != control_epoch:
        raise ApiProblem(status=409, code="STALE_CONTROL_EPOCH", title="Stale session epoch", detail="Session epoch mismatch.")

    job_row = (
        conn.execute(
            text("SELECT id, fence, status FROM zo.jobs WHERE workspace_id = :ws AND id = :jid AND run_id = :rid FOR UPDATE"),
            {"ws": str(workspace_id), "jid": str(job_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    if job_row is None or int(job_row["fence"]) != fence:
        raise ApiProblem(status=409, code="STALE_FENCE", title="Stale worker fence", detail="Job fence no longer matches.")

    cmd_row = (
        conn.execute(
            text(
                "SELECT id, command, status FROM zo.control_commands "
                "WHERE workspace_id = :ws AND id = :cid AND run_id = :rid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "cid": str(command_id), "rid": str(run_id)},
        )
        .mappings()
        .first()
    )
    if cmd_row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Command not found", detail="Control command not found.")

    cmd_kind = str(cmd_row["command"])
    next_owner = "human" if cmd_kind == "takeover" else ("none" if cmd_kind == "cancel" else str(sess_row["owner_kind"]))
    next_sess_status = "manual" if cmd_kind == "takeover" else ("closed" if cmd_kind == "cancel" else "paused")
    next_run_status = "cancelled" if cmd_kind == "cancel" else "paused"

    conn.execute(
        text(
            "UPDATE zo.control_commands SET status = 'applied', applied_at = now(), "
            "result = CAST(:res AS jsonb) WHERE workspace_id = :ws AND id = :cid"
        ),
        {
            "ws": str(workspace_id),
            "cid": str(command_id),
            "res": json.dumps({"in_flight": in_flight, "unknown_attempt_count": len(unknown_attempt_ids), "epoch": str(control_epoch)}),
        },
    )
    conn.execute(
        text(
            "UPDATE zo.browser_sessions SET owner_kind = :own, status = :st "
            "WHERE workspace_id = :ws AND id = :sid"
        ),
        {"ws": str(workspace_id), "sid": str(session_id), "own": next_owner, "st": next_sess_status},
    )
    conn.execute(
        text(
            "UPDATE zo.runs SET status = CAST(:st AS zo.run_state), "
            "ended_at = CASE WHEN :st = 'cancelled' THEN COALESCE(ended_at, now()) ELSE ended_at END "
            "WHERE workspace_id = :ws AND id = :rid"
        ),
        {"ws": str(workspace_id), "rid": str(run_id), "st": next_run_status},
    )

    flagged_unknown = 0
    for att_id in unknown_attempt_ids:
        updated = conn.execute(
            text(
                "UPDATE zo.action_attempts SET status = 'reconciling', effect = 'unknown' "
                "WHERE workspace_id = :ws AND id = :aid AND run_id = :rid RETURNING id"
            ),
            {"ws": str(workspace_id), "aid": str(att_id), "rid": str(run_id)},
        ).first()
        if updated is not None:
            flagged_unknown += 1
            conn.execute(
                text(
                    "INSERT INTO zo.exceptions (workspace_id, run_id, attempt_id, code, severity, status, detail, revision) "
                    "VALUES (:ws, :rid, :aid, 'UNKNOWN_EXTERNAL_EFFECT', 'error', 'open', CAST(:dt AS jsonb), 1)"
                ),
                {
                    "ws": str(workspace_id),
                    "rid": str(run_id),
                    "aid": str(att_id),
                    "dt": json.dumps({"effect_state": "unknown", "source": "control.stopped", "command_id": str(command_id)}),
                },
            )

    emit_run_event(
        conn,
        workspace_id=workspace_id,
        run_id=run_id,
        event_type="command.changed",
        payload={"command_id": str(command_id), "command": cmd_kind, "status": "applied", "control_epoch": str(control_epoch)},
        bump_revision=False,
    )
    emit_run_event(
        conn,
        workspace_id=workspace_id,
        run_id=run_id,
        event_type="session.changed",
        payload={"session_id": str(session_id), "owner_kind": next_owner, "status": next_sess_status, "control_epoch": str(control_epoch)},
        bump_revision=False,
    )
    emit_run_event(
        conn,
        workspace_id=workspace_id,
        run_id=run_id,
        event_type="run.state_changed",
        payload={"status": next_run_status, "previous": str(run_row["status"]), "control_epoch": str(control_epoch)},
        bump_revision=True,
    )
    return {
        "command_id": command_id,
        "run_status": next_run_status,
        "owner_kind": next_owner,
        "flagged_unknown": flagged_unknown,
    }


def reconcile_crashed_runner_attempt(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    attempt_id: UUID,
    journal: RunnerAttemptJournal,
    port: int,
    fixture_path: Path,
    expected_after: FixtureStatus = "contacted",
) -> dict[str, Any]:
    """Recover after a lost ACK or runner crash by independent Chromium observation; NEVER blindly retries."""
    j_state = journal.state(attempt_id)
    if j_state is None:
        return {"reconciled": False, "reason": "NOT_IN_JOURNAL"}
    if j_state == "verified":
        return {"reconciled": True, "effect": "applied", "already_verified": True}

    # Independent read-only Chromium observation (submit=False)
    observed = asyncio.run(browser_fixture_status(port, fixture_path, submit=False, budget=12))
    if observed == expected_after:
        journal.mark_verified(attempt_id)
        conn.execute(
            text(
                "UPDATE zo.action_attempts SET status = 'closed', effect = 'applied', "
                "after_ref = CAST(:af AS jsonb), finished_at = now() "
                "WHERE workspace_id = :ws AND id = :aid AND run_id = :rid"
            ),
            {"ws": str(workspace_id), "aid": str(attempt_id), "rid": str(run_id), "af": json.dumps({"status": observed})},
        )
        return {"reconciled": True, "effect": "applied", "observed": observed}

    # Effect not confirmed -> keep unknown and open exception; NEVER blindly retry
    conn.execute(
        text(
            "UPDATE zo.action_attempts SET status = 'reconciling', effect = 'unknown' "
            "WHERE workspace_id = :ws AND id = :aid AND run_id = :rid"
        ),
        {"ws": str(workspace_id), "aid": str(attempt_id), "rid": str(run_id)},
    )
    conn.execute(
        text(
            "INSERT INTO zo.exceptions (workspace_id, run_id, attempt_id, code, severity, status, detail, revision) "
            "VALUES (:ws, :rid, :aid, 'UNKNOWN_EXTERNAL_EFFECT', 'error', 'open', CAST(:dt AS jsonb), 1)"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(run_id),
            "aid": str(attempt_id),
            "dt": json.dumps({"effect_state": "unknown", "observed": observed, "reason": "POST_CRASH_UNCONFIRMED"}),
        },
    )
    return {"reconciled": False, "effect": "unknown", "observed": observed}


def execute_chromium_guarded_compensation(
    conn: Connection,
    *,
    workspace_id: UUID,
    recovery_run_id: UUID,
    compensation_attempt_id: UUID,
    original_change_id: UUID,
    port: int,
    fixture_path: Path,
) -> dict[str, Any]:
    """Execute P08 guarded Chromium compensation (`contacted -> pending`), blocking on external conflict."""
    orig = (
        conn.execute(
            text(
                "SELECT id, run_id, attempt_id, target_ref, before_state, after_state "
                "FROM zo.change_receipts WHERE workspace_id = :ws AND id = :cid"
            ),
            {"ws": str(workspace_id), "cid": str(original_change_id)},
        )
        .mappings()
        .first()
    )
    if orig is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Change receipt not found", detail="Original change receipt missing.")

    try:
        after_status = asyncio.run(browser_fixture_compensate(port, fixture_path, budget=15))
    except FixtureConflictError as exc:
        raise ApiProblem(
            status=409,
            code="EXTERNAL_CONFLICT",
            title="External conflict detected before compensation",
            detail=f"Expected fixture status 'contacted', observed '{exc.observed}'. Zero writes performed.",
        ) from exc

    comp_id = conn.execute(
        text(
            "INSERT INTO zo.change_receipts "
            "(workspace_id, run_id, attempt_id, before_state, after_state, target_ref, effect, reversible) "
            "VALUES (:ws, :rid, :aid, '{\"status\":\"contacted\"}', CAST(:af AS jsonb), CAST(:tr AS jsonb), 'compensated', false) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(recovery_run_id),
            "aid": str(compensation_attempt_id),
            "af": json.dumps({"status": after_status}),
            "tr": json.dumps(orig["target_ref"] if isinstance(orig["target_ref"], dict) else {}),
        },
    ).scalar_one()
    emit_run_event(
        conn,
        workspace_id=workspace_id,
        run_id=recovery_run_id,
        event_type="change.recorded",
        payload={"change_id": str(comp_id), "compensated_change_id": str(original_change_id), "effect": "compensated"},
    )
    return {"compensation_change_id": UUID(str(comp_id)), "after_status": after_status}

