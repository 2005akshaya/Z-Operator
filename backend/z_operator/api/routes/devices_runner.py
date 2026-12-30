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
from z_operator.api.security import canonical_json_sha256, decode_cursor, encode_cursor, sha256_bytes
from z_operator.application.runner_control import apply_runner_control_stopped
from z_operator.application.runner_protocol import verify_pairing_proof
from z_operator.application.workflow_reuse import ingest_discovery_signal_and_propose, ingest_sanitized_recording_event
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import PageResponse
from z_operator.contracts.b4 import (
    DeviceDTO,
    DeviceTokenDTO,
    DeviceTokenRenewRequest,
    PairingChallengeDTO,
    PairingCreateRequest,
    PairingExchangeRequest,
)
from z_operator.contracts.runner import MAX_REVISION, Revision, RunnerAck, RunnerEnvelope, RunnerPoll
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["devices-runner"])

_MOCK_KEY_RE = re.compile(r"^(ed25519-(extension|companion|preview)-pub|ed25519:local-pilot-demo-public-key)", re.IGNORECASE)
_MOCK_SIG_RE = re.compile(r"^sig-(verified-local|preview-verified)$", re.IGNORECASE)
_PUBLIC_KEY_RE = re.compile(r"ed25519:[0-9a-f]{64}")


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
                "WHERE dt.workspace_id = :ws AND dt.token_hash = :th AND dt.audience = 'runner'"
            ),
            {"ws": str(workspace_id), "th": tok_hash},
        ).mappings().first()
    if (
        row is None or row["revoked_at"] is not None or row["status"] != "active"
        or row["expires_at"] <= datetime.now(UTC) or "runner.v1" not in (row["scopes"] or [])
    ):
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
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[DeviceDTO]:
    require_capability(principal, "device.manage", "workspace.manage", "run.read")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /devices",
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
                f"SELECT id, workspace_id, created_at, updated_at, owner_id, kind, name, "
                f"capabilities, protocol_version, status, last_seen_at, revoked_at "
                f"FROM zo.devices WHERE {' AND '.join(clauses)} ORDER BY created_at DESC, id DESC LIMIT :lim"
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
            route="GET /devices",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[DeviceDTO](
        items=[_row_to_device_dto(r) for r in page],
        next_cursor=next_cur,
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
    if not _PUBLIC_KEY_RE.fullmatch(payload.public_key):
        raise ApiProblem(
            status=400, code="INVALID_PUBLIC_KEY", title="Invalid pairing key",
            detail="Use an Ed25519 public key encoded as ed25519: followed by 64 lowercase hex characters.",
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
                "ON CONFLICT (workspace_id, public_key) DO NOTHING "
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
        ).mappings().first()
        if dev is None:
            raise ApiProblem(
                status=409, code="DEVICE_KEY_ALREADY_REGISTERED", title="Device key already registered",
                detail="Use a new device key when starting a new pairing.",
            )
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


@router.post("/devices/pairings/{pairing_id}/exchange", response_model=DeviceTokenDTO)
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
        if not verify_pairing_proof(
            workspace_id=workspace_id,
            pairing_id=pairing_id,
            challenge=payload.challenge,
            public_key=payload.public_key,
            signature=payload.signature,
            client_nonce=payload.client_nonce,
        ):
            raise ApiProblem(
                status=403, code="INVALID_SIGNATURE", title="Pairing proof rejected",
                detail="The device did not prove possession of the approved key.",
            )

        raw_token = f"zod_{secrets.token_urlsafe(36)}"
        exp = now_utc + timedelta(hours=24)
        scopes = ["runner.messages", "runner.artifacts", "runner.v1"]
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
                "WHERE dt.workspace_id = :ws AND dt.token_hash = :th AND dt.audience = 'runner' FOR UPDATE OF dt"
            ),
            {"ws": str(workspace_id), "th": tok_hash},
        ).mappings().first()
        if (
            cur is None or cur["revoked_at"] is not None or cur["status"] != "active"
            or cur["expires_at"] <= now_utc or "runner.v1" not in (cur["scopes"] or [])
        ):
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


