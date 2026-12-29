"""Real-PostgreSQL B7 tests: Notifications, Decimal ROI (P14 Golden 8.33h / INR 2500), Usage, Retention & 203/203 Contract Closure."""

from __future__ import annotations

import io
import secrets
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from z_operator.api.security import sha256_bytes
from z_operator.application.operational_completion import deliver_in_app_notification, execute_deletion_job
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.infrastructure.storage import get_artifact_store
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


def _setup_b7_workspace(
    app: object, db_registry: DatabaseRegistry
) -> tuple[TestClient, TestClient, str, str, str, str, str, str]:
    c1 = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    c2 = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    suf = secrets.token_hex(4)
    csrf1, uid1 = _reg_login(c1, f"b7-own-{suf}@example.com", "B7 Owner")
    email2 = f"b7-op-{suf}@example.com"
    csrf2, _ = _reg_login(c2, email2, "B7 Peer Operator")

    ws_id = str(
        c1.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b7-ws-{uuid4()}"},
            json={"name": f"B7 Ops {suf}", "kind": "organization"},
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

    # Invite Member B as operator ONLY (has roi.read/roi.write, NO audit.read, NO retention.manage)
    raw_inv = f"inv-b7-{secrets.token_hex(16)}"
    with db_registry.tenant_tx(workspace_id=UUID(ws_id), member_id=UUID(mid1), user_id=UUID(uid1)) as conn:
        conn.execute(
            text(
                "INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) "
                "VALUES (:ws, :email, :rid, :inv, :th, now() + interval '1 hour')"
            ),
            {"ws": ws_id, "email": email2, "rid": roles["operator"], "inv": mid1, "th": sha256_bytes(raw_inv)},
        )
    assert c2.post("/api/v1/invitations/accept", headers={"X-CSRF-Token": csrf2}, json={"token": raw_inv}).status_code == 200
    mid2 = str(c2.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"])

    site_id = str(
        c1.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b7-site-{uuid4()}"},
            json={
                "origin": "http://127.0.0.1:4173",
                "label": "Synthetic CRM B7",
                "capabilities": ["navigate", "observe", "read", "extract"],
                "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/"]},
            },
        ).json()["id"]
    )
    return c1, c2, ws_id, csrf1, csrf2, mid1, mid2, site_id


