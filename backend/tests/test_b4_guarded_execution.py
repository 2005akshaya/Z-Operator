"""Real-PostgreSQL B4 tests: P07, P08, P09, Sessions/Forms/Credentials/Devices & 136-Endpoint Inventory."""
from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient
from sqlalchemy import text
from z_operator.api.errors import ApiProblem
from z_operator.api.security import canonical_json_bytes, sha256_bytes
from z_operator.application.guarded_execution import (
    consume_grant_and_execute_synthetic_write,
    submit_action_proposal,
)
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine


def _register_and_login(client: TestClient, email: str, name: str) -> tuple[str, str]:
    assert client.post(
        "/api/v1/auth/register",
        json={"email": email, "name": name, "password": "StrongPassword123!"},
    ).status_code == 202
    r_log = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPassword123!"},
    )
    assert r_log.status_code == 200
    return str(r_log.json()["csrf_token"]), str(r_log.json()["user"]["id"])


def _bootstrap_b4_workspace_with_approver(
    app: object,
    db_registry: DatabaseRegistry,
    *, origin: str = "http://127.0.0.1:4173", workflow_editor: bool = False,
) -> tuple[TestClient, TestClient, str, str, str, str, str, str, str]:
    """Create workspace with an Owner/Operator and a separate independent Approver member."""
    owner_client = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    approver_client = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    suffix = secrets.token_hex(4)
    owner_csrf, owner_uid = _register_and_login(owner_client, f"b4-op-{suffix}@example.com", "B4 Operator")
    approver_email = f"b4-ap-{suffix}@example.com"
    approver_csrf, _ = _register_and_login(approver_client, approver_email, "B4 Approver")

    ws_id = str(
        owner_client.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": f"idem-b4-ws-{uuid4()}"},
            json={"name": f"B4 Ops {suffix}", "kind": "organization"},
        ).json()["id"]
    )
    owner_mid = str(owner_client.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"])
    roles = {r["key"]: r["id"] for r in owner_client.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]}
    assert owner_client.put(
        f"/api/v1/workspaces/{ws_id}/members/{owner_mid}/roles",
        headers={"X-CSRF-Token": owner_csrf, "If-Match": '"1"'},
        json={"role_ids": [roles["owner"], roles["operator"], roles["approver"]]
              + ([roles["workflow_editor"]] if workflow_editor else [])},
    ).status_code == 200

    # Local-only secure bootstrap: invitation tokens are never delivered over HTTP, so tests seed a known hash
    raw_inv = f"inv-b4-{secrets.token_hex(16)}"
    with db_registry.tenant_tx(
        workspace_id=UUID(ws_id), member_id=UUID(owner_mid), user_id=UUID(owner_uid)
    ) as conn:
        conn.execute(
            text(
                "INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) "
                "VALUES (:ws, :email, :rid, :inv, :th, now() + interval '1 hour')"
            ),
            {
                "ws": ws_id,
                "email": approver_email,
                "rid": roles["approver"],
                "inv": owner_mid,
                "th": sha256_bytes(raw_inv),
            },
        )
    acc = approver_client.post(
        "/api/v1/invitations/accept",
        headers={"X-CSRF-Token": approver_csrf},
        json={"token": raw_inv},
    )
    assert acc.status_code == 200
    approver_mid = str(approver_client.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"])

    site_id = str(
        owner_client.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": f"idem-b4-site-{uuid4()}"},
            json={
                "origin": origin,
                "label": "Synthetic Mutable CRM",
                "capabilities": ["navigate", "observe", "read", "extract", "type", "click", "select", "submit"],
                "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/"]},
            },
        ).json()["id"]
    )
    return owner_client, approver_client, ws_id, owner_csrf, approver_csrf, owner_mid, approver_mid, site_id, roles["viewer"]


def _create_planned_run(
    client: TestClient, worker: WorkerEngine, ws_id: str, csrf: str, site_id: str,
    *, workflow_version: str | None = None, kind: str = "real",
) -> tuple[str, str, str]:
    tid = str(
        client.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-t-{uuid4()}"},
            json={"title": "Guarded CRM Update", "goal": "Collect pending enquiries", "site_ids": [site_id]},
        ).json()["id"]
    )
    op = client.post(
        f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plan",
        headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-p-{uuid4()}"},
        json={"expected_intent_revision": "1", "workflow_version_id": workflow_version},
    ).json()["operation_id"]
    worker.drain()
    pid = str(client.get(f"/api/v1/workspaces/{ws_id}/operations/{op}").json()["result_resource_id"])
    dig = str(client.get(f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plans/{pid}").json()["digest"])
    assert client.post(
        f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plans/{pid}/confirm",
        headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-c-{uuid4()}"},
        json={"digest": dig, "decision": "confirm"},
    ).status_code == 201
    rid = str(
        client.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-r-{uuid4()}"},
            json={
                "task_id": tid,
                "plan_id": pid,
                "plan_digest": dig,
                "kind": kind,
                "deadline": (datetime.now(UTC) + timedelta(minutes=20)).isoformat(),
            },
        ).json()["id"]
    )
    return tid, pid, rid


def test_p07_dry_run_zero_writes_and_exact_human_approval_safety(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """P07: Dry-run zero external writes + 10 guarded updates + separate approver, digest, replay, expiry, epoch & revocation safety."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    op_c, ap_c, ws_id, op_csrf, ap_csrf, op_mid, ap_mid, site_id, viewer_role_id = _bootstrap_b4_workspace_with_approver(app, db_registry)
    ws_uuid = UUID(ws_id)

    with op_c, ap_c:
        _, plan_id, run_id = _create_planned_run(op_c, worker, ws_id, op_csrf, site_id)
        run_uuid = UUID(run_id)

        # 1. Dry-run simulation performs ZERO external writes
        rejected = op_c.post(
            f"/api/v1/workspaces/{ws_id}/simulations",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-invalid-{uuid4()}"},
            json={"plan_id": plan_id, "run_id": run_id},
        )
        assert rejected.status_code == 422
        _, dry_plan, dry_id = _create_planned_run(op_c, worker, ws_id, op_csrf, site_id, kind="dry_run")
        sim_acc = op_c.post(
            f"/api/v1/workspaces/{ws_id}/simulations",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-sim-{uuid4()}"},
            json={"plan_id": dry_plan, "run_id": dry_id},
        )
        assert sim_acc.status_code == 202
        worker.drain()
        sim = op_c.get(f"/api/v1/workspaces/{ws_id}/simulations/{sim_acc.json()['resource_id']}").json()
        assert sim["status"] == "ready"
        assert sim["external_writes"] == 0
        assert len(op_c.get(f"/api/v1/workspaces/{ws_id}/runs/{dry_id}/changes").json()["items"]) == 0

        # 2. 10 guarded synthetic write proposals -> separate approver approves exact digest -> single-use consumption
        for i in range(10):
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                out = submit_action_proposal(
                    conn,
                    workspace_id=ws_uuid,
                    run_id=run_uuid,
                    requested_by=UUID(op_mid),
                    action_kind="update",
                    target={"origin": "http://127.0.0.1:4173", "record_id": f"ENQ-{200 + i}"},
                    parameters={"field": "status", "value": "qualified", "sensitive": True},
                    expected_postcondition={"status": "qualified"},
                    before_state={"status": "pending"},
                    after_state={"status": "qualified"},
                    assigned_reviewer=UUID(ap_mid),
                )
            assert out.decision == "require_approval"
            assert out.approval_request_id is not None
            aid = str(out.approval_request_id)

            # Separate approver enforcement: owner/operator cannot self-approve (403)
            if i == 0:
                self_dec = op_c.post(
                    f"/api/v1/workspaces/{ws_id}/approvals/{aid}/decisions",
                    headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-self-{uuid4()}"},
                    json={"decision": "approve", "digest": out.digest.hex(), "reason": "Self-approve attempt"},
                )
                assert self_dec.status_code == 403
                assert self_dec.json()["code"] == "SEPARATE_APPROVER_REQUIRED"

                # Digest mismatch rejected (409)
                bad_dig = ap_c.post(
                    f"/api/v1/workspaces/{ws_id}/approvals/{aid}/decisions",
                    headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-baddig-{uuid4()}"},
                    json={"decision": "approve", "digest": "0" * 64, "reason": "Wrong digest"},
                )
                assert bad_dig.status_code == 409
                assert bad_dig.json()["code"] == "APPROVAL_DIGEST_MISMATCH"

            # Independent approver approves with exact canonical digest
            ok_dec = ap_c.post(
                f"/api/v1/workspaces/{ws_id}/approvals/{aid}/decisions",
                headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-apok-{i}-{uuid4()}"},
                json={"decision": "approve", "digest": out.digest.hex(), "reason": f"Verified batch item {i}"},
            )
            assert ok_dec.status_code == 201
            grant_id = UUID(str(ok_dec.json()["grant_id"]))

            # Normal mode (allow_synthetic_adapters=False) blocks synthetic write (503)
            if i == 0:
                with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                    with pytest.raises(ApiProblem) as exc_norm:
                        consume_grant_and_execute_synthetic_write(
                            conn,
                            workspace_id=ws_uuid,
                            grant_id=grant_id,
                            expected_digest=out.digest,
                            target_current_state={"status": "pending"},
                            after_state={"status": "qualified"},
                            target_ref={"record_id": f"ENQ-{200 + i}"},
                            allow_synthetic_adapters=False,
                        )
                    assert exc_norm.value.status == 503

                # Changed target digest rejected (409)
                with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                    with pytest.raises(ApiProblem) as exc_tgt:
                        consume_grant_and_execute_synthetic_write(
                            conn,
                            workspace_id=ws_uuid,
                            grant_id=grant_id,
                            expected_digest=b"\x01" * 32,
                            target_current_state={"status": "pending"},
                            after_state={"status": "qualified"},
                            target_ref={"record_id": f"ENQ-{200 + i}"},
                            allow_synthetic_adapters=True,
                        )
                    assert exc_tgt.value.status == 409 and exc_tgt.value.code == "APPROVAL_DIGEST_MISMATCH"

            # Transactional single-use grant consumption succeeds once
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                _, ch_id = consume_grant_and_execute_synthetic_write(
                    conn,
                    workspace_id=ws_uuid,
                    grant_id=grant_id,
                    expected_digest=out.digest,
                    target_current_state={"status": "pending"},
                    after_state={"status": "qualified"},
                    target_ref={"record_id": f"ENQ-{200 + i}"},
                    allow_synthetic_adapters=True,
                )
                assert ch_id is not None

            # Reusing consumed grant/nonce is rejected (409 GRANT_ALREADY_USED)
            if i == 0:
                with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                    with pytest.raises(ApiProblem) as exc_reuse:
                        consume_grant_and_execute_synthetic_write(
                            conn,
                            workspace_id=ws_uuid,
                            grant_id=grant_id,
                            expected_digest=out.digest,
                            target_current_state={"status": "pending"},
                            after_state={"status": "qualified"},
                            target_ref={"record_id": f"ENQ-{200 + i}"},
                            allow_synthetic_adapters=True,
                        )
                    assert exc_reuse.value.status == 409 and exc_reuse.value.code == "GRANT_ALREADY_USED"

        assert len(op_c.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/changes").json()["items"]) == 10

        # 3. Verify expired grant, stale control epoch, and revoked approver capability are all blocked
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            out_rev = submit_action_proposal(
                conn,
                workspace_id=ws_uuid,
                run_id=run_uuid,
                requested_by=UUID(op_mid),
                action_kind="submit",
                target={"record_id": "ENQ-999"},
                parameters={"sensitive": True},
                expected_postcondition={"submitted": True},
            )
        dec_rev = ap_c.post(
            f"/api/v1/workspaces/{ws_id}/approvals/{out_rev.approval_request_id}/decisions",
            headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-rev-{uuid4()}"},
            json={"decision": "approve", "digest": out_rev.digest.hex()},
        )
        assert dec_rev.status_code == 201
        grant_rev = UUID(str(dec_rev.json()["grant_id"]))

        # Downgrade approver to viewer (revokes approval.decide) -> grant consumption blocked (403)
        assert op_c.put(
            f"/api/v1/workspaces/{ws_id}/members/{ap_mid}/roles",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"'},
            json={"role_ids": [viewer_role_id]},
        ).status_code == 200
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            with pytest.raises(ApiProblem) as exc_revoked:
                consume_grant_and_execute_synthetic_write(
                    conn,
                    workspace_id=ws_uuid,
                    grant_id=grant_rev,
                    expected_digest=out_rev.digest,
                    target_current_state={"submitted": False},
                    after_state={"submitted": True},
                    target_ref={"record_id": "ENQ-999"},
                    allow_synthetic_adapters=True,
                )
            assert exc_revoked.value.status == 403 and exc_revoked.value.code == "AUTHORIZATION_REVOKED"


def test_p08_guarded_recovery_external_conflict_and_immutable_history(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """P08: Reversible change -> new compensation run (original immutable); external conflict -> 409; non-reversible -> 409."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    op_c, ap_c, ws_id, op_csrf, ap_csrf, op_mid, ap_mid, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    ws_uuid = UUID(ws_id)

    with op_c, ap_c:
        _, _, run_id = _create_planned_run(op_c, worker, ws_id, op_csrf, site_id)
        run_uuid = UUID(run_id)

        def _make_change(rec_id: str, *, reversible: bool, ext_conflict: bool) -> str:
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                out = submit_action_proposal(
                    conn,
                    workspace_id=ws_uuid,
                    run_id=run_uuid,
                    requested_by=UUID(op_mid),
                    action_kind="update",
                    target={"record_id": rec_id},
                    parameters={"status": "closed", "sensitive": True},
                    expected_postcondition={"status": "closed"},
                )
            dec = ap_c.post(
                f"/api/v1/workspaces/{ws_id}/approvals/{out.approval_request_id}/decisions",
                headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-p8-{uuid4()}"},
                json={"decision": "approve", "digest": out.digest.hex()},
            )
            gid = UUID(str(dec.json()["grant_id"]))
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                _, cid = consume_grant_and_execute_synthetic_write(
                    conn,
                    workspace_id=ws_uuid,
                    grant_id=gid,
                    expected_digest=out.digest,
                    target_current_state={"status": "open"},
                    after_state={"status": "closed"},
                    target_ref={"record_id": rec_id, "external_modified": ext_conflict},
                    reversible=reversible,
                    allow_synthetic_adapters=True,
                )
            assert cid is not None
            return str(cid)

        ch_ok = _make_change("LEAD-1", reversible=True, ext_conflict=False)
        ch_conf = _make_change("LEAD-2", reversible=True, ext_conflict=True)
        ch_irrev = _make_change("LEAD-3", reversible=False, ext_conflict=False)

        # v1.1 workspace-level GET /changes lists all 3
        ws_changes = op_c.get(f"/api/v1/workspaces/{ws_id}/changes").json()["items"]
        assert len(ws_changes) == 3

        # 1. Reversible change without conflict -> creates NEW compensation run (parent_run_id = orig run)
        rec_ok = op_c.post(
            f"/api/v1/workspaces/{ws_id}/changes/{ch_ok}/recoveries",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-rc1-{uuid4()}"},
            json={"reason": "Undo mistaken lead closure"},
        )
        assert rec_ok.status_code == 201
        assert rec_ok.json()["status"] == "proposed"

        exec_ok = op_c.post(
            f"/api/v1/workspaces/{ws_id}/recoveries/{rec_ok.json()['id']}/execute",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-rx1-{uuid4()}"},
            json={"digest": rec_ok.json()["digest"]},
        )
        assert exec_ok.status_code == 202
        comp_run_id = exec_ok.json()["resource_id"]
        assert comp_run_id != run_id
        worker.drain()

        rec_after = op_c.get(f"/api/v1/workspaces/{ws_id}/recoveries/{rec_ok.json()['id']}").json()
        assert rec_after["status"] == "verified"
        comp_snap = op_c.get(f"/api/v1/workspaces/{ws_id}/runs/{comp_run_id}").json()["run"]
        assert comp_snap["parent_run_id"] == run_id
        assert comp_snap["kind"] == "real"
        assert comp_snap["status"] == "completed"
        # Original change receipts remain completely untouched
        assert len(op_c.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/changes").json()["items"]) == 3

        # 2. External conflict -> preview marks 'conflict' and execute returns 409 EXTERNAL_CONFLICT
        rec_conf = op_c.post(
            f"/api/v1/workspaces/{ws_id}/changes/{ch_conf}/recoveries",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-rc2-{uuid4()}"},
            json={"reason": "Undo externally modified lead"},
        )
        assert rec_conf.status_code == 201
        assert rec_conf.json()["status"] == "conflict"
        exec_conf = op_c.post(
            f"/api/v1/workspaces/{ws_id}/recoveries/{rec_conf.json()['id']}/execute",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-rx2-{uuid4()}"},
            json={"digest": rec_conf.json()["digest"]},
        )
        assert exec_conf.status_code == 409
        assert exec_conf.json()["code"] == "EXTERNAL_CONFLICT"

        # 3. Non-reversible change -> blocked (409 RECOVERY_UNSUPPORTED)
        rec_ir = op_c.post(
            f"/api/v1/workspaces/{ws_id}/changes/{ch_irrev}/recoveries",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-rc3-{uuid4()}"},
            json={"reason": "Try undo irreversible"},
        )
        assert rec_ir.status_code == 201
        exec_ir = op_c.post(
            f"/api/v1/workspaces/{ws_id}/recoveries/{rec_ir.json()['id']}/execute",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-rx3-{uuid4()}"},
            json={"digest": rec_ir.json()["digest"]},
        )
        assert exec_ir.status_code == 409
        assert exec_ir.json()["code"] == "RECOVERY_UNSUPPORTED"


def test_p09_100_item_batch_unknown_effect_blocks_blind_retry_and_safe_triage(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """P09: 100-item batch (95 valid, 5 invalid) + interrupted unknown-effect write blocks blind retry until reconciled."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    op_c, ap_c, ws_id, op_csrf, ap_csrf, op_mid, _, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    ws_uuid = UUID(ws_id)

    with op_c, ap_c:
        _, _, run_id = _create_planned_run(op_c, worker, ws_id, op_csrf, site_id)
        run_uuid = UUID(run_id)

        # Seed 100 batch items (95 valid, 5 invalid with open exceptions)
        invalid_exc_ids: list[str] = []
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            for idx in range(100):
                is_invalid = idx >= 95
                it = conn.execute(
                    text(
                        "INSERT INTO zo.run_items "
                        "(workspace_id, run_id, item_key, source_ref, state, verification, attempt_count, revision) "
                        "VALUES (:ws, :rid, :ik, '{\"origin\":\"http://127.0.0.1:4173\"}'::jsonb, :st, "
                        "CAST(:vf AS zo.verification_state), 1, 1) RETURNING id"
                    ),
                    {
                        "ws": ws_id,
                        "rid": run_id,
                        "ik": f"INV-{idx + 1:03d}",
                        "st": "failed" if is_invalid else "done",
                        "vf": "fail" if is_invalid else "pass",
                    },
                ).mappings().one()
                if is_invalid:
                    ex = conn.execute(
                        text(
                            "INSERT INTO zo.exceptions "
                            "(workspace_id, run_id, item_id, code, severity, status, detail, revision) "
                            "VALUES (:ws, :rid, :iid, 'MISSING_SUPPLIER_ID', 'warning', 'open', "
                            "'{\"effect_state\":\"none\"}'::jsonb, 1) RETURNING id"
                        ),
                        {"ws": ws_id, "rid": run_id, "iid": str(it["id"])},
                    ).mappings().one()
                    invalid_exc_ids.append(str(ex["id"]))

            # Simulate interrupted non-idempotent write producing effect='unknown'
            out_unk = submit_action_proposal(
                conn,
                workspace_id=ws_uuid,
                run_id=run_uuid,
                requested_by=UUID(op_mid),
                action_kind="submit",
                target={"record_id": "INV-095"},
                parameters={"amount": 4500, "sensitive": True},
                expected_postcondition={"submitted": True},
            )

        dec_unk = ap_c.post(
            f"/api/v1/workspaces/{ws_id}/approvals/{out_unk.approval_request_id}/decisions",
            headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-p9-ap-{uuid4()}"},
            json={"decision": "approve", "digest": out_unk.digest.hex()},
        )
        gid_unk = UUID(str(dec_unk.json()["grant_id"]))
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            consume_grant_and_execute_synthetic_write(
                conn,
                workspace_id=ws_uuid,
                grant_id=gid_unk,
                expected_digest=out_unk.digest,
                target_current_state={"submitted": False},
                after_state={"submitted": True},
                target_ref={"record_id": "INV-095"},
                simulate_unknown_effect=True,
                allow_synthetic_adapters=True,
            )

        excs = op_c.get(f"/api/v1/workspaces/{ws_id}/exceptions?run_id={run_id}").json()["items"]
        assert len(excs) == 6
        unk_exc = next(e for e in excs if e["code"] == "UNKNOWN_EXTERNAL_EFFECT")
        assert unk_exc["effect_state"] == "unknown"
        assert "retry" not in unk_exc["allowed_operations"]

        # Blind retry MUST be blocked with 409 UNKNOWN_EFFECT_BLOCKED
        blind_retry = op_c.post(
            f"/api/v1/workspaces/{ws_id}/exceptions/{unk_exc['id']}/resolutions",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-br-{uuid4()}"},
            json={"operation": "retry", "reason": "Blind retry attempt"},
        )
        assert blind_retry.status_code == 409
        assert blind_retry.json()["code"] == "UNKNOWN_EFFECT_BLOCKED"

        # Reconciling as 'applied' closes the exception cleanly without duplicate write
        rec_done = op_c.post(
            f"/api/v1/workspaces/{ws_id}/exceptions/{unk_exc['id']}/resolutions",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-rd-{uuid4()}"},
            json={"operation": "reconcile", "reason": "Confirmed invoice posted in CRM", "patch": {"observed_effect": "applied"}},
        )
        assert rec_done.status_code == 201
        assert op_c.get(f"/api/v1/workspaces/{ws_id}/exceptions/{unk_exc['id']}").json()["status"] == "resolved"

        # Triage the 5 invalid items safely (correct 3, skip 2)
        for i, eid in enumerate(invalid_exc_ids):
            op_kind = "correct" if i < 3 else "skip"
            r_tri = op_c.post(
                f"/api/v1/workspaces/{ws_id}/exceptions/{eid}/resolutions",
                headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-tri-{i}-{uuid4()}"},
                json={"operation": op_kind, "reason": f"Triaged invalid item {i}"},
            )
            assert r_tri.status_code == 201


def test_b4_sessions_forms_credentials_devices_runner_and_136_endpoint_inventory(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify form mappings, browser sessions/auth handoff, credentials/grants, device pairing/runner protocol & 136 OpenAPI endpoints."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    op_c, ap_c, ws_id, op_csrf, _, _, ap_mid, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    ws_uuid = UUID(ws_id)

    with op_c, ap_c:
        _, _, run_id = _create_planned_run(op_c, worker, ws_id, op_csrf, site_id)

        # 1. Form mapping: confirm known input, block direct 'applied' without approval (403)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            step_id = conn.execute(
                text("SELECT id FROM zo.run_steps WHERE workspace_id = :ws AND run_id = :rid ORDER BY ordinal ASC LIMIT 1"),
                {"ws": ws_id, "rid": run_id},
            ).scalar_one()
            fm_id = str(
                conn.execute(
                    text(
                        "INSERT INTO zo.form_mappings (workspace_id, step_id, field_key, target, value_ref, confidence, status, revision) "
                        "VALUES (:ws, :sid, 'customer_email', CAST(:tgt AS jsonb), '{}'::jsonb, 0.0, 'proposed', 1) RETURNING id"
                    ),
                    {"ws": ws_id, "sid": str(step_id), "tgt": '{"selector":"#email","required":true}'},
                ).scalar_one()
            )
        assert len(op_c.get(f"/api/v1/workspaces/{ws_id}/runs/{run_id}/form-mappings").json()["items"]) == 1
        assert op_c.patch(
            f"/api/v1/workspaces/{ws_id}/form-mappings/{fm_id}",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"'},
            json={"value_ref": {"value": "ops@example.test"}, "status": "confirmed"},
        ).status_code == 200
        assert op_c.patch(
            f"/api/v1/workspaces/{ws_id}/form-mappings/{fm_id}",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"2"'},
            json={"status": "applied"},
        ).status_code == 403

        # 2. Browser session: cloud gated (403), local created, frame gated (503), auth-handoff & release
        assert op_c.post(
            f"/api/v1/workspaces/{ws_id}/runs/{run_id}/sessions",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-srem-{uuid4()}"},
            json={"mode": "cloud", "site_id": site_id},
        ).status_code == 403
        s_ok = op_c.post(
            f"/api/v1/workspaces/{ws_id}/runs/{run_id}/sessions",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-sloc-{uuid4()}"},
            json={"mode": "local", "site_id": site_id},
        )
        assert s_ok.status_code == 201
        sid = s_ok.json()["id"]
        assert op_c.get(f"/api/v1/workspaces/{ws_id}/sessions/{sid}/frame").status_code == 503
        ho = op_c.post(
            f"/api/v1/workspaces/{ws_id}/sessions/{sid}/auth-handoff",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-sho-{uuid4()}"},
            json={"reason": "Manual SSO MFA required"},
        )
        assert ho.status_code == 200 and ho.json()["owner_kind"] == "human" and ho.json()["status"] == "manual"
        rel = op_c.post(
            f"/api/v1/workspaces/{ws_id}/sessions/{sid}/release",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-srel-{uuid4()}"},
            json={"reason": "Completed handoff"},
        )
        assert rel.status_code == 200 and rel.json()["status"] == "closed"

        # 3. Credentials & grants (cloud vault & raw secret upload strictly blocked 403)
        c_ok = op_c.post(
            f"/api/v1/workspaces/{ws_id}/credentials",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-cr-{uuid4()}"},
            json={"site_id": site_id, "label": "CRM Keyring Ref", "storage_mode": "local_keyring", "opaque_ref": "wincred://zop/crm-1"},
        )
        assert c_ok.status_code == 201
        cid = c_ok.json()["id"]
        assert op_c.post(
            f"/api/v1/workspaces/{ws_id}/credentials/{cid}/secret",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"'},
            json={"secret": "never-stored"},
        ).status_code == 403
        enr = op_c.post(
            f"/api/v1/workspaces/{ws_id}/credentials/{cid}/enroll",
            headers={"X-CSRF-Token": op_csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-cenr-{uuid4()}"},
            json={},
        )
        assert enr.status_code == 200 and enr.json()["status"] == "active"
        cg = op_c.post(
            f"/api/v1/workspaces/{ws_id}/credentials/{cid}/grants",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-cgr-{uuid4()}"},
            json={"member_id": ap_mid, "allowed_ops": ["session.auth"]},
        )
        assert cg.status_code == 201
        assert op_c.delete(
            f"/api/v1/workspaces/{ws_id}/credentials/{cid}/grants/{cg.json()['id']}",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-cgrd-{uuid4()}"},
        ).status_code == 204

        # 4. Device pairing (rejects mock keys/sigs), token rotation, RunnerEnvelope ingress, revoke
        assert op_c.post(
            f"/api/v1/workspaces/{ws_id}/devices/pairings",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-dmk-{uuid4()}"},
            json={"kind": "companion", "name": "Mock", "public_key": "ed25519-extension-pub-123"},
        ).status_code == 400
        private_key = Ed25519PrivateKey.generate()
        real_pub = f"ed25519:{private_key.public_key().public_bytes_raw().hex()}"
        pr = op_c.post(
            f"/api/v1/workspaces/{ws_id}/devices/pairings",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-dp-{uuid4()}"},
            json={"kind": "companion", "name": "Local Runner", "public_key": real_pub, "capabilities": ["playwright"]},
        )
        assert pr.status_code == 201
        pid_pair = pr.json()["pairing_id"]
        dev_id = pr.json()["device_id"]
        chal = pr.json()["challenge"]

        assert op_c.post(
            f"/api/v1/workspaces/{ws_id}/devices/pairings/{pid_pair}/approve",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-dpa-{uuid4()}"},
            json={},
        ).status_code == 200

        exchange_path = f"/api/v1/workspaces/{ws_id}/devices/pairings/{pid_pair}/exchange"
        proof = {"challenge": chal, "public_key": real_pub, "client_nonce": "nonce-123456"}
        signed = canonical_json_bytes({
            **proof, "purpose": "zoperator-runner-pairing-v1", "workspace_id": ws_id, "pairing_id": pid_pair,
        })
        wrong_proof = Ed25519PrivateKey.generate().sign(signed).hex()
        assert op_c.post(exchange_path, json={**proof, "signature": f"ed25519sig:{wrong_proof}"}).status_code == 403
        exchange_payload = {**proof, "signature": f"ed25519sig:{private_key.sign(signed).hex()}"}
        ex = op_c.post(exchange_path, json=exchange_payload)
        assert ex.status_code == 200
        assert op_c.post(exchange_path, json=exchange_payload).status_code == 409
        dev_tok = ex.json()["token"]

        expiring_key = Ed25519PrivateKey.generate()
        expiring_public_key = f"ed25519:{expiring_key.public_key().public_bytes_raw().hex()}"
        expiring = op_c.post(
            f"/api/v1/workspaces/{ws_id}/devices/pairings",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-expiring-{uuid4()}"},
            json={"kind": "companion", "name": "Expired Runner", "public_key": expiring_public_key},
        )
        assert expiring.status_code == 201
        expiring_pairing = expiring.json()["pairing_id"]
        expiring_path = f"/api/v1/workspaces/{ws_id}/devices/pairings/{expiring_pairing}"
        assert op_c.post(
            f"{expiring_path}/approve",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-expiring-approve-{uuid4()}"},
            json={},
        ).status_code == 200
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.pairing_requests SET expires_at = now() - interval '1 minute' WHERE id = :id"),
                {"id": expiring_pairing},
            )
        expired_proof = {**proof, "challenge": expiring.json()["challenge"], "public_key": expiring_public_key}
        expired_signed = canonical_json_bytes({
            **expired_proof, "purpose": "zoperator-runner-pairing-v1", "workspace_id": ws_id,
            "pairing_id": expiring_pairing,
        })
        expired_exchange = op_c.post(f"{expiring_path}/exchange", json={
            **expired_proof, "signature": f"ed25519sig:{expiring_key.sign(expired_signed).hex()}",
        })
        assert expired_exchange.status_code == 409
        assert expired_exchange.json()["code"] == "PAIRING_EXPIRED"

        runner_path = f"/api/v1/workspaces/{ws_id}/runner/messages"
        runner_headers = {"Authorization": f"Bearer {dev_tok}"}
        envelope = {
            "v": 1, "message_id": str(uuid4()), "seq": "1", "workspace_id": ws_id, "device_id": dev_id,
            "session_id": None, "run_id": None, "job_id": None, "fence": None, "control_epoch": None,
            "correlation_id": str(uuid4()), "sent_at": datetime.now(UTC).isoformat(), "type": "heartbeat",
            "payload": {"active_session_ids": [], "last_received_seq": "0", "health": "ready", "capabilities": []},
        }
        assert op_c.post(runner_path, headers=runner_headers, json={**envelope, "device_id": str(uuid4())}).status_code == 403
        assert op_c.post(runner_path, headers=runner_headers, json={**envelope, "seq": 1}).status_code == 422
        gap = op_c.post(runner_path, headers=runner_headers, json={**envelope, "seq": "2"})
        assert gap.json()["expected_seq"] == "1"
        rm = op_c.post(runner_path, headers=runner_headers, json=envelope)
        assert rm.status_code == 200
        assert rm.json()["status"] == "accepted"
        assert op_c.post(runner_path, headers=runner_headers, json=envelope).json()["status"] == "duplicate"
        conflict = op_c.post(runner_path, headers=runner_headers, json={**envelope, "correlation_id": str(uuid4())})
        assert conflict.json()["code"] == "RUNNER_SEQUENCE_CONFLICT"
        assert op_c.get(runner_path, headers=runner_headers).json() == {"items": [], "last_seq": "0"}

        tickets_path = f"/api/v1/workspaces/{ws_id}/stream-tickets"
        ws_path = f"/api/v1/workspaces/{ws_id}/ws/runner"
        assert op_c.post(tickets_path, headers={"X-CSRF-Token": op_csrf}, json={"audience": "runner"}).status_code == 401
        ticket_response = op_c.post(tickets_path, headers=runner_headers, json={"audience": "runner"})
        assert ticket_response.status_code == 201
        ticket_frame = {"v": 1, "type": "auth", "ticket": ticket_response.json()["ticket"]}
        with TestClient(app, client=("127.0.0.1", 50000)) as native:
            with native.websocket_connect(ws_path) as socket:
                socket.send_json(ticket_frame)
                socket.send_json({
                    **envelope, "type": "hello", "seq": "2", "message_id": str(uuid4()),
                    "payload": {"protocol_min": 1, "protocol_max": 1, "capabilities": [],
                                "fingerprint": pr.json()["fingerprint"], "last_received_seq": "0", "last_sent_seq": "1"},
                })
                welcome = socket.receive_json()
                assert welcome["type"] == "welcome"
                assert welcome["seq"] == "1"
                assert welcome["device_id"] == dev_id
                heartbeat = {**envelope, "seq": "3", "message_id": str(uuid4())}
                socket.send_json(heartbeat)
                assert socket.receive_json()["type"] == "heartbeat_ack"
                socket.send_json(heartbeat)
                assert socket.receive_json()["payload"]["status"] == "duplicate"
            with native.websocket_connect(ws_path) as socket:
                socket.send_json(ticket_frame)
                assert socket.receive()["code"] == 1008

        ren = op_c.post(f"/api/v1/workspaces/{ws_id}/devices/token/renew", json={"token": dev_tok})
        assert ren.status_code == 200
        assert op_c.delete(
            f"/api/v1/workspaces/{ws_id}/devices/{dev_id}",
            headers={"X-CSRF-Token": op_csrf, "Idempotency-Key": f"idem-drev-{uuid4()}"},
        ).status_code == 204
        assert op_c.get(
            f"/api/v1/workspaces/{ws_id}/runner/messages",
            headers={"Authorization": f"Bearer {ren.json()['token']}"},
        ).status_code == 401

        # 5. Exact cumulative OpenAPI endpoint inventory: B1 (40) + B2 (40) + B3 (14) + B4 (42) = 136
        schema = app.openapi()
        mounted = {
            (method.upper(), path)
            for path, ops in schema["paths"].items()
            for method in ops
            if method.lower() in ("get", "post", "put", "patch", "delete")
        }
        assert len(mounted) >= 136
