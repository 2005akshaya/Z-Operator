"""B6 Schedules, Occurrences, Test-Trigger & Signed Webhook Intake (§3.7 #117–125)."""

from __future__ import annotations

import json
import secrets
from datetime import UTC, datetime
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
from z_operator.application.scheduling_monitoring import (
    compute_next_cron_due,
    validate_timezone,
    verify_and_record_webhook_trigger,
)
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b6 import (
    ScheduleCreateRequest,
    ScheduleDTO,
    SchedulePatchRequest,
    ScheduleTestTriggerRequest,
    TriggerOccurrenceDTO,
    WebhookKeyDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["schedules-triggers"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _require_offsets(*timestamps: datetime | None) -> None:
    if any(value is not None and value.utcoffset() is None for value in timestamps):
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Missing timezone offset",
            detail="Include a UTC offset or Z in next_due_at and end_at.",
        )


def _row_to_schedule_dto(r: Any) -> ScheduleDTO:
    return ScheduleDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        workflow_version_id=r["workflow_version_id"],
        employee_id=r["employee_id"],
        name=str(r["name"]),
        trigger_type=r["trigger_type"],
        expression=r["expression"],
        timezone=r["timezone"],
        next_due_at=r["next_due_at"],
        end_at=r["end_at"],
        max_runs=r["max_runs"],
        config=dict(r["config"]) if isinstance(r["config"], dict) else {},
        enabled=bool(r["enabled"]),
    )


def _row_to_occurrence_dto(r: Any) -> TriggerOccurrenceDTO:
    return TriggerOccurrenceDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        schedule_id=r["schedule_id"],
        occurrence_key=str(r["occurrence_key"]),
        due_at=r["due_at"],
        payload=dict(r["payload"]) if isinstance(r["payload"], dict) else None,
        status=r["status"],
    )


@router.get("/schedules", response_model=PageResponse[ScheduleDTO])
def list_schedules(
    enabled: bool | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ScheduleDTO]:
    require_capability(principal, "schedule.manage", "run.read", "audit.read")
    filters = {"enabled": enabled}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if enabled is not None:
        clauses.append("enabled = :en")
        params["en"] = enabled
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /schedules",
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
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    f"employee_id, name, trigger_type, expression, timezone, next_due_at, end_at, max_runs, config, enabled "
                    f"FROM zo.schedules WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /schedules",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ScheduleDTO](items=[_row_to_schedule_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


def _initial_due(payload: ScheduleCreateRequest) -> datetime | None:
    _require_offsets(payload.next_due_at, payload.end_at)
    now_utc = datetime.now(UTC)
    next_due = payload.next_due_at
    if payload.trigger_type == "cron":
        if not payload.expression:
            raise ApiProblem(
                status=422, code="VALIDATION_FAILED", title="Cron expression required", detail="expression is required for cron schedules."
            )
        next_due = compute_next_cron_due(expression=payload.expression, tz_name=payload.timezone, after_utc=now_utc)
    elif payload.trigger_type == "once":
        if next_due is None:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="next_due_at required",
                detail="next_due_at is required for one-time schedules.",
            )
        if next_due <= now_utc:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Past execution time",
                detail="One-time schedule run time cannot be in the past.",
            )

    if payload.end_at is not None:
        if payload.end_at <= now_utc:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Expired end date",
                detail="Schedule end_at must be in the future.",
            )
        if next_due is not None and payload.end_at < next_due:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Invalid end date",
                detail="Schedule end_at cannot be earlier than next_due_at.",
            )
    return next_due


