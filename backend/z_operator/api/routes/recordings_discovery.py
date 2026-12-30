"""B5 Consent-Scoped Recordings & Opt-In Discovery Candidates (§3.6 & §3.7 B5/R2)."""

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
from z_operator.api.security import (
    decode_cursor,
    decode_int_cursor,
    encode_cursor,
    encode_int_cursor,
    parse_if_match,
)
from z_operator.application.guarded_execution import ensure_synthetic_device
from z_operator.application.workflow_reuse import require_active_consent
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b5 import (
    DiscoveryCandidateDTO,
    DiscoveryDecisionRequest,
    RecordingConvertRequest,
    RecordingCreateRequest,
    RecordingDTO,
    RecordingEventDTO,
    WorkflowDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["recordings-discovery"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_recording_dto(r: Any) -> RecordingDTO:
    return RecordingDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        device_id=r["device_id"],
        site_id=r["site_id"],
        name=str(r["name"]),
        consent_at=r["consent_at"],
        status=r["status"],
        workflow_id=r["workflow_id"],
        started_at=r["started_at"],
        stopped_at=r["stopped_at"],
    )


def _row_to_candidate_dto(r: Any) -> DiscoveryCandidateDTO:
    return DiscoveryCandidateDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        member_id=r["member_id"],
        signal_id=r["signal_id"],
        title=str(r["title"]),
        rationale=str(r["rationale"]),
        proposal=dict(r["proposal"]) if isinstance(r["proposal"], dict) else {},
        status=r["status"],
        workflow_id=r["workflow_id"],
    )


# ==============================================================================
# 1. Recordings Lifecycle (6 endpoints)
# ==============================================================================


@router.get("/recordings", response_model=PageResponse[RecordingDTO])
def list_recordings(
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RecordingDTO]:
    require_capability(principal, "recording.manage", "workflow.write", "audit.read")
    filters = {"status": status}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if "audit.read" not in principal.capabilities:
        clauses.append("owner_id = :own")
        params["own"] = str(principal.member_id)
    if status is not None:
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /recordings",
            filters=filters,
        )
        clauses.append("(started_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, device_id, site_id, "
                    f"name, consent_at, status, workflow_id, started_at, stopped_at "
                    f"FROM zo.recordings WHERE {' AND '.join(clauses)} ORDER BY started_at DESC, id DESC LIMIT :lim"
                ),
                params,
            )
            .mappings()
            .all()
        )
    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /recordings",
            filters=filters,
            created_at=page[-1]["started_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[RecordingDTO](items=[_row_to_recording_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/recordings", status_code=201, response_model=RecordingDTO)
def create_recording(
    payload: RecordingCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RecordingDTO | JSONResponse:
    """Start a consent-scoped recording bound to an enabled site and paired device."""
    require_capability(principal, "recording.manage", "workflow.write")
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
            route="POST /recordings",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        consent_at = require_active_consent(
            conn,
            workspace_id=principal.workspace_id,
            member_id=principal.member_id,
            kind="recording",
            consent_id=payload.consent_id,
        )
        site_ok = conn.execute(
            text("SELECT id FROM zo.site_scopes WHERE workspace_id = :ws AND id = :sid AND enabled = true"),
            {"ws": str(principal.workspace_id), "sid": str(payload.site_id)},
        ).first()
        if site_ok is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Site scope not found", detail="Enabled site scope not found.")

        device_id = payload.device_id
        if device_id is not None:
            dev_ok = conn.execute(
                text("SELECT id FROM zo.devices WHERE workspace_id = :ws AND id = :did AND owner_id = :mid AND status = 'active'"),
                {"ws": str(principal.workspace_id), "did": str(device_id), "mid": str(principal.member_id)},
            ).first()
            if dev_ok is None:
                raise ApiProblem(status=404, code="NOT_FOUND", title="Active device not found", detail="Referenced active device not found.")
        else:
            if not get_settings().zo_allow_synthetic_adapters:
                raise ApiProblem(
                    status=503,
                    code="RUNNER_NOT_CONNECTED",
                    title="No paired recording device",
                    detail="Native MV3 recording capture requires a paired device (R2) or explicit synthetic test mode.",
                )
            device_id = ensure_synthetic_device(conn, workspace_id=principal.workspace_id, owner_id=principal.member_id)

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.recordings "
                    "(workspace_id, owner_id, device_id, site_id, name, consent_at, status, started_at, revision) "
                    "VALUES (:ws, :own, :did, :sid, :nm, :cat, 'recording', now(), 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, device_id, site_id, "
                    "name, consent_at, status, workflow_id, started_at, stopped_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "did": str(device_id),
                    "sid": str(payload.site_id),
                    "nm": payload.name.strip(),
                    "cat": consent_at,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recording.create",
            resource_kind="recording",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"site_id": str(payload.site_id)},
        )
        dto = _row_to_recording_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /recordings",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/recordings/{recording_id}/events", response_model=PageResponse[RecordingEventDTO])
