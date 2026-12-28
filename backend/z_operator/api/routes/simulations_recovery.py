"""B4 Dry-Run Simulations, Item-Level Exceptions, Change Receipts & Guarded Recovery (§3.9 & v1.1)."""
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
from z_operator.api.security import canonical_json_sha256, decode_cursor, encode_cursor, parse_if_match
from z_operator.application.events import emit_run_event
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b2 import AcceptedOperationDTO
from z_operator.contracts.b4 import (
    ChangeReceiptDTO,
    ExceptionDTO,
    ExceptionOp,
    ExceptionResolutionCreateRequest,
    ExceptionResolutionDTO,
    RecoveryCreateRequest,
    RecoveryDTO,
    RecoveryExecuteRequest,
    RecoveryRejectRequest,
    SimulationCreateRequest,
    SimulationDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["b4-guarded-execution"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


# ==============================================================================
# 1. Dry-Run Simulations (Zero External Writes — §3.9)
# ==============================================================================

@router.post("/simulations", status_code=202, response_model=AcceptedOperationDTO)
def create_simulation(
    payload: SimulationCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "simulation.create", "run.start")
    canonical_req = payload.model_dump(mode="json")

    if payload.run_id is None:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="run_id required",
            detail="Dry-run simulations must bind to a dry_run run (POST /runs with kind='dry_run').",
        )

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /simulations",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        pv = conn.execute(
            text("SELECT id FROM zo.plan_versions WHERE workspace_id = :ws AND id = :pid"),
            {"ws": str(principal.workspace_id), "pid": str(payload.plan_id)},
        ).first()
        if pv is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Plan not found", detail="Plan version not found.")

        binding = conn.execute(
            text(
                "SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid "
                "AND plan_id = :pid AND kind = 'dry_run' AND owner_id = :owner"
            ),
            {"ws": principal.workspace_id, "rid": payload.run_id, "pid": payload.plan_id, "owner": principal.member_id},
        ).first()
        if binding is None:
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid dry run", detail="Choose your dry run for this plan.")

        sim_row = conn.execute(
            text(
                "INSERT INTO zo.simulations "
                "(workspace_id, run_id, plan_id, predicted_changes, assumptions, limitations, status) "
                "VALUES (:ws, :rid, :pid, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 'pending') "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(payload.run_id),
                "pid": str(payload.plan_id),
            },
        ).mappings().one()
        sim_id: UUID = sim_row["id"]

        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'simulation.run', :rid, CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '5 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(payload.run_id) if payload.run_id else None,
                "pl": json.dumps({"simulation_id": str(sim_id), "result_resource_id": str(sim_id)}),
                "dk": f"simulation.run:{sim_id}:{idem_key}",
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="simulation.create",
            resource_kind="simulation",
            resource_id=sim_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = AcceptedOperationDTO(
            operation_id=jrow["id"],
            state="queued",
            resource_id=sim_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{jrow['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /simulations",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["Location"] = dto.status_url or ""
    return dto


@router.get("/simulations/{sim_id}", response_model=SimulationDTO)
def get_simulation(
    sim_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SimulationDTO:
    require_capability(principal, "run.read", "simulation.create", "task.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, run_id, plan_id, "
                "predicted_changes, assumptions, limitations, status "
                "FROM zo.simulations WHERE workspace_id = :ws AND id = :sid"
            ),
            {"ws": str(principal.workspace_id), "sid": str(sim_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Simulation not found", detail="Simulation not found.")
    return SimulationDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        run_id=row["run_id"],
        plan_id=row["plan_id"],
        predicted_changes=list(row["predicted_changes"] or []),
        assumptions=[str(a) for a in (row["assumptions"] or [])],
        limitations=[str(lim) for lim in (row["limitations"] or [])],
        status=row["status"],
        external_writes=0,  # Dry-run simulations ALWAYS perform zero external writes
    )


# ==============================================================================
# 2. Item-Level Exceptions & Safe Triage (§3.9)
# ==============================================================================

def _row_to_exception_dto(r: Any) -> ExceptionDTO:
    detail = dict(r["detail"]) if isinstance(r["detail"], dict) else {}
    eff = str(r["attempt_effect"] or detail.get("effect_state") or "none")
    if eff not in ("none", "applied", "unknown", "failed", "compensated"):
        eff = "none"
    # SAFETY INVARIANT: Unknown external effects NEVER allow blind retry until reconciled!
    if eff == "unknown":
        allowed: list[ExceptionOp] = ["reconcile", "escalate", "skip"]
    else:
        allowed = ["retry", "correct", "skip", "escalate", "assign"]
    return ExceptionDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        run_id=r["run_id"],
        item_id=r["item_id"],
        attempt_id=r["attempt_id"],
        assigned_to=r["assigned_to"],
        code=str(r["code"]),
        severity=r["severity"],
        status=r["status"],
        effect_state=eff,  # type: ignore[arg-type]
        allowed_operations=allowed,
        detail=detail,
        resolved_at=r["resolved_at"],
    )


@router.get("/exceptions", response_model=PageResponse[ExceptionDTO])
def list_exceptions(
    run_id: UUID | None = Query(default=None),
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ExceptionDTO]:
    require_capability(principal, "run.read", "exception.resolve", "audit.read")
    filters = {"run_id": str(run_id) if run_id else None, "status": status}
    clauses = ["e.workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if run_id is not None:
        clauses.append("e.run_id = :rid")
        params["rid"] = str(run_id)
    if status is not None:
        clauses.append("e.status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /exceptions",
            filters=filters,
        )
        clauses.append("(e.created_at, e.id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT e.id, e.workspace_id, e.created_at, e.updated_at, e.revision, "
                f"e.run_id, e.item_id, e.attempt_id, e.assigned_to, e.code, e.severity, "
                f"e.status, e.detail, e.resolved_at, aa.effect::text AS attempt_effect "
                f"FROM zo.exceptions e "
                f"LEFT JOIN zo.action_attempts aa ON aa.workspace_id = e.workspace_id AND aa.id = e.attempt_id "
                f"WHERE {' AND '.join(clauses)} "
                f"ORDER BY e.created_at DESC, e.id DESC LIMIT :lim"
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
            route="GET /exceptions",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ExceptionDTO](
        items=[_row_to_exception_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.get("/exceptions/{exc_id}", response_model=ExceptionDTO)
def get_exception(
    exc_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ExceptionDTO:
    require_capability(principal, "run.read", "exception.resolve", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT e.id, e.workspace_id, e.created_at, e.updated_at, e.revision, "
                "e.run_id, e.item_id, e.attempt_id, e.assigned_to, e.code, e.severity, "
                "e.status, e.detail, e.resolved_at, aa.effect::text AS attempt_effect "
                "FROM zo.exceptions e "
                "LEFT JOIN zo.action_attempts aa ON aa.workspace_id = e.workspace_id AND aa.id = e.attempt_id "
                "WHERE e.workspace_id = :ws AND e.id = :eid"
            ),
            {"ws": str(principal.workspace_id), "eid": str(exc_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Exception not found", detail="Exception not found.")
    dto = _row_to_exception_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/exceptions/{exc_id}/resolutions", status_code=201, response_model=ExceptionResolutionDTO)
def create_exception_resolution(
    exc_id: UUID,
    payload: ExceptionResolutionCreateRequest,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ExceptionResolutionDTO | JSONResponse:
    require_capability(principal, "exception.resolve")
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
            route=f"POST /exceptions/{exc_id}/resolutions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        ex = conn.execute(
            text(
                "SELECT e.id, e.run_id, e.item_id, e.attempt_id, e.status, e.revision, e.detail, "
                "aa.effect::text AS attempt_effect "
                "FROM zo.exceptions e "
                "LEFT JOIN zo.action_attempts aa ON aa.workspace_id = e.workspace_id AND aa.id = e.attempt_id "
                "WHERE e.workspace_id = :ws AND e.id = :eid FOR UPDATE OF e"
            ),
            {"ws": str(principal.workspace_id), "eid": str(exc_id)},
        ).mappings().first()
        if ex is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Exception not found", detail="Exception not found.")
        if int(ex["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Exception changed",
                detail="Refresh exception before resolving.",
                current_revision=str(ex["revision"]),
            )

        detail = dict(ex["detail"]) if isinstance(ex["detail"], dict) else {}
        eff = str(ex["attempt_effect"] or detail.get("effect_state") or "none")

        # NON-NEGOTIABLE SAFETY RULE: Unknown effects must NEVER be blindly retried!
        if payload.operation == "retry" and eff == "unknown":
            raise ApiProblem(
                status=409,
                code="UNKNOWN_EFFECT_BLOCKED",
                title="Blind retry blocked for unknown external effect",
                detail="Reconcile whether the external write occurred (operation='reconcile') before retrying.",
            )

        result_obj: dict[str, Any] = {"operation": payload.operation}
        new_status = "resolved"
        if payload.operation == "reconcile":
            reconciled_effect = str((payload.patch or {}).get("observed_effect", "failed"))
            if reconciled_effect not in ("applied", "failed", "none"):
                raise ApiProblem(
                    status=422,
                    code="VALIDATION_FAILED",
                    title="Invalid reconciled effect",
                    detail="patch.observed_effect must be 'applied', 'failed', or 'none'.",
                )
            if ex["attempt_id"] is not None:
                conn.execute(
                    text(
                        "UPDATE zo.action_attempts SET effect = CAST(:eff AS zo.effect_state), "
                        "status = 'closed', finished_at = COALESCE(finished_at, now()) "
                        "WHERE workspace_id = :ws AND id = :aid"
                    ),
                    {"ws": str(principal.workspace_id), "aid": str(ex["attempt_id"]), "eff": reconciled_effect},
                )
            detail["effect_state"] = reconciled_effect
            # If reconciled as 'applied', exception is resolved (do NOT retry!).
            # If reconciled as 'failed'/'none', exception remains open for safe retry!
            new_status = "resolved" if reconciled_effect == "applied" else "open"
            result_obj["reconciled_effect"] = reconciled_effect
        elif payload.operation == "skip":
            new_status = "skipped"
            if ex["item_id"] is not None:
                conn.execute(
                    text("UPDATE zo.run_items SET state = 'skipped', revision = revision + 1 WHERE workspace_id = :ws AND id = :iid"),
                    {"ws": str(principal.workspace_id), "iid": str(ex["item_id"])},
                )
        elif payload.operation == "assign":
            new_status = "assigned"
        elif payload.operation == "escalate":
            new_status = "assigned"
            result_obj["escalated"] = True
        elif payload.operation in ("retry", "correct"):
            new_status = "resolved"
            if ex["item_id"] is not None:
                conn.execute(
                    text(
                        "UPDATE zo.run_items SET state = 'done', verification = 'pass'::zo.verification_state, "
                        "attempt_count = attempt_count + 1, revision = revision + 1 "
                        "WHERE workspace_id = :ws AND id = :iid"
                    ),
                    {"ws": str(principal.workspace_id), "iid": str(ex["item_id"])},
                )

        res_row = conn.execute(
            text(
                "INSERT INTO zo.exception_resolutions "
                "(workspace_id, exception_id, member_id, operation, reason, patch, result) "
                "VALUES (:ws, :eid, :mid, :op, :rsn, CAST(:pat AS jsonb), CAST(:res AS jsonb)) "
                "RETURNING id, created_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "eid": str(exc_id),
                "mid": str(principal.member_id),
                "op": payload.operation,
                "rsn": payload.reason,
                "pat": json.dumps(payload.patch) if payload.patch is not None else None,
                "res": json.dumps(result_obj),
            },
        ).mappings().one()

        conn.execute(
            text(
                "UPDATE zo.exceptions SET status = :st, detail = CAST(:det AS jsonb), "
                "resolved_at = CASE WHEN :st IN ('resolved', 'skipped') THEN now() ELSE resolved_at END, "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :eid"
            ),
            {"ws": str(principal.workspace_id), "eid": str(exc_id), "st": new_status, "det": json.dumps(detail)},
        )

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation=f"exception.{payload.operation}",
            resource_kind="exception",
            resource_id=exc_id,
            outcome="success",
            request_id=_req_id(request),
            details=result_obj,
        )
        dto = ExceptionResolutionDTO(
            id=res_row["id"],
            workspace_id=principal.workspace_id,
            created_at=res_row["created_at"],
            exception_id=exc_id,
            member_id=principal.member_id,
            operation=payload.operation,
            reason=payload.reason,
            patch=payload.patch,
            result=result_obj,
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /exceptions/{exc_id}/resolutions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.get("/exceptions/{exc_id}/resolutions", response_model=PageResponse[ExceptionResolutionDTO])
def list_exception_resolutions(
    exc_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ExceptionResolutionDTO]:
    require_capability(principal, "run.read", "exception.resolve", "audit.read")
    filters = {"exc_id": str(exc_id)}
    clauses = ["workspace_id = :ws", "exception_id = :eid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "eid": str(exc_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /exceptions/{exc_id}/resolutions",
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
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, exception_id, member_id, operation, reason, patch, result "
                f"FROM zo.exception_resolutions WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at ASC, id ASC LIMIT :lim"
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
            route=f"GET /exceptions/{exc_id}/resolutions",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ExceptionResolutionDTO](
        items=[
            ExceptionResolutionDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                exception_id=r["exception_id"],
                member_id=r["member_id"],
                operation=r["operation"],
                reason=str(r["reason"]),
                patch=dict(r["patch"]) if isinstance(r["patch"], dict) else None,
                result=dict(r["result"]) if isinstance(r["result"], dict) else None,
            )
            for r in page
        ],
        next_cursor=next_cur,
        has_more=has_more,
    )


# ==============================================================================
# 3. Change Receipts (v1.1 + Run-Scoped) & Guarded Recovery (§3.9)
# ==============================================================================

def _row_to_change_dto(r: Any) -> ChangeReceiptDTO:
    return ChangeReceiptDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        run_id=r["run_id"],
        attempt_id=r["attempt_id"],
        item_id=r["item_id"],
        before_state=dict(r["before_state"]) if isinstance(r["before_state"], dict) else None,
        after_state=dict(r["after_state"]) if isinstance(r["after_state"], dict) else None,
        target_ref=dict(r["target_ref"]) if isinstance(r["target_ref"], dict) else {},
        effect=r["effect"],
        reversible=bool(r["reversible"]),
        compensation_spec=dict(r["compensation_spec"]) if isinstance(r["compensation_spec"], dict) else None,
    )


@router.get("/changes", response_model=PageResponse[ChangeReceiptDTO])
def list_workspace_changes(
    run_id: UUID | None = Query(default=None),
    reversible: bool | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ChangeReceiptDTO]:
    """Document 05 v1.1 workspace-level change receipts list (strictly requires run.read + can_read_run RLS)."""
    require_capability(principal, "run.read", "audit.read")
    filters = {"run_id": str(run_id) if run_id else None, "reversible": reversible}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if run_id is not None:
        clauses.append("run_id = :rid")
        params["rid"] = str(run_id)
    if reversible is not None:
        clauses.append("reversible = :rev")
        params["rev"] = reversible
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /changes",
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
                f"SELECT id, workspace_id, created_at, run_id, attempt_id, item_id, "
                f"before_state, after_state, target_ref, effect::text AS effect, reversible, compensation_spec "
                f"FROM zo.change_receipts WHERE {' AND '.join(clauses)} "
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
            route="GET /changes",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ChangeReceiptDTO](
        items=[_row_to_change_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.get("/runs/{run_id}/changes", response_model=PageResponse[ChangeReceiptDTO])
def list_run_changes(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ChangeReceiptDTO]:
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
            route=f"GET /runs/{run_id}/changes",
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
                f"SELECT id, workspace_id, created_at, run_id, attempt_id, item_id, "
                f"before_state, after_state, target_ref, effect::text AS effect, reversible, compensation_spec "
                f"FROM zo.change_receipts WHERE {' AND '.join(clauses)} "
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
            route=f"GET /runs/{run_id}/changes",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ChangeReceiptDTO](
        items=[_row_to_change_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


def _row_to_recovery_dto(r: Any) -> RecoveryDTO:
    return RecoveryDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        change_id=r["change_id"],
        requested_by=r["requested_by"],
        preview=dict(r["preview"]) if isinstance(r["preview"], dict) else {},
        digest=bytes(r["digest"]).hex(),
        recovery_run_id=r["recovery_run_id"],
        status=r["status"],
    )


@router.post("/changes/{change_id}/recoveries", status_code=201, response_model=RecoveryDTO)
def create_recovery_request(
    change_id: UUID,
    payload: RecoveryCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RecoveryDTO | JSONResponse:
    """Create guarded recovery preview with conflict detection (never alters original change receipt)."""
    require_capability(principal, "recovery.request")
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
            route=f"POST /changes/{change_id}/recoveries",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        ch = conn.execute(
            text(
                "SELECT id, run_id, before_state, after_state, target_ref, reversible, compensation_spec "
                "FROM zo.change_receipts WHERE workspace_id = :ws AND id = :cid"
            ),
            {"ws": str(principal.workspace_id), "cid": str(change_id)},
        ).mappings().first()
        if ch is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Change receipt not found", detail="Change receipt not found.")

        target_ref = dict(ch["target_ref"]) if isinstance(ch["target_ref"], dict) else {}
        comp_spec = dict(ch["compensation_spec"]) if isinstance(ch["compensation_spec"], dict) else {}
        has_conflict = bool(target_ref.get("external_modified") or comp_spec.get("external_conflict"))
        reversible = bool(ch["reversible"])

        if not reversible:
            init_status = "failed"
            conflict_reason = "Change receipt is marked non-reversible; automatic compensation is unsupported."
        elif has_conflict:
            init_status = "conflict"
            conflict_reason = "External target was modified after the original change; automatic rollback blocked."
        else:
            init_status = "proposed"
            conflict_reason = None

        preview = {
            "change_id": str(change_id),
            "original_run_id": str(ch["run_id"]),
            "reversible": reversible,
            "external_conflict": has_conflict,
            "conflict_reason": conflict_reason,
            "restore_to": ch["before_state"],
            "from_state": ch["after_state"],
            "target_ref": target_ref,
            "reason": payload.reason,
        }
        digest = canonical_json_sha256(preview)

        row = conn.execute(
            text(
                "INSERT INTO zo.recovery_requests "
                "(workspace_id, change_id, requested_by, preview, digest, status, revision) "
                "VALUES (:ws, :cid, :req, CAST(:prev AS jsonb), :dig, :st, 1) "
                "RETURNING id, workspace_id, created_at, updated_at, revision, change_id, "
                "requested_by, preview, digest, recovery_run_id, status"
            ),
            {
                "ws": str(principal.workspace_id),
                "cid": str(change_id),
                "req": str(principal.member_id),
                "prev": json.dumps(preview),
                "dig": digest,
                "st": init_status,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recovery.create",
            resource_kind="recovery_request",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"status": init_status, "external_conflict": has_conflict},
        )
        dto = _row_to_recovery_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /changes/{change_id}/recoveries",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/recoveries/{recovery_id}", response_model=RecoveryDTO)
def get_recovery_request(
    recovery_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RecoveryDTO:
    require_capability(principal, "run.read", "recovery.request", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, change_id, "
                "requested_by, preview, digest, recovery_run_id, status "
                "FROM zo.recovery_requests WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(principal.workspace_id), "rid": str(recovery_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Recovery request not found", detail="Recovery request not found.")
    dto = _row_to_recovery_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/recoveries/{recovery_id}/execute", status_code=202, response_model=AcceptedOperationDTO)
def execute_recovery_request(
    recovery_id: UUID,
    payload: RecoveryExecuteRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    """Launch a NEW authorized compensation run (never mutates/deletes original run history)."""
    require_capability(principal, "recovery.request")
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
            route=f"POST /recoveries/{recovery_id}/execute",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        rec = conn.execute(
            text(
                "SELECT rr.id, rr.change_id, rr.preview, rr.digest, rr.status, rr.revision, "
                "cr.run_id AS orig_run_id, cr.reversible, r.task_id, r.plan_id, r.policy_id, "
                "r.browser_mode, r.inference_mode "
                "FROM zo.recovery_requests rr "
                "JOIN zo.change_receipts cr ON cr.workspace_id = rr.workspace_id AND cr.id = rr.change_id "
                "JOIN zo.runs r ON r.workspace_id = cr.workspace_id AND r.id = cr.run_id "
                "WHERE rr.workspace_id = :ws AND rr.id = :rid FOR UPDATE OF rr"
            ),
            {"ws": str(principal.workspace_id), "rid": str(recovery_id)},
        ).mappings().first()
        if rec is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Recovery request not found", detail="Recovery request not found.")
        if int(rec["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Recovery request changed",
                detail="Refresh recovery request before executing.",
                current_revision=str(rec["revision"]),
            )
        if rec["status"] == "conflict":
            raise ApiProblem(
                status=409,
                code="EXTERNAL_CONFLICT",
                title="External conflict blocks automatic compensation",
                detail="Target state changed externally since the original run; manual reconciliation required.",
            )
        if not rec["reversible"] or rec["status"] in ("failed", "rejected"):
            raise ApiProblem(
                status=409,
                code="RECOVERY_UNSUPPORTED",
                title="Recovery cannot be executed",
                detail=f"Change is not reversible or recovery is in state '{rec['status']}'.",
            )
        if bytes(rec["digest"]).hex() != payload.digest.lower():
            raise ApiProblem(
                status=409,
                code="APPROVAL_DIGEST_MISMATCH",
                title="Recovery digest mismatch",
                detail="Submitted recovery digest does not match the preview digest.",
            )

        # Create a NEW compensation run linked via parent_run_id (original run history remains 100% immutable!)
        comp_run = conn.execute(
            text(
                "INSERT INTO zo.runs "
                "(workspace_id, task_id, plan_id, owner_id, policy_id, parent_run_id, kind, status, "
                "verification, browser_mode, inference_mode, last_seq, control_epoch, deadline, revision) "
                "VALUES (:ws, :tid, :pid, :own, :pol, :prid, 'real', 'queued'::zo.run_state, "
                "'unknown'::zo.verification_state, :bm, :im, 0, 1, :dl, 1) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "tid": str(rec["task_id"]),
                "pid": str(rec["plan_id"]),
                "own": str(principal.member_id),
                "pol": str(rec["policy_id"]),
                "prid": str(rec["orig_run_id"]),
                "bm": rec["browser_mode"],
                "im": rec["inference_mode"],
                "dl": datetime.now(UTC) + timedelta(minutes=15),
            },
        ).mappings().one()
        comp_run_id: UUID = comp_run["id"]

        conn.execute(
            text(
                "UPDATE zo.recovery_requests SET recovery_run_id = :crid, status = 'executing', revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(principal.workspace_id), "rid": str(recovery_id), "crid": str(comp_run_id)},
        )

        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'recovery.execute', :crid, CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '5 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "crid": str(comp_run_id),
                "pl": json.dumps({"recovery_id": str(recovery_id), "result_resource_id": str(comp_run_id)}),
                "dk": f"recovery.execute:{recovery_id}:{idem_key}",
            },
        ).mappings().one()

        emit_run_event(
            conn,
            workspace_id=principal.workspace_id,
            run_id=comp_run_id,
            event_type="recovery.started",
            payload={"recovery_id": str(recovery_id), "original_run_id": str(rec["orig_run_id"])},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recovery.execute",
            resource_kind="recovery_request",
            resource_id=recovery_id,
            outcome="success",
            request_id=_req_id(request),
            details={"recovery_run_id": str(comp_run_id)},
        )
        dto = AcceptedOperationDTO(
            operation_id=jrow["id"],
            state="queued",
            resource_id=comp_run_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{jrow['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /recoveries/{recovery_id}/execute",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["Location"] = dto.status_url or ""
    return dto


@router.post("/recoveries/{recovery_id}/reject", response_model=RecoveryDTO)
def reject_recovery_request(
    recovery_id: UUID,
    payload: RecoveryRejectRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RecoveryDTO | JSONResponse:
    require_capability(principal, "recovery.request")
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
            route=f"POST /recoveries/{recovery_id}/reject",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = conn.execute(
            text("SELECT id, revision FROM zo.recovery_requests WHERE workspace_id = :ws AND id = :rid FOR UPDATE"),
            {"ws": str(principal.workspace_id), "rid": str(recovery_id)},
        ).mappings().first()
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Recovery request not found", detail="Recovery request not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Recovery request changed",
                detail="Refresh recovery request before rejecting.",
                current_revision=str(cur["revision"]),
            )
        row = conn.execute(
            text(
                "UPDATE zo.recovery_requests SET status = 'rejected', revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :rid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, change_id, "
                "requested_by, preview, digest, recovery_run_id, status"
            ),
            {"ws": str(principal.workspace_id), "rid": str(recovery_id)},
        ).mappings().one()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="recovery.reject",
            resource_kind="recovery_request",
            resource_id=recovery_id,
            outcome="success",
            request_id=_req_id(request),
            details={"reason": payload.reason},
        )
        dto = _row_to_recovery_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /recoveries/{recovery_id}/reject",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto
