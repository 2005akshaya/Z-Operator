"""Real-PostgreSQL B1/B2 audit remediation tests: atomic idempotency, immutable scope, worker CLI, RLS, task PATCH."""
from __future__ import annotations

import io
import os
import secrets
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from z_operator.api.security import sha256_bytes
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine

BACKEND_DIR = Path(__file__).resolve().parent.parent


def _register_login(client: TestClient, email: str, name: str) -> tuple[str, str]:
    r_reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "name": name, "password": "StrongPassword123!"},
    )
    assert r_reg.status_code == 202
    r_log = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPassword123!"},
    )
    assert r_log.status_code == 200
    body = r_log.json()
    return str(body["csrf_token"]), str(body["user"]["id"])


def _bootstrap_ws_operator(client: TestClient) -> tuple[str, str, str, str, str]:
    suffix = secrets.token_hex(4)
    csrf, user_id = _register_login(client, f"rem-{suffix}@example.com", "Rem Owner")
    ws_id = client.post(
        "/api/v1/workspaces",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-ws-{uuid4()}"},
        json={"name": f"Rem Ops {suffix}", "kind": "organization"},
    ).json()["id"]
    member_id = client.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"]
    roles = {r["key"]: r["id"] for r in client.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]}
    put_r = client.put(
        f"/api/v1/workspaces/{ws_id}/members/{member_id}/roles",
        headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
        json={"role_ids": [roles["owner"], roles["operator"]]},
    )
    assert put_r.status_code == 200
    site_id = client.post(
        f"/api/v1/workspaces/{ws_id}/sites",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-site-{uuid4()}"},
        json={
            "origin": "http://127.0.0.1:4173",
            "label": "CRM Fixture Primary",
            "capabilities": ["navigate", "observe", "read", "extract"],
            "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/"]},
        },
    ).json()["id"]
    return str(ws_id), csrf, str(site_id), str(member_id), user_id