@router.post("/schedules", status_code=201, response_model=ScheduleDTO)
def create_schedule(
    payload: ScheduleCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ScheduleDTO | JSONResponse:
    """Create a schedule (disabled by default) pinned to an immutable published workflow version."""
    require_capability(principal, "schedule.manage")
    validate_timezone(payload.timezone)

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
            route="POST /schedules",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        # A retry must replay the accepted response even after the run time passes.
        next_due = _initial_due(payload)
        wv = (
            conn.execute(
                text("SELECT id, status FROM zo.workflow_versions WHERE workspace_id = :ws AND id = :wvid"),
                {"ws": str(principal.workspace_id), "wvid": str(payload.workflow_version_id)},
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
                detail="Schedules must pin an immutable published workflow version.",
            )

        if payload.employee_id is not None:
            emp = conn.execute(
                text("SELECT id FROM zo.employees WHERE workspace_id = :ws AND id = :eid"),
                {"ws": str(principal.workspace_id), "eid": str(payload.employee_id)},
            ).first()
            if emp is None:
                raise ApiProblem(status=404, code="NOT_FOUND", title="Employee not found", detail="Referenced employee not found.")

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.schedules "
                    "(workspace_id, owner_id, workflow_version_id, employee_id, name, trigger_type, expression, "
                    "timezone, next_due_at, end_at, max_runs, config, enabled, revision) "
                    "VALUES (:ws, :own, :wvid, :eid, :nm, :tt, :expr, :tz, :nd, :ea, :mr, CAST(:cfg AS jsonb), false, 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    "employee_id, name, trigger_type, expression, timezone, next_due_at, end_at, max_runs, config, enabled"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "wvid": str(payload.workflow_version_id),
                    "eid": str(payload.employee_id) if payload.employee_id else None,
                    "nm": payload.name.strip(),
                    "tt": payload.trigger_type,
                    "expr": payload.expression,
                    "tz": payload.timezone,
                    "nd": next_due,
                    "ea": payload.end_at,
                    "mr": payload.max_runs,
                    "cfg": json.dumps(payload.config.model_dump(mode="json")),
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="schedule.create",
            resource_kind="schedule",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"trigger_type": payload.trigger_type, "enabled": False},
        )
        dto = _row_to_schedule_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /schedules",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/schedules/{schedule_id}", response_model=ScheduleDTO)
def get_schedule(
    schedule_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ScheduleDTO:
    require_capability(principal, "schedule.manage", "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = (
            conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    "employee_id, name, trigger_type, expression, timezone, next_due_at, end_at, max_runs, config, enabled "
                    "FROM zo.schedules WHERE workspace_id = :ws AND id = :sid"
                ),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
            )
            .mappings()
            .first()
        )
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Schedule not found", detail="Schedule not found.")
    dto = _row_to_schedule_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/schedules/{schedule_id}", response_model=ScheduleDTO)
