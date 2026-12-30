"""B7 Routes: ROI Baselines, Exact Decimal Summary, Usage Ledger & Sanitized Export (#182–187)."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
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
from z_operator.application.operational_completion import compute_roi_summary, default_roi_window
from z_operator.application.reports import generate_report_bytes
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b7 import (
    RoiBaselineCreateRequest,
    RoiBaselineDTO,
    RoiBaselinePatchRequest,
    RoiExportRequest,
    RoiExportResultDTO,
    RoiSummaryDTO,
    UsageRecordDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry
from z_operator.infrastructure.storage import ArtifactStore, get_artifact_store

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["b7-roi-usage"])

TWO_PLACES = Decimal("0.01")


def _req_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", "00000000-0000-0000-0000-000000000000"))


def _fmt_dec(val: Any) -> str:
    return str(Decimal(str(val)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


def _row_to_baseline_dto(row: Any) -> RoiBaselineDTO:
    return RoiBaselineDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        workflow_id=row["workflow_id"],
        workflow_name=row.get("workflow_name"),
        name=str(row["name"]),
        manual_minutes=_fmt_dec(row["manual_minutes"]),
        hourly_rate=_fmt_dec(row["hourly_rate"]) if row["hourly_rate"] is not None else None,
        currency=str(row["currency"]) if row["currency"] is not None else None,
        source=str(row["source"]),
        effective_at=row["effective_at"],
        revision=str(row["revision"]),
        updated_at=row["updated_at"],
    )


@router.get("/roi/baselines", response_model=PageResponse[RoiBaselineDTO])
def list_roi_baselines(
    workflow_id: UUID | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RoiBaselineDTO]:
    require_capability(principal, "roi.read", "roi.write", "audit.read")
    filters = {"workflow_id": str(workflow_id) if workflow_id else None}
    clauses = ["b.workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if workflow_id is not None:
        clauses.append("b.workflow_id = :wfid")
        params["wfid"] = str(workflow_id)
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /roi/baselines",
            filters=filters,
        )
        clauses.append("(b.effective_at, b.id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)
    where = " AND ".join(clauses)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT b.id, b.workspace_id, b.workflow_id, w.name AS workflow_name, b.name, "
                    f"b.manual_minutes, b.hourly_rate, b.currency, b.source, b.effective_at, b.revision, b.updated_at "
                    f"FROM zo.roi_baselines b "
                    f"LEFT JOIN zo.workflows w ON w.workspace_id = b.workspace_id AND w.id = b.workflow_id "
                    f"WHERE {where} ORDER BY b.effective_at DESC, b.id DESC LIMIT :lim"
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
            route="GET /roi/baselines",
            filters=filters,
            created_at=page[-1]["effective_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse(items=[_row_to_baseline_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/roi/baselines", status_code=201, response_model=RoiBaselineDTO)
def create_roi_baseline(
    payload: RoiBaselineCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Any:
    require_capability(principal, "roi.write")
    if (payload.hourly_rate is None) != (payload.currency is None):
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Hourly rate and currency must be paired",
            detail="Provide both hourly_rate and currency, or omit both.",
        )
    canonical = payload.model_dump(mode="json")
    eff_at = payload.effective_at or datetime.now(UTC)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /roi/baselines",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        wf_name: str | None = None
        if payload.workflow_id is not None:
            wf_name = conn.execute(
                text("SELECT name FROM zo.workflows WHERE workspace_id = :ws AND id = :wfid"),
                {"ws": str(principal.workspace_id), "wfid": str(payload.workflow_id)},
            ).scalar_one_or_none()
            if wf_name is None:
                raise ApiProblem(status=404, code="NOT_FOUND", title="Workflow not found", detail="Referenced workflow_id does not exist.")

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.roi_baselines "
                    "(workspace_id, owner_id, workflow_id, name, manual_minutes, hourly_rate, currency, source, revision, effective_at) "
                    "VALUES (:ws, :own, :wfid, :nm, :mm, :hr, :cur, :src, 1, :eff) "
                    "RETURNING id, workspace_id, workflow_id, name, manual_minutes, hourly_rate, currency, source, effective_at, revision, updated_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "wfid": str(payload.workflow_id) if payload.workflow_id else None,
                    "nm": payload.name.strip(),
                    "mm": payload.manual_minutes,
                    "hr": payload.hourly_rate,
                    "cur": payload.currency,
                    "src": payload.source.strip(),
                    "eff": eff_at,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="roi.baseline.create",
            resource_kind="roi_baseline",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
        )
        row_dict = dict(row)
        row_dict["workflow_name"] = wf_name
        dto = _row_to_baseline_dto(row_dict)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /roi/baselines",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/roi/baselines/{baseline_id}", response_model=RoiBaselineDTO)
def update_roi_baseline(
    baseline_id: UUID,
    payload: RoiBaselinePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RoiBaselineDTO:
    require_capability(principal, "roi.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, workflow_id, name, manual_minutes, hourly_rate, currency, source, effective_at, revision "
                    "FROM zo.roi_baselines WHERE workspace_id = :ws AND id = :bid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "bid": str(baseline_id)},
            )
            .mappings()
            .first()
        )
        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Baseline not found", detail="ROI baseline not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Baseline changed",
                detail="Refresh ROI baseline.",
                current_revision=str(cur["revision"]),
            )

        new_hr = payload.hourly_rate if payload.hourly_rate is not None else cur["hourly_rate"]
        new_cur = payload.currency if payload.currency is not None else cur["currency"]
        if (new_hr is None) != (new_cur is None):
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Hourly rate and currency must be paired",
                detail="Provide both hourly_rate and currency, or omit both.",
            )

        row = (
            conn.execute(
                text(
                    "UPDATE zo.roi_baselines SET name = :nm, manual_minutes = :mm, hourly_rate = :hr, currency = :cur, "
                    "source = :src, effective_at = :eff, revision = revision + 1 "
                    "WHERE workspace_id = :ws AND id = :bid "
                    "RETURNING id, workspace_id, workflow_id, name, manual_minutes, hourly_rate, currency, source, effective_at, revision, updated_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "bid": str(baseline_id),
                    "nm": payload.name.strip() if payload.name is not None else cur["name"],
                    "mm": payload.manual_minutes if payload.manual_minutes is not None else cur["manual_minutes"],
                    "hr": new_hr,
                    "cur": new_cur,
                    "src": payload.source.strip() if payload.source is not None else cur["source"],
                    "eff": payload.effective_at if payload.effective_at is not None else cur["effective_at"],
                },
            )
            .mappings()
            .one()
        )
        wf_name = (
            conn.execute(
                text("SELECT name FROM zo.workflows WHERE workspace_id = :ws AND id = :wfid"),
                {"ws": str(principal.workspace_id), "wfid": str(row["workflow_id"])},
            ).scalar_one_or_none()
            if row["workflow_id"] is not None
            else None
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="roi.baseline.update",
            resource_kind="roi_baseline",
            resource_id=baseline_id,
            outcome="success",
            request_id=_req_id(request),
        )
    row_dict = dict(row)
    row_dict["workflow_name"] = wf_name
    dto = _row_to_baseline_dto(row_dict)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


def _parse_optional_window(raw: str | None) -> datetime | None:
    if raw is None or not raw.strip():
        return None
    val = raw.strip()
    if len(val) >= 2 and val[-1].lower() in {"h", "d"} and val[:-1].isdigit():
        qty = int(val[:-1])
        if qty <= 0 or qty > 3650:
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid window", detail="Relative window out of range.")
        from datetime import UTC, timedelta

        return datetime.now(UTC) - (timedelta(hours=qty) if val[-1].lower() == "h" else timedelta(days=qty))
    try:
        from datetime import UTC

        parsed = datetime.fromisoformat(val.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
    except ValueError as exc:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Invalid datetime",
            detail="Query parameter must be an ISO-8601 datetime or relative window (e.g. 24h, 7d, 30d).",
        ) from exc


@router.get("/roi/summary", response_model=RoiSummaryDTO)
def get_roi_summary(
    from_raw: str | None = Query(default=None, alias="from"),
    to_raw: str | None = Query(default=None, alias="to"),
    workflow_id: UUID | None = Query(default=None),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RoiSummaryDTO:
    """Resource-scoped exact Decimal ROI summary (FORCE RLS filters runs to `zo.can_read_run`)."""
    require_capability(principal, "roi.read", "audit.read")
    w_start, w_end = default_roi_window(_parse_optional_window(from_raw), _parse_optional_window(to_raw))
    if w_end <= w_start:
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid window", detail="`to` must be strictly after `from`.")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        summary = compute_roi_summary(
            conn,
            workspace_id=principal.workspace_id,
            window_start=w_start,
            window_end=w_end,
            workflow_id=workflow_id,
            persist_snapshot=False,
        )
    return RoiSummaryDTO(**summary)


@router.get("/usage", response_model=PageResponse[UsageRecordDTO])
def list_usage_records(
    from_raw: str | None = Query(default=None, alias="from"),
    to_raw: str | None = Query(default=None, alias="to"),
    metric: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[UsageRecordDTO]:
    """Resource-scoped usage ledger: members see usage for runs they can read; `audit.read` sees workspace-wide usage."""
    require_capability(principal, "roi.read", "audit.read")
    from_at = _parse_optional_window(from_raw)
    to_at = _parse_optional_window(to_raw)
    filters = {
        "from": from_at.isoformat() if from_at else None,
        "to": to_at.isoformat() if to_at else None,
        "metric": metric,
    }
    can_audit = "audit.read" in principal.capabilities
    clauses = ["u.workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if not can_audit:
        clauses.append("(u.run_id IS NOT NULL AND zo.can_read_run(u.workspace_id, u.run_id))")
    if from_at is not None:
        clauses.append("u.occurred_at >= :fr")
        params["fr"] = from_at
    if to_at is not None:
        clauses.append("u.occurred_at <= :to")
        params["to"] = to_at
    if metric:
        clauses.append("u.metric = :met")
        params["met"] = metric
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /usage",
            filters=filters,
        )
        clauses.append("(u.occurred_at, u.id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)
    where = " AND ".join(clauses)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    f"SELECT u.id, u.workspace_id, u.run_id, u.metric, u.units, u.unit, u.measured, u.occurred_at, u.source "
                    f"FROM zo.usage_events u WHERE {where} ORDER BY u.occurred_at DESC, u.id DESC LIMIT :lim"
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
            route="GET /usage",
            filters=filters,
            created_at=page[-1]["occurred_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    items = [
        UsageRecordDTO(
            id=r["id"],
            workspace_id=r["workspace_id"],
            run_id=r["run_id"],
            metric=str(r["metric"]),
            units=str(Decimal(str(r["units"])).normalize()),
            unit=str(r["unit"]),
            measured=bool(r["measured"]),
            occurred_at=r["occurred_at"],
            source=str(r["source"]),
        )
        for r in page
    ]
    return PageResponse(items=items, next_cursor=next_cur, has_more=has_more)


@router.post("/roi/export", status_code=201, response_model=RoiExportResultDTO)
def export_roi_summary(
    payload: RoiExportRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
    store: ArtifactStore = Depends(get_artifact_store),
) -> Any:
    """Export resource-scoped ROI summary in CSV/JSON/XLSX/PDF with formula-injection neutralization and private artifact storage."""
    require_capability(principal, "roi.read", "audit.read")
    w_start, w_end = default_roi_window(payload.from_at, payload.to_at)
    if w_end <= w_start:
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid window", detail="`to` must be strictly after `from`.")
    canonical = payload.model_dump(mode="json", by_alias=True)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /roi/export",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        summary = compute_roi_summary(
            conn,
            workspace_id=principal.workspace_id,
            window_start=w_start,
            window_end=w_end,
            workflow_id=payload.workflow_id,
            persist_snapshot=True,
        )

        # Build safe tabular rows for report generator (neutralizes CSV/XLSX formula injection automatically)
        summary_values: dict[str, Any] = {
            "window_start": summary["window_start"].isoformat(),
            "window_end": summary["window_end"].isoformat(),
            "completed": summary["completed"],
            "partial": summary["partial"],
            "failed": summary["failed"],
            "eligible_items": summary["eligible_items"],
            "manual_baseline_minutes": summary["manual_baseline_minutes"] or "",
            "human_intervention_minutes": summary["human_intervention_minutes"] or "",
            "time_saved_minutes": summary["time_saved_minutes"] or "",
            "elapsed_minutes": summary["elapsed_minutes"],
            "estimated_labor_value": summary["estimated_labor_value"] or "",
            "currency": summary["currency"] or "",
            "methodology_version": summary["methodology_version"],
            "net_savings_note": summary["net_savings_note"],
        }
        export_fields = [{"key": k, "label": k} for k in summary_values]
        export_rows = [
            {
                "source_key": "roi_summary",
                "values": summary_values,
                "missing_fields": [],
                "verification": "pass",
                "source_ref": {"origin": "workspace_roi", "methodology": summary["methodology_version"]},
            }
        ]
        report_bytes, media_type, ext = generate_report_bytes(
            fmt=payload.format,
            title="Z-Operator Automation ROI Summary",
            fields=export_fields,
            rows=export_rows,
            coverage={
                "observed_count": summary["completed"] + summary["partial"] + summary["failed"],
                "verified_count": summary["completed"],
                "failed_count": summary["failed"],
                "limitations": [summary["net_savings_note"]],
            },
            verification="pass",
        )
        storage_key, size_bytes, digest_bytes = store.put_bytes(principal.workspace_id, report_bytes, ext=ext)
        sha_hex = digest_bytes.hex()
        filename = f"z-operator-roi-summary-{datetime.now(UTC).strftime('%Y%m%dT%H%M%SZ')}.{ext}"

        backend_name = str(getattr(store, "backend_name", "local_fs"))
        art_row = (
            conn.execute(
                text(
                    "INSERT INTO zo.artifacts "
                    "(workspace_id, owner_id, kind, storage_backend, object_key, media_type, bytes, digest, privacy, status) "
                    "VALUES (:ws, :own, 'report', :sb, :ok, :mt, :sz, :dig, 'internal'::zo.privacy_class, 'ready') "
                    "RETURNING id, created_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "own": str(principal.member_id),
                    "sb": backend_name,
                    "ok": storage_key,
                    "mt": media_type,
                    "sz": size_bytes,
                    "dig": digest_bytes,
                },
            )
            .mappings()
            .one()
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="roi.export",
            resource_kind="artifact",
            resource_id=art_row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"format": payload.format, "sha256": sha_hex},
        )
        preview = (
            report_bytes.decode("utf-8", errors="replace")[:500]
            if payload.format in ("csv", "json")
            else f"[{payload.format.upper()} binary artifact: {size_bytes} bytes, sha256={sha_hex[:16]}...]"
        )
        dto = RoiExportResultDTO(
            artifact_id=art_row["id"],
            filename=filename,
            format=payload.format,
            sha256=sha_hex,
            generated_at=art_row["created_at"],
            content_preview=preview,
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /roi/export",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto
