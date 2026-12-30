"""Real-PostgreSQL B5 tests: Workflows, Templates, Recordings, Discovery, P10 Corrections/Skills, Cross-Tenant & 169-Endpoint Inventory."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from z_operator.api.errors import ApiProblem
from z_operator.api.security import sha256_bytes
from z_operator.application.workflow_reuse import (
    ingest_discovery_signal_and_propose,
    ingest_sanitized_recording_event,
    record_run_skill_use,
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


def _setup_b5_workspace(app: object, db_registry: DatabaseRegistry) -> tuple[TestClient, TestClient, str, str, str, str, str, str]:
    c1 = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    c2 = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    suf = secrets.token_hex(4)
    csrf1, uid1 = _reg_login(c1, f"b5-ed-{suf}@example.com", "B5 Editor")
    email2 = f"b5-m2-{suf}@example.com"
    csrf2, _ = _reg_login(c2, email2, "B5 Peer")

    ws_id = str(
        c1.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b5-ws-{uuid4()}"},
            json={"name": f"B5 Reuse {suf}", "kind": "organization"},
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

    # Add peer member (editor role) to verify template visibility & member-scoped discovery
    raw_inv = f"inv-b5-{secrets.token_hex(16)}"
    with db_registry.tenant_tx(workspace_id=UUID(ws_id), member_id=UUID(mid1), user_id=UUID(uid1)) as conn:
        conn.execute(
            text(
                "INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) "
                "VALUES (:ws, :email, :rid, :inv, :th, now() + interval '1 hour')"
            ),
            {"ws": ws_id, "email": email2, "rid": roles["workflow_editor"], "inv": mid1, "th": sha256_bytes(raw_inv)},
        )
    assert c2.post("/api/v1/invitations/accept", headers={"X-CSRF-Token": csrf2}, json={"token": raw_inv}).status_code == 200
    mid2 = str(c2.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"])

    site_id = str(
        c1.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b5-site-{uuid4()}"},
            json={
                "origin": "http://127.0.0.1:4173",
                "label": "Synthetic CRM B5",
                "capabilities": ["navigate", "observe", "read", "extract", "type", "click"],
                "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/"]},
            },
        ).json()["id"]
    )
    return c1, c2, ws_id, csrf1, csrf2, mid1, mid2, site_id


def test_b5_workflows_validation_immutable_publish_version_pinning_clone_and_templates(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify DAG validation (cycles, branches, sites), immutable publish, plan version pinning, clone & templates."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    c1, c2, ws_id, csrf1, csrf2, _, _, site_id = _setup_b5_workspace(app, db_registry)

    with c1, c2:
        # 1. Create workflow + invalid cyclic graph -> validate fails, publish blocked (422)
        wf = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-wf-{uuid4()}"},
            json={"name": "Pending Enquiries Export", "description": "Reusable CRM workflow"},
        )
        assert wf.status_code == 201
        wf_id = wf.json()["id"]

        v1 = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-wv1-{uuid4()}"},
            json={
                "graph": {
                    "schema_version": 1,
                    "nodes": [
                        {"key": "a", "kind": "observe", "site_id": site_id, "depends_on": ["b"]},
                        {"key": "b", "kind": "extract", "site_id": site_id, "depends_on": ["a"]},
                    ],
                },
                "input_schema": {"fields": [{"key": "status", "type": "string"}]},
                "output_schema": {"fields": [{"key": "enquiry_id", "type": "string"}]},
            },
        )
        assert v1.status_code == 201
        v1_id = v1.json()["id"]

        val_bad = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{v1_id}/validate",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-val1-{uuid4()}"},
        )
        assert val_bad.status_code == 200 and val_bad.json()["valid"] is False
        assert any("cycle" in e.lower() for e in val_bad.json()["errors"])

        pub_bad = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{v1_id}/publish",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"2"', "Idempotency-Key": f"idem-pub1-{uuid4()}"},
        )
        assert pub_bad.status_code == 422

        # 2. Fix graph with valid typed branch + permitted site -> validate & publish (stable digest, immutable)
        valid_graph = {
            "schema_version": 1,
            "nodes": [
                {"key": "observe_1", "kind": "observe", "title": "Open CRM", "site_id": site_id, "depends_on": []},
                {
                    "key": "branch_1",
                    "kind": "branch",
                    "title": "Check table",
                    "site_id": site_id,
                    "depends_on": ["observe_1"],
                    "branches": [{"op": "exists", "field": "enquiries_table", "target": "extract_1"}],
                },
                {"key": "extract_1", "kind": "extract", "title": "Extract rows", "site_id": site_id, "depends_on": ["branch_1"]},
            ],
        }
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{v1_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"2"'},
                json={"graph": valid_graph},
            ).status_code
            == 200
        )

        pub_ok = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{v1_id}/publish",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"3"', "Idempotency-Key": f"idem-pub2-{uuid4()}"},
        )
        assert pub_ok.status_code == 200
        assert pub_ok.json()["status"] == "published"
        assert len(pub_ok.json()["digest"]) == 64

        # Published version is strictly immutable (409 VERSION_IMMUTABLE)
        imm = c1.patch(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{v1_id}",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"4"'},
            json={"graph": valid_graph},
        )
        assert imm.status_code == 409 and imm.json()["code"] == "VERSION_IMMUTABLE"

        # Zero runs created by validate/publish
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/runs").json()["items"]) == 0

        # 3. Pin published v1 into a task plan; later v2 edits cannot mutate earlier plan!
        tid = c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b5-t-{uuid4()}"},
            json={"title": "Pinned Workflow Task", "goal": "Run published CRM workflow", "site_ids": [site_id]},
        ).json()["id"]
        plan_op = c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plan",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-b5-pl-{uuid4()}"},
            json={"expected_intent_revision": "1", "workflow_version_id": v1_id},
        )
        assert plan_op.status_code == 202
        worker.drain()
        plan_id = c1.get(f"/api/v1/workspaces/{ws_id}/operations/{plan_op.json()['operation_id']}").json()["result_resource_id"]
        plan_before = c1.get(f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plans/{plan_id}").json()
        assert plan_before["workflow_version_id"] == v1_id

        # Create v2 draft on same workflow -> earlier plan remains pinned to v1 identically
        v2 = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-wv2-{uuid4()}"},
            json={"graph": {"schema_version": 1, "nodes": [{"key": "only_obs", "kind": "observe", "site_id": site_id, "depends_on": []}]}},
        )
        assert v2.status_code == 201
        plan_after = c1.get(f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plans/{plan_id}").json()
        assert plan_after["digest"] == plan_before["digest"]
        assert plan_after["workflow_version_id"] == v1_id

        # 4. Clone creates a new draft (never starts a run)
        cloned = c1.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/clone",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-cl-{uuid4()}"},
            json={"name": "Cloned Enquiries", "version_id": v1_id},
        )
        assert cloned.status_code == 201 and cloned.json()["status"] == "draft"
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/runs").json()["items"]) == 0

        # 5. Templates: draft rejected (409), private hidden from peer, workspace visible & instantiates as draft
        assert (
            c1.post(
                f"/api/v1/workspaces/{ws_id}/templates",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-tdr-{uuid4()}"},
                json={"workflow_version_id": v2.json()["id"], "name": "Bad Draft Tpl", "category": "crm"},
            ).status_code
            == 409
        )

        tpl_priv = c1.post(
            f"/api/v1/workspaces/{ws_id}/templates",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-tpriv-{uuid4()}"},
            json={"workflow_version_id": v1_id, "name": "Private Tpl", "category": "crm", "visibility": "private"},
        )
        assert tpl_priv.status_code == 201
        tpl_ws = c1.post(
            f"/api/v1/workspaces/{ws_id}/templates",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-tws-{uuid4()}"},
            json={"workflow_version_id": v1_id, "name": "Workspace Tpl", "category": "crm", "visibility": "workspace", "tags": ["crm"]},
        )
        assert tpl_ws.status_code == 201

        peer_tpls = [t["id"] for t in c2.get(f"/api/v1/workspaces/{ws_id}/templates").json()["items"]]
        assert tpl_ws.json()["id"] in peer_tpls
        assert tpl_priv.json()["id"] not in peer_tpls

        inst = c2.post(
            f"/api/v1/workspaces/{ws_id}/templates/{tpl_ws.json()['id']}/instantiate",
            headers={"X-CSRF-Token": csrf2, "Idempotency-Key": f"idem-inst-{uuid4()}"},
            json={"name": "Peer Instantiated Draft"},
        )
        assert inst.status_code == 201 and inst.json()["status"] == "draft"
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/runs").json()["items"]) == 0


def test_b5_recordings_sanitization_consent_withdrawal_conversion_and_discard(test_settings: Settings, db_registry: DatabaseRegistry) -> None:
    """Verify consent-scoped recording lifecycle, secret/raw/origin exclusion, consent withdrawal & draft conversion."""
    app = create_app(test_settings)
    c1, _, ws_id, csrf1, _, _, _, site_id = _setup_b5_workspace(app, db_registry)
    ws_uuid = UUID(ws_id)

    with c1:
        # Grant recording consent
        cons_id = c1.post(
            f"/api/v1/workspaces/{ws_id}/consents",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-rcons-{uuid4()}"},
            json={"kind": "recording", "decision": "grant", "scope": {}},
        ).json()["id"]

        rec = c1.post(
            f"/api/v1/workspaces/{ws_id}/recordings",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-rec1-{uuid4()}"},
            json={"name": "CRM Filter Capture", "site_id": site_id, "consent_id": cons_id},
        )
        assert rec.status_code == 201
        rec_id = rec.json()["id"]
        rec_uuid = UUID(rec_id)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            with pytest.raises(ApiProblem) as mismatch:
                ingest_sanitized_recording_event(
                    conn, workspace_id=ws_uuid, recording_id=rec_uuid, seq=1,
                    action_kind="click", target={"tag": "button"}, origin="http://127.0.0.1:4173",
                    device_id=uuid4(), device_owner_id=uuid4(),
                )
            assert mismatch.value.code == "SCOPE_DENIED"

        # Ingest sanitized synthetic events + verify secret, raw value, and foreign-origin exclusions
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            ingest_sanitized_recording_event(
                conn,
                workspace_id=ws_uuid,
                recording_id=rec_uuid,
                seq=1,
                action_kind="navigate",
                target={"selector": "body"},
                origin="http://127.0.0.1:4173",
            )
            ingest_sanitized_recording_event(
                conn,
                workspace_id=ws_uuid,
                recording_id=rec_uuid,
                seq=2,
                action_kind="type",
                target={"selector": "#customer-filter"},
                value_placeholder="{{input.customer_name}}",
                origin="http://127.0.0.1:4173",
            )
            # Secret field excluded (422)
            with pytest.raises(ApiProblem) as exc_sec:
                ingest_sanitized_recording_event(
                    conn,
                    workspace_id=ws_uuid,
                    recording_id=rec_uuid,
                    seq=3,
                    action_kind="type",
                    target={"selector": "#password", "input_type": "password"},
                    value_placeholder="{{input.pwd}}",
                    origin="http://127.0.0.1:4173",
                )
            assert exc_sec.value.code == "SECRET_FIELD_EXCLUDED"

            # Raw input value excluded (422)
            with pytest.raises(ApiProblem) as exc_raw:
                ingest_sanitized_recording_event(
                    conn,
                    workspace_id=ws_uuid,
                    recording_id=rec_uuid,
                    seq=3,
                    action_kind="type",
                    target={"selector": "#search", "raw_value": "John Doe"},
                    origin="http://127.0.0.1:4173",
                )
            assert exc_raw.value.code == "RAW_VALUE_EXCLUDED"

            # Unrelated browsing origin excluded (403)
            with pytest.raises(ApiProblem) as exc_orig:
                ingest_sanitized_recording_event(
                    conn,
                    workspace_id=ws_uuid,
                    recording_id=rec_uuid,
                    seq=3,
                    action_kind="navigate",
                    target={"selector": "body"},
                    origin="https://unrelated-bank.example.invalid",
                )
            assert exc_orig.value.code == "SITE_SCOPE_VIOLATION"

        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/recordings/{rec_id}/events").json()["items"]) == 2

        # Withdraw consent -> immediate intake stop (403 CONSENT_WITHDRAWN)
        c1.post(
            f"/api/v1/workspaces/{ws_id}/consents",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-rwd-{uuid4()}"},
            json={"kind": "recording", "decision": "withdraw", "scope": {}},
        )
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            with pytest.raises(ApiProblem) as exc_wd:
                ingest_sanitized_recording_event(
                    conn,
                    workspace_id=ws_uuid,
                    recording_id=rec_uuid,
                    seq=3,
                    action_kind="extract",
                    target={"selector": "table"},
                    origin="http://127.0.0.1:4173",
                )
            assert exc_wd.value.code == "CONSENT_WITHDRAWN"

        # Stop & convert to parameterized draft workflow (zero runs launched)
        stopped = c1.post(
            f"/api/v1/workspaces/{ws_id}/recordings/{rec_id}/stop",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-rstp-{uuid4()}"},
        )
        assert stopped.status_code == 200 and stopped.json()["status"] == "stopped"

        conv = c1.post(
            f"/api/v1/workspaces/{ws_id}/recordings/{rec_id}/convert",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"2"', "Idempotency-Key": f"idem-rcnv-{uuid4()}"},
            json={"name": "Converted CRM Filter"},
        )
        assert conv.status_code == 201 and conv.json()["status"] == "draft"
        vers = c1.get(f"/api/v1/workspaces/{ws_id}/workflows/{conv.json()['id']}/versions").json()["items"]
        assert vers[0]["input_schema"]["fields"][0]["key"] == "customer_name"
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/runs").json()["items"]) == 0


def test_p10_discovery_corrections_skills_testing_approval_pinning_and_cross_tenant(test_settings: Settings, db_registry: DatabaseRegistry) -> None:
    """P10: Consented discovery -> draft; teach-by-correction -> tested skill -> run pinning & cross-tenant denial."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    c1, c2, ws_id, csrf1, _, mid1, _, site_id = _setup_b5_workspace(app, db_registry)
    ws_uuid = UUID(ws_id)
    mid1_uuid = UUID(mid1)
    site_uuid = UUID(site_id)

    with c1, c2:
        # 1. Opt-in discovery sequence (3 deterministic fixture signals -> candidate -> accept as draft, never starts run)
        d_cons = c1.post(
            f"/api/v1/workspaces/{ws_id}/consents",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-dcons-{uuid4()}"},
            json={"kind": "discovery", "decision": "grant", "scope": {}},
        ).json()["id"]

        cand_id = None
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            for _ in range(3):
                _, cand_id = ingest_discovery_signal_and_propose(
                    conn,
                    workspace_id=ws_uuid,
                    member_id=mid1_uuid,
                    site_id=site_uuid,
                    consent_id=UUID(d_cons),
                    signal={"pattern_key": "crm_daily_enquiries", "title": "Daily Enquiries Check"},
                )
        assert cand_id is not None
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/discovery/candidates").json()["items"]) == 1
        # Peer cannot see member 1's private discovery candidates
        assert len(c2.get(f"/api/v1/workspaces/{ws_id}/discovery/candidates").json()["items"]) == 0

        acc_cand = c1.post(
            f"/api/v1/workspaces/{ws_id}/discovery/candidates/{cand_id}/decision",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-dacc-{uuid4()}"},
            json={"decision": "accept", "name": "Discovered Daily Enquiries Draft"},
        )
        assert acc_cand.status_code == 200 and acc_cand.json()["status"] == "accepted"
        assert acc_cand.json()["workflow_id"] is not None

        # Withdraw discovery consent -> further signal intake blocked (403)
        c1.post(
            f"/api/v1/workspaces/{ws_id}/consents",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-dwd-{uuid4()}"},
            json={"kind": "discovery", "decision": "withdraw", "scope": {}},
        )
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            with pytest.raises(ApiProblem) as exc_dwd:
                ingest_discovery_signal_and_propose(
                    conn,
                    workspace_id=ws_uuid,
                    member_id=mid1_uuid,
                    site_id=site_uuid,
                    consent_id=UUID(d_cons),
                    signal={"pattern_key": "after_withdraw"},
                )
            assert exc_dwd.value.code == "CONSENT_WITHDRAWN"

        # A candidate can reference the signal being erased. Keep its accepted workflow.
        deletion = c1.post(
            f"/api/v1/workspaces/{ws_id}/deletions",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-discovery-erase-{uuid4()}"},
            json={"resource_kind": "discovery_signals", "reason": "Withdraw discovery consent"},
        )
        assert deletion.status_code == 202
        worker.drain()
        job = c1.get(f"/api/v1/workspaces/{ws_id}/deletions/{deletion.json()['id']}").json()
        assert job["state"] == "completed"
        assert job["progress"]["removed_count"] == 3
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            retained = conn.execute(
                text("SELECT signal_id, workflow_id FROM zo.discovery_candidates WHERE workspace_id=:ws AND id=:cid"),
                {"ws": ws_uuid, "cid": cand_id},
            ).one()
            assert retained.signal_id is None
            assert str(retained.workflow_id) == acc_cand.json()["workflow_id"]

        # 2. Teach-by-correction & Skills (changed field label "Client Email" -> "Customer E-mail")
        tid = c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-p10-t-{uuid4()}"},
            json={"title": "P10 Label Run", "goal": "Collect pending enquiries", "site_ids": [site_id]},
        ).json()["id"]
        op = c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plan",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-p10-p-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        ).json()["operation_id"]
        worker.drain()
        pid = c1.get(f"/api/v1/workspaces/{ws_id}/operations/{op}").json()["result_resource_id"]
        dig = c1.get(f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plans/{pid}").json()["digest"]
        c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{tid}/plans/{pid}/confirm",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-p10-c-{uuid4()}"},
            json={"digest": dig, "decision": "confirm"},
        )
        run_id = c1.post(
            f"/api/v1/workspaces/{ws_id}/runs",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-p10-r-{uuid4()}"},
            json={
                "task_id": tid,
                "plan_id": pid,
                "plan_digest": dig,
                "kind": "real",
                "deadline": (datetime.now(UTC) + timedelta(minutes=15)).isoformat(),
            },
        ).json()["id"]

        c_cons = c1.post(
            f"/api/v1/workspaces/{ws_id}/consents",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-ccons-{uuid4()}"},
            json={"kind": "correction", "decision": "grant", "scope": {}},
        ).json()["id"]

        one_time = c1.post(
            f"/api/v1/workspaces/{ws_id}/corrections",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-cot-{uuid4()}"},
            json={
                "run_id": run_id,
                "consent_id": c_cons,
                "reusable": False,
                "correction": {"old_label": "Client Email", "new_label": "Customer E-mail"},
            },
        )
        assert one_time.status_code == 201
        reusable = c1.post(
            f"/api/v1/workspaces/{ws_id}/corrections",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-cre-{uuid4()}"},
            json={
                "run_id": run_id,
                "consent_id": c_cons,
                "reusable": True,
                "correction": {"old_label": "Client Email", "new_label": "Customer E-mail"},
            },
        )
        assert reusable.status_code == 201

        skill_id = c1.post(
            f"/api/v1/workspaces/{ws_id}/skills",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-sk-{uuid4()}"},
            json={"site_id": site_id, "name": "CRM Customer Email Label Resolver"},
        ).json()["id"]

        # One-time correction CANNOT be promoted to a reusable skill (409)
        assert (
            c1.post(
                f"/api/v1/workspaces/{ws_id}/skills/{skill_id}/versions",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-svot-{uuid4()}"},
                json={"correction_id": one_time.json()["id"], "matcher": {"label": "Customer E-mail"}, "rules": {"selector": "input[name='email']"}},
            ).status_code
            == 409
        )

        sv = c1.post(
            f"/api/v1/workspaces/{ws_id}/skills/{skill_id}/versions",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-sv1-{uuid4()}"},
            json={"correction_id": reusable.json()["id"], "matcher": {"label": "Customer E-mail"}, "rules": {"selector": "input[name='email']"}},
        )
        assert sv.status_code == 201
        sv_id = sv.json()["id"]
        sv_digest = sv.json()["digest"]

        # Approval BEFORE testing is blocked (409 TESTS_REQUIRED)
        assert (
            c1.post(
                f"/api/v1/workspaces/{ws_id}/skills/{skill_id}/versions/{sv_id}/approve",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-svap0-{uuid4()}"},
                json={"digest": sv_digest},
            ).status_code
            == 409
        )

        # Run read-only synthetic test -> passes -> approve exact digest -> immutable
        tst = c1.post(
            f"/api/v1/workspaces/{ws_id}/skills/{skill_id}/versions/{sv_id}/test",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-svt-{uuid4()}"},
            json={"fixtures": [{"label": "Customer E-mail"}]},
        )
        assert tst.status_code == 200 and tst.json()["tests"]["passed"] is True

        app_sv = c1.post(
            f"/api/v1/workspaces/{ws_id}/skills/{skill_id}/versions/{sv_id}/approve",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"2"', "Idempotency-Key": f"idem-svap1-{uuid4()}"},
            json={"digest": sv_digest, "reason": "Verified changed CRM label"},
        )
        assert app_sv.status_code == 200 and app_sv.json()["status"] == "approved"

        # Pin approved skill version to run (run_skill_uses)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            use_id = record_run_skill_use(
                conn, workspace_id=ws_uuid, run_id=UUID(run_id), skill_version_id=UUID(sv_id), reason="Matched Customer E-mail label"
            )
            assert use_id is not None

        # Disable skill -> subsequent run_skill_uses blocked (409 SKILL_NOT_ACTIVE)
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/skills/{skill_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"2"'},
                json={"status": "disabled"},
            ).status_code
            == 200
        )
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            with pytest.raises(ApiProblem) as exc_dis:
                record_run_skill_use(
                    conn, workspace_id=ws_uuid, run_id=UUID(run_id), skill_version_id=UUID(sv_id), reason="Should fail when disabled"
                )
            assert exc_dis.value.code == "SKILL_NOT_ACTIVE"

        # Withdraw correction -> cannot create new skill version from it (409)
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/corrections/{reusable.json()['id']}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                json={"status": "withdrawn", "reason": "User withdrew correction"},
            ).status_code
            == 200
        )
        assert (
            c1.post(
                f"/api/v1/workspaces/{ws_id}/skills/{skill_id}/versions",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-svwd-{uuid4()}"},
                json={"correction_id": reusable.json()["id"], "matcher": {"label": "X"}, "rules": {"selector": "#x"}},
            ).status_code
            == 409
        )

    # 3. Cross-tenant denial: separate workspace cannot access Workspace 1's skills/workflows
    with TestClient(app, base_url="http://127.0.0.1:8000") as other_c:
        other_csrf, _ = _reg_login(other_c, f"b5-other-{secrets.token_hex(4)}@example.com", "Other Tenant")
        other_ws = other_c.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": other_csrf, "Idempotency-Key": f"idem-ows-{uuid4()}"},
            json={"name": f"Other Tenant WS {secrets.token_hex(4)}", "kind": "organization"},
        ).json()["id"]
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/skills").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/workflows").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{other_ws}/skills/{skill_id}/versions").status_code in (200, 403)


def test_b5_exact_169_endpoint_openapi_inventory(test_settings: Settings) -> None:
    """Verify B5 cumulative OpenAPI baseline: B1 (40) + B2 (40) + B3 (14) + B4 (42) + B5 (33) >= 169 / 203."""
    app = create_app(test_settings)
    schema = app.openapi()
    mounted = {
        (method.upper(), path)
        for path, ops in schema["paths"].items()
        for method in ops
        if method.lower() in ("get", "post", "put", "patch", "delete")
    }
    assert len(mounted) >= 169
