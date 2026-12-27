"""B5 Teach-by-Correction & Reusable Site-Scoped Skills (§3.9)."""

from __future__ import annotations

import json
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
from z_operator.api.security import (
    canonical_json_sha256,
    decode_cursor,
    decode_int_cursor,
    encode_cursor,
    encode_int_cursor,
    parse_if_match,
)
from z_operator.application.workflow_reuse import require_active_consent
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b5 import (
    CorrectionCreateRequest,
    CorrectionDTO,
    CorrectionPatchRequest,
    SkillCreateRequest,
    SkillDTO,
    SkillPatchRequest,
    SkillVersionApproveRequest,
    SkillVersionCreateRequest,
    SkillVersionDTO,
    SkillVersionTestRequest,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["corrections-skills"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_correction_dto(r: Any) -> CorrectionDTO:
    return CorrectionDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        run_id=r["run_id"],
        step_id=r["step_id"],
        member_id=r["member_id"],
        consent_id=r["consent_id"],
        correction=dict(r["correction"]) if isinstance(r["correction"], dict) else {},
        status=r["status"],
    )


def _row_to_skill_dto(r: Any) -> SkillDTO:
    return SkillDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        owner_id=r["owner_id"],
        site_id=r["site_id"],
        name=str(r["name"]),
        status=r["status"],
    )


def _row_to_skill_version_dto(r: Any) -> SkillVersionDTO:
    return SkillVersionDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        skill_id=r["skill_id"],
        correction_id=r["correction_id"],
        version=int(r["version"]),
        matcher=dict(r["matcher"]) if isinstance(r["matcher"], dict) else {},
        rules=dict(r["rules"]) if isinstance(r["rules"], dict) else {},
        tests=dict(r["tests"]) if isinstance(r["tests"], dict) else {},
        digest=bytes(r["digest"]).hex(),
        status=r["status"],
        approved_by=r["approved_by"],
        approved_at=r["approved_at"],
    )


# ==============================================================================
# 1. Teach-by-Correction (3 endpoints)
# ==============================================================================


