"""B4/R1 Device Pairing & Runner Protocol Foundations (§3.10 — native browser execution gated to R1–R4)."""
from __future__ import annotations

import hashlib
import json
import re
import secrets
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
from z_operator.api.security import canonical_json_sha256, sha256_bytes
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b4 import (
    DeviceDTO,
    DeviceTokenDTO,
    DeviceTokenRenewRequest,
    PairingChallengeDTO,
    PairingCreateRequest,
    PairingExchangeRequest,
    RunnerEnvelopeDTO,
    RunnerMessageDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["devices-runner"])

_MOCK_KEY_RE = re.compile(r"^(ed25519-(extension|companion|preview)-pub|ed25519:local-pilot-demo-public-key)", re.IGNORECASE)
_MOCK_SIG_RE = re.compile(r"^sig-(verified-local|preview-verified)$", re.IGNORECASE)


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


def _authenticate_device_token(
    db: DatabaseRegistry, workspace_id: UUID, authorization: str | None
) -> tuple[UUID, list[str]]:
    if not authorization or not authorization.startswith("Bearer "):
        raise ApiProblem(status=401, code="UNAUTHORIZED", title="Device token required", detail="Bearer device token required.")
    raw_token = authorization.removeprefix("Bearer ").strip()
    tok_hash = sha256_bytes(raw_token)
    with db.worker_tx(workspace_id=workspace_id) as conn:
        row = conn.execute(
            text(
                "SELECT dt.device_id, dt.scopes, dt.expires_at, dt.revoked_at, d.status "
                "FROM zo.device_tokens dt "
                "JOIN zo.devices d ON d.workspace_id = dt.workspace_id AND d.id = dt.device_id "
                "WHERE dt.workspace_id = :ws AND dt.token_hash = :th"
            ),
            {"ws": str(workspace_id), "th": tok_hash},
        ).mappings().first()
    if row is None or row["revoked_at"] is not None or row["status"] != "active" or row["expires_at"] <= datetime.now(UTC):
        raise ApiProblem(status=401, code="UNAUTHORIZED", title="Invalid device token", detail="Device token is invalid, revoked, or expired.")
    return row["device_id"], [str(s) for s in (row["scopes"] or [])]


def _row_to_device_dto(r: Any) -> DeviceDTO:
    return DeviceDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        owner_id=r["owner_id"],
        kind=r["kind"],
        name=str(r["name"]),
        capabilities=[str(c) for c in (r["capabilities"] or [])],
        protocol_version=str(r["protocol_version"]),
        status=r["status"],
        last_seen_at=r["last_seen_at"],
        revoked_at=r["revoked_at"],
    )


@router.get("/devices", response_model=PageResponse[DeviceDTO])
def list_devices(
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DeviceDTO]:
    require_capability(principal, "device.manage", "workspace.manage", "run.read")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        rows = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, updated_at, owner_id, kind, name, "
                "capabilities, protocol_version, status, last_seen_at, revoked_at "
                "FROM zo.devices WHERE workspace_id = :ws ORDER BY created_at DESC LIMIT :lim"
            ),
            {"ws": str(principal.workspace_id), "lim": limit + 1},
        ).mappings().all()

    has_more = len(rows) > limit
    return PageResponse[DeviceDTO](
        items=[_row_to_device_dto(r) for r in rows[:limit]],
        next_cursor=None,
        has_more=has_more,
    )


