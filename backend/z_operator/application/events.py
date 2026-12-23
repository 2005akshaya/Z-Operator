"""Transactional run event ledger & outbox emitter (monotonic seq per run)."""
from __future__ import annotations

import json
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Connection, text


def emit_run_event(
    conn: Connection,
    *,
    workspace_id: UUID,
    run_id: UUID,
    event_type: str,
    payload: dict[str, Any],
    actor_id: UUID | None = None,
    correlation_id: UUID | None = None,
    bump_revision: bool = False,
) -> tuple[UUID, int, int]:
    """Lock run row, increment last_seq (and optionally revision), append run_events + outbox atomically."""
    corr = correlation_id or uuid4()
    if bump_revision:
        run_row = conn.execute(
            text(
                "UPDATE zo.runs SET last_seq = last_seq + 1, revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :rid "
                "RETURNING last_seq, revision"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        ).mappings().one()
    else:
        run_row = conn.execute(
            text(
                "UPDATE zo.runs SET last_seq = last_seq + 1 "
                "WHERE workspace_id = :ws AND id = :rid "
                "RETURNING last_seq, revision"
            ),
            {"ws": str(workspace_id), "rid": str(run_id)},
        ).mappings().one()

    seq = int(run_row["last_seq"])
    rev = int(run_row["revision"])

    ev_row = conn.execute(
        text(
            "INSERT INTO zo.run_events "
            "(workspace_id, run_id, seq, revision, event_type, actor_id, correlation_id, payload, occurred_at) "
            "VALUES (:ws, :rid, :seq, :rev, :tp, :actor, :corr, CAST(:pl AS jsonb), now()) "
            "RETURNING id"
        ),
        {
            "ws": str(workspace_id),
            "rid": str(run_id),
            "seq": seq,
            "rev": rev,
            "tp": event_type,
            "actor": str(actor_id) if actor_id else None,
            "corr": str(corr),
            "pl": json.dumps(payload, default=str),
        },
    ).mappings().one()
    event_id: UUID = ev_row["id"]

    conn.execute(
        text(
            "INSERT INTO zo.outbox "
            "(workspace_id, event_id, kind, aggregate_id, payload, dedupe_key, destination, status, available_at, attempts) "
            "VALUES (:ws, :eid, :kind, :agg, CAST(:pl AS jsonb), :dk, 'ws_events', 'pending', now(), 0)"
        ),
        {
            "ws": str(workspace_id),
            "eid": str(event_id),
            "kind": event_type,
            "agg": str(run_id),
            "pl": json.dumps(
                {
                    "event_id": str(event_id),
                    "seq": str(seq),
                    "revision": str(rev),
                    "type": event_type,
                    "payload": payload,
                },
                default=str,
            ),
            "dk": f"run_event:{run_id}:{seq}",
        },
    )
    return event_id, seq, rev
