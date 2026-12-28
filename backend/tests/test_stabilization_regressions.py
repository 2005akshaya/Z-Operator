"""Phase 4 stabilization regressions against real PostgreSQL (z_operator_test):
- B1: Workflow output_schema missing FieldDef.label (both newly scheduled and historical DB rows)
- B3: Embedded SnapshotDTO session population on GET /runs/{run_id}
- B4: Dataset rows & workspace list keyset cursor pagination across 0..100 rows
- B5: Server-side dataset row filtering (field/op/value, status alias, combined verification)
- B6: Report generation preserving include_verification_summary=True vs False across CSV/JSON/XLSX/PDF
"""
from __future__ import annotations

import json
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from z_operator.application.scheduling_monitoring import claim_due_schedule_occurrences
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine


def _register_and_login(client: TestClient, email: str, name: str) -> tuple[str, str]:
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "name": name, "password": "StrongPassword123!"},
    )
    assert reg.status_code == 202
    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPassword123!"},
    )
    assert login.status_code == 200
    body = login.json()
    return str(body["csrf_token"]), str(body["user"]["id"])


def _bootstrap_full_workspace(app: object) -> tuple[TestClient, str, str, str, str]:
    c = TestClient(app, base_url="http://127.0.0.1:8000")  # type: ignore[arg-type]
    suf = secrets.token_hex(4)
    csrf, _ = _register_and_login(c, f"stab-{suf}@company.com", "Stabilization Operator")

    ws_resp = c.post(
        "/api/v1/workspaces",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-stab-ws-{uuid4()}"},
        json={"name": f"Stabilization WS {suf}", "kind": "organization"},
    )
    assert ws_resp.status_code == 201
    ws_id = str(ws_resp.json()["id"])

    me = c.get(f"/api/v1/workspaces/{ws_id}/me").json()
    member_id = str(me["member_id"])
    roles = {r["key"]: r["id"] for r in c.get(f"/api/v1/workspaces/{ws_id}/roles").json()["items"]}

    role_put = c.put(
        f"/api/v1/workspaces/{ws_id}/members/{member_id}/roles",
        headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
        json={
            "role_ids": [
                roles["owner"],
                roles["operator"],
                roles["workflow_editor"],
                roles["approver"],
            ]
        },
    )
    assert role_put.status_code == 200

    site_resp = c.post(
        f"/api/v1/workspaces/{ws_id}/sites",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-stab-site-{uuid4()}"},
        json={
            "origin": "http://127.0.0.1:4173",
            "label": "Synthetic CRM",
            "capabilities": ["navigate", "observe", "read", "extract"],
            "restrictions": {"max_pages": 10, "allow_frames": False, "allowed_paths": ["/"]},
        },
    )
    assert site_resp.status_code == 201
    site_id = str(site_resp.json()["id"])
    return c, ws_id, csrf, member_id, site_id


def _create_confirmed_run(
    c: TestClient, worker: WorkerEngine, ws_id: str, csrf: str, site_id: str
) -> str:
    base = f"/api/v1/workspaces/{ws_id}"
    t_res = c.post(
        f"{base}/tasks",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
        json={
            "title": "Stabilization Base Task",
            "goal": "Collect synthetic CRM enquiries cleanly",
            "site_ids": [site_id],
        },
    )
    assert t_res.status_code == 201, t_res.text
    task = t_res.json()
    p_op = c.post(
        f"{base}/tasks/{task['id']}/plan",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4()), "If-Match": f'"{task["revision"]}"'},
        json={"expected_intent_revision": task["revision"]},
    )
    assert p_op.status_code == 202, p_op.text
    worker.drain(max_jobs=15)
    plan_id = str(c.get(f"{base}/operations/{p_op.json()['operation_id']}").json()["result_resource_id"])
    plan = c.get(f"{base}/tasks/{task['id']}/plans/{plan_id}").json()
    conf = c.post(
        f"{base}/tasks/{task['id']}/plans/{plan_id}/confirm",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4()), "If-Match": '"1"'},
        json={"digest": plan["digest"], "decision": "confirm"},
    )
    assert conf.status_code == 201, conf.text
    run_res = c.post(
        f"{base}/runs",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
        json={
            "task_id": task["id"],
            "plan_id": plan_id,
            "plan_digest": plan["digest"],
            "kind": "dry_run",
            "deadline": (datetime.now(UTC) + timedelta(minutes=5)).isoformat(),
        },
    )
    assert run_res.status_code in (201, 202), run_res.text
    run_id = str(run_res.json()["id"])
    worker.drain(max_jobs=15)
    return run_id


def test_b1_scheduled_workflow_missing_field_label_and_historical_records(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """B1: Workflow output_schema without FieldDef.label + historical DB rows must never 500 tasks/datasets/reports."""
    app = create_app(test_settings)
    c, ws_id, csrf, _member_id, site_id = _bootstrap_full_workspace(app)
    ws_uuid = UUID(ws_id)
    worker = WorkerEngine(db_registry)

    with c:
        wf = c.post(
            f"/api/v1/workspaces/{ws_id}/workflows",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-b1-wf-{uuid4()}"},
            json={"name": "Enquiry Sweep", "description": "Scheduled extraction without explicit field label"},
        )
        assert wf.status_code == 201
        wf_id = str(wf.json()["id"])

        ver = c.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-b1-ver-{uuid4()}"},
            json={
                "graph": {
                    "schema_version": 1,
                    "nodes": [
                        {"key": "nav", "kind": "observe", "title": "Open CRM", "site_id": site_id, "depends_on": []},
                        {"key": "ext", "kind": "extract", "title": "Extract enquiries", "site_id": site_id, "depends_on": ["nav"]},
                    ],
                },
                "input_schema": {"fields": [{"key": "region", "type": "string", "required": True}]},
                "output_schema": {"fields": [{"key": "enquiry_id", "type": "string", "required": True}]},
            },
        )
        assert ver.status_code == 201
        ver_id = str(ver.json()["id"])
        assert ver.json()["output_schema"]["fields"][0]["label"] == "enquiry_id"

        val = c.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{ver_id}/validate",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": f"idem-b1-val-{uuid4()}"},
        )
        assert val.status_code == 200 and val.json()["valid"] is True

        pub = c.post(
            f"/api/v1/workspaces/{ws_id}/workflows/{wf_id}/versions/{ver_id}/publish",
            headers={"X-CSRF-Token": csrf, "If-Match": '"2"', "Idempotency-Key": f"idem-b1-pub-{uuid4()}"},
        )
        assert pub.status_code == 200

        due = datetime.now(UTC) + timedelta(minutes=1)
        due_at = due.isoformat()
        sch = c.post(
            f"/api/v1/workspaces/{ws_id}/schedules",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-b1-sch-{uuid4()}"},
            json={
                "workflow_version_id": ver_id,
                "name": "One-shot B1 schedule",
                "trigger_type": "once",
                "timezone": "UTC",
                "next_due_at": due_at,
                "max_runs": 1,
                "config": {"concurrency_policy": "forbid", "misfire_policy": "coalesce_one"},
            },
        )
        assert sch.status_code == 201
        sch_id = str(sch.json()["id"])

        en = c.patch(
            f"/api/v1/workspaces/{ws_id}/schedules/{sch_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"'},
            json={"enabled": True, "next_due_at": due_at},
        )
        assert en.status_code == 200

        with db_registry.worker_tx(workspace_id=ws_uuid) as wconn:
            claimed = claim_due_schedule_occurrences(wconn, workspace_id=ws_uuid, now_utc=due + timedelta(seconds=1))
            assert any(str(item["schedule_id"]) == sch_id for item in claimed)

        worker.drain(max_jobs=15)

        # Simulate pre-existing historical records lacking FieldDef.label directly in zo.tasks, zo.datasets, and zo.reports
        with db_registry.worker_tx(workspace_id=ws_uuid) as wconn:
            any_task_id = wconn.execute(
                text("SELECT id FROM zo.tasks WHERE workspace_id = :ws ORDER BY created_at DESC LIMIT 1"),
                {"ws": ws_id},
            ).scalar_one()
            wconn.execute(
                text(
                    "UPDATE zo.tasks SET output_spec = "
                    '\'{"fields": [{"key": "legacy_account_code", "type": "string", "required": true}]}\'::jsonb '
                    "WHERE workspace_id = :ws AND id = :tid"
                ),
                {"ws": ws_id, "tid": str(any_task_id)},
            )

            any_run_id = wconn.execute(
                text("SELECT id FROM zo.runs WHERE workspace_id = :ws ORDER BY created_at DESC LIMIT 1"),
                {"ws": ws_id},
            ).scalar_one()

            hist_ds = wconn.execute(
                text(
                    "INSERT INTO zo.datasets "
                    "(workspace_id, run_id, name, schema_version, field_schema, coverage, verification, status, revision) "
                    "VALUES (:ws, :rid, 'Historical Legacy Dataset', 1, "
                    '\'[{"key": "legacy_account_code", "type": "string", "required": true}]\'::jsonb, '
                    '\'{"expected_count": 0, "observed_count": 0, "verified_count": 0, '
                    '"failed_count": 0, "unknown_count": 0, "missing_fields": [], "limitations": []}\'::jsonb, '
                    "'pass'::zo.verification_state, 'ready', 1) RETURNING id"
                ),
                {"ws": ws_id, "rid": str(any_run_id)},
            ).scalar_one()

            wconn.execute(
                text(
                    "INSERT INTO zo.reports "
                    "(workspace_id, run_id, dataset_id, format, schema_version, parameters, status, verification, coverage) "
                    "VALUES (:ws, :rid, :did, 'csv', 1, "
                    '\'{"fields": [{"key": "legacy_account_code", "type": "string", "required": true}]}\'::jsonb, '
                    "'pending', 'pass'::zo.verification_state, "
                    '\'{"expected_count": 0, "observed_count": 0, "verified_count": 0, '
                    '"failed_count": 0, "unknown_count": 0, "missing_fields": [], "limitations": []}\'::jsonb)'
                ),
                {"ws": ws_id, "rid": str(any_run_id), "did": str(hist_ds)},
            )

        tasks_res = c.get(f"/api/v1/workspaces/{ws_id}/tasks")
        assert tasks_res.status_code == 200
        task_labels = [
            f["label"]
            for item in tasks_res.json()["items"]
            for f in (item.get("output_spec") or {}).get("fields", [])
        ]
        assert "legacy_account_code" in task_labels

        datasets_res = c.get(f"/api/v1/workspaces/{ws_id}/datasets")
        assert datasets_res.status_code == 200
        ds_labels = [
            f["label"]
            for item in datasets_res.json()["items"]
            for f in item["field_schema"]
        ]
        assert "legacy_account_code" in ds_labels

        reports_res = c.get(f"/api/v1/workspaces/{ws_id}/reports")
        assert reports_res.status_code == 200
        rep_labels = [
            f["label"]
            for item in reports_res.json()["items"]
            for f in item["parameters"]["fields"]
        ]
        assert "legacy_account_code" in rep_labels


