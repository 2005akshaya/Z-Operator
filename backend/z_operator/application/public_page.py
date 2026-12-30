"""Approved page monitors. No credentials or model calls."""
from __future__ import annotations

import asyncio
import os
import re
from typing import Any
from urllib.parse import urlsplit

import httpx

from z_operator.application import approved_html
from z_operator.application.local_browser import FixtureBrowserError, FixtureResult
from z_operator.config import Settings
from z_operator.worker.synthetic_crm import SyntheticRecord

ORIGIN = "https://z-operator-pilot-c9bh.onrender.com"
PAGE = ORIGIN + "/auth/login"
TRANSIT = "https://ztransit-chennai.vercel.app"
PAGES = {ORIGIN: PAGE, TRANSIT: TRANSIT + "/"}
FIELDS = ["title", "headings", "links"]
PAGE_FIELDS = [*FIELDS, "description", "paragraphs"]


def enabled(settings: Settings) -> bool:
    return (settings.zo_plane == "cloud" and settings.zo_free_only and settings.zo_allow_cloud_runner
            and not settings.zo_allow_synthetic_adapters and settings.allowed_origins_set == {ORIGIN}
            and settings.zo_cloud_browser_provider == "none")


def approved_path(origin: str, paths: list[str]) -> str | None:
    if origin in PAGES:
        path = urlsplit(PAGES[origin]).path
        return path if path in paths or "/" in paths else None
    if len(paths) == 1 and approved_html.valid_origin(origin) and approved_html.valid_path(paths[0]):
        return paths[0]
    return None


def matches(nodes: list[dict[str, Any]], site_id: str) -> bool:
    if len(nodes) != 3 or not all(isinstance(n, dict) for n in nodes):
        return False
    origin = nodes[0].get("site_origin")
    fields = nodes[1].get("fields")
    if (not isinstance(origin, str) or not approved_html.valid_origin(origin)
            or not isinstance(fields, list) or not fields or any(k not in PAGE_FIELDS for k in fields)
            or len(set(fields)) != len(fields)):
        return False
    for i, kind in enumerate(("navigate", "extract", "verify")):
        node = nodes[i]
        if (node.get("kind") != kind or node.get("site_id") != site_id or node.get("site_origin") != origin
                or node.get("branches") or node.get("output_format") or node.get("risk") != "read"
                or node.get("condition_expr") or node.get("wait_seconds")
                or node.get("depends_on") != ([nodes[i-1].get("key")] if i else [])
                or node.get("fields") != (fields if i else [])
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


async def read_page(seconds: int, origin: str = ORIGIN, *, path: str = "/", fields: tuple[str, ...] = tuple(FIELDS)) -> FixtureResult:
    static = origin not in PAGES
    if not fields or not set(fields).issubset(PAGE_FIELDS) or approved_path(origin, [path]) is None:
        raise FixtureBrowserError("Page is outside the approved read scope.")
    target = PAGES.get(origin, origin + path)
    document: bytes | None = None
    from playwright.async_api import Error, Route, async_playwright

    async def restrict(route: Route) -> None:
        req = route.request
        if static:
            if (req.method == "GET" and req.url == target and req.resource_type == "document"
                    and req.frame == page.main_frame and document is not None):
                await route.fulfill(body=document, content_type="text/html", headers={
                    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox",
                })
            else:
                await route.abort()
            return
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
            if static:
                document = await approved_html.fetch_html(origin, path)
            browser = await pw.chromium.launch(
                headless=True, args=(["--host-resolver-rules=MAP * ~NOTFOUND"] if static else []) + ["--disable-dev-shm-usage", "--disable-gpu"],
                env={k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "SYSTEMROOT", "TEMP", "TMP") if k in os.environ},
            )
            try:
                context = await browser.new_context(java_script_enabled=not static, service_workers="block", accept_downloads=False)
                await context.route("**/*", restrict)
                await context.route_web_socket("**/*", lambda ws: ws.close())
                page = await context.new_page()
                response = await page.goto(target, wait_until="domcontentloaded")
                if origin == ORIGIN:
                    await page.get_by_role("heading", name="Sign in to Z-Operator", exact=True).wait_for()
                elif not static and "headings" in fields:
                    await page.locator("h1:visible,h2:visible,h3:visible").first.wait_for()
                if not response or not response.ok or page.url != target:
                    raise FixtureBrowserError("Required public page evidence missing.")
                values: dict[str, str | int | float | bool | None] = {}
                if "title" in fields:
                    values["title"] = (await page.title())[:200]
                if "description" in fields:
                    meta = page.locator('meta[name="description"]').first
                    values["description"] = ((await meta.get_attribute("content") if await meta.count() else "") or "")[:500]
                for name, selector in (("headings", "h1:visible,h2:visible,h3:visible"), ("paragraphs", "p:visible")):
                    if name in fields:
                        text = await page.locator(selector).all_inner_texts()
                        values[name] = " | ".join(t.strip() for t in text if t.strip())[:500]
                if "links" in fields:
                    urls = await page.locator("a[href]:visible").evaluate_all("els => els.map(a => a.href)")
                    links = dict.fromkeys(origin + urlsplit(url).path for url in urls if url.startswith(origin + "/"))
                    values["links"] = " | ".join(links)[:500]
                if any(not str(values[key]).strip() for key in fields):
                    raise FixtureBrowserError("Selected fields missing. Check the public HTML or select fewer fields.")
                row = SyntheticRecord("public-login" if origin == ORIGIN else "transit-home" if origin == TRANSIT else "page",
                                      {key: values[key] for key in fields}, [], "pass", target, ", ".join(fields))
                return FixtureResult([row], 1, ["Signed-out public page only. No account was accessed."], None)
            finally:
                await browser.close()
    except (Error, TimeoutError, httpx.HTTPError, OSError) as exc:
        raise FixtureBrowserError("Public page could not be verified within the browser lease.") from exc
