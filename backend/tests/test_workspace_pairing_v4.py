"""Local native messages against the existing FastAPI/PostgreSQL pairing endpoints."""
import json
import sys
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from companion import pairing
from companion.host import NativeCompanionHost
from companion.keystore import ProtectedKeyStore
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver


@pytest.mark.skipif(sys.platform != "win32", reason="Windows companion uses DPAPI and msvcrt")
def test_workspace_pairing_v4(
    test_settings: Settings,
    db_registry: DatabaseRegistry,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = create_app(test_settings)
    owner, _, ws, csrf, *_ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    store = ProtectedKeyStore(tmp_path / "qa.json")
    host = NativeCompanionHost(store)
    start: dict[str, Any] = dict(type="pairing.start", v=4, workspace_id=ws)
    check: dict[str, Any] = dict(type="pairing.check", v=4)
    base = f"/api/v1/workspaces/{ws}/devices"

    def headers() -> dict[str, str]:
        return {"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())}

    def request(path: str, *, body: dict[str, Any] | None = None, token: str | None = None) -> tuple[int, dict[str, Any]]:
        if token:
            response = owner.get(path, headers={"Authorization": f"Bearer {token}"})
            return response.status_code, {}
        response = owner.post(path, json=body)
        return response.status_code, dict(response.json())

    monkeypatch.setattr(pairing, "_request", request)
    with owner:
        assert not host.handle_request({**start, "v": 3})["ok"]
        key = host.handle_request(start)
        assert set(key) == {"ok", "public_key", "fingerprint"}
        created = owner.post(base + "/pairings", headers=headers(), json={
            "kind": "companion", "name": "QA laptop", "public_key": key["public_key"],
        })
        assert created.status_code == 201
        challenge = created.json()
        assert challenge["fingerprint"] == key["fingerprint"]
        msg = dict(type="pairing.exchange", workspace_id=ws, v=4,
                   **{k: challenge[k] for k in ("pairing_id", "device_id", "fingerprint", "challenge")})
        assert not host.handle_request({**msg, "workspace_id": str(uuid4())})["ok"]
        assert not host.handle_request({**msg, "fingerprint": "wrong"})["ok"]
        assert not host.handle_request(msg)["ok"]
        assert store.load() is None
        approved = owner.post(base + "/pairings/" + msg["pairing_id"] + "/approve", headers=headers(), json={})
        assert approved.status_code == 200
        assert not host.handle_request({**msg, "challenge": "0" * 48})["ok"]
        reply = host.handle_request(msg)
        assert reply["paired"] and reply["device_id"] == msg["device_id"]
        assert not host.handle_request(msg)["ok"]
        assert not host.handle_request(start)["ok"]
        restored = NativeCompanionHost(ProtectedKeyStore(store.path))
        assert restored.handle_request(check)["paired"]
        loaded = store.load()
        assert loaded is not None
        for secret in (loaded.device_token, loaded.private_key_hex):
            assert secret not in json.dumps(reply) and secret not in store.path.read_text()
        assert owner.delete(base + "/" + msg["device_id"], headers=headers()).status_code == 204
        assert restored.handle_request(check)["code"] == "SESSION_ENDED"
        assert restored.handle_request({"type": "device.revoke"})["ok"]
        assert not restored.handle_request(check)["paired"]
