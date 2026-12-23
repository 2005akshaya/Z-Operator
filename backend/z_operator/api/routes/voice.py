"""B3 Multilingual Voice Transcription routes with explicit consent, confirmation & erasure (§3.3)."""
from __future__ import annotations

import json
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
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
from z_operator.api.security import parse_if_match
from z_operator.application.voice import SUPPORTED_LOCALES
from z_operator.contracts.b2 import AcceptedOperationDTO
from z_operator.contracts.b3 import VoiceDTO, VoicePatchRequest, VoiceTranscriptionCreateRequest
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry
from z_operator.infrastructure.storage import get_artifact_store

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}/voice", tags=["voice"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _row_to_voice_dto(r: dict[str, object]) -> VoiceDTO:
    return VoiceDTO(
        id=r["id"],  # type: ignore[arg-type]
        workspace_id=r["workspace_id"],  # type: ignore[arg-type]
        created_at=r["created_at"],  # type: ignore[arg-type]
        updated_at=r["updated_at"],  # type: ignore[arg-type]
        revision=str(r["revision"]),
        task_id=r["task_id"],  # type: ignore[arg-type]
        locale=str(r["locale"]),
        transcript=str(r["transcript"]) if r["transcript"] is not None else None,
        status=r["status"],  # type: ignore[arg-type]
        model_id=r["model_id"],  # type: ignore[arg-type]
        confirmed_at=r["confirmed_at"],  # type: ignore[arg-type]
    )


