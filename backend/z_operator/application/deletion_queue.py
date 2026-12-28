"""Schedule a retention request in the transaction that creates it."""
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.engine import Connection


def enqueue_deletion(conn: Connection, workspace_id: UUID, del_id: UUID, resource_kind: str) -> None:
    # Enqueue durable worker job for retry-safe cleanup
    deadline_dt = datetime.now(UTC) + timedelta(minutes=30)
    conn.execute(
        text(
            "INSERT INTO zo.jobs "
            "(workspace_id, kind, dedupe_key, payload, due_at, deadline, status, max_attempts) "
            "VALUES (:ws, 'deletion.execute', :dk, CAST(:pl AS jsonb), now(), :dl, 'queued', 3)"
        ),
        {
            "ws": str(workspace_id),
            "dk": f"deletion-execute:{del_id}",
            "pl": json.dumps({"deletion_job_id": str(del_id), "resource_kind": resource_kind}),
            "dl": deadline_dt,
        },
    )
