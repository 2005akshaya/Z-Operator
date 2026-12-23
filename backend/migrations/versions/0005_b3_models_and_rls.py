"""B3 model catalog seed and hardened RLS for models, providers, quotas, and voice transcripts.

Revision ID: 0005_b3_models_and_rls
Revises: 0004_resource_rls_hardening
"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0005_b3_models_and_rls"
down_revision: str | Sequence[str] | None = "0004_resource_rls_hardening"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CATALOG_MODELS: tuple[tuple[str, str, str, bool, bool], ...] = (
    (
        "ollama",
        "qwen2.5:3b-instruct",
        '["plan", "extract", "classify", "local"]',
        True,
        True,
    ),
    (
        "gemini",
        "gemini-2.0-flash-lite",
        '["plan", "extract", "classify", "multilingual"]',
        True,
        True,
    ),
    (
        "groq",
        "llama-3.1-8b-instant",
        '["plan", "extract", "classify", "fast"]',
        True,
        True,
    ),
    (
        "ollama",
        "whisper-small-local",
        '["asr", "multilingual", "tamil", "hindi", "english", "local"]',
        True,
        True,
    ),
    (
        "groq",
        "whisper-large-v3-turbo",
        '["asr", "multilingual", "tamil", "hindi", "english"]',
        True,
        True,
    ),
)

B3_TABLES: tuple[str, ...] = (
    "model_preferences",
    "provider_connections",
    "voice_transcripts",
    "model_calls",
    "quota_windows",
    "resource_reservations",
    "usage_events",
)


def upgrade() -> None:
    # 1. Seed free-eligible model catalog (zero API keys stored)
    for provider, model_key, caps, enabled, free_eligible in CATALOG_MODELS:
        op.execute(
            f"INSERT INTO zo.model_catalog (provider, model_key, capabilities, enabled, free_eligible, checked_at) "
            f"VALUES ('{provider}', '{model_key}', '{caps}'::jsonb, {str(enabled).lower()}, {str(free_eligible).lower()}, now()) "
            f"ON CONFLICT (provider, model_key) DO NOTHING"
        )

    # 2. Replace generic permissive policies on B3 tables with scoped RLS
    for tbl in B3_TABLES:
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_crud ON zo.{tbl}")
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_select ON zo.{tbl}")
        op.execute(f"DROP POLICY IF EXISTS {tbl}_tenant_insert ON zo.{tbl}")

    # model_preferences: member reads own + workspace default; writes own or AD writes workspace default
    op.execute(
        "CREATE POLICY model_preferences_select ON zo.model_preferences FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR member_id IS NULL OR member_id = zo.ctx_member_id() "
        "       OR zo.has_capability('workspace.manage') OR zo.has_capability('provider.manage'))"
    )
    op.execute(
        "CREATE POLICY model_preferences_write ON zo.model_preferences FOR ALL TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR member_id = zo.ctx_member_id() "
        "       OR (member_id IS NULL AND (zo.has_capability('workspace.manage') OR zo.has_capability('provider.manage')))) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR member_id = zo.ctx_member_id() "
        "            OR (member_id IS NULL AND (zo.has_capability('workspace.manage') OR zo.has_capability('provider.manage'))))"
    )

    # provider_connections: all active members can read safe status/allowed_classes for availability; AD writes
    op.execute(
        "CREATE POLICY provider_connections_select ON zo.provider_connections FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY provider_connections_write ON zo.provider_connections FOR ALL TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('provider.manage') OR zo.has_capability('workspace.manage')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('provider.manage') OR zo.has_capability('workspace.manage'))"
    )

    # voice_transcripts: strictly own member (or audit.read / worker)
    op.execute(
        "CREATE POLICY voice_transcripts_select ON zo.voice_transcripts FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR owner_id = zo.ctx_member_id() OR zo.has_capability('audit.read'))"
    )
    op.execute(
        "CREATE POLICY voice_transcripts_write ON zo.voice_transcripts FOR ALL TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR (owner_id = zo.ctx_member_id() AND zo.has_capability('task.write'))) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR (owner_id = zo.ctx_member_id() AND zo.has_capability('task.write')))"
    )

    # model_calls (append-only): scoped to readable run/task or audit.read
    op.execute(
        "CREATE POLICY model_calls_select ON zo.model_calls FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('audit.read') "
        "       OR (run_id IS NOT NULL AND zo.can_read_run(workspace_id, run_id)) "
        "       OR (task_id IS NOT NULL AND zo.can_read_task(workspace_id, task_id)))"
    )
    op.execute(
        "CREATE POLICY model_calls_insert ON zo.model_calls FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_valid())"
    )

    # quota_windows & resource_reservations
    op.execute(
        "CREATE POLICY quota_windows_select ON zo.quota_windows FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY quota_windows_write ON zo.quota_windows FOR ALL TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('provider.manage') "
        "       OR zo.has_capability('task.write') OR zo.has_capability('run.start')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('provider.manage') "
        "            OR zo.has_capability('task.write') OR zo.has_capability('run.start'))"
    )
    op.execute(
        "CREATE POLICY resource_reservations_select ON zo.resource_reservations FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY resource_reservations_write ON zo.resource_reservations FOR ALL TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('provider.manage') "
        "       OR zo.has_capability('task.write') OR zo.has_capability('run.start')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('provider.manage') "
        "            OR zo.has_capability('task.write') OR zo.has_capability('run.start'))"
    )

    # usage_events (append-only)
    op.execute(
        "CREATE POLICY usage_events_select ON zo.usage_events FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY usage_events_insert ON zo.usage_events FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_valid())"
    )

    # Extend jobs_select so requesters can poll GET /operations/{id} for their own voice/provider jobs
    op.execute("DROP POLICY IF EXISTS jobs_select ON zo.jobs")
    op.execute(
        "CREATE POLICY jobs_select ON zo.jobs FOR SELECT TO zo_api, zo_worker "
        "USING ("
        "  zo.ctx_principal_kind() = 'worker' "
        "  OR zo.has_capability('audit.read') "
        "  OR (run_id IS NOT NULL AND zo.can_read_run(workspace_id, run_id)) "
        "  OR (payload ? 'task_id' AND zo.can_read_task(workspace_id, (payload->>'task_id')::uuid)) "
        "  OR (payload ? 'requester_id' AND (payload->>'requester_id')::uuid = zo.ctx_member_id())"
        ")"
    )


def downgrade() -> None:
    for tbl in B3_TABLES:
        op.execute(
            f"DO $$ DECLARE r record; BEGIN "
            f"FOR r IN SELECT policyname FROM pg_policies WHERE schemaname = 'zo' AND tablename = '{tbl}' "
            f"  AND policyname NOT IN ('{tbl}_definer', '{tbl}_tenant') LOOP "
            f"  EXECUTE format('DROP POLICY IF EXISTS %I ON zo.{tbl}', r.policyname); "
            f"END LOOP; END $$;"
        )
        if tbl in ("model_calls", "usage_events"):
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
