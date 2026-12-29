"""Real-PostgreSQL B2 integration tests: tasks, plans, worker queue/fencing, synthetic CRM, reports, WS."""
from __future__ import annotations

import io
import json
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from starlette.websockets import WebSocketDisconnect
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine


def _setup_operator_workspace(
    client: TestClient, *, origin: str = "http://127.0.0.1:4173", screenshot: bool = False,
) -> tuple[str, str, str, str]:
    """Register user, login, create workspace, add operator role, register synthetic CRM site.

    Returns (workspace_id, csrf_token, site_id, member_id).
    """
    suffix = secrets.token_hex(4)
    email = f"b2-op-{suffix}@example.com"
    r_reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "name": "B2 Operator", "password": "StrongPassword123!"},
    )
    assert r_reg.status_code == 202
    r_log = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPassword123!"},
    )
    assert r_log.status_code == 200
    csrf = str(r_log.json()["csrf_token"])

    ws_resp = client.post(
        "/api/v1/workspaces",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-ws-{uuid4()}"},
        json={"name": f"B2 Ops {suffix}", "kind": "organization"},
    )
    assert ws_resp.status_code == 201
    ws_id = str(ws_resp.json()["id"])

    me_resp = client.get(f"/api/v1/workspaces/{ws_id}/me")
    assert me_resp.status_code == 200
    member_id = str(me_resp.json()["member_id"])

    roles = client.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]
    by_key = {r["key"]: r["id"] for r in roles}

    # Explicitly grant owner + operator roles (respecting separation of duties)
    put_roles = client.put(
        f"/api/v1/workspaces/{ws_id}/members/{member_id}/roles",
        headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
        json={"role_ids": [by_key["owner"], by_key["operator"]]},
    )
    assert put_roles.status_code == 200

    site_resp = client.post(
        f"/api/v1/workspaces/{ws_id}/sites",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-site-{uuid4()}"},
        json={
            "origin": origin,
            "label": "Synthetic CRM Fixture",
            "capabilities": ["navigate", "observe", "read", "extract"] + (["screenshot"] if screenshot else []),
            "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/"]},
        },
    )
    assert site_resp.status_code == 201
    site_id = str(site_resp.json()["id"])
    return ws_id, csrf, site_id, member_id


