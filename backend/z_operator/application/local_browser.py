"""R1 Chromium adapter for the repository's isolated synthetic CRM only."""
from __future__ import annotations

import asyncio
import os
import secrets
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from z_operator.worker.synthetic_crm import SyntheticRecord

if TYPE_CHECKING:
    from playwright.async_api import Route, WebSocketRoute

ADAPTER_ID = "local_playwright_crm_v1"
PILOT_ORIGIN = "https://pilot-crm.example.com"
FIXTURE_ROOT = Path(__file__).resolve().parents[3] / "fixtures" / "browser_sites" / "synthetic-crm"
PAGE_PATHS = ("/index.html", "/page-2.html", "/page-3.html")
READABLE_FIELDS = ("enquiry_id", "customer", "status", "amount")


class FixtureBrowserError(RuntimeError):
    """A bounded fixture session could not produce trustworthy output."""


@dataclass(frozen=True)
class FixtureScope:
    port: int
    max_pages: int
    max_items: int
    allowed_paths: tuple[str, ...]
    fields: tuple[str, ...] = READABLE_FIELDS
    status_filter: str | None = None
    capture: bool = False
    timeout_seconds: int = 20
    field_types: tuple[tuple[str, str], ...] = (("amount", "decimal"),)
    hosted: bool = False
    public_origin: str = ""

    @property
    def origin(self) -> str:
        return PILOT_ORIGIN if self.hosted else f"http://127.0.0.1:{self.port}"


@dataclass(frozen=True)
class FixtureResult:
    records: list[SyntheticRecord]
    expected_count: int | None
    limitations: list[str]
    screenshot: bytes | None


def _fixture_path_allowed(path: str, allowed_paths: tuple[str, ...]) -> bool:
    return any(path == allowed or path.startswith(allowed.rstrip("/") + "/") for allowed in allowed_paths)


def allow_fixture_request(scope: FixtureScope, url: str, method: str) -> bool:
    """Match the complete origin and exact packaged document path."""
    parts = urlsplit(url)
    return (
        method == "GET"
        and f"{parts.scheme}://{parts.netloc}" == scope.origin
        and not parts.query
        and not parts.fragment
        and parts.path in PAGE_PATHS
        and _fixture_path_allowed(parts.path, scope.allowed_paths)
    )


def _typed_cell(value: str | None, field_type: str) -> str | int | None:
    if value is None or field_type == "string":
        return value
    if field_type not in {"decimal", "integer"}:
        return None
    try:
        number = Decimal(value)
    except InvalidOperation:
        return None
    if not number.is_finite() or abs(number) > Decimal("99999999999999.999999"):
        return None
    if field_type == "integer":
        return int(number) if number == number.to_integral_value() else None
    return format(number, "f")


class _ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


@contextmanager
def _serve_fixture(port: int, session: str) -> Iterator[None]:
    pages = {path: (FIXTURE_ROOT / path[1:]).read_bytes() for path in PAGE_PATHS}

    class FixtureHandler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.headers.get("Cookie") != f"r1_fixture={session}":
                self.send_error(401)
                return
            page = pages.get(self.path)
            if page is None:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)

        def log_message(self, format: str, *args: object) -> None:
            pass

    with _ReusableThreadingHTTPServer(("127.0.0.1", port), FixtureHandler) as server:
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        worker.start()
        try:
            yield
        finally:
            server.shutdown()
            worker.join(timeout=3.0)


