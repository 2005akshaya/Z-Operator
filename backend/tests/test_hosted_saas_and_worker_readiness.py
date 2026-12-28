"""Hosted SaaS readiness tests: cloud fail-closed checks, SSRF defense, auth rate limits, and embedded worker."""
from __future__ import annotations

import secrets
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Event
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from z_operator.config import Settings
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine


def test_cloud_hosted_web_fails_closed_on_local_disk_or_loopback_postgres(
    test_settings: Settings, tmp_path: Path
) -> None:
    (tmp_path / "index.html").write_text("<!doctype html><title>Z-Operator</title>", encoding="utf-8")

    # 1. Cloud plane must reject ephemeral local container disk for artifacts
    bad_storage = test_settings.model_copy(
        update={
            "zo_env": "production",
            "zo_plane": "cloud",
            "zo_cookie_secure": True,
            "zo_web_dist": tmp_path,
            "zo_allowed_origins": "https://app.zoperator.example",
            "zo_artifact_backend": "local",
        }
    )
    with pytest.raises(ValueError, match="ZO_ARTIFACT_BACKEND=supabase"):
        bad_storage.validate_hosted_web()

    # 2. Cloud plane must reject loopback PostgreSQL URLs
    bad_db = bad_storage.model_copy(update={"zo_artifact_backend": "supabase"})
    with pytest.raises(ValueError, match="loopback PostgreSQL"):
        bad_db.validate_hosted_web()


def test_public_auth_sliding_window_rate_limit_and_production_loopback_site_rejection(
    test_settings: Settings,
) -> None:
    origin = "https://pilot.zoperator.example"
    limited_cfg = test_settings.model_copy(
        update={
            "zo_env": "production",
            "zo_cookie_secure": False,
            "zo_allowed_origins": origin,
            "zo_allow_self_registration": True,
            "zo_auth_rate_limit_per_minute": 3,
        }
    )
    app = create_app(limited_cfg)
    suf = secrets.token_hex(4)

    with TestClient(app, base_url=origin) as client:
        headers = {"Origin": origin}
        for i in range(3):
            res = client.post(
                "/api/v1/auth/register",
                headers=headers,
                json={
                    "email": f"rate-{suf}-{i}@zoperator.dev",
                    "name": f"Rate User {i}",
                    "password": "StrongPassword123!",
                },
            )
            assert res.status_code == 202

        # 4th registration within 60s from same IP returns 429 RATE_LIMITED with Retry-After
        blocked = client.post(
            "/api/v1/auth/register",
            headers=headers,
            json={
                "email": f"rate-{suf}-overflow@zoperator.dev",
                "name": "Overflow",
                "password": "StrongPassword123!",
            },
        )
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "RATE_LIMITED"
        assert "Retry-After" in blocked.headers

        # Login bucket is separate; sign in and verify production workspace rejects loopback site origins (SSRF guard)
        login_res = client.post(
            "/api/v1/auth/login",
            headers=headers,
            json={"email": f"rate-{suf}-0@zoperator.dev", "password": "StrongPassword123!"},
        )
        assert login_res.status_code == 200
        csrf = str(login_res.json()["csrf_token"])
        ws_id = str(
            client.post(
                "/api/v1/workspaces",
                headers={**headers, "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={"name": f"Cloud Guard {suf}", "kind": "organization"},
            ).json()["id"]
        )

        loopback_site = client.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={**headers, "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={
                "origin": "http://127.0.0.1:8000",
                "label": "Server Loopback Probe",
                "capabilities": ["navigate", "read"],
            },
        )
        assert loopback_site.status_code == 422
        assert "HTTPS" in loopback_site.json()["detail"]

        https_site = client.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={**headers, "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={
                "origin": "https://crm.customer.example",
                "label": "Customer HTTPS CRM",
                "capabilities": ["navigate", "observe", "read", "extract"],
            },
        )
        assert https_site.status_code == 201


