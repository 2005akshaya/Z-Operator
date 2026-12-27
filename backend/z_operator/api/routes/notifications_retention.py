"""B7 Routes: Recipient-Scoped Notifications (#156-160) & Retention / Deletion Jobs (#39-40, #200)."""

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
    require_workspace_member,
    require_workspace_member_csrf,
    save_idempotency,
)
from z_operator.api.errors import ApiProblem
from z_operator.api.security import decode_cursor, encode_cursor, parse_if_match
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b7 import (
    DeletionCreateRequest,
    DeletionJobDTO,
    NotificationChannel,
    NotificationDTO,
    NotificationPreferenceConfigDTO,
    NotificationPreferenceDTO,
    NotificationPreferenceUpdateRequest,
    NotificationReadAllRequest,
    NotificationReadAllResponse,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["b7-notifications-retention"])

_CHANNEL_META: dict[str, tuple[str, bool, str]] = {
    "in_app": ("In-App Inbox", True, "Active for all workspace members."),
    "email": (
        "Email Delivery",
        False,
        "External email delivery is gated until an approved zero-cost SMTP/provider integration is enabled.",
    ),
    "webhook": (
        "Outbound Webhook",
        False,
        "External outbound webhook delivery is gated until separately approved.",
    ),
}


def _req_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", "00000000-0000-0000-0000-000000000000"))


def _row_to_notif_dto(row: Any) -> NotificationDTO:
    data = dict(row["data"]) if isinstance(row["data"], dict) else {}
    return NotificationDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        run_id=row["run_id"],
        exception_id=row["exception_id"],
        kind=str(row["kind"]),
        title=str(row["title"]),
        body=str(row["body"]),
        read_at=row["read_at"],
        data=data,
    )


def _row_to_deletion_dto(row: Any) -> DeletionJobDTO:
    prog = dict(row["progress"]) if isinstance(row["progress"], dict) else {}
    return DeletionJobDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        requester_id=row["requester_id"],
        resource_kind=str(row["resource_kind"]),
        resource_id=row["resource_id"],
        state=row["state"],
        removed_count=int(prog.get("removed_count", 0)),
        reason=str(row["reason"]),
        progress=prog,
        expires_at=row["expires_at"],
        completed_at=row["completed_at"],
        created_at=row["created_at"],
    )


# --- Notifications (§3.8 #156–160) ---


@router.get("/notifications", response_model=PageResponse[NotificationDTO])
def list_notifications(
    unread_only: bool = Query(default=False),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[NotificationDTO]:
    """Recipient-scoped notification inbox (strictly filtered to caller's member_id)."""
    filters = {"unread_only": unread_only}
    clauses = ["workspace_id = :ws", "member_id = :mid"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "mid": str(principal.member_id), "lim": limit + 1}
    if unread_only:
        clauses.append("read_at IS NULL")
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /notifications",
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
                    f"SELECT id, workspace_id, created_at, run_id, exception_id, kind, title, body, read_at, data "
                    f"FROM zo.notifications WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /notifications",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse(items=[_row_to_notif_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/notifications/{notification_id}/read", response_model=NotificationDTO)
def mark_notification_read(
    notification_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Any:
    """Mark a single recipient-owned notification as read (idempotent)."""
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /notifications/{notification_id}/read",
            raw_idem_key=idempotency_key,
            canonical_payload={"notification_id": str(notification_id)},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        row = (
            conn.execute(
                text(
                    "UPDATE zo.notifications SET read_at = COALESCE(read_at, now()) "
                    "WHERE workspace_id = :ws AND id = :nid AND member_id = :mid "
                    "RETURNING id, workspace_id, created_at, run_id, exception_id, kind, title, body, read_at, data"
                ),
                {"ws": str(principal.workspace_id), "nid": str(notification_id), "mid": str(principal.member_id)},
            )
            .mappings()
            .first()
        )
        if row is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Notification not found", detail="Notification does not exist for this member.")
        dto = _row_to_notif_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /notifications/{notification_id}/read",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.post("/notifications/read-all", response_model=NotificationReadAllResponse)
def mark_all_notifications_read(
    payload: NotificationReadAllRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Any:
    """Bulk mark recipient-owned unread notifications up to `through` timestamp as read."""
    through_ts = payload.through or datetime.now(UTC)
    canonical = {"through": through_ts.isoformat()}
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /notifications/read-all",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        res = conn.execute(
            text(
                "UPDATE zo.notifications SET read_at = now() "
                "WHERE workspace_id = :ws AND member_id = :mid AND read_at IS NULL AND created_at <= :th"
            ),
            {"ws": str(principal.workspace_id), "mid": str(principal.member_id), "th": through_ts},
        )
        dto = NotificationReadAllResponse(updated=int(res.rowcount or 0))
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /notifications/read-all",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.get("/notification-preferences", response_model=PageResponse[NotificationPreferenceDTO])
def list_notification_preferences(
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[NotificationPreferenceDTO]:
    """Return member's notification channel preferences, truthfully reporting gated external channels."""
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = (
            conn.execute(
                text(
                    "SELECT channel, enabled, config, revision FROM zo.notification_preferences "
                    "WHERE workspace_id = :ws AND member_id = :mid"
                ),
                {"ws": str(principal.workspace_id), "mid": str(principal.member_id)},
            )
            .mappings()
            .all()
        )
    by_ch = {str(r["channel"]): r for r in rows}
    items: list[NotificationPreferenceDTO] = []
    for ch in ("in_app", "email", "webhook"):
        label, available, note = _CHANNEL_META[ch]
        r = by_ch.get(ch)
        cfg_dict = dict(r["config"]) if (r and isinstance(r["config"], dict)) else {}
        ch_lit: NotificationChannel = ch
        items.append(
            NotificationPreferenceDTO(
                channel=ch_lit,
                label=label,
                enabled=bool(r["enabled"]) if r is not None else (ch == "in_app"),
                available=available,
                availability_note=note,
                config=NotificationPreferenceConfigDTO(
                    frequency=cfg_dict.get("frequency", "instant"),
                    target_label=cfg_dict.get("target_label"),
                ),
                revision=str(r["revision"]) if r is not None else "1",
            )
        )
    return PageResponse(items=items, next_cursor=None, has_more=False)


@router.put("/notification-preferences/{channel}", response_model=NotificationPreferenceDTO)
def update_notification_preference(
    channel: NotificationChannel,
    payload: NotificationPreferenceUpdateRequest,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> NotificationPreferenceDTO:
    """Update member notification channel preference; blocks enabling gated external channels (403)."""
    label, available, note = _CHANNEL_META[channel]
    if payload.enabled and not available:
        raise ApiProblem(
            status=403,
            code="CHANNEL_UNAVAILABLE",
            title="External notification channel unavailable",
            detail=note,
        )

    expected_rev = parse_if_match(if_match) if if_match is not None else None
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = (
            conn.execute(
                text(
                    "SELECT id, revision FROM zo.notification_preferences "
                    "WHERE workspace_id = :ws AND member_id = :mid AND channel = :ch FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "mid": str(principal.member_id), "ch": channel},
            )
            .mappings()
            .first()
        )
        cfg_json = json.dumps(payload.config.model_dump(mode="json"))
        if cur is None:
            if expected_rev is not None and expected_rev != 1:
                raise ApiProblem(status=409, code="STALE_REVISION", title="Preference changed", detail="Refresh preferences.", current_revision="1")
            row = (
                conn.execute(
                    text(
                        "INSERT INTO zo.notification_preferences (workspace_id, member_id, channel, enabled, config, revision) "
                        "VALUES (:ws, :mid, :ch, :en, CAST(:cfg AS jsonb), 1) "
                        "RETURNING enabled, config, revision"
                    ),
                    {"ws": str(principal.workspace_id), "mid": str(principal.member_id), "ch": channel, "en": payload.enabled, "cfg": cfg_json},
                )
                .mappings()
                .one()
            )
        else:
            if expected_rev is not None and int(cur["revision"]) != expected_rev:
                raise ApiProblem(
                    status=409,
                    code="STALE_REVISION",
                    title="Preference changed",
                    detail="Refresh preferences.",
                    current_revision=str(cur["revision"]),
                )
            row = (
                conn.execute(
                    text(
                        "UPDATE zo.notification_preferences SET enabled = :en, config = CAST(:cfg AS jsonb), revision = revision + 1 "
                        "WHERE workspace_id = :ws AND id = :pid RETURNING enabled, config, revision"
                    ),
                    {"ws": str(principal.workspace_id), "pid": str(cur["id"]), "en": payload.enabled, "cfg": cfg_json},
                )
                .mappings()
                .one()
            )
    rev_str = str(row["revision"])
    response.headers["ETag"] = f'"{rev_str}"'
    return NotificationPreferenceDTO(
        channel=channel,
        label=label,
        enabled=bool(row["enabled"]),
        available=available,
        availability_note=note,
        config=payload.config,
        revision=rev_str,
    )


# --- Retention & Deletions (§3.2 #39–40, #200) ---


@router.get("/deletions", response_model=PageResponse[DeletionJobDTO])
def list_deletion_jobs(
    state: str | None = Query(default=None),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DeletionJobDTO]:
    """List deletion jobs: `retention.manage` sees workspace jobs; active members see ONLY their own requests."""
    can_manage = "retention.manage" in principal.capabilities
    filters = {"state": state}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if not can_manage:
        clauses.append("requester_id = :mid")
        params["mid"] = str(principal.member_id)
    if state:
        clauses.append("state = :st")
        params["st"] = state
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /deletions",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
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
                    f"SELECT id, workspace_id, requester_id, resource_kind, resource_id, reason, state, progress, "
                    f"expires_at, completed_at, created_at FROM zo.deletion_jobs "
                    f"WHERE {where} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /deletions",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse(items=[_row_to_deletion_dto(r) for r in page], next_cursor=next_cur, has_more=has_more)


@router.post("/deletions", status_code=202, response_model=DeletionJobDTO)
def create_deletion_job(
    payload: DeletionCreateRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Any:
    """Request retention erasure: requires `retention.manage` or ownership of the target resource."""
    can_manage = "retention.manage" in principal.capabilities
    canonical = payload.model_dump(mode="json")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /deletions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        # Enforce authorization: non-retention.manage members may ONLY delete their own explicitly owned resources
        if not can_manage:
            if payload.resource_kind == "discovery_signals" and payload.resource_id is None:
                pass  # Own member's discovery signals
            elif payload.resource_id is None:
                raise ApiProblem(
                    status=403,
                    code="FORBIDDEN",
                    title="Retention management capability required",
                    detail="Workspace-wide retention sweeps require retention.manage capability.",
                )
            else:
                owner_ok = False
                if payload.resource_kind == "artifact":
                    own = conn.execute(
                        text("SELECT owner_id FROM zo.artifacts WHERE workspace_id = :ws AND id = :rid"),
                        {"ws": str(principal.workspace_id), "rid": str(payload.resource_id)},
                    ).scalar_one_or_none()
                    owner_ok = own is not None and UUID(str(own)) == principal.member_id
                elif payload.resource_kind == "voice_transcript":
                    own = conn.execute(
                        text("SELECT owner_id FROM zo.voice_transcripts WHERE workspace_id = :ws AND id = :rid"),
                        {"ws": str(principal.workspace_id), "rid": str(payload.resource_id)},
                    ).scalar_one_or_none()
                    owner_ok = own is not None and UUID(str(own)) == principal.member_id
                elif payload.resource_kind == "recording":
                    own = conn.execute(
                        text("SELECT owner_id FROM zo.recordings WHERE workspace_id = :ws AND id = :rid"),
                        {"ws": str(principal.workspace_id), "rid": str(payload.resource_id)},
                    ).scalar_one_or_none()
                    owner_ok = own is not None and UUID(str(own)) == principal.member_id
                if not owner_ok:
                    raise ApiProblem(
                        status=403,
                        code="FORBIDDEN",
                        title="Not resource owner",
                        detail="Only the resource owner or a member with retention.manage can request deletion.",
                    )

        row = (
            conn.execute(
                text(
                    "INSERT INTO zo.deletion_jobs "
                    "(workspace_id, requester_id, resource_kind, resource_id, reason, state, progress) "
                    "VALUES (:ws, :req, :rk, :rid, :rsn, 'pending', CAST(:pg AS jsonb)) "
                    "RETURNING id, workspace_id, requester_id, resource_kind, resource_id, reason, state, progress, "
                    "expires_at, completed_at, created_at"
                ),
                {
                    "ws": str(principal.workspace_id),
                    "req": str(principal.member_id),
                    "rk": payload.resource_kind,
                    "rid": str(payload.resource_id) if payload.resource_id else None,
                    "rsn": payload.reason.strip(),
                    "pg": json.dumps({"removed_count": 0, "queued": True}),
                },
            )
            .mappings()
            .one()
        )
        del_id = UUID(str(row["id"]))

        # Enqueue durable worker job for retry-safe cleanup
        deadline_dt = datetime.now(UTC) + timedelta(minutes=30)
        conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, dedupe_key, payload, due_at, deadline, status, max_attempts) "
                "VALUES (:ws, 'deletion.execute', :dk, CAST(:pl AS jsonb), now(), :dl, 'queued', 3)"
            ),
            {
                "ws": str(principal.workspace_id),
                "dk": f"deletion-execute:{del_id}",
                "pl": json.dumps({"deletion_job_id": str(del_id), "resource_kind": payload.resource_kind}),
                "dl": deadline_dt,
            },
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="retention.deletion.requested",
            resource_kind=payload.resource_kind,
            resource_id=payload.resource_id or del_id,
            outcome="success",
            request_id=_req_id(request),
            details={"deletion_job_id": str(del_id)},
        )
        dto = _row_to_deletion_dto(row)
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /deletions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.get("/deletions/{deletion_id}", response_model=DeletionJobDTO)
def get_deletion_job(
    deletion_id: UUID,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> DeletionJobDTO:
    """Get deletion job status: `retention.manage` or original requester only."""
    can_manage = "retention.manage" in principal.capabilities
    where = "workspace_id = :ws AND id = :did"
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "did": str(deletion_id)}
    if not can_manage:
        where += " AND requester_id = :mid"
        params["mid"] = str(principal.member_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = (
            conn.execute(
                text(
                    f"SELECT id, workspace_id, requester_id, resource_kind, resource_id, reason, state, progress, "
                    f"expires_at, completed_at, created_at FROM zo.deletion_jobs WHERE {where}"
                ),
                params,
            )
            .mappings()
            .first()
        )
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Deletion job not found", detail="Deletion job does not exist or is not accessible.")
    return _row_to_deletion_dto(row)
