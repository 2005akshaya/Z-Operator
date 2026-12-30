"""Windows companion v4. Only this process handles private keys and runner credentials."""
from __future__ import annotations

import hashlib
import http.client
import json
import re
import sys
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from companion.keystore import CompanionIdentity, ProtectedKeyStore

HOST = "z-operator-pilot-c9bh.onrender.com"
ORIGIN = "https://" + HOST


def _request(path: str, *, body: dict[str, str] | None = None, token: str | None = None) -> tuple[int, dict[str, Any]]:
    # HTTPSConnection does not follow redirects. Never forward a token to another origin.
    conn = http.client.HTTPSConnection(HOST, timeout=20)
    try:
        if token:
            conn.request("GET", path, headers={"Authorization": "Bearer " + token})
        else:
            conn.request("POST", path, json.dumps(body), {"Content-Type": "application/json"})
        response = conn.getresponse()
        if token or response.status != 200:
            return response.status, {}
        return response.status, json.loads(response.read(16384))
    finally:
        conn.close()


def pending_store(store: ProtectedKeyStore) -> ProtectedKeyStore:
    return ProtectedKeyStore(store.path.with_name(store.path.name + ".pending"))


def _error(code: str) -> dict[str, Any]:
    return {"ok": False, "code": code}


def handle(store: ProtectedKeyStore, msg: dict[str, Any]) -> dict[str, Any]:
    if sys.platform != "win32" or msg.get("v") != 4:
        return _error("UNSUPPORTED")
    try:
        # Chrome starts a process per sendNativeMessage. Serialize joins across tabs.
        import msvcrt

        store.path.parent.mkdir(parents=True, exist_ok=True)
        with store.path.with_suffix(".lock").open("a+b") as lock:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            return _dispatch(store, msg)
    except (OSError, http.client.HTTPException, ValueError, TypeError, AttributeError, KeyError):
        return _error("CHECK_CONNECTION")


def _dispatch(store: ProtectedKeyStore, msg: dict[str, Any]) -> dict[str, Any]:
    action = msg["type"]
    current = store.load()
    if action == "pairing.check":
        if not current:
            return {"ok": True, "paired": False}
        if current.api_base_url != ORIGIN:
            return _error("OTHER_SERVER")
        ws = UUID(current.workspace_id)
        status, _ = _request(f"/api/v1/workspaces/{ws}/runner/messages?limit=1", token=current.device_token)
        if status == 200:
            return {"ok": True, **current.public_summary()}
        return _error("SESSION_ENDED" if status == 401 else "CHECK_CONNECTION")

    if current:
        return _error("ALREADY_PAIRED")
    workspace = str(UUID(msg["workspace_id"]))
    pending = pending_store(store)
    if action == "pairing.start":
        key = Ed25519PrivateKey.generate()
        public = "ed25519:" + key.public_key().public_bytes_raw().hex()
        fingerprint = hashlib.sha256(public.encode()).hexdigest()[:16].upper()
        pending.save(CompanionIdentity(ORIGIN, workspace, "", fingerprint, key.private_bytes_raw().hex(), public, ""))
        return {"ok": True, "public_key": public, "fingerprint": fingerprint}

    if action != "pairing.exchange":
        return _error("UNSUPPORTED")
    identity = pending.load()
    if (not identity or identity.workspace_id != workspace or identity.fingerprint != msg["fingerprint"]
            or not re.fullmatch("[0-9a-f]{48}", msg["challenge"])):
        return _error("PAIRING_MISMATCH")
    pairing = str(UUID(msg["pairing_id"]))
    device = str(UUID(msg["device_id"]))
    proof = {"challenge": msg["challenge"], "public_key": identity.public_key, "client_nonce": str(uuid4())}
    payload = {**proof, "workspace_id": workspace, "pairing_id": pairing, "purpose": "zoperator-runner-pairing-v1"}
    key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(identity.private_key_hex))
    signed = key.sign(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode())
    proof["signature"] = "ed25519sig:" + signed.hex()
    status, data = _request(f"/api/v1/workspaces/{workspace}/devices/pairings/{pairing}/exchange", body=proof)
    if (status != 200 or data.get("device_id") != device or data.get("audience") != "runner"
            or "runner.v1" not in data.get("scopes", []) or not data.get("token")):
        return _error("EXCHANGE_FAILED")
    active = replace(identity, device_id=device, device_token=data["token"])
    store.save(active)
    pending.wipe()
    return {"ok": True, **active.public_summary()}
