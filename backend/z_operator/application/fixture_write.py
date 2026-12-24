"""Consume one exact B4 grant for the managed R1 fixture and verify its effect."""
from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import Connection, text

from z_operator.application.events import emit_run_event
from z_operator.application.fixture_write_browser import FIXTURE_CANDIDATE, PAGE, browser_fixture_status
from z_operator.application.guarded_execution import compute_action_digest, ensure_synthetic_device, submit_action_proposal
from z_operator.application.local_browser import FixtureBrowserError
from z_operator.infrastructure.db import DatabaseRegistry

if TYPE_CHECKING:
    from z_operator.worker.engine import ClaimedJob


def prepare_fixture_approval(
    conn: Connection, *, workspace_id: UUID, run_id: UUID, owner_id: UUID,
    site_id: UUID, step_id: UUID, port: int, epoch: int,
) -> None:
    """Bind the managed fixture's observed pending status to a single approval."""
    origin = f"http://127.0.0.1:{port}"
    device_id = ensure_synthetic_device(conn, workspace_id=workspace_id, owner_id=owner_id)
    common = {"ws": workspace_id, "run": run_id, "site": site_id, "step": step_id, "epoch": epoch, "origin": origin, "page": PAGE}
    session_id = conn.execute(text(
        "INSERT INTO zo.browser_sessions (workspace_id, run_id, device_id, site_id, mode, status, control_epoch, "
        "owner_kind, session_ref, current_origin, expires_at) "
        "VALUES (:ws, :run, :device, :site, 'local', 'active', :epoch, 'agent', 'r1-managed-status-fixture', :origin, "
        "now() + interval '15 minutes') RETURNING id"
    ), {**common, "device": device_id}).scalar_one()
    observation_id = conn.execute(text(
        "INSERT INTO zo.browser_observations (workspace_id, session_id, revision, page_ref, origin, frame_ref, dom, observed_at, expires_at) "
        "VALUES (:ws, :session, 1, :page, :origin, 'main', '{\"status\":\"pending\"}', now(), now() + interval '15 minutes') RETURNING id"
    ), {**common, "session": session_id}).scalar_one()
    outcome = submit_action_proposal(
        conn, workspace_id=workspace_id, run_id=run_id, requested_by=owner_id, action_kind="submit",
        target={"observation_id": str(observation_id), "observation_revision": "1", "origin": origin, "page_ref": PAGE,
                "frame_ref": "main", "candidate_id": FIXTURE_CANDIDATE,
                "semantic": {"role": "button", "name": "Apply status", "label": "pending"}},
        parameters={}, expected_postcondition={"kind": "value_equals", "field": "status", "expected": "contacted", "timeout_ms": 5000},
        before_state={"status": "pending"}, after_state={"status": "contacted"},
        step_id=step_id, session_id=session_id, observation_id=observation_id,
    )
    if outcome.approval_request_id is None or outcome.decision != "require_approval":
        raise FixtureBrowserError("Fixture submission must require exact human approval.")
    conn.execute(text("UPDATE zo.run_steps SET status = 'waiting', started_at = now(), revision = revision + 1 "
                      "WHERE workspace_id = :ws AND id = :step"), common)
    conn.execute(text("UPDATE zo.runs SET status = 'awaiting_approval', started_at = COALESCE(started_at, now()) "
                      "WHERE workspace_id = :ws AND id = :run"), common)
    emit_run_event(conn, workspace_id=workspace_id, run_id=run_id, event_type="run.state_changed",
                   payload={"status": "awaiting_approval", "reason": "fixture_write_review"}, bump_revision=True)


