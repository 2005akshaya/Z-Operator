"""B2 Dashboard, Tasks, Clarifications, and Versioned Plans routes (§3.3)."""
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
from z_operator.api.security import decode_cursor, decode_int_cursor, encode_cursor, encode_int_cursor, parse_if_match
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import LimitsDTO, PageResponse
from z_operator.contracts.b2 import (
    AcceptedOperationDTO,
    ClarificationAnswerRequest,
    ClarificationDTO,
    CoverageDTO,
    DashboardDTO,
    DashboardROISummaryDTO,
    GraphDTO,
    InputRefDTO,
    PlanConfirmationDTO,
    PlanConfirmRequest,
    PlanRequest,
    PlanVersionDTO,
    RunDTO,
    TaskCreateRequest,
    TaskIntentDTO,
    TaskPatchRequest,
    normalize_stored_output_spec,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["tasks"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _validate_task_sites_and_inputs(
    conn: Connection,
    *,
    workspace_id: UUID,
    site_ids: list[UUID] | None,
    inputs: list[InputRefDTO] | None,
) -> None:
    if site_ids:
        unique_sites = list(dict.fromkeys(site_ids))
        valid_sites = conn.execute(
            text(
                "SELECT id FROM zo.site_scopes "
                "WHERE workspace_id = :ws AND id = ANY(:sids) AND enabled = true"
            ),
            {"ws": str(workspace_id), "sids": [str(s) for s in unique_sites]},
        ).scalars().all()
        if len(valid_sites) != len(unique_sites):
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Invalid site scope",
                detail="All task site_ids must reference enabled site scopes in this workspace.",
            )

    if inputs:
        for inp in inputs:
            set_count = (
                int(inp.value is not None)
                + int(inp.artifact_id is not None)
                + int(inp.credential_id is not None)
            )
            if set_count != 1:
                raise ApiProblem(
                    status=422,
                    code="VALIDATION_FAILED",
                    title="Invalid task input",
                    detail=f"Input '{inp.name}' must specify exactly one of value, artifact_id, or credential_id.",
                )
            if inp.kind == "value" and inp.value is None:
                raise ApiProblem(
                    status=422,
                    code="VALIDATION_FAILED",
                    title="Invalid value input",
                    detail=f"Input '{inp.name}' of kind 'value' requires a non-null value.",
                )
            if inp.kind == "artifact":
                if inp.artifact_id is None:
                    raise ApiProblem(
                        status=422,
                        code="VALIDATION_FAILED",
                        title="Invalid artifact input",
                        detail=f"Input '{inp.name}' of kind 'artifact' requires artifact_id.",
                    )
                art_ok = conn.execute(
                    text(
                        "SELECT id FROM zo.artifacts "
                        "WHERE workspace_id = :ws AND id = :aid AND status = 'ready'"
                    ),
                    {"ws": str(workspace_id), "aid": str(inp.artifact_id)},
                ).first()
                if art_ok is None:
                    raise ApiProblem(
                        status=422,
                        code="VALIDATION_FAILED",
                        title="Artifact not found or not ready",
                        detail=f"Referenced artifact_id for input '{inp.name}' is missing, inaccessible, or not ready.",
                    )
            if inp.kind == "credential":
                if inp.credential_id is None:
                    raise ApiProblem(
                        status=422,
                        code="VALIDATION_FAILED",
                        title="Invalid credential input",
                        detail=f"Input '{inp.name}' of kind 'credential' requires credential_id.",
                    )
                cred_ok = conn.execute(
                    text(
                        "SELECT id FROM zo.credential_refs "
                        "WHERE workspace_id = :ws AND id = :cid AND status = 'active'"
                    ),
                    {"ws": str(workspace_id), "cid": str(inp.credential_id)},
                ).first()
                if cred_ok is None:
                    raise ApiProblem(
                        status=422,
                        code="VALIDATION_FAILED",
                        title="Credential reference not found",
                        detail=f"Referenced credential_id for input '{inp.name}' is missing or inactive.",
                    )


def _load_task_dto(conn: Connection, workspace_id: UUID, task_id: UUID) -> TaskIntentDTO:
    row = conn.execute(
        text(
            "SELECT id, workspace_id, created_at, updated_at, revision, owner_id, title, goal, "
            "locale, privacy, browser_mode, inference_mode, status, output_spec, limits, parent_task_id "
            "FROM zo.tasks WHERE workspace_id = :ws AND id = :tid"
        ),
        {"ws": str(workspace_id), "tid": str(task_id)},
    ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="The requested task does not exist.")

    site_ids = conn.execute(
        text("SELECT site_id FROM zo.task_sites WHERE workspace_id = :ws AND task_id = :tid ORDER BY created_at ASC"),
        {"ws": str(workspace_id), "tid": str(task_id)},
    ).scalars().all()

    input_rows = conn.execute(
        text(
            "SELECT name, kind, value, artifact_id, credential_id, privacy "
            "FROM zo.task_inputs WHERE workspace_id = :ws AND task_id = :tid ORDER BY name ASC"
        ),
        {"ws": str(workspace_id), "tid": str(task_id)},
    ).mappings().all()

    return TaskIntentDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=str(row["revision"]),
        owner_id=row["owner_id"],
        title=str(row["title"]),
        goal=str(row["goal"]),
        locale=str(row["locale"]),
        privacy=row["privacy"],
        browser_mode=row["browser_mode"],
        inference_mode=row["inference_mode"],
        status=row["status"],
        site_ids=list(site_ids),
        inputs=[
            InputRefDTO(
                name=str(ir["name"]),
                kind=ir["kind"],
                privacy=ir["privacy"],
                value=ir["value"],
                artifact_id=ir["artifact_id"],
                credential_id=ir["credential_id"],
            )
            for ir in input_rows
        ],
        output_spec=normalize_stored_output_spec(row["output_spec"] or {}),
        limits=LimitsDTO.model_validate(row["limits"]),
        parent_task_id=row["parent_task_id"],
    )


