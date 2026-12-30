"""Integration with isolated PostgreSQL and stubbed outbound services."""
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from z_operator.application import public_page
from z_operator.application.local_browser import FixtureResult
from z_operator.application.model_router import GroqPlanner, ProviderUnavailableError
from z_operator.config import Settings, get_settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine
from z_operator.worker.synthetic_crm import SyntheticRecord

from test_b3_ai_orchestration import _setup_b3_workspace


def test_transit_boundary() -> None:
    url = public_page.TRANSIT
    assert public_page.permitted("GET", url + "/", "document", url)
    for method, target, kind in [
        ("POST", url + "/", "document"), ("GET", url + "/plan", "document"),
        ("GET", url + "/assets/script.js?token=x", "script"), ("GET", public_page.PAGE, "document"),
        ("GET", url + "/api", "fetch"),
    ]:
        assert not public_page.permitted(method, target, kind, url)
    with pytest.raises(ProviderUnavailableError):
        GroqPlanner("").invoke(model_key=GroqPlanner.model, prompt="Test", modality="plan")


def test_public_planning(
    test_settings: Settings,
    db_registry: DatabaseRegistry,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    with TestClient(create_app(test_settings), base_url="http://127.0.0.1:8000") as client:
        ws, csrf, _, _ = _setup_b3_workspace(client)
        for name, value in dict(zo_allow_synthetic_adapters=False, zo_allow_live_providers=True,
                                zo_groq_api_key=SecretStr("test-only"), zo_allow_cloud_runner=True,
                                zo_plane="cloud", zo_allowed_origins=public_page.ORIGIN).items():
            monkeypatch.setattr(settings, name, value)
        assert public_page.enabled(settings)
        calls: list[str] = []

        def respond(url: str, **kw: Any) -> httpx.Response:
            assert url == "https://api.groq.com/openai/v1/chat/completions"
            assert kw["follow_redirects"] is False
            assert kw["json"]["model"] == "openai/gpt-oss-20b"
            assert kw["json"]["reasoning_effort"] == "low"
            calls.append(str(kw["json"]["model"]))
            steps = [{"kind": k, "key": k, "title": k} for k in ("navigate", "extract", "verify")]
            return httpx.Response(200, request=httpx.Request("POST", url), json={
                "model": GroqPlanner.model, "usage": {"prompt_tokens": 12, "completion_tokens": 32},
                "choices": [{"message": {"content": json.dumps({"steps": steps, "needs_clarification": False})}}],
            })

        async def read(seconds: int, origin: str = public_page.ORIGIN) -> FixtureResult:
            assert origin == public_page.TRANSIT
            item = SyntheticRecord("page", {"title": "Example", "headings": "Sample", "links": origin + "/"},
                                   [], "pass", origin + "/", "title, headings, a[href]")
            return FixtureResult([item], 1, [], None)

        monkeypatch.setattr(httpx, "post", respond)
        monkeypatch.setattr(public_page, "read_page", read)
        worker = WorkerEngine(db_registry, allow_synthetic_adapters=False)
        base = f"/api/v1/workspaces/{ws}"

        def post(path: str, data: dict[str, Any]) -> dict[str, Any]:
            res = client.post(base + path, json=data, headers={"X-CSRF-Token": csrf, "If-Match": '"1"',
                                                               "Idempotency-Key": f"read-{uuid4()}"})
            assert res.is_success, res.text
            return dict(res.json())

        def process(result: dict[str, Any]) -> str:
            worker.drain()
            op = client.get(base + "/operations/" + str(result["operation_id"])).json()
            assert op["status"] == "complete", op
            return str(op["result_resource_id"])

        client.get(base + "/providers")
        enabled = client.put(base + "/providers/groq", headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
                             json={"enabled": True, "allowed_classes": ["public"], "quota_config": {"daily_requests": "20"}})
        assert enabled.is_success, enabled.text
        process(post("/providers/groq/verify", {}))
        site = post("/sites", {"origin": public_page.TRANSIT, "label": "Transit",
                              "capabilities": ["navigate", "observe", "read", "extract"],
                              "restrictions": {"max_pages": 1, "allow_frames": False, "allowed_paths": ["/"]}})
        fields = [{"key": k, "label": k, "type": "string", "required": True} for k in public_page.FIELDS]
        task = post("/tasks", {"title": "Homepage", "goal": "Read title, headings and links",
                               "privacy": "public", "browser_mode": "cloud", "inference_mode": "auto",
                               "site_ids": [site["id"]], "inputs": [], "output_spec": {"fields": fields, "format": "csv"}})
        path = "/tasks/" + task["id"]
        pid = process(post(path + "/plan", {"expected_intent_revision": "1"}))
        assert calls == [GroqPlanner.model] * 2
        plan_path = path + "/plans/" + pid
        digest = client.get(base + plan_path).json()["digest"]
        post(plan_path + "/confirm", {"digest": digest, "decision": "confirm"})
        run = post("/runs", {"task_id": task["id"], "plan_id": pid, "plan_digest": digest, "kind": "real",
                             "deadline": (datetime.now(UTC) + timedelta(minutes=10)).isoformat()})
        worker.drain()
        snap = client.get(base + "/runs/" + run["id"]).json()
        assert snap["run"]["status"] == "completed", snap["run"].get("result_summary")
        assert snap["counts"]["verified_count"] == 1
        dataset, = client.get(base + "/datasets").json()["items"]
        rows = client.get(base + "/datasets/" + dataset["id"] + "/rows").json()["items"]
        assert rows[0]["source_ref"]["origin"] == public_page.TRANSIT
        req = post("/runs/" + run["id"] + "/reports",
                   {"dataset_id": dataset["id"], "format": "csv", "parameters": {"format": "csv", "fields": []}})
        worker.drain()
        content = client.get(base + "/reports/" + req["resource_id"] + "/download")
        assert content.status_code == 200 and b"Example" in content.content


@pytest.mark.parametrize("custom_page", [False, True])
def test_transit_schedule(
    custom_page: bool,
    test_settings: Settings,
    db_registry: DatabaseRegistry,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import os
    from uuid import UUID

    from sqlalchemy import text
    from z_operator.application.scheduling_monitoring import claim_due_goal_check_and_enqueue_run, claim_due_schedule_occurrences

    from test_b6_scheduling_monitoring import _setup_b6_workspace

    client, ws, csrf, _, _, _, version = _setup_b6_workspace(create_app(test_settings), transit=True, custom_page=custom_page)
    settings = get_settings()
    for name, value in dict(zo_allow_synthetic_adapters=False, zo_allow_cloud_runner=True,
                            zo_plane="cloud", zo_allowed_origins=public_page.ORIGIN).items():
        monkeypatch.setattr(settings, name, value)
    live = not custom_page and os.getenv("ZO_TRANSIT_LIVE_READ") == "true"
    if custom_page:
        async def html(origin: str, path: str) -> bytes:
            assert (origin, path) == ("https://news.example.org", "/news")
            return b"<title>Example News</title><script>document.title='Changed'</script>"
        monkeypatch.setattr(public_page.approved_html, "fetch_html", html)
    elif not live:
        async def read(seconds: int, origin: str = public_page.ORIGIN) -> FixtureResult:
            assert origin == public_page.TRANSIT
            item = SyntheticRecord("page", {"title": "Example", "headings": "Sample", "links": origin + "/"},
                                   [], "pass", origin + "/", "title, headings, a[href]")
            return FixtureResult([item], 1, [], None)
        monkeypatch.setattr(public_page, "read_page", read)
    base = f"/api/v1/workspaces/{ws}"
    with client:
        def post(path: str, data: dict[str, Any]) -> dict[str, Any]:
            res = client.post(base + path, json=data, headers={"X-CSRF-Token": csrf, "If-Match": '"1"',
                                                               "Idempotency-Key": f"transit-{uuid4()}"})
            assert res.is_success, res.text
            return dict(res.json())

        sched = post("/schedules", {"workflow_version_id": version, "name": "Transit check", "trigger_type": "cron",
                                    "expression": "*/15 * * * *", "timezone": "UTC", "max_runs": 1})
        path = "/schedules/" + sched["id"]
        post(path + "/test-trigger", {"dry_run": True})
        assert client.patch(base + path, headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
                            json={"enabled": True}).is_success
        with db_registry.worker_tx(workspace_id=UUID(ws)) as conn:
            conn.execute(text("UPDATE zo.schedules SET next_due_at=now() WHERE workspace_id=:ws AND id=:sid"),
                         {"ws": ws, "sid": sched["id"]})
            due = conn.execute(text("SELECT now()")).scalar_one()
            occurrence, = claim_due_schedule_occurrences(conn, workspace_id=UUID(ws), now_utc=due)
            assert occurrence["status"] == "dispatched", occurrence
        worker = WorkerEngine(db_registry, allow_synthetic_adapters=False)
        worker.drain()
        dataset, = client.get(base + "/datasets").json()["items"]
        rows = client.get(base + "/datasets/" + dataset["id"] + "/rows").json()["items"]
        assert rows[0]["source_ref"]["origin"] == ("https://news.example.org" if custom_page else public_page.TRANSIT)
        if custom_page:
            assert rows[0]["values"] == {"title": "Example News"}
        report = post("/runs/" + dataset["run_id"] + "/reports",
                      {"dataset_id": dataset["id"], "format": "csv", "parameters": {"format": "csv", "fields": []}})
        worker.drain()
        download = client.get(base + "/reports/" + report["resource_id"] + "/download")
        assert download.status_code == 200
        assert (b"ZTransit" if live else b"Example") in download.content
        if live:
            assert b"Chennai" in download.content and b"/routes" in download.content

        goal = post("/goals", {"workflow_version_id": version, "name": "Verify transit title",
                               "condition_spec": {"field": "title", "op": "contains", "value": "ZTransit" if live else "Example"},
                               "interval_seconds": 300, "max_checks": 1,
                               "deadline": (datetime.now(UTC) + timedelta(hours=1)).isoformat()})
        with db_registry.worker_tx(workspace_id=UUID(ws)) as conn:
            conn.execute(text("UPDATE zo.goal_monitors SET next_check_at=now() WHERE workspace_id=:ws AND id=:gid"),
                         {"ws": ws, "gid": goal["id"]})
            check = claim_due_goal_check_and_enqueue_run(
                conn, workspace_id=UUID(ws), goal_id=UUID(goal["id"]),
                now_utc=conn.execute(text("SELECT now()")).scalar_one(),
            )
            assert check["claimed"], check
        worker.drain()
        measured = client.get(base + "/goals/" + goal["id"]).json()
        assert measured["status"] == "met" and measured["checks_done"] == 1, measured


@pytest.mark.parametrize("url", ["http://example.com", "https://127.0.0.1", "https://localhost", "https://a@site.com", "https://a.org:8080"])
def test_invalid_monitor_origin(url: str) -> None:
    assert public_page.approved_path(url, ["/"]) is None


@pytest.mark.parametrize("path", ["//other.example", "/../home", "/a%2Fb", "/a?q=1", "/a#section"])
def test_invalid_monitor_path(path: str) -> None:
    assert public_page.approved_path("https://news.example.org", [path]) is None


async def test_approved_document(monkeypatch: pytest.MonkeyPatch) -> None:
    async def html(origin: str, path: str) -> bytes:
        return (b'<meta name="description" content="Updates"><h1>Latest</h1><p>New post</p>'
                b'<a href="/info?secret=123">Local</a><a href="https://other.example/">Other</a>')

    monkeypatch.setattr(public_page.approved_html, "fetch_html", html)
    result = await public_page.read_page(20, "https://news.example.org", path="/news",
                                         fields=("description", "paragraphs", "links", "headings"))
    assert result.records[0].values == {"description": "Updates", "paragraphs": "New post",
                                        "links": "https://news.example.org/info", "headings": "Latest"}


async def test_dns_and_pinned_request(monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio

    addresses = ["93.184.216.34", "127.0.0.1"]

    async def resolve(*args: Any, **kwargs: Any) -> list[Any]:
        return [(2, 1, 6, "", (ip, 443)) for ip in addresses]

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
    with pytest.raises(public_page.FixtureBrowserError, match="network scope"):
        await public_page.approved_html.fetch_html("https://news.example.org", "/news")
    addresses.pop()

    async def fake_send(self: httpx.AsyncClient, request: httpx.Request, **kwargs: Any) -> httpx.Response:
        assert str(request.url) == "https://93.184.216.34/news"
        assert request.extensions["sni_hostname"] == request.headers["host"] == "news.example.org"
        assert request.method == "GET" and "cookie" not in request.headers
        return httpx.Response(302, headers={"Location": "https://redirect.example/"}, request=request)

    monkeypatch.setattr(httpx.AsyncClient, "send", fake_send)
    with pytest.raises(public_page.FixtureBrowserError, match="Redirects"):
        await public_page.approved_html.fetch_html("https://news.example.org", "/news")