def list_recording_events(
    recording_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RecordingEventDTO]:
    require_capability(principal, "recording.manage", "workflow.write", "audit.read")
    filters = {"recording_id": str(recording_id)}
    clauses = ["workspace_id = :ws", "recording_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(recording_id), "lim": limit + 1}
    if cursor is not None:
        cur_seq, cur_id = decode_int_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /recordings/{recording_id}/events",
            filters=filters,
        )
        clauses.append("(seq, id) > (:cur_seq, CAST(:cur_id AS uuid))")
        params["cur_seq"] = cur_seq
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rec = (
            conn.execute(
                text("SELECT id, owner_id FROM zo.recordings WHERE workspace_id = :ws AND id = :rid"),
                {"ws": str(principal.workspace_id), "rid": str(recording_id)},
            )
            .mappings()
            .first()
        )
        if rec is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Recording not found", detail="Recording not found.")
        if str(rec["owner_id"]) != str(principal.member_id) and "audit.read" not in principal.capabilities:
            raise ApiProblem(
                status=403, code="FORBIDDEN", title="Recording ownership mismatch", detail="Cannot inspect another member's recording events."
            )

        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, recording_id, seq, action_kind, target, value_placeholder, occurred_at "
                    f"FROM zo.recording_events WHERE {' AND '.join(clauses)} "
                    f"ORDER BY seq ASC, id ASC LIMIT :lim"
                ),
                params,
            )
            .mappings()
            .all()
        )

    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_int_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /recordings/{recording_id}/events",
            filters=filters,
            sort_int=int(page[-1]["seq"]),
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[RecordingEventDTO](
        items=[
            RecordingEventDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                recording_id=r["recording_id"],
                seq=int(r["seq"]),
                action_kind=str(r["action_kind"]),
                target=dict(r["target"]) if isinstance(r["target"], dict) else {},
                value_placeholder=r["value_placeholder"],
                occurred_at=r["occurred_at"],
            )
            for r in page
        ],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.post("/recordings/{recording_id}/stop", response_model=RecordingDTO)