def _row_to_run_dto(r: Any) -> RunDTO:
    summary = CoverageDTO.model_validate(r["result_summary"]) if r["result_summary"] else None
    return RunDTO(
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
        summary=summary,
    )


def _load_plan_dto(conn: Connection, workspace_id: UUID, plan_id: UUID) -> PlanVersionDTO:
    row = conn.execute(
        text(
            "SELECT id, workspace_id, created_at, task_id, version, intent_revision, "
            "policy_id, workflow_version_id, graph, expected_output, digest "
            "FROM zo.plan_versions WHERE workspace_id = :ws AND id = :pid"
        ),
        {"ws": str(workspace_id), "pid": str(plan_id)},
    ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Plan not found", detail="Plan version not found.")

    latest_conf = conn.execute(
        text(
            "SELECT decision FROM zo.plan_confirmations "
            "WHERE workspace_id = :ws AND plan_id = :pid "
            "ORDER BY created_at DESC LIMIT 1"
        ),
        {"ws": str(workspace_id), "pid": str(plan_id)},
    ).scalar_one_or_none()

    conf_map = {"confirm": "confirmed", "reject": "rejected", "revoke": "revoked"}
    conf_state = conf_map.get(str(latest_conf), "pending") if latest_conf else "pending"

    return PlanVersionDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        task_id=row["task_id"],
        version=int(row["version"]),
        intent_revision=str(row["intent_revision"]),
        policy_id=row["policy_id"],
        workflow_version_id=row["workflow_version_id"],
        graph=GraphDTO.model_validate(row["graph"]),
        expected_output=normalize_stored_output_spec(row["expected_output"] or {}),
        digest=bytes(row["digest"]).hex(),
        confirmation=conf_state,  # type: ignore[arg-type]
    )


# --- Dashboard ---

def _parse_window_bound(raw: str | None, *, default: datetime, reference: datetime) -> datetime:
    if raw is None or not raw.strip():
        return default
    val = raw.strip()
    if len(val) >= 2 and val[-1].lower() in {"h", "d"} and val[:-1].isdigit():
        qty = int(val[:-1])
        if qty <= 0 or qty > 3650:
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid window", detail="Relative window out of range.")
        return reference - (timedelta(hours=qty) if val[-1].lower() == "h" else timedelta(days=qty))
    try:
        parsed = datetime.fromisoformat(val.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
    except ValueError as exc:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Invalid datetime",
            detail="Query parameter must be an ISO-8601 datetime or relative window (e.g. 24h, 7d, 30d).",
        ) from exc


