"""B2 Datasets, Artifacts, Reports, Evidence, Verification + v1.1 Workspace Lists (§3.5 + v1.1)."""
from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, Response, UploadFile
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
from z_operator.api.security import decode_cursor, encode_cursor
from z_operator.application.deletion_queue import enqueue_deletion
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b2 import (
    AcceptedOperationDTO,
    ArtifactDTO,
    CoverageDTO,
    DatasetDTO,
    DatasetRowDTO,
    EvidenceDTO,
    ReportCreateRequest,
    ReportDTO,
    SourceRefDTO,
    VerificationCheckDTO,
    VerificationRecheckRequest,
    normalize_stored_field_defs,
    normalize_stored_output_spec,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry
from z_operator.infrastructure.storage import MAX_UPLOAD_BYTES, ArtifactStore, get_artifact_store

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["outputs"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _validate_verification(value: str) -> None:
    if value not in ("pass", "fail", "unknown"):
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid verification", detail="Unsupported verification value.")


def _row_to_dataset(r: Any) -> DatasetDTO:
    return DatasetDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        run_id=r["run_id"],
        name=str(r["name"]),
        schema_version=int(r["schema_version"]),
        field_schema=normalize_stored_field_defs(r["field_schema"] or []),
        coverage=CoverageDTO.model_validate(r["coverage"] or {}),
        verification=r["verification"],
        status=r["status"],
    )


def _row_to_report(r: Any) -> ReportDTO:
    return ReportDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        run_id=r["run_id"],
        dataset_id=r["dataset_id"],
        artifact_id=r["artifact_id"],
        format=r["format"],
        schema_version=int(r["schema_version"]),
        parameters=normalize_stored_output_spec(r["parameters"] or {}),
        status=r["status"],
        verification=r["verification"],
        coverage=CoverageDTO.model_validate(r["coverage"]) if r["coverage"] else None,
    )


def _row_to_artifact(r: Any) -> ArtifactDTO:
    return ArtifactDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        kind=str(r["kind"]),
        media_type=str(r["media_type"]),
        bytes=str(r["bytes"]),
        digest=bytes(r["digest"]).hex() if r["digest"] is not None else None,
        privacy=r["privacy"],
        status=r["status"],
        expires_at=r["expires_at"],
    )


# --- Datasets (v1.0 run-scoped + v1.1 workspace-level list) ---