def _authority(
    conn: Connection, job: ClaimedJob, worker_id: UUID, port: int, *, consumed: bool = False,
) -> dict[str, Any] | None:
    """Revalidate execution scope using current database state, never message claims."""
    row = conn.execute(text(
        "SELECT g.id AS grant_id, g.digest, g.used_at, p.id AS proposal_id, p.target, p.parameters, "
        "p.expected_postcondition, p.action_kind, p.digest AS proposal_digest, p.item_id, p.step_id, s.id AS session_id, "
        "a.id AS approval_id, a.digest AS approval_digest, a.diff, o.id AS observation_id, o.revision AS observation_revision, "
        "LEAST(j.lease_until, j.deadline, g.expires_at, a.expires_at, s.expires_at, o.expires_at, r.deadline) AS expires "
        "FROM zo.jobs j JOIN zo.action_grants g ON g.workspace_id = j.workspace_id AND g.job_id = j.id "
        "JOIN zo.action_proposals p ON p.workspace_id = g.workspace_id AND p.id = g.proposal_id AND p.run_id = j.run_id "
        "JOIN zo.approval_requests a ON a.workspace_id = g.workspace_id AND a.id = g.approval_id AND a.proposal_id = p.id "
        "JOIN zo.approval_decisions ad ON ad.workspace_id = a.workspace_id AND ad.request_id = a.id AND ad.decision = 'approve' "
        "JOIN zo.runs r ON r.workspace_id = j.workspace_id AND r.id = j.run_id "
        "JOIN zo.plan_versions v ON v.workspace_id = r.workspace_id AND v.id = r.plan_id AND v.policy_id = r.policy_id "
        "JOIN zo.run_steps step ON step.workspace_id = r.workspace_id AND step.run_id = r.id AND step.id = p.step_id "
        "JOIN zo.workspace_settings ws ON ws.workspace_id = r.workspace_id AND ws.policy_id = r.policy_id "
        "JOIN zo.policy_versions pol ON pol.workspace_id = ws.workspace_id AND pol.id = ws.policy_id "
        "JOIN zo.browser_sessions s ON s.workspace_id = p.workspace_id AND s.id = p.session_id AND s.run_id = r.id "
        "JOIN zo.devices d ON d.workspace_id = s.workspace_id AND d.id = s.device_id AND d.id = g.device_id "
        "JOIN zo.browser_observations o ON o.workspace_id = p.workspace_id AND o.id = p.observation_id AND o.session_id = s.id "
        "JOIN zo.site_scopes site ON site.workspace_id = s.workspace_id AND site.id = s.site_id "
        "WHERE j.workspace_id = :ws AND j.id = :job AND j.run_id = :run AND j.kind = 'action.dispatch' "
        "AND j.status = 'leased' AND j.fence = :fence AND j.payload->>'claimed_by' = :worker AND g.fence = j.fence "
        "AND g.revoked_at IS NULL AND (g.used_at IS NOT NULL) = :consumed AND a.status = :approval_state "
        "AND LEAST(j.lease_until, j.deadline, g.expires_at, a.expires_at, s.expires_at, o.expires_at, r.deadline) > clock_timestamp() "
        "AND s.session_ref = 'r1-managed-status-fixture' AND step.status = 'waiting' "
        "AND jsonb_array_length(v.graph->'nodes') = 1 AND v.graph->'nodes'->0->>'kind' = 'submit' "
        "AND r.kind = 'real' AND r.status = 'awaiting_approval' AND r.browser_mode = 'local' AND r.cancel_requested_at IS NULL "
        "AND g.control_epoch = r.control_epoch AND s.control_epoch = r.control_epoch AND s.owner_kind = 'agent' "
        "AND a.requested_by = r.owner_id AND ad.reviewer_id <> r.owner_id AND ad.digest = a.digest "
        "AND s.status = 'active' AND d.status = 'active' AND site.enabled AND site.origin = :origin AND s.current_origin = :origin "
        "AND v.graph->'nodes'->0->'arguments'->'frozen_scope'->'site_origins'->>CAST(site.id AS text) = :origin "
        "AND site.capabilities @> '[\"observe\", \"select\", \"submit\"]'::jsonb "
        "AND (site.restrictions->'allowed_paths' ? '/' OR site.restrictions->'allowed_paths' ? :page) "
        "AND NOT COALESCE(pol.rules->'deny_action_kinds' ?| ARRAY['observe', 'select', 'submit'], false) "
        "AND (COALESCE(jsonb_array_length(pol.rules->'allowed_site_ids'), 0) = 0 "
        "     OR pol.rules->'allowed_site_ids' ? CAST(site.id AS text)) "
        "AND o.origin = :origin AND o.page_ref = :page AND o.frame_ref = 'main' "
        "AND NOT EXISTS (SELECT 1 FROM zo.browser_observations newer WHERE newer.workspace_id = o.workspace_id "
        "                AND newer.session_id = o.session_id AND newer.revision > o.revision) "
        "AND EXISTS (SELECT 1 FROM zo.memberships m JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
        "JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
        "JOIN zo.permissions perm ON perm.id = rp.permission_id "
        "WHERE m.workspace_id = r.workspace_id AND m.id = r.owner_id AND m.status = 'active' AND perm.code = 'run.start') "
        "AND EXISTS (SELECT 1 FROM zo.memberships m JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
        "JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
        "JOIN zo.permissions perm ON perm.id = rp.permission_id "
        "WHERE m.workspace_id = r.workspace_id AND m.id = ad.reviewer_id AND m.status = 'active' AND perm.code = 'approval.decide') "
        "FOR UPDATE OF j, g, a, r, s"
    ), {
        "ws": job.workspace_id, "job": job.id, "run": job.run_id, "fence": job.fence, "worker": str(worker_id),
        "origin": f"http://127.0.0.1:{port}", "page": PAGE, "consumed": consumed,
        "approval_state": "consumed" if consumed else "approved",
    }).mappings().first()
    if row is None or job.run_id is None:
        return None
    expected_target = {
        "observation_id": str(row["observation_id"]), "observation_revision": str(row["observation_revision"]),
        "origin": f"http://127.0.0.1:{port}", "page_ref": PAGE, "frame_ref": "main",
        "candidate_id": FIXTURE_CANDIDATE, "semantic": {"role": "button", "name": "Apply status", "label": "pending"},
    }
    expected_post = {"kind": "value_equals", "field": "status", "expected": "contacted", "timeout_ms": 5000}
    if (
        row["action_kind"] != "submit" or row["target"] != expected_target or row["parameters"] != {}
        or row["expected_postcondition"] != expected_post
        or row["diff"].get("before") != {"status": "pending"} or row["diff"].get("after") != {"status": "contacted"}
        or bytes(row["digest"]) != bytes(row["approval_digest"]) or bytes(row["digest"]) != bytes(row["proposal_digest"])
        or bytes(row["digest"]) != compute_action_digest(run_id=job.run_id, action_kind="submit", target=expected_target,
                                                         parameters={}, expected_postcondition=expected_post)
    ):
        return None
    return dict(row)


def execute_fixture_dispatch(
    db: DatabaseRegistry, job: ClaimedJob, worker_id: UUID, port: int, path: Path,
) -> bool:
    """Run the approved fixture update. A reserved attempt is never submitted twice."""
    if job.run_id is None:
        return False
    run_id: UUID = job.run_id
    params = {"ws": job.workspace_id, "run": run_id, "job": job.id, "fence": job.fence}

    def finish_job(conn: Connection, status: str) -> None:
        conn.execute(text("UPDATE zo.jobs SET status = :status, lease_until = NULL "
                          "WHERE workspace_id = :ws AND id = :job AND fence = :fence"), {**params, "status": status})

    def record_exception(conn: Connection, code: str, attempt_id: UUID | None) -> None:
        conn.execute(text(
            "INSERT INTO zo.exceptions (workspace_id, run_id, attempt_id, code, severity, status, detail, revision) "
            "VALUES (:ws, :run, :attempt, :code, 'error', 'open', CAST(:detail AS jsonb), 1)"
        ), {**params, "attempt": attempt_id, "code": code,
            "detail": json.dumps({"effect_state": "unknown" if attempt_id else "not_started"})})
        if conn.execute(text(
            "UPDATE zo.runs SET status = 'blocked', verification = 'unknown', ended_at = now() "
            "WHERE workspace_id = :ws AND id = :run AND status = 'awaiting_approval' RETURNING id"
        ), params).first():
            emit_run_event(conn, workspace_id=job.workspace_id, run_id=run_id, event_type="run.state_changed",
                           payload={"status": "blocked", "reason": code}, bump_revision=True)

    with db.worker_tx(workspace_id=job.workspace_id) as conn:
        eligible = _authority(conn, job, worker_id, port)
        if not eligible:
            finish_job(conn, "dead")
            return False
        observation_budget = min(14, int((eligible["expires"] - datetime.now(UTC)).total_seconds()) - 1)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        observed = asyncio.run(browser_fixture_status(port, path, submit=False, budget=observation_budget)) if observation_budget > 0 else None
    except (FixtureBrowserError, ImportError, OSError):
        observed = None
    with db.worker_tx(workspace_id=job.workspace_id) as conn:
        current = _authority(conn, job, worker_id, port)
        dispatch_budget = min(14, int((current["expires"] - datetime.now(UTC)).total_seconds()) - 1) if current else 0
        if not current or observed != "pending" or dispatch_budget <= 0:
            if current:
                record_exception(conn, "STALE_FIXTURE_TARGET" if observed else "FIXTURE_OBSERVATION_FAILED", None)
            finish_job(conn, "dead")
            return False
        attempt_id: UUID = conn.execute(text(
            "INSERT INTO zo.action_attempts (workspace_id, grant_id, run_id, proposal_id, attempt_no, status, effect, before_ref, dispatch_at) "
            "VALUES (:ws, :grant, :run, :proposal, 1, 'reconciling', 'unknown', '{\"status\":\"pending\"}', now()) RETURNING id"
        ), {**params, "grant": current["grant_id"], "proposal": current["proposal_id"]}).scalar_one()
        conn.execute(text("UPDATE zo.action_grants SET used_at = now() WHERE workspace_id = :ws AND id = :grant"),
                     {**params, "grant": current["grant_id"]})
        conn.execute(text("UPDATE zo.approval_requests SET status = 'consumed', revision = revision + 1 "
                          "WHERE workspace_id = :ws AND id = :approval"), {**params, "approval": current["approval_id"]})

    def apply_if_authorized(apply: Callable[[], bool]) -> bool:
        with db.worker_tx(workspace_id=job.workspace_id) as conn:
            if _authority(conn, job, worker_id, port, consumed=True) is None:
                return False
            return apply()

    try:
        applied = asyncio.run(browser_fixture_status(
            port, path, submit=True, budget=dispatch_budget, apply_authorized=apply_if_authorized,
        )) == "contacted"
    except (FixtureBrowserError, ImportError):
        applied = False
    with db.worker_tx(workspace_id=job.workspace_id) as conn:
        current = _authority(conn, job, worker_id, port, consumed=True)
        if not applied or current is None:
            record_exception(conn, "UNKNOWN_EXTERNAL_EFFECT", attempt_id)
            finish_job(conn, "dead")
            return False
        conn.execute(text("UPDATE zo.action_attempts SET status = 'closed', effect = 'applied', "
                          "after_ref = '{\"status\":\"contacted\"}', finished_at = now() WHERE workspace_id = :ws AND id = :attempt"),
                     {**params, "attempt": attempt_id})
        change_id = conn.execute(text(
            "INSERT INTO zo.change_receipts (workspace_id, run_id, attempt_id, item_id, before_state, after_state, "
            "target_ref, effect, reversible) VALUES (:ws, :run, :attempt, :item, '{\"status\":\"pending\"}', "
            "'{\"status\":\"contacted\"}', CAST(:target AS jsonb), 'applied', false) RETURNING id"
        ), {**params, "attempt": attempt_id, "item": current["item_id"], "target": json.dumps(current["target"])}).scalar_one()
        emit_run_event(conn, workspace_id=job.workspace_id, run_id=job.run_id, event_type="change.recorded",
                       payload={"change_id": str(change_id), "attempt_id": str(attempt_id), "reversible": False})
        conn.execute(text("UPDATE zo.run_steps SET status = 'completed', ended_at = now(), revision = revision + 1 "
                          "WHERE workspace_id = :ws AND id = :step"), {**params, "step": current["step_id"]})
        conn.execute(text("UPDATE zo.browser_sessions SET status = 'closed', owner_kind = 'none' "
                          "WHERE workspace_id = :ws AND id = :session"), {**params, "session": current["session_id"]})
        conn.execute(text("UPDATE zo.runs SET status = 'completed', verification = 'pass', ended_at = now() "
                          "WHERE workspace_id = :ws AND id = :run"), params)
        emit_run_event(conn, workspace_id=job.workspace_id, run_id=job.run_id, event_type="run.state_changed",
                       payload={"status": "completed", "verification": "pass"}, bump_revision=True)
        finish_job(conn, "done")
        return True
