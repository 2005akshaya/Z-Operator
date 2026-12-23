"""Narrow SECURITY DEFINER functions for durable SKIP LOCKED worker queue and WS stream tickets.

Revision ID: 0003_worker_queue_stream
Revises: 0002_rls_roles_and_seed
"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0003_worker_queue_stream"
down_revision: str | Sequence[str] | None = "0002_rls_roles_and_seed"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UPGRADE_FUNCTIONS: tuple[str, ...] = (
    """
    CREATE OR REPLACE FUNCTION zo.worker_reclaim_expired_leases()
    RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    DECLARE
      v_requeued integer := 0;
      v_dead integer := 0;
    BEGIN
      UPDATE zo.jobs
      SET status = 'queued',
          worker_id = NULL,
          lease_until = NULL,
          due_at = now()
      WHERE status = 'leased'
        AND lease_until IS NOT NULL
        AND lease_until < now()
        AND attempts < max_attempts;
      GET DIAGNOSTICS v_requeued = ROW_COUNT;

      UPDATE zo.jobs
      SET status = 'dead',
          worker_id = NULL,
          lease_until = NULL
      WHERE status = 'leased'
        AND lease_until IS NOT NULL
        AND lease_until < now()
        AND attempts >= max_attempts;
      GET DIAGNOSTICS v_dead = ROW_COUNT;

      RETURN v_requeued + v_dead;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.worker_claim_next_job(
      p_worker_id uuid,
      p_lease_seconds integer DEFAULT 45
    ) RETURNS TABLE(
      workspace_id uuid,
      id uuid,
      kind text,
      run_id uuid,
      item_id uuid,
      payload jsonb,
      fence bigint,
      attempts integer,
      max_attempts integer,
      lease_until timestamptz,
      dedupe_key text
    )
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    #variable_conflict use_column
    DECLARE
      v_ws uuid;
      v_id uuid;
    BEGIN
      PERFORM zo.worker_reclaim_expired_leases();

      SELECT j.workspace_id, j.id
      INTO v_ws, v_id
      FROM zo.jobs j
      WHERE j.status = 'queued'
        AND j.due_at <= now()
        AND j.attempts < j.max_attempts
      ORDER BY j.due_at ASC, j.id ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1;

      IF NOT FOUND THEN
        RETURN;
      END IF;

      RETURN QUERY
      UPDATE zo.jobs j
      SET status = 'leased',
          lease_until = now() + make_interval(secs => p_lease_seconds),
          fence = j.fence + 1,
          attempts = j.attempts + 1,
          payload = j.payload || jsonb_build_object('claimed_by', p_worker_id::text)
      WHERE j.workspace_id = v_ws AND j.id = v_id
      RETURNING j.workspace_id, j.id, j.kind, j.run_id, j.item_id,
                j.payload, j.fence, j.attempts, j.max_attempts,
                j.lease_until, j.dedupe_key;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.ws_consume_stream_ticket(
      p_workspace_id uuid,
      p_token_hash bytea,
      p_audience text
    ) RETURNS TABLE(member_id uuid, user_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    #variable_conflict use_column
    DECLARE
      v_member_id uuid;
      v_user_id uuid;
    BEGIN
      UPDATE zo.stream_tickets st
      SET consumed_at = now()
      WHERE st.workspace_id = p_workspace_id
        AND st.token_hash = p_token_hash
        AND st.audience = p_audience
        AND st.consumed_at IS NULL
        AND st.expires_at > now()
        AND st.member_id IS NOT NULL
      RETURNING st.member_id INTO v_member_id;

      IF NOT FOUND THEN
        RETURN;
      END IF;

      SELECT m.user_id INTO v_user_id
      FROM zo.memberships m
      WHERE m.workspace_id = p_workspace_id
        AND m.id = v_member_id
        AND m.status = 'active';

      IF NOT FOUND THEN
        RETURN;
      END IF;

      RETURN QUERY SELECT v_member_id, v_user_id;
    END;
    $$;
    """,
)


def upgrade() -> None:
    for fn_sql in UPGRADE_FUNCTIONS:
        op.execute(fn_sql)

    op.execute("REVOKE ALL ON FUNCTION zo.worker_reclaim_expired_leases() FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION zo.worker_reclaim_expired_leases() TO zo_worker, zo_scheduler")

    op.execute("REVOKE ALL ON FUNCTION zo.worker_claim_next_job(uuid, integer) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION zo.worker_claim_next_job(uuid, integer) TO zo_worker")

    op.execute("REVOKE ALL ON FUNCTION zo.ws_consume_stream_ticket(uuid, bytea, text) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION zo.ws_consume_stream_ticket(uuid, bytea, text) TO zo_auth")


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS zo.ws_consume_stream_ticket(uuid, bytea, text)")
    op.execute("DROP FUNCTION IF EXISTS zo.worker_claim_next_job(uuid, integer)")
    op.execute("DROP FUNCTION IF EXISTS zo.worker_reclaim_expired_leases()")