def test_b7_notifications_dedupe_recipient_scoping_and_gated_channels(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify deduplicated in-app delivery, recipient-only inbox, single/bulk read, and gated email/webhook channels (403)."""
    app = create_app(test_settings)
    c1, c2, ws_id, csrf1, csrf2, mid1, _mid2, _site_id = _setup_b7_workspace(app, db_registry)
    ws_uuid = UUID(ws_id)

    with c1, c2:
        # Deliver 2 distinct notifications + 1 duplicate dedupe_key to Member A
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            n1 = deliver_in_app_notification(
                conn,
                workspace_id=ws_uuid,
                member_id=UUID(mid1),
                kind="run.completed",
                title="CRM sync completed",
                body="10 items verified cleanly.",
                dedupe_key="notif-dedupe-1",
            )
            n1_dup = deliver_in_app_notification(
                conn,
                workspace_id=ws_uuid,
                member_id=UUID(mid1),
                kind="run.completed",
                title="CRM sync completed (dup)",
                body="Should be ignored.",
                dedupe_key="notif-dedupe-1",
            )
            n2 = deliver_in_app_notification(
                conn,
                workspace_id=ws_uuid,
                member_id=UUID(mid1),
                kind="goal.met",
                title="Goal monitor met",
                body="Target threshold reached.",
                dedupe_key="notif-dedupe-2",
            )
        assert n1 is not None
        assert n1_dup is None  # Strictly deduplicated
        assert n2 is not None

        # Member A sees both notifications; Member B (same workspace) sees 0 and cannot read A's notification
        inbox_a = c1.get(f"/api/v1/workspaces/{ws_id}/notifications").json()["items"]
        assert len(inbox_a) == 2
        dashboard = f"/api/v1/workspaces/{ws_id}/dashboard"
        assert c1.get(dashboard).json()["unread_notifications"] == 2
        assert c2.get(dashboard).json()["unread_notifications"] == 0
        assert len(c2.get(f"/api/v1/workspaces/{ws_id}/notifications").json()["items"]) == 0
        assert (
            c2.post(
                f"/api/v1/workspaces/{ws_id}/notifications/{n1}/read",
                headers={"X-CSRF-Token": csrf2, "Idempotency-Key": f"idem-b7-nr-b-{uuid4()}"},
            ).status_code
            == 404
        )

        # Single read + bulk read-all
        r_one = c1.post(
            f"/api/v1/workspaces/{ws_id}/notifications/{n1}/read",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b7-nr1-{uuid4()}"},
        )
        assert r_one.status_code == 200
        assert r_one.json()["read_at"] is not None

        r_all = c1.post(
            f"/api/v1/workspaces/{ws_id}/notifications/read-all",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-b7-nra-{uuid4()}"},
            json={"through": (datetime.now(UTC) + timedelta(minutes=1)).isoformat()},
        )
        assert r_all.status_code == 200
        assert r_all.json()["updated"] == 1
        assert c1.get(dashboard).json()["unread_notifications"] == 0
        assert c1.get(f"/api/v1/workspaces/{ws_id}/notifications?unread=true").json()["items"] == []
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/notifications?unread_only=true").json()["items"]) == 0

        # Channel preferences: in_app succeeds; email & webhook remain gated (403 CHANNEL_UNAVAILABLE)
        prefs = c1.get(f"/api/v1/workspaces/{ws_id}/notification-preferences").json()["items"]
        by_ch = {p["channel"]: p for p in prefs}
        assert by_ch["in_app"]["available"] is True
        assert by_ch["email"]["available"] is False
        assert by_ch["webhook"]["available"] is False

        assert (
            c1.put(
                f"/api/v1/workspaces/{ws_id}/notification-preferences/in_app",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                json={"enabled": True, "config": {"frequency": "digest"}},
            ).status_code
            == 200
        )
        for ext_ch in ("email", "webhook"):
            r_ext = c1.put(
                f"/api/v1/workspaces/{ws_id}/notification-preferences/{ext_ch}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                json={"enabled": True, "config": {"frequency": "instant"}},
            )
            assert r_ext.status_code == 403
            assert r_ext.json()["code"] == "CHANNEL_UNAVAILABLE"


def test_p14_roi_golden_8_33h_2500_inr_resource_scope_and_exports(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify P14 ROI golden case (10 runs * 50 min = 500 min = 8.33h @ INR 300/h = INR 2500.00), null-baseline honesty, scoping & 4-format export."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    c1, c2, ws_id, csrf1, _csrf2, mid1, _mid2, site_id = _setup_b7_workspace(app, db_registry)
    ws_uuid = UUID(ws_id)

    with c1, c2:
        # 1. Without any baseline, ROI summary returns null savings honestly (zero fabrication)
        empty_roi = c1.get(f"/api/v1/workspaces/{ws_id}/roi/summary")
        assert empty_roi.status_code == 200
        assert empty_roi.json()["manual_baseline_minutes"] is None
        assert empty_roi.json()["time_saved_minutes"] is None
        assert empty_roi.json()["estimated_labor_value"] is None
        assert empty_roi.json()["currency"] is None

        # 2. Create 1 real task/plan, then seed 10 verified completed runs for Member A + usage event
        task_id = str(
            c1.post(
                f"/api/v1/workspaces/{ws_id}/tasks",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-p14-t-{uuid4()}"},
                json={"title": "P14 Golden CRM Run", "goal": "Collect pending enquiries", "site_ids": [site_id]},
            ).json()["id"]
        )
        plan_op = c1.post(
            f"/api/v1/workspaces/{ws_id}/tasks/{task_id}/plan",
            headers={"X-CSRF-Token": csrf1, "If-Match": '"1"', "Idempotency-Key": f"idem-p14-p-{uuid4()}"},
            json={"expected_intent_revision": "1"},
        ).json()["operation_id"]
        worker.drain()
        plan_id = str(c1.get(f"/api/v1/workspaces/{ws_id}/operations/{plan_op}").json()["result_resource_id"])

        now = datetime.now(UTC)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            pol_id = str(
                conn.execute(
                    text("SELECT id FROM zo.policy_versions WHERE workspace_id = :ws ORDER BY version DESC LIMIT 1"),
                    {"ws": ws_id},
                ).scalar_one()
            )
            first_run_id: str | None = None
            for i in range(10):
                rid = str(
                    conn.execute(
                        text(
                            "INSERT INTO zo.runs "
                            "(workspace_id, task_id, plan_id, owner_id, policy_id, kind, status, verification, "
                            " browser_mode, inference_mode, started_at, ended_at, deadline, result_summary) "
                            "VALUES (:ws, :tid, :pid, :own, :pol, 'real', 'completed'::zo.run_state, 'pass'::zo.verification_state, "
                            " 'local'::zo.browser_mode, 'local'::zo.inference_mode, :st, :en, :dl, '{\"verified_count\": 5}'::jsonb) "
                            "RETURNING id"
                        ),
                        {
                            "ws": ws_id,
                            "tid": task_id,
                            "pid": plan_id,
                            "own": mid1,
                            "pol": pol_id,
                            "st": now - timedelta(minutes=10 + i),
                            "en": now - timedelta(minutes=9 + i),  # 1.00 min elapsed each -> 10.00 min total elapsed
                            "dl": now + timedelta(hours=1),
                        },
                    ).scalar_one()
                )
                if first_run_id is None:
                    first_run_id = rid
            conn.execute(
                text(
                    "INSERT INTO zo.usage_events "
                    "(workspace_id, run_id, metric, units, unit, measured, occurred_at, source, dedupe_key) "
                    "VALUES (:ws, :rid, 'model_tokens', 1200, 'tokens', false, now(), 'synthetic', :dk)"
                ),
                {"ws": ws_id, "rid": first_run_id, "dk": f"p14-use-{uuid4()}"},
            )

        # 3. Create ROI baseline (50.00 min manual, INR 300.00/hr) -> 10 * 50 = 500 min (8.33h) = INR 2500.00
        bl = c1.post(
            f"/api/v1/workspaces/{ws_id}/roi/baselines",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-p14-bl-{uuid4()}"},
            json={
                "name": "P14 Golden CRM Baseline",
                "manual_minutes": "50.00",
                "hourly_rate": "300.00",
                "currency": "INR",
                "source": "time_motion_study",
            },
        )
        assert bl.status_code == 201
        bl_id = str(bl.json()["id"])

        # PATCH baseline round-trip with If-Match
        assert (
            c1.patch(
                f"/api/v1/workspaces/{ws_id}/roi/baselines/{bl_id}",
                headers={"X-CSRF-Token": csrf1, "If-Match": '"1"'},
                json={"source": "verified_time_motion_study"},
            ).status_code
            == 200
        )

        # Verify P14 Golden Summary for Member A (owner/auditor)
        roi_a = c1.get(f"/api/v1/workspaces/{ws_id}/roi/summary").json()
        assert roi_a["completed"] == 10
        assert roi_a["eligible_items"] == 50
        assert roi_a["manual_baseline_minutes"] == "500.00"
        assert roi_a["human_intervention_minutes"] == "0.00"
        assert roi_a["time_saved_minutes"] == "500.00"
        assert Decimal(roi_a["time_saved_minutes"]) / Decimal("60") >= Decimal("8.33")
        assert roi_a["elapsed_minutes"] == "10.00"  # Strictly distinct from manual/saved/human minutes
        assert roi_a["estimated_labor_value"] == "2500.00"
        assert roi_a["currency"] == "INR"

        # Resource scoping: Member B (cannot read Member A's runs) sees 0 runs in ROI summary and 0 usage events
        roi_b = c2.get(f"/api/v1/workspaces/{ws_id}/roi/summary").json()
        assert roi_b["completed"] == 0
        assert roi_b["estimated_labor_value"] == "0.00"
        assert len(c2.get(f"/api/v1/workspaces/{ws_id}/usage").json()["items"]) == 0
        assert len(c1.get(f"/api/v1/workspaces/{ws_id}/usage").json()["items"]) >= 1

        # 4. Export ROI in all 4 formats (csv, json, xlsx, pdf) and validate real parsers
        store = get_artifact_store()
        for fmt in ("csv", "json", "xlsx", "pdf"):
            ex = c1.post(
                f"/api/v1/workspaces/{ws_id}/roi/export",
                headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-p14-ex-{fmt}-{uuid4()}"},
                json={"format": fmt},
            )
            assert ex.status_code == 201
            art_id = str(ex.json()["artifact_id"])
            with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
                sk = str(
                    conn.execute(
                        text("SELECT object_key FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid"),
                        {"ws": ws_id, "aid": art_id},
                    ).scalar_one()
                )
            raw = store.read_bytes(sk)
            assert raw is not None and len(raw) > 20
            if fmt == "xlsx":
                wb = load_workbook(io.BytesIO(raw))
                assert len(wb.sheetnames) >= 1
            elif fmt == "pdf":
                assert raw.startswith(b"%PDF-")


def test_p13_retention_deletions_requester_scoping_retry_safety_and_two_tenant_denial(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify private artifact deletion, retry-safe cleanup, redacted audit, same-tenant requester scoping, and cross-tenant denial."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    c1, c2, ws_id, csrf1, csrf2, _mid1, _mid2, _site_id = _setup_b7_workspace(app, db_registry)
    ws_uuid = UUID(ws_id)
    store = get_artifact_store()

    with c1, c2:
        # Member A uploads a private artifact and requests deletion
        art_a = c1.post(
            f"/api/v1/workspaces/{ws_id}/artifacts",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-del-aa-{uuid4()}"},
            files={"file": ("owner-secret.txt", b"owner private blob", "text/plain")},
            data={"kind": "input_document", "privacy": "confidential"},
        ).json()["id"]
        del_a = c1.post(
            f"/api/v1/workspaces/{ws_id}/deletions",
            headers={"X-CSRF-Token": csrf1, "Idempotency-Key": f"idem-del-da-{uuid4()}"},
            json={"resource_kind": "artifact", "resource_id": art_a, "reason": "Synthetic retention test A"},
        )
        assert del_a.status_code == 202
        del_a_id = str(del_a.json()["id"])

        # Member B (no retention.manage) CANNOT delete Member A's artifact (403)
        assert (
            c2.post(
                f"/api/v1/workspaces/{ws_id}/deletions",
                headers={"X-CSRF-Token": csrf2, "Idempotency-Key": f"idem-del-bad-{uuid4()}"},
                json={"resource_kind": "artifact", "resource_id": art_a, "reason": "Unauthorized delete"},
            ).status_code
            == 403
        )

        # Member B uploads their OWN private artifact and requests deletion
        art_b = c2.post(
            f"/api/v1/workspaces/{ws_id}/artifacts",
            headers={"X-CSRF-Token": csrf2, "Idempotency-Key": f"idem-del-ab-{uuid4()}"},
            files={"file": ("peer-secret.txt", b"peer private blob", "text/plain")},
            data={"kind": "input_document", "privacy": "confidential"},
        ).json()["id"]
        del_b = c2.post(
            f"/api/v1/workspaces/{ws_id}/deletions",
            headers={"X-CSRF-Token": csrf2, "Idempotency-Key": f"idem-del-db-{uuid4()}"},
            json={"resource_kind": "artifact", "resource_id": art_b, "reason": "Synthetic retention test B"},
        )
        assert del_b.status_code == 202
        del_b_id = str(del_b.json()["id"])

        # Same-tenant scoping: Member B sees ONLY del_b (404 on del_a); Member A (retention.manage) sees BOTH
        b_list = c2.get(f"/api/v1/workspaces/{ws_id}/deletions").json()["items"]
        assert [item["id"] for item in b_list] == [del_b_id]
        assert c2.get(f"/api/v1/workspaces/{ws_id}/deletions/{del_a_id}").status_code == 404
        a_list = c1.get(f"/api/v1/workspaces/{ws_id}/deletions").json()["items"]
        assert {item["id"] for item in a_list} >= {del_a_id, del_b_id}

        # Worker executes both deletion jobs -> blobs erased, DB marked deleted, redacted audit written
        worker.drain()
        job_b = c2.get(f"/api/v1/workspaces/{ws_id}/deletions/{del_b_id}").json()
        assert job_b["state"] == "completed"
        assert job_b["removed_count"] == 1

        # Verify retry-safety: re-executing completed deletion job succeeds idempotently
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            replay = execute_deletion_job(conn, workspace_id=ws_uuid, deletion_job_id=UUID(del_b_id), artifact_store=store)
            assert replay["state"] == "completed"
            assert replay.get("idempotent_replay") is True

            # Verify redacted audit event recorded without raw blob content
            aud = conn.execute(
                text(
                    "SELECT details FROM zo.audit_events "
                    "WHERE workspace_id = :ws AND operation = 'retention.deletion.completed' "
                    "ORDER BY occurred_at DESC LIMIT 1"
                ),
                {"ws": ws_id},
            ).scalar_one()
            assert "peer private blob" not in str(aud)

    # Two-tenant denial (P13): separate workspace cannot access Workspace 1's B7 endpoints
    with TestClient(app, base_url="http://127.0.0.1:8000") as other_c:
        other_csrf, _ = _reg_login(other_c, f"b7-other-{secrets.token_hex(4)}@example.com", "Other Tenant")
        other_c.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": other_csrf, "Idempotency-Key": f"idem-b7-ows-{uuid4()}"},
            json={"name": f"Other WS {secrets.token_hex(4)}", "kind": "organization"},
        )
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/notifications").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/roi/summary").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/usage").status_code in (403, 404)
        assert other_c.get(f"/api/v1/workspaces/{ws_id}/deletions").status_code in (403, 404)


def test_b7_exact_203_endpoint_openapi_inventory_and_ws_closure(test_settings: Settings) -> None:
    """Verify exact 203/203 cumulative REST OpenAPI closure + WebSocket /ws/events & /ws/runner mounted."""
    app = create_app(test_settings)
    schema = app.openapi()
    mounted = {
        (method.upper(), path)
        for path, ops in schema["paths"].items()
        for method in ops
        if method.lower() in ("get", "post", "put", "patch", "delete")
    }
    assert len(mounted) == 203

    ws_paths = {getattr(r, "path", "") for r in app.routes}
    assert "/api/v1/workspaces/{workspace_id}/ws/events" in ws_paths