@router.get("/dashboard", response_model=DashboardDTO)
def get_dashboard(
    from_raw: str | None = Query(default=None, alias="from"),
    to_raw: str | None = Query(default=None, alias="to"),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> DashboardDTO:
    require_capability(principal, "task.read", "run.read", "audit.read")
    now_utc = datetime.now(UTC)
    window_end = _parse_window_bound(to_raw, default=now_utc, reference=now_utc)
    window_start = _parse_window_bound(from_raw, default=window_end - timedelta(days=7), reference=window_end)
    if window_start >= window_end:
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid window", detail="'from' must be earlier than 'to'.")

    can_read_roi = bool(principal.capabilities & {"roi.read", "roi.write", "audit.read"})
    roi_calc: dict[str, Any] | None = None
    quota_rows: list[Any] = []
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        bounds = {"ws": str(principal.workspace_id), "fr": window_start, "to": window_end}
        totals = conn.execute(text("""
            SELECT status, verification, count(*) AS n
            FROM zo.runs
            WHERE workspace_id = :ws AND created_at >= :fr AND created_at < :to
            GROUP BY status, verification
        """), bounds).mappings().all()
        # Inbox and attention queues reflect current, actionable records across periods.
        attention = conn.execute(text("""
            SELECT
              CASE WHEN :approvals THEN (SELECT count(*) FROM zo.approval_requests
                WHERE workspace_id = :ws AND status = 'pending' AND expires_at > now()) ELSE 0 END AS pending,
              CASE WHEN :exceptions THEN (SELECT count(*) FROM zo.exceptions
                WHERE workspace_id = :ws AND status = 'open') ELSE 0 END AS open_count,
              (SELECT count(*) FROM zo.notifications WHERE workspace_id = :ws
                AND member_id = :member AND read_at IS NULL) AS unread
        """), {
            "ws": bounds["ws"], "member": principal.member_id,
            "approvals": bool(principal.capabilities & {"approval.read", "approval.decide", "audit.read"}),
            "exceptions": bool(principal.capabilities & {"run.read", "exception.resolve", "audit.read"}),
        }).mappings().one()
        recent_rows = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, "
                "policy_id, parent_run_id, kind, status, verification, browser_mode, inference_mode, "
                "last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary "
                "FROM zo.runs WHERE workspace_id = :ws AND created_at >= :fr AND created_at < :to "
                "ORDER BY created_at DESC, id DESC LIMIT 10"
            ),
            bounds,
        ).mappings().all()
        active_rows = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, "
                "policy_id, parent_run_id, kind, status, verification, browser_mode, inference_mode, "
                "last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary "
                "FROM zo.runs WHERE workspace_id = :ws AND created_at >= :fr AND created_at < :to "
                "AND status IN ('queued', 'running', 'awaiting_approval', 'paused', 'manual_takeover', "
                "'retrying', 'reconciling', 'verifying') "
                "ORDER BY created_at DESC, id DESC LIMIT 50"
            ),
            bounds,
        ).mappings().all()
        quota_rows = list(
            conn.execute(
                text(
                    "SELECT provider, resource, unit, window_start, window_end, "
                    "hard_limit, reserved, consumed, source, checked_at "
                    "FROM zo.quota_windows WHERE workspace_id = :ws "
                    "ORDER BY provider ASC, window_start DESC"
                ),
                {"ws": bounds["ws"]},
            ).mappings().all()
        )
        if can_read_roi:
            from z_operator.application.operational_completion import compute_roi_summary

            roi_calc = compute_roi_summary(
                conn,
                workspace_id=principal.workspace_id,
                window_start=window_start,
                window_end=window_end,
                persist_snapshot=False,
            )

    counts: dict[str, int] = {}
    verification: dict[str, int] = {}
    for row in totals:
        state, result = str(row["status"]), str(row["verification"])
        counts[state] = counts.get(state, 0) + row["n"]
        verification[result] = verification.get(result, 0) + row["n"]

    recent_runs = [_row_to_run_dto(r) for r in recent_rows]
    active_runs = [_row_to_run_dto(r) for r in active_rows]
    quota_payload = [
        {
            "provider": str(q["provider"]),
            "resource": str(q["resource"]),
            "unit": str(q["unit"]),
            "window_start": q["window_start"].isoformat() if q["window_start"] else None,
            "window_end": q["window_end"].isoformat() if q["window_end"] else None,
            "hard_limit": str(q["hard_limit"]),
            "reserved": str(q["reserved"]),
            "consumed": str(q["consumed"]),
            "source": str(q["source"]),
            "checked_at": q["checked_at"].isoformat() if q["checked_at"] else None,
        }
        for q in quota_rows
    ]
    has_baseline = roi_calc is not None and roi_calc.get("manual_baseline_minutes") is not None
    roi_limitations = (
        [str(roi_calc.get("net_savings_note") or "Net savings unavailable (costs not provided)")]
        if has_baseline and roi_calc is not None
        else ["ROI baselines not configured; manual savings reported as null."]
    )

    return DashboardDTO(
        window_start=window_start,
        window_end=window_end,
        counts=counts,
        pending_approvals=attention["pending"],
        open_exceptions=attention["open_count"],
        unread_notifications=attention["unread"],
        active_runs=active_runs,
        recent_runs=recent_runs,
        quota=quota_payload,
        roi=DashboardROISummaryDTO(
            window_start=window_start,
            window_end=window_end,
            completed=counts.get("completed", 0),
            partial=counts.get("partial", 0),
            failed=counts.get("failed", 0),
            eligible_items=int(roi_calc["eligible_items"]) if roi_calc is not None else 0,
            manual_baseline_minutes=roi_calc["manual_baseline_minutes"] if roi_calc is not None else None,
            human_intervention_minutes=roi_calc["human_intervention_minutes"] if roi_calc is not None else None,
            time_saved_minutes=roi_calc["time_saved_minutes"] if roi_calc is not None else None,
            elapsed_minutes=str(roi_calc["elapsed_minutes"]) if roi_calc is not None else "0.000000",
            estimated_labor_value=roi_calc["estimated_labor_value"] if roi_calc is not None else None,
            currency=roi_calc["currency"] if roi_calc is not None else None,
            coverage=CoverageDTO(
                observed_count=sum(counts.values()),
                verified_count=verification.get("pass", 0),
                failed_count=verification.get("fail", 0),
                unknown_count=verification.get("unknown", 0),
                limitations=roi_limitations,
            ),
        ),
    )


# --- Tasks ---

@router.get("/tasks", response_model=PageResponse[TaskIntentDTO])
def list_tasks(
    status: str | None = Query(default=None),
    owner_id: UUID | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[TaskIntentDTO]:
    require_capability(principal, "task.read", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status is not None:
        if status not in ("draft", "clarifying", "planning", "planned", "archived"):
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid status", detail="Unsupported task status filter.")
        filters["status"] = status
        clauses.append("status = :st")
        params["st"] = status
    if owner_id is not None:
        filters["owner_id"] = str(owner_id)
        clauses.append("owner_id = :oid")
        params["oid"] = str(owner_id)
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /tasks",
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
                f"SELECT id, created_at FROM zo.tasks WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()
        has_more = len(rows) > limit
        page_rows = rows[:limit]
        items = [_load_task_dto(conn, principal.workspace_id, r["id"]) for r in page_rows]

    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /tasks",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[TaskIntentDTO](items=items, next_cursor=next_cursor, has_more=has_more)


@router.post("/tasks", status_code=201, response_model=TaskIntentDTO)
def create_task(
    payload: TaskCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TaskIntentDTO | JSONResponse:
    require_capability(principal, "task.write")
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
            route="POST /tasks",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        _validate_task_sites_and_inputs(
            conn,
            workspace_id=principal.workspace_id,
            site_ids=payload.site_ids,
            inputs=payload.inputs,
        )

        trow = conn.execute(
            text(
                "INSERT INTO zo.tasks "
                "(workspace_id, owner_id, title, goal, locale, privacy, browser_mode, inference_mode, "
                "status, output_spec, limits, revision) "
                "VALUES (:ws, :own, :title, :goal, :loc, CAST(:priv AS zo.privacy_class), "
                "CAST(:bm AS zo.browser_mode), CAST(:im AS zo.inference_mode), 'draft', "
                "CAST(:os AS jsonb), CAST(:lim AS jsonb), 1) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "own": str(principal.member_id),
                "title": payload.title.strip(),
                "goal": payload.goal.strip(),
                "loc": payload.locale,
                "priv": payload.privacy,
                "bm": payload.browser_mode,
                "im": payload.inference_mode,
                "os": json.dumps(payload.output_spec.model_dump(mode="json")),
                "lim": json.dumps(payload.limits.model_dump(mode="json")),
            },
        ).mappings().one()
        task_id: UUID = trow["id"]

        for sid in dict.fromkeys(payload.site_ids):
            conn.execute(
                text("INSERT INTO zo.task_sites (workspace_id, task_id, site_id) VALUES (:ws, :tid, :sid)"),
                {"ws": str(principal.workspace_id), "tid": str(task_id), "sid": str(sid)},
            )

        for inp in payload.inputs:
            conn.execute(
                text(
                    "INSERT INTO zo.task_inputs "
                    "(workspace_id, task_id, name, kind, value, artifact_id, credential_id, privacy) "
                    "VALUES (:ws, :tid, :nm, :kd, CAST(:val AS jsonb), :aid, :cid, CAST(:priv AS zo.privacy_class))"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "tid": str(task_id),
                    "nm": inp.name,
                    "kd": inp.kind,
                    "val": json.dumps(inp.value) if inp.kind == "value" else None,
                    "aid": str(inp.artifact_id) if inp.artifact_id else None,
                    "cid": str(inp.credential_id) if inp.credential_id else None,
                    "priv": inp.privacy,
                },
            )

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="task.create",
            resource_kind="task",
            resource_id=task_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _load_task_dto(conn, principal.workspace_id, task_id)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /tasks",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["ETag"] = f'"{dto.revision}"'
    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/tasks/{dto.id}"
    return dto


@router.get("/tasks/{task_id}", response_model=TaskIntentDTO)
def get_task(
    task_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TaskIntentDTO:
    require_capability(principal, "task.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        dto = _load_task_dto(conn, principal.workspace_id, task_id)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/tasks/{task_id}", response_model=TaskIntentDTO)
def patch_task(
    task_id: UUID,
    payload: TaskPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TaskIntentDTO:
    require_capability(principal, "task.write")
    expected_rev = parse_if_match(if_match)

    if all(
        v is None
        for v in (
            payload.title,
            payload.goal,
            payload.locale,
            payload.privacy,
            payload.browser_mode,
            payload.inference_mode,
            payload.site_ids,
            payload.inputs,
            payload.output_spec,
            payload.limits,
        )
    ):
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Empty update",
            detail="At least one task field must be provided.",
        )

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text("SELECT id, status, revision FROM zo.tasks WHERE workspace_id = :ws AND id = :tid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="Task not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the task before updating.",
                current_revision=str(cur["revision"]),
                current_status=str(cur["status"]),
            )
        if cur["status"] == "archived":
            raise ApiProblem(status=409, code="INVALID_STATE", title="Task archived", detail="Archived tasks cannot be edited.")

        _validate_task_sites_and_inputs(
            conn,
            workspace_id=principal.workspace_id,
            site_ids=payload.site_ids,
            inputs=payload.inputs,
        )

        conn.execute(
            text(
                "UPDATE zo.tasks SET "
                "title = COALESCE(:title, title), "
                "goal = COALESCE(:goal, goal), "
                "locale = COALESCE(:loc, locale), "
                "privacy = COALESCE(CAST(:priv AS zo.privacy_class), privacy), "
                "browser_mode = COALESCE(CAST(:bm AS zo.browser_mode), browser_mode), "
                "inference_mode = COALESCE(CAST(:im AS zo.inference_mode), inference_mode), "
                "output_spec = COALESCE(CAST(:os AS jsonb), output_spec), "
                "limits = COALESCE(CAST(:lim AS jsonb), limits), "
                "status = 'draft', "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :tid"
            ),
            {
                "ws": str(principal.workspace_id),
                "tid": str(task_id),
                "title": payload.title.strip() if payload.title is not None else None,
                "goal": payload.goal.strip() if payload.goal is not None else None,
                "loc": payload.locale,
                "priv": payload.privacy,
                "bm": payload.browser_mode,
                "im": payload.inference_mode,
                "os": json.dumps(payload.output_spec.model_dump(mode="json")) if payload.output_spec is not None else None,
                "lim": json.dumps(payload.limits.model_dump(mode="json")) if payload.limits is not None else None,
            },
        )
        if payload.site_ids is not None:
            conn.execute(
                text("DELETE FROM zo.task_sites WHERE workspace_id = :ws AND task_id = :tid"),
                {"ws": str(principal.workspace_id), "tid": str(task_id)},
            )
            for sid in dict.fromkeys(payload.site_ids):
                conn.execute(
                    text("INSERT INTO zo.task_sites (workspace_id, task_id, site_id) VALUES (:ws, :tid, :sid)"),
                    {"ws": str(principal.workspace_id), "tid": str(task_id), "sid": str(sid)},
                )
        if payload.inputs is not None:
            conn.execute(
                text("DELETE FROM zo.task_inputs WHERE workspace_id = :ws AND task_id = :tid"),
                {"ws": str(principal.workspace_id), "tid": str(task_id)},
            )
            for inp in payload.inputs:
                conn.execute(
                    text(
                        "INSERT INTO zo.task_inputs "
                        "(workspace_id, task_id, name, kind, value, artifact_id, credential_id, privacy) "
                        "VALUES (:ws, :tid, :nm, :kd, CAST(:val AS jsonb), :aid, :cid, CAST(:priv AS zo.privacy_class))"
                    ),
                    {
                        "ws": str(principal.workspace_id),
                        "tid": str(task_id),
                        "nm": inp.name,
                        "kd": inp.kind,
                        "val": json.dumps(inp.value) if inp.kind == "value" else None,
                        "aid": str(inp.artifact_id) if inp.artifact_id else None,
                        "cid": str(inp.credential_id) if inp.credential_id else None,
                        "priv": inp.privacy,
                    },
                )

        # Explicitly revoke any prior confirmed plan versions for this task
        if "plan.confirm" in principal.capabilities:
            confirmed_plans = conn.execute(
                text(
                    "SELECT DISTINCT ON (pc.plan_id) pc.plan_id, pc.digest, pc.decision "
                    "FROM zo.plan_confirmations pc "
                    "JOIN zo.plan_versions pv ON pv.workspace_id = pc.workspace_id AND pv.id = pc.plan_id "
                    "WHERE pc.workspace_id = :ws AND pv.task_id = :tid "
                    "ORDER BY pc.plan_id, pc.created_at DESC"
                ),
                {"ws": str(principal.workspace_id), "tid": str(task_id)},
            ).mappings().all()
            for cp in confirmed_plans:
                if cp["decision"] == "confirm":
                    conn.execute(
                        text(
                            "INSERT INTO zo.plan_confirmations "
                            "(workspace_id, plan_id, member_id, digest, decision) "
                            "VALUES (:ws, :pid, :mid, :dig, 'revoke')"
                        ),
                        {
                            "ws": str(principal.workspace_id),
                            "pid": str(cp["plan_id"]),
                            "mid": str(principal.member_id),
                            "dig": bytes(cp["digest"]),
                        },
                    )

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="task.update",
            resource_kind="task",
            resource_id=task_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = _load_task_dto(conn, principal.workspace_id, task_id)

    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.delete("/tasks/{task_id}", status_code=204)
def delete_task(
    task_id: UUID,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "task.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text("SELECT id, status, revision FROM zo.tasks WHERE workspace_id = :ws AND id = :tid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="Task not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the task before archiving.",
                current_revision=str(cur["revision"]),
                current_status=str(cur["status"]),
            )
        conn.execute(
            text("UPDATE zo.tasks SET status = 'archived', revision = revision + 1 WHERE workspace_id = :ws AND id = :tid"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="task.archive",
            resource_kind="task",
            resource_id=task_id,
            outcome="success",
            request_id=_req_id(request),
        )
    return Response(status_code=204)


# --- Clarifications ---

@router.get("/tasks/{task_id}/clarifications", response_model=PageResponse[ClarificationDTO])
def list_clarifications(
    task_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ClarificationDTO]:
    require_capability(principal, "task.read", "audit.read")
    clauses = ["workspace_id = :ws", "task_id = :tid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "tid": str(task_id), "lim": limit + 1}
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /tasks/{task_id}/clarifications",
            filters={},
        )
        clauses.append("(created_at, id) > (:ct, :cid)")
        params["ct"] = c_time
        params["cid"] = str(c_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        _load_task_dto(conn, principal.workspace_id, task_id)
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, task_id, question, required, answer, answered_at "
                f"FROM zo.clarifications WHERE {' AND '.join(clauses)} "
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
            route=f"GET /tasks/{task_id}/clarifications",
            filters={},
            created_at=last["created_at"],
            row_id=last["id"],
        )
    return PageResponse[ClarificationDTO](
        items=[
            ClarificationDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                task_id=r["task_id"],
                question=str(r["question"]),
                required=bool(r["required"]),
                answer=r["answer"],
                answered_at=r["answered_at"],
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.post("/tasks/{task_id}/clarifications/{clarification_id}/answer", response_model=TaskIntentDTO)
def answer_clarification(
    task_id: UUID,
    clarification_id: UUID,
    payload: ClarificationAnswerRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> TaskIntentDTO | JSONResponse:
    require_capability(principal, "task.write")
    expected_rev = parse_if_match(if_match)
    canonical_req = {"task_id": str(task_id), "clarification_id": str(clarification_id), "answer": payload.answer}

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /tasks/{task_id}/clarifications/{clarification_id}/answer",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = conn.execute(
            text("SELECT id, status, revision FROM zo.tasks WHERE workspace_id = :ws AND id = :tid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="Task not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the task before answering clarification.",
                current_revision=str(cur["revision"]),
                current_status=str(cur["status"]),
            )

        updated = conn.execute(
            text(
                "UPDATE zo.clarifications SET answer = CAST(:ans AS jsonb), "
                "answered_by = :by, answered_at = now() "
                "WHERE workspace_id = :ws AND task_id = :tid AND id = :qid RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "tid": str(task_id),
                "qid": str(clarification_id),
                "ans": json.dumps(payload.answer),
                "by": str(principal.member_id),
            },
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Clarification not found", detail="Clarification question not found.")

        conn.execute(
            text("UPDATE zo.tasks SET status = 'draft', revision = revision + 1 WHERE workspace_id = :ws AND id = :tid"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        )
        dto = _load_task_dto(conn, principal.workspace_id, task_id)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /tasks/{task_id}/clarifications/{clarification_id}/answer",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


# --- Plans ---

@router.post("/tasks/{task_id}/plan", status_code=202, response_model=AcceptedOperationDTO)
def request_plan(
    task_id: UUID,
    payload: PlanRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "task.write")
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
            route=f"POST /tasks/{task_id}/plan",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = conn.execute(
            text("SELECT id, status, revision FROM zo.tasks WHERE workspace_id = :ws AND id = :tid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="Task not found.")
        if int(cur["revision"]) != expected_rev or str(cur["revision"]) != payload.expected_intent_revision:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the task before requesting a plan.",
                current_revision=str(cur["revision"]),
                current_status=str(cur["status"]),
            )

        conn.execute(
            text("UPDATE zo.tasks SET status = 'planning' WHERE workspace_id = :ws AND id = :tid"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        )
        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'plan.compile', CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '15 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "pl": json.dumps(
                    {
                        "task_id": str(task_id),
                        "workflow_version_id": (
                            str(payload.workflow_version_id) if payload.workflow_version_id else None
                        ),
                    }
                ),
                "dk": f"plan.compile:{task_id}:{idem_key}",
            },
        ).mappings().one()
        op_id: UUID = jrow["id"]

        dto = AcceptedOperationDTO(
            operation_id=op_id,
            state="queued",
            resource_id=task_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{op_id}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /tasks/{task_id}/plan",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = dto.status_url or ""
    return dto


@router.get("/tasks/{task_id}/plans", response_model=PageResponse[PlanVersionDTO])
def list_plans(
    task_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[PlanVersionDTO]:
    require_capability(principal, "task.read", "audit.read")
    clauses = ["workspace_id = :ws", "task_id = :tid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "tid": str(task_id), "lim": limit + 1}
    if cursor is not None:
        c_ver, c_id = decode_int_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /tasks/{task_id}/plans",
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
        _load_task_dto(conn, principal.workspace_id, task_id)
        rows = conn.execute(
            text(
                f"SELECT id, version FROM zo.plan_versions WHERE {' AND '.join(clauses)} "
                f"ORDER BY version DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()
        has_more = len(rows) > limit
        page_rows = rows[:limit]
        items = [_load_plan_dto(conn, principal.workspace_id, r["id"]) for r in page_rows]

    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_int_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /tasks/{task_id}/plans",
            filters={},
            sort_int=int(last["version"]),
            row_id=last["id"],
        )
    return PageResponse[PlanVersionDTO](items=items, next_cursor=next_cursor, has_more=has_more)


@router.get("/tasks/{task_id}/plans/{plan_id}", response_model=PlanVersionDTO)
def get_plan(
    task_id: UUID,
    plan_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PlanVersionDTO:
    require_capability(principal, "task.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        dto = _load_plan_dto(conn, principal.workspace_id, plan_id)
        if dto.task_id != task_id:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Plan not found", detail="Plan does not belong to this task.")
    return dto


@router.post("/tasks/{task_id}/plans/{plan_id}/confirm", status_code=201, response_model=PlanConfirmationDTO)
def confirm_plan(
    task_id: UUID,
    plan_id: UUID,
    payload: PlanConfirmRequest,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PlanConfirmationDTO | JSONResponse:
    require_capability(principal, "plan.confirm")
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
            route=f"POST /tasks/{task_id}/plans/{plan_id}/confirm",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        trow = conn.execute(
            text("SELECT id, status, revision FROM zo.tasks WHERE workspace_id = :ws AND id = :tid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "tid": str(task_id)},
        ).mappings().first()
        if trow is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="Task not found.")
        if int(trow["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Task intent changed; regenerate and review plan before confirming.",
                current_revision=str(trow["revision"]),
                current_status=str(trow["status"]),
            )

        pv = conn.execute(
            text(
                "SELECT id, intent_revision, digest FROM zo.plan_versions "
                "WHERE workspace_id = :ws AND task_id = :tid AND id = :pid"
            ),
            {"ws": str(principal.workspace_id), "tid": str(task_id), "pid": str(plan_id)},
        ).mappings().first()
        if pv is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Plan not found", detail="Plan version not found.")

        if int(pv["intent_revision"]) != int(trow["revision"]):
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Plan outdated",
                detail="Plan version was compiled for an older task intent revision.",
                current_revision=str(trow["revision"]),
            )

        actual_hex = bytes(pv["digest"]).hex()
        if actual_hex != payload.digest:
            raise ApiProblem(
                status=409,
                code="APPROVAL_DIGEST_MISMATCH",
                title="Plan digest mismatch",
                detail="Provided digest does not match the exact compiled plan digest.",
            )

        crow = conn.execute(
            text(
                "INSERT INTO zo.plan_confirmations "
                "(workspace_id, plan_id, member_id, digest, decision, expires_at) "
                "VALUES (:ws, :pid, :mid, :dig, :dec, now() + interval '24 hours') "
                "RETURNING id, workspace_id, created_at, plan_id, member_id, digest, decision, expires_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "pid": str(plan_id),
                "mid": str(principal.member_id),
                "dig": bytes.fromhex(payload.digest),
                "dec": payload.decision,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="plan.confirm",
            resource_kind="plan_version",
            resource_id=plan_id,
            outcome="success",
            request_id=_req_id(request),
            details={"decision": payload.decision},
        )
        dto = PlanConfirmationDTO(
            id=crow["id"],
            workspace_id=crow["workspace_id"],
            created_at=crow["created_at"],
            plan_id=crow["plan_id"],
            member_id=crow["member_id"],
            digest=bytes(crow["digest"]).hex(),
            decision=crow["decision"],
            expires_at=crow["expires_at"],
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /tasks/{task_id}/plans/{plan_id}/confirm",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    return dto
