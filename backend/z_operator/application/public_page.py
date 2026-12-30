"""Fixed public page monitors. No user URLs, credentials or model calls."""
from __future__ import annotations

import asyncio
import os
import re
from typing import Any
from urllib.parse import urlsplit

from z_operator.application.local_browser import FixtureBrowserError, FixtureResult
from z_operator.config import Settings
from z_operator.worker.synthetic_crm import SyntheticRecord

ORIGIN = "https://z-operator-pilot-c9bh.onrender.com"
PAGE = ORIGIN + "/auth/login"
TRANSIT = "https://ztransit-chennai.vercel.app"
PAGES = {ORIGIN: PAGE, TRANSIT: TRANSIT + "/"}
FIELDS = ["title", "headings", "links"]


def enabled(settings: Settings) -> bool:
    return (settings.zo_plane == "cloud" and settings.zo_free_only and settings.zo_allow_cloud_runner
            and not settings.zo_allow_synthetic_adapters and settings.allowed_origins_set == {ORIGIN}
            and settings.zo_cloud_browser_provider == "none")


def matches(nodes: list[dict[str, Any]], site_id: str) -> bool:
    if len(nodes) != 3 or not all(isinstance(n, dict) for n in nodes):
        return False
    origin = nodes[0].get("site_origin")
    if not isinstance(origin, str) or origin not in PAGES:
        return False
    for i, kind in enumerate(("navigate", "extract", "verify")):
        node = nodes[i]
        if (node.get("kind") != kind or node.get("site_id") != site_id or node.get("site_origin") != origin
                or node.get("risk") != "read" or node.get("condition_expr") or node.get("wait_seconds")
                or node.get("depends_on") != ([nodes[i-1].get("key")] if i else [])
                or node.get("fields") != (FIELDS if i else [])
                or node.get("max_items") != (1 if i == 1 else None)
                or set(node.get("arguments") or {}) - ({"frozen_scope"} if not i else set())):
            return False
    return True


def confirmed_read(nodes: list[dict[str, Any]], site_id: str, origin: str) -> bool:
    """Accept only the compiler's fixed read sequence on one pinned, approved page."""
    if origin not in PAGES or len(nodes) != 3:
        return False
    for i, kind in enumerate(("navigate", "extract", "verify")):
        node = nodes[i]
        args = node.get("arguments") or {}
        if (node.get("kind") != kind or node.get("site_id") != site_id or node.get("risk_hint") != "read"
                or node.get("depends_on") != ([nodes[i - 1].get("key")] if i else [])
                or set(args) != ({"adapter", "frozen_scope"} if i == 0 else {"adapter"} if i == 1 else {"method"})):
            return False
    scope = nodes[0]["arguments"]["frozen_scope"]
    return (scope.get("site_ids") == [site_id] and scope.get("site_origins") == {site_id: origin}
            and not scope.get("inputs"))


def permitted(method: str, url: str, kind: str, origin: str = ORIGIN) -> bool:
    if origin not in PAGES:
        return False
    if origin == ORIGIN and method == "HEAD" and url == PAGE and kind == "fetch":
        return True
    if method != "GET":
        return False
    if kind == "document":
        return url == PAGES[origin]
    if kind in {"script", "stylesheet"}:
        return bool(re.fullmatch(re.escape(origin) + r"/assets/[\w-]+\.(js|css)", url))
    return False


async def read_page(seconds: int, origin: str = ORIGIN) -> FixtureResult:
    if origin not in PAGES:
        raise FixtureBrowserError("Page is outside the approved read scope.")
    target = PAGES[origin]
    from playwright.async_api import Error, Route, async_playwright

    async def restrict(route: Route) -> None:
        req = route.request
        if req.redirected_from or not permitted(req.method, req.url, req.resource_type, origin):
            await route.abort()
        else:
            res = await route.fetch(max_redirects=0, timeout=10000)
            if 300 <= res.status < 400:
                await route.abort()
            else:
                await route.fulfill(response=res)

    try:
        async with asyncio.timeout(seconds), async_playwright() as pw:
            browser = await pw.chromium.launch(
                headless=True, args=["--disable-dev-shm-usage", "--disable-gpu"],
                env={k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "SYSTEMROOT", "TEMP", "TMP") if k in os.environ},
            )
            try:
                context = await browser.new_context(service_workers="block", accept_downloads=False)
                await context.route("**/*", restrict)
                await context.route_web_socket("**/*", lambda ws: ws.close())
                page = await context.new_page()
                response = await page.goto(target, wait_until="domcontentloaded")
                if origin == ORIGIN:
                    await page.get_by_role("heading", name="Sign in to Z-Operator", exact=True).wait_for()
                else:
                    await page.locator("h1:visible,h2:visible,h3:visible").first.wait_for()
                title = await page.title()
                headings = await page.locator("h1:visible,h2:visible,h3:visible").all_inner_texts()
                urls = await page.locator("a[href]:visible").evaluate_all("els => els.map(a => a.href)")
                links = list(dict.fromkeys(origin + urlsplit(url).path for url in urls if url.startswith(origin + "/")))
                if not response or not response.ok or page.url != target or not title or not headings or not links:
                    raise FixtureBrowserError("Required public page evidence missing.")
                values: dict[str, str | int | float | bool | None] = {
                    "title": title[:200],
                    "headings": " | ".join(headings)[:500],
                    "links": " | ".join(links)[:500],
                }
                row = SyntheticRecord("public-login" if origin == ORIGIN else "transit-home", values, [], "pass", target, "title, headings, a[href]")
                return FixtureResult([row], 1, ["Signed-out public page only. No account was accessed."], None)
            finally:
                await browser.close()
    except (Error, TimeoutError) as exc:
        raise FixtureBrowserError("Public page could not be verified within the browser lease.") from exc