@router.post("/transcriptions", status_code=202, response_model=AcceptedOperationDTO)
def create_voice_transcription(
    payload: VoiceTranscriptionCreateRequest,
    request: Request,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "task.write")
    if payload.locale not in SUPPORTED_LOCALES:
        raise ApiProblem(
            status=422,
            code="VALIDATION_FAILED",
            title="Unsupported locale",
            detail=f"Supported voice locales: {', '.join(sorted(SUPPORTED_LOCALES))}.",
        )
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
            route="POST /voice/transcriptions",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        # Verify explicit active, unexpired voice consent owned by caller (and not subsequently withdrawn)
        now_utc = datetime.now(UTC)
        consent = conn.execute(
            text(
                "SELECT id, decision, created_at, expires_at FROM zo.consents "
                "WHERE workspace_id = :ws AND id = :cid AND member_id = :mid AND kind = 'voice'"
            ),
            {"ws": str(principal.workspace_id), "cid": str(payload.consent_id), "mid": str(principal.member_id)},
        ).mappings().first()
        if consent is None or consent["decision"] != "grant":
            raise ApiProblem(
                status=403,
                code="POLICY_DENIED",
                title="Voice consent required",
                detail="An explicit active voice consent grant belonging to the caller is required.",
            )
        if consent["expires_at"] is not None and consent["expires_at"] <= now_utc:
            raise ApiProblem(
                status=403,
                code="POLICY_DENIED",
                title="Voice consent expired",
                detail="Referenced voice consent grant has expired; renew consent before transcribing.",
            )

        latest_voice_consent = conn.execute(
            text(
                "SELECT decision, expires_at FROM zo.consents "
                "WHERE workspace_id = :ws AND member_id = :mid AND kind = 'voice' "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"ws": str(principal.workspace_id), "mid": str(principal.member_id)},
        ).mappings().first()
        if (
            latest_voice_consent is None
            or latest_voice_consent["decision"] != "grant"
            or (latest_voice_consent["expires_at"] is not None and latest_voice_consent["expires_at"] <= now_utc)
        ):
            raise ApiProblem(
                status=403,
                code="POLICY_DENIED",
                title="Voice consent withdrawn or expired",
                detail="Voice transcription is blocked because voice consent was withdrawn or expired.",
            )

        # Verify audio artifact ownership, kind, audio/* media type, status, integrity, and expiration
        art = conn.execute(
            text(
                "SELECT id, owner_id, kind, media_type, status, bytes, digest, expires_at "
                "FROM zo.artifacts WHERE workspace_id = :ws AND id = :aid"
            ),
            {"ws": str(principal.workspace_id), "aid": str(payload.audio_artifact_id)},
        ).mappings().first()
        if art is None or art["status"] == "deleted":
            raise ApiProblem(
                status=404,
                code="NOT_FOUND",
                title="Audio artifact not found",
                detail="Referenced audio artifact does not exist.",
            )
        if art["owner_id"] is not None and str(art["owner_id"]) != str(principal.member_id):
            raise ApiProblem(
                status=403,
                code="FORBIDDEN",
                title="Audio artifact ownership mismatch",
                detail="Voice transcription can only bind audio artifacts owned by the requesting member.",
            )
        if art["status"] != "ready":
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Audio artifact not ready",
                detail="Audio artifact must be in 'ready' status before transcription.",
            )
        if str(art["kind"]) not in ("audio", "voice_audio"):
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Invalid audio artifact kind",
                detail=f"Artifact kind '{art['kind']}' is not a valid voice audio artifact.",
            )
        if not str(art["media_type"] or "").lower().startswith("audio/"):
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Unsupported audio media type",
                detail=f"Artifact media type '{art['media_type']}' must be an audio/* media type.",
            )
        if int(art["bytes"] or 0) <= 0 or art["digest"] is None:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Empty or unverified audio artifact",
                detail="Audio artifact must contain non-empty bytes with a verified digest.",
            )
        if art["expires_at"] is not None and art["expires_at"] <= now_utc:
            raise ApiProblem(
                status=422,
                code="VALIDATION_FAILED",
                title="Audio artifact expired",
                detail="Referenced audio artifact has expired and cannot be transcribed.",
            )

        vt = conn.execute(
            text(
                "INSERT INTO zo.voice_transcripts "
                "(workspace_id, owner_id, task_id, audio_id, locale, status, consent_at, revision) "
                "VALUES (:ws, :own, :tid, :aid, :loc, 'pending', :cat, 1) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "own": str(principal.member_id),
                "tid": str(payload.task_id) if payload.task_id else None,
                "aid": str(payload.audio_artifact_id),
                "loc": payload.locale,
                "cat": consent["created_at"],
            },
        ).mappings().one()
        vt_id: UUID = vt["id"]

        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'voice.transcribe', CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '5 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "pl": json.dumps(
                    {
                        "voice_id": str(vt_id),
                        "result_resource_id": str(vt_id),
                        "requester_id": str(principal.member_id),
                    }
                ),
                "dk": f"voice.transcribe:{vt_id}:{idem_key}",
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="voice.transcribe.request",
            resource_kind="voice_transcript",
            resource_id=vt_id,
            outcome="success",
            request_id=_req_id(request),
            details={"locale": payload.locale},
        )
        dto = AcceptedOperationDTO(
            operation_id=jrow["id"],
            state="queued",
            resource_id=vt_id,
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{jrow['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /voice/transcriptions",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["Location"] = dto.status_url or ""
    return dto


@router.get("/transcriptions/{voice_id}", response_model=VoiceDTO)
def get_voice_transcription(
    voice_id: UUID,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> VoiceDTO:
    require_capability(principal, "task.read", "task.write", "audit.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        row = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, revision, task_id, locale, "
                "transcript, status, model_id, confirmed_at "
                "FROM zo.voice_transcripts WHERE workspace_id = :ws AND id = :vid AND status <> 'deleted'"
            ),
            {"ws": str(principal.workspace_id), "vid": str(voice_id)},
        ).mappings().first()
    if row is None:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Transcript not found", detail="Voice transcription not found.")
    dto = _row_to_voice_dto(dict(row))
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.patch("/transcriptions/{voice_id}", response_model=VoiceDTO)
def patch_voice_transcription(
    voice_id: UUID,
    payload: VoicePatchRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> VoiceDTO:
    """Allow owner to edit and explicitly confirm transcript before populating task goal."""
    require_capability(principal, "task.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text(
                "SELECT id, status, revision FROM zo.voice_transcripts "
                "WHERE workspace_id = :ws AND id = :vid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "vid": str(voice_id)},
        ).mappings().first()
        if cur is None or cur["status"] == "deleted":
            raise ApiProblem(status=404, code="NOT_FOUND", title="Transcript not found", detail="Voice transcription not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh voice transcript before updating.",
                current_revision=str(cur["revision"]),
                current_status=str(cur["status"]),
            )

        new_status = "confirmed" if payload.confirm else "ready"
        row = conn.execute(
            text(
                "UPDATE zo.voice_transcripts SET "
                "transcript = :tr, status = :st, "
                "confirmed_at = CASE WHEN :conf THEN COALESCE(confirmed_at, now()) ELSE confirmed_at END, "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :vid "
                "RETURNING id, workspace_id, created_at, updated_at, revision, task_id, locale, "
                "transcript, status, model_id, confirmed_at"
            ),
            {
                "ws": str(principal.workspace_id),
                "vid": str(voice_id),
                "tr": payload.transcript.strip(),
                "st": new_status,
                "conf": payload.confirm,
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="voice.transcribe.confirm" if payload.confirm else "voice.transcribe.edit",
            resource_kind="voice_transcript",
            resource_id=voice_id,
            outcome="success",
            request_id=_req_id(request),
        )

    dto = _row_to_voice_dto(dict(row))
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@router.delete("/transcriptions/{voice_id}", status_code=202, response_model=AcceptedOperationDTO)
def delete_voice_transcription(
    voice_id: UUID,
    request: Request,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO:
    """Erase voice transcript text and queue retention deletion job."""
    require_capability(principal, "task.write")
    expected_rev = parse_if_match(if_match)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cur = conn.execute(
            text(
                "SELECT id, status, revision, audio_id FROM zo.voice_transcripts "
                "WHERE workspace_id = :ws AND id = :vid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "vid": str(voice_id)},
        ).mappings().first()
        if cur is None or cur["status"] == "deleted":
            raise ApiProblem(status=404, code="NOT_FOUND", title="Transcript not found", detail="Voice transcription not found.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh voice transcript before deleting.",
                current_revision=str(cur["revision"]),
            )

        conn.execute(
            text(
                "UPDATE zo.voice_transcripts SET transcript = NULL, status = 'deleted', revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :vid"
            ),
            {"ws": str(principal.workspace_id), "vid": str(voice_id)},
        )
        deleted_audio_key: str | None = None
        if cur["audio_id"] is not None:
            art_del = conn.execute(
                text(
                    "UPDATE zo.artifacts SET status = 'deleted', deleted_at = now() "
                    "WHERE workspace_id = :ws AND id = :aid AND status <> 'deleted' "
                    "RETURNING object_key"
                ),
                {"ws": str(principal.workspace_id), "aid": str(cur["audio_id"])},
            ).mappings().first()
            if art_del is not None and art_del["object_key"]:
                deleted_audio_key = str(art_del["object_key"])

        dj = conn.execute(
            text(
                "INSERT INTO zo.deletion_jobs "
                "(workspace_id, requester_id, resource_kind, resource_id, reason, state, progress) "
                "VALUES (:ws, :req, 'voice_transcript', :vid, 'user_erasure', 'completed', "
                "CAST(:prog AS jsonb)) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "req": str(principal.member_id),
                "vid": str(voice_id),
                "prog": json.dumps({"removed": 2 if deleted_audio_key else 1, "pending": 0}),
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="voice.transcribe.erase",
            resource_kind="voice_transcript",
            resource_id=voice_id,
            outcome="success",
            request_id=_req_id(request),
            details={"audio_erased": deleted_audio_key is not None},
        )
    if deleted_audio_key is not None:
        get_artifact_store().delete_object(deleted_audio_key)
    return AcceptedOperationDTO(
        operation_id=dj["id"],
        state="accepted",
        resource_id=voice_id,
        status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{dj['id']}",
    )
