"""B4 Intelligent Form Mappings & Browser Session / Auth Handoff Foundations (§3.4 B4/R1)."""
from __future__ import annotations

import json
import secrets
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
from z_operator.application.events import emit_run_event
from z_operator.application.guarded_execution import ensure_synthetic_device
from z_operator.application.runner_hybrid import select_execution_plane
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b4 import (
    BrowserSessionCreateRequest,
    BrowserSessionDTO,
    FormMappingDTO,
    FormMappingPatchRequest,
    SessionAuthHandoffRequest,
    SessionCaptureRequest,
    SessionReleaseRequest,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["sessions-forms"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


# ==============================================================================
# 1. Form Mappings (§3.4 — explicit missing inputs, separate submission approval)
# ==============================================================================

def _row_to_form_mapping_dto(r: Any) -> FormMappingDTO:
    return FormMappingDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        step_id=r["step_id"],
        field_key=str(r["field_key"]),
        target=dict(r["target"]) if isinstance(r["target"], dict) else {},
        value_ref=dict(r["value_ref"]) if isinstance(r["value_ref"], dict) else None,
        confidence=r["confidence"],
        status=r["status"],
    )


@router.get("/runs/{run_id}/form-mappings", response_model=PageResponse[FormMappingDTO])
def list_run_form_mappings(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[FormMappingDTO]:
    require_capability(principal, "run.read", "audit.read")
    filters = {"run_id": str(run_id)}
    clauses = ["fm.workspace_id = :ws", "rs.run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/form-mappings",
            filters=filters,
        )
        clauses.append("(fm.created_at, fm.id) > (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT fm.id, fm.workspace_id, fm.created_at, fm.updated_at, fm.revision, "
                f"fm.step_id, fm.field_key, fm.target, fm.value_ref, fm.confidence, fm.status "
                f"FROM zo.form_mappings fm "
                f"JOIN zo.run_steps rs ON rs.workspace_id = fm.workspace_id AND rs.id = fm.step_id "
                f"WHERE {' AND '.join(clauses)} "
                f"ORDER BY fm.created_at ASC, fm.id ASC LIMIT :lim"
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
            route=f"GET /runs/{run_id}/form-mappings",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[FormMappingDTO](
        items=[_row_to_form_mapping_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.patch("/form-mappings/{mapping_id}", response_model=FormMappingDTO)
def patch_form_mapping(
    mapping_id: UUID,
    payload: FormMappingPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> FormMappingDTO:
    """Confirm or supply explicit operator input for a form field without auto-submitting."""
    require_capability(principal, "run.control", "task.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text(
                "SELECT id, revision, value_ref, status FROM zo.form_mappings "
                "WHERE workspace_id = :ws AND id = :mid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "mid": str(mapping_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Form mapping not found", detail="Form mapping not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Form mapping changed",
                detail="Refresh form mapping before updating.",
                current_revision=str(cur["revision"]),
            )

        new_val = payload.value_ref if payload.value_ref is not None else cur["value_ref"]
        new_status = payload.status if payload.status is not None else cur["status"]
        # Never allow jumping straight to 'applied' via PATCH; submission requires separate approval
        if new_status == "applied":
            raise ApiProblem(
                status=403,
                code="APPROVAL_REQUIRED",
                title="Separate submission approval required",
                detail="Confirming a form mapping never auto-submits; external submission requires approval.",
            )

        row = conn.execute(
            text(
                "UPDATE zo.form_mappings SET value_ref = CAST(:vr AS jsonb), status = :st, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :mid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, step_id, field_key, target, value_ref, confidence, status"
            ),
            {
                "ws": str(principal.workspace_id),
                "mid": str(mapping_id),
                "vr": json.dumps(new_val) if new_val is not None else None,
                "st": new_status,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="form_mapping.update",
            resource_kind="form_mapping",
            resource_id=mapping_id,
            outcome="success",
            request_id=_req_id(request),
            details={"status": new_status},
        )
    dto = _row_to_form_mapping_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


# ==============================================================================
# 2. Browser Sessions, Exclusive Control & Auth Handoff Foundations (§3.4 B4/R1)
# ==============================================================================

def _row_to_session_dto(r: Any) -> BrowserSessionDTO:
    return BrowserSessionDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        run_id=r["run_id"],
        device_id=r["device_id"],
        site_id=r["site_id"],
        credential_id=r["credential_id"],
        mode=r["mode"],
        status=r["status"],
        control_epoch=str(r["control_epoch"]),
        owner_kind=r["owner_kind"],
        session_ref=str(r["session_ref"]),
        current_origin=r["current_origin"],
        last_seen_at=r["last_seen_at"],
        expires_at=r["expires_at"],
    )


@router.get("/runs/{run_id}/sessions", response_model=PageResponse[BrowserSessionDTO])
def list_run_sessions(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[BrowserSessionDTO]:
    require_capability(principal, "run.read", "run.control", "audit.read")
    filters = {"run_id": str(run_id)}
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/sessions",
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
                f"SELECT id, workspace_id, created_at, updated_at, run_id, device_id, site_id, credential_id, "
                f"mode::text AS mode, status, control_epoch, owner_kind, session_ref, current_origin, last_seen_at, expires_at "
                f"FROM zo.browser_sessions WHERE {' AND '.join(clauses)} "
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
            route=f"GET /runs/{run_id}/sessions",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[BrowserSessionDTO](
        items=[_row_to_session_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.post("/runs/{run_id}/sessions", status_code=201, response_model=BrowserSessionDTO)
def create_run_session(
    run_id: UUID,
    payload: BrowserSessionCreateRequest,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> BrowserSessionDTO | JSONResponse:
    require_capability(principal, "run.control", "run.start")
    settings = get_settings()
    if payload.mode == "cloud":
        # Pre-check gate before acquiring DB lock (quota check happens inside tenant_tx below)
        select_execution_plane(settings, requested_mode="cloud", active_cloud_sessions=0)
    expected_rev = parse_if_match(if_match)
    canonical_req = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        if payload.mode == "cloud":
            active_cloud = int(
                conn.execute(
                    text(
                        "SELECT COUNT(*) FROM zo.browser_sessions "
                        "WHERE workspace_id = :ws AND mode = 'cloud'::zo.browser_mode "
                        "AND status IN ('reserved', 'active', 'manual')"
                    ),
                    {"ws": str(principal.workspace_id)},
                ).scalar_one()
            )
            select_execution_plane(settings, requested_mode="cloud", active_cloud_sessions=active_cloud)
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /runs/{run_id}/sessions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        rrow = conn.execute(
            text("SELECT id, revision, control_epoch FROM zo.runs WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().first()
        if rrow is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")
        if int(rrow["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Run changed",
                detail="Refresh run before reserving a browser session.",
                current_revision=str(rrow["revision"]),
            )

        device_id = payload.device_id
        if device_id is None:
            if not get_settings().zo_allow_synthetic_adapters:
                raise ApiProblem(
                    status=503,
                    code="RUNNER_NOT_CONNECTED",
                    title="No paired runner device",
                    detail="Pair a local runner device (R1) before reserving a browser session.",
                )
            device_id = ensure_synthetic_device(
                conn, workspace_id=principal.workspace_id, owner_id=principal.member_id
            )

        row = conn.execute(
            text(
                "INSERT INTO zo.browser_sessions "
                "(workspace_id, run_id, device_id, site_id, credential_id, mode, status, control_epoch, "
                "owner_kind, session_ref, expires_at) "
                "VALUES (:ws, :rid, :did, :sid, :cid, CAST(:m AS zo.browser_mode), 'reserved', :ep, 'agent', :sref, :exp) "
                "RETURNING id, workspace_id, created_at, updated_at, run_id, device_id, site_id, credential_id, "
                "mode::text AS mode, status, control_epoch, owner_kind, session_ref, current_origin, last_seen_at, expires_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(run_id),
                "did": str(device_id),
                "sid": str(payload.site_id) if payload.site_id else None,
                "cid": str(payload.credential_id) if payload.credential_id else None,
                "m": payload.mode,
                "ep": int(rrow["control_epoch"]),
                "sref": f"sess-{secrets.token_hex(8)}",
                "exp": datetime.now(UTC) + timedelta(minutes=30),
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="session.create",
            resource_kind="browser_session",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_session_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /runs/{run_id}/sessions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.get("/sessions/{session_id}", response_model=BrowserSessionDTO)
def get_session(
    session_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> BrowserSessionDTO:
    require_capability(principal, "run.read", "run.control", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, run_id, device_id, site_id, credential_id, "
                "mode::text AS mode, status, control_epoch, owner_kind, session_ref, current_origin, last_seen_at, expires_at "
                "FROM zo.browser_sessions WHERE workspace_id = :ws AND id = :sid"
            ),
            {"ws": str(principal.workspace_id), "sid": str(session_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Session not found", detail="Browser session not found.")
    return _row_to_session_dto(row)


@router.get("/sessions/{session_id}/frame")
def get_session_frame(
    session_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    """Live frame retrieval — explicitly gated until R1 native browser runner attaches."""
    require_capability(principal, "run.read", "run.control")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        exists = conn.execute(
            text("SELECT id FROM zo.browser_sessions WHERE workspace_id = :ws AND id = :sid"),
            {"ws": str(principal.workspace_id), "sid": str(session_id)},
        ).first()
    if exists is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Session not found", detail="Browser session not found.")
    raise ApiProblem(
        status=503,
        code="RUNNER_NOT_CONNECTED",
        title="No live browser frame available",
        detail="Live browser frame streaming is gated to milestone R1 (local Playwright/extension runner).",
    )


@router.post("/sessions/{session_id}/capture", status_code=201, response_model=None)
def capture_session_observation(
    session_id: UUID,
    payload: SessionCaptureRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> dict[str, Any] | JSONResponse:
    require_capability(principal, "run.control")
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
            route=f"POST /sessions/{session_id}/capture",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        srow = conn.execute(
            text("SELECT id FROM zo.browser_sessions WHERE workspace_id = :ws AND id = :sid"),
            {"ws": str(principal.workspace_id), "sid": str(session_id)},
        ).first()
        if srow is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Session not found", detail="Browser session not found.")

        obs = conn.execute(
            text(
                "INSERT INTO zo.browser_observations "
                "(workspace_id, session_id, revision, page_ref, origin, frame_ref, dom, observed_at, expires_at) "
                "VALUES (:ws, :sid, 1, :pref, :orig, 'main', CAST(:dom AS jsonb), now(), now() + interval '1 hour') "
                "RETURNING id, observed_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "sid": str(session_id),
                "pref": payload.page_ref,
                "orig": payload.origin,
                "dom": json.dumps(payload.dom),
            },
        ).mappings().one()
        body = {"observation_id": str(obs["id"]), "session_id": str(session_id), "observed_at": obs["observed_at"].isoformat()}
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /sessions/{session_id}/capture",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=body,
        )
    return body


@router.post("/sessions/{session_id}/auth-handoff", response_model=BrowserSessionDTO)
def request_auth_handoff(
    session_id: UUID,
    payload: SessionAuthHandoffRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> BrowserSessionDTO | JSONResponse:
    """Transfer exclusive session control to the human operator for manual login/MFA handoff."""
    require_capability(principal, "run.control")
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
            route=f"POST /sessions/{session_id}/auth-handoff",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        row = conn.execute(
            text(
                "UPDATE zo.browser_sessions SET status = 'manual', owner_kind = 'human', "
                "control_epoch = control_epoch + 1, last_seen_at = now() "
                "WHERE workspace_id = :ws AND id = :sid "
                "RETURNING id, workspace_id, created_at, updated_at, run_id, device_id, site_id, credential_id, "
                "mode::text AS mode, status, control_epoch, owner_kind, session_ref, current_origin, last_seen_at, expires_at"
            ),
            {"ws": str(principal.workspace_id), "sid": str(session_id)},
        ).mappings().first()
        if row is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Session not found", detail="Browser session not found.")

        emit_run_event(
            conn,
            workspace_id=principal.workspace_id,
            run_id=row["run_id"],
            event_type="session.auth_handoff",
            payload={"session_id": str(session_id), "owner_kind": "human", "reason": payload.reason},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="session.auth_handoff",
            resource_kind="browser_session",
            resource_id=session_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_session_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /sessions/{session_id}/auth-handoff",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.post("/sessions/{session_id}/release", response_model=BrowserSessionDTO)
def release_session(
    session_id: UUID,
    payload: SessionReleaseRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> BrowserSessionDTO | JSONResponse:
    """Release exclusive control and close session lease cleanly."""
    require_capability(principal, "run.control")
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
            route=f"POST /sessions/{session_id}/release",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        row = conn.execute(
            text(
                "UPDATE zo.browser_sessions SET status = 'closed', owner_kind = 'none', "
                "control_epoch = control_epoch + 1, last_seen_at = now() "
                "WHERE workspace_id = :ws AND id = :sid "
                "RETURNING id, workspace_id, created_at, updated_at, run_id, device_id, site_id, credential_id, "
                "mode::text AS mode, status, control_epoch, owner_kind, session_ref, current_origin, last_seen_at, expires_at"
            ),
            {"ws": str(principal.workspace_id), "sid": str(session_id)},
        ).mappings().first()
        if row is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Session not found", detail="Browser session not found.")

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="session.release",
            resource_kind="browser_session",
            resource_id=session_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_session_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /sessions/{session_id}/release",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    return dto
