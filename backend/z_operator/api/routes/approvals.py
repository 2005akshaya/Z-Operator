"""B4 Human Approval Inbox & Exact-Scope Approval Decisions (§3.4)."""
from __future__ import annotations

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
from z_operator.application.guarded_execution import (
    decide_approval_request,
    mint_action_grant_for_approval,
)
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b4 import (
    ApprovalDecisionCreateRequest,
    ApprovalDecisionDTO,
    ApprovalRequestDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/approvals", tags=["approvals"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_approval_dto(r: Any) -> ApprovalRequestDTO:
    constraints = r["constraints"] if isinstance(r["constraints"], dict) else {}
    return ApprovalRequestDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        proposal_id=r["proposal_id"],
        decision_id=r["decision_id"],
        run_id=r["run_id"],
        requested_by=r["requested_by"],
        assigned_reviewer=r["assigned_reviewer"],
        digest=bytes(r["digest"]).hex(),
        diff=dict(r["diff"]) if isinstance(r["diff"], dict) else {},
        status=r["status"],
        expires_at=r["expires_at"],
        separate_reviewer=bool(constraints.get("separate_reviewer", True)),
        action_kind=str(r["action_kind"]) if r["action_kind"] else None,
        target=dict(r["target"]) if isinstance(r["target"], dict) else {},
    )


@router.get("", response_model=PageResponse[ApprovalRequestDTO])
def list_approvals(
    status: str | None = Query(default=None),
    run_id: UUID | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ApprovalRequestDTO]:
    require_capability(principal, "approval.read", "approval.decide", "audit.read")
    filters = {"status": status, "run_id": str(run_id) if run_id else None}
    clauses = ["ar.workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if status is not None:
        if status == "history":
            clauses.append("ar.status IN ('approved', 'rejected', 'expired', 'revoked', 'consumed')")
        else:
            clauses.append("ar.status = :st")
            params["st"] = status
    if run_id is not None:
        clauses.append("ap.run_id = :rid")
        params["rid"] = str(run_id)
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /approvals",
            filters=filters,
        )
        clauses.append("(ar.created_at, ar.id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                f"SELECT ar.id, ar.workspace_id, ar.created_at, ar.updated_at, ar.revision, "
                f"ar.proposal_id, ar.decision_id, ar.requested_by, ar.assigned_reviewer, "
                f"ar.digest, ar.diff, ar.status, ar.expires_at, "
                f"ap.run_id, ap.action_kind, ap.target, pd.constraints "
                f"FROM zo.approval_requests ar "
                f"JOIN zo.action_proposals ap ON ap.workspace_id = ar.workspace_id AND ap.id = ar.proposal_id "
                f"JOIN zo.policy_decisions pd ON pd.workspace_id = ar.workspace_id AND pd.id = ar.decision_id "
                f"WHERE {' AND '.join(clauses)} "
                f"ORDER BY ar.created_at DESC, ar.id DESC LIMIT :lim"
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
            route="GET /approvals",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ApprovalRequestDTO](
        items=[_row_to_approval_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@router.get("/{approval_id}", response_model=ApprovalRequestDTO)
def get_approval(
    approval_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ApprovalRequestDTO:
    require_capability(principal, "approval.read", "approval.decide", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT ar.id, ar.workspace_id, ar.created_at, ar.updated_at, ar.revision, "
                "ar.proposal_id, ar.decision_id, ar.requested_by, ar.assigned_reviewer, "
                "ar.digest, ar.diff, ar.status, ar.expires_at, "
                "ap.run_id, ap.action_kind, ap.target, pd.constraints "
                "FROM zo.approval_requests ar "
                "JOIN zo.action_proposals ap ON ap.workspace_id = ar.workspace_id AND ap.id = ar.proposal_id "
                "JOIN zo.policy_decisions pd ON pd.workspace_id = ar.workspace_id AND pd.id = ar.decision_id "
                "WHERE ar.workspace_id = :ws AND ar.id = :aid"
            ),
            {"ws": str(principal.workspace_id), "aid": str(approval_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Approval not found", detail="Approval request not found.")
    dto = _row_to_approval_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/{approval_id}/decisions", status_code=201, response_model=ApprovalDecisionDTO)
def post_approval_decision(
    approval_id: UUID,
    payload: ApprovalDecisionCreateRequest,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ApprovalDecisionDTO | JSONResponse:
    require_capability(principal, "approval.decide")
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
            route=f"POST /approvals/{approval_id}/decisions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        dec_id, _, new_status, run_id_for_event = decide_approval_request(
            conn,
            workspace_id=principal.workspace_id,
            approval_id=approval_id,
            reviewer_id=principal.member_id,
            decision=payload.decision,
            digest_hex=payload.digest,
            expected_revision=expected_rev,
            reason=payload.reason,
        )
        created_at = conn.execute(
            text("SELECT created_at FROM zo.approval_decisions WHERE workspace_id = :ws AND id = :id"),
            {"ws": str(principal.workspace_id), "id": str(dec_id)},
        ).scalar_one()

    grant_id: UUID | None = None
    with db.worker_tx(workspace_id=principal.workspace_id) as wconn:
        if payload.decision == "approve":
            grant_id = mint_action_grant_for_approval(
                wconn,
                workspace_id=principal.workspace_id,
                approval_id=approval_id,
            )
        emit_run_event(
            wconn,
            workspace_id=principal.workspace_id,
            run_id=run_id_for_event,
            event_type="approval.decided",
            actor_id=principal.member_id,
            payload={
                "approval_id": str(approval_id),
                "decision": payload.decision,
                "grant_id": str(grant_id) if grant_id else None,
            },
        )

    dto = ApprovalDecisionDTO(
        id=dec_id,
        workspace_id=principal.workspace_id,
        created_at=created_at,
        request_id=approval_id,
        reviewer_id=principal.member_id,
        decision=payload.decision,
        digest=payload.digest.lower(),
        reason=payload.reason,
        grant_id=grant_id,
        status=new_status,  # type: ignore[arg-type]
    )
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn2:
        record_audit_event(
            conn2,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation=f"approval.{payload.decision}",
            resource_kind="approval_request",
            resource_id=approval_id,
            outcome="success",
            request_id=_req_id(request),
            details={"decision_id": str(dec_id), "grant_id": str(grant_id) if grant_id else None},
        )
        save_idempotency(
            conn2,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /approvals/{approval_id}/decisions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto
