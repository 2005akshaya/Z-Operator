"""FastAPI dependencies for session auth, CSRF/Origin checks, workspace RBAC, idempotency, and audit."""
from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import Depends, Request
from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.api.security import (
    canonical_json_sha256,
    derive_csrf_token,
    sha256_bytes,
    validate_idempotency_key,
    verify_csrf_token,
)
from z_operator.config import Settings, get_settings
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry


@dataclass(frozen=True)
class AuthSessionContext:
    session_id: UUID
    user_id: UUID
    email: str
    name: str
    locale: str
    timezone: str
    user_status: str
    verified_at: datetime | None
    expires_at: datetime
    csrf_hash: bytes
    csrf_token: str


@dataclass(frozen=True)
class WorkspacePrincipal:
    session: AuthSessionContext
    workspace_id: UUID
    member_id: UUID
    capabilities: frozenset[str]


def verify_origin_and_fetch_site(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    """Enforce exact Origin allowlist and Sec-Fetch-Site isolation (no wildcard credentialed CORS)."""
    origin = request.headers.get("origin")
    if origin is not None:
        normalized = origin.strip().rstrip("/")
        if normalized not in settings.allowed_origins_set:
            raise ApiProblem(
                status=403,
                code="CSRF_INVALID",
                title="Origin denied",
                detail="Request Origin is not in the configured allowlist.",
            )

    sec_fetch_site = request.headers.get("sec-fetch-site")
    if sec_fetch_site is not None:
        sfs = sec_fetch_site.strip().lower()
        if sfs not in ("same-origin", "none"):
            # Allow cross-port loopback dev only if Origin was explicitly allowlisted above
            if not (origin is not None and origin.strip().rstrip("/") in settings.allowed_origins_set):
                raise ApiProblem(
                    status=403,
                    code="CSRF_INVALID",
                    title="Cross-site request rejected",
                    detail="Cross-site browser requests are not permitted for session endpoints.",
                )


def authenticate_session_on_conn(
    conn: Connection,
    *,
    request: Request,
    settings: Settings,
) -> AuthSessionContext:
    """Validate HttpOnly session cookie using an already-open zo_auth transaction."""
    raw_token = request.cookies.get(settings.zo_cookie_name)
    if not raw_token:
        raise ApiProblem(
            status=401,
            code="SESSION_EXPIRED",
            title="Authentication required",
            detail="Active session cookie is missing or expired.",
        )

    token_hash = sha256_bytes(raw_token)
    row = conn.execute(
        text("SELECT * FROM zo.auth_get_session_by_token_hash(:th)"),
        {"th": token_hash},
    ).mappings().first()

    if row is None:
        raise ApiProblem(
            status=401,
            code="SESSION_EXPIRED",
            title="Session invalid",
            detail="Active session cookie is invalid or expired.",
        )

    now = datetime.now(UTC)
    if (
        row["revoked_at"] is not None
        or row["expires_at"] <= now
        or row["user_status"] != "active"
    ):
        raise ApiProblem(
            status=401,
            code="SESSION_EXPIRED",
            title="Session expired",
            detail="Active session has expired or been revoked.",
        )

    derived_csrf = derive_csrf_token(token_hash.hex(), settings.zo_csrf_secret)
    return AuthSessionContext(
        session_id=row["session_id"],
        user_id=row["user_id"],
        email=str(row["email"]),
        name=str(row["name"]),
        locale=str(row["locale"]),
        timezone=str(row["timezone"]),
        user_status=str(row["user_status"]),
        verified_at=row["verified_at"],
        expires_at=row["expires_at"],
        csrf_hash=bytes(row["csrf_hash"]),
        csrf_token=derived_csrf,
    )


def require_session(
    request: Request,
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AuthSessionContext:
    """Validate HttpOnly session cookie against zo_auth SECURITY DEFINER lookup."""
    with db.auth_tx() as conn:
        return authenticate_session_on_conn(conn, request=request, settings=settings)


def require_csrf(
    request: Request,
    session: AuthSessionContext = Depends(require_session),
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
) -> AuthSessionContext:
    """Enforce mandatory X-CSRF-Token header matching auth_sessions.csrf_hash."""
    provided = request.headers.get("x-csrf-token")
    if not verify_csrf_token(session.csrf_hash, provided):
        raise ApiProblem(
            status=403,
            code="CSRF_INVALID",
            title="CSRF token invalid",
            detail="A valid X-CSRF-Token header bound to the active session is required.",
        )
    return session


def _resolve_workspace_principal_from_member_row(
    *,
    workspace_id: UUID,
    session: AuthSessionContext,
    member_row: Any,
    db: DatabaseRegistry,
) -> WorkspacePrincipal:
    if member_row is None:
        raise ApiProblem(
            status=404,
            code="NOT_FOUND",
            title="Resource not found",
            detail="The requested workspace does not exist or is not accessible.",
        )

    if member_row["status"] != "active":
        raise ApiProblem(
            status=403,
            code="SCOPE_DENIED",
            title="Membership inactive",
            detail="Your membership in this workspace is suspended or revoked.",
        )

    member_id = member_row["member_id"]
    with db.tenant_tx(
        workspace_id=workspace_id,
        member_id=member_id,
        user_id=session.user_id,
    ) as conn:
        cap_rows = conn.execute(
            text(
                "SELECT DISTINCT p.code "
                "FROM zo.member_roles mr "
                "JOIN zo.role_permissions rp ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id "
                "JOIN zo.permissions p ON p.id = rp.permission_id "
                "WHERE mr.workspace_id = :wsid AND mr.member_id = :mid"
            ),
            {"wsid": str(workspace_id), "mid": str(member_id)},
        ).scalars().all()

    return WorkspacePrincipal(
        session=session,
        workspace_id=workspace_id,
        member_id=member_id,
        capabilities=frozenset(str(c) for c in cap_rows),
    )


def _resolve_workspace_principal(
    *,
    workspace_id: UUID,
    session: AuthSessionContext,
    db: DatabaseRegistry,
) -> WorkspacePrincipal:
    """Resolve active workspace membership and server-authoritative capabilities."""
    with db.auth_tx() as conn:
        member_row = conn.execute(
            text("SELECT member_id, status FROM zo.auth_resolve_member(:uid, :wsid)"),
            {"uid": str(session.user_id), "wsid": str(workspace_id)},
        ).mappings().first()

    return _resolve_workspace_principal_from_member_row(
        workspace_id=workspace_id,
        session=session,
        member_row=member_row,
        db=db,
    )


def require_workspace_member(
    workspace_id: UUID,
    request: Request,
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkspacePrincipal:
    # Single zo_auth transaction resolves both session cookie and workspace membership
    with db.auth_tx() as conn:
        session = authenticate_session_on_conn(conn, request=request, settings=settings)
        member_row = conn.execute(
            text("SELECT member_id, status FROM zo.auth_resolve_member(:uid, :wsid)"),
            {"uid": str(session.user_id), "wsid": str(workspace_id)},
        ).mappings().first()
    return _resolve_workspace_principal_from_member_row(
        workspace_id=workspace_id,
        session=session,
        member_row=member_row,
        db=db,
    )


def require_workspace_member_csrf(
    workspace_id: UUID,
    request: Request,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkspacePrincipal:
    with db.auth_tx() as conn:
        session = authenticate_session_on_conn(conn, request=request, settings=settings)
        provided = request.headers.get("x-csrf-token")
        if not verify_csrf_token(session.csrf_hash, provided):
            raise ApiProblem(
                status=403,
                code="CSRF_INVALID",
                title="CSRF token invalid",
                detail="A valid X-CSRF-Token header bound to the active session is required.",
            )
        member_row = conn.execute(
            text("SELECT member_id, status FROM zo.auth_resolve_member(:uid, :wsid)"),
            {"uid": str(session.user_id), "wsid": str(workspace_id)},
        ).mappings().first()
    return _resolve_workspace_principal_from_member_row(
        workspace_id=workspace_id,
        session=session,
        member_row=member_row,
        db=db,
    )


def require_capability(principal: WorkspacePrincipal, *any_of: str) -> None:
    if not any(cap in principal.capabilities for cap in any_of):
        raise ApiProblem(
            status=403,
            code="SCOPE_DENIED",
            title="Insufficient permissions",
            detail="Your workspace role does not permit this operation.",
        )


def check_idempotency(
    conn: Connection,
    *,
    workspace_id: UUID,
    principal_key: str,
    route: str,
    raw_idem_key: str | None,
    canonical_payload: Any,
) -> tuple[str, bytes, tuple[int, Any] | None]:
    """Atomically guard idempotency inside the active tenant transaction.

    Acquires a transaction-scoped PostgreSQL advisory lock keyed on
    (workspace_id, principal_key, route, idem_key) so concurrent requests with
    the same Idempotency-Key serialize cleanly:
      - If the first transaction commits, the second replays the cached response
        (or raises 409 IDEMPOTENCY_CONFLICT if the canonical digest differs).
      - If the first transaction rolls back, the lock releases with no committed
        record and the second transaction proceeds cleanly.
      - If an existing record is expired (expires_at <= now()), it is cleared so
        the key may be reused.
    """
    idem_key = validate_idempotency_key(raw_idem_key)
    req_digest = canonical_json_sha256(canonical_payload)

    lock_key = f"{workspace_id}|{principal_key}|{route}|{idem_key}"
    conn.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:lk, 0))"),
        {"lk": lock_key},
    )

    existing = conn.execute(
        text(
            "SELECT id, request_digest, response_status, response_body, expires_at "
            "FROM zo.idempotency_records "
            "WHERE workspace_id = :ws AND principal_key = :pk AND route = :rt AND idem_key = :ik "
            "FOR UPDATE"
        ),
        {"ws": str(workspace_id), "pk": principal_key, "rt": route, "ik": idem_key},
    ).mappings().first()

    if existing is not None:
        if existing["expires_at"] <= datetime.now(UTC):
            conn.execute(
                text("DELETE FROM zo.idempotency_records WHERE workspace_id = :ws AND id = :id"),
                {"ws": str(workspace_id), "id": str(existing["id"])},
            )
            return idem_key, req_digest, None

        if bytes(existing["request_digest"]) != req_digest:
            raise ApiProblem(
                status=409,
                code="IDEMPOTENCY_CONFLICT",
                title="Idempotency conflict",
                detail="This Idempotency-Key was already used with a different request payload.",
            )
        if existing["response_status"] is not None:
            return idem_key, req_digest, (int(existing["response_status"]), existing["response_body"])

    return idem_key, req_digest, None


def save_idempotency(
    conn: Connection,
    *,
    workspace_id: UUID,
    principal_key: str,
    route: str,
    idem_key: str,
    request_digest: bytes,
    status_code: int,
    response_body: Any,
    ttl_hours: int = 24,
) -> None:
    expires_at = datetime.now(UTC) + timedelta(hours=ttl_hours)
    conn.execute(
        text(
            "INSERT INTO zo.idempotency_records "
            "(workspace_id, principal_key, route, idem_key, request_digest, response_status, response_body, expires_at) "
            "VALUES (:ws, :pk, :rt, :ik, :dig, :st, CAST(:body AS jsonb), :exp) "
            "ON CONFLICT (workspace_id, principal_key, route, idem_key) DO UPDATE "
            "SET response_status = EXCLUDED.response_status, "
            "    response_body = EXCLUDED.response_body, "
            "    expires_at = EXCLUDED.expires_at"
        ),
        {
            "ws": str(workspace_id),
            "pk": principal_key,
            "rt": route,
            "ik": idem_key,
            "dig": request_digest,
            "st": status_code,
            "body": json.dumps(response_body, default=str) if response_body is not None else "null",
            "exp": expires_at,
        },
    )


def record_audit_event(
    conn: Connection,
    *,
    workspace_id: UUID,
    actor_id: UUID | None,
    operation: str,
    resource_kind: str,
    resource_id: UUID | None,
    outcome: str,
    request_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    try:
        corr = UUID(request_id) if request_id else uuid4()
    except ValueError:
        corr = uuid4()

    conn.execute(
        text(
            "INSERT INTO zo.audit_events "
            "(workspace_id, actor_id, operation, resource_kind, resource_id, outcome, correlation_id, details, occurred_at) "
            "VALUES (:ws, :actor, :op, :rk, :rid, :out, :corr, CAST(:det AS jsonb), now())"
        ),
        {
            "ws": str(workspace_id),
            "actor": str(actor_id) if actor_id else None,
            "op": operation,
            "rk": resource_kind,
            "rid": str(resource_id) if resource_id else None,
            "out": outcome,
            "corr": str(corr),
            "det": json.dumps(details or {}, default=str),
        },
    )
