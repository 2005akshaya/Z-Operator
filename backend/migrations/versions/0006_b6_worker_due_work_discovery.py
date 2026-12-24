"""B6 least-privilege SECURITY DEFINER helpers for cross-workspace due schedule & goal discovery.

Revision ID: 0006_b6_worker_due_discovery
Revises: 0005_b3_models_and_rls
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0006_b6_worker_due_discovery"
down_revision: str | Sequence[str] | None = "0005_b3_models_and_rls"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE OR REPLACE FUNCTION zo.worker_list_due_schedule_workspaces(
          p_limit integer DEFAULT 20
        ) RETURNS TABLE(workspace_id uuid)
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
        BEGIN
          RETURN QUERY
          SELECT DISTINCT s.workspace_id
          FROM zo.schedules s
          WHERE s.enabled = true
            AND s.trigger_type IN ('once', 'cron')
            AND s.next_due_at IS NOT NULL
            AND s.next_due_at <= now()
          LIMIT GREATEST(1, LEAST(p_limit, 100));
        END;
        $$;
        """
    )
    op.execute(
        """
        CREATE OR REPLACE FUNCTION zo.worker_list_due_goal_monitors(
          p_limit integer DEFAULT 20
        ) RETURNS TABLE(workspace_id uuid, goal_id uuid)
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
        BEGIN
          RETURN QUERY
          SELECT g.workspace_id, g.id
          FROM zo.goal_monitors g
          WHERE g.status = 'active'
            AND (
              (g.next_check_at IS NOT NULL AND g.next_check_at <= now())
              OR g.deadline <= now()
            )
          ORDER BY COALESCE(g.next_check_at, g.deadline) ASC, g.id ASC
          LIMIT GREATEST(1, LEAST(p_limit, 100));
        END;
        $$;
        """
    )
    op.execute("REVOKE ALL ON FUNCTION zo.worker_list_due_schedule_workspaces(integer) FROM PUBLIC")
    op.execute("REVOKE ALL ON FUNCTION zo.worker_list_due_goal_monitors(integer) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION zo.worker_list_due_schedule_workspaces(integer) TO zo_worker")
    op.execute("GRANT EXECUTE ON FUNCTION zo.worker_list_due_goal_monitors(integer) TO zo_worker")
    op.execute(
        "CREATE POLICY tasks_worker_insert ON zo.tasks FOR INSERT TO zo_worker "
        "WITH CHECK (workspace_id = zo.ctx_workspace() AND zo.ctx_principal_valid() AND zo.ctx_principal_kind() = 'worker')"
    )
    op.execute(
        "CREATE POLICY runs_worker_insert ON zo.runs FOR INSERT TO zo_worker "
        "WITH CHECK (workspace_id = zo.ctx_workspace() AND zo.ctx_principal_valid() AND zo.ctx_principal_kind() = 'worker')"
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS runs_worker_insert ON zo.runs")
    op.execute("DROP POLICY IF EXISTS tasks_worker_insert ON zo.tasks")
    op.execute("DROP FUNCTION IF EXISTS zo.worker_list_due_goal_monitors(integer)")
    op.execute("DROP FUNCTION IF EXISTS zo.worker_list_due_schedule_workspaces(integer)")