@router.get("/datasets", response_model=PageResponse[DatasetDTO])
def list_workspace_datasets(
    run_id: UUID | None = Query(default=None),
    status: str | None = Query(default=None),
    verification: str | None = Query(default=None),
    from_ts: datetime | None = Query(default=None, alias="from"),
    to_ts: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DatasetDTO]:
    """Document 05 v1.1: workspace-level dataset list requiring data.read + RLS can_read_run."""
    require_capability(principal, "data.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if run_id is not None:
        filters["run_id"] = str(run_id)
        clauses.append("run_id = :rid")
        params["rid"] = str(run_id)
    if status is not None:
        if status not in ("building", "ready", "partial", "deleted"):
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid status", detail="Unsupported dataset status.")
        filters["status"] = status
        clauses.append("status = :st")
        params["st"] = status
    if verification is not None:
        _validate_verification(verification)
        filters["verification"] = verification
        clauses.append("verification = CAST(:vf AS zo.verification_state)")
        params["vf"] = verification
    if from_ts is not None:
        filters["from"] = from_ts.astimezone(UTC).isoformat()
        clauses.append("created_at >= :fr")
        params["fr"] = from_ts
    if to_ts is not None:
        filters["to"] = to_ts.astimezone(UTC).isoformat()
        clauses.append("created_at < :to")
        params["to"] = to_ts
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /datasets",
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
                f"SELECT id, workspace_id, created_at, updated_at, revision, run_id, name, "
                f"schema_version, field_schema, coverage, verification, status "
                f"FROM zo.datasets WHERE {' AND '.join(clauses)} "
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
            route="GET /datasets",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[DatasetDTO](
        items=[_row_to_dataset(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/runs/{run_id}/datasets", response_model=PageResponse[DatasetDTO])
def list_run_datasets(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DatasetDTO]:
    require_capability(principal, "data.read")
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/datasets",
            filters={},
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
                f"SELECT id, workspace_id, created_at, updated_at, revision, run_id, name, "
                f"schema_version, field_schema, coverage, verification, status "
                f"FROM zo.datasets WHERE {' AND '.join(clauses)} "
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
            route=f"GET /runs/{run_id}/datasets",
            filters={},
            created_at=last["created_at"],
            row_id=last["id"],
        )
    return PageResponse[DatasetDTO](
        items=[_row_to_dataset(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/datasets/{dataset_id}", response_model=DatasetDTO)
def get_dataset(
    dataset_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> DatasetDTO:
    require_capability(principal, "data.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        r = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, run_id, name, "
                "schema_version, field_schema, coverage, verification, status "
                "FROM zo.datasets WHERE workspace_id = :ws AND id = :dsid"
            ),
            {"ws": str(principal.workspace_id), "dsid": str(dataset_id)},
        ).mappings().first()
    if r is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Dataset not found", detail="Dataset not found.")
    dto = _row_to_dataset(r)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


_ROW_FILTER_FIELD_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]*$")
_ROW_FILTER_OPS = {"eq", "ne", "contains", "exists"}


@router.get("/datasets/{dataset_id}/rows", response_model=PageResponse[DatasetRowDTO])
def list_dataset_rows(
    dataset_id: UUID,
    field: str | None = Query(default=None),
    op: str | None = Query(default=None),
    value: str | None = Query(default=None),
    status: str | None = Query(default=None),
    verification: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DatasetRowDTO]:
    require_capability(principal, "data.read")
    clauses = ["workspace_id = :ws", "dataset_id = :dsid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "dsid": str(dataset_id), "lim": limit + 1}
    filters: dict[str, Any] = {}

    effective_field = field.strip() if field and field.strip() else None
    effective_op = op.strip().lower() if op and op.strip() else None
    effective_value = value

    # Support `status=` convenience alias when `field` is omitted
    if effective_field is None and status is not None and status.strip() and status.strip().lower() != "all":
        effective_field = "status"
        effective_op = "eq"
        effective_value = status.strip()

    if effective_field is not None:
        if len(effective_field) > 64 or not _ROW_FILTER_FIELD_RE.match(effective_field):
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Invalid filter field",
                detail="Filter field must be a valid field identifier.",
            )
        resolved_op = effective_op or ("exists" if effective_value is None else "eq")
        if resolved_op not in _ROW_FILTER_OPS:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Invalid filter operator",
                detail="Supported row filter operators are eq, ne, contains, and exists.",
            )
        if resolved_op != "exists" and effective_value is None:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Missing filter value",
                detail=f"Filter operator '{resolved_op}' requires a 'value' query parameter.",
            )
        filters["field"] = effective_field
        filters["op"] = resolved_op
        params["flt_field"] = effective_field
        if resolved_op == "exists":
            clauses.append("(values_json ? :flt_field AND COALESCE(values_json->>:flt_field, '') <> '')")
        elif resolved_op == "eq":
            filters["value"] = str(effective_value)
            params["flt_val"] = str(effective_value)
            clauses.append("LOWER(COALESCE(values_json->>:flt_field, '')) = LOWER(:flt_val)")
        elif resolved_op == "ne":
            filters["value"] = str(effective_value)
            params["flt_val"] = str(effective_value)
            clauses.append("LOWER(COALESCE(values_json->>:flt_field, '')) <> LOWER(:flt_val)")
        elif resolved_op == "contains":
            filters["value"] = str(effective_value)
            params["flt_val"] = str(effective_value)
            clauses.append("POSITION(LOWER(:flt_val) IN LOWER(COALESCE(values_json->>:flt_field, ''))) > 0")

    if verification is not None:
        _validate_verification(verification)
        filters["verification"] = verification
        clauses.append("verification = CAST(:vf AS zo.verification_state)")
        params["vf"] = verification

    route_key = f"GET /datasets/{dataset_id}/rows"
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=route_key,
            filters=filters,
        )
        clauses.append("(created_at, id) > (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        ds = conn.execute(
            text("SELECT id FROM zo.datasets WHERE workspace_id = :ws AND id = :dsid"),
            {"ws": str(principal.workspace_id), "dsid": str(dataset_id)},
        ).first()
        if ds is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Dataset not found", detail="Dataset not found.")
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, revision, dataset_id, run_id, "
                f"item_id, source_key, values_json, missing_fields, source_ref, verification "
                f"FROM zo.dataset_rows WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at ASC, id ASC LIMIT :lim"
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
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[DatasetRowDTO](
        items=[
            DatasetRowDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                revision=str(r["revision"]),
                dataset_id=r["dataset_id"],
                run_id=r["run_id"],
                item_id=r["item_id"],
                source_key=str(r["source_key"]),
                values=dict(r["values_json"]) if isinstance(r["values_json"], dict) else {},
                missing_fields=list(r["missing_fields"]) if isinstance(r["missing_fields"], list) else [],
                source_ref=SourceRefDTO.model_validate(r["source_ref"]),
                verification=r["verification"],
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


# --- Artifacts (multipart upload & private binary download) ---

@router.post("/artifacts", status_code=201, response_model=ArtifactDTO)
async def upload_artifact(
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    kind: str = Form(...),
    privacy: str = Form("internal"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
    store: ArtifactStore = Depends(get_artifact_store),
) -> ArtifactDTO | JSONResponse:
    require_capability(principal, "task.write", "workflow.write", "run.control")
    if privacy not in ("public", "internal", "confidential", "restricted"):
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid privacy", detail="Unsupported privacy class.")

    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise ApiProblem(status=413, code="PAYLOAD_TOO_LARGE", title="File too large", detail="Upload exceeds 20 MiB limit.")

    media_type = file.content_type or "application/octet-stream"
    orig_name = file.filename or "artifact.bin"
    ext = orig_name.rsplit(".", 1)[-1] if "." in orig_name else "bin"
    canonical_req = {"kind": kind, "privacy": privacy, "media_type": media_type, "size": len(content), "name": orig_name}

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /artifacts",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        obj_key, nbytes, digest = store.put_bytes(principal.workspace_id, content, ext=ext)
        storage_backend = getattr(store, "backend_name", "local_fs")
        row = conn.execute(
            text(
                "INSERT INTO zo.artifacts "
                "(workspace_id, owner_id, kind, storage_backend, object_key, media_type, bytes, digest, privacy, status) "
                "VALUES (:ws, :own, :kd, :sb, :ok, :mt, :sz, :dig, CAST(:priv AS zo.privacy_class), 'ready') "
                "RETURNING id, workspace_id, created_at, kind, media_type, bytes, digest, privacy, status, expires_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "own": str(principal.member_id),
                "kd": kind.strip(),
                "sb": storage_backend,
                "ok": obj_key,
                "mt": media_type,
                "sz": nbytes,
                "dig": digest,
                "priv": privacy,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="artifact.upload",
            resource_kind="artifact",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"bytes": nbytes, "kind": kind},
        )
        dto = _row_to_artifact(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /artifacts",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/artifacts/{dto.id}"
    return dto


@router.get("/artifacts/{artifact_id}", response_model=ArtifactDTO)
def get_artifact(
    artifact_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ArtifactDTO:
    require_capability(principal, "task.read", "run.read", "data.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, kind, media_type, bytes, digest, privacy, status, expires_at "
                "FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid AND status <> 'deleted'"
            ),
            {"ws": str(principal.workspace_id), "aid": str(artifact_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Artifact not found", detail="Artifact not found.")
    return _row_to_artifact(row)


@router.get("/artifacts/{artifact_id}/download")
def download_artifact(
    artifact_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
    store: ArtifactStore = Depends(get_artifact_store),
) -> Response:
    require_capability(principal, "task.read", "run.read", "data.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, object_key, media_type, kind, status "
                "FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid AND status = 'ready'"
            ),
            {"ws": str(principal.workspace_id), "aid": str(artifact_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Artifact not found", detail="Artifact not available for download.")

    data = store.read_bytes(str(row["object_key"]))
    if data is None:
        raise ApiProblem(status=503, code="STORAGE_UNAVAILABLE", title="Storage unavailable", detail="Artifact payload missing from private store.")

    safe_kind = re.sub(r"[^a-zA-Z0-9_-]", "_", str(row["kind"]))[:32] or "artifact"
    ext = str(row["object_key"]).rsplit(".", 1)[-1] if "." in str(row["object_key"]) else "bin"
    return Response(
        content=data,
        media_type=str(row["media_type"]),
        headers={
            "Content-Disposition": f'attachment; filename="{safe_kind}-{artifact_id}.{ext}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/artifacts/{artifact_id}", status_code=202, response_model=AcceptedOperationDTO)
def delete_artifact(
    artifact_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "task.write", "retention.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /artifacts/{artifact_id}",
            raw_idem_key=idempotency_key,
            canonical_payload={"artifact_id": str(artifact_id)},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        updated = conn.execute(
            text(
                "UPDATE zo.artifacts SET status = 'deleted', deleted_at = now() "
                "WHERE workspace_id = :ws AND id = :aid AND status <> 'deleted' "
                "AND (:manage OR owner_id = :actor) RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "aid": str(artifact_id),
                "manage": "retention.manage" in principal.capabilities,
                "actor": str(principal.member_id),
            },
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Artifact not found", detail="Artifact not found.")

        dj = conn.execute(
            text(
                "INSERT INTO zo.deletion_jobs "
                "(workspace_id, requester_id, resource_kind, resource_id, reason, state, progress) "
                "VALUES (:ws, :req, 'artifact', :aid, 'user_requested', 'pending', '{\"removed\": 0, \"pending\": 1}'::jsonb) "
                "RETURNING id"
            ),
            {"ws": str(principal.workspace_id), "req": str(principal.member_id), "aid": str(artifact_id)},
        ).mappings().one()
        enqueue_deletion(conn, principal.workspace_id, dj["id"], "artifact")
        dto = AcceptedOperationDTO(
            operation_id=dj["id"],
            state="queued",
            resource_id=artifact_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{dj['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /artifacts/{artifact_id}",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


# --- Reports (generation, download, v1.0 run-scoped + v1.1 workspace list) ---

@router.post("/runs/{run_id}/reports", status_code=202, response_model=AcceptedOperationDTO)
def create_report(
    run_id: UUID,
    payload: ReportCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "report.create")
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
            route=f"POST /runs/{run_id}/reports",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        r_exists = conn.execute(
            text("SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).first()
        if r_exists is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")

        rep_row = conn.execute(
            text(
                "INSERT INTO zo.reports "
                "(workspace_id, run_id, dataset_id, format, schema_version, parameters, status, verification) "
                "VALUES (:ws, :rid, :dsid, :fmt, 1, CAST(:params AS jsonb), 'pending', 'unknown'::zo.verification_state) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(run_id),
                "dsid": str(payload.dataset_id) if payload.dataset_id else None,
                "fmt": payload.format,
                "params": json.dumps(payload.parameters.model_dump(mode="json")),
            },
        ).mappings().one()
        report_id: UUID = rep_row["id"]

        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'report.generate', :rid, CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '15 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(run_id),
                "pl": json.dumps({"report_id": str(report_id), "result_resource_id": str(report_id)}),
                "dk": f"report.generate:{report_id}:{idem_key}",
            },
        ).mappings().one()
        op_id: UUID = jrow["id"]

        dto = AcceptedOperationDTO(
            operation_id=op_id,
            state="queued",
            resource_id=report_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{op_id}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /runs/{run_id}/reports",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = dto.status_url or ""
    return dto


@router.get("/reports", response_model=PageResponse[ReportDTO])
def list_workspace_reports(
    run_id: UUID | None = Query(default=None),
    dataset_id: UUID | None = Query(default=None),
    fmt: str | None = Query(default=None, alias="format"),
    status: str | None = Query(default=None),
    verification: str | None = Query(default=None),
    from_ts: datetime | None = Query(default=None, alias="from"),
    to_ts: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ReportDTO]:
    """Document 05 v1.1: workspace-level report list requiring data.read/report.read (never report.create)."""
    require_capability(principal, "data.read", "report.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if run_id is not None:
        filters["run_id"] = str(run_id)
        clauses.append("run_id = :rid")
        params["rid"] = str(run_id)
    if dataset_id is not None:
        filters["dataset_id"] = str(dataset_id)
        clauses.append("dataset_id = :dsid")
        params["dsid"] = str(dataset_id)
    if fmt is not None:
        if fmt not in ("xlsx", "csv", "pdf", "json"):
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid format", detail="Unsupported report format.")
        filters["format"] = fmt
        clauses.append("format = :fmt")
        params["fmt"] = fmt
    if status is not None:
        filters["status"] = status
        clauses.append("status = :st")
        params["st"] = status
    if verification is not None:
        _validate_verification(verification)
        filters["verification"] = verification
        clauses.append("verification = CAST(:vf AS zo.verification_state)")
        params["vf"] = verification
    if from_ts is not None:
        filters["from"] = from_ts.astimezone(UTC).isoformat()
        clauses.append("created_at >= :fr")
        params["fr"] = from_ts
    if to_ts is not None:
        filters["to"] = to_ts.astimezone(UTC).isoformat()
        clauses.append("created_at < :to")
        params["to"] = to_ts
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /reports",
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
                f"SELECT id, workspace_id, created_at, run_id, dataset_id, artifact_id, format, "
                f"schema_version, parameters, status, verification, coverage "
                f"FROM zo.reports WHERE {' AND '.join(clauses)} "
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
            route="GET /reports",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[ReportDTO](
        items=[_row_to_report(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/runs/{run_id}/reports", response_model=PageResponse[ReportDTO])
def list_run_reports(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ReportDTO]:
    require_capability(principal, "data.read", "report.read")
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/reports",
            filters={},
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
                f"SELECT id, workspace_id, created_at, run_id, dataset_id, artifact_id, format, "
                f"schema_version, parameters, status, verification, coverage "
                f"FROM zo.reports WHERE {' AND '.join(clauses)} "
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
            route=f"GET /runs/{run_id}/reports",
            filters={},
            created_at=last["created_at"],
            row_id=last["id"],
        )
    return PageResponse[ReportDTO](
        items=[_row_to_report(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/reports/{report_id}", response_model=ReportDTO)
def get_report(
    report_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ReportDTO:
    require_capability(principal, "data.read", "report.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        r = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, run_id, dataset_id, artifact_id, format, "
                "schema_version, parameters, status, verification, coverage "
                "FROM zo.reports WHERE workspace_id = :ws AND id = :repid"
            ),
            {"ws": str(principal.workspace_id), "repid": str(report_id)},
        ).mappings().first()
    if r is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Report not found", detail="Report not found.")
    return _row_to_report(r)


@router.get("/reports/{report_id}/download")
def download_report(
    report_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
    store: ArtifactStore = Depends(get_artifact_store),
) -> Response:
    require_capability(principal, "data.read", "report.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT r.id, r.format, r.status, a.object_key, a.media_type "
                "FROM zo.reports r "
                "LEFT JOIN zo.artifacts a ON a.workspace_id = r.workspace_id AND a.id = r.artifact_id "
                "WHERE r.workspace_id = :ws AND r.id = :repid"
            ),
            {"ws": str(principal.workspace_id), "repid": str(report_id)},
        ).mappings().first()

    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Report not found", detail="Report not found.")
    if row["status"] != "ready" or not row["object_key"]:
        raise ApiProblem(
            status=409,
            code="INVALID_STATE",
            title="Report not ready",
            detail="Report is not yet ready for download.",
            current_status=str(row["status"]),
        )

    data = store.read_bytes(str(row["object_key"]))
    if data is None:
        raise ApiProblem(status=503, code="STORAGE_UNAVAILABLE", title="Storage unavailable", detail="Report artifact missing.")

    fmt = str(row["format"])
    return Response(
        content=data,
        media_type=str(row["media_type"]),
        headers={
            "Content-Disposition": f'attachment; filename="z-operator-report-{report_id}.{fmt}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/reports/{report_id}", status_code=202, response_model=AcceptedOperationDTO)
def delete_report(
    report_id: UUID,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "report.create", "retention.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /reports/{report_id}",
            raw_idem_key=idempotency_key,
            canonical_payload={"report_id": str(report_id)},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        updated = conn.execute(
            text(
                "UPDATE zo.reports SET status = 'deleted' "
                "WHERE workspace_id = :ws AND id = :repid AND status <> 'deleted' "
                "AND (:manage OR EXISTS (SELECT 1 FROM zo.runs r WHERE r.workspace_id = :ws "
                "AND r.id = zo.reports.run_id AND r.owner_id = :actor)) RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "repid": str(report_id),
                "manage": "retention.manage" in principal.capabilities,
                "actor": str(principal.member_id),
            },
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Report not found", detail="Report not found.")

        dj = conn.execute(
            text(
                "INSERT INTO zo.deletion_jobs "
                "(workspace_id, requester_id, resource_kind, resource_id, reason, state, progress) "
                "VALUES (:ws, :req, 'report', :repid, 'user_requested', 'pending', '{\"removed\": 0, \"pending\": 1}'::jsonb) "
                "RETURNING id"
            ),
            {"ws": str(principal.workspace_id), "req": str(principal.member_id), "repid": str(report_id)},
        ).mappings().one()
        enqueue_deletion(conn, principal.workspace_id, dj["id"], "report")
        dto = AcceptedOperationDTO(
            operation_id=dj["id"],
            state="queued",
            resource_id=report_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{dj['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /reports/{report_id}",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


# --- Evidence & Verification ---

@router.get("/runs/{run_id}/evidence", response_model=PageResponse[EvidenceDTO])
def list_run_evidence(
    run_id: UUID,
    item_id: UUID | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[EvidenceDTO]:
    require_capability(principal, "run.read", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if item_id is not None:
        filters["item_id"] = str(item_id)
        clauses.append("item_id = :iid")
        params["iid"] = str(item_id)
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/evidence",
            filters=filters,
        )
        clauses.append("(captured_at, id) > (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, run_id, item_id, attempt_id, observation_id, "
                f"artifact_id, kind, source_ref, digest, captured_at "
                f"FROM zo.evidence WHERE {' AND '.join(clauses)} "
                f"ORDER BY captured_at ASC, id ASC LIMIT :lim"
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
            route=f"GET /runs/{run_id}/evidence",
            filters=filters,
            created_at=last["captured_at"],
            row_id=last["id"],
        )
    return PageResponse[EvidenceDTO](
        items=[
            EvidenceDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                run_id=r["run_id"],
                item_id=r["item_id"],
                attempt_id=r["attempt_id"],
                observation_id=r["observation_id"],
                artifact_id=r["artifact_id"],
                kind=str(r["kind"]),
                source_ref=SourceRefDTO.model_validate(r["source_ref"]),
                digest=bytes(r["digest"]).hex(),
                captured_at=r["captured_at"],
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/runs/{run_id}/verification", response_model=PageResponse[VerificationCheckDTO])
def list_run_verification(
    run_id: UUID,
    item_id: UUID | None = Query(default=None),
    outcome: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[VerificationCheckDTO]:
    require_capability(principal, "run.read", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if item_id is not None:
        filters["item_id"] = str(item_id)
        clauses.append("item_id = :iid")
        params["iid"] = str(item_id)
    if outcome is not None:
        _validate_verification(outcome)
        filters["outcome"] = outcome
        clauses.append("outcome = CAST(:out AS zo.verification_state)")
        params["out"] = outcome
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/verification",
            filters=filters,
        )
        clauses.append("(checked_at, id) < (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, run_id, item_id, evidence_id, method, "
                f"expected, observed, outcome, coverage, verifier, checked_at "
                f"FROM zo.verification_checks WHERE {' AND '.join(clauses)} "
                f"ORDER BY checked_at DESC, id DESC LIMIT :lim"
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
            route=f"GET /runs/{run_id}/verification",
            filters=filters,
            created_at=last["checked_at"],
            row_id=last["id"],
        )
    return PageResponse[VerificationCheckDTO](
        items=[
            VerificationCheckDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                run_id=r["run_id"],
                item_id=r["item_id"],
                evidence_id=r["evidence_id"],
                method=str(r["method"]),
                expected=r["expected"],
                observed=r["observed"],
                outcome=r["outcome"],
                coverage=CoverageDTO.model_validate(r["coverage"]),
                verifier=str(r["verifier"]),
                checked_at=r["checked_at"],
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/runs/{run_id}/verification", status_code=202, response_model=AcceptedOperationDTO)
def trigger_verification_recheck(
    run_id: UUID,
    payload: VerificationRecheckRequest,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "run.control", "run.start")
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
            route=f"POST /runs/{run_id}/verification",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        exists = conn.execute(
            text("SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).first()
        if exists is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")

        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'verification.recheck', :rid, CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '15 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(run_id),
                "pl": json.dumps({"method": payload.method}),
                "dk": f"verification.recheck:{run_id}:{idem_key}",
            },
        ).mappings().one()

        dto = AcceptedOperationDTO(
            operation_id=jrow["id"],
            state="queued",
            resource_id=run_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{jrow['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /runs/{run_id}/verification",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = dto.status_url or ""
    return dto
