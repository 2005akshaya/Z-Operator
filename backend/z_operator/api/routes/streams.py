"""B2 One-use Stream Tickets (§3.10) & Authenticated WebSocket /ws/events (§5)."""
from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Response, WebSocket, WebSocketDisconnect
from sqlalchemy import text

from z_operator.api.dependencies import WorkspacePrincipal, require_workspace_member_csrf
from z_operator.api.security import generate_opaque_token, sha256_bytes
from z_operator.config import Settings, get_settings
from z_operator.contracts.b2 import StreamTicketCreateRequest, StreamTicketDTO
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["streams"])

MAX_SUBSCRIPTIONS_PER_CONN = 32


@router.post("/stream-tickets", status_code=201, response_model=StreamTicketDTO)
def create_stream_ticket(
    payload: StreamTicketCreateRequest,
    response: Response,
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> StreamTicketDTO:
    """Issue a 30-second single-use stream ticket (never cached, never passed in URL)."""
    raw_ticket = generate_opaque_token(32)
    token_hash = sha256_bytes(raw_ticket)
    expires_at = datetime.now(UTC) + timedelta(seconds=30)

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        conn.execute(
            text(
                "INSERT INTO zo.stream_tickets "
                "(workspace_id, member_id, audience, token_hash, expires_at) "
                "VALUES (:ws, :mid, :aud, :th, :exp)"
            ),
            {
                "ws": str(principal.workspace_id),
                "mid": str(principal.member_id),
                "aud": payload.audience,
                "th": token_hash,
                "exp": expires_at,
            },
        )

    response.headers["Cache-Control"] = "no-store"
    return StreamTicketDTO(ticket=raw_ticket, expires_at=expires_at)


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