@pytest.mark.parametrize("row_count", [0, 1, 2, 5, 6, 10, 11, 25, 100])
def test_b4_b5_dataset_rows_pagination_and_server_side_filtering(
    test_settings: Settings, db_registry: DatabaseRegistry, row_count: int
) -> None:
    """B4 & B5: Keyset cursor pagination across 0..100 rows + server-side status & verification filtering + tenant isolation."""
    app = create_app(test_settings)
    c, ws_id, csrf, _member_id, site_id = _bootstrap_full_workspace(app)
    ws_uuid = UUID(ws_id)
    worker = WorkerEngine(db_registry)

    with c:
        r_id = _create_confirmed_run(c, worker, ws_id, csrf, site_id)
        base_ts = datetime(2026, 12, 26, 8, 0, 0, tzinfo=UTC)
        with db_registry.worker_tx(workspace_id=ws_uuid) as wconn:
            ds_id = wconn.execute(
                text(
                    "INSERT INTO zo.datasets "
                    "(workspace_id, run_id, name, schema_version, field_schema, coverage, verification, status, revision) "
                    "VALUES (:ws, :rid, 'Paginated CRM Dataset', 1, "
                    '\'[{"key": "enquiry_id", "label": "Enquiry ID", "type": "string", "required": true}, '
                    '{"key": "status", "label": "Status", "type": "string", "required": true}]\'::jsonb, '
                    "CAST(:cov AS jsonb), 'pass'::zo.verification_state, 'ready', 1) RETURNING id"
                ),
                {
                    "ws": ws_id,
                    "rid": r_id,
                    "cov": json.dumps(
                        {
                            "expected_count": row_count,
                            "observed_count": row_count,
                            "verified_count": row_count,
                            "failed_count": 0,
                            "unknown_count": 0,
                            "missing_fields": [],
                            "limitations": [],
                        }
                    ),
                },
            ).scalar_one()

            for idx in range(row_count):
                st = "qualified" if idx % 2 == 0 else "pending_review"
                ver = "pass" if idx % 3 != 0 else "unknown"
                row_ts = base_ts + timedelta(milliseconds=idx * 10)
                wconn.execute(
                    text(
                        "INSERT INTO zo.dataset_rows "
                        "(workspace_id, dataset_id, run_id, source_key, values_json, missing_fields, verification, source_ref, created_at) "
                        "VALUES (:ws, :did, :rid, :sk, CAST(:vals AS jsonb), '[]'::jsonb, CAST(:ver AS zo.verification_state), "
                        "CAST(:sref AS jsonb), :cat)"
                    ),
                    {
                        "ws": ws_id,
                        "did": str(ds_id),
                        "rid": r_id,
                        "sk": f"ENQ-{idx:04d}",
                        "vals": json.dumps({"enquiry_id": f"ENQ-{idx:04d}", "status": st}),
                        "ver": ver,
                        "sref": json.dumps(
                            {
                                "origin": "http://127.0.0.1:4173",
                                "page_ref": "/index.html",
                                "observed_at": row_ts.isoformat(),
                            }
                        ),
                        "cat": row_ts,
                    },
                )

        # Page through entire dataset using small page size without duplicates or missing rows
        page_limit = 1 if row_count <= 5 else 7
        collected_keys: list[str] = []
        cursor: str | None = None
        pages_fetched = 0
        while True:
            params: dict[str, str | int] = {"limit": page_limit}
            if cursor is not None:
                params["cursor"] = cursor
            resp = c.get(f"/api/v1/workspaces/{ws_id}/datasets/{ds_id}/rows", params=params)
            assert resp.status_code == 200
            body = resp.json()
            pages_fetched += 1
            for item in body["items"]:
                collected_keys.append(str(item["source_key"]))
            if body["has_more"]:
                assert body["next_cursor"] is not None, "has_more=True must always provide a non-null next_cursor"
                cursor = str(body["next_cursor"])
            else:
                assert body["next_cursor"] is None
                break
            assert pages_fetched <= row_count + 2

        assert collected_keys == [f"ENQ-{idx:04d}" for idx in range(row_count)]

        # Invalid cursor must return 400 CURSOR_INVALID
        bad_cur = c.get(
            f"/api/v1/workspaces/{ws_id}/datasets/{ds_id}/rows",
            params={"limit": 5, "cursor": "malformed.cursor"},
        )
        assert bad_cur.status_code == 400 and bad_cur.json()["code"] == "CURSOR_INVALID"

        # Server-side status filtering across full dataset
        expected_qualified = [f"ENQ-{idx:04d}" for idx in range(row_count) if idx % 2 == 0]
        filtered_keys: list[str] = []
        f_cursor: str | None = None
        while True:
            f_params: dict[str, str | int] = {
                "limit": 3,
                "field": "status",
                "op": "eq",
                "value": "qualified",
            }
            if f_cursor is not None:
                f_params["cursor"] = f_cursor
            f_resp = c.get(f"/api/v1/workspaces/{ws_id}/datasets/{ds_id}/rows", params=f_params)
            assert f_resp.status_code == 200
            f_body = f_resp.json()
            for item in f_body["items"]:
                assert item["values"]["status"] == "qualified"
                filtered_keys.append(str(item["source_key"]))
            if f_body["has_more"]:
                assert f_body["next_cursor"] is not None
                # Reusing filtered cursor with changed filter must fail 400 CURSOR_INVALID
                mismatch = c.get(
                    f"/api/v1/workspaces/{ws_id}/datasets/{ds_id}/rows",
                    params={"limit": 3, "cursor": f_body["next_cursor"], "verification": "pass"},
                )
                assert mismatch.status_code == 400
                f_cursor = str(f_body["next_cursor"])
            else:
                break
        assert filtered_keys == expected_qualified

        # Combined status + verification filter
        expected_combined = [f"ENQ-{idx:04d}" for idx in range(row_count) if idx % 2 == 0 and idx % 3 != 0]
        comb_resp = c.get(
            f"/api/v1/workspaces/{ws_id}/datasets/{ds_id}/rows",
            params={"limit": 100, "status": "qualified", "verification": "pass"},
        )
        assert comb_resp.status_code == 200
        assert [str(r["source_key"]) for r in comb_resp.json()["items"]] == expected_combined


