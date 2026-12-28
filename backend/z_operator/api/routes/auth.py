"""Global identity, session, CSRF bootstrap, workspace creation, and invitation acceptance (§3.1 + v1.1)."""
from __future__ import annotations

import json
import re
import secrets
import time
from collections import deque
from datetime import UTC, datetime, timedelta
from threading import Lock
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from sqlalchemy import Connection, text

from z_operator.api.dependencies import (
    AuthSessionContext,
    authenticate_session_on_conn,
    require_csrf,
    require_session,
    verify_origin_and_fetch_site,
)
from z_operator.api.errors import ApiProblem
from z_operator.api.security import (
    canonical_json_sha256,
    decode_cursor,
    derive_csrf_token,
    encode_cursor,
    generate_opaque_token,
    hash_password,
    sha256_bytes,
    validate_idempotency_key,
    verify_password,
)
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import (
    AcceptedResponse,
    AcceptInvitationRequest,
    LoginRequest,
    MemberDTO,
    PageResponse,
    PolicyRulesDTO,
    RecoveryRequest,
    RegisterRequest,
    RegistrationResult,
    ResetPasswordRequest,
    RoleDTO,
    SessionDTO,
    UserDTO,
    UserPatchRequest,
    VerifyEmailRequest,
    WorkspaceCreateRequest,
    WorkspaceDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry
from z_operator.infrastructure.mailer import send_password_reset_email, send_verification_email, smtp_configured

router = APIRouter(prefix="/api/v1", tags=["auth"])


def _set_session_cookie(response: Response, raw_token: str, settings: Settings) -> None:
    response.set_cookie(
        key=settings.zo_cookie_name,
        value=raw_token,
        max_age=settings.zo_session_ttl_seconds,
        httponly=True,
        secure=settings.zo_cookie_secure,
        samesite=settings.zo_cookie_samesite,
        path="/api/v1",
    )


def _clear_session_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.zo_cookie_name,
        httponly=True,
        secure=settings.zo_cookie_secure,
        samesite=settings.zo_cookie_samesite,
        path="/api/v1",
    )


def _query_user_workspaces_rows(conn: Connection, user_id: UUID) -> list[dict[str, Any]]:
    rows = conn.execute(
        text("SELECT * FROM zo.auth_list_user_workspaces(:uid)"),
        {"uid": str(user_id)},
    ).mappings().all()
    return [dict(r) for r in rows]


def _list_user_workspaces_rows(db: DatabaseRegistry, user_id: UUID) -> list[dict[str, Any]]:
    with db.auth_tx() as conn:
        return _query_user_workspaces_rows(conn, user_id)


def _row_to_workspace_dto(row: dict[str, Any]) -> WorkspaceDTO:
    return WorkspaceDTO(
        id=row["id"],
        name=str(row["name"]),
        slug=str(row["slug"]),
        kind=row["kind"],
        plane=row["plane"],
        status=str(row["status"]),
        revision=str(row["revision"]),
    )


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "workspace"
    return f"{base[:40]}-{secrets.token_hex(4)}"


class _SlidingWindowLimiter:
    def __init__(self) -> None:
        self._lock = Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(self, key: str, *, limit: int, window_seconds: float = 60.0) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            if len(self._buckets) > 4096:
                stale = [k for k, q in self._buckets.items() if not q or q[-1] <= cutoff]
                for k in stale:
                    self._buckets.pop(k, None)
            q = self._buckets.setdefault(key, deque())
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry = max(1, int(window_seconds - (now - q[0])) + 1)
                raise ApiProblem(
                    status=429,
                    code="RATE_LIMITED",
                    title="Too many authentication attempts",
                    detail="Rate limit exceeded for authentication requests. Wait before retrying.",
                    retry_after=retry,
                )
            q.append(now)


