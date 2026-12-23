"""Forward RLS hardening for B1/B2 tasks, runs, nested resources, artifacts, and jobs (Doc 04 §5 & Doc 05 v1.1).

Revision ID: 0004_resource_rls_hardening
Revises: 0003_worker_queue_stream
"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0004_resource_rls_hardening"
down_revision: str | Sequence[str] | None = "0003_worker_queue_stream"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

HELPER_FUNCTIONS_SQL: tuple[str, ...] = (
    """
    CREATE OR REPLACE FUNCTION zo.has_resource_grant(p_kind text, p_resource_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT EXISTS (
        SELECT 1 FROM zo.resource_grants rg
        WHERE rg.workspace_id = zo.ctx_workspace()
          AND rg.member_id = zo.ctx_member_id()
          AND rg.resource_kind = p_kind
          AND rg.resource_id = p_resource_id
          AND rg.revoked_at IS NULL
          AND (rg.expires_at IS NULL OR rg.expires_at > now())
      );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_read_task(p_workspace_id uuid, p_task_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR zo.has_capability('audit.read')
           OR (
             zo.has_capability('task.read')
             AND (
               EXISTS (
                 SELECT 1 FROM zo.tasks t
                 WHERE t.workspace_id = p_workspace_id
                   AND t.id = p_task_id
                   AND t.owner_id = zo.ctx_member_id()
               )
               OR zo.has_resource_grant('task', p_task_id)
             )
           )
         );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_write_task(p_workspace_id uuid, p_task_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR (
             zo.has_capability('task.write')
             AND (
               EXISTS (
                 SELECT 1 FROM zo.tasks t
                 WHERE t.workspace_id = p_workspace_id
                   AND t.id = p_task_id
                   AND t.owner_id = zo.ctx_member_id()
               )
               OR zo.has_resource_grant('task', p_task_id)
             )
           )
         );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_read_run(p_workspace_id uuid, p_run_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR zo.has_capability('audit.read')
           OR (
             zo.has_capability('run.read')
             AND (
               EXISTS (
                 SELECT 1 FROM zo.runs r
                 WHERE r.workspace_id = p_workspace_id
                   AND r.id = p_run_id
                   AND (
                     r.owner_id = zo.ctx_member_id()
                     OR zo.has_resource_grant('run', r.id)
                     OR zo.has_resource_grant('task', r.task_id)
                   )
               )
             )
           )
         );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_control_run(p_workspace_id uuid, p_run_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR (
             zo.has_capability('run.control')
             AND EXISTS (
               SELECT 1 FROM zo.runs r
               WHERE r.workspace_id = p_workspace_id
                 AND r.id = p_run_id
                 AND (
                   r.owner_id = zo.ctx_member_id()
                   OR zo.has_resource_grant('run', r.id)
                 )
             )
           )
         );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_read_artifact(p_workspace_id uuid, p_artifact_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR zo.has_capability('audit.read')
           OR EXISTS (
             SELECT 1 FROM zo.artifacts a
             WHERE a.workspace_id = p_workspace_id
               AND a.id = p_artifact_id
               AND a.owner_id = zo.ctx_member_id()
           )
           OR EXISTS (
             SELECT 1 FROM zo.reports rep
             WHERE rep.workspace_id = p_workspace_id
               AND rep.artifact_id = p_artifact_id
               AND (zo.has_capability('data.read') OR zo.has_capability('report.read'))
               AND zo.can_read_run(rep.workspace_id, rep.run_id)
           )
           OR EXISTS (
             SELECT 1 FROM zo.task_inputs ti
             WHERE ti.workspace_id = p_workspace_id
               AND ti.artifact_id = p_artifact_id
               AND zo.can_read_task(ti.workspace_id, ti.task_id)
           )
         );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_read_plan(p_workspace_id uuid, p_plan_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT EXISTS (
        SELECT 1 FROM zo.plan_versions pv
        WHERE pv.workspace_id = p_workspace_id
          AND pv.id = p_plan_id
          AND zo.can_read_task(pv.workspace_id, pv.task_id)
      );
    $$;
    """,
)

HARDENED_TABLES: tuple[str, ...] = (
    "tasks",
    "task_sites",
    "task_inputs",
    "clarifications",
    "plan_versions",
    "plan_confirmations",
    "run_steps",
    "run_items",
    "run_events",
    "evidence",
    "verification_checks",
    "control_commands",
    "dataset_rows",
    "artifacts",
    "jobs",
)


def upgrade() -> None:
    for fn_sql in HELPER_FUNCTIONS_SQL:
        op.execute(fn_sql)

    for sig in (
        "zo.has_resource_grant(text, uuid)",
        "zo.can_read_task(uuid, uuid)",
        "zo.can_write_task(uuid, uuid)",
        "zo.can_read_artifact(uuid, uuid)",
        "zo.can_read_plan(uuid, uuid)",
    ):
        op.execute(f"REVOKE ALL ON FUNCTION {sig} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {sig} TO zo_api, zo_worker")

    # Drop generic permissive policies from 0002 on hardened B2 tables
    for tbl in HARDENED_TABLES:
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_crud ON zo.{tbl}")
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_select ON zo.{tbl}")
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_insert ON zo.{tbl}")

    # tasks
    op.execute(
        "CREATE POLICY tasks_select ON zo.tasks FOR SELECT TO zo_api, zo_worker "
        "USING (zo.can_read_task(workspace_id, id))"
    )
    op.execute(
        "CREATE POLICY tasks_insert ON zo.tasks FOR INSERT TO zo_api "
        "WITH CHECK (zo.has_capability('task.write') AND owner_id = zo.ctx_member_id())"
    )
    op.execute(
        "CREATE POLICY tasks_update ON zo.tasks FOR UPDATE TO zo_api, zo_worker "
        "USING (zo.can_write_task(workspace_id, id)) "
        "WITH CHECK (zo.can_write_task(workspace_id, id))"
    )

    # task_sites, task_inputs, clarifications
    for tbl in ("task_sites", "task_inputs", "clarifications"):
        op.execute(
            f"CREATE POLICY {tbl}_select ON zo.{tbl} FOR SELECT TO zo_api, zo_worker "
            "USING (zo.can_read_task(workspace_id, task_id))"
        )
        op.execute(
            f"CREATE POLICY {tbl}_write ON zo.{tbl} FOR ALL TO zo_api, zo_worker "
            "USING (zo.can_write_task(workspace_id, task_id)) "
            "WITH CHECK (zo.can_write_task(workspace_id, task_id))"
        )

    # plan_versions (append-only)
    op.execute(
        "CREATE POLICY plan_versions_select ON zo.plan_versions FOR SELECT TO zo_api, zo_worker "
        "USING (zo.can_read_task(workspace_id, task_id))"
    )
    op.execute(
        "CREATE POLICY plan_versions_insert ON zo.plan_versions FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.can_write_task(workspace_id, task_id))"
    )

    # plan_confirmations (append-only)
    op.execute(
        "CREATE POLICY plan_confirmations_select ON zo.plan_confirmations FOR SELECT TO zo_api, zo_worker "
        "USING (zo.can_read_plan(workspace_id, plan_id))"
    )
    op.execute(
        "CREATE POLICY plan_confirmations_insert ON zo.plan_confirmations FOR INSERT TO zo_api "
        "WITH CHECK (zo.has_capability('plan.confirm') AND member_id = zo.ctx_member_id() AND zo.can_read_plan(workspace_id, plan_id))"
    )

    # run_steps, run_items, control_commands
    for tbl in ("run_steps", "run_items", "control_commands"):
        op.execute(
            f"CREATE POLICY {tbl}_select ON zo.{tbl} FOR SELECT TO zo_api, zo_worker "
            "USING (zo.can_read_run(workspace_id, run_id))"
        )
        op.execute(
            f"CREATE POLICY {tbl}_write ON zo.{tbl} FOR ALL TO zo_api, zo_worker "
            "USING (zo.ctx_principal_kind() = 'worker' OR zo.can_control_run(workspace_id, run_id) "
            "       OR (zo.has_capability('run.start') AND zo.can_read_run(workspace_id, run_id))) "
            "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.can_control_run(workspace_id, run_id) "
            "            OR (zo.has_capability('run.start') AND zo.can_read_run(workspace_id, run_id)))"
        )

    # dataset_rows (requires data.read + can_read_run)
    op.execute(
        "CREATE POLICY dataset_rows_select ON zo.dataset_rows FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR (zo.has_capability('data.read') AND zo.can_read_run(workspace_id, run_id)))"
    )
    op.execute(
        "CREATE POLICY dataset_rows_write ON zo.dataset_rows FOR ALL TO zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker') WITH CHECK (zo.ctx_principal_kind() = 'worker')"
    )

    # run_events, evidence, verification_checks (append-only)
    for tbl in ("run_events", "evidence", "verification_checks"):
        op.execute(
            f"CREATE POLICY {tbl}_select ON zo.{tbl} FOR SELECT TO zo_api, zo_worker "
            "USING (zo.can_read_run(workspace_id, run_id))"
        )
        op.execute(
            f"CREATE POLICY {tbl}_insert ON zo.{tbl} FOR INSERT TO zo_api, zo_worker "
            "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.can_control_run(workspace_id, run_id) "
            "            OR (zo.has_capability('run.start') AND zo.can_read_run(workspace_id, run_id)))"
        )

    # artifacts
    op.execute(
        "CREATE POLICY artifacts_select ON zo.artifacts FOR SELECT TO zo_api, zo_worker "
        "USING (zo.can_read_artifact(workspace_id, id))"
    )
    op.execute(
        "CREATE POLICY artifacts_insert ON zo.artifacts FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR (owner_id = zo.ctx_member_id() "
        "            AND (zo.has_capability('task.write') OR zo.has_capability('workflow.write') OR zo.has_capability('run.control'))))"
    )
    op.execute(
        "CREATE POLICY artifacts_update ON zo.artifacts FOR UPDATE TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR owner_id = zo.ctx_member_id() OR zo.has_capability('retention.manage')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR owner_id = zo.ctx_member_id() OR zo.has_capability('retention.manage'))"
    )

    # jobs (scoped to run/task ownership or audit.read; worker full tenant access)
    op.execute(
        "CREATE POLICY jobs_select ON zo.jobs FOR SELECT TO zo_api, zo_worker "
        "USING ("
        "  zo.ctx_principal_kind() = 'worker' "
        "  OR zo.has_capability('audit.read') "
        "  OR (run_id IS NOT NULL AND zo.can_read_run(workspace_id, run_id)) "
        "  OR (payload ? 'task_id' AND zo.can_read_task(workspace_id, (payload->>'task_id')::uuid))"
        ")"
    )
    op.execute(
        "CREATE POLICY jobs_insert ON zo.jobs FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY jobs_update ON zo.jobs FOR UPDATE TO zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker') WITH CHECK (zo.ctx_principal_kind() = 'worker')"
    )


def downgrade() -> None:
    for tbl in HARDENED_TABLES:
        op.execute(
            f"DO $$ DECLARE r record; BEGIN "
            f"FOR r IN SELECT policyname FROM pg_policies WHERE schemaname = 'zo' AND tablename = '{tbl}' "
            f"  AND policyname NOT IN ('{tbl}_definer', '{tbl}_tenant') LOOP "
            f"  EXECUTE format('DROP POLICY IF EXISTS %I ON zo.{tbl}', r.policyname); "
            f"END LOOP; END $$;"
        )
        if tbl in ("plan_versions", "plan_confirmations", "run_events", "evidence", "verification_checks"):
            op.execute(
                f"CREATE POLICY {tbl}_tenant_select ON zo.{tbl} FOR SELECT TO zo_api, zo_worker "
                "USING (zo.ctx_principal_valid())"
            )
            op.execute(
                f"CREATE POLICY {tbl}_tenant_insert ON zo.{tbl} FOR INSERT TO zo_api, zo_worker "
                "WITH CHECK (zo.ctx_principal_valid())"
            )
        else:
            op.execute(
                f"CREATE POLICY {tbl}_tenant_crud ON zo.{tbl} FOR ALL TO zo_api, zo_worker "
                "USING (zo.ctx_principal_valid()) WITH CHECK (zo.ctx_principal_valid())"
            )

    for fn in (
        "zo.can_read_plan(uuid, uuid)",
        "zo.can_read_artifact(uuid, uuid)",
        "zo.can_write_task(uuid, uuid)",
        "zo.can_read_task(uuid, uuid)",
        "zo.has_resource_grant(text, uuid)",
    ):
        op.execute(f"DROP FUNCTION IF EXISTS {fn}")
