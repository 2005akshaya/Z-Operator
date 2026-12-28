"""Synthetic Chromium submission through the existing plan and B4 approval APIs."""
from __future__ import annotations

import socket
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from z_operator.application.fixture_write_browser import fixture_status
from z_operator.config import Settings, get_settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.infrastructure.storage import LocalArtifactStore
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver, _create_planned_run


@pytest.mark.parametrize("stale_target", [False, True])
def test_pinned_workflow_exact_approval_controls_chromium_write(
    test_settings: Settings, db_registry: DatabaseRegistry, tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch, stale_target: bool,
) -> None:
    pytest.importorskip("playwright.async_api")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = int(listener.getsockname()[1])
    monkeypatch.setenv("ZO_R1_FIXTURE_PORT", str(port))
    monkeypatch.setattr(test_settings, "zo_r1_fixture_port", port)
    monkeypatch.setattr("z_operator.application.guarded_execution.get_settings", lambda: test_settings)
    monkeypatch.setattr("z_operator.worker.engine.get_settings", lambda: test_settings)
    get_settings.cache_clear()
    worker = WorkerEngine(db_registry, artifact_store=LocalArtifactStore(tmp_path / "artifacts"))
    worker.local_fixture_port = port
    app = create_app(test_settings)
    owner, approver, ws_id, csrf, reviewer_csrf, _, _, site_id, _ = _bootstrap_b4_workspace_with_approver(
        app, db_registry, origin=f"http://127.0.0.1:{port}", workflow_editor=True,
    )
    base = f"/api/v1/workspaces/{ws_id}"
    status_file = tmp_path / "fixture-state" / f"{ws_id}.sqlite"
    with owner, approver:
        wf = owner.post(f"{base}/workflows", headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                        json={"name": "Fixture single approved status change", "description": "ENQ-101"})
        assert wf.status_code == 201, wf.text
        versions = f"{base}/workflows/{wf.json()['id']}/versions"
        result = owner.post(versions, headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())}, json={
            "graph": {"schema_version": 1, "nodes": [{"key": "apply", "kind": "submit", "site_id": site_id,
                      "expected": {"kind": "value_equals", "field": "status", "expected": "contacted", "timeout_ms": 5000}}]},
            "input_schema": {"fields": []}, "output_schema": {"fields": []},
        })
        assert result.status_code == 201, result.text
        version = result.json()
        published = owner.post(f"{versions}/{version['id']}/publish", headers={
            "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4()), "If-Match": f'"{version["revision"]}"',
        })
        assert published.status_code == 200, published.text

        if not stale_target:
            status_file.parent.mkdir(parents=True, exist_ok=True)
            assert fixture_status(status_file) == "pending"
            before_dry_run = status_file.read_bytes()
            _, _, dry_run = _create_planned_run(owner, worker, ws_id, csrf, site_id,
                                                workflow_version=version["id"], kind="dry_run")
            assert worker.drain() >= 1
            assert owner.get(f"{base}/runs/{dry_run}").json()["run"]["status"] == "completed"
            assert status_file.read_bytes() == before_dry_run
            assert fixture_status(status_file) == "pending"
            assert owner.get(f"{base}/runs/{dry_run}/changes").json()["items"] == []

        _, _, run_id = _create_planned_run(owner, worker, ws_id, csrf, site_id, workflow_version=version["id"])
        assert worker.drain() >= 1
        snap = owner.get(f"{base}/runs/{run_id}").json()
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            error = conn.execute(text("SELECT payload->>'last_error' FROM zo.jobs WHERE run_id = :run"),
                                 {"run": run_id}).scalar_one()
        assert snap["run"]["status"] == "awaiting_approval", (snap, error)
        assert fixture_status(status_file) == "pending"
        approvals = approver.get(f"{base}/approvals", params={"run_id": run_id}).json()["items"]
        assert len(approvals) == 1
        approval = approvals[0]
        decision_url = f"{base}/approvals/{approval['id']}/decisions"
        headers = {"X-CSRF-Token": reviewer_csrf, "If-Match": '"1"'}
        assert approver.post(decision_url, headers={**headers, "Idempotency-Key": str(uuid4())},
                             json={"decision": "approve", "digest": "0" * 64}).status_code == 409
        assert fixture_status(status_file) == "pending"
        decision = approver.post(decision_url, headers={**headers, "Idempotency-Key": str(uuid4())},
                                 json={"decision": "approve", "digest": approval["digest"]})
        assert decision.status_code == 201, decision.text
        if stale_target:
            with closing(sqlite3.connect(status_file)) as fixture_db, fixture_db:
                fixture_db.execute("UPDATE fixture SET status = 'contacted'")
        assert worker.drain() >= 1
        changes = owner.get(f"{base}/runs/{run_id}/changes").json()["items"]
        with db_registry.worker_tx(workspace_id=UUID(ws_id)) as conn:
            dispatch = conn.execute(text("SELECT payload, status FROM zo.jobs WHERE run_id = :run AND kind = 'action.dispatch'"),
                                    {"run": run_id}).mappings().one()
            used_at = conn.execute(text("SELECT used_at FROM zo.action_grants WHERE id = :id"),
                                   {"id": decision.json()["grant_id"]}).scalar_one()
        if stale_target:
            assert changes == []
            assert used_at is None
            assert dispatch["status"] == "dead", dict(dispatch)
        else:
            assert fixture_status(status_file) == "contacted", dict(dispatch)
            assert used_at is not None
            assert dispatch["status"] == "done", dict(dispatch)
            assert len(changes) == 1 and changes[0]["effect"] == "applied"
            assert changes[0]["after_state"] == {"status": "contacted"}
            assert owner.get(f"{base}/runs/{run_id}").json()["run"]["status"] == "completed"
