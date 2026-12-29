"""B2 Runs, Steps, Items, Events, Replay, Rerun, and Safe Control Commands routes (§3.4)."""
from __future__ import annotations

import json
from datetime import UTC, datetime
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
from z_operator.api.routes.sessions_forms import _row_to_session_dto
from z_operator.api.routes.tasks import _row_to_run_dto
from z_operator.api.security import decode_cursor, decode_int_cursor, encode_cursor, encode_int_cursor, parse_if_match
from z_operator.application import public_page
from z_operator.application.events import emit_run_event
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b2 import (
    CommandCreateRequest,
    CommandDTO,
    CoverageDTO,
    EventPageDTO,
    ItemOutcomeDTO,
    RunCreateRequest,
    RunDTO,
    RunEventDTO,
    RunRerunRequest,
    RunStepDTO,
    SnapshotDTO,
    SourceRefDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["runs"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _create_run_internal(
    conn: Connection,
    *,
    principal: WorkspacePrincipal,
    task_id: UUID,
    plan_id: UUID,
    plan_digest: str,
    kind: str,
    deadline: datetime,
    parent_run_id: UUID | None,
    idem_key: str,
    request_id: str | None,
) -> RunDTO:
    trow = conn.execute(
        text(
            "SELECT id, browser_mode, inference_mode, status, revision, privacy, output_spec "
            "FROM zo.tasks WHERE workspace_id = :ws AND id = :tid"
        ),
        {"ws": str(principal.workspace_id), "tid": str(task_id)},
    ).mappings().first()
    if trow is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Task not found", detail="Task not found.")
    if trow["status"] == "archived":
        raise ApiProblem(status=409, code="INVALID_STATE", title="Task archived", detail="Cannot run an archived task.")

    pv = conn.execute(
        text(
            "SELECT id, intent_revision, policy_id, graph, digest FROM zo.plan_versions "
            "WHERE workspace_id = :ws AND task_id = :tid AND id = :pid"
        ),
        {"ws": str(principal.workspace_id), "tid": str(task_id), "pid": str(plan_id)},
    ).mappings().first()
    if pv is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Plan not found", detail="Plan version not found for task.")

    if int(pv["intent_revision"]) != int(trow["revision"]):
        raise ApiProblem(
            status=409,
            code="STALE_REVISION",
            title="Plan stale",
            detail="Task intent has changed since this plan was compiled.",
            current_revision=str(trow["revision"]),
        )

    if bytes(pv["digest"]).hex() != plan_digest:
        raise ApiProblem(
            status=409,
            code="APPROVAL_DIGEST_MISMATCH",
            title="Plan digest mismatch",
            detail="Provided plan_digest does not match compiled plan digest.",
        )

    conf = conn.execute(
        text(
            "SELECT decision, expires_at FROM zo.plan_confirmations "
            "WHERE workspace_id = :ws AND plan_id = :pid AND digest = :dig "
            "ORDER BY created_at DESC LIMIT 1"
        ),
        {
            "ws": str(principal.workspace_id),
            "pid": str(plan_id),
            "dig": bytes.fromhex(plan_digest),
        },
    ).mappings().first()
    if conf is None or conf["decision"] != "confirm":
        raise ApiProblem(
            status=409,
            code="CONFLICT",
            title="Plan confirmation required",
            detail="Plan must be explicitly confirmed with exact digest before starting a run.",
        )
    if conf["expires_at"] is not None and conf["expires_at"] <= datetime.now(UTC):
        raise ApiProblem(
            status=409,
            code="APPROVAL_EXPIRED",
            title="Plan confirmation expired",
            detail="Plan confirmation has expired; confirm again before running.",
        )

    # Revalidate pinned site scopes from the compiled plan before queuing a run
    graph_obj = pv["graph"] if isinstance(pv["graph"], dict) else {}
    nodes_list = graph_obj.get("nodes") or []
    frozen_scope = (
        nodes_list[0].get("arguments", {}).get("frozen_scope", {})
        if nodes_list and isinstance(nodes_list[0], dict)
        else {}
    )
    pinned_site_ids = [str(s) for s in (frozen_scope.get("site_ids") or [])]
    if not pinned_site_ids:
        raise ApiProblem(
            status=409,
            code="INVALID_STATE",
            title="Missing permitted site scope",
            detail="Compiled plan must bind at least one enabled workspace site scope before running.",
        )
    enabled_sites = conn.execute(
        text(
            "SELECT id FROM zo.site_scopes "
            "WHERE workspace_id = :ws AND id = ANY(:sids) AND enabled = true"
        ),
        {"ws": str(principal.workspace_id), "sids": pinned_site_ids},
    ).scalars().all()
    if len(enabled_sites) != len(set(pinned_site_ids)):
        raise ApiProblem(
            status=403,
            code="POLICY_DENIED",
            title="Site scope disabled or revoked",
            detail="One or more site scopes pinned by this plan are no longer enabled.",
        )

    job_data: dict[str, Any] = {"kind": kind}
    if kind == "real" and trow["browser_mode"] == "cloud" and public_page.enabled(get_settings()):
        origin = (frozen_scope.get("site_origins") or {}).get(pinned_site_ids[0])
        spec = trow["output_spec"] or {}
        if (trow["privacy"] == "public" and isinstance(origin, str)
                and public_page.confirmed_read(nodes_list, pinned_site_ids[0], origin)
                and [field.get("key") for field in spec.get("fields", [])] == public_page.FIELDS
                and not spec.get("filters")):
            job_data.update(public_read=True, confirmed_read=True)
        else:
            raise ApiProblem(status=409, code="INVALID_STATE", title="Unsupported cloud plan",
                             detail="Use the public page preset with one approved site and no filters or attachments.")

    rrow = conn.execute(
        text(
            "INSERT INTO zo.runs "
            "(workspace_id, task_id, plan_id, owner_id, policy_id, parent_run_id, kind, status, "
            "verification, browser_mode, inference_mode, last_seq, control_epoch, deadline, revision) "
            "VALUES (:ws, :tid, :pid, :own, :pol, :prid, :kind, 'queued'::zo.run_state, "
            "'unknown'::zo.verification_state, CAST(:bm AS zo.browser_mode), CAST(:im AS zo.inference_mode), "
            "0, 1, :dl, 1) "
            "RETURNING id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, "
            "policy_id, parent_run_id, kind, status, verification, browser_mode, inference_mode, "
            "last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary"
        ),
        {
            "ws": str(principal.workspace_id),
            "tid": str(task_id),
            "pid": str(plan_id),
            "own": str(principal.member_id),
            "pol": str(pv["policy_id"]),
            "prid": str(parent_run_id) if parent_run_id else None,
            "kind": kind,
            "bm": trow["browser_mode"],
            "im": trow["inference_mode"],
            "dl": deadline,
        },
    ).mappings().one()
    run_id: UUID = rrow["id"]

    # Materialize run_steps from compiled plan graph nodes
    graph = pv["graph"] if isinstance(pv["graph"], dict) else {}
    nodes = graph.get("nodes") or []
    for idx, node in enumerate(nodes):
        conn.execute(
            text(
                "INSERT INTO zo.run_steps "
                "(workspace_id, run_id, node_key, status, ordinal, attempt_count, revision) "
                "VALUES (:ws, :rid, :nk, 'pending', :ord, 0, 1)"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(run_id),
                "nk": str(node.get("key", f"step_{idx}")),
                "ord": idx,
            },
        )

    # Enqueue durable run.execute job
    conn.execute(
        text(
            "INSERT INTO zo.jobs "
            "(workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
            "VALUES (:ws, 'run.execute', :rid, CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), :dl, :dk)"
        ),
        {
            "ws": str(principal.workspace_id),
            "rid": str(run_id),
            "pl": json.dumps({"run_id": str(run_id), **job_data}),
            "dl": deadline,
            "dk": f"run.execute:{run_id}:{idem_key}",
        },
    )

    # Emit initial monotonic run.queued event (seq=1) + outbox atomically
    emit_run_event(
        conn,
        workspace_id=principal.workspace_id,
        run_id=run_id,
        event_type="run.queued",
        payload={"status": "queued", "verification": "unknown"},
        actor_id=principal.member_id,
    )

    record_audit_event(
        conn,
        workspace_id=principal.workspace_id,
        actor_id=principal.member_id,
        operation="run.create",
        resource_kind="run",
        resource_id=run_id,
        outcome="success",
        request_id=request_id,
        details={"kind": kind},
    )

    updated_rrow = conn.execute(
        text(
            "SELECT id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, "
            "policy_id, parent_run_id, kind, status, verification, browser_mode, inference_mode, "
            "last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary "
            "FROM zo.runs WHERE workspace_id = :ws AND id = :rid"
        ),
        {"ws": str(principal.workspace_id), "rid": str(run_id)},
    ).mappings().one()
    return _row_to_run_dto(updated_rrow)


@router.post("/runs", status_code=201, response_model=RunDTO)
def create_run(
    payload: RunCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RunDTO | JSONResponse:
    require_capability(principal, "run.start")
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
            route="POST /runs",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        dto = _create_run_internal(
            conn,
            principal=principal,
            task_id=payload.task_id,
            plan_id=payload.plan_id,
            plan_digest=payload.plan_digest,
            kind=payload.kind,
            deadline=payload.deadline,
            parent_run_id=None,
            idem_key=idem_key,
            request_id=_req_id(request),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /runs",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["ETag"] = f'"{dto.revision}"'
    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/runs/{dto.id}"
    return dto


@router.get("/runs", response_model=PageResponse[RunDTO])
def list_runs(
    status: str | None = Query(default=None),
    task_id: UUID | None = Query(default=None),
    kind: str | None = Query(default=None),
    from_ts: datetime | None = Query(default=None, alias="from"),
    to_ts: datetime | None = Query(default=None, alias="to"),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RunDTO]:
    require_capability(principal, "run.read", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status is not None:
        filters["status"] = status
        clauses.append("status = CAST(:st AS zo.run_state)")
        params["st"] = status
    if task_id is not None:
        filters["task_id"] = str(task_id)
        clauses.append("task_id = :tid")
        params["tid"] = str(task_id)
    if kind is not None:
        filters["kind"] = kind
        clauses.append("kind = :kd")
        params["kd"] = kind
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
            route="GET /runs",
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
                f"SELECT id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, "
                f"policy_id, parent_run_id, kind, status, verification, browser_mode, inference_mode, "
                f"last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary "
                f"FROM zo.runs WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /runs",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )

    return PageResponse[RunDTO](
        items=[_row_to_run_dto(r) for r in page_rows],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/runs/{run_id}", response_model=SnapshotDTO)
def get_run_snapshot(
    run_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SnapshotDTO:
    require_capability(principal, "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rrow = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, task_id, plan_id, owner_id, "
                "policy_id, parent_run_id, kind, status, verification, browser_mode, inference_mode, "
                "last_seq, control_epoch, cancel_requested_at, started_at, ended_at, deadline, result_summary "
                "FROM zo.runs WHERE workspace_id = :ws AND id = :rid"
            ),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().first()
        if rrow is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")

        step_rows = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, run_id, node_key, "
                "status, ordinal, attempt_count, started_at, ended_at "
                "FROM zo.run_steps WHERE workspace_id = :ws AND run_id = :rid "
                "ORDER BY ordinal ASC LIMIT 100"
            ),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().all()

        sess_row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, run_id, device_id, site_id, credential_id, "
                "mode::text AS mode, status, control_epoch, owner_kind, session_ref, current_origin, last_seen_at, expires_at "
                "FROM zo.browser_sessions WHERE workspace_id = :ws AND run_id = :rid "
                "ORDER BY updated_at DESC, created_at DESC LIMIT 1"
            ),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().first()

    run_dto = _row_to_run_dto(rrow)
    counts = run_dto.summary or CoverageDTO()
    sess_payload = _row_to_session_dto(sess_row).model_dump(mode="json") if sess_row is not None else None
    response.headers["ETag"] = f'"{run_dto.revision}"'
    return SnapshotDTO(
        run=run_dto,
        steps=[
            RunStepDTO(
                id=s["id"],
                workspace_id=s["workspace_id"],
                created_at=s["created_at"],
                updated_at=s["updated_at"],
                revision=str(s["revision"]),
                run_id=s["run_id"],
                node_key=str(s["node_key"]),
                status=s["status"],
                ordinal=int(s["ordinal"]),
                attempt_count=int(s["attempt_count"]),
                started_at=s["started_at"],
                ended_at=s["ended_at"],
            )
            for s in step_rows
        ],
        session=sess_payload,
        counts=counts,
        last_seq=run_dto.last_seq,
    )


@router.get("/runs/{run_id}/steps", response_model=PageResponse[RunStepDTO])
def list_run_steps(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RunStepDTO]:
    require_capability(principal, "run.read", "audit.read")
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        c_ord, c_id = decode_int_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/steps",
            filters={},
        )
        clauses.append("(ordinal, id) > (:co, :cid)")
        params["co"] = c_ord
        params["cid"] = str(c_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        exists = conn.execute(
            text("SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).first()
        if exists is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, revision, run_id, node_key, "
                f"status, ordinal, attempt_count, started_at, ended_at "
                f"FROM zo.run_steps WHERE {' AND '.join(clauses)} "
                f"ORDER BY ordinal ASC, id ASC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    next_cursor: str | None = None
    if has_more and page_rows:
        last = page_rows[-1]
        next_cursor = encode_int_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/steps",
            filters={},
            sort_int=int(last["ordinal"]),
            row_id=last["id"],
        )
    return PageResponse[RunStepDTO](
        items=[
            RunStepDTO(
                id=s["id"],
                workspace_id=s["workspace_id"],
                created_at=s["created_at"],
                updated_at=s["updated_at"],
                revision=str(s["revision"]),
                run_id=s["run_id"],
                node_key=str(s["node_key"]),
                status=s["status"],
                ordinal=int(s["ordinal"]),
                attempt_count=int(s["attempt_count"]),
                started_at=s["started_at"],
                ended_at=s["ended_at"],
            )
            for s in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get("/runs/{run_id}/items", response_model=PageResponse[ItemOutcomeDTO])
def list_run_items(
    run_id: UUID,
    state: str | None = Query(default=None),
    verification: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ItemOutcomeDTO]:
    require_capability(principal, "run.read", "audit.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws", "run_id = :rid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if state is not None:
        filters["state"] = state
        clauses.append("state = :st")
        params["st"] = state
    if verification is not None:
        filters["verification"] = verification
        clauses.append("verification = CAST(:vf AS zo.verification_state)")
        params["vf"] = verification
    if cursor is not None:
        c_time, c_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/items",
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
        exists = conn.execute(
            text("SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).first()
        if exists is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, revision, run_id, step_id, "
                f"item_key, source_ref, state, verification, attempt_count "
                f"FROM zo.run_items WHERE {' AND '.join(clauses)} "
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
            route=f"GET /runs/{run_id}/items",
            filters=filters,
            created_at=last["created_at"],
            row_id=last["id"],
        )
    return PageResponse[ItemOutcomeDTO](
        items=[
            ItemOutcomeDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                revision=str(r["revision"]),
                run_id=r["run_id"],
                step_id=r["step_id"],
                item_key=str(r["item_key"]),
                source_ref=SourceRefDTO.model_validate(r["source_ref"]),
                state=r["state"],
                verification=r["verification"],
                attempt_count=int(r["attempt_count"]),
            )
            for r in page_rows
        ],
        next_cursor=next_cursor,
        has_more=has_more,
    )


def _fetch_event_page(
    conn: Connection, *, workspace_id: UUID, run_id: UUID, after_seq: int, limit: int
) -> EventPageDTO:
    run_row = conn.execute(
        text("SELECT last_seq FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
        {"ws": str(workspace_id), "rid": str(run_id)},
    ).mappings().first()
    if run_row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")
    last_seq = int(run_row["last_seq"])

    rows = conn.execute(
        text(
            "SELECT id, workspace_id, run_id, seq, revision, event_type, occurred_at, correlation_id, actor_id, payload "
            "FROM zo.run_events WHERE workspace_id = :ws AND run_id = :rid AND seq > :aseq "
            "ORDER BY seq ASC LIMIT :lim"
        ),
        {"ws": str(workspace_id), "rid": str(run_id), "aseq": after_seq, "lim": limit + 1},
    ).mappings().all()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    items = [
        RunEventDTO(
            event_id=r["id"],
            workspace_id=r["workspace_id"],
            run_id=r["run_id"],
            seq=str(r["seq"]),
            revision=str(r["revision"]),
            type=str(r["event_type"]),
            occurred_at=r["occurred_at"],
            correlation_id=r["correlation_id"],
            actor_id=r["actor_id"],
            payload=dict(r["payload"]) if isinstance(r["payload"], dict) else {},
        )
        for r in page_rows
    ]
    next_seq = str(page_rows[-1]["seq"]) if page_rows else str(after_seq)
    return EventPageDTO(
        items=items,
        next_seq=next_seq,
        last_seq=str(last_seq),
        has_more=has_more,
    )


@router.get("/runs/{run_id}/events", response_model=EventPageDTO)
def list_run_events(
    run_id: UUID,
    after_seq: str = Query(default="0", pattern=r"^[0-9]+$"),
    limit: int = Query(default=100, ge=1, le=500),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> EventPageDTO:
    require_capability(principal, "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        return _fetch_event_page(
            conn,
            workspace_id=principal.workspace_id,
            run_id=run_id,
            after_seq=int(after_seq),
            limit=limit,
        )


@router.get("/runs/{run_id}/replay", response_model=EventPageDTO)
def get_run_replay(
    run_id: UUID,
    after_seq: str = Query(default="0", pattern=r"^[0-9]+$"),
    limit: int = Query(default=100, ge=1, le=500),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> EventPageDTO:
    """Strictly read-only recorded timeline replay; never dispatches browser or worker execution."""
    require_capability(principal, "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        return _fetch_event_page(
            conn,
            workspace_id=principal.workspace_id,
            run_id=run_id,
            after_seq=int(after_seq),
            limit=limit,
        )


@router.post("/runs/{run_id}/rerun", status_code=201, response_model=RunDTO)
def rerun_run(
    run_id: UUID,
    payload: RunRerunRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RunDTO | JSONResponse:
    require_capability(principal, "run.start")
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
            route=f"POST /runs/{run_id}/rerun",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        parent = conn.execute(
            text("SELECT id, task_id, kind FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().first()
        if parent is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Parent run not found.")

        dto = _create_run_internal(
            conn,
            principal=principal,
            task_id=parent["task_id"],
            plan_id=payload.plan_id,
            plan_digest=payload.plan_digest,
            kind=str(parent["kind"]),
            deadline=payload.deadline,
            parent_run_id=run_id,
            idem_key=idem_key,
            request_id=_req_id(request),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /runs/{run_id}/rerun",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["ETag"] = f'"{dto.revision}"'
    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/runs/{dto.id}"
    return dto


# --- Safe Cancellation & Control Command Foundation ---

@router.post("/runs/{run_id}/commands", status_code=202, response_model=CommandDTO)
def send_run_command(
    run_id: UUID,
    payload: CommandCreateRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CommandDTO | JSONResponse:
    require_capability(principal, "run.control")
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
            route=f"POST /runs/{run_id}/commands",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        rrow = conn.execute(
            text(
                "SELECT id, status, revision, control_epoch FROM zo.runs "
                "WHERE workspace_id = :ws AND id = :rid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().first()
        if rrow is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")
        if int(rrow["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh the run before sending control commands.",
                current_revision=str(rrow["revision"]),
                current_status=str(rrow["status"]),
            )
        if str(rrow["control_epoch"]) != payload.expected_epoch:
            raise ApiProblem(
                status=409,
                code="STALE_EPOCH",
                title="Control epoch changed",
                detail="Refresh the run before sending control commands.",
                current_revision=str(rrow["revision"]),
                current_status=str(rrow["status"]),
            )
        if rrow["status"] in ("completed", "partial", "failed", "blocked", "cancelled", "expired"):
            raise ApiProblem(
                status=409,
                code="INVALID_STATE",
                title="Run already terminal",
                detail="Control commands cannot be issued to a terminal run.",
                current_revision=str(rrow["revision"]),
                current_status=str(rrow["status"]),
            )

        crow = conn.execute(
            text(
                "INSERT INTO zo.control_commands "
                "(workspace_id, run_id, requested_by, command, expected_revision, expected_epoch, payload, status) "
                "VALUES (:ws, :rid, :actor, :cmd, :erev, :eep, CAST(:pl AS jsonb), 'pending') "
                "RETURNING id, workspace_id, created_at, run_id, command, status, "
                "expected_revision, expected_epoch, applied_at, result"
            ),
            {
                "ws": str(principal.workspace_id),
                "rid": str(run_id),
                "actor": str(principal.member_id),
                "cmd": payload.command,
                "erev": expected_rev,
                "eep": int(payload.expected_epoch),
                "pl": json.dumps({"reason": payload.reason} if payload.reason else {}),
            },
        ).mappings().one()

        if payload.command == "cancel":
            conn.execute(
                text(
                    "UPDATE zo.runs SET cancel_requested_at = COALESCE(cancel_requested_at, now()) "
                    "WHERE workspace_id = :ws AND id = :rid"
                ),
                {"ws": str(principal.workspace_id), "rid": str(run_id)},
            )

        emit_run_event(
            conn,
            workspace_id=principal.workspace_id,
            run_id=run_id,
            event_type="command.changed",
            payload={
                "command_id": str(crow["id"]),
                "status": "pending",
                "control_epoch": str(rrow["control_epoch"]),
            },
            actor_id=principal.member_id,
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation=f"run.command.{payload.command}",
            resource_kind="run",
            resource_id=run_id,
            outcome="pending",
            request_id=_req_id(request),
        )

        res_dict = crow["result"] if isinstance(crow["result"], dict) else {}
        dto = CommandDTO(
            id=crow["id"],
            workspace_id=crow["workspace_id"],
            created_at=crow["created_at"],
            run_id=crow["run_id"],
            command=crow["command"],
            status=crow["status"],
            expected_revision=str(crow["expected_revision"]),
            expected_epoch=str(crow["expected_epoch"]),
            applied_at=crow["applied_at"],
            result_code=str(res_dict["code"]) if "code" in res_dict else None,
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /runs/{run_id}/commands",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )

    response.headers["Location"] = f"/api/v1/workspaces/{principal.workspace_id}/runs/{run_id}/commands/{dto.id}"
    return dto


@router.get("/runs/{run_id}/commands/{command_id}", response_model=CommandDTO)
def get_run_command(
    run_id: UUID,
    command_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CommandDTO:
    require_capability(principal, "run.read", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        crow = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, run_id, command, status, "
                "expected_revision, expected_epoch, applied_at, result "
                "FROM zo.control_commands "
                "WHERE workspace_id = :ws AND run_id = :rid AND id = :cid"
            ),
            {"ws": str(principal.workspace_id), "rid": str(run_id), "cid": str(command_id)},
        ).mappings().first()
    if crow is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Command not found", detail="Control command not found.")
    res_dict = crow["result"] if isinstance(crow["result"], dict) else {}
    return CommandDTO(
        id=crow["id"],
        workspace_id=crow["workspace_id"],
        created_at=crow["created_at"],
        run_id=crow["run_id"],
        command=crow["command"],
        status=crow["status"],
        expected_revision=str(crow["expected_revision"]),
        expected_epoch=str(crow["expected_epoch"]),
        applied_at=crow["applied_at"],
        result_code=str(res_dict["code"]) if "code" in res_dict else None,
    )