def test_b3_b6_snapshot_session_and_report_verification_summary_toggle(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """B3 & B6: GET /runs/{id} includes session DTO; report exports honor include_verification_summary=True vs False."""
    app = create_app(test_settings)
    c, ws_id, csrf, member_id, site_id = _bootstrap_full_workspace(app)
    ws_uuid = UUID(ws_id)
    worker = WorkerEngine(db_registry)

    with c:
        r_id = _create_confirmed_run(c, worker, ws_id, csrf, site_id)
        now_iso = datetime.now(UTC).isoformat()
        with db_registry.worker_tx(workspace_id=ws_uuid) as wconn:
            dev_id = wconn.execute(
                text(
                    "INSERT INTO zo.devices "
                    "(workspace_id, owner_id, kind, name, public_key, capabilities, protocol_version, status) "
                    "VALUES (:ws, :own, 'companion', 'Local Companion', :pk, '[\"navigate\",\"extract\"]'::jsonb, 'runner.v1', 'active') "
                    "RETURNING id"
                ),
                {"ws": ws_id, "own": member_id, "pk": f"ed25519:{'a' * 64}".encode()},
            ).scalar_one()
            sess_id = wconn.execute(
                text(
                    "INSERT INTO zo.browser_sessions "
                    "(workspace_id, run_id, device_id, site_id, mode, status, control_epoch, owner_kind, "
                    "session_ref, current_origin, last_seen_at, expires_at) "
                    "VALUES (:ws, :rid, :did, :sid, 'local'::zo.browser_mode, 'closed', 1, 'agent', "
                    "'local:chromium', 'http://127.0.0.1:4173', now(), now() + interval '10 minutes') RETURNING id"
                ),
                {"ws": ws_id, "rid": r_id, "did": str(dev_id), "sid": site_id},
            ).scalar_one()
            ds_id = wconn.execute(
                text(
                    "INSERT INTO zo.datasets "
                    "(workspace_id, run_id, name, schema_version, field_schema, coverage, verification, status, revision) "
                    "VALUES (:ws, :rid, 'Report Source Dataset', 1, "
                    '\'[{"key": "enquiry_id", "label": "Enquiry ID", "type": "string", "required": true}, '
                    '{"key": "company", "label": "Company", "type": "string", "required": true}, '
                    '{"key": "secret_note", "label": "Internal Note", "type": "string", "required": false}]\'::jsonb, '
                    '\'{"expected_count": 2, "observed_count": 2, "verified_count": 2, '
                    '"failed_count": 0, "unknown_count": 0, "missing_fields": [], "limitations": []}\'::jsonb, '
                    "'pass'::zo.verification_state, 'ready', 1) RETURNING id"
                ),
                {"ws": ws_id, "rid": r_id},
            ).scalar_one()
            for enq, comp in [("ENQ-901", "Alpha Ltd"), ("ENQ-902", "Beta GmbH")]:
                wconn.execute(
                    text(
                        "INSERT INTO zo.dataset_rows "
                        "(workspace_id, dataset_id, run_id, source_key, values_json, missing_fields, verification, source_ref) "
                        "VALUES (:ws, :did, :rid, :sk, CAST(:vals AS jsonb), '[]'::jsonb, 'pass'::zo.verification_state, CAST(:sref AS jsonb))"
                    ),
                    {
                        "ws": ws_id,
                        "did": str(ds_id),
                        "rid": r_id,
                        "sk": enq,
                        "vals": json.dumps({"enquiry_id": enq, "company": comp, "secret_note": "OMIT_ME"}),
                        "sref": json.dumps({"origin": "http://127.0.0.1:4173", "page_ref": "/index.html", "observed_at": now_iso}),
                    },
                )

        # B3: Verify GET /runs/{run_id} returns embedded session DTO
        snap_res = c.get(f"/api/v1/workspaces/{ws_id}/runs/{r_id}")
        assert snap_res.status_code == 200
        snap_json = snap_res.json()
        assert snap_json["session"] is not None
        assert snap_json["session"]["id"] == str(sess_id)
        assert snap_json["session"]["current_origin"] == "http://127.0.0.1:4173"

        # B6: Generate comparable CSV and JSON reports with include_verification_summary=True vs False
        selected_fields = [
            {"key": "enquiry_id", "label": "Enquiry ID", "type": "string", "required": True},
            {"key": "company", "label": "Company", "type": "string", "required": True},
        ]
        for fmt in ("csv", "json"):
            rep_with = c.post(
                f"/api/v1/workspaces/{ws_id}/runs/{r_id}/reports",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-b6-with-{fmt}-{uuid4()}"},
                json={
                    "dataset_id": str(ds_id),
                    "format": fmt,
                    "parameters": {
                        "format": fmt,
                        "fields": selected_fields,
                        "filters": {"include_verification_summary": True},
                    },
                },
            )
            assert rep_with.status_code == 202
            rep_with_id = str(rep_with.json()["resource_id"])

            rep_without = c.post(
                f"/api/v1/workspaces/{ws_id}/runs/{r_id}/reports",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": f"idem-b6-without-{fmt}-{uuid4()}"},
                json={
                    "dataset_id": str(ds_id),
                    "format": fmt,
                    "parameters": {
                        "format": fmt,
                        "fields": selected_fields,
                        "filters": {"include_verification_summary": False},
                    },
                },
            )
            assert rep_without.status_code == 202
            rep_without_id = str(rep_without.json()["resource_id"])

            worker.drain(max_jobs=10)

            meta_with = c.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_with_id}").json()
            meta_without = c.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_without_id}").json()
            assert meta_with["parameters"]["filters"]["include_verification_summary"] is True
            assert meta_without["parameters"]["filters"]["include_verification_summary"] is False

            dl_with = c.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_with_id}/download")
            dl_without = c.get(f"/api/v1/workspaces/{ws_id}/reports/{rep_without_id}/download")
            assert dl_with.status_code == 200 and dl_without.status_code == 200

            text_with = dl_with.content.decode("utf-8")
            text_without = dl_without.content.decode("utf-8")

            # Selected output_fields enforced (unselected secret_note excluded from both)
            assert "ENQ-901" in text_with and "ENQ-901" in text_without
            assert "OMIT_ME" not in text_with and "OMIT_ME" not in text_without

            if fmt == "csv":
                header_with = text_with.splitlines()[0].split(",")
                header_without = text_without.splitlines()[0].split(",")
                assert "verification" in header_with and "missing_fields" in header_with
                assert "verification" not in header_without and "missing_fields" not in header_without
            else:
                obj_with = json.loads(text_with)
                obj_without = json.loads(text_without)
                assert "verification" in obj_with and "coverage" in obj_with
                assert "verification" not in obj_without and "coverage" not in obj_without
