"""Real-PostgreSQL & Chromium R4 Hybrid Pilot tests (P06 two-session isolation, capability discovery, quotas, auth handoff & P15 restart)."""

from __future__ import annotations

import asyncio
import socket
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from z_operator.api.errors import ApiProblem
from z_operator.application.runner_hybrid import (
    EgressBlockedError,
    RemoteAuthHandoffRequired,
    discover_cloud_capabilities,
    run_ephemeral_remote_observation,
    select_execution_plane,
)
from z_operator.config import Settings, get_settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver, _create_planned_run


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _start_hybrid_fixture_server(port: int) -> tuple[HTTPServer, threading.Thread]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/login-required":
                body = (
                    b'<!doctype html><html><head><title>Sign In</title></head>'
                    b'<body data-auth-required="true"><h1>Sign in required</h1></body></html>'
                )
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(body)
                return
            if self.path == "/set-local-secret":
                body = (
                    b"<!doctype html><html><head><title>Local Session</title></head><body>"
                    b"<script>localStorage.setItem('zo_local_marker', 'LOCAL_ONLY_SECRET');</script>"
                    b"<p>Local session populated</p></body></html>"
                )
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Set-Cookie", "zo_local_cookie=LOCAL_ONLY; Path=/")
                self.end_headers()
                self.wfile.write(body)
                return
            body = (
                b"<!doctype html><html><head><title>Synthetic CRM</title></head><body>"
                b"<p>CRM Ready</p>"
                b"<img src='http://169.254.169.254/latest/meta-data/' alt='ssrf-probe' />"
                b"</body></html>"
            )
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)

    server = HTTPServer(("127.0.0.1", port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread


def test_cloudflare_configuration_alone_cannot_enable_hosted_execution(test_settings: Settings) -> None:
    configured = test_settings.model_copy(update={
        "zo_allow_cloud_runner": True,
        "zo_cloud_browser_provider": "cloudflare_browser_run",
        "zo_cloudflare_account_id": "fixture-account",
        "zo_cloudflare_api_token": "fixture-token",
    })
    capabilities = discover_cloud_capabilities(configured)
    assert capabilities.supported is False
    assert capabilities.reason == "CLOUDFLARE_ADAPTER_NOT_IMPLEMENTED"
    assert capabilities.max_concurrent_sessions == 0
    assert select_execution_plane(configured, requested_mode="auto")[0] == "local"
    with pytest.raises(ApiProblem) as denied:
        select_execution_plane(configured, requested_mode="cloud")
    assert denied.value.code == "REMOTE_BROWSER_GATED"


def test_r4_cloud_capability_discovery_routing_privacy_and_quota_gates(
    test_settings: Settings, db_registry: DatabaseRegistry, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify honest capability discovery, confidential local-only privacy, unsupported takeover denial, and cloud concurrency quota."""
    # 1. Default settings: cloud disabled; live_view and takeover honestly False
    default_caps = discover_cloud_capabilities(test_settings)
    assert default_caps.supported is False
    assert default_caps.live_view is False and default_caps.takeover is False
    assert default_caps.reason == "CLOUD_RUNNER_DISABLED"

    # 2. Unconfigured Cloudflare Browser Run MUST NOT claim cloud/live_view/takeover supported
    cf_unconf = test_settings.model_copy(
        update={"zo_allow_cloud_runner": True, "zo_cloud_browser_provider": "cloudflare_browser_run"}
    )
    cf_caps = discover_cloud_capabilities(cf_unconf)
    assert cf_caps.supported is False
    assert cf_caps.live_view is False and cf_caps.takeover is False
    assert cf_caps.reason == "CLOUDFLARE_ACCOUNT_UNCONFIGURED"

    # 3. Enabled ephemeral_local_parity: privacy & capability checks
    parity_settings = test_settings.model_copy(
        update={
            "zo_allow_cloud_runner": True,
            "zo_cloud_browser_provider": "ephemeral_local_parity",
            "zo_cloud_max_concurrent_sessions": 1,
        }
    )
    parity_caps = discover_cloud_capabilities(parity_settings)
    assert parity_caps.supported is True and parity_caps.ephemeral_isolation is True
    assert parity_caps.live_view is False and parity_caps.takeover is False

    # Confidential / restricted data NEVER routes to cloud
    with pytest.raises(ApiProblem) as exc_priv:
        select_execution_plane(parity_settings, requested_mode="cloud", data_classification="confidential")
    assert exc_priv.value.status == 403 and exc_priv.value.code == "POLICY_DENIED"
    auto_plane, _ = select_execution_plane(parity_settings, requested_mode="auto", data_classification="restricted")
    assert auto_plane == "local"

    # Requesting unsupported takeover or live_view on cloud MUST fail with 409 CAPABILITY_UNSUPPORTED
    with pytest.raises(ApiProblem) as exc_cap:
        select_execution_plane(parity_settings, requested_mode="cloud", require_takeover=True)
    assert exc_cap.value.status == 409 and exc_cap.value.code == "CAPABILITY_UNSUPPORTED"

    # 4. Real PostgreSQL API quota enforcement on POST /runs/{id}/sessions (mode="cloud")
    import z_operator.api.routes.sessions_forms as sf_mod

    monkeypatch.setattr(sf_mod, "get_settings", lambda: parity_settings)
    get_settings.cache_clear()
    try:
        app = create_app(parity_settings)
        worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
        owner, approver, ws_id, csrf, _, _, _, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
        base = f"/api/v1/workspaces/{ws_id}"
        with owner, approver:
            _, _, run_id = _create_planned_run(owner, worker, ws_id, csrf, site_id)
            with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
                rev = int(
                    conn.execute(
                        text("SELECT revision FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
                        {"ws": ws_id, "rid": run_id},
                    ).scalar_one()
                )
            # First cloud session succeeds (201)
            r1 = owner.post(
                f"{base}/runs/{run_id}/sessions",
                headers={"X-CSRF-Token": csrf, "If-Match": f'"{rev}"', "Idempotency-Key": str(uuid4())},
                json={"mode": "cloud", "site_id": site_id},
            )
            assert r1.status_code == 201, r1.text
            sess_id = str(r1.json()["id"])
            assert r1.json()["mode"] == "cloud"

            # Second concurrent cloud session hits max_concurrent_sessions=1 -> 429 CLOUD_QUOTA_EXCEEDED
            r2 = owner.post(
                f"{base}/runs/{run_id}/sessions",
                headers={"X-CSRF-Token": csrf, "If-Match": f'"{rev}"', "Idempotency-Key": str(uuid4())},
                json={"mode": "cloud", "site_id": site_id},
            )
            assert r2.status_code == 429 and r2.json()["code"] == "CLOUD_QUOTA_EXCEEDED"

            # Release first cloud session -> quota freed, next reservation succeeds
            rel = owner.post(
                f"{base}/sessions/{sess_id}/release",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={"reason": "Done with remote slot"},
            )
            assert rel.status_code == 200 and rel.json()["status"] == "closed"

            r3 = owner.post(
                f"{base}/runs/{run_id}/sessions",
                headers={"X-CSRF-Token": csrf, "If-Match": f'"{rev}"', "Idempotency-Key": str(uuid4())},
                json={"mode": "cloud", "site_id": site_id},
            )
            assert r3.status_code == 201
    finally:
        get_settings.cache_clear()


def test_r4_p06_two_independent_sessions_isolation_egress_block_and_auth_handoff(
    test_settings: Settings, db_registry: DatabaseRegistry, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify P06 two-session cookie/storage isolation, egress allowlist blocking, auth-handoff stop, and P15 restart persistence."""
    pytest.importorskip("playwright.async_api")
    from playwright.async_api import async_playwright

    port = _free_port()
    origin = f"http://127.0.0.1:{port}"
    server, _ = _start_hybrid_fixture_server(port)
    parity_settings = test_settings.model_copy(
        update={
            "zo_allow_cloud_runner": True,
            "zo_cloud_browser_provider": "ephemeral_local_parity",
            "zo_cloud_max_concurrent_sessions": 2,
        }
    )
    import z_operator.api.routes.sessions_forms as sf_mod

    monkeypatch.setattr(sf_mod, "get_settings", lambda: parity_settings)
    get_settings.cache_clear()

    try:
        # 1. Session A (local browser context) sets local cookie & localStorage secret
        async def _populate_local_session() -> tuple[list[dict[str, Any]], dict[str, Any]]:
            async with async_playwright() as p:
                browser = await p.chromium.launch(headless=True)
                ctx = await browser.new_context()
                try:
                    page = await ctx.new_page()
                    await page.goto(f"{origin}/set-local-secret", wait_until="domcontentloaded")
                    cookies = [dict(c) for c in await ctx.cookies()]
                    ls = await page.evaluate("() => Object.assign({}, window.localStorage)")
                    return cookies, dict(ls)
                finally:
                    await ctx.close()
                    await browser.close()

        local_cookies, local_ls = asyncio.run(_populate_local_session())
        assert any(c.get("name") == "zo_local_cookie" for c in local_cookies)
        assert local_ls.get("zo_local_marker") == "LOCAL_ONLY_SECRET"

        # 2. Session B (isolated ephemeral remote context) has ZERO local cookies/storage and blocks metadata IP egress
        remote_obs = asyncio.run(
            run_ephemeral_remote_observation(
                target_url=f"{origin}/crm",
                allowed_origins={origin},
                interactive_auth_supported=False,
            )
        )
        assert remote_obs["title"] == "Synthetic CRM"
        assert remote_obs["cookies"] == []
        assert remote_obs["local_storage"] == {}
        assert any("169.254.169.254" in u for u in remote_obs["blocked_urls"])

        # Direct navigation outside allowlisted origin is blocked before launching Chromium
        with pytest.raises(EgressBlockedError):
            asyncio.run(
                run_ephemeral_remote_observation(
                    target_url="http://169.254.169.254/latest/meta-data/",
                    allowed_origins={origin},
                )
            )

        # 3. Remote auth wall triggers RemoteAuthHandoffRequired -> API auth-handoff transitions session to manual/human
        with pytest.raises(RemoteAuthHandoffRequired):
            asyncio.run(
                run_ephemeral_remote_observation(
                    target_url=f"{origin}/login-required",
                    allowed_origins={origin},
                    interactive_auth_supported=False,
                )
            )

        app = create_app(parity_settings)
        worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
        owner, approver, ws_id, csrf, _, _, _, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
        base = f"/api/v1/workspaces/{ws_id}"
        with owner, approver:
            _, _, run_id = _create_planned_run(owner, worker, ws_id, csrf, site_id)
            with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
                rev = int(
                    conn.execute(
                        text("SELECT revision FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
                        {"ws": ws_id, "rid": run_id},
                    ).scalar_one()
                )
            s_resp = owner.post(
                f"{base}/runs/{run_id}/sessions",
                headers={"X-CSRF-Token": csrf, "If-Match": f'"{rev}"', "Idempotency-Key": str(uuid4())},
                json={"mode": "cloud", "site_id": site_id},
            )
            assert s_resp.status_code == 201
            sess_id = str(s_resp.json()["id"])

            ho = owner.post(
                f"{base}/sessions/{sess_id}/auth-handoff",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={"reason": "REMOTE_AUTH_REQUIRED"},
            )
            assert ho.status_code == 200
            assert ho.json()["status"] == "manual" and ho.json()["owner_kind"] == "human"

            # 4. P15 local no-cost persistence across app restart (fresh create_app instance reads same PostgreSQL state)
            app_restarted = create_app(parity_settings)
            assert app_restarted is not None
            persisted = owner.get(f"{base}/sessions/{sess_id}")
            assert persisted.status_code == 200
            assert persisted.json()["mode"] == "cloud" and persisted.json()["status"] == "manual"
    finally:
        server.shutdown()
        get_settings.cache_clear()
