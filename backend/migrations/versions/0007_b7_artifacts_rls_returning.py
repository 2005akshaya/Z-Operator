"""Fix artifacts_select RLS policy for non-auditor INSERT ... RETURNING visibility.

Revision ID: 0007_b7_artifacts_rls_returning
Revises: 0006_b6_worker_due_discovery
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0007_b7_artifacts_rls_returning"
down_revision: str | Sequence[str] | None = "0006_b6_worker_due_discovery"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("DROP POLICY IF EXISTS artifacts_select ON zo.artifacts")
    op.execute(
        "CREATE POLICY artifacts_select ON zo.artifacts FOR SELECT TO zo_api, zo_worker "
        "USING ("
        "  workspace_id = zo.ctx_workspace() AND zo.ctx_principal_valid() "
        "  AND (owner_id = zo.ctx_member_id() OR zo.can_read_artifact(workspace_id, id))"
        ")"
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS artifacts_select ON zo.artifacts")
    op.execute(
        "CREATE POLICY artifacts_select ON zo.artifacts FOR SELECT TO zo_api, zo_worker "
        "USING (zo.can_read_artifact(workspace_id, id))"
    )
