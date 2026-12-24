"""B2 One-use Stream Tickets (§3.10) & Authenticated WebSocket /ws/events (§5)."""
from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Request, Response, WebSocket, WebSocketDisconnect
from pydantic import ValidationError
from sqlalchemy import text
from starlette.concurrency import run_in_threadpool

from z_operator.api.dependencies import require_csrf, require_session, require_workspace_member_csrf, verify_origin_and_fetch_site
from z_operator.api.errors import ApiProblem
from z_operator.api.routes.devices_runner import _authenticate_device_token, persist_runner_connection_message
from z_operator.api.security import canonical_json_sha256, generate_opaque_token, sha256_bytes
from z_operator.config import Settings, get_settings
from z_operator.contracts.b2 import StreamTicketCreateRequest, StreamTicketDTO
from z_operator.contracts.runner import RunnerEnvelope, RunnerType
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["streams"])

MAX_SUBSCRIPTIONS_PER_CONN = 32
MAX_RUNNER_FRAME_BYTES = 16 * 1024


@router.post("/stream-tickets", status_code=201, response_model=StreamTicketDTO)
def create_stream_ticket(
    workspace_id: UUID,
    payload: StreamTicketCreateRequest,
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> StreamTicketDTO:
    """Issue a 30-second single-use stream ticket (never cached, never passed in URL)."""
    raw_ticket = generate_opaque_token(32)
    token_hash = sha256_bytes(raw_ticket)
    expires_at = datetime.now(UTC) + timedelta(seconds=30)

    member_id, device_id = None, None
    if payload.audience == "runner":
        device_id, scopes = _authenticate_device_token(db, workspace_id, request.headers.get("authorization"))
        if "runner.messages" not in scopes or payload.run_id is not None or payload.session_id is not None:
            raise ApiProblem(status=403, code="SCOPE_DENIED", title="Runner ticket scope denied",
                             detail="R1 connection tickets cannot grant run or session authority.")
        transaction = db.worker_tx(workspace_id=workspace_id)
    else:
        verify_origin_and_fetch_site(request, settings)
        session = require_csrf(request, require_session(request, settings, db), None)
        principal = require_workspace_member_csrf(workspace_id, session, db)
        member_id = principal.member_id
        transaction = db.tenant_tx(workspace_id=workspace_id, member_id=member_id, user_id=session.user_id)

    with transaction as conn:
        conn.execute(
            text(
                "INSERT INTO zo.stream_tickets "
                "(workspace_id, member_id, device_id, audience, token_hash, expires_at) "
                "VALUES (:ws, :mid, :did, :aud, :th, :exp)"
            ),
            {
                "ws": workspace_id,
                "mid": member_id,
                "did": device_id,
                "aud": payload.audience,
                "th": token_hash,
                "exp": expires_at,
            },
        )

    response.headers["Cache-Control"] = "no-store"
    return StreamTicketDTO(ticket=raw_ticket, expires_at=expires_at)


def _consume_runner_ticket(db: DatabaseRegistry, workspace_id: UUID, ticket: str) -> UUID | None:
    with db.worker_tx(workspace_id=workspace_id) as conn:
        row = conn.execute(
            text(
                "UPDATE zo.stream_tickets AS st SET consumed_at = now() "
                "FROM zo.devices AS d WHERE st.workspace_id = :ws AND st.token_hash = :digest "
                "AND st.audience = 'runner' AND st.consumed_at IS NULL AND st.expires_at > now() "
                "AND st.workspace_id = d.workspace_id AND st.device_id = d.id AND d.status = 'active' "
                "RETURNING st.device_id"
            ), {"ws": workspace_id, "digest": sha256_bytes(ticket)},
        ).first()
        return row.device_id if row else None


def _runner_response(
    db: DatabaseRegistry, workspace_id: UUID, device_id: UUID, message: RunnerEnvelope,
) -> RunnerEnvelope:
    with db.worker_tx(workspace_id=workspace_id) as conn:
        active = conn.execute(
            text(
                "SELECT 1 FROM zo.devices d WHERE d.workspace_id = :ws AND d.id = :device AND d.status = 'active' "
                "AND EXISTS (SELECT 1 FROM zo.device_tokens t WHERE t.workspace_id = d.workspace_id AND t.device_id = d.id "
                "AND t.audience = 'runner' AND t.revoked_at IS NULL AND t.expires_at > now() "
                "AND t.scopes @> '[\"runner.v1\", \"runner.messages\"]'::jsonb)"
            ), {"ws": workspace_id, "device": device_id},
        ).first()
        if active is None:
            raise ApiProblem(status=401, code="UNAUTHORIZED", title="Inactive runner", detail="Runner access expired.")

    ack = persist_runner_connection_message(db, workspace_id, device_id, message)
    reply_kind: RunnerType = "ack"
    reply_payload = ack.model_dump(mode="json", exclude_none=True)
    if message.type == "hello" and ack.status != "rejected":
        reply_kind = "welcome"
        reply_payload = {
            "selected_version": 1, "heartbeat_seconds": 15, "server_time": ack.server_time.isoformat(),
            "resume_after_seq": ack.ack_seq,
        }
    elif message.type == "heartbeat" and ack.status == "accepted":
        reply_kind = "heartbeat_ack"
        reply_payload = {"server_time": ack.server_time.isoformat(), "revoked": False}

    with db.worker_tx(workspace_id=workspace_id) as conn:
        params = {"ws": workspace_id, "device": device_id}
        if conn.execute(text("SELECT id FROM zo.devices WHERE workspace_id = :ws AND id = :device "
                             "AND status = 'active' FOR UPDATE"), params).first() is None:
            raise ApiProblem(status=401, code="UNAUTHORIZED", title="Inactive runner", detail="Device was revoked.")
        next_seq = conn.execute(text(
            "SELECT COALESCE(MAX(seq), 0) + 1 FROM zo.runner_messages "
            "WHERE workspace_id = :ws AND device_id = :device AND direction = 'outbound'"
        ), params).scalar_one()
        response = RunnerEnvelope(
            v=1, message_id=uuid4(), seq=str(next_seq), workspace_id=workspace_id, device_id=device_id,
            session_id=None, run_id=None, job_id=None, fence=None, control_epoch=None,
            correlation_id=message.correlation_id, sent_at=ack.server_time, type=reply_kind, payload=reply_payload,
        )
        conn.execute(text(
            "INSERT INTO zo.runner_messages (workspace_id, device_id, message_id, direction, seq, kind, "
            "payload_digest, correlation_id, result_code, received_at) "
            "VALUES (:ws, :device, :message, 'outbound', :seq, :kind, :digest, :correlation, :code, :now)"
        ), {
            **params, "message": response.message_id, "seq": next_seq, "kind": response.type,
            "digest": canonical_json_sha256(response.model_dump(mode="json")), "correlation": response.correlation_id,
            "code": ack.status, "now": response.sent_at,
        })
        conn.execute(text(
            "INSERT INTO zo.outbox (workspace_id, kind, aggregate_id, payload, dedupe_key, destination, "
            "status, available_at, delivered_at) VALUES (:ws, 'runner.response', :device, CAST(:payload AS jsonb), "
            ":dedupe, 'runner.websocket', 'delivered', :now, :now)"
        ), {**params, "payload": response.model_dump_json(), "dedupe": f"runner.response:{response.message_id}", "now": response.sent_at})
        return response


async def _receive_runner_frame(websocket: WebSocket, seconds: int) -> str:
    frame = await asyncio.wait_for(websocket.receive(), timeout=seconds)
    if frame["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(frame.get("code", 1000))
    body = frame.get("text")
    if not isinstance(body, str):
        raise ValueError("Runner frames must be text.")
    if len(body.encode("utf-8")) > MAX_RUNNER_FRAME_BYTES:
        await websocket.close(code=1009)
        raise WebSocketDisconnect(1009)
    return body


@router.websocket("/ws/runner")
async def ws_runner(
    websocket: WebSocket, workspace_id: UUID, settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> None:
    origin = websocket.headers.get("origin")
    loopback = websocket.client is not None and websocket.client.host in {"127.0.0.1", "::1"}
    if (
        (websocket.url.scheme != "wss" and (not loopback or settings.zo_env == "production"))
        or (origin is not None and origin.rstrip("/") not in settings.allowed_origins_set)
        or "ticket" in websocket.query_params or "token" in websocket.query_params
    ):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        frame = json.loads(await _receive_runner_frame(websocket, 5))
        if (not isinstance(frame, dict) or set(frame) != {"v", "type", "ticket"} or frame["v"] != 1
            or frame["type"] != "auth" or not isinstance(frame["ticket"], str) or not 16 <= len(frame["ticket"]) <= 128):
            raise ValueError("Invalid runner ticket frame.")
        device_id = await run_in_threadpool(_consume_runner_ticket, db, workspace_id, frame["ticket"])
        if device_id is None:
            raise ValueError("Invalid or spent runner ticket.")
        negotiated = False
        while True:
            message = RunnerEnvelope.model_validate_json(await _receive_runner_frame(websocket, 60 if negotiated else 5))
            if not negotiated and message.type != "hello":
                raise ValueError("Runner hello required.")
            response = await run_in_threadpool(_runner_response, db, workspace_id, device_id, message)
            await websocket.send_json(response.model_dump(mode="json"))
            negotiated = negotiated or response.type == "welcome"
    except WebSocketDisconnect:
        return
    except (ValueError, TimeoutError, ApiProblem, ValidationError):
        await websocket.close(code=1008)


@router.websocket("/ws/events")
async def ws_events(
    websocket: WebSocket,
    workspace_id: UUID,
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> None:
    """Document 05 §5 authenticated WebSocket event stream with backlog + live tail."""
    origin = websocket.headers.get("origin")
    if origin is not None and origin.strip().rstrip("/") not in settings.allowed_origins_set:
        await websocket.close(code=1008)
        return

    # Reject any token/ticket passed in URL query string per Document 05 §5
    if "ticket" in websocket.query_params or "token" in websocket.query_params:
        await websocket.close(code=1008)
        return

    await websocket.accept()

    # Step 1: First-frame auth with one-use ticket within 5 seconds
    try:
        auth_frame: dict[str, Any] = await asyncio.wait_for(websocket.receive_json(), timeout=5.0)
    except Exception:
        await websocket.close(code=1008)
        return

    if (
        not isinstance(auth_frame, dict)
        or auth_frame.get("v") != 1
        or auth_frame.get("type") != "auth"
        or not isinstance(auth_frame.get("ticket"), str)
    ):
        await websocket.close(code=1008)
        return

    ticket_hash = sha256_bytes(auth_frame["ticket"])
    with db.auth_tx() as conn:
        auth_row = conn.execute(
            text("SELECT * FROM zo.ws_consume_stream_ticket(:ws, :th, 'web_events')"),
            {"ws": str(workspace_id), "th": ticket_hash},
        ).mappings().first()

    if auth_row is None:
        await websocket.close(code=1008)
        return

    member_id: UUID = auth_row["member_id"]
    user_id: UUID = auth_row["user_id"]

    # Track active subscriptions: sub_id -> (run_id, last_sent_seq)
    subs: dict[str, tuple[UUID, int]] = {}

    async def _send_events_since(sub_id: str, run_id: UUID, after_seq: int) -> tuple[int, int] | None:
        with db.tenant_tx(workspace_id=workspace_id, member_id=member_id, user_id=user_id) as conn:
            rrow = conn.execute(
                text("SELECT last_seq FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
                {"ws": str(workspace_id), "rid": str(run_id)},
            ).mappings().first()
            if rrow is None:
                return None
            last_seq = int(rrow["last_seq"])
            ev_rows = conn.execute(
                text(
                    "SELECT id, workspace_id, run_id, seq, revision, event_type, occurred_at, "
                    "correlation_id, actor_id, payload "
                    "FROM zo.run_events WHERE workspace_id = :ws AND run_id = :rid AND seq > :aseq "
                    "ORDER BY seq ASC LIMIT 500"
                ),
                {"ws": str(workspace_id), "rid": str(run_id), "aseq": after_seq},
            ).mappings().all()

        cur_seq = after_seq
        for r in ev_rows:
            cur_seq = int(r["seq"])
            await websocket.send_json(
                {
                    "v": 1,
                    "type": "event",
                    "subscription_id": sub_id,
                    "event": {
                        "v": 1,
                        "event_id": str(r["id"]),
                        "workspace_id": str(r["workspace_id"]),
                        "run_id": str(r["run_id"]),
                        "seq": str(r["seq"]),
                        "revision": str(r["revision"]),
                        "type": str(r["event_type"]),
                        "occurred_at": r["occurred_at"].astimezone(UTC).isoformat(),
                        "correlation_id": str(r["correlation_id"]),
                        "actor_id": str(r["actor_id"]) if r["actor_id"] else None,
                        "payload": dict(r["payload"]) if isinstance(r["payload"], dict) else {},
                    },
                }
            )
        return cur_seq, last_seq

    try:
        while True:
            try:
                frame: dict[str, Any] = await asyncio.wait_for(websocket.receive_json(), timeout=0.5)
            except TimeoutError:
                # Poll live tail for active subscriptions; drop any whose access was revoked
                for sid, (rid, last_sent) in list(subs.items()):
                    res = await _send_events_since(sid, rid, last_sent)
                    if res is None:
                        subs.pop(sid, None)
                        await websocket.send_json(
                            {
                                "v": 1,
                                "type": "error",
                                "problem": {
                                    "code": "SCOPE_DENIED",
                                    "status": 403,
                                    "detail": "Subscription revoked or run no longer accessible.",
                                },
                            }
                        )
                    else:
                        subs[sid] = (rid, res[0])
                continue

            ftype = frame.get("type")
            if ftype == "ping":
                await websocket.send_json({"v": 1, "type": "pong", "nonce": frame.get("nonce", "")})
            elif ftype == "subscribe":
                if len(subs) >= MAX_SUBSCRIPTIONS_PER_CONN:
                    await websocket.send_json(
                        {
                            "v": 1,
                            "type": "error",
                            "problem": {"code": "RATE_LIMITED", "status": 429, "detail": "Max subscriptions reached."},
                        }
                    )
                    continue
                try:
                    sub_id = str(frame["subscription_id"])
                    run_id = UUID(str(frame["run_id"]))
                    after_seq = int(str(frame.get("after_seq", "0")))
                except Exception:
                    await websocket.send_json(
                        {
                            "v": 1,
                            "type": "error",
                            "problem": {"code": "PROTOCOL_INVALID", "status": 400, "detail": "Invalid subscribe frame."},
                        }
                    )
                    continue

                res = await _send_events_since(sub_id, run_id, after_seq)
                if res is None:
                    await websocket.send_json(
                        {
                            "v": 1,
                            "type": "error",
                            "problem": {"code": "NOT_FOUND", "status": 404, "detail": "Run not found or unauthorized."},
                        }
                    )
                    continue
                cur_seq, last_seq = res
                subs[sub_id] = (run_id, cur_seq)
                await websocket.send_json(
                    {"v": 1, "type": "subscribed", "subscription_id": sub_id, "last_seq": str(last_seq)}
                )
            elif ftype == "unsubscribe":
                subs.pop(str(frame.get("subscription_id", "")), None)
            elif ftype == "ack":
                # Client sequence acknowledgement accepted
                pass
            else:
                await websocket.send_json(
                    {
                        "v": 1,
                        "type": "error",
                        "problem": {"code": "PROTOCOL_INVALID", "status": 400, "detail": "Unsupported client frame type."},
                    }
                )
    except WebSocketDisconnect:
        return
