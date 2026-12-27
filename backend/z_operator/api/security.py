"""Cryptographic helpers: Argon2id passwords, session/CSRF tokens, canonical digests, cursors, If-Match."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

from z_operator.api.errors import ApiProblem

_password_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=65536,  # 64 MiB — safe on 7.73 GB laptop while strong Argon2id
    parallelism=1,
    hash_len=32,
    salt_len=16,
)

_IDEMPOTENCY_KEY_RE = re.compile(r"^[A-Za-z0-9._:/-]{16,128}$")
_IF_MATCH_RE = re.compile(r'^"([1-9][0-9]*)"$')


def hash_password(password: str) -> str:
    return str(_password_hasher.hash(password))


def verify_password(password_hash: str, candidate: str) -> bool:
    try:
        return bool(_password_hasher.verify(password_hash, candidate))
    except VerifyMismatchError:
        return False
    except Exception:
        return False


def generate_opaque_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256_bytes(value: str | bytes) -> bytes:
    raw = value.encode("utf-8") if isinstance(value, str) else value
    return hashlib.sha256(raw).digest()


def sha256_hex(value: str | bytes) -> str:
    return sha256_bytes(value).hex()


def canonical_json_bytes(obj: Any) -> bytes:
    return json.dumps(
        obj,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        default=str,
    ).encode("utf-8")


def canonical_json_sha256(obj: Any) -> bytes:
    return sha256_bytes(canonical_json_bytes(obj))


def derive_csrf_token(session_id: UUID | str, secret: str) -> str:
    """Deterministically derive a session-bound CSRF token using HMAC-SHA256.

    Because the server stores SHA-256(csrf_token) in auth_sessions.csrf_hash,
    GET /api/v1/auth/session can restore the exact active csrf_token on page
    reload without mutating DB state or weakening CSRF protection.
    """
    msg = f"zo-csrf-v1:{session_id}".encode()
    digest = hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def verify_csrf_token(expected_csrf_hash: bytes, provided_token: str | None) -> bool:
    if not provided_token:
        return False
    candidate_hash = sha256_bytes(provided_token)
    return hmac.compare_digest(expected_csrf_hash, candidate_hash)


def validate_idempotency_key(raw_key: str | None) -> str:
    if not raw_key or not _IDEMPOTENCY_KEY_RE.match(raw_key):
        raise ApiProblem(
            status=400,
            code="BAD_REQUEST",
            title="Invalid Idempotency-Key",
            detail="A valid Idempotency-Key header (16-128 ASCII characters) is required.",
        )
    return raw_key


def parse_if_match(raw_header: str | None) -> int:
    if not raw_header:
        raise ApiProblem(
            status=428,
            code="PRECONDITION_REQUIRED",
            title="Precondition required",
            detail="An If-Match header with the current quoted decimal revision is required.",
        )
    m = _IF_MATCH_RE.match(raw_header.strip())
    if not m:
        raise ApiProblem(
            status=400,
            code="BAD_REQUEST",
            title="Invalid If-Match header",
            detail='If-Match must be a quoted positive decimal revision, e.g. "1".',
        )
    return int(m.group(1))


def encode_cursor(
    *,
    secret: str,
    actor_id: str,
    workspace_id: str,
    route: str,
    filters: dict[str, Any],
    created_at: datetime,
    row_id: UUID,
    ttl_seconds: int = 3600,
) -> str:
    exp = int((datetime.now(UTC) + timedelta(seconds=ttl_seconds)).timestamp())
    payload = {
        "a": actor_id,
        "w": workspace_id,
        "r": route,
        "f": filters,
        "t": created_at.astimezone(UTC).isoformat(),
        "i": str(row_id),
        "e": exp,
    }
    raw = canonical_json_bytes(payload)
    sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).digest()
    blob = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig_b64 = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{blob}.{sig_b64}"


def _pad_b64(value: str) -> str:
    return value + "=" * ((4 - len(value) % 4) % 4)


def decode_cursor(
    *,
    token: str,
    secret: str,
    actor_id: str,
    workspace_id: str,
    route: str,
    filters: dict[str, Any],
) -> tuple[datetime, UUID]:
    try:
        blob_b64, sig_b64 = token.split(".", 1)
        raw = base64.urlsafe_b64decode(_pad_b64(blob_b64))
        sig = base64.urlsafe_b64decode(_pad_b64(sig_b64))
    except Exception as exc:
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor is malformed.",
        ) from exc

    expected_sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_sig, sig):
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor signature verification failed.",
        )

    try:
        payload = json.loads(raw.decode("utf-8"))
        if (
            payload.get("a") != actor_id
            or payload.get("w") != workspace_id
            or payload.get("r") != route
            or payload.get("f") != filters
        ):
            raise ApiProblem(
                status=400,
                code="CURSOR_INVALID",
                title="Cursor scope mismatch",
                detail="Pagination cursor does not match the current actor, workspace, or filters.",
            )
        if int(payload["e"]) < int(datetime.now(UTC).timestamp()):
            raise ApiProblem(
                status=410,
                code="CURSOR_EXPIRED",
                title="Cursor expired",
                detail="Pagination cursor has expired; re-fetch from the start.",
            )
        return datetime.fromisoformat(payload["t"]), UUID(payload["i"])
    except ApiProblem:
        raise
    except Exception as exc:
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor payload is invalid.",
        ) from exc


def encode_int_cursor(
    *,
    secret: str,
    actor_id: str,
    workspace_id: str,
    route: str,
    filters: dict[str, Any],
    sort_int: int,
    row_id: UUID,
    ttl_seconds: int = 3600,
) -> str:
    exp = int((datetime.now(UTC) + timedelta(seconds=ttl_seconds)).timestamp())
    payload = {
        "a": actor_id,
        "w": workspace_id,
        "r": route,
        "f": filters,
        "n": int(sort_int),
        "i": str(row_id),
        "e": exp,
    }
    raw = canonical_json_bytes(payload)
    sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).digest()
    blob = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig_b64 = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{blob}.{sig_b64}"


def decode_int_cursor(
    *,
    token: str,
    secret: str,
    actor_id: str,
    workspace_id: str,
    route: str,
    filters: dict[str, Any],
) -> tuple[int, UUID]:
    try:
        blob_b64, sig_b64 = token.split(".", 1)
        raw = base64.urlsafe_b64decode(_pad_b64(blob_b64))
        sig = base64.urlsafe_b64decode(_pad_b64(sig_b64))
    except Exception as exc:
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor is malformed.",
        ) from exc

    expected_sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_sig, sig):
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor signature verification failed.",
        )

    try:
        payload = json.loads(raw.decode("utf-8"))
        if (
            payload.get("a") != actor_id
            or payload.get("w") != workspace_id
            or payload.get("r") != route
            or payload.get("f") != filters
        ):
            raise ApiProblem(
                status=400,
                code="CURSOR_INVALID",
                title="Cursor scope mismatch",
                detail="Pagination cursor does not match the current actor, workspace, or filters.",
            )
        if int(payload["e"]) < int(datetime.now(UTC).timestamp()):
            raise ApiProblem(
                status=410,
                code="CURSOR_EXPIRED",
                title="Cursor expired",
                detail="Pagination cursor has expired; re-fetch from the start.",
            )
        return int(payload["n"]), UUID(payload["i"])
    except ApiProblem:
        raise
    except Exception as exc:
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor payload is invalid.",
        ) from exc


def encode_str_cursor(
    *,
    secret: str,
    actor_id: str,
    workspace_id: str,
    route: str,
    filters: dict[str, Any],
    sort_str: str,
    row_id: UUID,
    ttl_seconds: int = 3600,
) -> str:
    exp = int((datetime.now(UTC) + timedelta(seconds=ttl_seconds)).timestamp())
    payload = {
        "a": actor_id,
        "w": workspace_id,
        "r": route,
        "f": filters,
        "s": str(sort_str),
        "i": str(row_id),
        "e": exp,
    }
    raw = canonical_json_bytes(payload)
    sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).digest()
    blob = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig_b64 = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"{blob}.{sig_b64}"


def decode_str_cursor(
    *,
    token: str,
    secret: str,
    actor_id: str,
    workspace_id: str,
    route: str,
    filters: dict[str, Any],
) -> tuple[str, UUID]:
    try:
        blob_b64, sig_b64 = token.split(".", 1)
        raw = base64.urlsafe_b64decode(_pad_b64(blob_b64))
        sig = base64.urlsafe_b64decode(_pad_b64(sig_b64))
    except Exception as exc:
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor is malformed.",
        ) from exc

    expected_sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_sig, sig):
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor signature verification failed.",
        )

    try:
        payload = json.loads(raw.decode("utf-8"))
        if (
            payload.get("a") != actor_id
            or payload.get("w") != workspace_id
            or payload.get("r") != route
            or payload.get("f") != filters
        ):
            raise ApiProblem(
                status=400,
                code="CURSOR_INVALID",
                title="Cursor scope mismatch",
                detail="Pagination cursor does not match the current actor, workspace, or filters.",
            )
        if int(payload["e"]) < int(datetime.now(UTC).timestamp()):
            raise ApiProblem(
                status=410,
                code="CURSOR_EXPIRED",
                title="Cursor expired",
                detail="Pagination cursor has expired; re-fetch from the start.",
            )
        return str(payload["s"]), UUID(payload["i"])
    except ApiProblem:
        raise
    except Exception as exc:
        raise ApiProblem(
            status=400,
            code="CURSOR_INVALID",
            title="Invalid cursor",
            detail="Pagination cursor payload is invalid.",
        ) from exc