def test_atomic_idempotency_concurrent_same_conflicting_rollback_and_expiry(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify genuine concurrent PostgreSQL idempotency serialization, conflict, rollback safety, and expiry."""
    app = create_app(test_settings)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        ws_id, csrf, _, _, _ = _bootstrap_ws_operator(client)
        cookies = dict(client.cookies)

        # 1. Genuine concurrent identical requests with same Idempotency-Key -> exactly 1 site created
        shared_key = f"idem-conc-same-{uuid4()}"
        site_payload: dict[str, object] = {
            "origin": "https://concurrent-same.example.invalid",
            "label": "Concurrent Same",
            "capabilities": ["navigate", "read"],
            "restrictions": {"max_pages": 5, "allow_frames": False, "allowed_paths": ["/"]},
        }

        def _post_site(payload: dict[str, object], key: str) -> tuple[int, dict[str, object]]:
            with TestClient(app, base_url="http://127.0.0.1:8000", cookies=cookies) as c:
                r = c.post(
                    f"/api/v1/workspaces/{ws_id}/sites",
                    headers={"X-CSRF-Token": csrf, "Idempotency-Key": key},
                    json=payload,
                )
                return r.status_code, r.json()

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(_post_site, site_payload, shared_key)
            f2 = pool.submit(_post_site, site_payload, shared_key)
            s1, b1 = f1.result()
            s2, b2 = f2.result()

        assert s1 == 201 and s2 == 201
        assert b1["id"] == b2["id"]

        # 2. Genuine concurrent conflicting payloads with same Idempotency-Key -> one 201, one 409
        conflict_key = f"idem-conc-diff-{uuid4()}"
        p_a = {**site_payload, "origin": "https://conc-a.example.invalid", "label": "A"}
        p_b = {**site_payload, "origin": "https://conc-b.example.invalid", "label": "B"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            fa = pool.submit(_post_site, p_a, conflict_key)
            fb = pool.submit(_post_site, p_b, conflict_key)
            res = sorted([fa.result()[0], fb.result()[0]])
        assert res == [201, 409]

        # 3. Transaction rollback on failed request does NOT poison key; retry succeeds
        rb_key = f"idem-rollback-{uuid4()}"
        bad = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": rb_key},
            json={"title": "Bad Site Task", "goal": "Test", "site_ids": [str(uuid4())]},
        )
        assert bad.status_code == 422

        retry = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": rb_key},
            json={"title": "Recovered Task", "goal": "Test", "site_ids": []},
        )
        assert retry.status_code == 201

        # 4. Expired idempotency record is evicted and allowed to re-execute
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            conn.execute(
                text(
                    "UPDATE zo.idempotency_records SET expires_at = now() - interval '5 minutes' "
                    "WHERE workspace_id = :ws AND idem_key = :ik"
                ),
                {"ws": ws_id, "ik": rb_key},
            )
        after_exp = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": rb_key},
            json={"title": "After Expiry Task", "goal": "Fresh", "site_ids": []},
        )
        assert after_exp.status_code == 201
        assert after_exp.json()["id"] != retry.json()["id"]


def test_immutable_execution_scope_and_task_patch_validation(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify runs execute frozen plan scope, block on revoked site, and PATCH validates inputs/artifacts/sites."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry)

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        ws_id, csrf, site_id, _, _ = _bootstrap_ws_operator(client)

        # Upload a ready artifact for task input validation
        art_id = client.post(
            f"/api/v1/workspaces/{ws_id}/artifacts",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-art-{uuid4()}"},
            files={"file": ("brief.txt", b"customer filter list", "text/plain")},
            data={"kind": "input_document", "privacy": "internal"},
        ).json()["id"]

        # Create task with valid site_id & artifact input
        t_resp = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-t1-{uuid4()}"},
            json={
                "title": "Immutable Scope Task",
                "goal": "Collect pending enquiries",
                "site_ids": [site_id],
                "inputs": [{"name": "brief", "kind": "artifact", "privacy": "internal", "artifact_id": art_id}],
            },
        )
        assert t_resp.status_code == 201
        task_id = t_resp.json()["id"]

        # Compile & confirm plan v1
        op_id = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-p1-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        ).json()["operation_id"]
        worker.drain()
        plan_id = client.get(f"/api/v1/workspaces/{ws_id}/operations/{op_id}").json()["result_resource_id"]
        digest = client.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}").json()["digest"]
        client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}/confirm",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-c1-{uuid4()}"},
            json={"digest": digest, "decision": "confirm"},
        )

        # Queue run R1 against confirmed plan v1 (do NOT execute yet)
        deadline = (datetime.now(UTC) + timedelta(minutes=15)).isoformat()
        r1_id = client.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-r1-{uuid4()}"},
            json={"task_id": task_id, "plan_id": plan_id, "plan_digest": digest, "kind": "real", "deadline": deadline},
        ).json()["id"]

        # Task PATCH negative validation checks
        assert client.patch(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
            json={},
        ).status_code == 422

        assert client.patch(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
            json={"site_ids": [str(uuid4())]},
        ).status_code == 422

        assert client.patch(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
            json={"inputs": [{"name": "bad", "kind": "artifact", "privacy": "internal", "artifact_id": str(uuid4())}]},
        ).status_code == 422

        # Valid Task PATCH mutates goal to 'partial' and replaces inputs with value input
        patched = client.patch(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
            json={
                "goal": "partial mutated goal after queue",
                "inputs": [{"name": "filter", "kind": "value", "privacy": "internal", "value": "urgent"}],
            },
        )
        assert patched.status_code == 200
        assert patched.json()["revision"] == "2"
        assert patched.json()["inputs"][0]["name"] == "filter"
        assert patched.json()["inputs"][0]["value"] == "urgent"

        # Prior plan confirmation is now revoked and cannot start a new run
        plan_after = client.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}").json()
        assert plan_after["confirmation"] == "revoked"
        stale_run = client.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-r-stale-{uuid4()}"},
            json={"task_id": task_id, "plan_id": plan_id, "plan_digest": digest, "kind": "real", "deadline": deadline},
        )
        assert stale_run.status_code == 409

        # Execute already-queued R1 -> MUST run frozen plan v1 (completed/pass, NOT mutated 'partial' goal!)
        worker.drain()
        snap1 = client.get(f"/api/v1/workspaces/{ws_id}/runs/{r1_id}").json()
        assert snap1["run"]["status"] == "completed"
        assert snap1["run"]["verification"] == "pass"

        # Compile & confirm plan v2, queue R2, then disable site_id before execution -> R2 MUST become blocked!
        op2 = client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
            headers={"X-CSRF-Token": csrf, "If-Match": '"2"', "Idempotency-Key": f"idem-p2-{uuid4()}"},
            json={"expected_intent_revision": "2"},
        ).json()["operation_id"]
        worker.drain()
        p2_id = client.get(f"/api/v1/workspaces/{ws_id}/operations/{op2}").json()["result_resource_id"]
        d2 = client.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{p2_id}").json()["digest"]
        client.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{p2_id}/confirm",
            headers={"X-CSRF-Token": csrf, "If-Match": '"2"', "Idempotency-Key": f"idem-c2-{uuid4()}"},
            json={"digest": d2, "decision": "confirm"},
        )
        r2_id = client.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-r2-{uuid4()}"},
            json={"task_id": task_id, "plan_id": p2_id, "plan_digest": d2, "kind": "real", "deadline": deadline},
        ).json()["id"]

        # Disable site scope before worker runs R2
        dis = client.patch(
            f"/api/v1/workspaces/{ws_id}/sites/{site_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
            json={"enabled": False},
        )
        assert dis.status_code == 200

        worker.drain()
        snap2 = client.get(f"/api/v1/workspaces/{ws_id}/runs/{r2_id}").json()
        assert snap2["run"]["status"] == "blocked"
        assert snap2["run"]["verification"] == "unknown"


def test_same_workspace_resource_authorization_and_grant_revocation(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify same-workspace Operator B cannot access Operator A resources until granted, and loses access on revoke."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry)

    with TestClient(app, base_url="http://127.0.0.1:8000") as client_a, TestClient(
        app, base_url="http://127.0.0.1:8000"
    ) as client_b:
        ws_id, csrf_a, site_id, owner_mid, owner_uid = _bootstrap_ws_operator(client_a)
        suffix = secrets.token_hex(4)
        email_b = f"op-b-{suffix}@example.com"
        csrf_b, _ = _register_login(client_b, email_b, "Operator B")

        # Invite Operator B into the SAME workspace with operator role ONLY (no audit.read)
        roles = {r["key"]: r["id"] for r in client_a.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]}
        raw_inv = f"inv-b-{secrets.token_hex(16)}"
        with db_registry.tenant_tx(
            workspace_id=UUID(ws_id), member_id=UUID(owner_mid), user_id=UUID(owner_uid)
        ) as conn:
            conn.execute(
                text(
                    "INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) "
                    "VALUES (:ws, :email, :rid, :inv, :th, now() + interval '1 hour')"
                ),
                {"ws": ws_id, "email": email_b, "rid": roles["operator"], "inv": owner_mid, "th": sha256_bytes(raw_inv)},
            )
        member_b_id = client_b.post(
            "/api/v1/invitations/accept",
            headers={"X-CSRF-Token": csrf_b},
            json={"token": raw_inv},
        ).json()["id"]

        # Owner A creates artifact, task, plan, run, dataset, and report
        art_id = client_a.post(
            f"/api/v1/workspaces/{ws_id}/artifacts",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-a-{uuid4()}"},
            files={"file": ("secret.txt", b"private owner artifact", "text/plain")},
            data={"kind": "input_document", "privacy": "confidential"},
        ).json()["id"]
        task_id = client_a.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-t-{uuid4()}"},
            json={"title": "Owner Private Task", "goal": "Collect pending enquiries", "site_ids": [site_id]},
        ).json()["id"]
        op_id = client_a.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"', "Idempotency-Key": f"idem-p-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        ).json()["operation_id"]
        worker.drain()
        plan_id = client_a.get(f"/api/v1/workspaces/{ws_id}/operations/{op_id}").json()["result_resource_id"]
        digest = client_a.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}").json()["digest"]
        client_a.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}/confirm",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"', "Idempotency-Key": f"idem-c-{uuid4()}"},
            json={"digest": digest, "decision": "confirm"},
        )
        deadline = (datetime.now(UTC) + timedelta(minutes=15)).isoformat()
        run_id = client_a.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-r-{uuid4()}"},
            json={"task_id": task_id, "plan_id": plan_id, "plan_digest": digest, "kind": "real", "deadline": deadline},
        ).json()["id"]
        worker.drain()
        ds_id = client_a.get(f"/api/v1/workspaces/{ws_id}/datasets").json()["items"][0]["id"]
        rep_id = client_a.post(
            f"/api/v1/workspaces/{ws_id}/runs/{run_id}/reports",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-rep-{uuid4()}"},
            json={"dataset_id": ds_id, "format": "json", "parameters": {"format": "json", "fields": []}},
        ).json()["resource_id"]
        worker.drain()

        # 1. Same-workspace Operator B WITHOUT resource_grant MUST get 404 on ALL Owner A resources
        for path in (
            f"/tasks/{task_id}",
            f"/runs/{run_id}",
            f"/runs/{run_id}/steps",
            f"/runs/{run_id}/items",
            f"/runs/{run_id}/events",
            f"/datasets/{ds_id}",
            f"/reports/{rep_id}",
            f"/reports/{rep_id}/download",
            f"/artifacts/{art_id}",
            f"/artifacts/{art_id}/download",
        ):
            r = client_b.get(f"/api/v1/workspaces/{ws_id}{path}")
            assert r.status_code == 404, f"Expected 404 for {path}, got {r.status_code}"

        # Operator B WS subscribe to Owner A run is denied with NOT_FOUND error frame
        t_b = client_b.post(
            f"/api/v1/workspaces/{ws_id}/stream-tickets",
            headers={"X-CSRF-Token": csrf_b},
            json={"audience": "web_events", "run_id": run_id},
        ).json()["ticket"]
        with client_b.websocket_connect(f"/api/v1/workspaces/{ws_id}/ws/events") as ws:
            ws.send_json({"v": 1, "type": "auth", "ticket": t_b})
            ws.send_json({"v": 1, "type": "subscribe", "subscription_id": str(uuid4()), "run_id": run_id, "after_seq": "0"})
            msg = ws.receive_json()
            assert msg["type"] == "error"
            assert msg["problem"]["status"] == 404

        # 2. Admin grants Operator B explicit resource_grant on Run R -> Operator B can read run, dataset, report
        grant_id = client_a.post(
            f"/api/v1/workspaces/{ws_id}/resource-grants",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-g-{uuid4()}"},
            json={"member_id": member_b_id, "resource_kind": "run", "resource_id": run_id, "capability": "run.read"},
        ).json()["id"]

        assert client_b.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}").status_code == 200
        assert client_b.get(f"/api/v1/workspaces/{ws_id}/datasets/{ds_id}").status_code == 200
        assert client_b.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_id}/download").status_code == 200
        # Still cannot read unrelated private artifact Art!
        assert client_b.get(f"/api/v1/workspaces/{ws_id}/artifacts/{art_id}").status_code == 404

        # A read grant cannot authorize erasure of someone else's outputs.
        for resource in (f"artifacts/{art_id}", f"reports/{rep_id}"):
            denied = client_b.delete(
                f"/api/v1/workspaces/{ws_id}/{resource}",
                headers={"X-CSRF-Token": csrf_b, "Idempotency-Key": f"deny-erase-{uuid4()}"},
            )
            assert denied.status_code in (403, 404)
            assert client_a.get(f"/api/v1/workspaces/{ws_id}/{resource}/download").status_code == 200

        # 3. Admin revokes resource_grant -> Operator B immediately denied (404) again
        del_g = client_a.delete(
            f"/api/v1/workspaces/{ws_id}/resource-grants/{grant_id}",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-dg-{uuid4()}"},
        )
        assert del_g.status_code == 204
        assert client_b.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}").status_code == 404
        assert client_b.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_id}/download").status_code == 404


def test_standalone_operational_worker_subprocess_end_to_end(test_settings: Settings) -> None:
    """Verify full async HTTP workflow completes via independent `python -m z_operator.worker` subprocess (no drain())."""
    env = {
        **os.environ,
        "ZO_ENV": "test",
        "ZO_ALLOW_SYNTHETIC_ADAPTERS": "true",
        "ZO_DB_MIGRATOR_URL": test_settings.zo_db_migrator_url,
        "ZO_DB_API_URL": test_settings.zo_db_api_url,
        "ZO_DB_AUTH_URL": test_settings.zo_db_auth_url,
        "ZO_DB_WORKER_URL": test_settings.zo_db_worker_url,
    }
    proc = subprocess.Popen(
        [sys.executable, "-m", "z_operator.worker", "--poll-interval", "0.1", "--lease-seconds", "30"],
        cwd=str(BACKEND_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        app = create_app(test_settings)
        with TestClient(app, base_url="http://127.0.0.1:8000") as client:
            ws_id, csrf, site_id, _, _ = _bootstrap_ws_operator(client)

            task_id = client.post(
                f"/api/v1/workspaces/{ws_id}/tasks",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-cli-t-{uuid4()}"},
                json={"title": "Async Worker CLI Task", "goal": "Collect pending enquiries", "site_ids": [site_id]},
            ).json()["id"]

            # Queue plan compilation and poll GET /operations/{id} until background worker completes it
            op_plan = client.post(
                f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
                headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-cli-p-{uuid4()}"},
                json={"expected_intent_revision": "1"},
            ).json()["operation_id"]

            plan_id = None
            for _ in range(150):
                op = client.get(f"/api/v1/workspaces/{ws_id}/operations/{op_plan}").json()
                if op["status"] == "complete":
                    plan_id = op["result_resource_id"]
                    break
                time.sleep(0.1)
            assert plan_id is not None, "Standalone worker did not complete plan.compile in time"

            digest = client.get(f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}").json()["digest"]
            client.post(
                f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plans/{plan_id}/confirm",
                headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-cli-c-{uuid4()}"},
                json={"digest": digest, "decision": "confirm"},
            )

            deadline = (datetime.now(UTC) + timedelta(minutes=15)).isoformat()
            run_id = client.post(
                f"/api/v1/workspaces/{ws_id}/runs",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-cli-r-{uuid4()}"},
                json={"task_id": task_id, "plan_id": plan_id, "plan_digest": digest, "kind": "real", "deadline": deadline},
            ).json()["id"]

            # Poll GET /runs/{id} until standalone worker finishes execution
            final_status = ""
            for _ in range(80):
                snap = client.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}").json()
                final_status = snap["run"]["status"]
                if final_status == "completed":
                    break
                time.sleep(0.1)
            assert final_status == "completed"

            # Queue XLSX report generation and poll until ready
            rep_acc = client.post(
                f"/api/v1/workspaces/{ws_id}/runs/{run_id}/reports",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-cli-rep-{uuid4()}"},
                json={"format": "xlsx", "parameters": {"format": "xlsx", "fields": []}},
            ).json()
            rep_id = rep_acc["resource_id"]
            rep_op = rep_acc["operation_id"]

            rep_done = False
            for _ in range(80):
                if client.get(f"/api/v1/workspaces/{ws_id}/operations/{rep_op}").json()["status"] == "complete":
                    rep_done = True
                    break
                time.sleep(0.1)
            assert rep_done

            dl = client.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_id}/download")
            assert dl.status_code == 200
            wb = load_workbook(io.BytesIO(dl.content))
            assert "Extracted Data" in wb.sheetnames
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
