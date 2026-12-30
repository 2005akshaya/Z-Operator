"""Workspace, RBAC, Policy, Site Scopes, Consents, Audit, and Operations endpoints (§3.2 + v1.1)."""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import Connection, text

from z_operator.api.dependencies import (
    WorkspacePrincipal,
    check_idempotency,
    record_audit_event,
    require_capability,
    require_workspace_member,
    require_workspace_member_csrf,
    save_idempotency,
)
from z_operator.api.errors import ApiProblem
from z_operator.api.security import (
    canonical_json_sha256,
    decode_cursor,
    encode_cursor,
    generate_opaque_token,
    parse_if_match,
    sha256_bytes,
)
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import (
    AuditEventDTO,
    ConsentCreateRequest,
    ConsentDTO,
    ConsentScopeDTO,
    InviteCreateRequest,
    InviteDTO,
    MemberDTO,
    MemberPatchRequest,
    MemberRolesPutRequest,
    OperationDTO,
    PageResponse,
    PolicyCreateRequest,
    PolicyDTO,
    PolicyRulesDTO,
    ResourceGrantCreateRequest,
    ResourceGrantDTO,
    RoleCreateRequest,
    RoleDTO,
    RolePatchRequest,
    RoleSummaryDTO,
    SettingsDTO,
    SettingsPatchRequest,
    SiteCreateRequest,
    SiteDTO,
    SitePatchRequest,
    SiteRestrictionsDTO,
    WorkspaceDTO,
    WorkspaceMembershipDTO,
    WorkspacePatchRequest,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry
from z_operator.infrastructure.mailer import send_workspace_invitation

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["workspace"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _load_member_dto(conn: Connection, workspace_id: UUID, member_id: UUID) -> MemberDTO:
    mrow = conn.execute(
        text(
            "SELECT m.id, m.workspace_id, m.created_at, m.updated_at, m.revision, "
            "m.user_id, m.status, u.name, u.email "
            "FROM zo.memberships m JOIN zo.users u ON u.id = m.user_id "
            "WHERE m.workspace_id = :ws AND m.id = :mid"
        ),
        {"ws": str(workspace_id), "mid": str(member_id)},
    ).mappings().first()
    if mrow is None:
        raise ApiProblem(
            status=404,
            code="NOT_FOUND",
            title="Member not found",
            detail="The requested workspace member does not exist.",
        )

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
            "GROUP BY r.id, r.workspace_id, r.created_at, r.updated_at, r.revision, r.key, r.label, r.builtin "
            "ORDER BY r.key ASC"
        ),
        {"ws": str(workspace_id), "mid": str(member_id)},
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


def _count_other_active_owners(
    conn: Connection, workspace_id: UUID, excluded_member_id: UUID
) -> int:
    count = conn.execute(
        text(
            "SELECT COUNT(DISTINCT m.id) "
            "FROM zo.memberships m "
            "JOIN zo.member_roles mr ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id "
            "JOIN zo.roles r ON r.workspace_id = mr.workspace_id AND r.id = mr.role_id "
            "WHERE m.workspace_id = :ws AND m.status = 'active' "
            "  AND r.key = 'owner' AND m.id <> :mid"
        ),
        {"ws": str(workspace_id), "mid": str(excluded_member_id)},
    ).scalar_one()
    return int(count)


def _member_has_owner_role(conn: Connection, workspace_id: UUID, member_id: UUID) -> bool:
    exists = conn.execute(
        text(
            "SELECT EXISTS ("
            "  SELECT 1 FROM zo.member_roles mr "
            "  JOIN zo.roles r ON r.workspace_id = mr.workspace_id AND r.id = mr.role_id "
            "  WHERE mr.workspace_id = :ws AND mr.member_id = :mid AND r.key = 'owner'"
            ")"
        ),
        {"ws": str(workspace_id), "mid": str(member_id)},
    ).scalar_one()
    return bool(exists)


# --- Workspace Root & v1.1 /me ---

@router.get("/", response_model=WorkspaceDTO)
def get_workspace(
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkspaceDTO:
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, name, slug, kind, plane, status, revision "
                "FROM zo.workspaces WHERE id = :ws"
            ),
            {"ws": str(principal.workspace_id)},
        ).mappings().first()

    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Workspace not found.")

    dto = WorkspaceDTO(
        id=row["id"],
        name=str(row["name"]),
        slug=str(row["slug"]),
        kind=row["kind"],
        plane=row["plane"],
        status=str(row["status"]),
        revision=str(row["revision"]),
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/", response_model=WorkspaceDTO)
def patch_workspace(
    payload: WorkspacePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkspaceDTO:
    require_capability(principal, "workspace.manage")
    expected_rev = parse_if_match(if_match)
    if payload.name is None:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Empty update",
            detail="At least one workspace field must be provided.",
        )

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        current = conn.execute(
            text("SELECT revision, status FROM zo.workspaces WHERE id = :ws FOR UPDATE"),
            {"ws": str(principal.workspace_id)},
        ).mappings().first()
        if current is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Workspace not found.")
        if int(current["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the workspace before updating.",
                current_revision=str(current["revision"]),
                current_status=str(current["status"]),
            )
        row = conn.execute(
            text(
                "UPDATE zo.workspaces SET name = :name, revision = revision + 1 "
                "WHERE id = :ws RETURNING id, name, slug, kind, plane, status, revision"
            ),
            {"ws": str(principal.workspace_id), "name": payload.name.strip()},
        ).mappings().one()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workspace.update",
            resource_kind="workspace",
            resource_id=principal.workspace_id,
            outcome="success",
            request_id=_req_id(request),
        )

    dto = WorkspaceDTO(
        id=row["id"],
        name=str(row["name"]),
        slug=str(row["slug"]),
        kind=row["kind"],
        plane=row["plane"],
        status=str(row["status"]),
        revision=str(row["revision"]),
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/me", response_model=WorkspaceMembershipDTO)
def get_workspace_me(
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkspaceMembershipDTO:
    """Document 05 v1.1 Amendment B: Backend-authoritative membership, roles, and capabilities projection."""
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        mrow = conn.execute(
            text(
                "SELECT id, workspace_id, user_id, status, revision "
                "FROM zo.memberships WHERE workspace_id = :ws AND id = :mid"
            ),
            {"ws": str(principal.workspace_id), "mid": str(principal.member_id)},
        ).mappings().one()
        role_rows = conn.execute(
            text(
                "SELECT r.id, r.key, r.label, r.builtin "
                "FROM zo.member_roles mr "
                "JOIN zo.roles r ON r.workspace_id = mr.workspace_id AND r.id = mr.role_id "
                "WHERE mr.workspace_id = :ws AND mr.member_id = :mid "
                "ORDER BY r.key ASC"
            ),
            {"ws": str(principal.workspace_id), "mid": str(principal.member_id)},
        ).mappings().all()
        srow = conn.execute(
            text(
                "SELECT ws.policy_id, pv.rules "
                "FROM zo.workspace_settings ws "
                "JOIN zo.policy_versions pv ON pv.workspace_id = ws.workspace_id AND pv.id = ws.policy_id "
                "WHERE ws.workspace_id = :ws"
            ),
            {"ws": str(principal.workspace_id)},
        ).mappings().one()

    rules = srow["rules"] if isinstance(srow["rules"], dict) else {}
    sep_reviewer = bool(rules.get("separate_reviewer", True))

    response.headers["Cache-Control"] = "no-store"
    return WorkspaceMembershipDTO(
        member_id=mrow["id"],
        workspace_id=mrow["workspace_id"],
        user_id=mrow["user_id"],
        status=mrow["status"],
        roles=[
            RoleSummaryDTO(
                id=r["id"],
                key=str(r["key"]),
                label=str(r["label"]),
                builtin=bool(r["builtin"]),
            )
            for r in role_rows
        ],
        capabilities=sorted(principal.capabilities),
        separate_approver_required=sep_reviewer,
        policy_id=srow["policy_id"],
        revision=str(mrow["revision"]),
    )


# --- Settings & Policies ---

@router.get("/settings", response_model=SettingsDTO)
def get_settings_endpoint(
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SettingsDTO:
    require_capability(principal, "workspace.manage", "policy.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, policy_id, "
                "privacy_default, retention, timezone, max_runs, free_only "
                "FROM zo.workspace_settings WHERE workspace_id = :ws"
            ),
            {"ws": str(principal.workspace_id)},
        ).mappings().one()

    dto = SettingsDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=str(row["revision"]),
        policy_id=row["policy_id"],
        privacy_default=row["privacy_default"],
        retention=dict(row["retention"]),
        timezone=str(row["timezone"]),
        max_runs=int(row["max_runs"]),
        free_only=True,
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/settings", response_model=SettingsDTO)
def patch_settings_endpoint(
    payload: SettingsPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SettingsDTO:
    require_capability(principal, "workspace.manage", "policy.manage")
    expected_rev = parse_if_match(if_match)
    if (
        payload.privacy_default is None
        and payload.retention is None
        and payload.timezone is None
        and payload.max_runs is None
    ):
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Empty update",
            detail="At least one settings field must be provided.",
        )

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        current = conn.execute(
            text(
                "SELECT id, revision, privacy_default, retention, timezone, max_runs "
                "FROM zo.workspace_settings WHERE workspace_id = :ws FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id)},
        ).mappings().one()
        if int(current["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh workspace settings before updating.",
                current_revision=str(current["revision"]),
            )
        row = conn.execute(
            text(
                "UPDATE zo.workspace_settings SET "
                "privacy_default = COALESCE(CAST(:priv AS zo.privacy_class), privacy_default), "
                "retention = COALESCE(CAST(:ret AS jsonb), retention), "
                "timezone = COALESCE(:tz, timezone), "
                "max_runs = COALESCE(:mr, max_runs), "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws "
                "RETURNING id, workspace_id, created_at, updated_at, revision, policy_id, "
                "privacy_default, retention, timezone, max_runs, free_only"
            ),
            {
                "ws": str(principal.workspace_id),
                "priv": payload.privacy_default,
                "ret": json.dumps(payload.retention) if payload.retention is not None else None,
                "tz": payload.timezone,
                "mr": payload.max_runs,
            },
        ).mappings().one()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="settings.update",
            resource_kind="workspace_settings",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )

    dto = SettingsDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=str(row["revision"]),
        policy_id=row["policy_id"],
        privacy_default=row["privacy_default"],
        retention=dict(row["retention"]),
        timezone=str(row["timezone"]),
        max_runs=int(row["max_runs"]),
        free_only=True,
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/policies", response_model=PageResponse[PolicyDTO])
def list_policies(
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[PolicyDTO]:
    require_capability(principal, "policy.manage", "approval.read", "audit.read")
    route_key = "GET /policies"
    c_filter = ""
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=route_key,
            filters={},
        )
        c_filter = "AND (created_at, id) < (:ct, :cid)"
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, version, rules, digest "
                f"FROM zo.policy_versions WHERE workspace_id = :ws {c_filter} "
                f"ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=route_key,
            filters={},
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[PolicyDTO](
        items=[
            PolicyDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                version=int(r["version"]),
                rules=PolicyRulesDTO.model_validate(r["rules"]),
                digest=bytes(r["digest"]).hex(),
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/policies", status_code=201, response_model=PolicyDTO)
def create_policy(
    payload: PolicyCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PolicyDTO | JSONResponse:
    require_capability(principal, "policy.manage")
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /policies",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        ws_settings = conn.execute(
            text(
                "SELECT policy_id, revision FROM zo.workspace_settings "
                "WHERE workspace_id = :ws FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id)},
        ).mappings().one()
        if ws_settings["policy_id"] != payload.expected_policy_id:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Policy changed",
                detail="expected_policy_id does not match the current active workspace policy.",
                current_revision=str(ws_settings["revision"]),
            )

        max_ver = conn.execute(
            text("SELECT COALESCE(MAX(version), 0) FROM zo.policy_versions WHERE workspace_id = :ws"),
            {"ws": str(principal.workspace_id)},
        ).scalar_one()
        rules_json = payload.rules.model_dump(mode="json")
        digest_bytes = canonical_json_sha256(rules_json)

        row = conn.execute(
            text(
                "INSERT INTO zo.policy_versions (workspace_id, version, author_id, rules, digest) "
                "VALUES (:ws, :ver, :author, CAST(:rules AS jsonb), :dig) "
                "RETURNING id, workspace_id, created_at, version, rules, digest"
            ),
            {
                "ws": str(principal.workspace_id),
                "ver": int(max_ver) + 1,
                "author": str(principal.member_id),
                "rules": json.dumps(rules_json),
                "dig": digest_bytes,
            },
        ).mappings().one()

        conn.execute(
            text(
                "UPDATE zo.workspace_settings SET policy_id = :pid, revision = revision + 1 "
                "WHERE workspace_id = :ws"
            ),
            {"ws": str(principal.workspace_id), "pid": str(row["id"])},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="policy.create",
            resource_kind="policy_version",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"version": int(row["version"])},
        )

        dto = PolicyDTO(
            id=row["id"],
            workspace_id=row["workspace_id"],
            created_at=row["created_at"],
            version=int(row["version"]),
            rules=PolicyRulesDTO.model_validate(row["rules"]),
            digest=bytes(row["digest"]).hex(),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /policies",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/policies"
    return dto


# --- Members, Invitations, Roles, Resource Grants ---

@router.get("/members", response_model=PageResponse[MemberDTO])
def list_members(
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[MemberDTO]:
    require_capability(principal, "members.manage")
    if status is not None and status not in ("invited", "active", "suspended", "revoked"):
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid status", detail="Unsupported member status filter.")

    filters = {"status": status} if status else {}
    clauses = ["m.workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status:
        clauses.append("m.status = :st")
        params["st"] = status
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /members",
            filters=filters,
        )
        clauses.append("(m.created_at, m.id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    where_sql = " AND ".join(clauses)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT m.id, m.created_at FROM zo.memberships m "
                f"WHERE {where_sql} ORDER BY m.created_at DESC, m.id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()
        has_more = len(rows) > limit
        page_rows = rows[:limit]
        items = [_load_member_dto(conn, principal.workspace_id, r["id"]) for r in page_rows]

    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /members",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[MemberDTO](items=items, next_cursor=next_cursor, has_more=has_more)


@router.post("/invitations", status_code=201, response_model=InviteDTO, response_model_exclude_none=True)
def create_invitation(
    payload: InviteCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> InviteDTO | JSONResponse:
    require_capability(principal, "members.manage")
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /invitations",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        role_exists = conn.execute(
            text("SELECT id FROM zo.roles WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(payload.role_id)},
        ).first()
        if role_exists is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Role not found", detail="Target role does not exist in this workspace.")

        raw_token = generate_opaque_token(32)
        token_hash = sha256_bytes(raw_token)
        expires_at = datetime.now(UTC) + timedelta(seconds=payload.expires_in_seconds)

        row = conn.execute(
            text(
                "INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) "
                "VALUES (:ws, :email, :rid, :inviter, :th, :exp) "
                "RETURNING id, workspace_id, created_at, email, role_id, expires_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "email": str(payload.email),
                "rid": str(payload.role_id),
                "inviter": str(principal.member_id),
                "th": token_hash,
                "exp": expires_at,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="invitation.create",
            resource_kind="invitation",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )

        # Token is never leaked in InviteDTO or cached in idempotency_records
        dto = InviteDTO(
            id=row["id"],
            workspace_id=row["workspace_id"],
            created_at=row["created_at"],
            email=str(row["email"]),
            role_id=row["role_id"],
            expires_at=row["expires_at"],
            status="pending",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /invitations",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json", exclude_none=True),
        )

    # Dispatch only after commit. Idempotent replays return before generating another token.
    if settings.zo_recovery_code_mode:
        response.headers["Cache-Control"] = "no-store"
        dto.invitation_token = raw_token
    else:
        send_workspace_invitation(settings, to_email=str(payload.email), token=raw_token)
    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/invitations/{dto.id}"
    return dto


@router.delete("/invitations/{invitation_id}", status_code=204)
def delete_invitation(
    invitation_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "members.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /invitations/{invitation_id}",
            raw_idem_key=idempotency_key,
            canonical_payload={"invitation_id": str(invitation_id)},
        )
        if cached is not None:
            return Response(status_code=cached[0])

        updated = conn.execute(
            text(
                "UPDATE zo.invitations SET revoked_at = COALESCE(revoked_at, now()) "
                "WHERE workspace_id = :ws AND id = :iid RETURNING id"
            ),
            {"ws": str(principal.workspace_id), "iid": str(invitation_id)},
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Invitation not found.")

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="invitation.revoke",
            resource_kind="invitation",
            resource_id=invitation_id,
            outcome="success",
            request_id=_req_id(request),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /invitations/{invitation_id}",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=204,
            response_body=None,
        )
    return Response(status_code=204)


@router.patch("/members/{member_id}", response_model=MemberDTO)
def patch_member(
    member_id: UUID,
    payload: MemberPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> MemberDTO:
    require_capability(principal, "members.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        current = conn.execute(
            text(
                "SELECT id, status, revision FROM zo.memberships "
                "WHERE workspace_id = :ws AND id = :mid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "mid": str(member_id)},
        ).mappings().first()
        if current is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Member not found.")
        if int(current["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh member details before updating.",
                current_revision=str(current["revision"]),
                current_status=str(current["status"]),
            )

        if payload.status in ("suspended", "revoked") and _member_has_owner_role(
            conn, principal.workspace_id, member_id
        ):
            if _count_other_active_owners(conn, principal.workspace_id, member_id) == 0:
                raise ApiProblem(
                    status=409,
                    code="CONFLICT",
                    title="Last owner protected",
                    detail="Cannot suspend or revoke the last active workspace owner.",
                )

        conn.execute(
            text(
                "UPDATE zo.memberships SET status = :st, "
                "revoked_at = CASE WHEN :st = 'revoked' THEN now() ELSE NULL END, "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :mid"
            ),
            {"ws": str(principal.workspace_id), "mid": str(member_id), "st": payload.status},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="member.update",
            resource_kind="membership",
            resource_id=member_id,
            outcome="success",
            request_id=_req_id(request),
            details={"status": payload.status},
        )
        dto = _load_member_dto(conn, principal.workspace_id, member_id)

    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/roles", response_model=PageResponse[RoleDTO])
def list_roles(
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RoleDTO]:
    require_capability(principal, "members.manage")
    c_filter = ""
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /roles",
            filters={},
        )
        c_filter = "AND (r.created_at, r.id) < (:ct, :cid)"
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT r.id, r.workspace_id, r.created_at, r.updated_at, r.revision, "
                f"r.key, r.label, r.builtin, "
                f"COALESCE(array_agg(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL), '{{}}') AS perms "
                f"FROM zo.roles r "
                f"LEFT JOIN zo.role_permissions rp ON rp.workspace_id = r.workspace_id AND rp.role_id = r.id "
                f"LEFT JOIN zo.permissions p ON p.id = rp.permission_id "
                f"WHERE r.workspace_id = :ws {c_filter} "
                f"GROUP BY r.id, r.workspace_id, r.created_at, r.updated_at, r.revision, r.key, r.label, r.builtin "
                f"ORDER BY r.created_at DESC, r.id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /roles",
            filters={},
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[RoleDTO](
        items=[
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
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/roles", status_code=201, response_model=RoleDTO)
def create_role(
    payload: RoleCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RoleDTO | JSONResponse:
    require_capability(principal, "members.manage")
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /roles",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        dup = conn.execute(
            text("SELECT id FROM zo.roles WHERE workspace_id = :ws AND key = :k"),
            {"ws": str(principal.workspace_id), "k": payload.key},
        ).first()
        if dup is not None:
            raise ApiProblem(status=409, code="CONFLICT", title="Role exists", detail="A role with this key already exists.")

        perm_rows = conn.execute(
            text("SELECT id, code FROM zo.permissions WHERE code = ANY(:codes)"),
            {"codes": list(set(payload.permissions))},
        ).mappings().all()
        found_codes = {str(p["code"]) for p in perm_rows}
        unknown = sorted(set(payload.permissions) - found_codes)
        if unknown:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Unknown permissions",
                detail=f"Unknown permission codes: {', '.join(unknown)}",
            )

        rrow = conn.execute(
            text(
                "INSERT INTO zo.roles (workspace_id, key, label, builtin, revision) "
                "VALUES (:ws, :k, :lbl, false, 1) "
                "RETURNING id, workspace_id, created_at, updated_at, revision, key, label, builtin"
            ),
            {"ws": str(principal.workspace_id), "k": payload.key, "lbl": payload.label.strip()},
        ).mappings().one()

        for p in perm_rows:
            conn.execute(
                text(
                    "INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id) "
                    "VALUES (:ws, :rid, :pid)"
                ),
                {"ws": str(principal.workspace_id), "rid": str(rrow["id"]), "pid": str(p["id"])},
            )

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="role.create",
            resource_kind="role",
            resource_id=rrow["id"],
            outcome="success",
            request_id=_req_id(request),
        )

        dto = RoleDTO(
            id=rrow["id"],
            workspace_id=rrow["workspace_id"],
            created_at=rrow["created_at"],
            updated_at=rrow["updated_at"],
            revision=str(rrow["revision"]),
            key=str(rrow["key"]),
            label=str(rrow["label"]),
            builtin=bool(rrow["builtin"]),
            permissions=sorted(found_codes),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /roles",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["ETag"] = f'"{dto.revision}"'
    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/roles"
    return dto


@router.patch("/roles/{role_id}", response_model=RoleDTO)
def patch_role(
    role_id: UUID,
    payload: RolePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RoleDTO:
    require_capability(principal, "members.manage")
    expected_rev = parse_if_match(if_match)
    if payload.label is None and payload.permissions is None:
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Empty update", detail="Provide label or permissions.")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        current = conn.execute(
            text("SELECT id, builtin, revision FROM zo.roles WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "rid": str(role_id)},
        ).mappings().first()
        if current is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Role not found.")
        if bool(current["builtin"]):
            raise ApiProblem(
                status=403,
                code="POLICY_DENIED",
                title="Builtin role immutable",
                detail="Builtin workspace roles cannot be modified.",
            )
        if int(current["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the role before updating.",
                current_revision=str(current["revision"]),
            )

        if payload.permissions is not None:
            perm_rows = conn.execute(
                text("SELECT id, code FROM zo.permissions WHERE code = ANY(:codes)"),
                {"codes": list(set(payload.permissions))},
            ).mappings().all()
            found_codes = {str(p["code"]) for p in perm_rows}
            unknown = sorted(set(payload.permissions) - found_codes)
            if unknown:
                raise ApiProblem(
                    status=422,
                    code="VALIDATION_FAILED",
                    title="Unknown permissions",
                    detail=f"Unknown permission codes: {', '.join(unknown)}",
                )
            conn.execute(
                text("DELETE FROM zo.role_permissions WHERE workspace_id = :ws AND role_id = :rid"),
                {"ws": str(principal.workspace_id), "rid": str(role_id)},
            )
            for p in perm_rows:
                conn.execute(
                    text(
                        "INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id) "
                        "VALUES (:ws, :rid, :pid)"
                    ),
                    {"ws": str(principal.workspace_id), "rid": str(role_id), "pid": str(p["id"])},
                )

        rrow = conn.execute(
            text(
                "UPDATE zo.roles SET label = COALESCE(:lbl, label), revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :rid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, key, label, builtin"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(role_id),
                "lbl": payload.label.strip() if payload.label is not None else None,
            },
        ).mappings().one()

        perms = conn.execute(
            text(
                "SELECT p.code FROM zo.role_permissions rp "
                "JOIN zo.permissions p ON p.id = rp.permission_id "
                "WHERE rp.workspace_id = :ws AND rp.role_id = :rid ORDER BY p.code ASC"
            ),
            {"ws": str(principal.workspace_id), "rid": str(role_id)},
        ).scalars().all()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="role.update",
            resource_kind="role",
            resource_id=role_id,
            outcome="success",
            request_id=_req_id(request),
        )

    dto = RoleDTO(
        id=rrow["id"],
        workspace_id=rrow["workspace_id"],
        created_at=rrow["created_at"],
        updated_at=rrow["updated_at"],
        revision=str(rrow["revision"]),
        key=str(rrow["key"]),
        label=str(rrow["label"]),
        builtin=bool(rrow["builtin"]),
        permissions=[str(p) for p in perms],
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.put("/members/{member_id}/roles", response_model=MemberDTO)
def put_member_roles(
    member_id: UUID,
    payload: MemberRolesPutRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> MemberDTO:
    require_capability(principal, "members.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        current = conn.execute(
            text("SELECT id, status, revision FROM zo.memberships WHERE workspace_id = :ws AND id = :mid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "mid": str(member_id)},
        ).mappings().first()
        if current is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Member not found.")
        if int(current["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh member details before assigning roles.",
                current_revision=str(current["revision"]),
                current_status=str(current["status"]),
            )

        unique_role_ids = list(dict.fromkeys(payload.role_ids))
        target_roles = conn.execute(
            text("SELECT id, key FROM zo.roles WHERE workspace_id = :ws AND id = ANY(:rids)"),
            {"ws": str(principal.workspace_id), "rids": [str(r) for r in unique_role_ids]},
        ).mappings().all()
        if len(target_roles) != len(unique_role_ids):
            raise ApiProblem(status=404, code="NOT_FOUND", title="Role not found", detail="One or more role IDs do not exist in this workspace.")

        new_keys = {str(r["key"]) for r in target_roles}
        if (
            _member_has_owner_role(conn, principal.workspace_id, member_id)
            and "owner" not in new_keys
            and _count_other_active_owners(conn, principal.workspace_id, member_id) == 0
        ):
            raise ApiProblem(
                status=409,
                code="CONFLICT",
                title="Last owner protected",
                detail="Cannot remove the owner role from the last active workspace owner.",
            )

        # Insert new roles BEFORE deleting removed roles so self-role updates never
        # transiently strip members.manage mid-transaction under FORCE RLS.
        for rid in unique_role_ids:
            conn.execute(
                text(
                    "INSERT INTO zo.member_roles (workspace_id, member_id, role_id, assigned_by) "
                    "VALUES (:ws, :mid, :rid, :by) "
                    "ON CONFLICT (workspace_id, member_id, role_id) DO NOTHING"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "mid": str(member_id),
                    "rid": str(rid),
                    "by": str(principal.member_id),
                },
            )
        conn.execute(
            text(
                "DELETE FROM zo.member_roles "
                "WHERE workspace_id = :ws AND member_id = :mid AND NOT (role_id = ANY(:rids))"
            ),
            {
                "ws": str(principal.workspace_id),
                "mid": str(member_id),
                "rids": [str(r) for r in unique_role_ids],
            },
        )
        conn.execute(
            text("UPDATE zo.memberships SET revision = revision + 1 WHERE workspace_id = :ws AND id = :mid"),
            {"ws": str(principal.workspace_id), "mid": str(member_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="member.roles.replace",
            resource_kind="membership",
            resource_id=member_id,
            outcome="success",
            request_id=_req_id(request),
            details={"role_keys": sorted(new_keys)},
        )
        dto = _load_member_dto(conn, principal.workspace_id, member_id)

    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/resource-grants", response_model=PageResponse[ResourceGrantDTO])
def list_resource_grants(
    member_id: UUID | None = Query(default=None),
    resource_kind: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ResourceGrantDTO]:
    require_capability(principal, "members.manage")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if member_id is not None:
        filters["member_id"] = str(member_id)
        clauses.append("member_id = :mid")
        params["mid"] = str(member_id)
    if resource_kind is not None:
        filters["resource_kind"] = resource_kind
        clauses.append("resource_kind = :rk")
        params["rk"] = resource_kind
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /resource-grants",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, member_id, resource_kind, resource_id, "
                f"capability, expires_at, revoked_at FROM zo.resource_grants "
                f"WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /resource-grants",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[ResourceGrantDTO](
        items=[
            ResourceGrantDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                member_id=r["member_id"],
                resource_kind=r["resource_kind"],
                resource_id=r["resource_id"],
                capability=str(r["capability"]),
                expires_at=r["expires_at"],
                revoked_at=r["revoked_at"],
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/resource-grants", status_code=201, response_model=ResourceGrantDTO)
def create_resource_grant(
    payload: ResourceGrantCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ResourceGrantDTO | JSONResponse:
    require_capability(principal, "members.manage")
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /resource-grants",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        m_exists = conn.execute(
            text("SELECT id FROM zo.memberships WHERE workspace_id = :ws AND id = :mid"),
            {"ws": str(principal.workspace_id), "mid": str(payload.member_id)},
        ).first()
        if m_exists is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Member not found", detail="Target member does not exist in this workspace.")

        row = conn.execute(
            text(
                "INSERT INTO zo.resource_grants (workspace_id, member_id, resource_kind, resource_id, capability, expires_at) "
                "VALUES (:ws, :mid, :rk, :rid, :cap, :exp) "
                "RETURNING id, workspace_id, created_at, member_id, resource_kind, resource_id, capability, expires_at, revoked_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "mid": str(payload.member_id),
                "rk": payload.resource_kind,
                "rid": str(payload.resource_id),
                "cap": payload.capability,
                "exp": payload.expires_at,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="resource_grant.create",
            resource_kind="resource_grant",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )

        dto = ResourceGrantDTO(
            id=row["id"],
            workspace_id=row["workspace_id"],
            created_at=row["created_at"],
            member_id=row["member_id"],
            resource_kind=row["resource_kind"],
            resource_id=row["resource_id"],
            capability=str(row["capability"]),
            expires_at=row["expires_at"],
            revoked_at=row["revoked_at"],
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /resource-grants",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/resource-grants"
    return dto


@router.delete("/resource-grants/{grant_id}", status_code=204)
def delete_resource_grant(
    grant_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "members.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /resource-grants/{grant_id}",
            raw_idem_key=idempotency_key,
            canonical_payload={"grant_id": str(grant_id)},
        )
        if cached is not None:
            return Response(status_code=cached[0])

        updated = conn.execute(
            text(
                "UPDATE zo.resource_grants SET revoked_at = COALESCE(revoked_at, now()) "
                "WHERE workspace_id = :ws AND id = :gid RETURNING id"
            ),
            {"ws": str(principal.workspace_id), "gid": str(grant_id)},
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Resource grant not found.")

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="resource_grant.revoke",
            resource_kind="resource_grant",
            resource_id=grant_id,
            outcome="success",
            request_id=_req_id(request),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /resource-grants/{grant_id}",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=204,
            response_body=None,
        )
    return Response(status_code=204)


# --- Site Scopes ---

@router.get("/sites", response_model=PageResponse[SiteDTO])
def list_sites(
    enabled: bool | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[SiteDTO]:
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if enabled is not None:
        filters["enabled"] = enabled
        clauses.append("enabled = :en")
        params["en"] = enabled
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /sites",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, revision, origin, label, "
                f"capabilities, restrictions, enabled FROM zo.site_scopes "
                f"WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /sites",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[SiteDTO](
        items=[
            SiteDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                revision=str(r["revision"]),
                origin=str(r["origin"]),
                label=str(r["label"]),
                capabilities=list(r["capabilities"]),
                restrictions=SiteRestrictionsDTO.model_validate(r["restrictions"]),
                enabled=bool(r["enabled"]),
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/sites", status_code=201, response_model=SiteDTO)
def create_site(
    payload: SiteCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SiteDTO | JSONResponse:
    require_capability(principal, "policy.manage", "workspace.manage")
    app_cfg: Settings = getattr(request.app.state, "settings", settings)
    if (app_cfg.zo_plane == "cloud" or app_cfg.zo_env == "production") and (
        payload.origin.startswith("http://127.0.0.1") or payload.origin.startswith("http://localhost")
    ):
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Loopback origin prohibited in production",
            detail="Hosted and production workspaces only permit canonical HTTPS site origins.",
        )
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /sites",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        dup = conn.execute(
            text("SELECT id FROM zo.site_scopes WHERE workspace_id = :ws AND origin = :orig"),
            {"ws": str(principal.workspace_id), "orig": payload.origin},
        ).first()
        if dup is not None:
            raise ApiProblem(status=409, code="CONFLICT", title="Site exists", detail="This origin is already registered in the workspace.")

        row = conn.execute(
            text(
                "INSERT INTO zo.site_scopes (workspace_id, origin, label, capabilities, restrictions, enabled, revision, created_by) "
                "VALUES (:ws, :orig, :lbl, CAST(:caps AS jsonb), CAST(:rest AS jsonb), true, 1, :by) "
                "RETURNING id, workspace_id, created_at, updated_at, revision, origin, label, capabilities, restrictions, enabled"
            ),
            {
                "ws": str(principal.workspace_id),
                "orig": payload.origin,
                "lbl": payload.label.strip(),
                "caps": json.dumps(payload.capabilities),
                "rest": json.dumps(payload.restrictions.model_dump(mode="json")),
                "by": str(principal.member_id),
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="site.create",
            resource_kind="site_scope",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )

        dto = SiteDTO(
            id=row["id"],
            workspace_id=row["workspace_id"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            revision=str(row["revision"]),
            origin=str(row["origin"]),
            label=str(row["label"]),
            capabilities=list(row["capabilities"]),
            restrictions=SiteRestrictionsDTO.model_validate(row["restrictions"]),
            enabled=bool(row["enabled"]),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /sites",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["ETag"] = f'"{dto.revision}"'
    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/sites"
    return dto


@router.patch("/sites/{site_id}", response_model=SiteDTO)
def patch_site(
    site_id: UUID,
    payload: SitePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SiteDTO:
    require_capability(principal, "policy.manage", "workspace.manage")
    expected_rev = parse_if_match(if_match)
    if (
        payload.label is None
        and payload.capabilities is None
        and payload.restrictions is None
        and payload.enabled is None
    ):
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Empty update", detail="Provide at least one site field to update.")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        current = conn.execute(
            text("SELECT id, revision FROM zo.site_scopes WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "sid": str(site_id)},
        ).mappings().first()
        if current is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Not found", detail="Site scope not found.")
        if int(current["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh site scope before updating.",
                current_revision=str(current["revision"]),
            )

        row = conn.execute(
            text(
                "UPDATE zo.site_scopes SET "
                "label = COALESCE(:lbl, label), "
                "capabilities = COALESCE(CAST(:caps AS jsonb), capabilities), "
                "restrictions = COALESCE(CAST(:rest AS jsonb), restrictions), "
                "enabled = COALESCE(:en, enabled), "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :sid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, origin, label, capabilities, restrictions, enabled"
            ),
            {
                "ws": str(principal.workspace_id),
                "sid": str(site_id),
                "lbl": payload.label.strip() if payload.label is not None else None,
                "caps": json.dumps(payload.capabilities) if payload.capabilities is not None else None,
                "rest": json.dumps(payload.restrictions.model_dump(mode="json")) if payload.restrictions is not None else None,
                "en": payload.enabled,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="site.update",
            resource_kind="site_scope",
            resource_id=site_id,
            outcome="success",
            request_id=_req_id(request),
        )

    dto = SiteDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=str(row["revision"]),
        origin=str(row["origin"]),
        label=str(row["label"]),
        capabilities=list(row["capabilities"]),
        restrictions=SiteRestrictionsDTO.model_validate(row["restrictions"]),
        enabled=bool(row["enabled"]),
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


# --- Consents ---

@router.get("/consents", response_model=PageResponse[ConsentDTO])
def list_consents(
    kind: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ConsentDTO]:
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws", "member_id = :mid"]
    params: dict[str, Any] = {
        "ws": str(principal.workspace_id),
        "mid": str(principal.member_id),
        "lim": limit + 1,
    }
    if kind is not None:
        filters["kind"] = kind
        clauses.append("kind = :k")
        params["k"] = kind
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /consents",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, kind, decision, scope, expires_at "
                f"FROM zo.consents WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /consents",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[ConsentDTO](
        items=[
            ConsentDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                kind=r["kind"],
                decision=r["decision"],
                scope=ConsentScopeDTO.model_validate(r["scope"]),
                expires_at=r["expires_at"],
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/consents", status_code=201, response_model=ConsentDTO)
def create_consent(
    payload: ConsentCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ConsentDTO | JSONResponse:
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /consents",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        row = conn.execute(
            text(
                "INSERT INTO zo.consents (workspace_id, member_id, kind, scope, decision, expires_at) "
                "VALUES (:ws, :mid, :k, CAST(:sc AS jsonb), :dec, :exp) "
                "RETURNING id, workspace_id, created_at, kind, decision, scope, expires_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "mid": str(principal.member_id),
                "k": payload.kind,
                "sc": json.dumps(payload.scope.model_dump(mode="json", exclude_none=True)),
                "dec": payload.decision,
                "exp": payload.expires_at,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="consent.record",
            resource_kind="consent",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"kind": payload.kind, "decision": payload.decision},
        )

        dto = ConsentDTO(
            id=row["id"],
            workspace_id=row["workspace_id"],
            created_at=row["created_at"],
            kind=row["kind"],
            decision=row["decision"],
            scope=ConsentScopeDTO.model_validate(row["scope"]),
            expires_at=row["expires_at"],
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /consents",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/consents"
    return dto


# --- Audit & Operations ---

_AUDIT_RESOURCE_ALIASES: dict[str, list[str]] = {
    "approval": ["approval", "approval_request", "approval_decision"],
    "credential": ["credential", "credential_ref", "credential_grant"],
    "device": ["device", "pairing_request"],
    "member": ["member", "membership", "invitation", "role", "resource_grant"],
    "policy": ["policy", "policy_version", "site_scope", "workspace_settings", "consent", "deletion_job"],
    "provider": ["provider", "provider_connection", "model_preference"],
    "run": ["run", "exception", "recovery_action", "simulation"],
    "task": ["task", "plan_version"],
    "workflow": ["workflow", "workflow_version", "template", "recording"],
    "schedule": ["schedule", "webhook_key", "goal_monitor", "employee"],
}


@router.get("/audit", response_model=PageResponse[AuditEventDTO])
def list_audit_events(
    resource_kind: str | None = Query(default=None),
    resource_id: UUID | None = Query(default=None),
    from_ts: datetime | None = Query(default=None, alias="from"),
    to_ts: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[AuditEventDTO]:
    require_capability(principal, "audit.read")
    if from_ts and to_ts and from_ts >= to_ts:
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid time window", detail="'from' must be strictly earlier than 'to'.")

    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if resource_kind is not None:
        filters["resource_kind"] = resource_kind
        mapped_kinds = _AUDIT_RESOURCE_ALIASES.get(resource_kind, [resource_kind])
        clauses.append("resource_kind = ANY(:rks)")
        params["rks"] = mapped_kinds
    if resource_id is not None:
        filters["resource_id"] = str(resource_id)
        clauses.append("resource_id = :rid")
        params["rid"] = str(resource_id)
    if from_ts is not None:
        filters["from"] = from_ts.astimezone(UTC).isoformat()
        clauses.append("occurred_at >= :fr")
        params["fr"] = from_ts
    if to_ts is not None:
        filters["to"] = to_ts.astimezone(UTC).isoformat()
        clauses.append("occurred_at < :to")
        params["to"] = to_ts
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /audit",
            filters=filters,
        )
        clauses.append("(occurred_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, actor_id, device_id, operation, "
                f"resource_kind, resource_id, outcome, correlation_id, occurred_at, details "
                f"FROM zo.audit_events WHERE {' AND '.join(clauses)} "
                f"ORDER BY occurred_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /audit",
            filters=filters,
            created_at=last["occurred_at"],
            row_id=last["id"],
        )

    return PageResponse[AuditEventDTO](
        items=[
            AuditEventDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                actor_id=r["actor_id"],
                device_id=r["device_id"],
                operation=str(r["operation"]),
                resource_kind=str(r["resource_kind"]),
                resource_id=r["resource_id"],
                outcome=str(r["outcome"]),
                correlation_id=r["correlation_id"],
                occurred_at=r["occurred_at"],
                details=dict(r["details"]) if isinstance(r["details"], dict) else {},
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/operations/{operation_id}", response_model=OperationDTO)
def get_operation(
    operation_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> OperationDTO:
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        jrow = conn.execute(
            text("SELECT id, kind, status, run_id, payload FROM zo.jobs WHERE workspace_id = :ws AND id = :oid"),
            {"ws": str(principal.workspace_id), "oid": str(operation_id)},
        ).mappings().first()
        if jrow is not None:
            status_map = {
                "queued": "queued",
                "leased": "running",
                "done": "complete",
                "dead": "failed",
                "cancelled": "cancelled",
            }
            payload_dict = dict(jrow["payload"]) if isinstance(jrow["payload"], dict) else {}
            res_id = payload_dict.get("result_resource_id")
            result_uuid = UUID(str(res_id)) if res_id else jrow["run_id"]
            err_dict: dict[str, Any] | None = None
            if jrow["status"] == "dead":
                # Never forward raw worker exceptions, which may contain request or DB data.
                is_provider = jrow["kind"] == "provider.verify"
                provider = payload_dict.get("provider")
                details = {
                    "ollama": "Ollama support has been retired. Manual browser tools are still available.",
                    "gemini": "Gemini verification is unavailable on this deployment. No model request was sent.",
                    "groq": ("Enable Groq first, then verify it." if payload_dict.get("last_error") == "ENABLE_PROVIDER"
                             else "Groq could not verify the model. Check the free quota and server configuration."),
                }
                err_dict = {
                    "type": "about:blank",
                    "title": "Provider unavailable" if is_provider else "Operation failed",
                    "status": 503 if is_provider else 500,
                    "detail": details.get(str(provider), "Provider verification failed.") if is_provider
                    else "The background operation failed. Check its status before retrying.",
                    "instance": f"/api/v1/workspaces/{principal.workspace_id}/operations/{operation_id}",
                    "code": "PROVIDER_UNAVAILABLE" if is_provider else "INTERNAL_ERROR",
                    "correlation_id": str(operation_id),
                }
                if jrow["kind"] == "plan.compile":
                    failures = {
                        "PROVIDER_UNAVAILABLE": (503, "No AI model available",
                                                 "Check Models for an enabled, verified provider compatible with this task. Your task is saved."),
                        "BLOCKED_PRIVACY": (403, "Cloud planning blocked", "This task requires an eligible local model. Your task is saved."),
                        "BLOCKED_QUOTA": (429, "Free quota exhausted", "Wait for the free quota to reset before planning again."),
                        "RATE_LIMITED": (429, "Model busy", "Wait before requesting another plan."),
                    }
                    code = str(payload_dict.get("last_error"))
                    if code in failures:
                        status, title, detail = failures[code]
                        err_dict.update(code=code, status=status, title=title, detail=detail)
            return OperationDTO(
                id=jrow["id"],
                kind=str(jrow["kind"]),
                status=status_map.get(str(jrow["status"]), "queued"),  # type: ignore[arg-type]
                result_resource_id=result_uuid,
                error=err_dict,
            )

        drow = conn.execute(
            text("SELECT id, state, resource_id FROM zo.deletion_jobs WHERE workspace_id = :ws AND id = :oid"),
            {"ws": str(principal.workspace_id), "oid": str(operation_id)},
        ).mappings().first()
        if drow is not None:
            dstatus_map = {
                "pending": "queued",
                "running": "running",
                "blocked": "blocked",
                "completed": "complete",
                "failed": "failed",
            }
            return OperationDTO(
                id=drow["id"],
                kind="deletion",
                status=dstatus_map.get(str(drow["state"]), "queued"),  # type: ignore[arg-type]
                result_resource_id=drow["resource_id"],
            )

    raise ApiProblem(
        status=404,
        code="NOT_FOUND",
        title="Operation not found",
        detail="The requested operation does not exist or is not accessible.",
    )
