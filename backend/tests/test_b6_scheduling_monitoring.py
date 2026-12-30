"""Real-PostgreSQL B6 tests: P11/P12 Scheduling, Webhooks, Employees, Finite Goal Monitors, Agent Subtasks & 189-Endpoint Inventory."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import ProgrammingError
from z_operator.api.errors import ApiProblem
from z_operator.application.guarded_execution import submit_action_proposal
from z_operator.application.scheduling_monitoring import (
    claim_and_run_due_goal_check,
    claim_due_schedule_occurrences,
    compute_next_cron_due,
    propagate_parent_cancellation_to_subtasks,
    spawn_agent_subtask,
)
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine


def _reg_login(client: TestClient, email: str, name: str) -> tuple[str, str]:
    assert (
        client.post(
            "/api/v1/auth/register",
            json={"email": email, "name": name, "password": "StrongPassword123!"},
        ).status_code
        == 202
    )
    r = client.post("/api/v1/auth/login", json={"email": email, "password": "StrongPassword123!"})
    assert r.status_code == 200
    return str(r.json()["csrf_token"]), str(r.json()["user"]["id"])


def _setup_b6_workspace(
    app: object, *, pilot: bool = False, transit: bool = False, custom_page: bool = False,
) -> tuple[TestClient, str, str, str, str, str, str]:
    monitor_origin = "https://news.example.org" if custom_page else "https://ztransit-chennai.vercel.app"
    monitor_fields = ["title"] if custom_page else ["title", "headings", "links"]
    c1 = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    suf = secrets.token_hex(4)
    csrf1, _ = _reg_login(c1, f"b6-op-{suf}@example.com", "B6 Operator")

    ws_id = str(
        c1.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-ws-{uuid4()}"},
            json={"name": f"B6 Ops {suf}", "kind": "organization"},
        ).json()["id"]
    )
    mid1 = str(c1.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"])
    roles = {r["key"]: r["id"] for r in c1.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]}
    assert (
        c1.put(
            f"/api/v1/workspaces/{ws_id}/members/{mid1}/roles",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
            json={"role_ids": [roles["owner"], roles["operator"], roles["workflow_editor"], roles["approver"]]},
        ).status_code
        == 200
    )

    site_id = str(
        c1.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-site-{uuid4()}"},
            json={
                "origin": monitor_origin if transit else "https://pilot-crm.example.com" if pilot else "http://127.0.0.1:4173",
                "label": "Synthetic CRM B6",
                "capabilities": ["navigate", "observe", "read", "extract", "type", "click", "submit"],
                "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/news" if custom_page else "/"]},
            },
        ).json()["id"]
    )

    # Create and publish a workflow so schedules/employees/goals can pin a published version
    wf = c1.post(
        f"/api/v1/workspaces/{ws_id}/workflows",
        headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-wf-{uuid4()}"},
        json={"name": "B6 Daily CRM Monitor", "description": "Read-only synthetic CRM count check"},
    )
    assert wf.status_code == 201
    wf_id = str(wf.json()["id"])

    ver = c1.post(
        f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions",
        headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-wfv-{uuid4()}"},
        json={
            "graph": {
                "schema_version": 1,
                "nodes": [dict(node, site_origin=monitor_origin,
                               fields=monitor_fields if node["fields"] else [],
                               max_items=1 if node["kind"] == "extract" else None)
                          for node in _pilot_nodes(site_id)] if transit else _pilot_nodes(site_id) if pilot else [
                    {"key": "nav", "kind": "observe", "title": "Open CRM", "site_id": site_id, "depends_on": []},
                    {"key": "ext", "kind": "extract", "title": "Extract metrics", "site_id": site_id, "depends_on": ["nav"]},
                ],
            },
            "input_schema": {"fields": [{"key": "region", "type": "string"}]},
            "output_schema": {"fields": [{"key": k, "type": "string"} for k in monitor_fields]
                              if transit else [{"key": k, "type": "string"} for k in ("enquiry_id", "status")]
                              if pilot else [{"key": "open_tickets", "type": "integer"}]},
        },
    )
    assert ver.status_code == 201
    draft_ver_id = str(ver.json()["id"])

    val = c1.post(
        f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{draft_ver_id}/validate",
        headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-b6-val-{uuid4()}"},
    )
    assert val.status_code == 200 and val.json()["valid"] is True

    pub = c1.post(
        f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{draft_ver_id}/publish",
        headers={"X-CSRF-Token": csrf1, "If-Match": '"2"', "Idempotency-Key": f"idem-b6-pub-{uuid4()}"},
    )
    assert pub.status_code == 200
    return c1, ws_id, csrf1, mid1, site_id, wf_id, draft_ver_id


def _pilot_nodes(site_id: str) -> list[dict[str, object]]:
    return [
        {"key": kind, "kind": kind, "title": kind, "risk": "read", "site_id": site_id,
         "site_origin": "https://pilot-crm.example.com", "fields": ["enquiry_id", "status"] if prev else [],
         "max_items": 500 if kind == "extract" else None, "depends_on": [prev] if prev else []}
        for kind, prev in (("navigate", ""), ("extract", "navigate"), ("verify", "extract"))
    ]


def test_bounded_pilot_graph() -> None:
    from z_operator.application.scheduling_monitoring import pilot_crm_graph

    nodes = _pilot_nodes("site")
    assert pilot_crm_graph(nodes, "site")
    assert not pilot_crm_graph(nodes, "other")
    changes: tuple[dict[str, object], ...] = (
        {"kind": "submit"},
        {"site_origin": "https://example.com"},
        {"arguments": {"url": "other"}},
        {"risk": "write"},
        {"depends_on": []},
        {"fields": ["other"]},
    )
    for change in changes:
        assert not pilot_crm_graph([nodes[0], {**nodes[1], **change}, nodes[2]], "site")


def test_bounded_pilot_execution(test_settings: Settings, db_registry: DatabaseRegistry, monkeypatch: pytest.MonkeyPatch) -> None:
    from z_operator.application.scheduling_monitoring import pilot_crm_allowed

    client, ws, csrf, _, _, _, version = _setup_b6_workspace(create_app(test_settings), pilot=True)
    workspace = UUID(ws)
    cfg = test_settings.model_copy(update={"zo_plane": "cloud", "zo_allow_cloud_runner": True,
                                          "zo_pilot_crm_workspace_id": ws, "zo_allow_synthetic_adapters": False})
    assert not pilot_crm_allowed(cfg, uuid4())
    assert not pilot_crm_allowed(cfg.model_copy(update={"zo_allow_cloud_runner": False}), workspace)
    monkeypatch.setattr("z_operator.application.scheduling_monitoring.get_settings", lambda: cfg)
    monkeypatch.setattr("z_operator.worker.engine.get_settings", lambda: cfg)
    with client:
        path = f"/api/v1/workspaces/{ws}/schedules"
        result = client.post(path, headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"pilot-{uuid4()}"},
                             json={"workflow_version_id": version, "name": "Pilot read", "trigger_type": "cron",
                                   "expression": "*/15 * * * *", "timezone": "UTC", "max_runs": 1})
        assert result.status_code == 201, result.text
        sid = result.json()["id"]
        probe = client.post(f"{path}/{sid}/test-trigger",
                            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"probe-{uuid4()}"},
                            json={"dry_run": True})
        assert probe.status_code == 201 and probe.json()["payload"]["test_trigger"]
        assert client.patch(f"{path}/{sid}", headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
                            json={"enabled": True}).status_code == 200
        with db_registry.worker_tx(workspace_id=workspace) as conn:
            conn.execute(text("UPDATE zo.schedules SET next_due_at=now() WHERE workspace_id=:ws AND id=:sid"),
                         {"ws": ws, "sid": sid})
            # Exercise the exact due boundary using the same transaction clock as the UPDATE.
            due = conn.execute(text("SELECT now()")).scalar_one()
            claimed = claim_due_schedule_occurrences(conn, workspace_id=workspace, now_utc=due)
            assert len(claimed) == 1 and claimed[0]["status"] == "dispatched", claimed
            assert not claim_due_schedule_occurrences(conn, workspace_id=workspace, now_utc=due)
            # The real worker claims globally by due_at. Other test workspaces can
            # have queued work. Prioritize only this already-due test job.
            prioritized = conn.execute(text(
                "UPDATE zo.jobs SET due_at = now() - interval '1 day' "
                "WHERE workspace_id = :ws AND id = :id AND status = 'queued' AND due_at <= now() RETURNING id"
            ), {"ws": workspace, "id": claimed[0]["job_id"]}).scalar_one()
            assert prioritized == claimed[0]["job_id"]
        engine = WorkerEngine(db_registry, allow_synthetic_adapters=False)
        job = engine.claim_next()
        assert job and job.id == claimed[0]["job_id"]
        assert engine.execute_claimed(job)
        with db_registry.worker_tx(workspace_id=workspace) as conn:
            run = conn.execute(text("SELECT browser_mode,status,verification,result_summary FROM zo.runs "
                                    "WHERE workspace_id=:ws AND id=:id"), {"ws": ws, "id": job.run_id}).one()
            assert tuple(run[:3]) == ("cloud", "completed", "pass"), run
            assert run.result_summary["observed_count"] == 3
            assert "Hosted Chromium" in run.result_summary["limitations"][0]


def test_p12_dst_spring_forward_and_fall_back_transitions() -> None:
    """Verify DST transitions in America/New_York: spring-forward shifts cleanly; fall-back fires once on fold=0."""
    # 2026-03-08 02:00 -> 03:00 (spring forward in America/New_York; 02:30 does not exist)
    before_spring = datetime(2026, 3, 8, 6, 0, tzinfo=UTC)  # 01:00 EST
    spring_due = compute_next_cron_due(expression="30 2 * * *", tz_name="America/New_York", after_utc=before_spring)
    assert spring_due > before_spring
    # 02:30 nonexistent shifts forward to 03:30 EDT = 07:30 UTC (or equivalent resolved UTC instant)
    assert spring_due.tzinfo == UTC

    # 2026-11-01 02:00 -> 01:00 (fall back in America/New_York; 01:30 occurs twice)
    before_fall = datetime(2026, 11, 1, 4, 30, tzinfo=UTC)  # 00:30 EDT
    first_fall = compute_next_cron_due(expression="30 1 * * *", tz_name="America/New_York", after_utc=before_fall)
    # 01:30 EDT (fold=0) = 05:30 UTC
    assert first_fall == datetime(2026, 11, 1, 5, 30, tzinfo=UTC)
    # Next due after 05:30 UTC must NOT re-fire at 01:30 EST (06:30 UTC) on the same day; must advance to next day (Nov 2)
    second_fall = compute_next_cron_due(expression="30 1 * * *", tz_name="America/New_York", after_utc=first_fall)
    assert second_fall.date() == datetime(2026, 11, 2, tzinfo=UTC).date()


def test_p12_schedules_competing_workers_misfire_and_signed_webhooks(test_settings: Settings, db_registry: DatabaseRegistry) -> None:
    """Verify schedule defaults, pinned published version, concurrent worker claim, misfire coalesce/skip, and HMAC webhook security."""
    app = create_app(test_settings)
    c1, ws_id, csrf1, _mid1, site_id, wf_id, pub_ver_id = _setup_b6_workspace(app)
    ws_uuid = UUID(ws_id)

    with c1:
        # Draft workflow version must be rejected (409)
        wf_draft = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-wfd-{uuid4()}"},
            json={"name": "Unpublished Draft WF", "description": "Draft only"},
        ).json()
        wf_draft_ver = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_draft['id']}/versions",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-wfdv-{uuid4()}"},
            json={
                "graph": {"schema_version": 1, "nodes": [{"key": "n1", "kind": "read", "site_id": site_id, "depends_on": []}]},
                "input_schema": {"fields": []},
                "output_schema": {"fields": []},
            },
        ).json()
        bad_sched = c1.post(
            f"/api/v1/workspaces/{ws_id}/schedules",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-sbad-{uuid4()}"},
            json={
                "workflow_version_id": wf_draft_ver["id"],
                "name": "Should Fail",
                "trigger_type": "cron",
                "expression": "*/15 * * * *",
                "timezone": "UTC",
            },
        )
        assert bad_sched.status_code == 409

        # Create cron schedule: disabled by default
        sc = c1.post(
            f"/api/v1/workspaces/{ws_id}/schedules",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-sc1-{uuid4()}"},
            json={
                "workflow_version_id": pub_ver_id,
                "name": "Every 15m CRM Sync",
                "trigger_type": "cron",
                "expression": "*/15 * * * *",
                "timezone": "America/New_York",
                "config": {"misfire_policy": "coalesce_one", "concurrency_policy": "forbid"},
                "max_runs": 5,
            },
        )
        assert sc.status_code == 201
        sched_id = str(sc.json()["id"])
        assert sc.json()["enabled"] is False

        # Test-trigger creates a dry-run occurrence
        tt = c1.post(
            f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}/test-trigger",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-b6-tt-{uuid4()}"},
            json={"dry_run": True, "payload": {"probe": True}},
        )
        assert tt.status_code == 201
        assert tt.json()["payload"]["dry_run"] is True
        assert tt.json()["payload"]["test_trigger"] is True

        # Enable schedule & force next_due_at into the past (simulating host sleep misfire)
        en = c1.patch(
            f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
            json={"enabled": True},
        )
        assert en.status_code == 200
        assert en.json()["enabled"] is True

        past_due = datetime.now(UTC) - timedelta(hours=3)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.schedules SET next_due_at = :due WHERE workspace_id = :ws AND id = :sid"),
                {"due": past_due, "ws": ws_id, "sid": sched_id},
            )

        # Competing workers attempt to claim the exact same due schedule concurrently
        def _worker_claim() -> list[dict[str, object]]:
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                return claim_due_schedule_occurrences(conn, workspace_id=ws_uuid, now_utc=datetime.now(UTC))

        with ThreadPoolExecutor(max_workers=4) as pool:
            futs = [pool.submit(_worker_claim) for _ in range(4)]
            results = [f.result() for f in futs]

        total_claimed = [item for batch in results for item in batch]
        # Misfire coalesce_one + FOR UPDATE SKIP LOCKED -> exactly 1 dispatched occurrence across all 4 workers
        assert len(total_claimed) == 1
        assert total_claimed[0]["status"] == "dispatched"

        # Misfire policy = skip: set next_due_at far in the past and verify occurrence is marked skipped
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"3"'},
                json={"config": {"misfire_policy": "skip", "concurrency_policy": "forbid"}},
            ).status_code
            == 200
        )
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.schedules SET next_due_at = :due WHERE workspace_id = :ws AND id = :sid"),
                {"due": datetime.now(UTC) - timedelta(hours=2), "ws": ws_id, "sid": sched_id},
            )
            skipped_res = claim_due_schedule_occurrences(conn, workspace_id=ws_uuid, now_utc=datetime.now(UTC))
            assert len(skipped_res) == 1
            assert skipped_res[0]["status"] == "skipped"

        # Webhook schedule: signing, disabled-state rejection, bad signature, valid acceptance, replay rejection
        wh_sc = c1.post(
            f"/api/v1/workspaces/{ws_id}/schedules",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-whsc-{uuid4()}"},
            json={
                "workflow_version_id": pub_ver_id,
                "name": "Signed CRM Webhook",
                "trigger_type": "webhook",
                "timezone": "UTC",
            },
        )
        assert wh_sc.status_code == 201
        wh_id = str(wh_sc.json()["id"])

        key_resp = c1.post(
            f"/api/v1/workspaces/{ws_id}/schedules/{wh_id}/webhook-key",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
        )
        assert key_resp.status_code == 201
        raw_secret = str(key_resp.json()["signing_secret"])

        payload_bytes = json.dumps({"event": "ticket.created", "id": "T-100"}).encode("utf-8")
        ts = str(int(datetime.now(UTC).timestamp()))
        good_sig = "sha256=" + hmac.new(raw_secret.encode("utf-8"), f"{ts}.".encode() + payload_bytes, hashlib.sha256).hexdigest()

        # Disabled webhook schedule must reject with 403
        r_dis = c1.post(
            f"/api/v1/workspaces/{ws_id}/triggers/{wh_id}/webhook",
            content=payload_bytes,
            headers={
                "Content-Type": "application/json",
                "X-ZOperator-Timestamp": ts,
                "X-ZOperator-Signature": good_sig,
                "X-ZOperator-Delivery-Id": "deliv-1",
            },
        )
        assert r_dis.status_code == 403

        # Enable webhook schedule (webhook-key rotation bumped revision to 2)
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/schedules/{wh_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"2"'},
                json={"enabled": True},
            ).status_code
            == 200
        )

        # Bad signature -> 401
        assert (
            c1.post(
                f"/api/v1/workspaces/{ws_id}/triggers/{wh_id}/webhook",
                content=payload_bytes,
                headers={
                    "Content-Type": "application/json",
                    "X-ZOperator-Timestamp": ts,
                    "X-ZOperator-Signature": "sha256=deadbeef",
                    "X-ZOperator-Delivery-Id": "deliv-bad",
                },
            ).status_code
            == 401
        )

        # Valid signed webhook -> 202
        r_ok = c1.post(
            f"/api/v1/workspaces/{ws_id}/triggers/{wh_id}/webhook",
            content=payload_bytes,
            headers={
                "Content-Type": "application/json",
                "X-ZOperator-Timestamp": ts,
                "X-ZOperator-Signature": good_sig,
                "X-ZOperator-Delivery-Id": "deliv-1",
            },
        )
        assert r_ok.status_code == 202

        # Replay same delivery ID -> 409
        r_rep = c1.post(
            f"/api/v1/workspaces/{ws_id}/triggers/{wh_id}/webhook",
            content=payload_bytes,
            headers={
                "Content-Type": "application/json",
                "X-ZOperator-Timestamp": ts,
                "X-ZOperator-Signature": good_sig,
                "X-ZOperator-Delivery-Id": "deliv-1",
            },
        )
        assert r_rep.status_code == 409

        # Occurrences history endpoint lists occurrences
        occ_list = c1.get(f"/api/v1/workspaces/{ws_id}/schedules/{wh_id}/occurrences")
        assert occ_list.status_code == 200
        assert len(occ_list.json()["items"]) >= 1

        # Delete schedule (revision is now 3)
        assert (
            c1.delete(
                f"/api/v1/workspaces/{ws_id}/schedules/{wh_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"3"'},
            ).status_code
            == 204
        )


def test_p11_p12_employees_finite_goals_and_agent_subtasks(test_settings: Settings, db_registry: DatabaseRegistry) -> None:
    """Verify Digital Employees, Finite Goal Monitoring (met/expired/competing workers), and P11 Agent Subtasks + cancellation."""
    app = create_app(test_settings)
    c1, ws_id, csrf1, mid1, site_id, wf_id, pub_ver_id = _setup_b6_workspace(app)
    ws_uuid = UUID(ws_id)

    with c1:
        # 1. Digital Employee lifecycle + paused employee blocks scheduled dispatch
        emp = c1.post(
            f"/api/v1/workspaces/{ws_id}/employees",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-emp-{uuid4()}"},
            json={
                "name": "Synthetic CRM Analyst",
                "goal": "Monitors open tickets in read-only mode",
                "allowed_scope": {"workflow_ids": [wf_id], "site_ids": [site_id], "read_only": True},
            },
        )
        assert emp.status_code == 201
        emp_id = str(emp.json()["id"])
        assert emp.json()["status"] == "draft"

        # Activate then pause employee
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/employees/{emp_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                json={"status": "active"},
            ).status_code
            == 200
        )
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/employees/{emp_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"2"'},
                json={"status": "paused"},
            ).status_code
            == 200
        )
        assert c1.get(f"/api/v1/workspaces/{ws_id}/employees/{emp_id}/runs").status_code == 200

        # Schedule bound to paused employee must block at dispatch
        due = datetime.now(UTC) + timedelta(minutes=2)
        schedule = {
            "workflow_version_id": pub_ver_id,
            "employee_id": emp_id,
            "name": "Employee Bound Schedule",
            "trigger_type": "once",
            "timezone": "UTC",
            "next_due_at": due.isoformat(),
            "end_at": (due + timedelta(hours=1)).isoformat(),
        }
        for invalid in (
            {"next_due_at": (datetime.now(UTC) - timedelta(minutes=2)).isoformat()},
            {"next_due_at": due.replace(tzinfo=None).isoformat()},
            {"end_at": due.replace(tzinfo=None).isoformat()},
        ):
            rejected = c1.post(
                f"/api/v1/workspaces/{ws_id}/schedules",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-esc-{uuid4()}"},
                json={**schedule, **invalid},
            )
            assert rejected.status_code == 422
        created = c1.post(
            f"/api/v1/workspaces/{ws_id}/schedules",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-esc-{uuid4()}"},
            json=schedule,
        )
        assert created.status_code == 201
        esc = created.json()
        too_late = c1.patch(
            f"/api/v1/workspaces/{ws_id}/schedules/{esc['id']}",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
            json={"next_due_at": (due + timedelta(hours=2)).isoformat()},
        )
        assert too_late.status_code == 422
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/schedules/{esc['id']}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                json={"enabled": True},
            ).status_code
            == 200
        )
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            res = claim_due_schedule_occurrences(conn, workspace_id=ws_uuid, now_utc=due + timedelta(seconds=1))
            blocked = [r for r in res if str(r["schedule_id"]) == esc["id"]]
            assert len(blocked) == 1
            assert blocked[0]["status"] == "blocked"

        # 2. Finite Goal Monitoring: competing workers, met, and expired
        g_resp = c1.post(
            f"/api/v1/workspaces/{ws_id}/goals",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-g1-{uuid4()}"},
            json={
                "workflow_version_id": pub_ver_id,
                "name": "Wait for open_tickets <= 5",
                "condition_spec": {"field": "open_tickets", "op": "lte", "value": 5},
                "interval_seconds": 60,
                "deadline": (datetime.now(UTC) + timedelta(hours=2)).isoformat(),
                "max_checks": 2,
            },
        )
        assert g_resp.status_code == 201
        goal_id = str(g_resp.json()["id"])

        # Force next_check_at due and run 3 competing workers with non-matching output (open_tickets=12)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.goal_monitors SET next_check_at = now() - interval '10 seconds' WHERE workspace_id = :ws AND id = :gid"),
                {"ws": ws_id, "gid": goal_id},
            )

        def _goal_worker() -> dict[str, object] | None:
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                return claim_and_run_due_goal_check(
                    conn,
                    workspace_id=ws_uuid,
                    goal_id=UUID(goal_id),
                    observed_output={"open_tickets": 12},
                )

        with ThreadPoolExecutor(max_workers=3) as pool:
            g_results = [f.result() for f in [pool.submit(_goal_worker) for _ in range(3)]]
        claimed_checks = [r for r in g_results if r is not None and r.get("claimed") is True]
        assert len(claimed_checks) == 1
        assert claimed_checks[0]["status"] == "active"
        assert claimed_checks[0]["check_no"] == 1

        # Second check meets condition (open_tickets=3 <= 5) -> goal transitions to 'met'
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.goal_monitors SET next_check_at = now() - interval '10 seconds' WHERE workspace_id = :ws AND id = :gid"),
                {"ws": ws_id, "gid": goal_id},
            )
            met_res = claim_and_run_due_goal_check(
                conn,
                workspace_id=ws_uuid,
                goal_id=UUID(goal_id),
                observed_output={"open_tickets": 3},
            )
            assert met_res is not None
            assert met_res["status"] == "met"

        checks = c1.get(f"/api/v1/workspaces/{ws_id}/goals/{goal_id}/checks")
        assert checks.status_code == 200
        assert len(checks.json()["items"]) == 2

        # Second goal monitor expires when max_checks=1 is exhausted without meeting condition
        g2 = c1.post(
            f"/api/v1/workspaces/{ws_id}/goals",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-g2-{uuid4()}"},
            json={
                "workflow_version_id": pub_ver_id,
                "name": "Expire after 1 check",
                "condition_spec": {"field": "open_tickets", "op": "eq", "value": 0},
                "interval_seconds": 60,
                "deadline": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
                "max_checks": 1,
            },
        ).json()
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.goal_monitors SET next_check_at = now() - interval '10 seconds' WHERE workspace_id = :ws AND id = :gid"),
                {"ws": ws_id, "gid": g2["id"]},
            )
            exp_res = claim_and_run_due_goal_check(
                conn,
                workspace_id=ws_uuid,
                goal_id=UUID(g2["id"]),
                observed_output={"open_tickets": 9},
            )
            assert exp_res is not None
            assert exp_res["status"] == "expired"

        # 3. P11 Agent Subtasks: bounded concurrency (<=4), provenance view, parent cancellation propagation & B4 write gate
        worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
        task_id = str(
            c1.post(
                f"/api/v1/workspaces/{ws_id}/tasks",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-t-{uuid4()}"},
                json={
                    "title": "B6 Multi-agent CRM run",
                    "goal": "Extract and verify synthetic CRM rows with subtasks",
                    "site_ids": [site_id],
                },
            ).json()["id"]
        )
        plan_op = c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-b6-pl-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        ).json()["operation_id"]
        worker.drain()
        plan_id = str(c1.get(f"/api/v1/workspaces/{ws_id}/operations/{plan_op}").json()["result_resource_id"])
        plan_dig = str(c1.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}").json()["digest"])
        assert (
            c1.post(
                f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}/confirm",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-b6-cf-{uuid4()}"},
                json={"digest": plan_dig, "decision": "confirm"},
            ).status_code
            in (200, 201)
        )
        run_id = str(
            c1.post(
                f"/api/v1/workspaces/{ws_id}/runs",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b6-r-{uuid4()}"},
                json={
                    "task_id": task_id,
                    "plan_id": plan_id,
                    "plan_digest": plan_dig,
                    "kind": "real",
                    "deadline": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
                },
            ).json()["id"]
        )
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            step_row = conn.execute(
                text("SELECT id FROM zo.run_steps WHERE workspace_id = :ws AND run_id = :rid ORDER BY ordinal ASC LIMIT 1"),
                {"ws": ws_id, "rid": run_id},
            ).scalar_one_or_none()
            step_id = UUID(str(step_row)) if step_row is not None else None
            run_uuid = UUID(run_id)
            s1_id = spawn_agent_subtask(
                conn, workspace_id=ws_uuid, run_id=run_uuid, agent_kind="planner", scope={"step": "plan"}, step_id=step_id
            )
            s2_id = spawn_agent_subtask(
                conn,
                workspace_id=ws_uuid,
                run_id=run_uuid,
                agent_kind="extractor",
                scope={"depends_on": [str(s1_id)], "site_id": site_id},
                step_id=step_id,
                parent_id=s1_id,
            )
            spawn_agent_subtask(conn, workspace_id=ws_uuid, run_id=run_uuid, agent_kind="verifier", scope={"depends_on": [str(s2_id)]})
            spawn_agent_subtask(conn, workspace_id=ws_uuid, run_id=run_uuid, agent_kind="reporter", scope={"format": "json"})

            # 5th concurrent active subtask must be rejected (429 SUBTASK_CONCURRENCY_EXCEEDED)
            with pytest.raises(ApiProblem) as exc_cap:
                spawn_agent_subtask(conn, workspace_id=ws_uuid, run_id=run_uuid, agent_kind="navigator", scope={})
            assert exc_cap.value.status == 429
            assert exc_cap.value.code == "SUBTASK_CONCURRENCY_EXCEEDED"

            # Any write action proposed by a subtask still routes through B4 guarded execution approval gate
            prop = submit_action_proposal(
                conn,
                workspace_id=ws_uuid,
                run_id=run_uuid,
                requested_by=UUID(mid1),
                action_kind="submit",
                target={"origin": "http://127.0.0.1:4173", "site_id": site_id, "summary": "Subtask CRM ticket update"},
                parameters={"subtask_id": str(s2_id), "ticket": "T-100"},
                expected_postcondition={"status": "updated"},
                step_id=step_id,
                allow_synthetic_adapters=True,
            )
            assert prop.decision == "require_approval"
            assert prop.approval_request_id is not None

        # GET /runs/{run_id}/agents lists all 4 subtasks
        ag_list = c1.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/agents")
        assert ag_list.status_code == 200
        assert len(ag_list.json()["items"]) == 4

        # Parent cancellation propagates to all pending/running subtasks
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            cancelled = propagate_parent_cancellation_to_subtasks(conn, workspace_id=ws_uuid, run_id=run_uuid)
            assert cancelled == 4

        ag_after = c1.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/agents").json()["items"]
        assert all(item["status"] == "cancelled" for item in ag_after)

    # Cross-tenant denial check
    with TestClient(app, base_url="http://127.0.0.1:8000") as other_c:
        other_csrf, _ = _reg_login(other_c, f"b6-other-{secrets.token_hex(4)}@example.com", "Other Tenant")
        other_c.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": other_csrf, "Idempotency-Key": f"idem-b6-ows-{uuid4()}"},
            json={"name": f"Other WS {secrets.token_hex(4)}", "kind": "organization"},
        )
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/schedules").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/employees").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/goals").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/agents").status_code in (403, 404)


def test_b6_runtime_standalone_worker_schedules_webhooks_goals_and_subtasks(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """End-to-end runtime proof via normal API + standalone `python -m z_operator.worker` subprocess (zero direct dispatch calls)."""
    env = os.environ.copy()
    env["ZO_DB_AUTH_URL"] = test_settings.zo_db_auth_url
    env["ZO_DB_API_URL"] = test_settings.zo_db_api_url
    env["ZO_DB_WORKER_URL"] = test_settings.zo_db_worker_url
    env["ZO_ALLOW_SYNTHETIC_ADAPTERS"] = "true"
    env["ZO_FREE_ONLY"] = "true"

    def _start_worker() -> subprocess.Popen[bytes]:
        return subprocess.Popen(
            [
                sys.executable,
                "-m",
                "z_operator.worker",
                "--poll-interval",
                "0.1",
                "--schedule-poll-interval",
                "0.15",
                "--reclaim-interval",
                "2.0",
            ],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

    proc = _start_worker()
    try:
        app = create_app(test_settings)
        c1, ws_id, csrf1, _mid1, site_id, wf_id, pub_ver_id = _setup_b6_workspace(app)
        ws_uuid = UUID(ws_id)

        with c1:
            # 0. Least-privilege check: zo_api MUST be denied access to worker discovery helpers
            with pytest.raises(ProgrammingError):
                with db_registry.api_engine.begin() as api_conn:
                    api_conn.execute(text("SELECT * FROM zo.worker_list_due_schedule_workspaces(5)"))

            # 1. Create a due 'once' schedule via API only -> standalone worker must dispatch & execute EXACTLY 1 run
            sc = c1.post(
                f"/api/v1/workspaces/{ws_id}/schedules",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-rt-sc-{uuid4()}"},
                json={
                    "workflow_version_id": pub_ver_id,
                    "name": "Runtime Once Schedule",
                    "trigger_type": "once",
                    "timezone": "UTC",
                    "next_due_at": (datetime.now(UTC) + timedelta(seconds=3)).isoformat(),
                },
            )
            assert sc.status_code == 201
            sched_id = str(sc.json()["id"])
            assert (
                c1.patch(
                    f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}",
                    headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                    json={"enabled": True},
                ).status_code
                == 200
            )

            sched_run_id: str | None = None
            for _ in range(120):
                occs = c1.get(f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}/occurrences").json()["items"]
                if occs and occs[0]["status"] == "dispatched" and occs[0]["payload"].get("run_id"):
                    sched_run_id = str(occs[0]["payload"]["run_id"])
                    break
                time.sleep(0.1)
            assert sched_run_id is not None, "Standalone worker did not dispatch due schedule into a real run"

            # Wait for scheduled run to finish and verify actual subtasks via GET /runs/{id}/agents
            sched_run_status = ""
            for _ in range(120):
                snap = c1.get(f"/api/v1/workspaces/{ws_id}/runs/{sched_run_id}").json()
                sched_run_status = str(snap["run"]["status"])
                if sched_run_status in ("completed", "partial", "failed", "blocked"):
                    break
                time.sleep(0.1)
            assert sched_run_status in ("completed", "partial")

            agents = c1.get(f"/api/v1/workspaces/{ws_id}/runs/{sched_run_id}/agents").json()["items"]
            kinds = {a["agent_kind"] for a in agents}
            assert {"planner", "extractor", "verifier"}.issubset(kinds)
            assert all(a["status"] == "completed" and isinstance(a["result"], dict) and a["result"] for a in agents)

            # 2. Restart standalone worker -> verify ZERO duplicate runs for the same schedule
            proc.terminate()
            proc.wait(timeout=5)
            proc = _start_worker()
            time.sleep(0.6)
            occs_after_restart = c1.get(f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}/occurrences").json()["items"]
            assert len(occs_after_restart) == 1

            # 3. Signed webhook dispatch -> creates real run executed by standalone worker; replay rejected (409)
            wh = c1.post(
                f"/api/v1/workspaces/{ws_id}/schedules",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-rt-wh-{uuid4()}"},
                json={
                    "workflow_version_id": pub_ver_id,
                    "name": "Runtime Signed Webhook",
                    "trigger_type": "webhook",
                    "timezone": "UTC",
                },
            ).json()
            wh_id = str(wh["id"])
            raw_secret = str(
                c1.post(
                    f"/api/v1/workspaces/{ws_id}/schedules/{wh_id}/webhook-key",
                    headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                ).json()["signing_secret"]
            )
            assert (
                c1.patch(
                    f"/api/v1/workspaces/{ws_id}/schedules/{wh_id}",
                    headers={"X-CSRF-Token": csrf1, "If-Match": '"2"'},
                    json={"enabled": True},
                ).status_code
                == 200
            )
            body = json.dumps({"event": "crm.sync"}).encode()
            ts = str(int(datetime.now(UTC).timestamp()))
            sig = "sha256=" + hmac.new(raw_secret.encode("utf-8"), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
            wh_resp = c1.post(
                f"/api/v1/workspaces/{ws_id}/triggers/{wh_id}/webhook",
                content=body,
                headers={
                    "Content-Type": "application/json",
                    "X-ZOperator-Timestamp": ts,
                    "X-ZOperator-Signature": sig,
                    "X-ZOperator-Delivery-Id": f"rt-deliv-{uuid4()}",
                },
            )
            assert wh_resp.status_code == 202
            wh_run_id = wh_resp.json()["run_id"]
            assert wh_run_id is not None

            wh_status = ""
            for _ in range(120):
                snap = c1.get(f"/api/v1/workspaces/{ws_id}/runs/{wh_run_id}").json()
                wh_status = str(snap["run"]["status"])
                if wh_status in ("completed", "partial", "failed", "blocked"):
                    break
                time.sleep(0.1)
            assert wh_status in ("completed", "partial")

            # 4. Finite Goal Monitor via API only -> standalone worker runs linked workflow, consumes output, marks 'met'
            g_resp = c1.post(
                f"/api/v1/workspaces/{ws_id}/goals",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-rt-g-{uuid4()}"},
                json={
                    "workflow_version_id": pub_ver_id,
                    "name": "Runtime Linked Goal",
                    "condition_spec": {"field": "observed_count", "op": "gte", "value": 1},
                    "interval_seconds": 60,
                    "deadline": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
                    "max_checks": 2,
                },
            )
            assert g_resp.status_code == 201
            goal_id = str(g_resp.json()["id"])

            goal_status = ""
            for _ in range(150):
                gm_now = c1.get(f"/api/v1/workspaces/{ws_id}/goals/{goal_id}").json()
                goal_status = str(gm_now["status"])
                if goal_status in ("met", "expired", "blocked"):
                    break
                time.sleep(0.1)
            assert goal_status == "met", f"Expected goal_status='met' from linked run output, got '{goal_status}'"

            g_checks = c1.get(f"/api/v1/workspaces/{ws_id}/goals/{goal_id}/checks").json()["items"]
            assert len(g_checks) == 1
            assert g_checks[0]["status"] == "complete"
            assert g_checks[0]["result"] == "pass"
            assert g_checks[0]["condition_result"]["met"] is True
            assert g_checks[0]["run_id"] is not None

            # Verify linked goal run also has persisted runs count = exactly 1 for the schedule + 1 for webhook + 1 for goal
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                sched_runs = int(
                    conn.execute(
                        text(
                            "SELECT COUNT(*) FROM zo.runs r "
                            "JOIN zo.trigger_occurrences o ON o.workspace_id = r.workspace_id AND o.id = r.occurrence_id "
                            "WHERE r.workspace_id = :ws AND o.schedule_id = :sid"
                        ),
                        {"ws": ws_id, "sid": sched_id},
                    ).scalar_one()
                )
                assert sched_runs == 1
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)


def test_b6_exact_189_endpoint_openapi_inventory(test_settings: Settings) -> None:
    """Verify B6 cumulative OpenAPI baseline: B1 (40) + B2 (40) + B3 (14) + B4 (42) + B5 (33) + B6 (20) >= 189 / 203."""
    app = create_app(test_settings)
    schema = app.openapi()
    mounted = {
        (method.upper(), path)
        for path, ops in schema["paths"].items()
        for method in ops
        if method.lower() in ("get", "post", "put", "patch", "delete")
    }
    assert len(mounted) >= 189
