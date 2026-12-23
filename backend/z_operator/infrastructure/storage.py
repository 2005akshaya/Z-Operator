"""Private local blob storage for artifacts and reports (never exposes raw paths or signed URLs)."""
from __future__ import annotations

import hashlib
from pathlib import Path
from uuid import UUID, uuid4

DEFAULT_ARTIFACT_ROOT = Path(__file__).resolve().parent.parent.parent / "data" / "artifacts"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MiB per Document 05 §1


class LocalArtifactStore:
    def __init__(self, root: Path | None = None) -> None:
        self.root = (root or DEFAULT_ARTIFACT_ROOT).resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _safe_path(self, object_key: str) -> Path:
        candidate = (self.root / object_key).resolve()
        if not str(candidate).startswith(str(self.root)):
            raise ValueError("Invalid artifact object key path traversal attempt.")
        return candidate

    def put_bytes(self, workspace_id: UUID, content: bytes, ext: str = "bin") -> tuple[str, int, bytes]:
        if len(content) > MAX_UPLOAD_BYTES:
            raise ValueError("Artifact exceeds maximum allowed size.")
        clean_ext = "".join(ch for ch in ext.lower() if ch.isalnum())[:12] or "bin"
        object_key = f"{workspace_id}/{uuid4()}.{clean_ext}"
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


_store: LocalArtifactStore | None = None


def get_artifact_store() -> LocalArtifactStore:
    global _store
    if _store is None:
        _store = LocalArtifactStore()
    return _store