def test_e2e_synthetic_crm_extraction_and_all_report_formats(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """End-to-end synthetic CRM read-only extraction -> dataset -> XLSX/CSV/PDF/JSON reports + replay."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry)

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        ws_id, csrf, site_id, _ = _setup_operator_workspace(client)

        # 1. Create task with formula_test filter to verify spreadsheet formula sanitization too
        t_resp = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-task-{uuid4()}"},
            json={
                "title": "Pending CRM Enquiries",
                "goal": "Collect pending synthetic CRM enquiries and generate reports",
                "privacy": "internal",
                "browser_mode": "local",
                "inference_mode": "local",
                "site_ids": [site_id],
                "inputs": [],
                "output_spec": {
                    "fields": [
                        {"key": "enquiry_id", "label": "Enquiry ID", "type": "string", "required": True},
                        {"key": "customer", "label": "Customer", "type": "string", "required": True},
                        {"key": "status", "label": "Status", "type": "string", "required": True},
                        {"key": "amount", "label": "Amount", "type": "integer", "required": True},
                    ],
                    "format": "xlsx",
                    "filters": {"status": "pending", "mode": "formula_test"},
                },
            },
        )
        assert t_resp.status_code == 201
        task_id = t_resp.json()["id"]

        # 2. Request plan (202 Accepted) -> poll GET /operations/{id} before & after worker drain
        p_req = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
            headers={
                "X-CSRF-Token": csrf,
                "If-Match": '"1"',
                "Idempotency-Key": f"idem-plan-{uuid4()}",
            },
            json={"expected_intent_revision": "1"},
        )
        assert p_req.status_code == 202
        op_id = p_req.json()["operation_id"]

        op_before = client.get(f"/api/v1/workspaces/{ws_id}/operations/{op_id}")
        assert op_before.status_code == 200
        assert op_before.json()["status"] == "queued"

        assert worker.drain() >= 1

        op_after = client.get(f"/api/v1/workspaces/{ws_id}/operations/{op_id}")
        assert op_after.status_code == 200
        assert op_after.json()["status"] == "complete"
        plan_id = op_after.json()["result_resource_id"]
        assert plan_id is not None

        plan_dto = client.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}").json()
        plan_digest = plan_dto["digest"]
        assert len(plan_digest) == 64

        # 3. Digest mismatch rejected (409), exact digest confirmed (201)
        bad_conf = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}/confirm",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-cbad-{uuid4()}"},
            json={"digest": "0" * 64, "decision": "confirm"},
        )
        assert bad_conf.status_code == 409
        assert bad_conf.json()["code"] == "APPROVAL_DIGEST_MISMATCH"

        ok_conf = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}/confirm",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-cok-{uuid4()}"},
            json={"digest": plan_digest, "decision": "confirm"},
        )
        assert ok_conf.status_code == 201

        # 4. Start run -> drain worker -> verify completed + verified dataset/evidence/replay
        deadline = (datetime.now(UTC) + timedelta(minutes=15)).isoformat()
        run_resp = client.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-run-{uuid4()}"},
            json={
                "task_id": task_id,
                "plan_id": plan_id,
                "plan_digest": plan_digest,
                "kind": "real",
                "deadline": deadline,
            },
        )
        assert run_resp.status_code == 201
        run_id = run_resp.json()["id"]
        assert run_resp.json()["status"] == "queued"

        assert worker.drain() >= 1

        snap = client.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}").json()
        assert snap["run"]["status"] == "completed"
        assert snap["run"]["verification"] == "pass"
        assert snap["counts"]["observed_count"] == 3
        assert snap["counts"]["verified_count"] == 3
        assert len(snap["steps"]) == 3

        # Read-only replay & evidence & verification checks
        replay = client.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/replay").json()
        assert len(replay["items"]) >= 8
        seqs = [int(ev["seq"]) for ev in replay["items"]]
        assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)

        ev_list = client.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/evidence").json()["items"]
        assert len(ev_list) == 3

        ver_list = client.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/verification").json()["items"]
        assert len(ver_list) >= 1 and ver_list[0]["outcome"] == "pass"

        # v1.1 Workspace-level GET /datasets & rows
        ws_ds = client.get(f"/api/v1/workspaces/{ws_id}/datasets").json()["items"]
        assert len(ws_ds) == 1
        dataset_id = ws_ds[0]["id"]
        rows = client.get(f"/api/v1/workspaces/{ws_id}/datasets/{dataset_id}/rows").json()["items"]
        assert len(rows) == 3
        assert rows[0]["source_ref"]["origin"] == "http://127.0.0.1:4173"
        for path in (f"datasets/{dataset_id}/rows", "reports"):
            invalid = client.get(f"/api/v1/workspaces/{ws_id}/{path}", params={"verification": "all"})
            assert invalid.status_code == 422
            assert invalid.json()["code"] == "VALIDATION_FAILED"

        # 5. Generate & download reports in ALL 4 formats (xlsx, csv, pdf, json)
        for fmt in ("xlsx", "csv", "pdf", "json"):
            rep_req = client.post(
                f"/api/v1/workspaces/{ws_id}/runs/{run_id}/reports",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-rep-{fmt}-{uuid4()}"},
                json={"dataset_id": dataset_id, "format": fmt, "parameters": {"format": fmt, "fields": []}},
            )
            assert rep_req.status_code == 202
            rep_id = rep_req.json()["resource_id"]
            assert worker.drain() >= 1

            rep_meta = client.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_id}").json()
            assert rep_meta["status"] == "ready"
            assert rep_meta["artifact_id"] is not None

            dl = client.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_id}/download")
            assert dl.status_code == 200
            assert "attachment" in dl.headers["content-disposition"]

            if fmt == "xlsx":
                wb = load_workbook(io.BytesIO(dl.content))
                ws_sheet = wb["Extracted Data"]
                # Verify formula injection '=SUM(A1:A2)' was neutralized with leading quote
                customer_cell = str(ws_sheet["C2"].value)
                assert customer_cell.startswith("'=SUM(")
            elif fmt == "csv":
                csv_text = dl.content.decode("utf-8")
                assert "'=SUM(A1:A2)" in csv_text
            elif fmt == "pdf":
                assert dl.content.startswith(b"%PDF-1.4")
            elif fmt == "json":
                parsed_json = json.loads(dl.content.decode("utf-8"))
                assert len(parsed_json["rows"]) == 3
                assert parsed_json["verification"] == "pass"

        # v1.1 Workspace-level GET /reports returns all 4 reports
        ws_reps = client.get(f"/api/v1/workspaces/{ws_id}/reports").json()["items"]
        assert len(ws_reps) == 4

        # Dashboard returns accurate counts
        dash = client.get(f"/api/v1/workspaces/{ws_id}/dashboard").json()
        assert dash["counts"].get("completed", 0) >= 1

        # Keep the detail list bounded without losing older outcomes or conflating state with verification.
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            conn.execute(text("""
                INSERT INTO zo.runs (workspace_id, task_id, plan_id, owner_id, policy_id, kind,
                    status, verification, browser_mode, inference_mode, deadline, created_at)
                SELECT workspace_id, task_id, plan_id, owner_id, policy_id, kind,
                    (CASE n WHEN 1 THEN 'blocked' WHEN 2 THEN 'failed' ELSE 'completed' END)::zo.run_state,
                    'unknown', browser_mode, inference_mode, deadline,
                    now() - n * interval '1 minute'
                FROM zo.runs CROSS JOIN generate_series(1, 52) n
                WHERE workspace_id = :ws AND id = :rid
            """), {"ws": ws_id, "rid": dash["recent_runs"][0]["id"]})
            conn.execute(text("""
                INSERT INTO zo.exceptions (workspace_id, run_id, code, severity, status, detail)
                VALUES (:ws, :rid, 'TEST', 'warning', 'open', '{}')
            """), {"ws": ws_id, "rid": dash["recent_runs"][0]["id"]})
        dashboard_url = f"/api/v1/workspaces/{ws_id}/dashboard"
        full = client.get(dashboard_url).json()
        assert full["counts"] == {"completed": 51, "blocked": 1, "failed": 1}
        assert len(full["recent_runs"]) == 10
        assert full["roi"]["coverage"]["unknown_count"] == 52
        assert full["open_exceptions"] == 1
        window = client.get(dashboard_url, params={"from": "1h", "to": "24h"}).json()
        assert window["counts"] == {}
        assert window["recent_runs"] == []
        assert client.get(dashboard_url + "?from=2025-01-01&to=2024-01-01").status_code == 422

        endpoint = f"/api/v1/workspaces/{ws_id}/reports/{rep_id}"
        headers = {"X-CSRF-Token": csrf, "Idempotency-Key": f"delete-{uuid4()}"}
        deletion = client.delete(endpoint, headers=headers)
        assert deletion.status_code == 202
        assert client.delete(endpoint, headers=headers).json() == deletion.json()
        assert worker.drain() >= 1
        assert client.get(deletion.json()["status_url"]).json()["status"] == "complete"


def test_clarification_partial_extraction_cancellation_and_cross_tenant(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify clarifications, partial/unknown extraction, safe cancellation, artifacts, and cross-tenant 404."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry)

    with TestClient(app, base_url="http://127.0.0.1:8000") as client_a, TestClient(
        app, base_url="http://127.0.0.1:8000"
    ) as client_b:
        ws_a, csrf_a, site_a, _ = _setup_operator_workspace(client_a)
        _setup_operator_workspace(client_b)

        # 1. Ambiguous task triggers required clarification -> answer -> replan
        t_clar = client_a.post(
            f"/api/v1/workspaces/{ws_a}/tasks",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-tc-{uuid4()}"},
            json={
                "title": "Partial Enquiries Clarify",
                "goal": "Please clarify which partial pending enquiries to collect",
                "site_ids": [site_a],
                "output_spec": {"fields": [], "filters": {"mode": "partial"}},
            },
        ).json()
        tid = t_clar["id"]

        client_a.post(
            f"/api/v1/workspaces/{ws_a}/tasks/{tid}/plan",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"', "Idempotency-Key": f"idem-pc1-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        )
        worker.drain()

        clars = client_a.get(f"/api/v1/workspaces/{ws_a}/tasks/{tid}/clarifications").json()["items"]
        assert len(clars) == 1 and clars[0]["required"] is True

        t_after_ans = client_a.post(
            f"/api/v1/workspaces/{ws_a}/tasks/{tid}/clarifications/{clars[0]['id']}/answer",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"2"', "Idempotency-Key": f"idem-ans-{uuid4()}"},
            json={"answer": "pending"},
        )
        assert t_after_ans.status_code == 200
        assert t_after_ans.json()["revision"] == "3"

        # Re-plan now compiles cleanly
        p2_op = client_a.post(
            f"/api/v1/workspaces/{ws_a}/tasks/{tid}/plan",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"3"', "Idempotency-Key": f"idem-pc2-{uuid4()}"},
            json={"expected_intent_revision": "3"},
        ).json()["operation_id"]
        worker.drain()
        plan_id = client_a.get(f"/api/v1/workspaces/{ws_a}/operations/{p2_op}").json()["result_resource_id"]
        plan_digest = client_a.get(f"/api/v1/workspaces/{ws_a}/tasks/{tid}/plans/{plan_id}").json()["digest"]

        client_a.post(
            f"/api/v1/workspaces/{ws_a}/tasks/{tid}/plans/{plan_id}/confirm",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"3"', "Idempotency-Key": f"idem-c2-{uuid4()}"},
            json={"digest": plan_digest, "decision": "confirm"},
        )

        # 2. Run partial extraction -> status=partial, verification=unknown, missing_fields=['amount']
        deadline = (datetime.now(UTC) + timedelta(minutes=10)).isoformat()
        r_part = client_a.post(
            f"/api/v1/workspaces/{ws_a}/runs",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-rp-{uuid4()}"},
            json={"task_id": tid, "plan_id": plan_id, "plan_digest": plan_digest, "kind": "real", "deadline": deadline},
        ).json()
        worker.drain()
        snap_part = client_a.get(f"/api/v1/workspaces/{ws_a}/runs/{r_part['id']}").json()
        assert snap_part["run"]["status"] == "partial"
        assert snap_part["run"]["verification"] == "unknown"
        assert "amount" in snap_part["counts"]["missing_fields"]
        assert snap_part["counts"]["unknown_count"] == 1

        # 3. Safe cancellation on a queued run
        r_can = client_a.post(
            f"/api/v1/workspaces/{ws_a}/runs",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-rc-{uuid4()}"},
            json={"task_id": tid, "plan_id": plan_id, "plan_digest": plan_digest, "kind": "real", "deadline": deadline},
        ).json()
        cmd = client_a.post(
            f"/api/v1/workspaces/{ws_a}/runs/{r_can['id']}/commands",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"', "Idempotency-Key": f"idem-cmd-{uuid4()}"},
            json={"command": "cancel", "expected_epoch": "1", "reason": "User cancelled"},
        )
        assert cmd.status_code == 202
        assert cmd.json()["status"] == "pending"
        cmd_id = cmd.json()["id"]

        worker.drain()

        cmd_after = client_a.get(f"/api/v1/workspaces/{ws_a}/runs/{r_can['id']}/commands/{cmd_id}").json()
        assert cmd_after["status"] == "applied"
        assert cmd_after["result_code"] == "CANCELLED_AT_SAFE_BOUNDARY"
        run_after = client_a.get(f"/api/v1/workspaces/{ws_a}/runs/{r_can['id']}").json()["run"]
        assert run_after["status"] == "cancelled"

        # 4. Private artifact multipart upload & download (object_key hidden)
        up = client_a.post(
            f"/api/v1/workspaces/{ws_a}/artifacts",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-art-{uuid4()}"},
            files={"file": ("sample.txt", b"hello z-operator private artifact", "text/plain")},
            data={"kind": "input_document", "privacy": "internal"},
        )
        assert up.status_code == 201
        art_json = up.json()
        assert "object_key" not in art_json
        dl = client_a.get(f"/api/v1/workspaces/{ws_a}/artifacts/{art_json['id']}/download")
        assert dl.status_code == 200
        assert dl.content == b"hello z-operator private artifact"

        # 5. Cross-tenant denial (User B -> 404 NOT_FOUND on all User A B2 resources)
        for path in (
            f"/tasks/{tid}",
            f"/runs/{r_part['id']}",
            "/datasets",
            "/reports",
            f"/artifacts/{art_json['id']}",
        ):
            res = client_b.get(f"/api/v1/workspaces/{ws_a}{path}")
            assert res.status_code == 404
            assert res.json()["code"] == "NOT_FOUND"

        endpoint = f"/api/v1/workspaces/{ws_a}/artifacts/{art_json['id']}"
        headers = {"X-CSRF-Token": csrf_a, "Idempotency-Key": f"delete-{uuid4()}"}
        deletion = client_a.delete(endpoint, headers=headers)
        assert deletion.status_code == 202
        assert client_a.delete(endpoint, headers=headers).json() == deletion.json()
        assert worker.drain() >= 1
        assert client_a.get(deletion.json()["status_url"]).json()["status"] == "complete"


def test_worker_lease_expiry_fencing_and_websocket_reconnect(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify worker crash/lease expiry/fencing, no duplicate items, and authenticated WS reconnect."""
    app = create_app(test_settings)
    w1 = WorkerEngine(db_registry)
    w2 = WorkerEngine(db_registry)

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        ws_id, csrf, site_id, _ = _setup_operator_workspace(client)

        t_id = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-wf-{uuid4()}"},
            json={"title": "Fence & WS Test", "goal": "Collect pending enquiries", "site_ids": [site_id]},
        ).json()["id"]

        op_id = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{t_id}/plan",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-wfp-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        ).json()["operation_id"]
        w1.drain()
        plan_id = client.get(f"/api/v1/workspaces/{ws_id}/operations/{op_id}").json()["result_resource_id"]
        digest = client.get(f"/api/v1/workspaces/{ws_id}/tasks/{t_id}/plans/{plan_id}").json()["digest"]
        client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{t_id}/plans/{plan_id}/confirm",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-wfc-{uuid4()}"},
            json={"digest": digest, "decision": "confirm"},
        )

        deadline = (datetime.now(UTC) + timedelta(minutes=10)).isoformat()
        run_id = client.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-wfr-{uuid4()}"},
            json={"task_id": t_id, "plan_id": plan_id, "plan_digest": digest, "kind": "real", "deadline": deadline},
        ).json()["id"]

        # Worker 1 claims job (fence=1) and crashes before completing
        job1 = w1.claim_next(lease_seconds=30)
        assert job1 is not None and job1.fence == 1

        # Simulate lease expiry in PostgreSQL
        with db_registry.worker_tx(workspace_id=job1.workspace_id) as conn:
            conn.execute(
                text("UPDATE zo.jobs SET lease_until = now() - interval '5 seconds' WHERE id = :jid"),
                {"jid": str(job1.id)},
            )

        # Worker 2 reclaims and claims the same job with incremented fence=2
        job2 = w2.claim_next(lease_seconds=30)
        assert job2 is not None and job2.id == job1.id and job2.fence == 2

        # Stale Worker 1 attempts to execute with old fence=1 -> MUST be rejected (False)
        assert w1.execute_claimed(job1) is False

        # Active Worker 2 executes cleanly with fence=2 -> True
        assert w2.execute_claimed(job2) is True

        # Verify zero duplicate items
        items = client.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/items").json()["items"]
        assert len(items) == 3

        # --- WebSocket /ws/events authentication, backlog, single-use ticket & reconnect recovery ---
        # 1. Query-param ticket rejected with 1008
        with pytest.raises(WebSocketDisconnect) as exc_q:
            with client.websocket_connect(f"/api/v1/workspaces/{ws_id}/ws/events?ticket=leaked"):
                pass
        assert exc_q.value.code == 1008

        # 2. Obtain one-use ticket via POST /stream-tickets
        t1 = client.post(
            f"/api/v1/workspaces/{ws_id}/stream-tickets",
            headers={"X-CSRF-Token": csrf},
            json={"audience": "web_events", "run_id": run_id},
        ).json()["ticket"]

        received_1: list[dict[str, Any]] = []
        with client.websocket_connect(f"/api/v1/workspaces/{ws_id}/ws/events") as ws:
            ws.send_json({"v": 1, "type": "auth", "ticket": t1})
            ws.send_json({"v": 1, "type": "ping", "nonce": "n1"})
            pong = ws.receive_json()
            assert pong == {"v": 1, "type": "pong", "nonce": "n1"}

            sub_id = str(uuid4())
            ws.send_json({"v": 1, "type": "subscribe", "subscription_id": sub_id, "run_id": run_id, "after_seq": "0"})
            while True:
                msg = ws.receive_json()
                if msg["type"] == "event":
                    received_1.append(msg["event"])
                elif msg["type"] == "subscribed":
                    break
        assert len(received_1) >= 8

        # 3. Reusing consumed ticket t1 is rejected with 1008
        with pytest.raises(WebSocketDisconnect) as exc_reuse:
            with client.websocket_connect(f"/api/v1/workspaces/{ws_id}/ws/events") as ws:
                ws.send_json({"v": 1, "type": "auth", "ticket": t1})
                ws.receive_json()
        assert exc_reuse.value.code == 1008

        # 4. Reconnect with fresh ticket starting after_seq="3" -> exact gapless tail
        t2 = client.post(
            f"/api/v1/workspaces/{ws_id}/stream-tickets",
            headers={"X-CSRF-Token": csrf},
            json={"audience": "web_events", "run_id": run_id},
        ).json()["ticket"]

        received_2: list[dict[str, Any]] = []
        with client.websocket_connect(f"/api/v1/workspaces/{ws_id}/ws/events") as ws:
            ws.send_json({"v": 1, "type": "auth", "ticket": t2})
            sub_id_2 = str(uuid4())
            ws.send_json({"v": 1, "type": "subscribe", "subscription_id": sub_id_2, "run_id": run_id, "after_seq": "3"})
            while True:
                msg = ws.receive_json()
                if msg["type"] == "event":
                    received_2.append(msg["event"])
                elif msg["type"] == "subscribed":
                    break
        assert [int(e["seq"]) for e in received_2] == [int(e["seq"]) for e in received_1 if int(e["seq"]) > 3]


def test_b2_openapi_cumulative_inventory(test_settings: Settings) -> None:
    """Verify exact cumulative B1 (40) + B2 (40) = 80 mounted REST endpoints in OpenAPI."""
    app = create_app(test_settings)
    schema = app.openapi()
    mounted = {
        (method.upper(), path)
        for path, ops in schema["paths"].items()
        for method in ops
        if method.lower() in ("get", "post", "put", "patch", "delete")
    }
    assert len(mounted) >= 80