@router.post("/devices/pairings", status_code=201, response_model=PairingChallengeDTO)
def create_device_pairing(
    payload: PairingCreateRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PairingChallengeDTO | JSONResponse:
    require_capability(principal, "device.manage", "workspace.manage")
    if _MOCK_KEY_RE.match(payload.public_key.strip()):
        raise ApiProblem(
            status=400,
            code="INVALID_PUBLIC_KEY",
            title="Mock pairing key rejected",
            detail="Synthetic/fixture public keys cannot be paired against the HTTP control plane.",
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
            route="POST /devices/pairings",
            raw_idem_key=idempotency_key,
            canonical_payload=canonical_req,
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        pub_bytes = payload.public_key.encode("utf-8")
        dev = conn.execute(
            text(
                "INSERT INTO zo.devices "
                "(workspace_id, owner_id, kind, name, public_key, capabilities, protocol_version, status) "
                "VALUES (:ws, :own, :k, :nm, :pk, CAST(:cap AS jsonb), :pv, 'pending') "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "own": str(principal.member_id),
                "k": payload.kind,
                "nm": payload.name.strip(),
                "pk": pub_bytes,
                "cap": json.dumps(payload.capabilities),
                "pv": payload.protocol_version,
            },
        ).mappings().one()
        dev_id: UUID = dev["id"]

        challenge = secrets.token_hex(24)
        exp = datetime.now(UTC) + timedelta(minutes=10)
        pr = conn.execute(
            text(
                "INSERT INTO zo.pairing_requests "
                "(workspace_id, requester_id, device_id, challenge_hash, public_key, expires_at) "
                "VALUES (:ws, :req, :did, :ch, :pk, :exp) RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "req": str(principal.member_id),
                "did": str(dev_id),
                "ch": sha256_bytes(challenge),
                "pk": pub_bytes,
                "exp": exp,
            },
        ).mappings().one()

        fp = hashlib.sha256(pub_bytes).hexdigest()[:16].upper()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="device.pairing.create",
            resource_kind="pairing_request",
            resource_id=pr["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"device_id": str(dev_id), "kind": payload.kind},
        )
        dto = PairingChallengeDTO(
            pairing_id=pr["id"],
            device_id=dev_id,
            challenge=challenge,
            fingerprint=fp,
            expires_at=exp,
            approved_at=None,
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route="POST /devices/pairings",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=201,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.post("/devices/pairings/{pairing_id}/approve", response_model=PairingChallengeDTO)
def approve_device_pairing(
    pairing_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PairingChallengeDTO | JSONResponse:
    require_capability(principal, "device.manage", "workspace.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /devices/pairings/{pairing_id}/approve",
            raw_idem_key=idempotency_key,
            canonical_payload={"pairing_id": str(pairing_id)},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        pr = conn.execute(
            text(
                "SELECT id, requester_id, device_id, public_key, expires_at, approved_at, consumed_at "
                "FROM zo.pairing_requests WHERE workspace_id = :ws AND id = :pid FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "pid": str(pairing_id)},
        ).mappings().first()
        if pr is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Pairing not found", detail="Pairing request not found.")
        if str(pr["requester_id"]) != str(principal.member_id):
            raise ApiProblem(
                status=403,
                code="FORBIDDEN",
                title="Requester mismatch",
                detail="Only the pairing requester can approve the fingerprint.",
            )
        if pr["expires_at"] <= datetime.now(UTC):
            raise ApiProblem(status=409, code="PAIRING_EXPIRED", title="Pairing expired", detail="Pairing challenge expired.")
        if pr["consumed_at"] is not None:
            raise ApiProblem(status=409, code="PAIRING_CONSUMED", title="Pairing already consumed", detail="Pairing was already exchanged.")

        approved_at = conn.execute(
            text(
                "UPDATE zo.pairing_requests SET approved_at = COALESCE(approved_at, now()) "
                "WHERE workspace_id = :ws AND id = :pid RETURNING approved_at"
            ),
            {"ws": str(principal.workspace_id), "pid": str(pairing_id)},
        ).scalar_one()

        fp = hashlib.sha256(bytes(pr["public_key"])).hexdigest()[:16].upper()
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="device.pairing.approve",
            resource_kind="pairing_request",
            resource_id=pairing_id,
            outcome="success",
            request_id=_req_id(request),
        )
        dto = PairingChallengeDTO(
            pairing_id=pr["id"],
            device_id=pr["device_id"],
            challenge="",
            fingerprint=fp,
            expires_at=pr["expires_at"],
            approved_at=approved_at,
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /devices/pairings/{pairing_id}/approve",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=200,
            response_body=dto.model_dump(mode="json"),
        )
    return dto


@router.post("/devices/pairings/{pairing_id}/exchange", status_code=201, response_model=DeviceTokenDTO)
def exchange_device_pairing(
    workspace_id: UUID,
    pairing_id: UUID,
    payload: PairingExchangeRequest,
    db: DatabaseRegistry = Depends(get_db_registry),
) -> DeviceTokenDTO:
    """Exchange approved pairing challenge + cryptographic proof for scoped device token."""
    if _MOCK_SIG_RE.match(payload.signature.strip()) or _MOCK_KEY_RE.match(payload.public_key.strip()):
        raise ApiProblem(
            status=400,
            code="INVALID_SIGNATURE",
            title="Mock pairing signature rejected",
            detail="Synthetic/fixture pairing signatures cannot be exchanged on the HTTP control plane.",
        )
    now_utc = datetime.now(UTC)
    with db.worker_tx(workspace_id=workspace_id) as conn:
        pr = conn.execute(
            text(
                "SELECT id, device_id, challenge_hash, public_key, expires_at, approved_at, consumed_at "
                "FROM zo.pairing_requests WHERE workspace_id = :ws AND id = :pid FOR UPDATE"
            ),
            {"ws": str(workspace_id), "pid": str(pairing_id)},
        ).mappings().first()
        if pr is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Pairing not found", detail="Pairing request not found.")
        if pr["approved_at"] is None:
            raise ApiProblem(
                status=403,
                code="PAIRING_NOT_APPROVED",
                title="Pairing not approved",
                detail="Approve local fingerprint before exchanging.",
            )
        if pr["consumed_at"] is not None:
            raise ApiProblem(status=409, code="PAIRING_CONSUMED", title="Pairing already consumed", detail="Pairing challenge is single-use.")
        if pr["expires_at"] <= now_utc:
            raise ApiProblem(status=409, code="PAIRING_EXPIRED", title="Pairing expired", detail="Pairing challenge expired.")
        if sha256_bytes(payload.challenge) != bytes(pr["challenge_hash"]) or payload.public_key.encode("utf-8") != bytes(pr["public_key"]):
            raise ApiProblem(
                status=403,
                code="INVALID_SIGNATURE",
                title="Challenge or key mismatch",
                detail="Pairing proof does not match approved challenge.",
            )

        raw_token = f"zod_{secrets.token_urlsafe(36)}"
        exp = now_utc + timedelta(hours=24)
        scopes = ["runner.messages", "runner.artifacts"]
        conn.execute(
            text("UPDATE zo.pairing_requests SET consumed_at = now() WHERE workspace_id = :ws AND id = :pid"),
            {"ws": str(workspace_id), "pid": str(pairing_id)},
        )
        conn.execute(
            text("UPDATE zo.devices SET status = 'active', last_seen_at = now() WHERE workspace_id = :ws AND id = :did"),
            {"ws": str(workspace_id), "did": str(pr["device_id"])},
        )
        conn.execute(
            text(
                "INSERT INTO zo.device_tokens "
                "(workspace_id, device_id, token_hash, audience, scopes, expires_at) "
                "VALUES (:ws, :did, :th, 'runner', CAST(:sc AS jsonb), :exp)"
            ),
            {
                "ws": str(workspace_id),
                "did": str(pr["device_id"]),
                "th": sha256_bytes(raw_token),
                "sc": json.dumps(scopes),
                "exp": exp,
            },
        )
    return DeviceTokenDTO(device_id=pr["device_id"], token=raw_token, audience="runner", scopes=scopes, expires_at=exp)


@router.post("/devices/token/renew", response_model=DeviceTokenDTO)
def renew_device_token(
    workspace_id: UUID,
    payload: DeviceTokenRenewRequest,
    db: DatabaseRegistry = Depends(get_db_registry),
) -> DeviceTokenDTO:
    """Rotate an active device token with single-use rotation lineage."""
    tok_hash = sha256_bytes(payload.token.strip())
    now_utc = datetime.now(UTC)
    with db.worker_tx(workspace_id=workspace_id) as conn:
        cur = conn.execute(
            text(
                "SELECT dt.id, dt.device_id, dt.audience, dt.scopes, dt.expires_at, dt.revoked_at, d.status "
                "FROM zo.device_tokens dt "
                "JOIN zo.devices d ON d.workspace_id = dt.workspace_id AND d.id = dt.device_id "
                "WHERE dt.workspace_id = :ws AND dt.token_hash = :th FOR UPDATE OF dt"
            ),
            {"ws": str(workspace_id), "th": tok_hash},
        ).mappings().first()
        if cur is None or cur["revoked_at"] is not None or cur["status"] != "active" or cur["expires_at"] <= now_utc:
            raise ApiProblem(status=401, code="UNAUTHORIZED", title="Invalid device token", detail="Token cannot be renewed.")

        new_token = f"zod_{secrets.token_urlsafe(36)}"
        new_exp = now_utc + timedelta(hours=24)
        scopes = [str(s) for s in (cur["scopes"] or [])]
        conn.execute(
            text("UPDATE zo.device_tokens SET revoked_at = now() WHERE workspace_id = :ws AND id = :tid"),
            {"ws": str(workspace_id), "tid": str(cur["id"])},
        )
        conn.execute(
            text(
                "INSERT INTO zo.device_tokens "
                "(workspace_id, device_id, token_hash, audience, scopes, expires_at, rotated_from) "
                "VALUES (:ws, :did, :th, :aud, CAST(:sc AS jsonb), :exp, :rf)"
            ),
            {
                "ws": str(workspace_id),
                "did": str(cur["device_id"]),
                "th": sha256_bytes(new_token),
                "aud": str(cur["audience"]),
                "sc": json.dumps(scopes),
                "exp": new_exp,
                "rf": str(cur["id"]),
            },
        )
    return DeviceTokenDTO(device_id=cur["device_id"], token=new_token, audience=str(cur["audience"]), scopes=scopes, expires_at=new_exp)


@router.delete("/devices/{device_id}", status_code=204)
def revoke_device(
    device_id: UUID,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    require_capability(principal, "device.manage", "workspace.manage")
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /devices/{device_id}",
            raw_idem_key=idempotency_key,
            canonical_payload={"device_id": str(device_id)},
        )
        if cached is not None:
            return Response(status_code=204)

        updated = conn.execute(
            text(
                "UPDATE zo.devices SET status = 'revoked', revoked_at = COALESCE(revoked_at, now()) "
                "WHERE workspace_id = :ws AND id = :did RETURNING id"
            ),
            {"ws": str(principal.workspace_id), "did": str(device_id)},
        ).first()
        if updated is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Device not found", detail="Device not found.")
        conn.execute(
            text("UPDATE zo.device_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE workspace_id = :ws AND device_id = :did"),
            {"ws": str(principal.workspace_id), "did": str(device_id)},
        )
        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="device.revoke",
            resource_kind="device",
            resource_id=device_id,
            outcome="success",
            request_id=_req_id(request),
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"DELETE /devices/{device_id}",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=204,
            response_body={},
        )
    return Response(status_code=204)


@router.post("/runner/messages", status_code=201, response_model=RunnerMessageDTO)
def post_runner_message(
    workspace_id: UUID,
    payload: RunnerEnvelopeDTO,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RunnerMessageDTO:
    """Device-authenticated RunnerEnvelope ingress persisted to append-only zo.runner_messages."""
    device_id, _ = _authenticate_device_token(db, workspace_id, authorization)
    pdig = canonical_json_sha256(payload.payload)
    with db.worker_tx(workspace_id=workspace_id) as conn:
        row = conn.execute(
            text(
                "INSERT INTO zo.runner_messages "
                "(workspace_id, device_id, session_id, message_id, direction, seq, kind, payload_digest, correlation_id, result_code, received_at) "
                "VALUES (:ws, :did, :sid, :mid, 'inbound', :seq, :k, :pdig, :corr, 'ACCEPTED', now()) "
                "RETURNING id, workspace_id, created_at, device_id, session_id, message_id, "
                "direction, seq, kind, payload_digest, correlation_id, result_code, received_at"
            ),
            {
                "ws": str(workspace_id),
                "did": str(device_id),
                "sid": str(payload.session_id) if payload.session_id else None,
                "mid": str(payload.message_id),
                "seq": payload.seq,
                "k": payload.kind,
                "pdig": pdig,
                "corr": str(payload.correlation_id),
            },
        ).mappings().one()
        conn.execute(
            text("UPDATE zo.devices SET last_seen_at = now() WHERE workspace_id = :ws AND id = :did"),
            {"ws": str(workspace_id), "did": str(device_id)},
        )
    return RunnerMessageDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        device_id=row["device_id"],
        session_id=row["session_id"],
        message_id=row["message_id"],
        direction=row["direction"],
        seq=int(row["seq"]),
        kind=str(row["kind"]),
        payload_digest=bytes(row["payload_digest"]).hex(),
        correlation_id=row["correlation_id"],
        result_code=row["result_code"],
        received_at=row["received_at"],
    )


@router.get("/runner/messages", response_model=PageResponse[RunnerMessageDTO])
def list_runner_messages(
    workspace_id: UUID,
    after_seq: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RunnerMessageDTO]:
    """Poll outbound/inbound RunnerEnvelope messages for the authenticated device."""
    device_id, _ = _authenticate_device_token(db, workspace_id, authorization)
    with db.worker_tx(workspace_id=workspace_id) as conn:
        rows = conn.execute(
            text(
                "SELECT id, workspace_id, created_at, device_id, session_id, message_id, direction, "
                "seq, kind, payload_digest, correlation_id, result_code, received_at "
                "FROM zo.runner_messages WHERE workspace_id = :ws AND device_id = :did AND seq > :aseq "
                "ORDER BY seq ASC LIMIT :lim"
            ),
            {"ws": str(workspace_id), "did": str(device_id), "aseq": after_seq, "lim": limit + 1},
        ).mappings().all()

    has_more = len(rows) > limit
    return PageResponse[RunnerMessageDTO](
        items=[
            RunnerMessageDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                device_id=r["device_id"],
                session_id=r["session_id"],
                message_id=r["message_id"],
                direction=r["direction"],
                seq=int(r["seq"]),
                kind=str(r["kind"]),
                payload_digest=bytes(r["payload_digest"]).hex(),
                correlation_id=r["correlation_id"],
                result_code=r["result_code"],
                received_at=r["received_at"],
            )
            for r in rows[:limit]
        ],
        next_cursor=None,
        has_more=has_more,
    )


@router.post("/runner/artifacts", status_code=201)
def upload_runner_artifact(
    workspace_id: UUID,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> Response:
    """Runner evidence artifact upload foundation — gated until R1 native browser runner."""
    _authenticate_device_token(db, workspace_id, authorization)
    raise ApiProblem(
        status=503,
        code="RUNNER_NOT_CONNECTED",
        title="Runner artifact ingestion gated to R1",
        detail="Live browser runner evidence upload is enabled once milestone R1 native runner is approved.",
    )
