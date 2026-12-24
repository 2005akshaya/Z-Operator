"""R4 Hybrid Browser Pilot — capability discovery, local-vs-cloud routing, quotas, and isolated ephemeral Chromium parity."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse

from z_operator.api.errors import ApiProblem
from z_operator.config import Settings

DataClassification = Literal["public", "internal", "confidential", "restricted"]
ExecutionPlane = Literal["local", "cloud"]


@dataclass(frozen=True)
class RemoteBrowserCapabilities:
    """Honest, tested capability advertisement for the configured remote/cloud browser adapter."""

    provider: str
    supported: bool
    ephemeral_isolation: bool
    live_view: bool
    takeover: bool
    interactive_auth: bool
    allowlisted_egress_only: bool
    max_concurrent_sessions: int
    reason: str | None = None


class RemoteAuthHandoffRequired(RuntimeError):
    """Raised when an isolated remote session hits a login wall without supported interactive auth."""

    def __init__(self, url: str, reason: str = "REMOTE_AUTH_REQUIRED") -> None:
        super().__init__(f"{reason}: {url}")
        self.url = url
        self.reason = reason


class EgressBlockedError(RuntimeError):
    """Raised when a remote session attempts to access an unallowlisted origin or private/metadata host."""


def discover_cloud_capabilities(settings: Settings) -> RemoteBrowserCapabilities:
    """Discover actual remote browser capabilities; never claim cloud, live-view, or takeover if unavailable."""
    if not settings.zo_free_only:
        return RemoteBrowserCapabilities(
            provider="none",
            supported=False,
            ephemeral_isolation=False,
            live_view=False,
            takeover=False,
            interactive_auth=False,
            allowlisted_egress_only=True,
            max_concurrent_sessions=0,
            reason="FREE_ONLY_VIOLATION",
        )
    if not settings.zo_allow_cloud_runner or settings.zo_cloud_browser_provider == "none":
        return RemoteBrowserCapabilities(
            provider=settings.zo_cloud_browser_provider,
            supported=False,
            ephemeral_isolation=False,
            live_view=False,
            takeover=False,
            interactive_auth=False,
            allowlisted_egress_only=True,
            max_concurrent_sessions=0,
            reason="CLOUD_RUNNER_DISABLED",
        )
    if settings.zo_cloud_browser_provider == "cloudflare_browser_run":
        if not (settings.zo_cloudflare_account_id and settings.zo_cloudflare_api_token):
            return RemoteBrowserCapabilities(
                provider="cloudflare_browser_run",
                supported=False,
                ephemeral_isolation=True,
                live_view=False,
                takeover=False,
                interactive_auth=False,
                allowlisted_egress_only=True,
                max_concurrent_sessions=0,
                reason="CLOUDFLARE_ACCOUNT_UNCONFIGURED",
            )
        # Cloudflare Browser Rendering free tier is headless; never claim live_view/takeover/interactive_auth.
        return RemoteBrowserCapabilities(
            provider="cloudflare_browser_run",
            supported=True,
            ephemeral_isolation=True,
            live_view=False,
            takeover=False,
            interactive_auth=False,
            allowlisted_egress_only=True,
            max_concurrent_sessions=settings.zo_cloud_max_concurrent_sessions,
            reason=None,
        )
    # Isolated local-parity ephemeral worker (for P06 hybrid isolation verification without external paid spend).
    return RemoteBrowserCapabilities(
        provider="ephemeral_local_parity",
        supported=True,
        ephemeral_isolation=True,
        live_view=False,
        takeover=False,
        interactive_auth=False,
        allowlisted_egress_only=True,
        max_concurrent_sessions=settings.zo_cloud_max_concurrent_sessions,
        reason=None,
    )


def select_execution_plane(
    settings: Settings,
    *,
    requested_mode: Literal["local", "cloud", "auto"],
    data_classification: DataClassification = "internal",
    require_live_view: bool = False,
    require_takeover: bool = False,
    active_cloud_sessions: int = 0,
) -> tuple[ExecutionPlane, RemoteBrowserCapabilities]:
    """Deterministically route between local and cloud planes enforcing privacy, capabilities, and quotas."""
    caps = discover_cloud_capabilities(settings)
    if requested_mode == "local":
        return "local", caps

    is_sensitive = data_classification in {"confidential", "restricted"}
    if requested_mode == "cloud":
        if is_sensitive:
            raise ApiProblem(
                status=403,
                code="POLICY_DENIED",
                title="Confidential or restricted data is local-only",
                detail="Private/confidential/restricted workloads cannot be routed to remote cloud browsers.",
            )
        if not caps.supported:
            raise ApiProblem(
                status=403,
                code="REMOTE_BROWSER_GATED",
                title="Cloud browser sessions disabled",
                detail=f"Remote cloud browser execution unavailable ({caps.reason or 'UNCONFIGURED'}).",
            )
        if (require_live_view and not caps.live_view) or (require_takeover and not caps.takeover):
            raise ApiProblem(
                status=409,
                code="CAPABILITY_UNSUPPORTED",
                title="Requested remote browser capability unsupported",
                detail="Configured cloud adapter does not support live_view or interactive takeover.",
            )
        if active_cloud_sessions >= caps.max_concurrent_sessions:
            raise ApiProblem(
                status=429,
                code="CLOUD_QUOTA_EXCEEDED",
                title="Cloud browser concurrency quota exceeded",
                detail=f"Active cloud sessions ({active_cloud_sessions}) reached limit ({caps.max_concurrent_sessions}).",
            )
        return "cloud", caps

    # requested_mode == "auto": prefer cloud only when eligible, supported, and within quota; else fall back to local.
    if (
        not is_sensitive
        and caps.supported
        and (not require_live_view or caps.live_view)
        and (not require_takeover or caps.takeover)
        and active_cloud_sessions < caps.max_concurrent_sessions
    ):
        return "cloud", caps
    return "local", caps


def _origin_of(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}".lower()


async def run_ephemeral_remote_observation(
    *,
    target_url: str,
    allowed_origins: set[str],
    interactive_auth_supported: bool = False,
    timeout_ms: int = 10_000,
) -> dict[str, Any]:
    """Run an isolated, ephemeral Playwright Chromium context with zero local profile/cookie sharing and strict egress allowlist."""
    from playwright.async_api import Route, async_playwright

    normalized_allowed = {o.rstrip("/").lower() for o in allowed_origins}
    target_origin = _origin_of(target_url)
    if target_origin not in normalized_allowed:
        raise EgressBlockedError(f"Target origin '{target_origin}' is outside allowlisted egress {sorted(normalized_allowed)}.")

    blocked_urls: list[str] = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        # Fresh ephemeral incognito context: never mounts a user profile, cookies, or local session state.
        context = await browser.new_context(accept_downloads=False, ignore_https_errors=False)
        try:
            async def _enforce_egress(route: Route) -> None:
                req_origin = _origin_of(route.request.url)
                if req_origin not in normalized_allowed:
                    blocked_urls.append(route.request.url)
                    await route.abort("blockedbyclient")
                    return
                await route.continue_()

            await context.route("**/*", _enforce_egress)
            page = await context.new_page()
            resp = await page.goto(target_url, wait_until="domcontentloaded", timeout=timeout_ms)
            status = resp.status if resp is not None else 0
            auth_attr = await page.locator("body").get_attribute("data-auth-required")
            if status in {401, 403} or auth_attr == "true":
                if not interactive_auth_supported:
                    raise RemoteAuthHandoffRequired(target_url, reason="REMOTE_AUTH_REQUIRED")

            cookies = await context.cookies()
            local_storage = await page.evaluate("() => Object.assign({}, window.localStorage)")
            title = await page.title()
            return {
                "url": page.url,
                "status": status,
                "title": title,
                "cookies": cookies,
                "local_storage": dict(local_storage) if isinstance(local_storage, dict) else {},
                "blocked_urls": blocked_urls,
            }
        finally:
            await context.close()
            await browser.close()
