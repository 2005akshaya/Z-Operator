"""Real-PostgreSQL & Chromium R3 tests: control.stopped, stale epoch/fence, /ws/events UI capture, crash journal & P08 recovery."""

from __future__ import annotations

import socket
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from sqlalchemy import text
from z_operator.api.errors import ApiProblem
from z_operator.api.security import canonical_json_bytes
from z_operator.application.fixture_write_browser import fixture_status
from z_operator.application.guarded_execution import submit_action_proposal
from z_operator.application.runner_control import (
    execute_chromium_guarded_compensation,
    reconcile_crashed_runner_attempt,
)
from z_operator.application.runner_journal import RunnerAttemptJournal
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app
from z_operator.worker.engine import WorkerEngine

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver, _create_planned_run


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_r3_control_stopped_stale_epoch_fence_unknown_effects_and_ui_ws_events(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify stale fence/epoch rejection, control.stopped takeover + unknown-effect exception, and real /ws/events UI capture."""
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    owner, approver, ws_id, csrf, ap_csrf, owner_mid, _, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    ws_uuid = UUID(ws_id)
    base = f"/api/v1/workspaces/{ws_id}"

    with owner, approver:
        # Pair an Ed25519 runner device
        key = Ed25519PrivateKey.generate()
        pub_key = f"ed25519:{key.public_key().public_bytes_raw().hex()}"
        pr = owner.post(
            f"{base}/devices/pairings",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={"kind": "companion", "name": "R3 Control Runner", "public_key": pub_key},
        )
        assert pr.status_code == 201
        pairing_id = str(pr.json()["pairing_id"])
        app_resp = owner.post(
            f"{base}/devices/pairings/{pairing_id}/approve",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={},
        )
        assert app_resp.status_code == 200
        proof = {"challenge": pr.json()["challenge"], "public_key": pub_key, "client_nonce": str(uuid4())}
        signed = canonical_json_bytes({**proof, "purpose": "zoperator-runner-pairing-v1", "workspace_id": ws_id, "pairing_id": pairing_id})
        ex = owner.post(f"{base}/devices/pairings/{pairing_id}/exchange", json={**proof, "signature": f"ed25519sig:{key.sign(signed).hex()}"})
        assert ex.status_code == 200
        device_id = str(ex.json()["device_id"])
        runner_headers = {"Authorization": f"Bearer {ex.json()['token']}"}

        # Create a run + active browser_session + proposal/grant/attempt + queued takeover command
        _, _, run_id = _create_planned_run(owner, worker, ws_id, csrf, site_id)
        run_uuid = UUID(run_id)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conn.execute(
                text("UPDATE zo.runs SET status = 'running'::zo.run_state WHERE workspace_id = :ws AND id = :rid"),
                {"ws": ws_id, "rid": run_id},
            )
            sess_id = str(
                conn.execute(
                    text(
                        "INSERT INTO zo.browser_sessions "
                        "(workspace_id, run_id, device_id, site_id, mode, status, "
                        "control_epoch, owner_kind, session_ref, current_origin, expires_at) "
                        "VALUES (:ws, :rid, :dev, :sid, 'local', 'active', 1, 'agent', "
                        "'r3-sess', 'http://127.0.0.1:4173', now() + interval '15 min') RETURNING id"
                    ),
                    {"ws": ws_id, "rid": run_id, "dev": device_id, "sid": site_id},
                ).scalar_one()
            )
            obs_id = str(
                conn.execute(
                    text(
                        "INSERT INTO zo.browser_observations "
                        "(workspace_id, session_id, revision, page_ref, origin, frame_ref, dom, observed_at, expires_at) "
                        "VALUES (:ws, :sid, 1, '/', 'http://127.0.0.1:4173', 'main', '{}'::jsonb, now(), now() + interval '15 min') RETURNING id"
                    ),
                    {"ws": ws_id, "sid": sess_id},
                ).scalar_one()
            )
            job_row = (
                conn.execute(
                    text("SELECT id, fence FROM zo.jobs WHERE workspace_id = :ws AND run_id = :rid ORDER BY created_at DESC LIMIT 1"),
                    {"ws": ws_id, "rid": run_id},
                )
                .mappings()
                .one()
            )
            job_id, fence = str(job_row["id"]), int(job_row["fence"])
            out = submit_action_proposal(
                conn,
                workspace_id=ws_uuid,
                run_id=run_uuid,
                requested_by=UUID(owner_mid),
                action_kind="submit",
                target={"origin": "http://127.0.0.1:4173", "summary": "In-flight CRM submit"},
                parameters={"ticket": "T-1"},
                expected_postcondition={"status": "contacted"},
                session_id=UUID(sess_id),
                observation_id=UUID(obs_id),
            )
        dec = approver.post(
            f"{base}/approvals/{out.approval_request_id}/decisions",
            headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
            json={"decision": "approve", "digest": out.digest.hex()},
        )
        assert dec.status_code == 201
        grant_id = str(dec.json()["grant_id"])
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            att_id = str(
                conn.execute(
                    text(
                        "INSERT INTO zo.action_attempts "
                        "(workspace_id, grant_id, run_id, proposal_id, attempt_no, status, effect, dispatch_at) "
                        "VALUES (:ws, :gid, :rid, :pid, 1, 'dispatched', 'unknown', now()) RETURNING id"
                    ),
                    {"ws": ws_id, "gid": grant_id, "rid": run_id, "pid": str(out.proposal_id)},
                ).scalar_one()
            )
            init_epoch = int(
                conn.execute(
                    text("SELECT control_epoch FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
                    {"ws": ws_id, "rid": run_id},
                ).scalar_one()
            )
            init_rev = int(
                conn.execute(
                    text("SELECT revision FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
                    {"ws": ws_id, "rid": run_id},
                ).scalar_one()
            )

        # Queue takeover command via API (bumps control_epoch)
        cmd_resp = owner.post(
            f"{base}/runs/{run_id}/commands",
            headers={"X-CSRF-Token": csrf, "If-Match": f'"{init_rev}"', "Idempotency-Key": str(uuid4())},
            json={"command": "takeover", "expected_epoch": str(init_epoch), "reason": "Operator manual inspection"},
        )
        assert cmd_resp.status_code == 202, cmd_resp.text
        cmd_id = str(cmd_resp.json()["id"])
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            cur_epoch = int(
                conn.execute(
                    text("SELECT control_epoch FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
                    {"ws": ws_id, "rid": run_id},
                ).scalar_one()
            )
            conn.execute(
                text("UPDATE zo.browser_sessions SET control_epoch = :ep WHERE workspace_id = :ws AND id = :sid"),
                {"ep": cur_epoch, "ws": ws_id, "sid": sess_id},
            )

        def _stopped_env(*, seq: str, epoch: int, fnc: int) -> dict[str, object]:
            return {
                "v": 1,
                "message_id": str(uuid4()),
                "seq": seq,
                "workspace_id": ws_id,
                "device_id": device_id,
                "session_id": sess_id,
                "run_id": run_id,
                "job_id": job_id,
                "fence": str(fnc),
                "control_epoch": str(epoch),
                "correlation_id": str(uuid4()),
                "sent_at": datetime.now(UTC).isoformat(),
                "type": "control.stopped",
                "payload": {"command_id": cmd_id, "new_epoch": str(epoch), "in_flight": True, "unknown_attempt_ids": [att_id]},
            }

        # 1. Stale control_epoch MUST be rejected (409 STALE_CONTROL_EPOCH)
        r_stale_ep = owner.post(f"{base}/runner/messages", headers=runner_headers, json=_stopped_env(seq="1", epoch=cur_epoch - 1, fnc=fence))
        assert r_stale_ep.status_code == 409 and r_stale_ep.json()["code"] == "STALE_CONTROL_EPOCH"

        # 2. Stale fence MUST be rejected (409 STALE_FENCE)
        r_stale_fn = owner.post(f"{base}/runner/messages", headers=runner_headers, json=_stopped_env(seq="1", epoch=cur_epoch, fnc=fence + 99))
        assert r_stale_fn.status_code == 409 and r_stale_fn.json()["code"] == "STALE_FENCE"

        # 3. Valid control.stopped applies takeover, switches owner_kind='human', opens UNKNOWN_EXTERNAL_EFFECT
        r_ok = owner.post(f"{base}/runner/messages", headers=runner_headers, json=_stopped_env(seq="1", epoch=cur_epoch, fnc=fence))
        assert r_ok.status_code == 200 and r_ok.json()["status"] == "accepted"

        snap = owner.get(f"{base}/runs/{run_id}").json()
        assert snap["run"]["status"] == "paused"
        excs = owner.get(f"{base}/exceptions", params={"run_id": run_id}).json()["items"]
        assert any(e["code"] == "UNKNOWN_EXTERNAL_EFFECT" for e in excs)
        unk_exc = next(e for e in excs if e["code"] == "UNKNOWN_EXTERNAL_EFFECT")
        retry_resp = owner.post(
            f"{base}/exceptions/{unk_exc['id']}/resolutions",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
            json={"operation": "retry", "reason": "Must be blocked"},
        )
        assert retry_resp.status_code == 409

        # 4. Real UI /ws/events subscriber receives command.changed + session.changed + run.state_changed
        ticket = owner.post(
            f"{base}/stream-tickets",
            headers={"X-CSRF-Token": csrf},
            json={"audience": "web_events", "run_id": run_id},
        ).json()["ticket"]
        seen_types: list[str] = []
        with owner.websocket_connect(f"{base}/ws/events") as ws:
            ws.send_json({"v": 1, "type": "auth", "ticket": ticket})
            ws.send_json({"v": 1, "type": "subscribe", "subscription_id": str(uuid4()), "run_id": run_id, "after_seq": "0"})
            while True:
                ev = ws.receive_json()
                if ev.get("type") == "event":
                    seen_types.append(str(ev["event"]["type"]))
                elif ev.get("type") == "subscribed":
                    break
        assert {"command.changed", "session.changed", "run.state_changed"}.issubset(set(seen_types))


def test_r3_crash_journal_reconciliation_and_p08_chromium_guarded_compensation(
    test_settings: Settings, db_registry: DatabaseRegistry, tmp_path: Path
) -> None:
    """Verify lost-ACK/crash journal never blindly retries, and P08 Chromium compensation succeeds or blocks on external conflict."""
    pytest.importorskip("playwright.async_api")
    app = create_app(test_settings)
    worker = WorkerEngine(db_registry, allow_synthetic_adapters=True)
    owner, approver, ws_id, csrf, ap_csrf, owner_mid, _, site_id, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    ws_uuid = UUID(ws_id)
    base = f"/api/v1/workspaces/{ws_id}"
    fixture_path = tmp_path / "r3-fixture.sqlite"
    journal = RunnerAttemptJournal(tmp_path / "r3-journal.sqlite")
    port = _free_port()

    with owner, approver:
        _, _, run_id = _create_planned_run(owner, worker, ws_id, csrf, site_id)
        _, _, rec_run_id = _create_planned_run(owner, worker, ws_id, csrf, site_id)
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            out = submit_action_proposal(
                conn,
                workspace_id=ws_uuid,
                run_id=UUID(run_id),
                requested_by=UUID(owner_mid),
                action_kind="submit",
                target={"origin": f"http://127.0.0.1:{port}", "summary": "R3 crash test"},
                parameters={},
                expected_postcondition={"status": "contacted"},
                allow_synthetic_adapters=True,
            )
        dec = approver.post(
            f"{base}/approvals/{out.approval_request_id}/decisions",
            headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
            json={"decision": "approve", "digest": out.digest.hex()},
        )
        grant_id = str(dec.json()["grant_id"])
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            att_id = UUID(
                str(
                    conn.execute(
                        text(
                            "INSERT INTO zo.action_attempts "
                            "(workspace_id, grant_id, run_id, proposal_id, attempt_no, status, effect, dispatch_at) "
                            "VALUES (:ws, :gid, :rid, :pid, 1, 'reconciling', 'unknown', now()) RETURNING id"
                        ),
                        {"ws": ws_id, "gid": grant_id, "rid": run_id, "pid": str(out.proposal_id)},
                    ).scalar_one()
                )
            )

        # 1. Crash/lost-ACK: reserve attempt in local journal; duplicate reserve MUST return False (no blind retry)
        assert journal.reserve(att_id) is True
        assert journal.reserve(att_id) is False
        assert fixture_status(fixture_path) == "pending"

        # Reconcile while fixture is still 'pending' -> stays unknown (never fabricates 'applied')
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            unconf = reconcile_crashed_runner_attempt(
                conn,
                workspace_id=ws_uuid,
                run_id=UUID(run_id),
                attempt_id=att_id,
                journal=journal,
                port=port,
                fixture_path=fixture_path,
                expected_after="contacted",
            )
            assert unconf["reconciled"] is False and unconf["effect"] == "unknown"
            assert journal.state(att_id) == "unknown"

        # Simulate that the external site DID apply 'contacted' before crash -> independent Chromium observation verifies it
        with closing(sqlite3.connect(fixture_path)) as fconn, fconn:
            fconn.execute("UPDATE fixture SET status = 'contacted' WHERE id = 1")
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            conf = reconcile_crashed_runner_attempt(
                conn,
                workspace_id=ws_uuid,
                run_id=UUID(run_id),
                attempt_id=att_id,
                journal=journal,
                port=port,
                fixture_path=fixture_path,
                expected_after="contacted",
            )
            assert conf["reconciled"] is True and conf["effect"] == "applied"
            assert journal.state(att_id) == "verified"

            # Record original change receipt for P08 Chromium guarded compensation
            orig_change_id = UUID(
                str(
                    conn.execute(
                        text(
                            "INSERT INTO zo.change_receipts "
                            "(workspace_id, run_id, attempt_id, before_state, after_state, "
                            "target_ref, effect, reversible, compensation_spec) "
                            "VALUES (:ws, :rid, :aid, '{\"status\":\"pending\"}', '{\"status\":\"contacted\"}', "
                            "'{\"candidate_id\":\"ENQ-101/status\"}'::jsonb, 'applied', true, "
                            "'{\"action\":\"restore_status\",\"target\":\"pending\"}'::jsonb) RETURNING id"
                        ),
                        {"ws": ws_id, "rid": run_id, "aid": str(att_id)},
                    ).scalar_one()
                )
            )
            comp_out = submit_action_proposal(
                conn,
                workspace_id=ws_uuid,
                run_id=UUID(rec_run_id),
                requested_by=UUID(owner_mid),
                action_kind="submit",
                target={"origin": f"http://127.0.0.1:{port}", "summary": "R3 P08 compensation"},
                parameters={"restore_status": "pending"},
                expected_postcondition={"status": "pending"},
                allow_synthetic_adapters=True,
            )

        comp_dec = approver.post(
            f"{base}/approvals/{comp_out.approval_request_id}/decisions",
            headers={"X-CSRF-Token": ap_csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
            json={"decision": "approve", "digest": comp_out.digest.hex()},
        )
        assert comp_dec.status_code == 201
        comp_grant_id = str(comp_dec.json()["grant_id"])

        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            comp_att_id = UUID(
                str(
                    conn.execute(
                        text(
                            "INSERT INTO zo.action_attempts "
                            "(workspace_id, grant_id, run_id, proposal_id, attempt_no, status, effect, dispatch_at) "
                            "VALUES (:ws, :gid, :rid, :pid, 1, 'dispatched', 'applied', now()) RETURNING id"
                        ),
                        {"ws": ws_id, "gid": comp_grant_id, "rid": rec_run_id, "pid": str(comp_out.proposal_id)},
                    ).scalar_one()
                )
            )

            # 2. P08 Guarded Chromium compensation (`contacted -> pending`) succeeds & preserves original receipt
            comp = execute_chromium_guarded_compensation(
                conn,
                workspace_id=ws_uuid,
                recovery_run_id=UUID(rec_run_id),
                compensation_attempt_id=comp_att_id,
                original_change_id=orig_change_id,
                port=port,
                fixture_path=fixture_path,
            )
            assert comp["after_status"] == "pending"
            assert fixture_status(fixture_path) == "pending"

        # 3. P08 External conflict (`archived`) blocks Chromium compensation with 409 EXTERNAL_CONFLICT & zero writes
        with closing(sqlite3.connect(fixture_path)) as fconn, fconn:
            fconn.execute("UPDATE fixture SET status = 'archived' WHERE id = 1")
        with db_registry.worker_tx(workspace_id=ws_uuid) as conn:
            with pytest.raises(ApiProblem) as exc_conf:
                execute_chromium_guarded_compensation(
                    conn,
                    workspace_id=ws_uuid,
                    recovery_run_id=UUID(rec_run_id),
                    compensation_attempt_id=comp_att_id,
                    original_change_id=orig_change_id,
                    port=port,
                    fixture_path=fixture_path,
                )
            assert exc_conf.value.status == 409 and exc_conf.value.code == "EXTERNAL_CONFLICT"
            assert fixture_status(fixture_path) == "archived"