@router.get("/corrections", response_model=PageResponse[CorrectionDTO])
def list_corrections(
    run_id: UUID | None = Query(default=None),
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[CorrectionDTO]:
    require_capability(principal, "correction.read", "correction.create", "skill.manage", "audit.read")
    filters = {"run_id": str(run_id) if run_id else None, "status": status}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if run_id is not None:
        clauses.append("run_id = :rid")
        params["rid"] = str(run_id)
    if status is not None:
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /corrections",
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
                    f"SELECT id, workspace_id, created_at, updated_at, revision, run_id, step_id, "
                    f"member_id, consent_id, correction, status "
                    f"FROM zo.corrections WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /corrections",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[CorrectionDTO](items=[_row_to_correction_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/corrections", status_code=201, response_model=CorrectionDTO)
def create_correction(
    payload: CorrectionCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CorrectionDTO | JSONResponse:
    """Record a scoped correction (clearly separating one-time vs reusable corrections)."""
    require_capability(principal, "correction.create")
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
            route="POST /corrections",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        require_active_consent(
            conn,
            workspace_id=principal.workspace_id,
            member_id=principal.member_id,
            kind="correction",
            consent_id=payload.consent_id,
        )

        run_ok = conn.execute(
            text("SELECT id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(payload.run_id)},
        ).first()
        if run_ok is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Referenced run not found.")

        if payload.step_id is not None:
            step_ok = conn.execute(
                text("SELECT id FROM zo.run_steps WHERE workspace_id = :ws AND id = :sid AND run_id = :rid"),
                {"ws": str(principal.workspace_id), "sid": str(payload.step_id), "rid": str(payload.run_id)},
            ).first()
            if step_ok is None:
                raise ApiProblem(status=404, code="NOT_FOUND", title="Step not found", detail="Step does not belong to the referenced run.")

        corr_body = dict(payload.correction)
        corr_body["scope_mode"] = "reusable_candidate" if payload.reusable else "one_time"
        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.corrections "
                    "(workspace_id, run_id, step_id, member_id, consent_id, correction, status, revision) "
                    "VALUES (:ws, :rid, :sid, :mid, :cid, CAST(:corr AS jsonb), 'proposed', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, run_id, step_id, "
                    "member_id, consent_id, correction, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "rid": str(payload.run_id),
                    "sid": str(payload.step_id) if payload.step_id else None,
                    "mid": str(principal.member_id),
                    "cid": str(payload.consent_id),
                    "corr": json.dumps(corr_body),
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="correction.create",
            resource_kind="correction",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"scope_mode": corr_body["scope_mode"]},
        )
        dto = _row_to_correction_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /corrections",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/corrections/{correction_id}", response_model=CorrectionDTO)
def patch_correction(
    correction_id: UUID,
    payload: CorrectionPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> CorrectionDTO:
    """Transition correction status (enforce ownership on withdrawal and valid transitions)."""
    require_capability(principal, "correction.create", "skill.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text("SELECT id, member_id, status, revision FROM zo.corrections WHERE workspace_id = :ws AND id = :cid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "cid": str(correction_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Correction not found", detail="Correction not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409, code="STALE_REVISION", title="Correction changed", detail="Refresh correction.", current_revision=str(cur["revision"])
            )

        if payload.status == "withdrawn" and str(cur["member_id"]) != str(principal.member_id) and "workspace.manage" not in principal.capabilities:
            raise ApiProblem(status=403, code="FORBIDDEN", title="Ownership required", detail="Only the correction author or admin can withdraw it.")
        if cur["status"] == "withdrawn" and payload.status != "withdrawn":
            raise ApiProblem(
                status=409, code="CORRECTION_WITHDRAWN", title="Correction withdrawn", detail="Withdrawn corrections cannot be reactivated."
            )

        row = (
            conn.execute(
                text(
                    "UPDATE zo.corrections SET status = :st, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :cid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, run_id, step_id, "
                    "member_id, consent_id, correction, status"
                ),
                {"ws": str(principal.workspace_id), "cid": str(correction_id), "st": payload.status},
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation=f"correction.{payload.status}",
            resource_kind="correction",
            resource_id=correction_id,
            outcome="success",
            request_id=_req_id(request),
            details={"reason": payload.reason},
        )
    dto = _row_to_correction_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


# ==============================================================================
# 2. Skills & Immutable Tested-Only Approved Versions (7 endpoints)
# ==============================================================================


@router.get("/skills", response_model=PageResponse[SkillDTO])
def list_skills(
    site_id: UUID | None = Query(default=None),
    status: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[SkillDTO]:
    require_capability(principal, "skill.manage", "workflow.read", "audit.read")
    filters = {"site_id": str(site_id) if site_id else None, "status": status}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if site_id is not None:
        clauses.append("site_id = :sid")
        params["sid"] = str(site_id)
    if status is not None:
        clauses.append("status = :st")
        params["st"] = status
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /skills",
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
                    f"SELECT id, workspace_id, created_at, updated_at, revision, owner_id, site_id, name, status "
                    f"FROM zo.skills WHERE {' AND '.join(clauses)} ORDER BY updated_at DESC, id DESC LIMIT :lim"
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
            route="GET /skills",
            filters=filters,
            created_at=page[-1]["updated_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[SkillDTO](items=[_row_to_skill_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/skills", status_code=201, response_model=SkillDTO)
def create_skill(
    payload: SkillCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SkillDTO | JSONResponse:
    """Create a reusable skill scoped strictly to an enabled site_scope."""
    require_capability(principal, "skill.manage")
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
            route="POST /skills",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        site_ok = conn.execute(
            text("SELECT id FROM zo.site_scopes WHERE workspace_id = :ws AND id = :sid AND enabled = true"),
            {"ws": str(principal.workspace_id), "sid": str(payload.site_id)},
        ).first()
        if site_ok is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Site scope not found", detail="Skills must bind to an enabled site scope.")

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.skills (workspace_id, owner_id, site_id, name, status, revision) "
                    "VALUES (:ws, :own, :sid, :nm, 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, site_id, name, status"
                ),
                {"ws": str(principal.workspace_id), "own": str(principal.member_id), "sid": str(payload.site_id), "nm": payload.name.strip()},
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="skill.create",
            resource_kind="skill",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"site_id": str(payload.site_id)},
        )
        dto = _row_to_skill_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /skills",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/skills/{skill_id}", response_model=SkillDTO)
def patch_skill(
    skill_id: UUID,
    payload: SkillPatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SkillDTO:
    """Update skill name or disable/archive a skill (immediately blocks runtime use)."""
    require_capability(principal, "skill.manage")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text("SELECT id, name, status, revision FROM zo.skills WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "sid": str(skill_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Skill not found", detail="Skill not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(status=409, code="STALE_REVISION", title="Skill changed", detail="Refresh skill.", current_revision=str(cur["revision"]))

        row = (
            conn.execute(
                text(
                    "UPDATE zo.skills SET name = :nm, status = :st, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :sid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, owner_id, site_id, name, status"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "sid": str(skill_id),
                    "nm": (payload.name if payload.name is not None else cur["name"]).strip(),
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
            operation="skill.update",
            resource_kind="skill",
            resource_id=skill_id,
            outcome="success",
            request_id=_req_id(request),
            details={"status": row["status"]},
        )
    dto = _row_to_skill_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.get("/skills/{skill_id}/versions", response_model=PageResponse[SkillVersionDTO])
def list_skill_versions(
    skill_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[SkillVersionDTO]:
    require_capability(principal, "skill.manage", "workflow.read", "audit.read")
    filters = {"skill_id": str(skill_id)}
    clauses = ["workspace_id = :ws", "skill_id = :sid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "sid": str(skill_id), "lim": limit + 1}
    if cursor is not None:
        cur_ver, cur_id = decode_int_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /skills/{skill_id}/versions",
            filters=filters,
        )
        clauses.append("(version, id) < (:cur_ver, CAST(:cur_id AS uuid))")
        params["cur_ver"] = cur_ver
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, created_at, updated_at, revision, skill_id, correction_id, "
                    f"version, matcher, rules, tests, digest, status, approved_by, approved_at "
                    f"FROM zo.skill_versions WHERE {' AND '.join(clauses)} "
                    f"ORDER BY version DESC, id DESC LIMIT :lim"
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
            route=f"GET /skills/{skill_id}/versions",
            filters=filters,
            sort_int=int(page[-1]["version"]),
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[SkillVersionDTO](items=[_row_to_skill_version_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/skills/{skill_id}/versions", status_code=201, response_model=SkillVersionDTO)
def create_skill_version(
    skill_id: UUID,
    payload: SkillVersionCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SkillVersionDTO | JSONResponse:
    """Create a draft skill version scoped to the skill's approved site and matcher."""
    require_capability(principal, "skill.manage")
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
            route=f"POST /skills/{skill_id}/versions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        sk = (
            conn.execute(
                text("SELECT id, site_id FROM zo.skills WHERE workspace_id = :ws AND id = :sid FOR UPDATE"),
                {"ws": str(principal.workspace_id), "sid": str(skill_id)},
            )
            .mappings()
            .first()
        )
        if sk is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Skill not found", detail="Skill not found.")

        if payload.correction_id is not None:
            corr = (
                conn.execute(
                    text("SELECT id, status, correction FROM zo.corrections WHERE workspace_id = :ws AND id = :cid"),
                    {"ws": str(principal.workspace_id), "cid": str(payload.correction_id)},
                )
                .mappings()
                .first()
            )
            if corr is None:
                raise ApiProblem(status=404, code="NOT_FOUND", title="Correction not found", detail="Referenced correction not found.")
            if corr["status"] == "withdrawn":
                raise ApiProblem(
                    status=409, code="CORRECTION_WITHDRAWN", title="Correction withdrawn", detail="Cannot build a skill from a withdrawn correction."
                )
            corr_json = dict(corr["correction"]) if isinstance(corr["correction"], dict) else {}
            if corr_json.get("scope_mode") != "reusable_candidate":
                raise ApiProblem(
                    status=409,
                    code="ONE_TIME_CORRECTION",
                    title="One-time correction cannot create reusable skill",
                    detail="Only corrections marked reusable=true can be promoted to reusable skill versions.",
                )

        max_ver = int(
            conn.execute(
                text("SELECT COALESCE(MAX(version), 0) FROM zo.skill_versions WHERE workspace_id = :ws AND skill_id = :sid"),
                {"ws": str(principal.workspace_id), "sid": str(skill_id)},
            ).scalar_one()
        )
        digest = canonical_json_sha256({"skill_id": str(skill_id), "site_id": str(sk["site_id"]), "matcher": payload.matcher, "rules": payload.rules})
        init_tests = dict(payload.tests)
        init_tests["passed"] = False  # Approval ALWAYS requires running POST .../test first

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.skill_versions "
                    "(workspace_id, skill_id, correction_id, version, matcher, rules, tests, digest, status, revision) "
                    "VALUES (:ws, :sid, :cid, :ver, CAST(:mat AS jsonb), CAST(:rul AS jsonb), CAST(:tst AS jsonb), :dig, 'draft', 1) "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, skill_id, correction_id, "
                    "version, matcher, rules, tests, digest, status, approved_by, approved_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "sid": str(skill_id),
                    "cid": str(payload.correction_id) if payload.correction_id else None,
                    "ver": max_ver + 1,
                    "mat": json.dumps(payload.matcher),
                    "rul": json.dumps(payload.rules),
                    "tst": json.dumps(init_tests),
                    "dig": digest,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="skill_version.create",
            resource_kind="skill_version",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"digest": digest.hex()},
        )
        dto = _row_to_skill_version_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /skills/{skill_id}/versions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/skills/{skill_id}/versions/{version_id}/test", response_model=SkillVersionDTO)
def test_skill_version(
    skill_id: UUID,
    version_id: UUID,
    payload: SkillVersionTestRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SkillVersionDTO | JSONResponse:
    """Run deterministic read-only synthetic tests on a draft skill version before approval."""
    require_capability(principal, "skill.manage")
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
            route=f"POST /skills/{skill_id}/versions/{version_id}/test",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = (
            conn.execute(
                text(
                    "SELECT id, matcher, rules, status, revision "
                    "FROM zo.skill_versions WHERE workspace_id = :ws AND skill_id = :sid AND id = :vid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "sid": str(skill_id), "vid": str(version_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Skill version not found", detail="Skill version not found.")
        if cur["status"] != "draft":
            raise ApiProblem(
                status=409, code="VERSION_IMMUTABLE", title="Approved version immutable", detail="Only draft skill versions can be re-tested."
            )
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Skill version changed",
                detail="Refresh skill version.",
                current_revision=str(cur["revision"]),
            )

        matcher = dict(cur["matcher"]) if isinstance(cur["matcher"], dict) else {}
        rules = dict(cur["rules"]) if isinstance(cur["rules"], dict) else {}
        fixtures = payload.fixtures or [{"label": matcher.get("label") or matcher.get("field_label") or "default"}]
        target_label = str(matcher.get("label") or matcher.get("field_label") or "").strip().lower()

        case_results: list[dict[str, Any]] = []
        all_passed = bool(matcher) and bool(rules)
        for idx, fx in enumerate(fixtures):
            fx_label = str(fx.get("label", "")).strip().lower()
            matched = (not target_label) or (target_label in fx_label) or (fx_label == target_label)
            case_results.append({"case": idx + 1, "matched": matched, "read_only": True})
            if not matched:
                all_passed = False

        tests_obj = {
            "passed": all_passed,
            "mode": "synthetic_read_only",
            "tested_at": datetime.now(UTC).isoformat(),
            "cases": case_results,
        }
        row = (
            conn.execute(
                text(
                    "UPDATE zo.skill_versions SET tests = CAST(:tst AS jsonb), revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :vid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, skill_id, correction_id, "
                    "version, matcher, rules, tests, digest, status, approved_by, approved_at"
                ),
                {"ws": str(principal.workspace_id), "vid": str(version_id), "tst": json.dumps(tests_obj)},
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="skill_version.test",
            resource_kind="skill_version",
            resource_id=version_id,
            outcome="success",
            request_id=_req_id(request),
            details={"passed": all_passed},
        )
        dto = _row_to_skill_version_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /skills/{skill_id}/versions/{version_id}/test",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.post("/skills/{skill_id}/versions/{version_id}/approve", response_model=SkillVersionDTO)
def approve_skill_version(
    skill_id: UUID,
    version_id: UUID,
    payload: SkillVersionApproveRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> SkillVersionDTO | JSONResponse:
    """Approve a tested draft skill version matching exact canonical digest (immutable once approved)."""
    require_capability(principal, "skill.manage")
    require_capability(principal, "approval.decide", "workflow.publish")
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
            route=f"POST /skills/{skill_id}/versions/{version_id}/approve",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        cur = (
            conn.execute(
                text(
                    "SELECT id, correction_id, tests, digest, status, revision "
                    "FROM zo.skill_versions WHERE workspace_id = :ws AND skill_id = :sid AND id = :vid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "sid": str(skill_id), "vid": str(version_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Skill version not found", detail="Skill version not found.")
        if cur["status"] != "draft":
            raise ApiProblem(
                status=409, code="VERSION_IMMUTABLE", title="Already approved or retired", detail="Only draft skill versions can be approved."
            )
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Skill version changed",
                detail="Refresh skill version.",
                current_revision=str(cur["revision"]),
            )

        tests_obj = dict(cur["tests"]) if isinstance(cur["tests"], dict) else {}
        if tests_obj.get("passed") is not True:
            raise ApiProblem(
                status=409,
                code="TESTS_REQUIRED",
                title="Read-only synthetic tests required before approval",
                detail="Run POST /skills/{id}/versions/{vid}/test and pass before approving.",
            )
        if bytes(cur["digest"]).hex() != payload.digest.lower():
            raise ApiProblem(
                status=409,
                code="APPROVAL_DIGEST_MISMATCH",
                title="Skill version digest mismatch",
                detail="Submitted digest does not match the canonical skill version digest.",
            )

        if cur["correction_id"] is not None:
            corr = (
                conn.execute(
                    text("SELECT status, member_id FROM zo.corrections WHERE workspace_id = :ws AND id = :cid"),
                    {"ws": str(principal.workspace_id), "cid": str(cur["correction_id"])},
                )
                .mappings()
                .first()
            )
            if corr is None or corr["status"] == "withdrawn":
                raise ApiProblem(
                    status=409,
                    code="CORRECTION_WITHDRAWN",
                    title="Linked correction withdrawn",
                    detail="Cannot approve a skill whose source correction was withdrawn.",
                )
            require_active_consent(conn, workspace_id=principal.workspace_id, member_id=corr["member_id"], kind="correction")

        row = (
            conn.execute(
                text(
                    "UPDATE zo.skill_versions SET status = 'approved', approved_by = :ab, approved_at = now(), revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :vid "
                    "RETURNING id, workspace_id, created_at, updated_at, revision, skill_id, correction_id, "
                    "version, matcher, rules, tests, digest, status, approved_by, approved_at"
                ),
                {"ws": str(principal.workspace_id), "vid": str(version_id), "ab": str(principal.member_id)},
            )
            .mappings()
            .one()
        )
        conn.execute(
            text("UPDATE zo.skills SET status = 'active', revision = revision + 1 WHERE workspace_id = :ws AND id = :sid AND status = 'draft'"),
            {"ws": str(principal.workspace_id), "sid": str(skill_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="skill_version.approve",
            resource_kind="skill_version",
            resource_id=version_id,
            outcome="success",
            request_id=_req_id(request),
            details={"digest": payload.digest.lower(), "reason": payload.reason},
        )
        dto = _row_to_skill_version_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /skills/{skill_id}/versions/{version_id}/approve",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto
