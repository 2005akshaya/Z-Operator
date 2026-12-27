"""B4 Opaque Credential Reference & Grant Foundations (§3.8 B4/R1 — zero raw secret storage)."""
from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import text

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
from z_operator.api.security import decode_cursor, encode_cursor, parse_if_match
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b4 import (
    CredentialCreateRequest,
    CredentialDTO,
    CredentialEnrollRequest,
    CredentialGrantCreateRequest,
    CredentialGrantDTO,
    CredentialPatchRequest,
    CredentialSecretRequest,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/credentials", tags=["credentials"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_cred_dto(r: Any) -> CredentialDTO:
    return CredentialDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        site_id=r["site_id"],
        label=str(r["label"]),
        storage_mode=r["storage_mode"],
        opaque_ref=str(r["opaque_ref"]),
        key_version=r["key_version"],
        status=r["status"],
        last_used_at=r["last_used_at"],
    )


@router.get("", response_model=PageResponse[CredentialDTO])
def list_credentials(
    site_id: UUID | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[CredentialDTO]:
    require_capability(principal, "vault.manage", "run.start", "workspace.manage")
    filters = {"site_id": str(site_id) if site_id else None}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if site_id is not None:
        clauses.append("site_id = :sid")
        params["sid"] = str(site_id)
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /credentials",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, site_id, "
                f"label, storage_mode, opaque_ref, key_version, status, last_used_at "
                f"FROM zo.credential_refs WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /credentials",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[CredentialDTO](
        items=[_row_to_cred_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.post("", status_code=201, response_model=CredentialDTO)
def create_credential(
    payload: CredentialCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CredentialDTO | JSONResponse:
    require_capability(principal, "vault.manage", "workspace.manage")
    if payload.storage_mode == "encrypted_cloud":
        raise ApiProblem(
            status=403,
            code="POLICY_DENIED",
            title="Cloud vault disabled in local pilot",
            detail="Encrypted cloud credential storage is disabled until separately approved; use 'local_keyring'.",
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
            route="POST /credentials",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        site_ok = conn.execute(
            text("SELECT id FROM zo.site_scopes WHERE workspace_id = :ws AND id = :sid"),
            {"ws": str(principal.workspace_id), "sid": str(payload.site_id)},
        ).first()
        if site_ok is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Site not found", detail="Referenced site scope not found.")

        row = conn.execute(
            text(
                "INSERT INTO zo.credential_refs "
                "(workspace_id, owner_id, site_id, label, storage_mode, opaque_ref, status, revision) "
                "VALUES (:ws, :own, :sid, :lbl, :sm, :oref, 'missing', 1) "
                "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, site_id, "
                "label, storage_mode, opaque_ref, key_version, status, last_used_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "own": str(principal.member_id),
                "sid": str(payload.site_id),
                "lbl": payload.label.strip(),
                "sm": payload.storage_mode,
                "oref": payload.opaque_ref.strip(),
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="credential.create",
            resource_kind="credential_ref",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"storage_mode": payload.storage_mode},
        )
        dto = _row_to_cred_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /credentials",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/{cred_id}", response_model=CredentialDTO)
def patch_credential(
    cred_id: UUID,
    payload: CredentialPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CredentialDTO:
    require_capability(principal, "vault.manage", "workspace.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text(
                "SELECT id, revision, label FROM zo.credential_refs "
                "WHERE workspace_id = :ws AND id = :cid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "cid": str(cred_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Credential not found", detail="Credential reference not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Credential changed",
                detail="Refresh credential reference before updating.",
                current_revision=str(cur["revision"]),
            )
        row = conn.execute(
            text(
                "UPDATE zo.credential_refs SET label = :lbl, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :cid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, site_id, "
                "label, storage_mode, opaque_ref, key_version, status, last_used_at"
            ),
            {"ws": str(principal.workspace_id), "cid": str(cred_id), "lbl": (payload.label or cur["label"]).strip()},
        ).mappings().one()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="credential.update",
            resource_kind="credential_ref",
            resource_id=cred_id,
            outcome="success",
            request_id=_req_id(request),
        )
    dto = _row_to_cred_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/{cred_id}/enroll", response_model=CredentialDTO)
def enroll_credential_local_ref(
    cred_id: UUID,
    payload: CredentialEnrollRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CredentialDTO | JSONResponse:
    """Confirm opaque local-keyring enrollment (never accepts or stores raw secret values)."""
    require_capability(principal, "vault.manage", "workspace.manage")
    expected_rev = parse_if_match(if_match)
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
            route=f"POST /credentials/{cred_id}/enroll",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = conn.execute(
            text(
                "SELECT id, revision, opaque_ref, status FROM zo.credential_refs "
                "WHERE workspace_id = :ws AND id = :cid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "cid": str(cred_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Credential not found", detail="Credential reference not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Credential changed",
                detail="Refresh credential reference before enrolling.",
                current_revision=str(cur["revision"]),
            )
        if cur["status"] == "revoked":
            raise ApiProblem(
                status=409,
                code="CREDENTIAL_REVOKED",
                title="Credential revoked",
                detail="Cannot enroll a revoked credential reference.",
            )

        row = conn.execute(
            text(
                "UPDATE zo.credential_refs SET status = 'active', opaque_ref = :oref, "
                "key_version = 'local-keyring-v1', revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :cid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, site_id, "
                "label, storage_mode, opaque_ref, key_version, status, last_used_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "cid": str(cred_id),
                "oref": (payload.opaque_ref or cur["opaque_ref"]).strip(),
            },
        ).mappings().one()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="credential.enroll",
            resource_kind="credential_ref",
            resource_id=cred_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_cred_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /credentials/{cred_id}/enroll",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/{cred_id}/secret", status_code=204)
def enroll_credential_secret(
    cred_id: UUID,
    _payload: CredentialSecretRequest,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
) -> Response:
    """Explicitly gated — unapproved raw secret enrollment is disabled in local pilot mode."""
    require_capability(principal, "vault.manage")
    parse_if_match(if_match)
    raise ApiProblem(
        status=403,
        code="POLICY_DENIED",
        title="Credential secret upload disabled",
        detail=f"Direct secret enrollment for credential '{cred_id}' is disabled in zero-cost local pilot mode.",
    )


@router.delete("/{cred_id}", status_code=204)
def revoke_credential(
    cred_id: UUID,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "vault.manage", "workspace.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text("SELECT id, revision FROM zo.credential_refs WHERE workspace_id = :ws AND id = :cid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "cid": str(cred_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Credential not found", detail="Credential reference not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Credential changed",
                detail="Refresh credential reference before revoking.",
                current_revision=str(cur["revision"]),
            )
        conn.execute(
            text("UPDATE zo.credential_refs SET status = 'revoked', revision = revision + 1 WHERE workspace_id = :ws AND id = :cid"),
            {"ws": str(principal.workspace_id), "cid": str(cred_id)},
        )
        conn.execute(
            text("UPDATE zo.credential_grants SET revoked_at = COALESCE(revoked_at, now()) WHERE workspace_id = :ws AND credential_id = :cid"),
            {"ws": str(principal.workspace_id), "cid": str(cred_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="credential.revoke",
            resource_kind="credential_ref",
            resource_id=cred_id,
            outcome="success",
            request_id=_req_id(request),
        )
    return Response(status_code=204)


@router.get("/{cred_id}/grants", response_model=PageResponse[CredentialGrantDTO])
def list_credential_grants(
    cred_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[CredentialGrantDTO]:
    require_capability(principal, "vault.manage", "workspace.manage")
    filters = {"cred_id": str(cred_id)}
    clauses = ["workspace_id = :ws", "credential_id = :cid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "cid": str(cred_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /credentials/{cred_id}/grants",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, credential_id, member_id, "
                f"granted_by, allowed_ops, expires_at, revoked_at "
                f"FROM zo.credential_grants WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /credentials/{cred_id}/grants",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[CredentialGrantDTO](
        items=[
            CredentialGrantDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                credential_id=r["credential_id"],
                member_id=r["member_id"],
                granted_by=r["granted_by"],
                allowed_ops=[str(op) for op in (r["allowed_ops"] or [])],
                expires_at=r["expires_at"],
                revoked_at=r["revoked_at"],
            )
            for r in page
        ],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.post("/{cred_id}/grants", status_code=201, response_model=CredentialGrantDTO)
def create_credential_grant(
    cred_id: UUID,
    payload: CredentialGrantCreateRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CredentialGrantDTO | JSONResponse:
    require_capability(principal, "vault.manage", "workspace.manage")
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
            route=f"POST /credentials/{cred_id}/grants",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cred = conn.execute(
            text("SELECT id, status FROM zo.credential_refs WHERE workspace_id = :ws AND id = :cid"),
            {"ws": str(principal.workspace_id), "cid": str(cred_id)},
        ).mappings().first()
        if cred is None or cred["status"] == "revoked":
            raise ApiProblem(status=404, code="NOT_FOUND", title="Credential not found", detail="Active credential reference not found.")

        row = conn.execute(
            text(
                "INSERT INTO zo.credential_grants "
                "(workspace_id, credential_id, member_id, granted_by, allowed_ops, expires_at) "
                "VALUES (:ws, :cid, :mid, :gb, CAST(:ops AS jsonb), :exp) "
                "RETURNING id, workspace_id, created_at, updated_at, credential_id, member_id, "
                "granted_by, allowed_ops, expires_at, revoked_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "cid": str(cred_id),
                "mid": str(payload.member_id),
                "gb": str(principal.member_id),
                "ops": json.dumps(payload.allowed_ops),
                "exp": datetime.now(UTC) + timedelta(seconds=payload.expires_in_seconds),
            },
        ).mappings().one()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="credential.grant.create",
            resource_kind="credential_grant",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )
        dto = CredentialGrantDTO(
            id=row["id"],
            workspace_id=row["workspace_id"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            credential_id=row["credential_id"],
            member_id=row["member_id"],
            granted_by=row["granted_by"],
            allowed_ops=[str(op) for op in (row["allowed_ops"] or [])],
            expires_at=row["expires_at"],
            revoked_at=row["revoked_at"],
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /credentials/{cred_id}/grants",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.delete("/{cred_id}/grants/{grant_id}", status_code=204)
def revoke_credential_grant(
    cred_id: UUID,
    grant_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "vault.manage", "workspace.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /credentials/{cred_id}/grants/{grant_id}",
            raw_idem_key=idempotency_key,
            canonical_payload={"cred_id": str(cred_id), "grant_id": str(grant_id)},
        )
        if cached is not None:
            return Response(status_code=204)

        updated = conn.execute(
            text(
                "UPDATE zo.credential_grants SET revoked_at = COALESCE(revoked_at, now()) "
                "WHERE workspace_id = :ws AND credential_id = :cid AND id = :gid RETURNING id"
            ),
            {"ws": str(principal.workspace_id), "cid": str(cred_id), "gid": str(grant_id)},
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Grant not found", detail="Credential grant not found.")
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="credential.grant.revoke",
            resource_kind="credential_grant",
            resource_id=grant_id,
            outcome="success",
            request_id=_req_id(request),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /credentials/{cred_id}/grants/{grant_id}",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=204,
            response_body={},
        )
    return Response(status_code=204)