def test_embedded_worker_supervision_and_honest_no_synthetic_browser_blocking(
    test_settings: Settings,
) -> None:
    """Verify embedded worker runs in lifespan, dispatches schedules, and blocks runs without synthetic data."""
    embedded_cfg = test_settings.model_copy(
        update={
            "zo_embedded_worker_enabled": True,
            "zo_allow_synthetic_adapters": False,
            "zo_worker_poll_interval": 0.1,
            "zo_worker_schedule_poll_interval": 0.15,
        }
    )
    app = create_app(embedded_cfg)
    suf = secrets.token_hex(4)

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        deadline = time.monotonic() + 10
        ready = client.get("/api/v1/health/ready")
        while ready.status_code == 503 and time.monotonic() < deadline:
            time.sleep(0.1)
            ready = client.get("/api/v1/health/ready")
        assert ready.status_code == 200
        assert ready.json()["dependencies"]["postgres"] == "ready"
        assert ready.json()["dependencies"]["embedded_worker"] == "ready"

        assert (
            client.post(
                "/api/v1/auth/register",
                json={"email": f"emb-{suf}@zoperator.dev", "name": "Embedded Tester", "password": "StrongPassword123!"},
            ).status_code
            == 202
        )
        login = client.post(
            "/api/v1/auth/login",
            json={"email": f"emb-{suf}@zoperator.dev", "password": "StrongPassword123!"},
        )
        csrf = str(login.json()["csrf_token"])

        ws_id = str(
            client.post(
                "/api/v1/workspaces",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={"name": f"Embedded Worker WS {suf}", "kind": "organization"},
            ).json()["id"]
        )
        mid = str(client.get(f"/api/v1/workspaces/{ws_id}/me").json()["member_id"])
        roles = {r["key"]: r["id"] for r in client.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]}
        assert (
            client.put(
                f"/api/v1/workspaces/{ws_id}/members/{mid}/roles",
                headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
                json={"role_ids": [roles["owner"], roles["operator"], roles["workflow_editor"]]},
            ).status_code
            == 200
        )

        site_id = str(
            client.post(
                f"/api/v1/workspaces/{ws_id}/sites",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={
                    "origin": "https://portal.customer.example",
                    "label": "Customer Portal",
                    "capabilities": ["navigate", "observe", "read", "extract"],
                },
            ).json()["id"]
        )

        wf_id = str(
            client.post(
                f"/api/v1/workspaces/{ws_id}/workflows",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={"name": "Hosted Schedule Flow", "description": "Read portal"},
            ).json()["id"]
        )
        ver_id = str(
            client.post(
                f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={
                    "graph": {
                        "schema_version": 1,
                        "nodes": [
                            {"key": "nav", "kind": "navigate", "site_id": site_id, "depends_on": []},
                            {"key": "ext", "kind": "extract", "site_id": site_id, "depends_on": ["nav"]},
                        ],
                    },
                    "input_schema": {"fields": []},
                    "output_schema": {"fields": [{"key": "status", "type": "string"}]},
                },
            ).json()["id"]
        )
        assert (
            client.post(
                f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{ver_id}/validate",
                headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
            ).json()["valid"]
            is True
        )
        assert (
            client.post(
                f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{ver_id}/publish",
                headers={"X-CSRF-Token": csrf, "If-Match": '"2"', "Idempotency-Key": str(uuid4())},
            ).status_code
            == 200
        )

        # Create a near-due one-time schedule & enable it; embedded worker dispatches it automatically!
        due_soon = (datetime.now(UTC) + timedelta(seconds=1)).isoformat()
        sched = client.post(
            f"/api/v1/workspaces/{ws_id}/schedules",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={
                "workflow_version_id": ver_id,
                "name": "Embedded Worker Dispatch Check",
                "trigger_type": "once",
                "timezone": "Asia/Kolkata",
                "next_due_at": due_soon,
                "max_runs": 1,
            },
        )
        assert sched.status_code == 201
        sched_id = str(sched.json()["id"])
        assert (
            client.patch(
                f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}",
                headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
                json={"enabled": True},
            ).status_code
            == 200
        )

        # Wait up to 8s for embedded worker thread to claim occurrence + block run honestly (no fake CRM rows!)
        deadline = time.monotonic() + 8.0
        dispatched_run_id: str | None = None
        final_run_status: str | None = None
        while time.monotonic() < deadline:
            occs = client.get(f"/api/v1/workspaces/{ws_id}/schedules/{sched_id}/occurrences").json()["items"]
            if occs and occs[0]["payload"] and occs[0]["payload"].get("run_id"):
                dispatched_run_id = str(occs[0]["payload"]["run_id"])
                r_dto = client.get(f"/api/v1/workspaces/{ws_id}/runs/{dispatched_run_id}").json()
                run_obj = r_dto.get("run", r_dto)
                final_run_status = str(run_obj["status"])
                if final_run_status in {"blocked", "completed", "failed"}:
                    break
            time.sleep(0.2)

        assert dispatched_run_id is not None, "Embedded worker did not dispatch due schedule"
        assert final_run_status == "blocked", f"Expected honest RUNNER_NOT_CONNECTED block, got {final_run_status}"
        # Zero fake synthetic datasets fabricated when allow_synthetic_adapters=False!
        datasets = client.get(f"/api/v1/workspaces/{ws_id}/datasets?run_id={dispatched_run_id}").json()["items"]
        assert datasets == []


def test_worker_health_requires_successful_poll(test_settings: Settings, monkeypatch: pytest.MonkeyPatch) -> None:
    attempted = Event()
    recover = Event()

    def poll(self: WorkerEngine, *, lease_seconds: int) -> None:
        attempted.set()
        if not recover.is_set():
            raise RuntimeError("simulated queue outage")

    monkeypatch.setattr(WorkerEngine, "process_one", poll)
    cfg = test_settings.model_copy(update={"zo_embedded_worker_enabled": True, "zo_worker_poll_interval": 0.1})
    app = create_app(settings=cfg)
    with TestClient(app) as client:
        assert attempted.wait(10)
        response = client.get("/api/v1/health/ready")
        assert response.status_code == 503
        assert response.json()["dependencies"] == {"postgres": "ready", "embedded_worker": "unavailable"}
        recover.set()
        deadline = time.monotonic() + 10
        while not app.state.embedded_worker.is_healthy() and time.monotonic() < deadline:
            time.sleep(0.1)
        assert client.get("/api/v1/health/ready").status_code == 200