def patch_schedule(
    schedule_id: UUID,
    payload: SchedulePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ScheduleDTO:
    require_capability(principal, "schedule.manage")
    expected_rev = parse_if_match(if_match)
    if payload.timezone is not None:
        validate_timezone(payload.timezone)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, name, trigger_type, expression, timezone, next_due_at, end_at, max_runs, config, enabled, revision "
                    "FROM zo.schedules WHERE workspace_id = :ws AND id = :sid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Schedule not found", detail="Schedule not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Schedule changed",
                detail="Refresh schedule before updating.",
                current_revision=str(cur["revision"]),
            )

        _require_offsets(payload.next_due_at, payload.end_at)
        now_utc = datetime.now(UTC)
        new_expr = payload.expression if payload.expression is not None else cur["expression"]
        new_tz = payload.timezone if payload.timezone is not None else (cur["timezone"] or "UTC")
        new_due = payload.next_due_at if payload.next_due_at is not None else cur["next_due_at"]
        if cur["trigger_type"] == "once" and payload.next_due_at is not None and payload.next_due_at <= now_utc:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Past execution time",
                detail="One-time schedule run time cannot be in the past.",
            )
        if cur["trigger_type"] == "cron" and (
            payload.expression is not None
            or payload.timezone is not None
            or (payload.enabled is True and new_due is None and new_expr is not None)
        ):
            new_due = compute_next_cron_due(expression=str(new_expr), tz_name=str(new_tz), after_utc=now_utc)

        if payload.end_at is not None:
            if payload.end_at <= now_utc:
                raise ApiProblem(
                    status=422,
                    code="VALIDATION_FAILED",
                    title="Expired end date",
                    detail="Schedule end_at must be in the future.",
                )
        effective_end = payload.end_at if payload.end_at is not None else cur["end_at"]
        if (
            (payload.end_at is not None or new_due != cur["next_due_at"])
            and effective_end is not None
            and new_due is not None
            and effective_end < new_due
        ):
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Invalid end date",
                detail="Schedule end_at cannot be earlier than next_due_at.",
            )

        new_cfg = payload.config.model_dump(mode="json") if payload.config is not None else dict(cur["config"] or {})
        row = (
            conn.execute(
                text(
                    "UPDATE zo.schedules SET name = :nm, expression = :expr, timezone = :tz, "
                    "next_due_at = :nd, end_at = :ea, max_runs = :mr, config = CAST(:cfg AS jsonb), "
                    "enabled = :en, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :sid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, workflow_version_id, "
                    "employee_id, name, trigger_type, expression, timezone, next_due_at, end_at, max_runs, config, enabled"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "sid": str(schedule_id),
                    "nm": (payload.name if payload.name is not None else cur["name"]).strip(),
                    "expr": new_expr,
                    "tz": new_tz,
                    "nd": new_due,
                    "ea": payload.end_at if payload.end_at is not None else cur["end_at"],
                    "mr": payload.max_runs if payload.max_runs is not None else cur["max_runs"],
                    "cfg": json.dumps(new_cfg),
                    "en": payload.enabled if payload.enabled is not None else cur["enabled"],
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="schedule.update",
            resource_kind="schedule",
            resource_id=schedule_id,
            outcome="success",
            request_id=_req_id(request),
            details={"enabled": bool(row["enabled"])},
        )
    dto = _row_to_schedule_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.delete("/schedules/{schedule_id}", status_code=204)
def delete_schedule(
    schedule_id: UUID,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    """Disable schedule and revoke active webhook signing keys."""
    require_capability(principal, "schedule.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text("SELECT id, revision FROM zo.schedules WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Schedule not found", detail="Schedule not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Schedule changed", detail="Refresh schedule.", current_revision=str(cur["revision"])
            )

        conn.execute(
            text("UPDATE zo.schedules SET enabled = false, next_due_at = NULL, revision = revision + 1 WHERE workspace_id = :ws AND id = :sid"),
            {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
        )
        conn.execute(
            text(
                "UPDATE zo.webhook_secrets SET status = 'revoked', rotated_at = now() "
                "WHERE workspace_id = :ws AND schedule_id = :sid AND status = 'active'"
            ),
            {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="schedule.delete",
            resource_kind="schedule",
            resource_id=schedule_id,
            outcome="success",
            request_id=_req_id(request),
        )
    return Response(status_code=204)


@router.get("/schedules/{schedule_id}/occurrences", response_model=PageResponse[TriggerOccurrenceDTO])
def list_schedule_occurrences(
    schedule_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[TriggerOccurrenceDTO]:
    require_capability(principal, "schedule.manage", "run.read", "audit.read")
    filters = {"schedule_id": str(schedule_id)}
    clauses = ["workspace_id = :ws", "schedule_id = :sid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "sid": str(schedule_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /schedules/{schedule_id}/occurrences",
            filters=filters,
        )
        clauses.append("(due_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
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
                    f"SELECT id, workspace_id, created_at, updated_at, schedule_id, occurrence_key, due_at, payload, status "
                    f"FROM zo.trigger_occurrences WHERE {' AND '.join(clauses)} "
                    f"ORDER BY due_at DESC, id DESC LIMIT :lim"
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
            route=f"GET /schedules/{schedule_id}/occurrences",
            filters=filters,
            created_at=page[-1]["due_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[TriggerOccurrenceDTO](items=[_row_to_occurrence_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/schedules/{schedule_id}/test-trigger", status_code=201, response_model=TriggerOccurrenceDTO)
def test_trigger_schedule(
    schedule_id: UUID,
    payload: ScheduleTestTriggerRequest,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TriggerOccurrenceDTO | JSONResponse:
    """Create a safe dry-run test trigger occurrence without external writes."""
    require_capability(principal, "schedule.manage")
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
            route=f"POST /schedules/{schedule_id}/test-trigger",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        sch = (
            conn.execute(
                text("SELECT id, workflow_version_id, revision FROM zo.schedules WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
            )
            .mappings()
            .first()
        )
        if sch is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Schedule not found", detail="Schedule not found.")
        if int(sch["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Schedule changed", detail="Refresh schedule.", current_revision=str(sch["revision"])
            )

        occ_key = f"test:{schedule_id}:{idem_key}"
        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.trigger_occurrences "
                    "(workspace_id, schedule_id, occurrence_key, due_at, payload, status) "
                    "VALUES (:ws, :sid, :ok, now(), CAST(:pl AS jsonb), 'dispatched') "
                    "RETURNING id, workspace_id, created_at, updated_at, schedule_id, occurrence_key, due_at, payload, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "sid": str(schedule_id),
                    "ok": occ_key,
                    "pl": json.dumps(
                        {"dry_run": True, "test_trigger": True, "input": payload.payload, "workflow_version_id": str(sch["workflow_version_id"])}
                    ),
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="schedule.test_trigger",
            resource_kind="trigger_occurrence",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_occurrence_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /schedules/{schedule_id}/test-trigger",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.post("/schedules/{schedule_id}/webhook-key", status_code=201, response_model=WebhookKeyDTO)
def rotate_schedule_webhook_key(
    schedule_id: UUID,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> WebhookKeyDTO | JSONResponse:
    """Generate/rotate a one-time HMAC-SHA256 webhook signing key (never cached in idempotency_records)."""
    require_capability(principal, "schedule.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        sch = (
            conn.execute(
                text("SELECT id, owner_id, trigger_type, revision FROM zo.schedules WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
            )
            .mappings()
            .first()
        )
        if sch is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Schedule not found", detail="Schedule not found.")
        if str(sch["owner_id"]) != str(principal.member_id) and "workspace.manage" not in principal.capabilities:
            raise ApiProblem(
                status=403, code="FORBIDDEN", title="Schedule owner required", detail="Only the schedule owner or admin can rotate webhook keys."
            )
        if sch["trigger_type"] != "webhook":
            raise ApiProblem(
                status=409, code="INVALID_TRIGGER_TYPE", title="Not a webhook schedule", detail="Webhook keys require trigger_type='webhook'."
            )
        if int(sch["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Schedule changed", detail="Refresh schedule.", current_revision=str(sch["revision"])
            )

        conn.execute(
            text(
                "UPDATE zo.webhook_secrets SET status = 'revoked', rotated_at = now() "
                "WHERE workspace_id = :ws AND schedule_id = :sid AND status = 'active'"
            ),
            {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
        )
        max_kv = int(
            conn.execute(
                text("SELECT COALESCE(MAX(key_version), 0) FROM zo.webhook_secrets WHERE workspace_id = :ws AND schedule_id = :sid"),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
            ).scalar_one()
        )
        raw_secret = f"whsec_{secrets.token_hex(24)}"
        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.webhook_secrets (workspace_id, schedule_id, secret_ref, key_version, status, rotated_at) "
                    "VALUES (:ws, :sid, :sref, :kv, 'active', now()) RETURNING key_version, rotated_at"
                ),
                {"ws": str(principal.workspace_id), "sid": str(schedule_id), "sref": f"local-hmac:{raw_secret}", "kv": max_kv + 1},
            )
            .mappings()
            .one()
        )
        conn.execute(
            text("UPDATE zo.schedules SET revision = revision + 1 WHERE workspace_id = :ws AND id = :sid"),
            {"ws": str(principal.workspace_id), "sid": str(schedule_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="schedule.webhook_key.rotate",
            resource_kind="schedule",
            resource_id=schedule_id,
            outcome="success",
            request_id=_req_id(request),
            details={"key_version": int(row["key_version"])},
        )
    return WebhookKeyDTO(
        schedule_id=schedule_id,
        key_version=int(row["key_version"]),
        signing_secret=raw_secret,
        rotated_at=row["rotated_at"],
    )


@router.post("/triggers/{schedule_id}/webhook", status_code=202)
async def ingest_signed_webhook_trigger(
    workspace_id: UUID,
    schedule_id: UUID,
    request: Request,
    x_zoperator_signature: str | None = Header(default=None, alias="X-ZOperator-Signature"),
    x_zoperator_timestamp: str | None = Header(default=None, alias="X-ZOperator-Timestamp"),
    x_zoperator_delivery_id: str | None = Header(default=None, alias="X-ZOperator-Delivery-Id"),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> dict[str, Any]:
    """Signed machine webhook intake (HMAC-SHA256 + timestamp freshness + delivery-ID replay protection)."""
    raw_body = await request.body()
    with db.worker_tx(workspace_id=workspace_id) as conn:
        result = verify_and_record_webhook_trigger(
            conn,
            workspace_id=workspace_id,
            schedule_id=schedule_id,
            raw_body=raw_body,
            signature_header=x_zoperator_signature,
            timestamp_header=x_zoperator_timestamp,
            delivery_id=x_zoperator_delivery_id,
        )
    return {
        "occurrence_id": str(result["occurrence_id"]),
        "run_id": str(result["run_id"]) if result["run_id"] else None,
        "schedule_id": str(schedule_id),
        "status": str(result["status"]),
        "reason": result["reason"],
    }
