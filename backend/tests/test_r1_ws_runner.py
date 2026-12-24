"""Real-PostgreSQL tests for R1 /ws/runner security edges, outbound replay, and revocation."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from z_operator.api.security import canonical_json_bytes
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver


def _pair_ed25519_runner(client: TestClient, ws_id: str, csrf: str) -> tuple[str, str, str]:
    base = f"/api/v1/workspaces/{ws_id}"
    key = Ed25519PrivateKey.generate()
    pub_key = f"ed25519:{key.public_key().public_bytes_raw().hex()}"
    pr = client.post(
        f"{base}/devices/pairings",
        headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
        json={"kind": "companion", "name": "R1 WS Runner", "public_key": pub_key},
    )
    assert pr.status_code == 201, pr.text
    pairing_id = str(pr.json()["pairing_id"])
    fingerprint = str(pr.json()["fingerprint"])
    assert (
        client.post(
            f"{base}/devices/pairings/{pairing_id}/approve",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={},
        ).status_code
        == 200
    )
    proof = {
        "challenge": pr.json()["challenge"],
        "public_key": pub_key,
        "client_nonce": str(uuid4()),
    }
    signed = canonical_json_bytes(
        {**proof, "purpose": "zoperator-runner-pairing-v1", "workspace_id": ws_id, "pairing_id": pairing_id}
    )
    ex = client.post(
        f"{base}/devices/pairings/{pairing_id}/exchange",
        json={**proof, "signature": f"ed25519sig:{key.sign(signed).hex()}"},
    )
    assert ex.status_code == 200, ex.text
    return str(ex.json()["device_id"]), str(ex.json()["token"]), fingerprint


def test_r1_ws_runner_security_edges_outbound_replay_and_revocation(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify R1 /ws/runner scope denial, query-param rejection, hello-first, outbound replay, and device revocation."""
    app = create_app(test_settings)
    owner, _, ws_id, csrf, _, _, _, _, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    base = f"/api/v1/workspaces/{ws_id}"

    with owner:
        device_id, device_token, fingerprint = _pair_ed25519_runner(owner, ws_id, csrf)
        auth_headers = {"Authorization": f"Bearer {device_token}"}

        # 1. R1 runner tickets must reject run_id/session_id scope elevation (403 SCOPE_DENIED)
        assert (
            owner.post(f"{base}/stream-tickets", headers=auth_headers, json={"audience": "runner", "run_id": str(uuid4())}).status_code
            == 403
        )

        # 2. Issue single-use runner ticket
        t1 = str(owner.post(f"{base}/stream-tickets", headers=auth_headers, json={"audience": "runner"}).json()["ticket"])

        # 3. Query-parameter ticket leakage must be rejected (1008)
        with TestClient(app, client=("127.0.0.1", 50001)) as native:
            with pytest.raises(WebSocketDisconnect) as exc_q:
                with native.websocket_connect(f"{base}/ws/runner?ticket={t1}"):
                    pass
            assert exc_q.value.code == 1008

            # 4. Valid hello -> welcome, heartbeat -> heartbeat_ack
            base_env = {
                "v": 1,
                "workspace_id": ws_id,
                "device_id": device_id,
                "session_id": None,
                "run_id": None,
                "job_id": None,
                "fence": None,
                "control_epoch": None,
                "sent_at": datetime.now(UTC).isoformat(),
            }
            with native.websocket_connect(f"{base}/ws/runner") as ws:
                ws.send_json({"v": 1, "type": "auth", "ticket": t1})
                ws.send_json(
                    {
                        **base_env,
                        "message_id": str(uuid4()),
                        "seq": "1",
                        "correlation_id": str(uuid4()),
                        "type": "hello",
                        "payload": {
                            "protocol_min": 1,
                            "protocol_max": 1,
                            "capabilities": ["observe", "extract"],
                            "fingerprint": fingerprint,
                            "last_received_seq": "0",
                            "last_sent_seq": "0",
                        },
                    }
                )
                welcome = ws.receive_json()
                assert welcome["type"] == "welcome"
                assert welcome["seq"] == "1"

                ws.send_json(
                    {
                        **base_env,
                        "message_id": str(uuid4()),
                        "seq": "2",
                        "correlation_id": str(uuid4()),
                        "type": "heartbeat",
                        "payload": {"active_session_ids": [], "last_received_seq": "1", "health": "ready", "capabilities": []},
                    }
                )
                hb_ack = ws.receive_json()
                assert hb_ack["type"] == "heartbeat_ack"
                assert hb_ack["seq"] == "2"

            # 5. Outbound replay via GET /runner/messages
            poll_all = owner.get(f"{base}/runner/messages", headers=auth_headers, params={"after_seq": "0"})
            assert poll_all.status_code == 200
            assert [m["type"] for m in poll_all.json()["items"]] == ["welcome", "heartbeat_ack"]
            assert poll_all.json()["last_seq"] == "2"

            poll_delta = owner.get(f"{base}/runner/messages", headers=auth_headers, params={"after_seq": "1"})
            assert poll_delta.status_code == 200
            assert [m["type"] for m in poll_delta.json()["items"]] == ["heartbeat_ack"]
            assert poll_delta.json()["last_seq"] == "2"

            # 6. Sending heartbeat before hello on a fresh ticket must close with 1008
            t2 = str(owner.post(f"{base}/stream-tickets", headers=auth_headers, json={"audience": "runner"}).json()["ticket"])
            with native.websocket_connect(f"{base}/ws/runner") as ws:
                ws.send_json({"v": 1, "type": "auth", "ticket": t2})
                ws.send_json(
                    {
                        **base_env,
                        "message_id": str(uuid4()),
                        "seq": "3",
                        "correlation_id": str(uuid4()),
                        "type": "heartbeat",
                        "payload": {"active_session_ids": [], "last_received_seq": "2", "health": "ready", "capabilities": []},
                    }
                )
                assert ws.receive()["code"] == 1008

        # 7. Revoke device -> subsequent runner ticket issuance is denied (401)
        rev = owner.delete(
            f"{base}/devices/{device_id}",
            headers={"X-CSRF-Token": csrf, "If-Match": '"1"', "Idempotency-Key": str(uuid4())},
        )
        assert rev.status_code in (200, 204), rev.text
        assert owner.post(f"{base}/stream-tickets", headers=auth_headers, json={"audience": "runner"}).status_code == 401
