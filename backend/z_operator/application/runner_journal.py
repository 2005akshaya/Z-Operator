"""Local attempt journal. An unread receipt never grants execution authority."""
from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Literal
from uuid import UUID

AttemptState = Literal["unknown", "verified"]


class RunnerAttemptJournal:
    """Store only attempt IDs and effect state in a caller-owned private directory."""

    def __init__(self, path: Path) -> None:
        self.path = path
        with closing(sqlite3.connect(path)) as conn, conn:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS attempts ("
                "attempt_id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK (state IN ('unknown', 'verified')))"
            )

    def reserve(self, attempt_id: UUID) -> bool:
        """Commit an unknown-effect receipt before the caller can continue."""
        with closing(sqlite3.connect(self.path)) as conn, conn:
            result = conn.execute(
                "INSERT INTO attempts VALUES (?, 'unknown') ON CONFLICT (attempt_id) DO NOTHING",
                (str(attempt_id),),
            )
            return result.rowcount == 1

    def mark_verified(self, attempt_id: UUID) -> bool:
        """Only use after independent verification of the external outcome."""
        with closing(sqlite3.connect(self.path)) as conn, conn:
            result = conn.execute(
                "UPDATE attempts SET state = 'verified' WHERE attempt_id = ? AND state = 'unknown'",
                (str(attempt_id),),
            )
            return result.rowcount == 1

    def state(self, attempt_id: UUID) -> AttemptState | None:
        with closing(sqlite3.connect(self.path)) as conn:
            row = conn.execute("SELECT state FROM attempts WHERE attempt_id = ?", (str(attempt_id),)).fetchone()
        if row is None:
            return None
        return "verified" if row[0] == "verified" else "unknown"
