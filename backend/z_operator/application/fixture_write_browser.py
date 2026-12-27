"""One controlled R1 form mutation, restricted to an owned loopback fixture."""
from __future__ import annotations

import asyncio
import secrets
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from typing import TYPE_CHECKING, Literal
from urllib.parse import parse_qs

from z_operator.application.local_browser import FixtureBrowserError

if TYPE_CHECKING:
    from playwright.async_api import Route, WebSocketRoute

PAGE = "/fixture-status"
FIXTURE_CANDIDATE = "ENQ-101/status"
FixtureStatus = Literal["pending", "contacted", "archived"]


class FixtureConflictError(FixtureBrowserError):
    """Raised when the synthetic fixture was externally mutated before guarded compensation."""

    def __init__(self, observed: str) -> None:
        super().__init__(f"External fixture conflict: observed '{observed}'.")
        self.observed = observed


def fixture_status(path: Path) -> FixtureStatus:
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.execute("CREATE TABLE IF NOT EXISTS fixture (id INTEGER PRIMARY KEY, status TEXT NOT NULL)")
        conn.execute("INSERT OR IGNORE INTO fixture VALUES (1, 'pending')")
        status = conn.execute("SELECT status FROM fixture WHERE id = 1").fetchone()[0]
        if status == "pending":
            return "pending"
        if status == "contacted":
            return "contacted"
        if status == "archived":
            return "archived"
        raise FixtureBrowserError("Unrecognized synthetic CRM state.")


class _ReusableStatusHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


