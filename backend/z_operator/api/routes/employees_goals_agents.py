"""B6 Digital Employees, Finite Goal Monitoring & Run Agent Subtasks (§3.4 #76, §3.7 #126–130 & #133–137)."""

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
from z_operator.api.security import (
    decode_cursor,
    decode_int_cursor,
    encode_cursor,
    encode_int_cursor,
    parse_if_match,
)
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import LimitsDTO, PageResponse
from z_operator.contracts.b2 import RunDTO
from z_operator.contracts.b6 import (
    AgentSubtaskDTO,
    EmployeeCreateRequest,
    EmployeeDTO,
    EmployeePatchRequest,
    GoalMonitorCreateRequest,
    GoalMonitorDTO,
    GoalMonitorPatchRequest,
    MonitorCheckDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["employees-goals-agents"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_employee_dto(r: Any) -> EmployeeDTO:
    return EmployeeDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        name=str(r["name"]),
        goal=str(r["goal"]),
        allowed_scope=dict(r["allowed_scope"]) if isinstance(r["allowed_scope"], dict) else {},
        limits=LimitsDTO.model_validate(r["limits"]),
        status=r["status"],
    )


def _row_to_goal_dto(r: Any) -> GoalMonitorDTO:
    return GoalMonitorDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        employee_id=r["employee_id"],
        workflow_version_id=r["workflow_version_id"],
        name=str(r["name"]),
        condition_spec=dict(r["condition_spec"]) if isinstance(r["condition_spec"], dict) else {},
        interval_seconds=int(r["interval_seconds"]),
        deadline=r["deadline"],
        max_checks=int(r["max_checks"]),
        checks_done=int(r["checks_done"]),
        next_check_at=r["next_check_at"],
        status=r["status"],
    )


def _row_to_check_dto(r: Any) -> MonitorCheckDTO:
    return MonitorCheckDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        goal_id=r["goal_id"],
        run_id=r["run_id"],
        check_no=int(r["check_no"]),
        due_at=r["due_at"],
        result=str(r["result"]) if r["result"] is not None else None,
        condition_result=dict(r["condition_result"]) if isinstance(r["condition_result"], dict) else None,
        status=r["status"],
    )


def _row_to_subtask_dto(r: Any) -> AgentSubtaskDTO:
    return AgentSubtaskDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        run_id=r["run_id"],
        step_id=r["step_id"],
        parent_id=r["parent_id"],
        agent_kind=r["agent_kind"],
        scope=dict(r["scope"]) if isinstance(r["scope"], dict) else {},
        status=r["status"],
        attempt=int(r["attempt"]),
        result=dict(r["result"]) if isinstance(r["result"], dict) else None,
    )


# ==============================================================================
# 1. Digital Employees (5 endpoints — #126–130)
# ==============================================================================