@router.post("/runner/messages", response_model=RunnerAck, response_model_exclude_none=True)
def post_runner_message(
    workspace_id: UUID,
    payload: RunnerEnvelope,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RunnerAck:
    """Persist R0 connection messages and acknowledge exact retries."""
    device_id, scopes = _authenticate_device_token(db, workspace_id, authorization)
    if "runner.messages" not in scopes:
        raise ApiProblem(status=403, code="SCOPE_DENIED", title="Runner scope denied",
                         detail="The device token does not allow runner messages.")
    return persist_runner_connection_message(db, workspace_id, device_id, payload)


def persist_runner_connection_message(
    db: DatabaseRegistry, workspace_id: UUID, device_id: UUID, payload: RunnerEnvelope,
) -> RunnerAck:
    """Record a connection message after the transport authenticates its device."""
    if payload.workspace_id != workspace_id or payload.device_id != device_id:
        raise ApiProblem(status=403, code="SCOPE_DENIED", title="Runner scope denied",
                         detail="The envelope must match the authenticated device and workspace.")
    if payload.type not in {"hello", "heartbeat", "recording.event", "discovery.signal", "control.stopped"}:
        raise ApiProblem(status=503, code="RUNNER_NOT_CONNECTED", title="Runner operation gated",
                         detail="R3 accepts connection, learning, and control.stopped messages only.")
    digest = canonical_json_sha256(payload.model_dump(mode="json"))
    seq = int(payload.seq)
    params = {"ws": workspace_id, "device": device_id, "message": payload.message_id, "seq": seq}
    now = datetime.now(UTC)
    with db.worker_tx(workspace_id=workspace_id) as conn:
        device = conn.execute(
            text("SELECT status, public_key, owner_id FROM zo.devices WHERE workspace_id = :ws AND id = :device FOR UPDATE"),
            params,
        ).mappings().one()
        if device["status"] != "active":
            raise ApiProblem(status=401, code="UNAUTHORIZED", title="Inactive runner", detail="Device is inactive.")
        fingerprint = hashlib.sha256(bytes(device["public_key"])).hexdigest()[:16].upper()
        if payload.type == "hello" and payload.payload["fingerprint"] != fingerprint:
            raise ApiProblem(status=403, code="SCOPE_DENIED", title="Fingerprint mismatch",
                             detail="The device fingerprint does not match the approved device.")
        if payload.type == "heartbeat" and payload.payload["active_session_ids"]:
            raise ApiProblem(status=503, code="RUNNER_NOT_CONNECTED", title="Runner sessions gated",
                             detail="R0 does not own active browser sessions.")
        existing = conn.execute(
            text(
                "SELECT message_id, seq, payload_digest FROM zo.runner_messages "
                "WHERE workspace_id = :ws AND device_id = :device "
                "AND (message_id = :message OR (direction = 'inbound' AND seq = :seq))"
            ),
            params,
        ).mappings().all()
        ack = RunnerAck(ack_message_id=payload.message_id, ack_seq=payload.seq, status="accepted", server_time=now)
        if existing:
            if len(existing) == 1 and (
                existing[0]["message_id"] == payload.message_id
                and existing[0]["seq"] == seq
                and bytes(existing[0]["payload_digest"]) == digest
            ):
                return ack.model_copy(update={"status": "duplicate"})
            record_audit_event(
                conn, workspace_id=workspace_id, actor_id=None, operation="runner.sequence.conflict",
                resource_kind="device", resource_id=device_id, outcome="denied",
                request_id=str(payload.correlation_id), details={"seq": payload.seq},
            )
            return ack.model_copy(update={"status": "rejected", "code": "RUNNER_SEQUENCE_CONFLICT"})
        last_seq = conn.execute(
            text(
                "SELECT COALESCE(MAX(seq), 0) FROM zo.runner_messages "
                "WHERE workspace_id = :ws AND device_id = :device AND direction = 'inbound'"
            ),
            params,
        ).scalar_one()
        if seq != last_seq + 1:
            return ack.model_copy(update={"status": "rejected", "code": "RUNNER_SEQUENCE_GAP",
                                          "expected_seq": str(last_seq + 1)})
        if payload.type == "recording.event":
            ev = payload.payload
            ingest_sanitized_recording_event(
                conn,
                workspace_id=workspace_id,
                recording_id=UUID(str(ev["recording_id"])),
                device_id=device_id,
                device_owner_id=device["owner_id"],
                seq=int(ev["seq"]),
                action_kind=str(ev["action_kind"]),
                target=dict(ev.get("target") or {}),
                value_placeholder=str(ev["value_placeholder"]) if ev.get("value_placeholder") is not None else None,
                origin=str(ev["origin"]) if ev.get("origin") else None,
            )
        elif payload.type == "discovery.signal":
            ds = payload.payload
            ingest_discovery_signal_and_propose(
                conn,
                workspace_id=workspace_id,
                member_id=UUID(str(device["owner_id"])),
                site_id=UUID(str(ds["site_id"])),
                consent_id=UUID(str(ds["consent_id"])),
                signal=dict(ds.get("signal") or {}),
            )

        elif payload.type == "control.stopped":
            assert payload.session_id is not None and payload.run_id is not None and payload.job_id is not None
            assert payload.fence is not None and payload.control_epoch is not None
            st_pl = payload.payload
            apply_runner_control_stopped(
                conn,
                workspace_id=workspace_id,
                device_id=device_id,
                session_id=payload.session_id,
                run_id=payload.run_id,
                job_id=payload.job_id,
                fence=int(payload.fence),
                control_epoch=int(payload.control_epoch),
                command_id=UUID(str(st_pl["command_id"])),
                in_flight=bool(st_pl["in_flight"]),
                unknown_attempt_ids=[UUID(str(x)) for x in (st_pl.get("unknown_attempt_ids") or [])],
            )

        conn.execute(
            text(
                "INSERT INTO zo.runner_messages "
                "(workspace_id, device_id, message_id, direction, seq, kind, payload_digest, "
                "correlation_id, result_code, received_at) "
                "VALUES (:ws, :device, :message, 'inbound', :seq, :kind, :digest, :correlation, 'ACCEPTED', :now)"
            ),
            {**params, "kind": payload.type, "digest": digest, "correlation": payload.correlation_id, "now": now},
        )
        conn.execute(
            text("UPDATE zo.devices SET last_seen_at = :now WHERE workspace_id = :ws AND id = :device"),
            {**params, "now": now},
        )
    return ack


@router.get("/runner/messages", response_model=RunnerPoll)
def list_runner_messages(
    workspace_id: UUID,
    after_seq: Revision = Query(default="0"),
    limit: int = Query(default=50, ge=1, le=100),
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> RunnerPoll:
    """Replay safe, typed outbound connection responses for this device only."""
    device_id, scopes = _authenticate_device_token(db, workspace_id, authorization)
    if "runner.messages" not in scopes:
        raise ApiProblem(status=403, code="SCOPE_DENIED", title="Runner scope denied",
                         detail="The device token does not allow runner messages.")
    if int(after_seq) > MAX_REVISION:
        raise ApiProblem(status=400, code="BAD_REQUEST", title="Invalid sequence",
                         detail="The cursor must fit a bigint.")
    with db.worker_tx(workspace_id=workspace_id) as conn:
        rows = conn.execute(text(
            "SELECT o.payload, rm.seq FROM zo.runner_messages rm JOIN zo.outbox o ON o.workspace_id = rm.workspace_id "
            "AND o.aggregate_id = rm.device_id AND o.dedupe_key = 'runner.response:' || CAST(rm.message_id AS text) "
            "WHERE rm.workspace_id = :ws AND rm.device_id = :device AND rm.direction = 'outbound' "
            "AND o.kind = 'runner.response' AND rm.seq > :after ORDER BY rm.seq LIMIT :limit"
        ), {"ws": workspace_id, "device": device_id, "after": int(after_seq), "limit": limit}).mappings().all()
    return RunnerPoll(items=[RunnerEnvelope.model_validate(row["payload"]) for row in rows],
                      last_seq=str(rows[-1]["seq"]) if rows else after_seq)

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