@contextmanager
def _serve_status_fixture(
    port: int,
    path: Path,
    nonce: str,
    *,
    allow_write: bool,
    apply_authorized: Callable[[Callable[[], bool]], bool] | None,
    expected_before: FixtureStatus = "pending",
    target_after: FixtureStatus = "contacted",
) -> Iterator[None]:
    class StatusHandler(BaseHTTPRequestHandler):
        def _authorized(self) -> bool:
            if self.path != PAGE or self.headers.get("Cookie") != f"r1_status={nonce}":
                self.send_error(403)
                return False
            return True

        def do_GET(self) -> None:
            if not self._authorized():
                return
            status = fixture_status(path)
            page = (
                '<!doctype html><html lang="en"><meta charset="utf-8"><title>R1 fixture</title>'
                '<h1>Synthetic enquiry ENQ-101</h1>'
                f'<p>Current status <output id="status">{status}</output></p>'
                f'<form method="post" action="{PAGE}"><label for="after">New status</label>'
                '<select id="after" name="after"><option value="pending">Pending</option>'
                '<option value="contacted">Contacted</option></select>'
                '<button type="submit">Apply status</button></form></html>'
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Security-Policy", "default-src 'none'; form-action 'self'; base-uri 'none'")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)

        def do_POST(self) -> None:
            if not self._authorized():
                return
            length = self.headers.get("Content-Length", "0")
            if not allow_write or apply_authorized is None or not length.isdecimal() or len(length) > 3 or int(length) > 100:
                self.send_error(403)
                return
            if parse_qs(self.rfile.read(int(length)).decode("ascii", errors="replace")) != {"after": [target_after]}:
                self.send_error(400)
                return

            def compare_and_set() -> bool:
                with closing(sqlite3.connect(path)) as conn, conn:
                    return (
                        conn.execute(
                            "UPDATE fixture SET status = ? WHERE id = 1 AND status = ?",
                            (target_after, expected_before),
                        ).rowcount
                        == 1
                    )

            if not apply_authorized(compare_and_set):
                self.send_error(409)
                return
            self.send_response(303)
            self.send_header("Location", PAGE)
            self.end_headers()

        def log_message(self, format: str, *args: object) -> None:
            pass

    with _ReusableStatusHTTPServer(("127.0.0.1", port), StatusHandler) as server:
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        worker.start()
        try:
            yield
        finally:
            server.shutdown()
            worker.join(timeout=3.0)


_CHROMIUM_LAUNCH_ARGS = [
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
]


async def browser_fixture_status(
    port: int, path: Path, *, submit: bool, budget: int, apply_authorized: Callable[[Callable[[], bool]], bool] | None = None,
) -> FixtureStatus:
    """Observe or apply the single typed status change through actual Chromium navigation."""
    from playwright.async_api import Error, async_playwright

    origin = f"http://127.0.0.1:{port}"
    url = origin + PAGE
    nonce = secrets.token_urlsafe(24)
    sent = False
    budget_seconds = max(2, min(40, budget))
    action_timeout_ms = max(5000, min(20000, int(budget_seconds * 650)))
    try:
        with _serve_status_fixture(port, path, nonce, allow_write=submit, apply_authorized=apply_authorized):
            async with asyncio.timeout(budget_seconds):
                async with async_playwright() as playwright:
                    browser = await playwright.chromium.launch(args=_CHROMIUM_LAUNCH_ARGS)
                    context = None
                    page = None
                    result_status: FixtureStatus
                    try:
                        context = await browser.new_context(
                            service_workers="block", accept_downloads=False, java_script_enabled=False,
                        )

                        async def restrict_request(route: Route) -> None:
                            nonlocal sent
                            if route.request.url == url and route.request.method == "GET":
                                await route.continue_()
                            elif route.request.url == url and route.request.method == "POST" and submit and not sent:
                                sent = True
                                await route.continue_()
                            else:
                                await route.abort("blockedbyclient")

                        async def reject_socket(socket: WebSocketRoute) -> None:
                            await socket.close(code=1008, reason="Fixture scope")

                        await context.route("**/*", restrict_request)
                        await context.route_web_socket("**/*", reject_socket)
                        await context.add_cookies([{
                            "name": "r1_status", "value": nonce, "url": origin, "httpOnly": True, "sameSite": "Strict",
                        }])
                        page = await context.new_page()
                        page.set_default_timeout(action_timeout_ms)
                        response = await page.goto(url, wait_until="domcontentloaded")
                        if response is None or response.status != 200:
                            raise FixtureBrowserError("Synthetic status fixture was unavailable.")
                        status = await page.locator("output#status").inner_text()
                        if submit:
                            if status != "pending":
                                raise FixtureBrowserError("Synthetic status changed before submission.")
                            await page.get_by_label("New status").select_option("contacted")
                            await page.get_by_role("button", name="Apply status").click()
                            response = await page.goto(url, wait_until="domcontentloaded")
                            if not sent or response is None or response.status != 200:
                                raise FixtureBrowserError("Synthetic write could not be verified.")
                            status = await page.locator("output#status").inner_text()
                        if status == "pending":
                            result_status = "pending"
                        elif status == "contacted":
                            result_status = "contacted"
                        elif status == "archived":
                            result_status = "archived"
                        else:
                            raise FixtureBrowserError("Synthetic status was unrecognized.")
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
                await asyncio.sleep(0.05)
                return result_status
    except (Error, OSError, TimeoutError) as exc:
        raise FixtureBrowserError(f"Chromium status fixture failed ({type(exc).__name__}).") from exc


async def browser_fixture_compensate(port: int, path: Path, *, budget: int) -> FixtureStatus:
    """R3 guarded Chromium compensation (`contacted -> pending`): detects external conflict and aborts with zero writes."""
    from playwright.async_api import Error, async_playwright

    origin = f"http://127.0.0.1:{port}"
    url = origin + PAGE
    nonce = secrets.token_urlsafe(24)
    sent = False
    budget_seconds = max(2, min(40, budget))
    action_timeout_ms = max(5000, min(20000, int(budget_seconds * 650)))
    try:
        with _serve_status_fixture(
            port,
            path,
            nonce,
            allow_write=True,
            apply_authorized=lambda fn: fn(),
            expected_before="contacted",
            target_after="pending",
        ):
            async with asyncio.timeout(budget_seconds):
                async with async_playwright() as playwright:
                    browser = await playwright.chromium.launch(args=_CHROMIUM_LAUNCH_ARGS)
                    context = None
                    page = None
                    try:
                        context = await browser.new_context(
                            service_workers="block", accept_downloads=False, java_script_enabled=False,
                        )

                        async def restrict_request(route: Route) -> None:
                            nonlocal sent
                            if route.request.url == url and route.request.method == "GET":
                                await route.continue_()
                            elif route.request.url == url and route.request.method == "POST" and not sent:
                                sent = True
                                await route.continue_()
                            else:
                                await route.abort("blockedbyclient")

                        async def reject_socket(socket: WebSocketRoute) -> None:
                            await socket.close(code=1008, reason="Fixture scope")

                        await context.route("**/*", restrict_request)
                        await context.route_web_socket("**/*", reject_socket)
                        await context.add_cookies([{
                            "name": "r1_status", "value": nonce, "url": origin, "httpOnly": True, "sameSite": "Strict",
                        }])
                        page = await context.new_page()
                        page.set_default_timeout(action_timeout_ms)
                        response = await page.goto(url, wait_until="domcontentloaded")
                        if response is None or response.status != 200:
                            raise FixtureBrowserError("Synthetic status fixture was unavailable.")
                        observed = await page.locator("output#status").inner_text()
                        if observed != "contacted":
                            raise FixtureConflictError(observed)
                        await page.get_by_label("New status").select_option("pending")
                        await page.get_by_role("button", name="Apply status").click()
                        response = await page.goto(url, wait_until="domcontentloaded")
                        if not sent or response is None or response.status != 200:
                            raise FixtureBrowserError("Compensation could not be verified.")
                        after = await page.locator("output#status").inner_text()
                        if after != "pending":
                            raise FixtureBrowserError(f"Expected 'pending' after compensation, observed '{after}'.")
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
                await asyncio.sleep(0.05)
                return "pending"
    except FixtureConflictError:
        raise
    except (Error, OSError, TimeoutError) as exc:
        raise FixtureBrowserError(f"Chromium compensation fixture failed ({type(exc).__name__}).") from exc