@router.get("/employees", response_model=PageResponse[EmployeeDTO])
def list_employees(
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[EmployeeDTO]:
    require_capability(principal, "employee.manage", "run.read", "audit.read")
    filters = {"status": status}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status is not None:
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /employees",
            filters=filters,
        )
        clauses.append("(updated_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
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
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, name, goal, allowed_scope, limits, status "
                    f"FROM zo.employees WHERE {' AND '.join(clauses)} ORDER BY updated_at DESC, id DESC LIMIT :lim"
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
            route="GET /employees",
            filters=filters,
            created_at=page[-1]["updated_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[EmployeeDTO](items=[_row_to_employee_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/employees", status_code=201, response_model=EmployeeDTO)
def create_employee(
    payload: EmployeeCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> EmployeeDTO | JSONResponse:
    """Create a digital employee bound strictly to approved workflows, enabled sites, and finite limits."""
    require_capability(principal, "employee.manage")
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
            route="POST /employees",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        if payload.allowed_scope.site_ids:
            sids = [str(s) for s in payload.allowed_scope.site_ids]
            enabled_cnt = int(
                conn.execute(
                    text("SELECT COUNT(*) FROM zo.site_scopes WHERE workspace_id = :ws AND id = ANY(:sids) AND enabled = true"),
                    {"ws": str(principal.workspace_id), "sids": sids},
                ).scalar_one()
            )
            if enabled_cnt != len(set(sids)):
                raise ApiProblem(
                    status=422, code="SITE_SCOPE_VIOLATION", title="Invalid site scope", detail="All employee sites must be enabled in workspace."
                )

        if payload.allowed_scope.workflow_ids:
            wids = [str(w) for w in payload.allowed_scope.workflow_ids]
            wf_cnt = int(
                conn.execute(
                    text("SELECT COUNT(*) FROM zo.workflows WHERE workspace_id = :ws AND id = ANY(:wids) AND status = 'published'"),
                    {"ws": str(principal.workspace_id), "wids": wids},
                ).scalar_one()
            )
            if wf_cnt != len(set(wids)):
                raise ApiProblem(
                    status=409,
                    code="PUBLISHED_VERSION_REQUIRED",
                    title="Approved workflows required",
                    detail="Employee scope must reference published workflows.",
                )

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.employees (workspace_id, owner_id, name, goal, allowed_scope, limits, status, revision) "
                    "VALUES (:ws, :own, :nm, :gl, CAST(:sc AS jsonb), CAST(:lim AS jsonb), 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, goal, allowed_scope, limits, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "nm": payload.name.strip(),
                    "gl": payload.goal.strip(),
                    "sc": json.dumps(payload.allowed_scope.model_dump(mode="json")),
                    "lim": json.dumps(payload.limits.model_dump(mode="json")),
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="employee.create",
            resource_kind="employee",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _row_to_employee_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /employees",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/employees/{employee_id}", response_model=EmployeeDTO)
def get_employee(
    employee_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> EmployeeDTO:
    require_capability(principal, "employee.manage", "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = (
            conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, owner_id, name, goal, allowed_scope, limits, status "
                    "FROM zo.employees WHERE workspace_id = :ws AND id = :eid"
                ),
                {"ws": str(principal.workspace_id), "eid": str(employee_id)},
            )
            .mappings()
            .first()
        )
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Employee not found", detail="Digital employee not found.")
    dto = _row_to_employee_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/employees/{employee_id}", response_model=EmployeeDTO)