def stop_recording(
    recording_id: UUID,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RecordingDTO | JSONResponse:
    require_capability(principal, "recording.manage", "workflow.write")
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
            route=f"POST /recordings/{recording_id}/stop",
            raw_idem_key=idempotency_key,
            canonical_payload={"recording_id": str(recording_id), "rev": expected_rev},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = (
            conn.execute(
                text("SELECT id, owner_id, status, revision FROM zo.recordings WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "rid": str(recording_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Recording not found", detail="Recording not found.")
        if str(cur["owner_id"]) != str(principal.member_id):
            raise ApiProblem(status=403, code="FORBIDDEN", title="Recording ownership mismatch", detail="Only the recording owner can stop it.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Recording changed", detail="Refresh recording.", current_revision=str(cur["revision"])
            )
        if cur["status"] != "recording":
            raise ApiProblem(
                status=409, code="RECORDING_CLOSED", title="Recording already stopped", detail=f"Recording is in state '{cur['status']}'."
            )

        row = (
            conn.execute(
                text(
                    "UPDATE zo.recordings SET status = 'stopped', stopped_at = now(), revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :rid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, device_id, site_id, "
                    "name, consent_at, status, workflow_id, started_at, stopped_at"
                ),
                {"ws": str(principal.workspace_id), "rid": str(recording_id)},
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recording.stop",
            resource_kind="recording",
            resource_id=recording_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_recording_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /recordings/{recording_id}/stop",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/recordings/{recording_id}/convert", status_code=201, response_model=WorkflowDTO)
def convert_recording_to_draft_workflow(
    recording_id: UUID,
    payload: RecordingConvertRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WorkflowDTO | JSONResponse:
    """Convert a stopped recording into a parameterized draft workflow (never starts execution)."""
    require_capability(principal, "recording.manage", "workflow.write")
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
            route=f"POST /recordings/{recording_id}/convert",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        rec = (
            conn.execute(
                text("SELECT id, owner_id, site_id, name, status, revision FROM zo.recordings WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "rid": str(recording_id)},
            )
            .mappings()
            .first()
        )
        if rec is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Recording not found", detail="Recording not found.")
        if str(rec["owner_id"]) != str(principal.member_id):
            raise ApiProblem(status=403, code="FORBIDDEN", title="Recording ownership mismatch", detail="Only the recording owner can convert it.")
        if int(rec["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Recording changed", detail="Refresh recording.", current_revision=str(rec["revision"])
            )
        if rec["status"] != "stopped":
            raise ApiProblem(
                status=409, code="RECORDING_NOT_STOPPED", title="Stop recording first", detail="Only stopped recordings can be converted to a draft."
            )

        ev_rows = (
            conn.execute(
                text(
                    "SELECT seq, action_kind, target, value_placeholder FROM zo.recording_events "
                    "WHERE workspace_id = :ws AND recording_id = :rid ORDER BY seq ASC"
                ),
                {"ws": str(principal.workspace_id), "rid": str(recording_id)},
            )
            .mappings()
            .all()
        )
        if not ev_rows:
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Empty recording", detail="Recording has no captured events to convert.")

        nodes: list[dict[str, Any]] = []
        input_fields: list[dict[str, Any]] = []
        seen_inputs: set[str] = set()
        prev_key: str | None = None
        for ev in ev_rows:
            key = f"rec_step_{int(ev['seq'])}"
            vp = ev["value_placeholder"]
            node: dict[str, Any] = {
                "key": key,
                "kind": str(ev["action_kind"]),
                "title": f"{str(ev['action_kind']).capitalize()} step {int(ev['seq'])}",
                "site_id": str(rec["site_id"]),
                "depends_on": [prev_key] if prev_key else [],
                "target": dict(ev["target"]) if isinstance(ev["target"], dict) else {},
            }
            if vp:
                node["value_placeholder"] = str(vp)
                field_key = str(vp).strip("{}").removeprefix("input.")
                if field_key and field_key not in seen_inputs:
                    seen_inputs.add(field_key)
                    input_fields.append({"key": field_key, "type": "string", "required": True})
            nodes.append(node)
            prev_key = key

        wf_name = (payload.name or f"{rec['name']} Draft").strip()[:160]
        wf = (
            conn.execute(
                text(
                    "INSERT INTO zo.workflows (workspace_id, owner_id, name, description, status, revision) "
                    "VALUES (:ws, :own, :nm, :desc, 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, description, status"
                ),
                {"ws": str(principal.workspace_id), "own": str(principal.member_id), "nm": wf_name, "desc": payload.description.strip()},
            )
            .mappings()
            .one()
        )
        conn.execute(
            text(
                "INSERT INTO zo.workflow_versions "
                "(workspace_id, workflow_id, version, author_id, graph, input_schema, output_schema, validation, status, revision) "
                "VALUES (:ws, :wid, 1, :auth, CAST(:g AS jsonb), CAST(:ins AS jsonb), '{\"fields\": []}'::jsonb, "
                '\'{"valid": false, "errors": [], "warnings": []}\'::jsonb, \'draft\', 1)'
            ),
            {
                "ws": str(principal.workspace_id),
                "wid": str(wf["id"]),
                "auth": str(principal.member_id),
                "g": json.dumps({"schema_version": 1, "nodes": nodes}),
                "ins": json.dumps({"fields": input_fields}),
            },
        )
        conn.execute(
            text("UPDATE zo.recordings SET status = 'converted', workflow_id = :wid, revision = revision + 1 WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(recording_id), "wid": str(wf["id"])},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recording.convert",
            resource_kind="workflow",
            resource_id=wf["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"recording_id": str(recording_id), "steps": len(nodes)},
        )
        dto = WorkflowDTO(
            id=wf["id"],
            workspace_id=wf["workspace_id"],
            created_at=wf["created_at"],
            updated_at=wf["updated_at"],
            revision=str(wf["revision"]),
            owner_id=wf["owner_id"],
            name=str(wf["name"]),
            description=str(wf["description"]),
            status=wf["status"],
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /recordings/{recording_id}/convert",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.delete("/recordings/{recording_id}", status_code=204)
def discard_recording(
    recording_id: UUID,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "recording.manage", "workflow.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text("SELECT id, owner_id, revision FROM zo.recordings WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "rid": str(recording_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Recording not found", detail="Recording not found.")
        if str(cur["owner_id"]) != str(principal.member_id):
            raise ApiProblem(status=403, code="FORBIDDEN", title="Recording ownership mismatch", detail="Only the recording owner can discard it.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Recording changed", detail="Refresh recording.", current_revision=str(cur["revision"])
            )

        conn.execute(
            text(
                "UPDATE zo.recordings SET status = 'discarded', "
                "stopped_at = COALESCE(stopped_at, now()), revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(principal.workspace_id), "rid": str(recording_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recording.discard",
            resource_kind="recording",
            resource_id=recording_id,
            outcome="success",
            request_id=_req_id(request),
        )
    return Response(status_code=204)


# ==============================================================================
# 2. Discovery Candidates (2 endpoints — strictly own member_id)
# ==============================================================================


@router.get("/discovery/candidates", response_model=PageResponse[DiscoveryCandidateDTO])
def list_discovery_candidates(
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DiscoveryCandidateDTO]:
    """List discovery suggestions belonging strictly to the requesting member."""
    require_capability(principal, "discovery.manage", "workflow.write", "task.write")
    filters = {"status": status}
    clauses = ["workspace_id = :ws", "member_id = :mid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "mid": str(principal.member_id), "lim": limit + 1}
    if status is not None:
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /discovery/candidates",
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
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, member_id, signal_id, "
                    f"title, rationale, proposal, status, workflow_id "
                    f"FROM zo.discovery_candidates WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
                ),
                params,
            )
            .mappings()
            .all()
        )
    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /discovery/candidates",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[DiscoveryCandidateDTO](items=[_row_to_candidate_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/discovery/candidates/{candidate_id}/decision", response_model=DiscoveryCandidateDTO)
def decide_discovery_candidate(
    candidate_id: UUID,
    payload: DiscoveryDecisionRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> DiscoveryCandidateDTO | JSONResponse:
    """Dismiss a discovery suggestion or accept it into a draft workflow (NEVER starts a run)."""
    require_capability(principal, "discovery.manage", "workflow.write")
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
            route=f"POST /discovery/candidates/{candidate_id}/decision",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cand = (
            conn.execute(
                text(
                    "SELECT id, member_id, title, rationale, proposal, status, revision "
                    "FROM zo.discovery_candidates WHERE workspace_id = :ws AND id = :cid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "cid": str(candidate_id)},
            )
            .mappings()
            .first()
        )
        if cand is None or str(cand["member_id"]) != str(principal.member_id):
            raise ApiProblem(status=404, code="NOT_FOUND", title="Candidate not found", detail="Discovery candidate not found.")
        if int(cand["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Candidate changed", detail="Refresh candidate.", current_revision=str(cand["revision"])
            )
        if cand["status"] != "new":
            raise ApiProblem(status=409, code="CANDIDATE_DECIDED", title="Already decided", detail=f"Candidate is already '{cand['status']}'.")

        workflow_id: UUID | None = None
        new_status = "dismissed"
        if payload.decision == "accept":
            new_status = "accepted"
            prop = dict(cand["proposal"]) if isinstance(cand["proposal"], dict) else {}
            wf_name = (payload.name or f"{cand['title']} Draft").strip()[:160]
            wf = (
                conn.execute(
                    text(
                        "INSERT INTO zo.workflows (workspace_id, owner_id, name, description, status, revision) "
                        "VALUES (:ws, :own, :nm, :desc, 'draft', 1) RETURNING id"
                    ),
                    {"ws": str(principal.workspace_id), "own": str(principal.member_id), "nm": wf_name, "desc": str(cand["rationale"])},
                )
                .mappings()
                .one()
            )
            workflow_id = wf["id"]
            conn.execute(
                text(
                    "INSERT INTO zo.workflow_versions "
                    "(workspace_id, workflow_id, version, author_id, graph, input_schema, output_schema, validation, status, revision) "
                    "VALUES (:ws, :wid, 1, :auth, CAST(:g AS jsonb), CAST(:ins AS jsonb), CAST(:outs AS jsonb), "
                    '\'{"valid": false, "errors": [], "warnings": []}\'::jsonb, \'draft\', 1)'
                ),
                {
                    "ws": str(principal.workspace_id),
                    "wid": str(workflow_id),
                    "auth": str(principal.member_id),
                    "g": json.dumps(prop.get("graph") or {"schema_version": 1, "nodes": []}),
                    "ins": json.dumps(prop.get("input_schema") or {"fields": []}),
                    "outs": json.dumps(prop.get("output_schema") or {"fields": []}),
                },
            )

        row = (
            conn.execute(
                text(
                    "UPDATE zo.discovery_candidates SET status = :st, workflow_id = :wid, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :cid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, member_id, signal_id, "
                    "title, rationale, proposal, status, workflow_id"
                ),
                {"ws": str(principal.workspace_id), "cid": str(candidate_id), "st": new_status, "wid": str(workflow_id) if workflow_id else None},
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation=f"discovery.{payload.decision}",
            resource_kind="discovery_candidate",
            resource_id=candidate_id,
            outcome="success",
            request_id=_req_id(request),
            details={"workflow_id": str(workflow_id) if workflow_id else None},
        )
        dto = _row_to_candidate_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /discovery/candidates/{candidate_id}/decision",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto
