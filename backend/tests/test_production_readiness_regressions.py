"""Production-readiness regression tests for Phases 1–6 backend repairs."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import httpx
from pydantic import SecretStr
from sqlalchemy import text
from z_operator.application.guarded_execution import submit_action_proposal
from z_operator.application.quotas import ensure_default_quota_window
from z_operator.application.scheduling_monitoring import claim_due_goal_check_and_enqueue_run
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.infrastructure.storage import SupabaseArtifactStore, get_artifact_store
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver, _create_planned_run


def test_dashboard_roi_quota_active_runs_and_audit_aliases(
    test_settings: Settings,
    db_registry: DatabaseRegistry,
) -> None:
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry)
    owner, approver, ws_id, owner_csrf, approver_csrf, owner_mid, approver_mid, site_id, _ = (
        _bootstrap_b4_workspace_with_approver(app, db_registry, workflow_editor=True)
    )

    with owner, approver:
        _, _, run_id = _create_planned_run(owner, worker, ws_id, owner_csrf, site_id)
        worker.drain()
        _, _, active_run_id = _create_planned_run(owner, worker, ws_id, owner_csrf, site_id)
        # 1. Seed a verified completed run + 52 historical completed runs + 1 active awaiting_approval run
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            ensure_default_quota_window(conn, workspace_id=UUID(ws_id), provider="ollama")
            conn.execute(
                text(
                    "UPDATE zo.runs SET status = 'completed'::zo.run_state, "
                    "verification = 'pass'::zo.verification_state, "
                    "started_at = now() - interval '5 minutes', ended_at = now() - interval '4 minutes' "
                    "WHERE workspace_id = :ws AND id = :rid"
                ),
                {"ws": ws_id, "rid": run_id},
            )
            # Insert 52 newer completed runs and age active_run_id by 2 hours so active_runs
            # would have been dropped under the old single LIMIT 50 query.
            conn.execute(
                text(
                    "INSERT INTO zo.runs (workspace_id, task_id, plan_id, owner_id, policy_id, kind, "
                    "status, verification, browser_mode, inference_mode, deadline, created_at) "
                    "SELECT workspace_id, task_id, plan_id, owner_id, policy_id, kind, "
                    "'completed'::zo.run_state, 'unknown'::zo.verification_state, "
                    "browser_mode, inference_mode, deadline, now() - (n * interval '1 second') "
                    "FROM zo.runs CROSS JOIN generate_series(1, 52) n "
                    "WHERE workspace_id = :ws AND id = :rid"
                ),
                {"ws": ws_id, "rid": run_id},
            )
            conn.execute(
                text(
                    "UPDATE zo.runs SET status = 'awaiting_approval'::zo.run_state, "
                    "created_at = now() - interval '2 hours' "
                    "WHERE workspace_id = :ws AND id = :rid"
                ),
                {"ws": ws_id, "rid": active_run_id},
            )
            prop = submit_action_proposal(
                conn,
                workspace_id=UUID(ws_id),
                run_id=UUID(active_run_id),
                requested_by=UUID(owner_mid),
                assigned_reviewer=UUID(approver_mid),
                action_kind="submit",
                target={"selector": "#save-btn", "url": "http://127.0.0.1:4173/orders"},
                parameters={"order_id": "ORD-101"},
                expected_postcondition={"status": "submitted"},
                before_state={"status": "draft"},
                after_state={"status": "submitted"},
                allow_synthetic_adapters=True,
            )
            assert prop.approval_request_id is not None
            approval_id = str(prop.approval_request_id)

        # Configure a manual ROI baseline (30 min/run @ 600 INR/hr)
        bl_res = owner.post(
            f"/api/v1/workspaces/{ws_id}/roi/baselines",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": str(uuid4())},
            json={
                "name": "Order check baseline",
                "manual_minutes": "30.00",
                "hourly_rate": "600.00",
                "currency": "INR",
                "source": "QA time study",
            },
        )
        assert bl_res.status_code == 201

        dash = owner.get(f"/api/v1/workspaces/{ws_id}/dashboard").json()
        assert any(r["id"] == active_run_id for r in dash["active_runs"])
        assert len(dash["quota"]) >= 1
        assert dash["roi"]["manual_baseline_minutes"] == "30.00"
        assert dash["roi"]["time_saved_minutes"] is not None
        assert float(dash["roi"]["time_saved_minutes"]) > 0
        assert dash["roi"]["currency"] == "INR"

        # 2. Approvals history filter returns decided requests after independent approver decision
        pending_before = approver.get(
            f"/api/v1/workspaces/{ws_id}/approvals", params={"status": "pending"}
        ).json()["items"]
        assert any(a["id"] == approval_id for a in pending_before)
        target_app = next(a for a in pending_before if a["id"] == approval_id)

        dec_res = approver.post(
            f"/api/v1/workspaces/{ws_id}/approvals/{approval_id}/decisions",
            headers={
                "X-CSRF-Token": approver_csrf,
                "If-Match": f'"{target_app["revision"]}"',
                "Idempotency-Key": str(uuid4()),
            },
            json={
                "decision": "reject",
                "digest": target_app["digest"],
                "reason": "Rejected during production readiness regression test",
            },
        )
        assert dec_res.status_code == 201

        history_after = approver.get(
            f"/api/v1/workspaces/{ws_id}/approvals", params={"status": "history"}
        ).json()["items"]
        assert any(a["id"] == approval_id and a["status"] == "rejected" for a in history_after)

        # 3. Audit log UI category aliases match stored resource_kind values
        policy_events = owner.get(
            f"/api/v1/workspaces/{ws_id}/audit", params={"resource_kind": "policy"}
        ).json()["items"]
        assert any(ev["resource_kind"] == "site_scope" for ev in policy_events)

        approval_events = owner.get(
            f"/api/v1/workspaces/{ws_id}/audit", params={"resource_kind": "approval"}
        ).json()["items"]
        assert any(ev["resource_kind"] in ("approval_request", "approval_decision") for ev in approval_events)

        member_events = owner.get(
            f"/api/v1/workspaces/{ws_id}/audit", params={"resource_kind": "member"}
        ).json()["items"]
        assert any(ev["resource_kind"] == "membership" for ev in member_events)

        # 4. Employee max_steps limit prevents running a workflow exceeding bounded max_steps
        wf = owner.post(
            f"/api/v1/workspaces/{ws_id}/workflows",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": str(uuid4())},
            json={"name": "Three Step Flow", "description": "Exceeds 2-step employee cap"},
        ).json()
        wv = owner.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf['id']}/versions",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": str(uuid4())},
            json={
                "graph": {
                    "schema_version": 1,
                    "nodes": [
                        {"key": "n1", "kind": "navigate", "site_id": site_id, "depends_on": []},
                        {"key": "n2", "kind": "observe", "site_id": site_id, "depends_on": ["n1"]},
                        {"key": "n3", "kind": "extract", "site_id": site_id, "depends_on": ["n2"]},
                    ],
                },
                "input_schema": {"fields": []},
                "output_schema": {"fields": [{"key": "status", "type": "string"}]},
            },
        ).json()
        assert owner.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf['id']}/versions/{wv['id']}/validate",
            headers={"X-CSRF-Token": owner_csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
        ).json()["valid"] is True
        assert owner.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf['id']}/versions/{wv['id']}/publish",
            headers={"X-CSRF-Token": owner_csrf, "If-Match": '"2"', "Idempotency-Key": str(uuid4())},
        ).status_code == 200

        emp_res = owner.post(
            f"/api/v1/workspaces/{ws_id}/employees",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": str(uuid4())},
            json={
                "name": "Bounded 2-Step Employee",
                "goal": "Strict max 2 steps",
                "allowed_scope": {"site_ids": [site_id], "workflow_ids": [wf["id"]]},
                "limits": {
                    "max_steps": 2,
                    "max_pages": 2,
                    "max_items": 10,
                    "timeout_seconds": 120,
                    "max_model_calls": 10,
                    "max_browser_seconds": 100,
                },
            },
        )
        assert emp_res.status_code == 201, emp_res.text
        emp = emp_res.json()
        assert owner.patch(
            f"/api/v1/workspaces/{ws_id}/employees/{emp['id']}",
            headers={"X-CSRF-Token": owner_csrf, "If-Match": '"1"'},
            json={"status": "active"},
        ).status_code == 200
        goal = owner.post(
            f"/api/v1/workspaces/{ws_id}/goals",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": str(uuid4())},
            json={
                "employee_id": emp["id"],
                "workflow_version_id": wv["id"],
                "name": "Step Cap Goal",
                "condition_spec": {"field": "status", "op": "eq", "value": "done"},
                "interval_seconds": 300,
                "max_checks": 2,
                "deadline": (datetime.now(UTC) + timedelta(hours=1)).isoformat(),
            },
        ).json()
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            conn.execute(
                text("UPDATE zo.goal_monitors SET next_check_at = now() - interval '1 second' WHERE workspace_id = :ws AND id = :gid"),
                {"ws": ws_id, "gid": goal["id"]},
            )
            claim = claim_due_goal_check_and_enqueue_run(conn, workspace_id=UUID(ws_id), goal_id=UUID(goal["id"]))
            assert claim["claimed"] is True
            assert claim.get("run_id") is None
            assert claim["reason"] == "EMPLOYEE_STEP_LIMIT_EXCEEDED"
        worker.drain()


def test_roi_export_records_supabase_storage_backend(
    test_settings: Settings,
    db_registry: DatabaseRegistry,
) -> None:
    objects: dict[str, bytes] = {}

    def transport(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/auth/v1/token":
            return httpx.Response(200, json={"access_token": "tok", "expires_in": 3600})
        if request.url.path == "/storage/v1/bucket/artifacts":
            return httpx.Response(200, json={"public": False})
        if request.method == "POST":
            key = request.url.path.removeprefix("/storage/v1/object/artifacts/")
            objects[key] = request.content
            return httpx.Response(200)
        return httpx.Response(404)

    supa_cfg = test_settings.model_copy(
        update={
            "zo_supabase_project_url": "https://projectref.supabase.co",
            "zo_supabase_publishable_key": "sb_publishable_test",
            "zo_supabase_storage_bucket": "artifacts",
            "zo_supabase_storage_email": "storage@example.test",
            "zo_supabase_storage_password": SecretStr("mock-storage-user"),
        }
    )
    supa_store = SupabaseArtifactStore(supa_cfg, transport=httpx.MockTransport(transport))
    app = create_app(test_settings)
    app.dependency_overrides[get_artifact_store] = lambda: supa_store
    owner, approver, ws_id, owner_csrf, *_ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    with owner, approver:
        exp = owner.post(
            f"/api/v1/workspaces/{ws_id}/roi/export",
            headers={"X-CSRF-Token": owner_csrf, "Idempotency-Key": str(uuid4())},
            json={"format": "csv"},
        )
        assert exp.status_code == 201
        artifact_id = exp.json()["artifact_id"]
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            backend = conn.execute(
                text("SELECT storage_backend FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid"),
                {"ws": ws_id, "aid": artifact_id},
            ).scalar_one()
        assert backend == "supabase_storage"
        assert len(objects) == 1


def test_companion_existing_installation_upgrade_preserves_keystore_and_updates_manifest(
    tmp_path: Path,
) -> None:
    """Verify updating an existing installation preserves the DPAPI keystore."""
    import json
    import subprocess
    import sys
    from zipfile import ZipFile

    from companion.installer import install_per_user_host
    from companion.keystore import CompanionIdentity, ProtectedKeyStore

    repo_root = Path(__file__).resolve().parents[2]
    zip_path = repo_root / "dist" / "z-operator-reader.zip"
    if not zip_path.is_file():
        subprocess.run([sys.executable, str(repo_root / "companion" / "build_reader.py")], check=True)
    assert zip_path.is_file(), "Expected dist/z-operator-reader.zip built by companion/build_reader.py"

    install_dir = tmp_path / "existing-install"
    ext_dir = install_dir / "extension"
    ext_dir.mkdir(parents=True)
    # Simulate an older v0.5.0 unpacked installation with an active paired DPAPI keystore
    (ext_dir / "manifest.json").write_text(
        json.dumps({"manifest_version": 3, "name": "Z-Operator Reader", "version": "0.5.0"}),
        encoding="utf-8",
    )
    ks_path = install_dir / "companion-identity.dpapi.json"
    ks = ProtectedKeyStore(ks_path)
    paired_ident = CompanionIdentity(
        api_base_url="https://z-operator-pilot-c9bh.onrender.com",
        workspace_id=str(uuid4()),
        device_id=str(uuid4()),
        fingerprint="1122334455667788",
        private_key_hex="aa" * 32,
        public_key="ed25519:" + "bb" * 32,
        device_token="zod_upgrade_preserved_token",
        last_sent_seq=7,
    )
    ks.save(paired_ident)

    # Extract the current archive over the existing directory (upgrade in place)
    with ZipFile(zip_path) as pkg:
        pkg.extractall(install_dir)

    upgraded_manifest = json.loads((ext_dir / "manifest.json").read_text(encoding="utf-8"))
    source_manifest = json.loads((repo_root / "apps/extension/manifest.json").read_text(encoding="utf-8"))
    assert upgraded_manifest == source_manifest
    assert "host_permissions" not in upgraded_manifest
    assert "activeTab" in upgraded_manifest["permissions"]

    # Existing paired keystore remains intact and decryptable after upgrade
    restored = ProtectedKeyStore(ks_path).load()
    assert restored == paired_ident

    # Re-registering native messaging host manifest updates path cleanly
    ext_id = "abcdefghijklmnopabcdefghijklmnop"
    host_manifest = install_per_user_host(
        extension_id=ext_id,
        executable_path=install_dir / "planner.cmd",
        manifest_path=install_dir / "com.z3connect.zoperator.companion.json",
        register_windows_hkcu=False,
    )
    parsed_host = json.loads(host_manifest.read_text(encoding="utf-8"))
    assert parsed_host["allowed_origins"] == [f"chrome-extension://{ext_id}/"]