def patch_employee(
    employee_id: UUID,
    payload: EmployeePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> EmployeeDTO:
    require_capability(principal, "employee.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, name, goal, allowed_scope, limits, status, revision "
                    "FROM zo.employees WHERE workspace_id = :ws AND id = :eid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "eid": str(employee_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Employee not found", detail="Digital employee not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Employee changed", detail="Refresh employee.", current_revision=str(cur["revision"])
            )

        new_scope = payload.allowed_scope.model_dump(mode="json") if payload.allowed_scope is not None else dict(cur["allowed_scope"] or {})
        new_limits = payload.limits.model_dump(mode="json") if payload.limits is not None else dict(cur["limits"] or {})
        row = (
            conn.execute(
                text(
                    "UPDATE zo.employees SET name = :nm, goal = :gl, allowed_scope = CAST(:sc AS jsonb), "
                    "limits = CAST(:lim AS jsonb), status = :st, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :eid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, name, goal, allowed_scope, limits, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "eid": str(employee_id),
                    "nm": (payload.name if payload.name is not None else cur["name"]).strip(),
                    "gl": (payload.goal if payload.goal is not None else cur["goal"]).strip(),
                    "sc": json.dumps(new_scope),
                    "lim": json.dumps(new_limits),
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
            operation="employee.update",
            resource_kind="employee",
            resource_id=employee_id,
            outcome="success",
            request_id=_req_id(request),
            details={"status": row["status"]},
        )
    dto = _row_to_employee_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/employees/{employee_id}/runs", response_model=PageResponse[RunDTO])
def list_employee_runs(
    employee_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RunDTO]:
    """Scoped run history for an employee (enforces zo.runs can_read_run FORCE RLS)."""
    require_capability(principal, "run.read", "audit.read")
    filters = {"employee_id": str(employee_id)}
    clauses = ["workspace_id = :ws", "employee_id = :eid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "eid": str(employee_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /employees/{employee_id}/runs",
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
                    f"SELECT id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, policy_id, "
                    f"parent_run_id, kind, status::text AS status, verification::text AS verification, "
                    f"browser_mode::text AS browser_mode, inference_mode::text AS inference_mode, "
                    f"last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary "
                    f"FROM zo.runs WHERE {' AND '.join(clauses)} "
                    f"ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route=f"GET /employees/{employee_id}/runs",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[RunDTO](
        items=[
            RunDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                revision=str(r["revision"]),
                task_id=r["task_id"],
                plan_id=r["plan_id"],
                owner_id=r["owner_id"],
                policy_id=r["policy_id"],
                parent_run_id=r["parent_run_id"],
                kind=r["kind"],
                status=r["status"],
                verification=r["verification"],
                browser_mode=r["browser_mode"],
                inference_mode=r["inference_mode"],
                last_seq=str(r["last_seq"]),
                control_epoch=str(r["control_epoch"]),
                cancel_requested_at=r["cancel_requested_at"],
                started_at=r["started_at"],
                ended_at=r["ended_at"],
                deadline=r["deadline"],
                summary=r["result_summary"],
            )
            for r in page
        ],
        next_cursor=next_cur,
        has_more=has_more,
    )


# ==============================================================================
# 2. Finite Goal Monitoring (5 endpoints — #133–137)
# ==============================================================================


@router.get("/goals", response_model=PageResponse[GoalMonitorDTO])
def list_goals(
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[GoalMonitorDTO]:
    require_capability(principal, "goal.manage", "run.read", "audit.read")
    filters = {"status": status}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status is not None:
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /goals",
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
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, employee_id, "
                    f"workflow_version_id, name, condition_spec, interval_seconds, deadline, max_checks, "
                    f"checks_done, next_check_at, status "
                    f"FROM zo.goal_monitors WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /goals",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[GoalMonitorDTO](items=[_row_to_goal_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/goals", status_code=201, response_model=GoalMonitorDTO)
def create_goal_monitor(
    payload: GoalMonitorCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> GoalMonitorDTO | JSONResponse:
    """Create a finite read-only goal monitor pinned to a published workflow version."""
    require_capability(principal, "goal.manage")
    now_utc = datetime.now(UTC)
    if payload.deadline <= now_utc:
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid deadline", detail="Goal monitor deadline must be in the future.")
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
            route="POST /goals",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        wv = (
            conn.execute(
                text("SELECT id, status FROM zo.workflow_versions WHERE workspace_id = :ws AND id = :wvid"),
                {"ws": str(principal.workspace_id), "wvid": str(payload.workflow_version_id)},
            )
            .mappings()
            .first()
        )
        if wv is None or wv["status"] != "published":
            raise ApiProblem(
                status=409,
                code="PUBLISHED_VERSION_REQUIRED",
                title="Published workflow version required",
                detail="Goal monitors must pin a published workflow version.",
            )

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.goal_monitors "
                    "(workspace_id, owner_id, employee_id, workflow_version_id, name, condition_spec, "
                    "interval_seconds, deadline, max_checks, checks_done, next_check_at, status, revision) "
                    "VALUES (:ws, :own, :eid, :wvid, :nm, CAST(:cs AS jsonb), :intv, :dl, :mc, 0, :nc, 'active', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, employee_id, "
                    "workflow_version_id, name, condition_spec, interval_seconds, deadline, max_checks, "
                    "checks_done, next_check_at, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "eid": str(payload.employee_id) if payload.employee_id else None,
                    "wvid": str(payload.workflow_version_id),
                    "nm": payload.name.strip(),
                    "cs": json.dumps(payload.condition_spec.model_dump(mode="json")),
                    "intv": payload.interval_seconds,
                    "dl": payload.deadline,
                    "mc": payload.max_checks,
                    "nc": now_utc,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="goal.create",
            resource_kind="goal_monitor",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"max_checks": payload.max_checks, "interval_seconds": payload.interval_seconds},
        )
        dto = _row_to_goal_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /goals",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/goals/{goal_id}", response_model=GoalMonitorDTO)
def get_goal_monitor(
    goal_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> GoalMonitorDTO:
    require_capability(principal, "goal.manage", "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = (
            conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, owner_id, employee_id, "
                    "workflow_version_id, name, condition_spec, interval_seconds, deadline, max_checks, "
                    "checks_done, next_check_at, status "
                    "FROM zo.goal_monitors WHERE workspace_id = :ws AND id = :gid"
                ),
                {"ws": str(principal.workspace_id), "gid": str(goal_id)},
            )
            .mappings()
            .first()
        )
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Goal monitor not found", detail="Goal monitor not found.")
    dto = _row_to_goal_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/goals/{goal_id}", response_model=GoalMonitorDTO)
def patch_goal_monitor(
    goal_id: UUID,
    payload: GoalMonitorPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> GoalMonitorDTO:
    require_capability(principal, "goal.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, name, interval_seconds, deadline, max_checks, checks_done, next_check_at, status, revision "
                    "FROM zo.goal_monitors WHERE workspace_id = :ws AND id = :gid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "gid": str(goal_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Goal monitor not found", detail="Goal monitor not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(status=409, code="STALE_REVISION", title="Goal changed", detail="Refresh goal.", current_revision=str(cur["revision"]))
        if cur["status"] in ("met", "expired", "stopped"):
            raise ApiProblem(
                status=409, code="GOAL_TERMINAL", title="Goal is terminal", detail=f"Goal monitor is in terminal state '{cur['status']}'."
            )

        new_status = payload.status if payload.status is not None else cur["status"]
        new_next = cur["next_check_at"]
        if new_status in ("paused", "stopped"):
            new_next = None
        elif new_status == "active" and new_next is None:
            new_next = datetime.now(UTC) + timedelta(seconds=int(payload.interval_seconds or cur["interval_seconds"]))

        row = (
            conn.execute(
                text(
                    "UPDATE zo.goal_monitors SET name = :nm, interval_seconds = :intv, deadline = :dl, "
                    "max_checks = :mc, next_check_at = :nc, status = :st, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :gid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, employee_id, "
                    "workflow_version_id, name, condition_spec, interval_seconds, deadline, max_checks, "
                    "checks_done, next_check_at, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "gid": str(goal_id),
                    "nm": (payload.name if payload.name is not None else cur["name"]).strip(),
                    "intv": payload.interval_seconds if payload.interval_seconds is not None else cur["interval_seconds"],
                    "dl": payload.deadline if payload.deadline is not None else cur["deadline"],
                    "mc": payload.max_checks if payload.max_checks is not None else cur["max_checks"],
                    "nc": new_next,
                    "st": new_status,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="goal.update",
            resource_kind="goal_monitor",
            resource_id=goal_id,
            outcome="success",
            request_id=_req_id(request),
            details={"status": new_status},
        )
    dto = _row_to_goal_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/goals/{goal_id}/checks", response_model=PageResponse[MonitorCheckDTO])
def list_goal_checks(
    goal_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[MonitorCheckDTO]:
    require_capability(principal, "goal.manage", "run.read", "audit.read")
    filters = {"goal_id": str(goal_id)}
    clauses = ["workspace_id = :ws", "goal_id = :gid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "gid": str(goal_id), "lim": limit + 1}
    if cursor is not None:
        cur_no, cur_id = decode_int_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /goals/{goal_id}/checks",
            filters=filters,
        )
        clauses.append("(check_no, id) < (:cur_no, CAST(:cur_id AS uuid))")
        params["cur_no"] = cur_no
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, goal_id, run_id, check_no, due_at, "
                    f"result::text AS result, condition_result, status "
                    f"FROM zo.monitor_checks WHERE {' AND '.join(clauses)} "
                    f"ORDER BY check_no DESC, id DESC LIMIT :lim"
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
            route=f"GET /goals/{goal_id}/checks",
            filters=filters,
            sort_int=int(page[-1]["check_no"]),
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[MonitorCheckDTO](items=[_row_to_check_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


# ==============================================================================
# 3. Run Agent Subtasks View (1 endpoint — #76)
# ==============================================================================


@router.get("/runs/{run_id}/agents", response_model=PageResponse[AgentSubtaskDTO])
def list_run_agents(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[AgentSubtaskDTO]:
    """List bounded specialist subtasks for a run (enforces can_read_run RLS)."""
    require_capability(principal, "run.read", "audit.read")
    filters = {"run_id": str(run_id)}
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/agents",
            filters=filters,
        )
        clauses.append("(created_at, id) > (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        run_ok = conn.execute(
            text("SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).first()
        if run_ok is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")

        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, run_id, step_id, parent_id, "
                    f"agent_kind, scope, status, attempt, result "
                    f"FROM zo.agent_subtasks WHERE {' AND '.join(clauses)} "
                    f"ORDER BY created_at ASC, id ASC LIMIT :lim"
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
            route=f"GET /runs/{run_id}/agents",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[AgentSubtaskDTO](items=[_row_to_subtask_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)
