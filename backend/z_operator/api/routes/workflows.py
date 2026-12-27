"""B5 Workflows, Immutable Published Versions, Cloning & Templates (§3.6)."""

from __future__ import annotations

import json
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
from z_operator.api.security import decode_cursor, decode_int_cursor, encode_cursor, encode_int_cursor, parse_if_match
from z_operator.application.workflow_reuse import normalize_workflow_field_schema, validate_workflow_graph
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b5 import (
    TemplateCreateRequest,
    TemplateDTO,
    TemplateInstantiateRequest,
    TemplatePatchRequest,
    WorkflowCloneRequest,
    WorkflowCreateRequest,
    WorkflowDTO,
    WorkflowPatchRequest,
    WorkflowValidationDTO,
    WorkflowVersionCreateRequest,
    WorkflowVersionDTO,
    WorkflowVersionPatchRequest,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["workflows-templates"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_workflow_dto(r: Any) -> WorkflowDTO:
    return WorkflowDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        name=str(r["name"]),
        description=str(r["description"]),
        status=r["status"],
    )


def _row_to_version_dto(r: Any) -> WorkflowVersionDTO:
    return WorkflowVersionDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        workflow_id=r["workflow_id"],
        version=int(r["version"]),
        author_id=r["author_id"],
        graph=dict(r["graph"]) if isinstance(r["graph"], dict) else {},
        input_schema=normalize_workflow_field_schema(r["input_schema"] if isinstance(r["input_schema"], dict) else {}),
        output_schema=normalize_workflow_field_schema(r["output_schema"] if isinstance(r["output_schema"], dict) else {}),
        validation=dict(r["validation"]) if isinstance(r["validation"], dict) else {},
        status=r["status"],
        digest=bytes(r["digest"]).hex() if r["digest"] is not None else None,
        published_at=r["published_at"],
    )


def _row_to_template_dto(r: Any) -> TemplateDTO:
    return TemplateDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        workflow_version_id=r["workflow_version_id"],
        name=str(r["name"]),
        category=str(r["category"]),
        description=str(r["description"]),
        tags=[str(t) for t in (r["tags"] or [])],
        visibility=r["visibility"],
        status=r["status"],
    )


# ==============================================================================
# 1. Workflows & Versions (11 endpoints)
# ==============================================================================


@router.get("/workflows", response_model=PageResponse[WorkflowDTO])
def list_workflows(
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[WorkflowDTO]:
    require_capability(principal, "workflow.read", "workflow.write", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status is not None:
        filters["status"] = status
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /workflows",
            filters=filters,
        )
        clauses.append("(updated_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status "
                    f"FROM zo.workflows WHERE {' AND '.join(clauses)} ORDER BY updated_at DESC, id DESC LIMIT :lim"
                ),
                params,
            )
            .mappings()
            .all()
        )

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /workflows",
            filters=filters,
            created_at=last["updated_at"],
            row_id=last["id"],
        )
    return PageResponse[WorkflowDTO](
        items=[_row_to_workflow_dto(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/workflows", status_code=201, response_model=WorkflowDTO)
def create_workflow(
    payload: WorkflowCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowDTO | JSONResponse:
    require_capability(principal, "workflow.write")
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
            route="POST /workflows",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.workflows (workspace_id, owner_id, name, description, status, revision) "
                    "VALUES (:ws, :own, :nm, :desc, 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "nm": payload.name.strip(),
                    "desc": payload.description.strip(),
                },
            )
            .mappings()
            .one()
        )

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workflow.create",
            resource_kind="workflow",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_workflow_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /workflows",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/workflows/{workflow_id}", response_model=WorkflowDTO)
def get_workflow(
    workflow_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowDTO:
    require_capability(principal, "workflow.read", "workflow.write", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = (
            conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status "
                    "FROM zo.workflows WHERE workspace_id = :ws AND id = :wid"
                ),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
            )
            .mappings()
            .first()
        )
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow not found", detail="Workflow not found.")
    dto = _row_to_workflow_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/workflows/{workflow_id}", response_model=WorkflowDTO)
def patch_workflow(
    workflow_id: UUID,
    payload: WorkflowPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowDTO:
    require_capability(principal, "workflow.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text("SELECT id, name, description, status, revision FROM zo.workflows WHERE workspace_id = :ws AND id = :wid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow not found", detail="Workflow not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Workflow changed",
                detail="Refresh workflow before updating.",
                current_revision=str(cur["revision"]),
            )
        if payload.status == "published" and cur["status"] != "published":
            raise ApiProblem(
                status=409,
                code="PUBLISH_REQUIRED",
                title="Direct publish disallowed",
                detail="Publish a validated workflow version via POST /workflows/{id}/versions/{vid}/publish.",
            )

        row = (
            conn.execute(
                text(
                    "UPDATE zo.workflows SET name = :nm, description = :desc, status = :st, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :wid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "wid": str(workflow_id),
                    "nm": (payload.name if payload.name is not None else cur["name"]).strip(),
                    "desc": (payload.description if payload.description is not None else cur["description"]).strip(),
                    "st": payload.status if payload.status is not None else cur["status"],
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workflow.update",
            resource_kind="workflow",
            resource_id=workflow_id,
            outcome="success",
            request_id=_req_id(request),
        )
    dto = _row_to_workflow_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/workflows/{workflow_id}/versions", response_model=PageResponse[WorkflowVersionDTO])
def list_workflow_versions(
    workflow_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[WorkflowVersionDTO]:
    require_capability(principal, "workflow.read", "workflow.write", "audit.read")
    clauses = ["workspace_id = :ws", "workflow_id = :wid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "wid": str(workflow_id), "lim": limit + 1}
    if cursor is not None:
        c_ver, c_id = decode_int_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /workflows/{workflow_id}/versions",
            filters={},
        )
        clauses.append("(version, id) < (:cv, :cid)")
        params["cv"] = c_ver
        params["cid"] = str(c_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, workflow_id, version, author_id, "
                    f"graph, input_schema, output_schema, validation, status, digest, published_at "
                    f"FROM zo.workflow_versions WHERE {' AND '.join(clauses)} "
                    f"ORDER BY version DESC, id DESC LIMIT :lim"
                ),
                params,
            )
            .mappings()
            .all()
        )
    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_int_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /workflows/{workflow_id}/versions",
            filters={},
            sort_int=int(last["version"]),
            row_id=last["id"],
        )
    return PageResponse[WorkflowVersionDTO](
        items=[_row_to_version_dto(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/workflows/{workflow_id}/versions", status_code=201, response_model=WorkflowVersionDTO)
def create_workflow_version(
    workflow_id: UUID,
    payload: WorkflowVersionCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowVersionDTO | JSONResponse:
    require_capability(principal, "workflow.write")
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
            route=f"POST /workflows/{workflow_id}/versions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        wf = conn.execute(
            text("SELECT id FROM zo.workflows WHERE workspace_id = :ws AND id = :wid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
        ).first()
        if wf is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow not found", detail="Workflow not found.")

        max_ver = int(
            conn.execute(
                text("SELECT COALESCE(MAX(version), 0) FROM zo.workflow_versions WHERE workspace_id = :ws AND workflow_id = :wid"),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
            ).scalar_one()
        )
        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.workflow_versions "
                    "(workspace_id, workflow_id, version, author_id, graph, input_schema, output_schema, validation, status, revision) "
                    "VALUES (:ws, :wid, :ver, :auth, CAST(:g AS jsonb), CAST(:ins AS jsonb), CAST(:outs AS jsonb), "
                    '\'{"valid": false, "errors": [], "warnings": []}\'::jsonb, \'draft\', 1) '
                    "RETURNING id, workspace_id, created_at, updated_at, revision, workflow_id, version, author_id, "
                    "graph, input_schema, output_schema, validation, status, digest, published_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "wid": str(workflow_id),
                    "ver": max_ver + 1,
                    "auth": str(principal.member_id),
                    "g": json.dumps(payload.graph),
                    "ins": json.dumps(normalize_workflow_field_schema(payload.input_schema)),
                    "outs": json.dumps(normalize_workflow_field_schema(payload.output_schema)),
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workflow_version.create",
            resource_kind="workflow_version",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"workflow_id": str(workflow_id), "version": max_ver + 1},
        )
        dto = _row_to_version_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /workflows/{workflow_id}/versions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/workflows/{workflow_id}/versions/{version_id}", response_model=WorkflowVersionDTO)
def get_workflow_version(
    workflow_id: UUID,
    version_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowVersionDTO:
    require_capability(principal, "workflow.read", "workflow.write", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = (
            conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, workflow_id, version, author_id, "
                    "graph, input_schema, output_schema, validation, status, digest, published_at "
                    "FROM zo.workflow_versions WHERE workspace_id = :ws AND workflow_id = :wid AND id = :vid"
                ),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id), "vid": str(version_id)},
            )
            .mappings()
            .first()
        )
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow version not found", detail="Workflow version not found.")
    dto = _row_to_version_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/workflows/{workflow_id}/versions/{version_id}", response_model=WorkflowVersionDTO)
def patch_workflow_version(
    workflow_id: UUID,
    version_id: UUID,
    payload: WorkflowVersionPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowVersionDTO:
    """Edit a draft workflow version (published & retired versions are strictly immutable)."""
    require_capability(principal, "workflow.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, graph, input_schema, output_schema, status, revision "
                    "FROM zo.workflow_versions WHERE workspace_id = :ws AND workflow_id = :wid AND id = :vid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id), "vid": str(version_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow version not found", detail="Workflow version not found.")
        if cur["status"] != "draft":
            raise ApiProblem(
                status=409,
                code="VERSION_IMMUTABLE",
                title="Published workflow version is immutable",
                detail=f"Cannot modify version in state '{cur['status']}'; create a new draft version instead.",
            )
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Workflow version changed",
                detail="Refresh workflow version before updating.",
                current_revision=str(cur["revision"]),
            )

        new_graph = payload.graph if payload.graph is not None else cur["graph"]
        new_in = normalize_workflow_field_schema(
            payload.input_schema if payload.input_schema is not None else cur["input_schema"]
        )
        new_out = normalize_workflow_field_schema(
            payload.output_schema if payload.output_schema is not None else cur["output_schema"]
        )
        row = (
            conn.execute(
                text(
                    "UPDATE zo.workflow_versions SET graph = CAST(:g AS jsonb), input_schema = CAST(:ins AS jsonb), "
                    "output_schema = CAST(:outs AS jsonb), "
                    'validation = \'{"valid": false, "errors": [], "warnings": []}\'::jsonb, '
                    "revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :vid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, workflow_id, version, author_id, "
                    "graph, input_schema, output_schema, validation, status, digest, published_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "vid": str(version_id),
                    "g": json.dumps(new_graph),
                    "ins": json.dumps(new_in),
                    "outs": json.dumps(new_out),
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workflow_version.update",
            resource_kind="workflow_version",
            resource_id=version_id,
            outcome="success",
            request_id=_req_id(request),
        )
    dto = _row_to_version_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/workflows/{workflow_id}/versions/{version_id}/validate", response_model=WorkflowValidationDTO)
def validate_workflow_version(
    workflow_id: UUID,
    version_id: UUID,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowValidationDTO | JSONResponse:
    """Deterministically validate a workflow version without launching execution or granting site access."""
    require_capability(principal, "workflow.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /workflows/{workflow_id}/versions/{version_id}/validate",
            raw_idem_key=idempotency_key,
            canonical_payload={"version_id": str(version_id), "rev": expected_rev},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = (
            conn.execute(
                text(
                    "SELECT id, graph, input_schema, output_schema, status, revision "
                    "FROM zo.workflow_versions WHERE workspace_id = :ws AND workflow_id = :wid AND id = :vid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id), "vid": str(version_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow version not found", detail="Workflow version not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Workflow version changed",
                detail="Refresh workflow version before validating.",
                current_revision=str(cur["revision"]),
            )

        res = validate_workflow_graph(
            conn,
            workspace_id=principal.workspace_id,
            graph=dict(cur["graph"]) if isinstance(cur["graph"], dict) else {},
            input_schema=dict(cur["input_schema"]) if isinstance(cur["input_schema"], dict) else {},
            output_schema=dict(cur["output_schema"]) if isinstance(cur["output_schema"], dict) else {},
        )
        val_json = {"valid": res.valid, "errors": res.errors, "warnings": res.warnings}
        new_rev = int(cur["revision"])
        if cur["status"] == "draft":
            new_rev = int(
                conn.execute(
                    text(
                        "UPDATE zo.workflow_versions SET validation = CAST(:val AS jsonb), revision = revision + 1 "
                        "WHERE workspace_id = :ws AND id = :vid RETURNING revision"
                    ),
                    {"ws": str(principal.workspace_id), "vid": str(version_id), "val": json.dumps(val_json)},
                ).scalar_one()
            )

        dto = WorkflowValidationDTO(
            workflow_id=workflow_id,
            version_id=version_id,
            valid=res.valid,
            errors=res.errors,
            warnings=res.warnings,
            digest=res.digest.hex() if res.digest is not None else None,
            revision=str(new_rev),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /workflows/{workflow_id}/versions/{version_id}/validate",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/workflows/{workflow_id}/versions/{version_id}/publish", response_model=WorkflowVersionDTO)
def publish_workflow_version(
    workflow_id: UUID,
    version_id: UUID,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowVersionDTO | JSONResponse:
    """Publish a validated draft with a stable canonical SHA-256 digest (immutable once published)."""
    require_capability(principal, "workflow.publish")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /workflows/{workflow_id}/versions/{version_id}/publish",
            raw_idem_key=idempotency_key,
            canonical_payload={"version_id": str(version_id), "rev": expected_rev},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = (
            conn.execute(
                text(
                    "SELECT id, graph, input_schema, output_schema, status, revision "
                    "FROM zo.workflow_versions WHERE workspace_id = :ws AND workflow_id = :wid AND id = :vid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id), "vid": str(version_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow version not found", detail="Workflow version not found.")
        if cur["status"] != "draft":
            raise ApiProblem(
                status=409, code="VERSION_IMMUTABLE", title="Already published or retired", detail="Only draft versions can be published."
            )
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Workflow version changed",
                detail="Refresh workflow version before publishing.",
                current_revision=str(cur["revision"]),
            )

        res = validate_workflow_graph(
            conn,
            workspace_id=principal.workspace_id,
            graph=dict(cur["graph"]) if isinstance(cur["graph"], dict) else {},
            input_schema=dict(cur["input_schema"]) if isinstance(cur["input_schema"], dict) else {},
            output_schema=dict(cur["output_schema"]) if isinstance(cur["output_schema"], dict) else {},
        )
        if not res.valid or res.digest is None:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Workflow validation failed",
                detail="; ".join(res.errors),
            )

        val_json = {"valid": True, "errors": [], "warnings": res.warnings}
        row = (
            conn.execute(
                text(
                    "UPDATE zo.workflow_versions SET status = 'published', digest = :dig, "
                    "validation = CAST(:val AS jsonb), published_at = now(), revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :vid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, workflow_id, version, author_id, "
                    "graph, input_schema, output_schema, validation, status, digest, published_at"
                ),
                {"ws": str(principal.workspace_id), "vid": str(version_id), "dig": res.digest, "val": json.dumps(val_json)},
            )
            .mappings()
            .one()
        )
        conn.execute(
            text("UPDATE zo.workflows SET status = 'published', revision = revision + 1 WHERE workspace_id = :ws AND id = :wid"),
            {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workflow_version.publish",
            resource_kind="workflow_version",
            resource_id=version_id,
            outcome="success",
            request_id=_req_id(request),
            details={"digest": res.digest.hex()},
        )
        dto = _row_to_version_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /workflows/{workflow_id}/versions/{version_id}/publish",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/workflows/{workflow_id}/clone", status_code=201, response_model=WorkflowDTO)
def clone_workflow(
    workflow_id: UUID,
    payload: WorkflowCloneRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowDTO | JSONResponse:
    """Clone a workflow into a brand-new draft (never starts execution or grants site permissions)."""
    require_capability(principal, "workflow.write")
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
            route=f"POST /workflows/{workflow_id}/clone",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        src_wf = (
            conn.execute(
                text("SELECT id, name, description FROM zo.workflows WHERE workspace_id = :ws AND id = :wid"),
                {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
            )
            .mappings()
            .first()
        )
        if src_wf is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow not found", detail="Source workflow not found.")

        if payload.version_id is not None:
            src_ver = (
                conn.execute(
                    text(
                        "SELECT graph, input_schema, output_schema FROM zo.workflow_versions "
                        "WHERE workspace_id = :ws AND workflow_id = :wid AND id = :vid"
                    ),
                    {"ws": str(principal.workspace_id), "wid": str(workflow_id), "vid": str(payload.version_id)},
                )
                .mappings()
                .first()
            )
        else:
            src_ver = (
                conn.execute(
                    text(
                        "SELECT graph, input_schema, output_schema FROM zo.workflow_versions "
                        "WHERE workspace_id = :ws AND workflow_id = :wid ORDER BY version DESC LIMIT 1"
                    ),
                    {"ws": str(principal.workspace_id), "wid": str(workflow_id)},
                )
                .mappings()
                .first()
            )

        new_name = (payload.name or f"{src_wf['name']} (Copy)").strip()[:160]
        new_wf = (
            conn.execute(
                text(
                    "INSERT INTO zo.workflows (workspace_id, owner_id, name, description, status, revision) "
                    "VALUES (:ws, :own, :nm, :desc, 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status"
                ),
                {"ws": str(principal.workspace_id), "own": str(principal.member_id), "nm": new_name, "desc": str(src_wf["description"])},
            )
            .mappings()
            .one()
        )

        if src_ver is not None:
            conn.execute(
                text(
                    "INSERT INTO zo.workflow_versions "
                    "(workspace_id, workflow_id, version, author_id, graph, input_schema, output_schema, validation, status, revision) "
                    "VALUES (:ws, :wid, 1, :auth, CAST(:g AS jsonb), CAST(:ins AS jsonb), CAST(:outs AS jsonb), "
                    '\'{"valid": false, "errors": [], "warnings": []}\'::jsonb, \'draft\', 1)'
                ),
                {
                    "ws": str(principal.workspace_id),
                    "wid": str(new_wf["id"]),
                    "auth": str(principal.member_id),
                    "g": json.dumps(src_ver["graph"]),
                    "ins": json.dumps(src_ver["input_schema"]),
                    "outs": json.dumps(src_ver["output_schema"]),
                },
            )

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="workflow.clone",
            resource_kind="workflow",
            resource_id=new_wf["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"source_workflow_id": str(workflow_id)},
        )
        dto = _row_to_workflow_dto(new_wf)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /workflows/{workflow_id}/clone",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


# ==============================================================================
# 2. Templates (4 endpoints)
# ==============================================================================


@router.get("/templates", response_model=PageResponse[TemplateDTO])
def list_templates(
    category: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[TemplateDTO]:
    """List templates enforcing visibility (workspace-visible OR owned by caller)."""
    require_capability(principal, "workflow.read", "template.manage", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws", "(visibility = 'workspace' OR owner_id = :mid)"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "mid": str(principal.member_id), "lim": limit + 1}
    if category is not None:
        filters["category"] = category
        clauses.append("category = :cat")
        params["cat"] = category
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /templates",
            filters=filters,
        )
        clauses.append("(updated_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    f"name, category, description, tags, visibility, status "
                    f"FROM zo.templates WHERE {' AND '.join(clauses)} ORDER BY updated_at DESC, id DESC LIMIT :lim"
                ),
                params,
            )
            .mappings()
            .all()
        )
    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /templates",
            filters=filters,
            created_at=last["updated_at"],
            row_id=last["id"],
        )
    return PageResponse[TemplateDTO](
        items=[_row_to_template_dto(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/templates", status_code=201, response_model=TemplateDTO)
def create_template(
    payload: TemplateCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TemplateDTO | JSONResponse:
    """Create a template pinned to an immutable published workflow_version."""
    require_capability(principal, "template.manage", "workflow.write")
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
            route="POST /templates",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        wv = (
            conn.execute(
                text("SELECT id, status FROM zo.workflow_versions WHERE workspace_id = :ws AND id = :vid"),
                {"ws": str(principal.workspace_id), "vid": str(payload.workflow_version_id)},
            )
            .mappings()
            .first()
        )
        if wv is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow version not found", detail="Referenced workflow version not found.")
        if wv["status"] != "published":
            raise ApiProblem(
                status=409,
                code="PUBLISHED_VERSION_REQUIRED",
                title="Published workflow version required",
                detail="Templates must pin an immutable published workflow version.",
            )

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.templates "
                    "(workspace_id, owner_id, workflow_version_id, name, category, description, tags, visibility, status, revision) "
                    "VALUES (:ws, :own, :wvid, :nm, :cat, :desc, CAST(:tags AS jsonb), :vis, 'active', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    "name, category, description, tags, visibility, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "wvid": str(payload.workflow_version_id),
                    "nm": payload.name.strip(),
                    "cat": payload.category.strip(),
                    "desc": payload.description.strip(),
                    "tags": json.dumps(payload.tags),
                    "vis": payload.visibility,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="template.create",
            resource_kind="template",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"visibility": payload.visibility},
        )
        dto = _row_to_template_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /templates",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/templates/{template_id}", response_model=TemplateDTO)
def patch_template(
    template_id: UUID,
    payload: TemplatePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TemplateDTO:
    require_capability(principal, "template.manage", "workflow.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, owner_id, name, category, description, tags, visibility, status, revision "
                    "FROM zo.templates WHERE workspace_id = :ws AND id = :tid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "tid": str(template_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Template not found", detail="Template not found.")
        if str(cur["owner_id"]) != str(principal.member_id) and "workspace.manage" not in principal.capabilities:
            raise ApiProblem(
                status=403, code="FORBIDDEN", title="Not template owner", detail="Only the template owner or admin can edit this template."
            )
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Template changed",
                detail="Refresh template before updating.",
                current_revision=str(cur["revision"]),
            )
        row = (
            conn.execute(
                text(
                    "UPDATE zo.templates SET name = :nm, category = :cat, description = :desc, "
                    "tags = CAST(:tags AS jsonb), visibility = :vis, status = :st, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :tid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    "name, category, description, tags, visibility, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "tid": str(template_id),
                    "nm": (payload.name if payload.name is not None else cur["name"]).strip(),
                    "cat": (payload.category if payload.category is not None else cur["category"]).strip(),
                    "desc": (payload.description if payload.description is not None else cur["description"]).strip(),
                    "tags": json.dumps(payload.tags if payload.tags is not None else cur["tags"]),
                    "vis": payload.visibility if payload.visibility is not None else cur["visibility"],
                    "st": payload.status if payload.status is not None else cur["status"],
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="template.update",
            resource_kind="template",
            resource_id=template_id,
            outcome="success",
            request_id=_req_id(request),
        )
    dto = _row_to_template_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/templates/{template_id}/instantiate", status_code=201, response_model=WorkflowDTO)
def instantiate_template(
    template_id: UUID,
    payload: TemplateInstantiateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowDTO | JSONResponse:
    """Instantiate a template into a new draft from its pinned published version (no inherited access)."""
    require_capability(principal, "workflow.write")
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
            route=f"POST /templates/{template_id}/instantiate",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        tpl = (
            conn.execute(
                text(
                    "SELECT t.id, t.owner_id, t.workflow_version_id, t.name, t.description, t.visibility, t.status, "
                    "wv.graph, wv.input_schema, wv.output_schema "
                    "FROM zo.templates t "
                    "JOIN zo.workflow_versions wv ON wv.workspace_id = t.workspace_id AND wv.id = t.workflow_version_id "
                    "WHERE t.workspace_id = :ws AND t.id = :tid"
                ),
                {"ws": str(principal.workspace_id), "tid": str(template_id)},
            )
            .mappings()
            .first()
        )
        if tpl is None or (tpl["visibility"] == "private" and str(tpl["owner_id"]) != str(principal.member_id)):
            raise ApiProblem(status=404, code="NOT_FOUND", title="Template not found", detail="Template not found or not visible.")
        if tpl["status"] != "active":
            raise ApiProblem(status=409, code="TEMPLATE_RETIRED", title="Template retired", detail="Retired templates cannot be instantiated.")

        new_name = (payload.name or f"{tpl['name']} Draft").strip()[:160]
        new_wf = (
            conn.execute(
                text(
                    "INSERT INTO zo.workflows (workspace_id, owner_id, name, description, status, revision) "
                    "VALUES (:ws, :own, :nm, :desc, 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status"
                ),
                {"ws": str(principal.workspace_id), "own": str(principal.member_id), "nm": new_name, "desc": str(tpl["description"])},
            )
            .mappings()
            .one()
        )
        conn.execute(
            text(
                "INSERT INTO zo.workflow_versions "
                "(workspace_id, workflow_id, version, author_id, graph, input_schema, output_schema, validation, status, revision) "
                "VALUES (:ws, :wid, 1, :auth, CAST(:g AS jsonb), CAST(:ins AS jsonb), CAST(:outs AS jsonb), "
                '\'{"valid": false, "errors": [], "warnings": []}\'::jsonb, \'draft\', 1)'
            ),
            {
                "ws": str(principal.workspace_id),
                "wid": str(new_wf["id"]),
                "auth": str(principal.member_id),
                "g": json.dumps(tpl["graph"]),
                "ins": json.dumps(tpl["input_schema"]),
                "outs": json.dumps(tpl["output_schema"]),
            },
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="template.instantiate",
            resource_kind="workflow",
            resource_id=new_wf["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"template_id": str(template_id), "pinned_workflow_version_id": str(tpl["workflow_version_id"])},
        )
        dto = _row_to_workflow_dto(new_wf)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /templates/{template_id}/instantiate",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto
