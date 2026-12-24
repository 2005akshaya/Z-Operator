"""Protected local key & token store for the R2 native companion (DPAPI on Windows, 0600 on POSIX).

Never exposes raw private keys or device bearer tokens back to the MV3 extension.
"""

from __future__ import annotations

import base64
import ctypes
import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any


class _DataBlob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi_protect(plaintext: bytes) -> bytes:
    if sys.platform != "win32":
        return plaintext
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(plaintext, len(plaintext))
    in_blob = _DataBlob(len(plaintext), buf)
    out_blob = _DataBlob()
    if not crypt32.CryptProtectData(ctypes.byref(in_blob), "Z-Operator Companion", None, None, None, 0, ctypes.byref(out_blob)):
        raise OSError("Windows DPAPI CryptProtectData failed.")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def _dpapi_unprotect(ciphertext: bytes) -> bytes:
    if sys.platform != "win32":
        return ciphertext
    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(ciphertext, len(ciphertext))
    in_blob = _DataBlob(len(ciphertext), buf)
    out_blob = _DataBlob()
    if not crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
        raise OSError("Windows DPAPI CryptUnprotectData failed.")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


@dataclass(frozen=True)
class CompanionIdentity:
    api_base_url: str
    workspace_id: str
    device_id: str
    fingerprint: str
    private_key_hex: str
    public_key: str
    device_token: str
    last_sent_seq: int = 0

    def public_summary(self) -> dict[str, Any]:
        """Safe non-secret summary returned to the MV3 extension popup."""
        return {
            "paired": True,
            "api_base_url": self.api_base_url,
            "workspace_id": self.workspace_id,
            "device_id": self.device_id,
            "fingerprint": self.fingerprint,
            "last_sent_seq": str(self.last_sent_seq),
        }


class ProtectedKeyStore:
    def __init__(self, path: Path) -> None:
        self.path = path

    def save(self, identity: CompanionIdentity) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        raw = json.dumps(
            {
                "api_base_url": identity.api_base_url,
                "workspace_id": identity.workspace_id,
                "device_id": identity.device_id,
                "fingerprint": identity.fingerprint,
                "private_key_hex": identity.private_key_hex,
                "public_key": identity.public_key,
                "device_token": identity.device_token,
                "last_sent_seq": identity.last_sent_seq,
            },
            sort_keys=True,
        ).encode("utf-8")
        protected = _dpapi_protect(raw)
        envelope = {
            "v": 1,
            "protection": "win32_dpapi" if sys.platform == "win32" else "posix_0600",
            "blob_b64": base64.b64encode(protected).decode("ascii"),
        }
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(envelope), encoding="utf-8")
        if sys.platform != "win32":
            os.chmod(tmp, 0o600)
        tmp.replace(self.path)

    def load(self) -> CompanionIdentity | None:
        if not self.path.exists():
            return None
        envelope = json.loads(self.path.read_text(encoding="utf-8"))
        blob = base64.b64decode(envelope["blob_b64"])
        raw = _dpapi_unprotect(blob)
        data = json.loads(raw.decode("utf-8"))
        return CompanionIdentity(
            api_base_url=str(data["api_base_url"]),
            workspace_id=str(data["workspace_id"]),
            device_id=str(data["device_id"]),
            fingerprint=str(data["fingerprint"]),
            private_key_hex=str(data["private_key_hex"]),
            public_key=str(data["public_key"]),
            device_token=str(data["device_token"]),
            last_sent_seq=int(data.get("last_sent_seq", 0)),
        )

    def wipe(self) -> None:
        if self.path.exists():
            self.path.unlink()
