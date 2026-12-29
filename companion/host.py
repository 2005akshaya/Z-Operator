"""Z-Operator R2 Native Messaging Host (zero shell bridge, strict RunnerEnvelope forwarding).

Handles typed requests from the allowlisted MV3 extension over Chrome Native Messaging stdio framing:
- `status`: returns non-secret pairing summary (never returns private key or device bearer token).
- `tab.attach` / `tab.detach`: records active attached tab/origin in memory.
- `recording.event`: re-sanitizes & forwards consented event to `POST /runner/messages` as a RunnerEnvelope.
- `discovery.signal`: forwards consented minimized signal to `POST /runner/messages` as a RunnerEnvelope.
- `device.revoke`: wipes protected local keystore and clears attached tab state.
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from companion.keystore import CompanionIdentity, ProtectedKeyStore
from companion.protocol import NativeFramingError, read_native_message, write_native_message

SECRET_FIELD_RE = re.compile(
    r"(password|passwd|pwd|secret|token|otp|cvv|cvc|ssn|api[_-]?key|cookie|authorization|bearer|pin|credit[_-]?card)",
    re.IGNORECASE,
)
PLACEHOLDER_RE = re.compile(r"^\{\{[a-zA-Z0-9_.-]+\}\}$")

HttpPoster = Callable[[str, dict[str, str], dict[str, Any]], tuple[int, dict[str, Any]]]


def _default_http_post(url: str, headers: dict[str, str], body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    if not url.startswith(("http://", "https://")):
        raise ValueError("Companion API URL must use http:// or https://.")
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={**headers, "Content-Type": "application/json"}, method="POST")  # noqa: S310
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310
            raw = resp.read().decode("utf-8")
            return int(resp.status), json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = {"detail": raw}
        return int(exc.code), parsed


def _contains_secret(obj: Any) -> bool:
    if isinstance(obj, dict):
        for k, v in obj.items():
            if SECRET_FIELD_RE.search(str(k)) or k in ("raw_value", "value", "cookies", "html"):
                return True
            if _contains_secret(v):
                return True
    elif isinstance(obj, list):
        return any(_contains_secret(item) for item in obj)
    elif isinstance(obj, str):
        return bool(SECRET_FIELD_RE.search(obj))
    return False


class NativeCompanionHost:
    def __init__(self, keystore: ProtectedKeyStore, *, http_post: HttpPoster | None = None) -> None:
        self.keystore = keystore
        self.http_post: HttpPoster = http_post or _default_http_post
        self.attached_tab_id: int | None = None
        self.attached_origin: str | None = None

    def _next_envelope(self, ident: CompanionIdentity, msg_type: str, payload: dict[str, Any]) -> tuple[CompanionIdentity, dict[str, Any]]:
        next_seq = ident.last_sent_seq + 1
        updated = CompanionIdentity(
            api_base_url=ident.api_base_url,
            workspace_id=ident.workspace_id,
            device_id=ident.device_id,
            fingerprint=ident.fingerprint,
            private_key_hex=ident.private_key_hex,
            public_key=ident.public_key,
            device_token=ident.device_token,
            last_sent_seq=next_seq,
        )
        envelope = {
            "v": 1,
            "message_id": str(uuid4()),
            "seq": str(next_seq),
            "workspace_id": ident.workspace_id,
            "device_id": ident.device_id,
            "session_id": None,
            "run_id": None,
            "job_id": None,
            "fence": None,
            "control_epoch": None,
            "correlation_id": str(uuid4()),
            "sent_at": datetime.now(UTC).isoformat(),
            "type": msg_type,
            "payload": payload,
        }
        return updated, envelope

    def handle_request(self, msg: dict[str, Any]) -> dict[str, Any]:
        req_type = str(msg.get("type") or "")
        if req_type in ("pairing.start", "pairing.exchange", "pairing.check"):
            from companion.pairing import handle
            return handle(self.keystore, msg)
        if req_type == "status":
            ident = self.keystore.load()
            if ident is None:
                return {"ok": True, "paired": False, "attached_origin": self.attached_origin}
            return {"ok": True, **ident.public_summary(), "attached_origin": self.attached_origin}

        if req_type == "tab.attach":
            origin = str(msg.get("origin") or "")
            tab_id = msg.get("tab_id")
            if not origin.startswith(("http://", "https://")) or not isinstance(tab_id, int):
                return {"ok": False, "code": "INVALID_TAB_SCOPE"}
            self.attached_tab_id = tab_id
            self.attached_origin = origin
            return {"ok": True, "attached_tab_id": tab_id, "attached_origin": origin}

        if req_type == "tab.detach":
            self.attached_tab_id = None
            self.attached_origin = None
            return {"ok": True, "detached": True}

        if req_type == "device.revoke":
            from companion.pairing import pending_store
            pending_store(self.keystore).wipe()
            self.attached_tab_id = None
            self.attached_origin = None
            self.keystore.wipe()
            return {"ok": True, "revoked": True}

        if req_type == "recording.event":
            ident = self.keystore.load()
            if ident is None:
                return {"ok": False, "code": "NOT_PAIRED"}
            event = msg.get("event")
            if not isinstance(event, dict) or _contains_secret(event):
                return {"ok": False, "code": "SECRET_FIELD_EXCLUDED"}
            placeholder = event.get("value_placeholder")
            if placeholder is not None and not PLACEHOLDER_RE.match(str(placeholder)):
                return {"ok": False, "code": "RAW_VALUE_FORBIDDEN"}
            updated, envelope = self._next_envelope(
                ident,
                "recording.event",
                {
                    "recording_id": str(msg.get("recording_id") or ""),
                    "seq": int(msg.get("seq") or 0),
                    "action_kind": str(event.get("action_kind") or ""),
                    "target": event.get("target") or {},
                    "value_placeholder": placeholder,
                    "origin": str(msg.get("origin") or self.attached_origin or ""),
                },
            )
            url = f"{ident.api_base_url.rstrip('/')}/api/v1/workspaces/{ident.workspace_id}/runner/messages"
            status_code, body = self.http_post(url, {"Authorization": f"Bearer {ident.device_token}"}, envelope)
            if status_code == 200 and body.get("status") in ("accepted", "duplicate"):
                self.keystore.save(updated)
                return {"ok": True, "ack": body}
            return {"ok": False, "code": body.get("code", "RECORDING_REJECTED"), "status": status_code, "detail": body.get("detail")}

        if req_type == "discovery.signal":
            ident = self.keystore.load()
            if ident is None:
                return {"ok": False, "code": "NOT_PAIRED"}
            signal = msg.get("signal")
            if not isinstance(signal, dict) or _contains_secret(signal):
                return {"ok": False, "code": "SECRET_FIELD_EXCLUDED"}
            updated, envelope = self._next_envelope(
                ident,
                "discovery.signal",
                {
                    "site_id": str(msg.get("site_id") or ""),
                    "consent_id": str(msg.get("consent_id") or ""),
                    "signal": signal,
                },
            )
            url = f"{ident.api_base_url.rstrip('/')}/api/v1/workspaces/{ident.workspace_id}/runner/messages"
            status_code, body = self.http_post(url, {"Authorization": f"Bearer {ident.device_token}"}, envelope)
            if status_code == 200 and body.get("status") in ("accepted", "duplicate"):
                self.keystore.save(updated)
                return {"ok": True, "ack": body}
            return {"ok": False, "code": body.get("code", "DISCOVERY_REJECTED"), "status": status_code, "detail": body.get("detail")}

        return {"ok": False, "code": "UNSUPPORTED_OPERATION"}


def run_stdio_loop(keystore_path: Path | None = None) -> int:
    configured_path = os.environ.get("ZO_NATIVE_KEYSTORE_PATH")
    store_path = keystore_path or (Path(configured_path) if configured_path else (
        Path.home() / "AppData" / "Local" / "z-operator" / "companion-identity.dpapi.json"
    ))
    host = NativeCompanionHost(ProtectedKeyStore(store_path))
    stdin = sys.stdin.buffer
    stdout = sys.stdout.buffer
    while True:
        try:
            msg = read_native_message(stdin)
        except NativeFramingError as exc:
            write_native_message(stdout, {"ok": False, "code": "INVALID_FRAME", "detail": str(exc)})
            return 1
        if msg is None:
            return 0
        write_native_message(stdout, host.handle_request(msg))


if __name__ == "__main__":
    sys.exit(run_stdio_loop())
