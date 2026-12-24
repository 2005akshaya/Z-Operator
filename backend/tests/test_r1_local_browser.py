"""Isolated Chromium fixture and PostgreSQL runner acceptance tests."""
from __future__ import annotations

import asyncio
import io
import socket
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import text
from z_operator.application.local_browser import FixtureScope, allow_fixture_request, extract_fixture
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.infrastructure.storage import LocalArtifactStore
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine

from test_b2_core_operator import _setup_operator_workspace


@pytest.fixture
def loopback_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


def test_r1_request_policy_denies_writes_and_other_destinations() -> None:
    scope = FixtureScope(port=8765, max_pages=3, max_items=10, allowed_paths=("/",))
    assert allow_fixture_request(scope, f"{scope.origin}/index.html", "GET")
    for path, method in (
        (f"{scope.origin}/index.html", "POST"), (f"{scope.origin}/index.html?refresh=1", "GET"),
        (f"{scope.origin}/private", "GET"), ("http://127.0.0.1:8766/index.html", "GET"),
        ("https://example.invalid/index.html", "GET"),
    ):
        assert not allow_fixture_request(scope, path, method)


def test_r1_real_browser_fields_and_page_limit(loopback_port: int) -> None:
    pytest.importorskip("playwright.async_api")
    scope = FixtureScope(port=loopback_port, max_pages=3, max_items=10, allowed_paths=("/",), capture=True)
    result = asyncio.run(extract_fixture(scope))
    assert result.expected_count == 3
    assert [row.page_ref for row in result.records] == ["/index.html", "/page-2.html", "/page-3.html"]
    assert [tuple(row.values.values()) for row in result.records] == [
        ("ENQ-101", "Test Cedar", "pending", "125.00"),
        ("ENQ-102", "Test Juniper", "pending", None),
        ("ENQ-103", "Test Birch", "closed", "175.00"),
    ]
    assert result.records[1].missing_fields == ["amount"]
    assert result.screenshot and result.screenshot.startswith(b"\x89PNG\r\n\x1a\n")
    limited = asyncio.run(extract_fixture(FixtureScope(loopback_port, 1, 10, ("/",))))
    assert limited.expected_count is None
    assert len(limited.records) == 1
    assert limited.screenshot is None


def test_r1_api_worker_persists_browser_results_and_export(
    test_settings: Settings, db_registry: DatabaseRegistry, tmp_path: Path, loopback_port: int, monkeypatch: pytest.MonkeyPatch,
) -> None:
    pytest.importorskip("playwright.async_api")
    store = LocalArtifactStore(tmp_path)
    monkeypatch.setattr("z_operator.infrastructure.storage._store", store)
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, artifact_store=store)
    worker.local_fixture_port = loopback_port
    origin = f"http://127.0.0.1:{loopback_port}"
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        ws_id, csrf, site_id, _ = _setup_operator_workspace(client, origin=origin, screenshot=True)
        base = f"/api/v1/workspaces/{ws_id}"

        def submit(path: str, payload: dict[str, Any], **headers: str) -> dict[str, Any]:
            response = client.post(base + path, headers={
                "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4()), **headers,
            }, json=payload)
            assert response.is_success, response.json()
            data: dict[str, Any] = response.json()
            return data

        task = submit("/tasks", {
            "title": "R1 read-only CRM fixture",
            "goal": "Collect pending enquiries from the synthetic CRM and generate a report",
            "site_ids": [site_id],
            "output_spec": {"format": "xlsx", "filters": {"status": "pending"}},
        })
        operation = submit(f"/tasks/{task['id']}/plan", {"expected_intent_revision": task["revision"]},
                           **{"If-Match": f'"{task["revision"]}"'})
        assert worker.drain() >= 1
        plan_id = client.get(f"{base}/operations/{operation['operation_id']}").json()["result_resource_id"]
        plan = client.get(f"{base}/tasks/{task['id']}/plans/{plan_id}").json()
        submit(f"/tasks/{task['id']}/plans/{plan_id}/confirm", {"digest": plan["digest"], "decision": "confirm"},
               **{"If-Match": '"1"'})
        run = submit("/runs", {
            "task_id": task["id"], "plan_id": plan_id, "plan_digest": plan["digest"], "kind": "dry_run",
            "deadline": (datetime.now(UTC) + timedelta(minutes=3)).isoformat(),
        })
        assert worker.drain() >= 1
        snapshot = client.get(f"{base}/runs/{run['id']}").json()
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            job = conn.execute(text("SELECT status, payload->>'last_error' AS error FROM zo.jobs WHERE run_id = :run"),
                               {"run": run["id"]}).mappings().one()
            assert snapshot["run"]["status"] == "partial", (snapshot["run"], dict(job))
        assert snapshot["counts"]["observed_count"] == 2
        evidence = client.get(f"{base}/runs/{run['id']}/evidence").json()["items"]
        assert sum(point["kind"] == "playwright_dom_extract" for point in evidence) == 2
        assert sum(point["kind"] == "playwright_fixture_screenshot" for point in evidence) == 1
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            assert conn.execute(text("SELECT count(*) FROM zo.change_receipts WHERE run_id = :run"),
                                {"run": run["id"]}).scalar_one() == 0
        dataset = client.get(f"{base}/datasets").json()["items"][0]
        report = submit(f"/runs/{run['id']}/reports", {
            "dataset_id": dataset["id"], "format": "xlsx", "parameters": {"format": "xlsx", "fields": []},
        })
        assert worker.drain() >= 1
        download = client.get(f"{base}/reports/{report['resource_id']}/download")
        assert download.status_code == 200
        workbook = load_workbook(io.BytesIO(download.content), read_only=True)
        try:
            assert "ENQ-101" in repr(list(workbook["Extracted Data"].values))
        finally:
            workbook.close()
