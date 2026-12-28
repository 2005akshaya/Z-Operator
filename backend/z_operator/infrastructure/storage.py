"""Private blob storage for artifacts and reports."""
from __future__ import annotations

import hashlib
import re
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Protocol
from uuid import UUID, uuid4

import httpx

from z_operator.config import Settings, get_settings

DEFAULT_ARTIFACT_ROOT = Path(__file__).resolve().parent.parent.parent / "data" / "artifacts"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MiB per Document 05 §1


class ArtifactStore(Protocol):
    backend_name: str

    def put_bytes(self, workspace_id: UUID, content: bytes, ext: str = "bin") -> tuple[str, int, bytes]: ...

    def read_bytes(self, object_key: str) -> bytes | None: ...

    def delete_object(self, object_key: str) -> None: ...


def _object_key(workspace_id: UUID, content: bytes, ext: str) -> str:
    if len(content) > MAX_UPLOAD_BYTES:
        raise ValueError("Artifact exceeds maximum allowed size.")
    clean_ext = "".join(ch for ch in ext.lower() if ch.isascii() and ch.isalnum())[:12] or "bin"
    return f"{workspace_id}/{uuid4()}.{clean_ext}"


class LocalArtifactStore:
    backend_name: str = "local_fs"

    def __init__(self, root: Path | None = None) -> None:
        self.root = (root or DEFAULT_ARTIFACT_ROOT).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _safe_path(self, object_key: str) -> Path:
        candidate = (self.root / object_key).resolve()
        if not candidate.is_relative_to(self.root):
            raise ValueError("Invalid artifact object key path traversal attempt.")
        return candidate

    def put_bytes(self, workspace_id: UUID, content: bytes, ext: str = "bin") -> tuple[str, int, bytes]:
        object_key = _object_key(workspace_id, content, ext)
        target = self._safe_path(object_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        digest = hashlib.sha256(content).digest()
        return object_key, len(content), digest

    def read_bytes(self, object_key: str) -> bytes | None:
        target = self._safe_path(object_key)
        if not target.is_file():
            return None
        return target.read_bytes()

    def delete_object(self, object_key: str) -> None:
        target = self._safe_path(object_key)
        if target.is_file():
            target.unlink(missing_ok=True)


class ArtifactStorageError(RuntimeError):
    """Private storage is unavailable. Provider responses are not exposed."""


class SupabaseArtifactStore:
    backend_name: str = "supabase_storage"

    def __init__(self, settings: Settings, *, transport: httpx.BaseTransport | None = None) -> None:
        url = settings.zo_supabase_project_url.rstrip("/")
        bucket = settings.zo_supabase_storage_bucket
        publishable_key = settings.zo_supabase_publishable_key
        if not re.fullmatch(r"https://[a-z0-9]+\.supabase\.co", url) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}", bucket):
            raise ValueError("Supabase artifacts require a hosted project URL and a dedicated private bucket.")
        if (
            not publishable_key.startswith("sb_publishable_")
            or not settings.zo_supabase_storage_email
            or not settings.zo_supabase_storage_password.get_secret_value()
        ):
            raise ValueError("Supabase artifacts require a publishable key and a dedicated storage user.")
        self._bucket = bucket
        self._email = settings.zo_supabase_storage_email
        self._password = settings.zo_supabase_storage_password
        self._client = httpx.Client(base_url=url, headers={"apikey": publishable_key}, timeout=10, trust_env=False, transport=transport)
        self._token = ""
        self._refresh_after = 0.0
        self._lock = Lock()

    def _authorization(self) -> dict[str, str]:
        with self._lock:
            if monotonic() >= self._refresh_after:
                try:
                    response = self._client.post(
                        "/auth/v1/token", params={"grant_type": "password"},
                        json={"email": self._email, "password": self._password.get_secret_value()},
                    )
                    response.raise_for_status()
                    session = response.json()
                    token, lifetime = session["access_token"], int(session["expires_in"])
                    if not isinstance(token, str) or not token or lifetime <= 30:
                        raise ValueError("Invalid storage session")
                    bucket = self._client.get(f"/storage/v1/bucket/{self._bucket}", headers={"Authorization": f"Bearer {token}"})
                    bucket.raise_for_status()
                    if bucket.json()["public"] is not False:
                        raise ArtifactStorageError("The configured artifact bucket must be private.")
                except (httpx.HTTPError, TypeError, ValueError, KeyError):
                    raise ArtifactStorageError("Private artifact storage authentication failed.") from None
                self._token = token
                self._refresh_after = monotonic() + min(lifetime - 30, 600)
            return {"Authorization": f"Bearer {self._token}"}

    def _object_path(self, object_key: str, *, authenticated: bool = False) -> str:
        workspace, separator, filename = object_key.partition("/")
        if not separator or not re.fullmatch(r"[0-9a-f-]{36}", workspace) or not re.fullmatch(r"[0-9a-f-]{36}\.[a-z0-9]{1,12}", filename):
            raise ValueError("Invalid artifact object key.")
        prefix = "authenticated/" if authenticated else ""
        return f"/storage/v1/object/{prefix}{self._bucket}/{object_key}"

    def put_bytes(self, workspace_id: UUID, content: bytes, ext: str = "bin") -> tuple[str, int, bytes]:
        key = _object_key(workspace_id, content, ext)
        try:
            self._client.post(
                self._object_path(key), content=content,
                headers={**self._authorization(), "Content-Type": "application/octet-stream", "x-upsert": "false"},
            ).raise_for_status()
        except httpx.HTTPError:
            raise ArtifactStorageError("Private artifact upload failed.") from None
        return key, len(content), hashlib.sha256(content).digest()

    def read_bytes(self, object_key: str) -> bytes | None:
        try:
            with self._client.stream("GET", self._object_path(object_key, authenticated=True), headers=self._authorization()) as response:
                if response.status_code == 404:
                    return None
                if response.status_code == 400 and b"not_found" in response.read().lower():
                    return None
                response.raise_for_status()
                blob = bytearray()
                for chunk in response.iter_bytes(chunk_size=64 * 1024):
                    if len(blob) + len(chunk) > MAX_UPLOAD_BYTES:
                        raise ArtifactStorageError("Stored artifact exceeds the maximum allowed size.")
                    blob.extend(chunk)
                return bytes(blob)
        except httpx.HTTPError:
            raise ArtifactStorageError("Private artifact download failed.") from None

    def delete_object(self, object_key: str) -> None:
        try:
            response = self._client.delete(self._object_path(object_key), headers=self._authorization())
            if response.status_code == 404 or (response.status_code == 400 and b"not_found" in response.content.lower()):
                return
            response.raise_for_status()
        except httpx.HTTPError:
            raise ArtifactStorageError("Private artifact deletion failed.") from None


_store: ArtifactStore | None = None
_store_lock = Lock()


def get_artifact_store() -> ArtifactStore:
    global _store
    with _store_lock:
        if _store is None:
            settings = get_settings()
            _store = SupabaseArtifactStore(settings) if settings.zo_artifact_backend == "supabase" else LocalArtifactStore()
        return _store