async def extract_fixture(scope: FixtureScope, *, headed: bool = False) -> FixtureResult:
    """Collect allowed rows with a fresh Chromium context and finite lifetime."""
    from playwright.async_api import Error, async_playwright

    if (not scope.hosted and not 1 <= scope.port <= 65535) or min(scope.max_pages, scope.max_items, scope.timeout_seconds) <= 0:
        raise FixtureBrowserError("Invalid local fixture scope.")
    records: list[SyntheticRecord] = []
    limitations = ["Extracted from the synthetic CRM through isolated local Chromium."]
    if scope.hosted:
        limitations = ["Hosted Chromium read the packaged synthetic CRM only. No external site was contacted."]
    screenshot: bytes | None = None
    session = secrets.token_urlsafe(24)
    seen_items: set[str] = set()
    matching_items = 0
    complete = True
    field_types = dict(scope.field_types)
    budget_seconds = max(2, min(40, scope.timeout_seconds))
    action_timeout_ms = max(5000, min(20000, int(budget_seconds * 600)))
    try:
        with nullcontext() if scope.hosted else _serve_fixture(scope.port, session):
            async with asyncio.timeout(budget_seconds):
                async with async_playwright() as playwright:
                    browser = await playwright.chromium.launch(
                        headless=not headed,
                        env={k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "SYSTEMROOT", "TEMP", "TMP")
                             if k in os.environ} if scope.hosted else None,
                        args=[
                            "--disable-gpu",
                            "--disable-dev-shm-usage",
                            "--no-first-run",
                            "--no-default-browser-check",
                        ],
                    )
                    context = None
                    page = None
                    try:
                        context = await browser.new_context(
                            service_workers="block", accept_downloads=False, java_script_enabled=False,
                        )

                        async def restrict_request(route: Route) -> None:
                            if not allow_fixture_request(scope, route.request.url, route.request.method):
                                await route.abort("blockedbyclient")
                            elif scope.hosted:
                                # The reserved origin identifies packaged pages only. Never resolve it over the network.
                                path = urlsplit(route.request.url).path
                                await route.fulfill(
                                    body=(FIXTURE_ROOT / path[1:]).read_bytes(), content_type="text/html; charset=utf-8",
                                    headers={"Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'"},
                                )
                            else:
                                await route.continue_()

                        async def reject_socket(socket: WebSocketRoute) -> None:
                            await socket.close(code=1008, reason="Fixture scope")

                        await context.route("**/*", restrict_request)
                        await context.route_web_socket("**/*", reject_socket)
                        if not scope.hosted:
                            await context.add_cookies([{
                                "name": "r1_fixture", "value": session, "url": scope.origin,
                                "httpOnly": True, "sameSite": "Strict",
                            }])
                        page = await context.new_page()
                        page.set_default_timeout(action_timeout_ms)
                        for index, path in enumerate(PAGE_PATHS):
                            if index >= scope.max_pages or not _fixture_path_allowed(path, scope.allowed_paths):
                                complete = False
                                break
                            response = await page.goto(scope.origin + path, wait_until="domcontentloaded")
                            if response is None or response.status != 200 or page.url != scope.origin + path:
                                complete = False
                                break
                            table = page.get_by_role("table")
                            rows = await table.locator("tbody tr").all()
                            if scope.capture and screenshot is None:
                                screenshot = await table.screenshot(type="png")
                            for index_in_page, row in enumerate(rows, start=1):
                                cells = await row.get_by_role("cell").all_inner_texts()
                                if len(cells) != len(READABLE_FIELDS):
                                    complete = False
                                    continue
                                values = {key: value.strip() or None for key, value in zip(READABLE_FIELDS, cells, strict=True)}
                                record_id = values["enquiry_id"]
                                status = values["status"]
                                if not record_id or record_id in seen_items or status is None:
                                    complete = False
                                    continue
                                seen_items.add(record_id)
                                values["status"] = status.lower()
                                if scope.status_filter and values["status"] != scope.status_filter.lower():
                                    continue
                                matching_items += 1
                                if len(records) >= scope.max_items:
                                    continue
                                selected = {key: _typed_cell(values.get(key), field_types.get(key, "string")) for key in scope.fields}
                                missing = [key for key, value in selected.items() if value is None]
                                records.append(SyntheticRecord(
                                    item_key=record_id, values=dict(selected), missing_fields=missing,
                                    verification="unknown" if missing else "pass", page_ref=path,
                                    locator_hint=f"table tbody tr:nth-child({index_in_page})",
                                ))
                    finally:
                        if page is not None:
                            try:
                                await page.close()
                            except Error:
                                pass
                        if context is not None:
                            try:
                                await context.close()
                            except Error:
                                pass
                        await browser.close()
                # Let Windows ProactorEventLoop drain subprocess pipe transport callbacks cleanly
                await asyncio.sleep(0.05)
    except (Error, OSError, TimeoutError) as exc:
        raise FixtureBrowserError(
            f"The isolated Chromium fixture could not complete within its limits ({type(exc).__name__})."
        ) from exc
    if not complete:
        limitations.append("One or more fixture pages or rows were outside verified coverage.")
    if matching_items > len(records):
        limitations.append("The configured item limit truncated results.")
    return FixtureResult(records, matching_items if complete else None, limitations, screenshot)