def _enforce_auth_rate_limit(request: Request, settings: Settings, *, bucket_scope: str) -> None:
    app_cfg: Settings = getattr(request.app.state, "settings", settings)
    limiter: _SlidingWindowLimiter | None = getattr(request.app.state, "auth_rate_limiter", None)
    if limiter is None:
        limiter = _SlidingWindowLimiter()
        request.app.state.auth_rate_limiter = limiter
    client_host = request.client.host if request.client and request.client.host else "unknown"
    limiter.check(
        f"{bucket_scope}:{client_host}",
        limit=app_cfg.zo_auth_rate_limit_per_minute,
        window_seconds=60.0,
    )


@router.post("/auth/register", status_code=202, response_model=RegistrationResult, response_model_exclude_none=True)
def register(
    payload: RegisterRequest,
    response: Response,
    request: Request,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedResponse:
    _enforce_auth_rate_limit(request, settings, bucket_scope="register")
    handles = settings.zo_username_accounts
    response.headers["Cache-Control"] = "no-store"
    if not settings.zo_allow_self_registration or (
        not handles and settings.zo_plane == "cloud" and not smtp_configured(settings)
    ):
        raise ApiProblem(
            status=403,
            code="POLICY_DENIED",
            title="Registration disabled",
            detail="Self-registration is disabled in this environment.",
        )

    if handles != ("@" not in payload.email):
        raise ApiProblem(status=400, code="BAD_REQUEST", title="Invalid login identifier",
                         detail="Use a username." if handles else "Use an email address.")
    pw_hash = hash_password(payload.password)
    raw_verify: str | None = None
    with db.auth_tx() as conn:
        if handles:
            conn.execute(text("SELECT pg_advisory_xact_lock(hashtext(:handle))"), {"handle": payload.email})
        existing = conn.execute(
            text("SELECT id FROM zo.auth_get_user_by_email(:email)"),
            {"email": str(payload.email)},
        ).first()
        if handles and existing is not None:
            raise ApiProblem(status=409, code="CONFLICT", title="Username taken",
                             detail="Choose another username or sign in.")
        if existing is None:
            user_row = conn.execute(
                text(
                    "SELECT * FROM zo.auth_register_user(:email, :name, :pw, :locale, :tz)"
                ),
                {
                    "email": str(payload.email),
                    "name": payload.name.strip(),
                    "pw": pw_hash,
                    "locale": payload.locale,
                    "tz": payload.timezone,
                },
            ).mappings().first()
            if user_row is not None:
                if handles:
                    codes = [generate_opaque_token(32) for _ in range(3)]
                    for code in codes:
                        conn.execute(
                            text("SELECT zo.auth_create_account_token(:uid, :th, 'reset_password', :exp)"),
                            {"uid": str(user_row["id"]), "th": sha256_bytes(code),
                             "exp": datetime.now(UTC) + timedelta(days=365)},
                        )
                    return RegistrationResult(recovery_codes=codes)
                raw_verify = generate_opaque_token(32)
                conn.execute(
                    text("SELECT zo.auth_create_account_token(:uid, :th, 'verify_email', :exp)"),
                    {
                        "uid": str(user_row["id"]),
                        "th": sha256_bytes(raw_verify),
                        "exp": datetime.now(UTC) + timedelta(hours=24),
                    },
                )
    if raw_verify is not None:
        send_verification_email(settings, to_email=str(payload.email), token=raw_verify)
    # Generic anti-enumeration 202 response whether email was new or existing
    return AcceptedResponse(accepted=True)


@router.post("/auth/login", response_model=SessionDTO)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SessionDTO:
    _enforce_auth_rate_limit(request, settings, bucket_scope="login")
    with db.auth_tx() as conn:
        user = conn.execute(
            text("SELECT * FROM zo.auth_get_user_by_email(:email)"),
            {"email": str(payload.email)},
        ).mappings().first()

        if (
            user is None
            or user["status"] != "active"
            or not user["password_hash"]
            or not verify_password(str(user["password_hash"]), payload.password)
        ):
            raise ApiProblem(
                status=401,
                code="TOKEN_INVALID",
                title="Authentication failed",
                detail="Invalid email or password.",
            )

        raw_session_token = generate_opaque_token(32)
        token_hash = sha256_bytes(raw_session_token)
        expires_at = datetime.now(UTC) + timedelta(seconds=settings.zo_session_ttl_seconds)

        # Create session with placeholder csrf_hash first, then bind deterministic HMAC csrf_hash to session_id
        # Actually generate session_id in SQL, or create with random hash? Wait: auth_sessions.csrf_hash is 32 bytes.
        # Better: create session, then derive csrf_token from session_id and store its sha256!
        # Let's use a one-step deterministic derivation or update? Wait: zo_auth only has SECURITY DEFINER functions!
        # Even cleaner: derive_csrf_token(raw_session_token) OR let's pass a pre-generated UUID?
        # Wait: auth_create_session generates id via gen_random_uuid(). If we derive csrf_token from session_id,
        # we need csrf_hash in auth_sessions to equal sha256(derive_csrf_token(session_id, secret)).
        # Let's check: we can derive csrf_token from token_hash.hex()!
        # WAIT: does GET /api/v1/auth/session have session_id? YES! And does it have raw_session_token? YES (from cookie)!
        # Let's check: derive_csrf_token(session_id) is even nicer if auth_create_session accepts p_id or we derive from raw_session_token!
        # Wait: if we derive csrf_token from sha256(raw_session_token), then at login we ALREADY know token_hash BEFORE INSERT!
        # Let's verify: token_hash is unique per session (UNIQUE constraint on auth_sessions.token_hash), never exposed to client,
        # and on rotation (POST /auth/renew) a brand new raw_session_token is generated -> brand new token_hash -> brand new csrf_token!
        # Wait: in dependencies.py, require_session has raw_token -> token_hash AND session_id!
        # Let's keep derive_csrf_token(token_hash.hex(), settings.zo_csrf_secret) so both login and renew store exact csrf_hash in 1 SQL call!
        csrf_token = derive_csrf_token(token_hash.hex(), settings.zo_csrf_secret)
        csrf_hash = sha256_bytes(csrf_token)

        sess_row = conn.execute(
            text(
                "SELECT * FROM zo.auth_create_session(:uid, :th, :ch, :exp, NULL)"
            ),
            {
                "uid": str(user["id"]),
                "th": token_hash,
                "ch": csrf_hash,
                "exp": expires_at,
            },
        ).mappings().one()
        ws_rows = _query_user_workspaces_rows(conn, user["id"])

    _set_session_cookie(response, raw_session_token, settings)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    response.headers["Vary"] = "Cookie, Origin"

    return SessionDTO(
        user=UserDTO(
            id=user["id"],
            email=str(user["email"]),
            name=str(user["name"]),
            locale=str(user["locale"]),
            timezone=str(user["timezone"]),
            status=str(user["status"]),
            verified_at=user["verified_at"],
        ),
        csrf_token=csrf_token,
        expires_at=sess_row["expires_at"],
        workspaces=[_row_to_workspace_dto(r) for r in ws_rows],
    )


@router.get("/auth/session", response_model=SessionDTO)
def get_auth_session(
    request: Request,
    response: Response,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SessionDTO:
    """Document 05 v1.1 Amendment A: strictly read-only authenticated CSRF & session bootstrap."""
    with db.auth_tx() as conn:
        session = authenticate_session_on_conn(conn, request=request, settings=settings)
        ws_rows = _query_user_workspaces_rows(conn, session.user_id)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    response.headers["Vary"] = "Cookie, Origin"
    return SessionDTO(
        user=UserDTO(
            id=session.user_id,
            email=session.email,
            name=session.name,
            locale=session.locale,
            timezone=session.timezone,
            status=session.user_status,
            verified_at=session.verified_at,
        ),
        csrf_token=session.csrf_token,
        expires_at=session.expires_at,
        workspaces=[_row_to_workspace_dto(r) for r in ws_rows],
    )


@router.post("/auth/renew", response_model=SessionDTO)
def renew_session(
    response: Response,
    session: AuthSessionContext = Depends(require_csrf),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SessionDTO:
    """Rotate HttpOnly session cookie and CSRF token; mandatory X-CSRF-Token."""
    raw_new_token = generate_opaque_token(32)
    new_token_hash = sha256_bytes(raw_new_token)
    new_csrf_token = derive_csrf_token(new_token_hash.hex(), settings.zo_csrf_secret)
    new_csrf_hash = sha256_bytes(new_csrf_token)
    new_expires_at = datetime.now(UTC) + timedelta(seconds=settings.zo_session_ttl_seconds)

    with db.auth_tx() as conn:
        conn.execute(
            text("SELECT zo.auth_revoke_session(:sid)"),
            {"sid": str(session.session_id)},
        )
        sess_row = conn.execute(
            text("SELECT * FROM zo.auth_create_session(:uid, :th, :ch, :exp, :rot)"),
            {
                "uid": str(session.user_id),
                "th": new_token_hash,
                "ch": new_csrf_hash,
                "exp": new_expires_at,
                "rot": str(session.session_id),
            },
        ).mappings().one()
        ws_rows = _query_user_workspaces_rows(conn, session.user_id)

    _set_session_cookie(response, raw_new_token, settings)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    response.headers["Vary"] = "Cookie, Origin"

    return SessionDTO(
        user=UserDTO(
            id=session.user_id,
            email=session.email,
            name=session.name,
            locale=session.locale,
            timezone=session.timezone,
            status=session.user_status,
            verified_at=session.verified_at,
        ),
        csrf_token=new_csrf_token,
        expires_at=sess_row["expires_at"],
        workspaces=[_row_to_workspace_dto(r) for r in ws_rows],
    )


@router.post("/auth/logout", status_code=204)
def logout(
    response: Response,
    session: AuthSessionContext = Depends(require_csrf),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    with db.auth_tx() as conn:
        conn.execute(
            text("SELECT zo.auth_revoke_session(:sid)"),
            {"sid": str(session.session_id)},
        )
    _clear_session_cookie(response, settings)
    response.status_code = 204
    return response


@router.get("/auth/me", response_model=UserDTO)
def get_me(session: AuthSessionContext = Depends(require_session)) -> UserDTO:
    return UserDTO(
        id=session.user_id,
        email=session.email,
        name=session.name,
        locale=session.locale,
        timezone=session.timezone,
        status=session.user_status,
        verified_at=session.verified_at,
    )


@router.patch("/auth/me", response_model=UserDTO)
def patch_me(
    payload: UserPatchRequest,
    session: AuthSessionContext = Depends(require_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> UserDTO:
    if payload.name is None and payload.locale is None and payload.timezone is None:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Empty update",
            detail="At least one profile field must be provided.",
        )

    with db.auth_tx() as conn:
        row = conn.execute(
            text("SELECT * FROM zo.auth_update_user_profile(:uid, :name, :locale, :tz)"),
            {
                "uid": str(session.user_id),
                "name": payload.name.strip() if payload.name is not None else None,
                "locale": payload.locale,
                "tz": payload.timezone,
            },
        ).mappings().first()

    if row is None:
        raise ApiProblem(
            status=401,
            code="SESSION_EXPIRED",
            title="Account inactive",
            detail="User account is no longer active.",
        )

    return UserDTO(
        id=row["id"],
        email=str(row["email"]),
        name=str(row["name"]),
        locale=str(row["locale"]),
        timezone=str(row["timezone"]),
        status=str(row["status"]),
        verified_at=row["verified_at"],
    )


@router.post("/auth/recovery", status_code=202, response_model=AcceptedResponse)
def request_recovery(
    payload: RecoveryRequest,
    request: Request,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedResponse:
    _enforce_auth_rate_limit(request, settings, bucket_scope="recovery")
    if settings.zo_username_accounts:
        raise ApiProblem(status=403, code="POLICY_DENIED", title="Email recovery disabled",
                         detail="Use a saved recovery code on the password reset page.")
    raw_token: str | None = None
    with db.auth_tx() as conn:
        user = conn.execute(
            text("SELECT id, status FROM zo.auth_get_user_by_email(:email)"),
            {"email": str(payload.email)},
        ).mappings().first()
        if user is not None and user["status"] == "active":
            raw_token = generate_opaque_token(32)
            conn.execute(
                text("SELECT zo.auth_create_account_token(:uid, :th, 'reset_password', :exp)"),
                {
                    "uid": str(user["id"]),
                    "th": sha256_bytes(raw_token),
                    "exp": datetime.now(UTC) + timedelta(hours=1),
                },
            )
    if raw_token is not None:
        send_password_reset_email(settings, to_email=str(payload.email), token=raw_token)
    return AcceptedResponse(accepted=True)


@router.post("/auth/reset", status_code=204)
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    _enforce_auth_rate_limit(request, settings, bucket_scope="reset")
    new_hash = hash_password(payload.new_password)
    with db.auth_tx() as conn:
        user_id = conn.execute(
            text("SELECT zo.auth_consume_account_token(:th, 'reset_password')"),
            {"th": sha256_bytes(payload.token)},
        ).scalar_one_or_none()
        if user_id is None:
            raise ApiProblem(
                status=400,
                code="BAD_REQUEST",
                title="Invalid or expired token",
                detail="Password reset token is invalid, expired, or already used.",
            )
        conn.execute(
            text("SELECT zo.auth_set_user_password(:uid, :pw)"),
            {"uid": str(user_id), "pw": new_hash},
        )
        conn.execute(
            text("SELECT zo.auth_revoke_all_user_sessions(:uid)"),
            {"uid": str(user_id)},
        )
    return Response(status_code=204)


@router.post("/auth/verify-email", status_code=204)
def verify_email(
    payload: VerifyEmailRequest,
    request: Request,
    _origin_ok: None = Depends(verify_origin_and_fetch_site),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    _enforce_auth_rate_limit(request, settings, bucket_scope="verify_email")
    with db.auth_tx() as conn:
        user_id = conn.execute(
            text("SELECT zo.auth_consume_account_token(:th, 'verify_email')"),
            {"th": sha256_bytes(payload.token)},
        ).scalar_one_or_none()
        if user_id is None:
            raise ApiProblem(
                status=400,
                code="BAD_REQUEST",
                title="Invalid or expired token",
                detail="Email verification token is invalid, expired, or already used.",
            )
        conn.execute(
            text("SELECT zo.auth_mark_email_verified(:uid)"),
            {"uid": str(user_id)},
        )
    return Response(status_code=204)


@router.get("/workspaces", response_model=PageResponse[WorkspaceDTO])
def list_workspaces(
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    session: AuthSessionContext = Depends(require_session),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[WorkspaceDTO]:
    all_rows = _list_user_workspaces_rows(db, session.user_id)
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(session.user_id),
            workspace_id="global",
            route="GET /api/v1/workspaces",
            filters={},
        )
        all_rows = [
            r for r in all_rows
            if (r["created_at"], r["id"]) < (c_time, c_id)
        ]

    has_more = len(all_rows) > limit
    page_rows = all_rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(session.user_id),
            workspace_id="global",
            route="GET /api/v1/workspaces",
            filters={},
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[WorkspaceDTO](
        items=[_row_to_workspace_dto(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/workspaces", status_code=201, response_model=WorkspaceDTO)
def create_workspace(
    payload: WorkspaceCreateRequest,
    response: Response,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    session: AuthSessionContext = Depends(require_csrf),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkspaceDTO:
    validate_idempotency_key(idempotency_key)
    default_rules = PolicyRulesDTO().model_dump(mode="json")
    rules_digest = canonical_json_sha256(default_rules)
    slug = _slugify(payload.name)

    with db.auth_tx() as conn:
        row = conn.execute(
            text(
                "SELECT * FROM zo.bootstrap_create_workspace("
                ":uid, :name, :slug, :kind, :plane, CAST(:rules AS jsonb), :dig)"
            ),
            {
                "uid": str(session.user_id),
                "name": payload.name.strip(),
                "slug": slug,
                "kind": payload.kind,
                "plane": settings.zo_plane,
                "rules": json.dumps(default_rules),
                "dig": rules_digest,
            },
        ).mappings().one()

    ws_id = row["workspace_id"]
    dto = WorkspaceDTO(
        id=ws_id,
        name=str(row["name"]),
        slug=str(row["slug"]),
        kind=row["kind"],
        plane=row["plane"],
        status=str(row["status"]),
        revision=str(row["revision"]),
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    response.headers["Location"] = f"/api/v1/workspaces/{dto.id}/"
    return dto


@router.post("/invitations/accept", response_model=MemberDTO)
def accept_invitation(
    payload: AcceptInvitationRequest,
    session: AuthSessionContext = Depends(require_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> MemberDTO:
    with db.auth_tx() as conn:
        accepted = conn.execute(
            text("SELECT * FROM zo.auth_accept_invitation(:uid, :email, :th)"),
            {
                "uid": str(session.user_id),
                "email": session.email,
                "th": sha256_bytes(payload.token),
            },
        ).mappings().first()

    if accepted is None:
        raise ApiProblem(
            status=400,
            code="BAD_REQUEST",
            title="Invitation invalid",
            detail="Invitation token is invalid, expired, revoked, or does not match your account email.",
        )

    ws_id = accepted["workspace_id"]
    member_id = accepted["member_id"]

    with db.tenant_tx(workspace_id=ws_id, member_id=member_id, user_id=session.user_id) as conn:
        mrow = conn.execute(
            text(
                "SELECT m.id, m.workspace_id, m.created_at, m.updated_at, m.revision, "
                "m.user_id, m.status, u.name, u.email "
                "FROM zo.memberships m JOIN zo.users u ON u.id = m.user_id "
                "WHERE m.workspace_id = :ws AND m.id = :mid"
            ),
            {"ws": str(ws_id), "mid": str(member_id)},
        ).mappings().one()
        role_rows = conn.execute(
            text(
                "SELECT r.id, r.workspace_id, r.created_at, r.updated_at, r.revision, "
                "r.key, r.label, r.builtin, "
                "COALESCE(array_agg(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS perms "
                "FROM zo.member_roles mr "
                "JOIN zo.roles r ON r.workspace_id = mr.workspace_id AND r.id = mr.role_id "
                "LEFT JOIN zo.role_permissions rp ON rp.workspace_id = r.workspace_id AND rp.role_id = r.id "
                "LEFT JOIN zo.permissions p ON p.id = rp.permission_id "
                "WHERE mr.workspace_id = :ws AND mr.member_id = :mid "
                "GROUP BY r.id, r.workspace_id, r.created_at, r.updated_at, r.revision, r.key, r.label, r.builtin"
            ),
            {"ws": str(ws_id), "mid": str(member_id)},
        ).mappings().all()

    return MemberDTO(
        id=mrow["id"],
        workspace_id=mrow["workspace_id"],
        created_at=mrow["created_at"],
        updated_at=mrow["updated_at"],
        revision=str(mrow["revision"]),
        user_id=mrow["user_id"],
        name=str(mrow["name"]),
        email=str(mrow["email"]),
        status=mrow["status"],
        roles=[
            RoleDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                revision=str(r["revision"]),
                key=str(r["key"]),
                label=str(r["label"]),
                builtin=bool(r["builtin"]),
                permissions=list(r["perms"]),
            )
            for r in role_rows
        ],
    )
