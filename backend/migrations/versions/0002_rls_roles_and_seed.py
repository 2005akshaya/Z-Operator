"""RLS policies, least-privilege grants, SECURITY DEFINER auth/bootstrap functions, and permissions seed.

Revision ID: 0002_rls_roles_and_seed
Revises: 0001_initial_90_tables
"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0002_rls_roles_and_seed"
down_revision: str | Sequence[str] | None = "0001_initial_90_tables"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# All 84 tenant tables (63 mutable T + 21 append-only A)
MUTABLE_TENANT_TABLES: tuple[str, ...] = (
    "memberships",
    "roles",
    "role_permissions",
    "member_roles",
    "resource_grants",
    "invitations",
    "workspace_settings",
    "site_scopes",
    "devices",
    "pairing_requests",
    "device_tokens",
    "credential_refs",
    "credential_grants",
    "model_preferences",
    "provider_connections",
    "artifacts",
    "tasks",
    "task_sites",
    "task_inputs",
    "voice_transcripts",
    "clarifications",
    "workflows",
    "workflow_versions",
    "templates",
    "employees",
    "schedules",
    "trigger_occurrences",
    "goal_monitors",
    "runs",
    "browser_sessions",
    "run_steps",
    "run_items",
    "agent_subtasks",
    "jobs",
    "approval_requests",
    "action_grants",
    "action_attempts",
    "outbox",
    "control_commands",
    "datasets",
    "dataset_rows",
    "form_mappings",
    "reports",
    "recordings",
    "discovery_signals",
    "discovery_candidates",
    "monitor_checks",
    "simulations",
    "recovery_requests",
    "corrections",
    "skills",
    "skill_versions",
    "exceptions",
    "notifications",
    "notification_preferences",
    "notification_deliveries",
    "quota_windows",
    "resource_reservations",
    "roi_baselines",
    "idempotency_records",
    "deletion_jobs",
    "webhook_secrets",
    "stream_tickets",
)

APPEND_ONLY_TENANT_TABLES: tuple[str, ...] = (
    "policy_versions",
    "plan_versions",
    "plan_confirmations",
    "browser_observations",
    "action_proposals",
    "policy_decisions",
    "approval_decisions",
    "run_checkpoints",
    "run_events",
    "recording_events",
    "consents",
    "evidence",
    "verification_checks",
    "change_receipts",
    "run_skill_uses",
    "exception_resolutions",
    "model_calls",
    "usage_events",
    "roi_snapshots",
    "audit_events",
    "runner_messages",
)

ALL_TENANT_TABLES: tuple[str, ...] = MUTABLE_TENANT_TABLES + APPEND_ONLY_TENANT_TABLES

# Tables with bespoke permissive RLS policies below
CUSTOM_POLICY_TABLES: frozenset[str] = frozenset({
    "memberships",
    "roles",
    "role_permissions",
    "member_roles",
    "resource_grants",
    "invitations",
    "policy_versions",
    "workspace_settings",
    "site_scopes",
    "consents",
    "audit_events",
    "runs",
    "datasets",
    "reports",
    "change_receipts",
    "deletion_jobs",
})

CANONICAL_PERMISSIONS: tuple[tuple[str, str], ...] = (
    # Owner / admin capabilities (no implicit execution or approval)
    ("workspace.manage", "Manage workspace metadata and settings"),
    ("members.manage", "Manage workspace memberships, invitations, roles, and grants"),
    ("policy.manage", "Create and activate workspace policy versions and site scopes"),
    ("provider.manage", "Configure AI model provider connections"),
    ("vault.manage", "Manage workspace credential vault policies"),
    ("retention.manage", "Manage retention and workspace-wide deletion jobs"),
    ("audit.read", "Read redacted workspace security audit trail"),
    # Operator capabilities
    ("task.read", "Read assigned or owned tasks"),
    ("task.write", "Create, update, and archive tasks"),
    ("plan.confirm", "Confirm or reject compiled task plans"),
    ("run.start", "Start and rerun task executions"),
    ("run.read", "Read run state, steps, items, events, and changes"),
    ("run.control", "Pause, resume, cancel, and take over runs"),
    ("data.read", "Read extracted datasets and rows"),
    ("report.read", "Read and download generated reports"),
    ("report.create", "Request generation of new reports"),
    ("workflow.read", "Read workflows and templates"),
    ("schedule.manage", "Manage schedules and triggers"),
    ("employee.manage", "Manage digital employees"),
    ("goal.manage", "Manage continuous goal monitors"),
    ("discovery.manage", "Review and decide proactive discovery candidates"),
    ("simulation.create", "Run dry-run simulations"),
    ("recovery.request", "Propose and manage undo/recovery requests"),
    ("correction.create", "Submit teach-by-correction feedback"),
    ("exception.resolve", "Resolve run exceptions"),
    ("roi.read", "Read ROI summaries and usage metrics"),
    ("roi.write", "Create and edit ROI baselines"),
    ("device.manage", "Pair and manage own or assigned devices"),
    # Workflow editor capabilities
    ("workflow.write", "Create and edit draft workflows"),
    ("workflow.publish", "Validate and publish immutable workflow versions"),
    ("template.manage", "Create, edit, and instantiate workflow templates"),
    ("recording.manage", "Start, stop, and convert browser recordings"),
    ("skill.manage", "Author, test, and approve site skills"),
    ("correction.read", "Read operator corrections for workflow/skill authoring"),
    # Approver capabilities
    ("approval.read", "Inspect assigned approval requests and evidence"),
    ("approval.decide", "Approve, reject, or request revision on sensitive actions"),
)

HELPER_AND_AUTH_FUNCTIONS_SQL: tuple[str, ...] = (
    # Context accessors (transaction-local via SET LOCAL; fail closed when unset)
    """
    CREATE OR REPLACE FUNCTION zo.ctx_workspace() RETURNS uuid
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('zo.workspace_id', true), '')::uuid;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.ctx_member_id() RETURNS uuid
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('zo.member_id', true), '')::uuid;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.ctx_user_id() RETURNS uuid
    LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('zo.user_id', true), '')::uuid;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.ctx_principal_kind() RETURNS text
    LANGUAGE sql STABLE AS $$
      SELECT COALESCE(NULLIF(current_setting('zo.principal_kind', true), ''), 'member');
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.ctx_principal_valid() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT CASE
        WHEN zo.ctx_workspace() IS NULL THEN false
        WHEN zo.ctx_principal_kind() = 'worker' THEN true
        WHEN zo.ctx_member_id() IS NULL THEN false
        ELSE EXISTS (
          SELECT 1
          FROM zo.memberships m
          WHERE m.workspace_id = zo.ctx_workspace()
            AND m.id = zo.ctx_member_id()
            AND m.status = 'active'
        )
      END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.has_capability(p_code text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT CASE
        WHEN zo.ctx_workspace() IS NULL THEN false
        WHEN zo.ctx_principal_kind() = 'worker' THEN false
        WHEN zo.ctx_member_id() IS NULL THEN false
        ELSE EXISTS (
          SELECT 1
          FROM zo.memberships m
          JOIN zo.member_roles mr
            ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id
          JOIN zo.role_permissions rp
            ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id
          JOIN zo.permissions p
            ON p.id = rp.permission_id
          WHERE m.workspace_id = zo.ctx_workspace()
            AND m.id = zo.ctx_member_id()
            AND m.status = 'active'
            AND p.code = p_code
        )
      END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_read_run(p_workspace_id uuid, p_run_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR zo.has_capability('run.read')
           OR zo.has_capability('audit.read')
           OR EXISTS (
             SELECT 1 FROM zo.runs r
             WHERE r.workspace_id = p_workspace_id
               AND r.id = p_run_id
               AND r.owner_id = zo.ctx_member_id()
           )
           OR EXISTS (
             SELECT 1 FROM zo.resource_grants rg
             WHERE rg.workspace_id = p_workspace_id
               AND rg.member_id = zo.ctx_member_id()
               AND rg.resource_kind = 'run'
               AND rg.resource_id = p_run_id
               AND rg.revoked_at IS NULL
               AND (rg.expires_at IS NULL OR rg.expires_at > now())
           )
         );
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_create_run(p_workspace_id uuid, p_task_id uuid, p_owner_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND p_owner_id = zo.ctx_member_id()
         AND zo.has_capability('run.start');
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.can_control_run(p_workspace_id uuid, p_run_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT p_workspace_id = zo.ctx_workspace()
         AND zo.ctx_principal_valid()
         AND (
           zo.ctx_principal_kind() = 'worker'
           OR zo.has_capability('run.control')
         );
    $$;
    """,
    # Narrow SECURITY DEFINER functions for zo_auth (identity, sessions, account tokens, workspace bootstrap)
    """
    CREATE OR REPLACE FUNCTION zo.auth_register_user(
      p_email citext,
      p_name text,
      p_password_hash text,
      p_locale text,
      p_timezone text
    ) RETURNS TABLE(
      id uuid, email citext, name text, locale text, timezone text,
      status text, verified_at timestamptz, created_at timestamptz, updated_at timestamptz
    )
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    BEGIN
      RETURN QUERY
      INSERT INTO zo.users (email, name, password_hash, status, locale, timezone)
      VALUES (p_email, p_name, p_password_hash, 'active', p_locale, p_timezone)
      RETURNING zo.users.id, zo.users.email, zo.users.name, zo.users.locale,
                zo.users.timezone, zo.users.status, zo.users.verified_at,
                zo.users.created_at, zo.users.updated_at;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_get_user_by_email(p_email citext)
    RETURNS TABLE(
      id uuid, email citext, name text, password_hash text, locale text, timezone text,
      status text, verified_at timestamptz
    )
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT u.id, u.email, u.name, u.password_hash, u.locale, u.timezone, u.status, u.verified_at
      FROM zo.users u
      WHERE u.email = p_email;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_get_user_by_id(p_user_id uuid)
    RETURNS TABLE(
      id uuid, email citext, name text, locale text, timezone text,
      status text, verified_at timestamptz
    )
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT u.id, u.email, u.name, u.locale, u.timezone, u.status, u.verified_at
      FROM zo.users u
      WHERE u.id = p_user_id;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_update_user_profile(
      p_user_id uuid,
      p_name text,
      p_locale text,
      p_timezone text
    ) RETURNS TABLE(
      id uuid, email citext, name text, locale text, timezone text,
      status text, verified_at timestamptz
    )
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    BEGIN
      RETURN QUERY
      UPDATE zo.users u
      SET name = COALESCE(p_name, u.name),
          locale = COALESCE(p_locale, u.locale),
          timezone = COALESCE(p_timezone, u.timezone)
      WHERE u.id = p_user_id AND u.status = 'active'
      RETURNING u.id, u.email, u.name, u.locale, u.timezone, u.status, u.verified_at;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_create_session(
      p_user_id uuid,
      p_token_hash bytea,
      p_csrf_hash bytea,
      p_expires_at timestamptz,
      p_rotated_from uuid DEFAULT NULL
    ) RETURNS TABLE(id uuid, user_id uuid, expires_at timestamptz, created_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    BEGIN
      RETURN QUERY
      INSERT INTO zo.auth_sessions (user_id, token_hash, csrf_hash, expires_at, rotated_from)
      VALUES (p_user_id, p_token_hash, p_csrf_hash, p_expires_at, p_rotated_from)
      RETURNING zo.auth_sessions.id, zo.auth_sessions.user_id,
                zo.auth_sessions.expires_at, zo.auth_sessions.created_at;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_get_session_by_token_hash(p_token_hash bytea)
    RETURNS TABLE(
      session_id uuid, user_id uuid, csrf_hash bytea, expires_at timestamptz,
      revoked_at timestamptz, email citext, name text, locale text, timezone text,
      user_status text, verified_at timestamptz
    )
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT s.id, s.user_id, s.csrf_hash, s.expires_at, s.revoked_at,
             u.email, u.name, u.locale, u.timezone, u.status, u.verified_at
      FROM zo.auth_sessions s
      JOIN zo.users u ON u.id = s.user_id
      WHERE s.token_hash = p_token_hash;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_revoke_session(p_session_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      UPDATE zo.auth_sessions
      SET revoked_at = COALESCE(revoked_at, now())
      WHERE id = p_session_id;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_revoke_all_user_sessions(p_user_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      UPDATE zo.auth_sessions
      SET revoked_at = COALESCE(revoked_at, now())
      WHERE user_id = p_user_id AND revoked_at IS NULL;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_create_account_token(
      p_user_id uuid,
      p_token_hash bytea,
      p_purpose text,
      p_expires_at timestamptz
    ) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    DECLARE
      v_id uuid;
    BEGIN
      INSERT INTO zo.account_tokens (user_id, token_hash, purpose, expires_at)
      VALUES (p_user_id, p_token_hash, p_purpose, p_expires_at)
      RETURNING id INTO v_id;
      RETURN v_id;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_consume_account_token(
      p_token_hash bytea,
      p_purpose text
    ) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    DECLARE
      v_user_id uuid;
    BEGIN
      UPDATE zo.account_tokens
      SET used_at = now()
      WHERE token_hash = p_token_hash
        AND purpose = p_purpose
        AND used_at IS NULL
        AND expires_at > now()
      RETURNING user_id INTO v_user_id;
      RETURN v_user_id;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_set_user_password(
      p_user_id uuid,
      p_password_hash text
    ) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      UPDATE zo.users
      SET password_hash = p_password_hash
      WHERE id = p_user_id AND status = 'active';
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_mark_email_verified(p_user_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      UPDATE zo.users
      SET verified_at = COALESCE(verified_at, now())
      WHERE id = p_user_id AND status = 'active';
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_list_user_workspaces(p_user_id uuid)
    RETURNS TABLE(
      id uuid, name text, slug citext, kind text, plane text, status text,
      revision bigint, created_at timestamptz
    )
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT w.id, w.name, w.slug, w.kind, w.plane, w.status, w.revision, w.created_at
      FROM zo.workspaces w
      JOIN zo.memberships m ON m.workspace_id = w.id
      WHERE m.user_id = p_user_id
        AND m.status = 'active'
        AND w.status = 'active'
      ORDER BY w.created_at DESC, w.id DESC;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_resolve_member(p_user_id uuid, p_workspace_id uuid)
    RETURNS TABLE(member_id uuid, status text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT m.id, m.status
      FROM zo.memberships m
      JOIN zo.workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = p_user_id
        AND m.workspace_id = p_workspace_id
        AND w.status <> 'deleted';
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.bootstrap_create_workspace(
      p_user_id uuid,
      p_name text,
      p_slug citext,
      p_kind text,
      p_plane text,
      p_default_rules jsonb,
      p_rules_digest bytea
    ) RETURNS TABLE(
      workspace_id uuid, name text, slug citext, kind text, plane text,
      status text, revision bigint, member_id uuid
    )
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    DECLARE
      v_ws_id uuid;
      v_member_id uuid;
      v_owner_role_id uuid;
      v_admin_role_id uuid;
      v_operator_role_id uuid;
      v_editor_role_id uuid;
      v_approver_role_id uuid;
      v_viewer_role_id uuid;
      v_policy_id uuid;
    BEGIN
      INSERT INTO zo.workspaces (name, slug, kind, plane, status, revision)
      VALUES (p_name, p_slug, p_kind, p_plane, 'active', 1)
      RETURNING zo.workspaces.id INTO v_ws_id;

      INSERT INTO zo.memberships (workspace_id, user_id, status, joined_at, revision)
      VALUES (v_ws_id, p_user_id, 'active', now(), 1)
      RETURNING zo.memberships.id INTO v_member_id;

      -- Create builtin roles enforcing strict Document 04 §5 separation of duties
      INSERT INTO zo.roles (workspace_id, key, label, builtin, revision)
      VALUES (v_ws_id, 'owner', 'Owner', true, 1) RETURNING id INTO v_owner_role_id;
      INSERT INTO zo.roles (workspace_id, key, label, builtin, revision)
      VALUES (v_ws_id, 'admin', 'Admin', true, 1) RETURNING id INTO v_admin_role_id;
      INSERT INTO zo.roles (workspace_id, key, label, builtin, revision)
      VALUES (v_ws_id, 'operator', 'Operator', true, 1) RETURNING id INTO v_operator_role_id;
      INSERT INTO zo.roles (workspace_id, key, label, builtin, revision)
      VALUES (v_ws_id, 'workflow_editor', 'Workflow Editor', true, 1) RETURNING id INTO v_editor_role_id;
      INSERT INTO zo.roles (workspace_id, key, label, builtin, revision)
      VALUES (v_ws_id, 'approver', 'Approver', true, 1) RETURNING id INTO v_approver_role_id;
      INSERT INTO zo.roles (workspace_id, key, label, builtin, revision)
      VALUES (v_ws_id, 'viewer', 'Viewer / Auditor', true, 1) RETURNING id INTO v_viewer_role_id;

      -- Owner & Admin capabilities: strictly governance (NO run.start, run.control, approval.decide)
      INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id)
      SELECT v_ws_id, v_owner_role_id, p.id FROM zo.permissions p
      WHERE p.code IN (
        'workspace.manage','members.manage','policy.manage','provider.manage',
        'vault.manage','retention.manage','audit.read'
      );
      INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id)
      SELECT v_ws_id, v_admin_role_id, p.id FROM zo.permissions p
      WHERE p.code IN (
        'workspace.manage','members.manage','policy.manage','provider.manage',
        'vault.manage','retention.manage','audit.read'
      );

      -- Operator capabilities
      INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id)
      SELECT v_ws_id, v_operator_role_id, p.id FROM zo.permissions p
      WHERE p.code IN (
        'task.read','task.write','plan.confirm','run.start','run.read','run.control',
        'data.read','report.read','report.create','workflow.read','schedule.manage',
        'employee.manage','goal.manage','discovery.manage','simulation.create',
        'recovery.request','correction.create','exception.resolve','roi.read',
        'roi.write','device.manage'
      );

      -- Workflow editor capabilities (no implicit execute)
      INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id)
      SELECT v_ws_id, v_editor_role_id, p.id FROM zo.permissions p
      WHERE p.code IN (
        'workflow.read','workflow.write','workflow.publish','template.manage',
        'recording.manage','skill.manage','correction.read'
      );

      -- Approver capabilities
      INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id)
      SELECT v_ws_id, v_approver_role_id, p.id FROM zo.permissions p
      WHERE p.code IN ('approval.read','approval.decide');

      -- Viewer / auditor capabilities
      INSERT INTO zo.role_permissions (workspace_id, role_id, permission_id)
      SELECT v_ws_id, v_viewer_role_id, p.id FROM zo.permissions p
      WHERE p.code IN ('task.read','run.read','workflow.read','data.read','report.read','roi.read','audit.read');

      -- Assign owner role to creator (owner alone; creator must explicitly add operator/approver if desired)
      INSERT INTO zo.member_roles (workspace_id, member_id, role_id, assigned_by)
      VALUES (v_ws_id, v_member_id, v_owner_role_id, v_member_id);

      -- Initial immutable policy version v1
      INSERT INTO zo.policy_versions (workspace_id, version, author_id, rules, digest)
      VALUES (v_ws_id, 1, v_member_id, p_default_rules, p_rules_digest)
      RETURNING id INTO v_policy_id;

      -- Initial workspace settings (free_only=true immutable)
      INSERT INTO zo.workspace_settings (
        workspace_id, policy_id, privacy_default, retention, timezone, max_runs, free_only, revision
      ) VALUES (
        v_ws_id, v_policy_id, 'internal'::zo.privacy_class,
        '{"frames_seconds": 60, "staged_days": 1, "observations_days": 7, "runs_days": 30, "audit_days": 90}'::jsonb,
        'UTC', 1, true, 1
      );

      RETURN QUERY
      SELECT w.id, w.name, w.slug, w.kind, w.plane, w.status, w.revision, v_member_id
      FROM zo.workspaces w WHERE w.id = v_ws_id;
    END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.auth_accept_invitation(
      p_user_id uuid,
      p_user_email citext,
      p_token_hash bytea
    ) RETURNS TABLE(workspace_id uuid, member_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
    #variable_conflict use_column
    DECLARE
      v_inv RECORD;
      v_member_id uuid;
    BEGIN
      SELECT i.workspace_id, i.id, i.email, i.role_id, i.inviter_id
      INTO v_inv
      FROM zo.invitations i
      WHERE i.token_hash = p_token_hash
        AND i.accepted_at IS NULL
        AND i.revoked_at IS NULL
        AND i.expires_at > now()
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN;
      END IF;

      IF v_inv.email <> p_user_email THEN
        RETURN;
      END IF;

      INSERT INTO zo.memberships (workspace_id, user_id, status, joined_at, revision)
      VALUES (v_inv.workspace_id, p_user_id, 'active', now(), 1)
      ON CONFLICT (workspace_id, user_id) DO UPDATE
        SET status = 'active', joined_at = COALESCE(zo.memberships.joined_at, now()),
            revoked_at = NULL, revision = zo.memberships.revision + 1
      RETURNING id INTO v_member_id;

      INSERT INTO zo.member_roles (workspace_id, member_id, role_id, assigned_by)
      VALUES (v_inv.workspace_id, v_member_id, v_inv.role_id, v_inv.inviter_id)
      ON CONFLICT (workspace_id, member_id, role_id) DO NOTHING;

      UPDATE zo.invitations
      SET accepted_at = now()
      WHERE workspace_id = v_inv.workspace_id AND id = v_inv.id;

      RETURN QUERY SELECT v_inv.workspace_id, v_member_id;
    END;
    $$;
    """,
)


def upgrade() -> None:
    # 1. Seed canonical permissions
    for code, desc in CANONICAL_PERMISSIONS:
        op.execute(
            f"INSERT INTO zo.permissions (code, description) VALUES ('{code}', '{desc}') "
            "ON CONFLICT (code) DO NOTHING"
        )

    # 2. Create helper & narrow SECURITY DEFINER auth/bootstrap functions
    for fn_sql in HELPER_AND_AUTH_FUNCTIONS_SQL:
        op.execute(fn_sql)

    # 3. Revoke PUBLIC execute on all SECURITY DEFINER / helper functions, grant narrowly
    definer_funcs_auth = (
        "zo.auth_register_user(citext, text, text, text, text)",
        "zo.auth_get_user_by_email(citext)",
        "zo.auth_get_user_by_id(uuid)",
        "zo.auth_update_user_profile(uuid, text, text, text)",
        "zo.auth_create_session(uuid, bytea, bytea, timestamptz, uuid)",
        "zo.auth_get_session_by_token_hash(bytea)",
        "zo.auth_revoke_session(uuid)",
        "zo.auth_revoke_all_user_sessions(uuid)",
        "zo.auth_create_account_token(uuid, bytea, text, timestamptz)",
        "zo.auth_consume_account_token(bytea, text)",
        "zo.auth_set_user_password(uuid, text)",
        "zo.auth_mark_email_verified(uuid)",
        "zo.auth_list_user_workspaces(uuid)",
        "zo.auth_resolve_member(uuid, uuid)",
        "zo.bootstrap_create_workspace(uuid, text, citext, text, text, jsonb, bytea)",
        "zo.auth_accept_invitation(uuid, citext, bytea)",
    )
    ctx_funcs = (
        "zo.ctx_workspace()",
        "zo.ctx_member_id()",
        "zo.ctx_user_id()",
        "zo.ctx_principal_kind()",
        "zo.ctx_principal_valid()",
        "zo.has_capability(text)",
        "zo.can_read_run(uuid, uuid)",
        "zo.can_create_run(uuid, uuid, uuid)",
        "zo.can_control_run(uuid, uuid)",
    )

    op.execute("REVOKE ALL ON SCHEMA zo FROM PUBLIC")
    op.execute("GRANT USAGE ON SCHEMA zo TO zo_api, zo_worker, zo_auth, zo_scheduler, zo_retention")

    for sig in definer_funcs_auth:
        op.execute(f"REVOKE ALL ON FUNCTION {sig} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {sig} TO zo_auth")

    for sig in ctx_funcs:
        op.execute(f"REVOKE ALL ON FUNCTION {sig} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {sig} TO zo_api, zo_worker")

    # 4. Table grants: least-privilege per Document 04 §5
    # Global read-only catalog grants for zo_api & zo_worker
    op.execute("GRANT SELECT ON zo.permissions, zo.model_catalog TO zo_api, zo_worker")
    # Global users safe profile join for zo_api (limited columns; password_hash excluded!)
    op.execute(
        "GRANT SELECT (id, email, name, locale, timezone, status, verified_at, created_at, updated_at) "
        "ON zo.users TO zo_api"
    )
    # Workspaces: zo_api SELECT + UPDATE (gated by RLS), zo_worker SELECT
    op.execute("GRANT SELECT, UPDATE ON zo.workspaces TO zo_api")
    op.execute("GRANT SELECT ON zo.workspaces TO zo_worker")

    # Mutable tenant tables: SELECT, INSERT, UPDATE, DELETE to zo_api, zo_worker (gated by RLS)
    for tbl in MUTABLE_TENANT_TABLES:
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON zo.{tbl} TO zo_api, zo_worker")

    # Append-only tenant tables: SELECT, INSERT ONLY; explicitly REVOKE UPDATE, DELETE
    for tbl in APPEND_ONLY_TENANT_TABLES:
        op.execute(f"GRANT SELECT, INSERT ON zo.{tbl} TO zo_api, zo_worker")
        op.execute(f"REVOKE UPDATE, DELETE ON zo.{tbl} FROM zo_api, zo_worker")

    # Retention role gets audited purge capabilities on tenant tables
    for tbl in ALL_TENANT_TABLES:
        op.execute(f"GRANT SELECT, DELETE ON zo.{tbl} TO zo_retention")

    # 5. ENABLE + FORCE ROW LEVEL SECURITY on workspaces + all 84 tenant tables
    op.execute("ALTER TABLE zo.workspaces ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE zo.workspaces FORCE ROW LEVEL SECURITY")
    # Explicit definer-scope policy for SECURITY DEFINER auth/bootstrap functions (Doc 04 §5);
    # zo_api and zo_worker are NOT members of zo_owner/zo_migrator and remain strictly gated.
    op.execute(
        "CREATE POLICY workspaces_definer ON zo.workspaces FOR ALL TO zo_owner, zo_migrator "
        "USING (true) WITH CHECK (true)"
    )
    op.execute(
        "CREATE POLICY workspaces_tenant ON zo.workspaces AS RESTRICTIVE FOR ALL TO zo_api, zo_worker "
        "USING (id = zo.ctx_workspace() AND zo.ctx_principal_valid()) "
        "WITH CHECK (id = zo.ctx_workspace() AND zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY workspaces_select ON zo.workspaces FOR SELECT TO zo_api, zo_worker "
        "USING (id = zo.ctx_workspace() AND zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY workspaces_update ON zo.workspaces FOR UPDATE TO zo_api "
        "USING (zo.has_capability('workspace.manage')) "
        "WITH CHECK (zo.has_capability('workspace.manage'))"
    )

    for tbl in ALL_TENANT_TABLES:
        op.execute(f"ALTER TABLE zo.{tbl} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE zo.{tbl} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY {tbl}_definer ON zo.{tbl} FOR ALL TO zo_owner, zo_migrator "
            "USING (true) WITH CHECK (true)"
        )
        op.execute(
            f"CREATE POLICY {tbl}_tenant ON zo.{tbl} AS RESTRICTIVE FOR ALL TO zo_api, zo_worker "
            "USING (workspace_id = zo.ctx_workspace() AND zo.ctx_principal_valid()) "
            "WITH CHECK (workspace_id = zo.ctx_workspace() AND zo.ctx_principal_valid())"
        )

    # 6. Bespoke permissive RLS policies (Document 04 §5 + v1.1 strict read policies)
    # memberships
    op.execute(
        "CREATE POLICY memberships_select ON zo.memberships FOR SELECT TO zo_api, zo_worker "
        "USING (id = zo.ctx_member_id() OR zo.has_capability('members.manage') OR zo.has_capability('audit.read') OR zo.ctx_principal_kind() = 'worker')"
    )
    op.execute(
        "CREATE POLICY memberships_write ON zo.memberships FOR ALL TO zo_api "
        "USING (zo.has_capability('members.manage')) WITH CHECK (zo.has_capability('members.manage'))"
    )

    # roles, role_permissions, member_roles
    for tbl in ("roles", "role_permissions", "member_roles"):
        op.execute(
            f"CREATE POLICY {tbl}_select ON zo.{tbl} FOR SELECT TO zo_api, zo_worker "
            "USING (zo.ctx_principal_valid())"
        )
        op.execute(
            f"CREATE POLICY {tbl}_write ON zo.{tbl} FOR ALL TO zo_api "
            "USING (zo.has_capability('members.manage')) WITH CHECK (zo.has_capability('members.manage'))"
        )

    # resource_grants
    op.execute(
        "CREATE POLICY resource_grants_select ON zo.resource_grants FOR SELECT TO zo_api, zo_worker "
        "USING (member_id = zo.ctx_member_id() OR zo.has_capability('members.manage') OR zo.ctx_principal_kind() = 'worker')"
    )
    op.execute(
        "CREATE POLICY resource_grants_write ON zo.resource_grants FOR ALL TO zo_api "
        "USING (zo.has_capability('members.manage')) WITH CHECK (zo.has_capability('members.manage'))"
    )

    # invitations
    op.execute(
        "CREATE POLICY invitations_admin ON zo.invitations FOR ALL TO zo_api "
        "USING (zo.has_capability('members.manage')) WITH CHECK (zo.has_capability('members.manage'))"
    )

    # policy_versions (append-only)
    op.execute(
        "CREATE POLICY policy_versions_select ON zo.policy_versions FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY policy_versions_insert ON zo.policy_versions FOR INSERT TO zo_api "
        "WITH CHECK (zo.has_capability('policy.manage'))"
    )

    # workspace_settings
    op.execute(
        "CREATE POLICY workspace_settings_select ON zo.workspace_settings FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY workspace_settings_update ON zo.workspace_settings FOR UPDATE TO zo_api "
        "USING (zo.has_capability('workspace.manage') OR zo.has_capability('policy.manage')) "
        "WITH CHECK (zo.has_capability('workspace.manage') OR zo.has_capability('policy.manage'))"
    )

    # site_scopes
    op.execute(
        "CREATE POLICY site_scopes_select ON zo.site_scopes FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_valid())"
    )
    op.execute(
        "CREATE POLICY site_scopes_write ON zo.site_scopes FOR ALL TO zo_api "
        "USING (zo.has_capability('policy.manage') OR zo.has_capability('workspace.manage')) "
        "WITH CHECK (zo.has_capability('policy.manage') OR zo.has_capability('workspace.manage'))"
    )

    # consents (append-only; own or audit.read)
    op.execute(
        "CREATE POLICY consents_select ON zo.consents FOR SELECT TO zo_api, zo_worker "
        "USING (member_id = zo.ctx_member_id() OR zo.has_capability('audit.read') OR zo.ctx_principal_kind() = 'worker')"
    )
    op.execute(
        "CREATE POLICY consents_insert ON zo.consents FOR INSERT TO zo_api "
        "WITH CHECK (member_id = zo.ctx_member_id())"
    )

    # audit_events (append-only; read requires audit.read)
    op.execute(
        "CREATE POLICY audit_events_select ON zo.audit_events FOR SELECT TO zo_api, zo_worker "
        "USING (zo.has_capability('audit.read') OR zo.ctx_principal_kind() = 'worker')"
    )
    op.execute(
        "CREATE POLICY audit_events_insert ON zo.audit_events FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_valid())"
    )

    # runs (Document 04 §5 normative skeleton)
    op.execute(
        "CREATE POLICY runs_select ON zo.runs FOR SELECT TO zo_api, zo_worker "
        "USING (zo.can_read_run(workspace_id, id))"
    )
    op.execute(
        "CREATE POLICY runs_insert ON zo.runs FOR INSERT TO zo_api "
        "WITH CHECK (zo.can_create_run(workspace_id, task_id, owner_id))"
    )
    op.execute(
        "CREATE POLICY runs_update ON zo.runs FOR UPDATE TO zo_api, zo_worker "
        "USING (zo.can_control_run(workspace_id, id)) "
        "WITH CHECK (zo.can_control_run(workspace_id, id))"
    )

    # Document 04 v1.1 strict read policies:
    # 1. datasets: requires data.read + can_read_run
    op.execute(
        "CREATE POLICY datasets_select ON zo.datasets FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR (zo.has_capability('data.read') AND zo.can_read_run(workspace_id, run_id)))"
    )
    op.execute(
        "CREATE POLICY datasets_write ON zo.datasets FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('run.control'))"
    )
    op.execute(
        "CREATE POLICY datasets_update ON zo.datasets FOR UPDATE TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('run.control')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('run.control'))"
    )

    # 2. reports: requires (data.read OR report.read) + can_read_run; report.create NEVER grants read;
    #    soft-deleted excluded unless audit.read or retention.manage
    op.execute(
        "CREATE POLICY reports_select ON zo.reports FOR SELECT TO zo_api, zo_worker "
        "USING ("
        "  zo.ctx_principal_kind() = 'worker' OR ("
        "    (zo.has_capability('data.read') OR zo.has_capability('report.read'))"
        "    AND zo.can_read_run(workspace_id, run_id)"
        "    AND (status <> 'deleted' OR zo.has_capability('audit.read') OR zo.has_capability('retention.manage'))"
        "  )"
        ")"
    )
    op.execute(
        "CREATE POLICY reports_insert ON zo.reports FOR INSERT TO zo_api, zo_worker "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('report.create'))"
    )
    op.execute(
        "CREATE POLICY reports_update ON zo.reports FOR UPDATE TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('report.create') OR zo.has_capability('retention.manage')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('report.create') OR zo.has_capability('retention.manage'))"
    )

    # 3. change_receipts: requires run.read + can_read_run; recovery.request NEVER grants read
    op.execute(
        "CREATE POLICY change_receipts_select ON zo.change_receipts FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR (zo.has_capability('run.read') AND zo.can_read_run(workspace_id, run_id)))"
    )
    op.execute(
        "CREATE POLICY change_receipts_insert ON zo.change_receipts FOR INSERT TO zo_worker "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker')"
    )

    # 4. deletion_jobs: retention.manage OR own requester_id
    op.execute(
        "CREATE POLICY deletion_jobs_select ON zo.deletion_jobs FOR SELECT TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('retention.manage') OR requester_id = zo.ctx_member_id())"
    )
    op.execute(
        "CREATE POLICY deletion_jobs_insert ON zo.deletion_jobs FOR INSERT TO zo_api "
        "WITH CHECK (zo.has_capability('retention.manage') OR requester_id = zo.ctx_member_id())"
    )
    op.execute(
        "CREATE POLICY deletion_jobs_update ON zo.deletion_jobs FOR UPDATE TO zo_api, zo_worker "
        "USING (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('retention.manage')) "
        "WITH CHECK (zo.ctx_principal_kind() = 'worker' OR zo.has_capability('retention.manage'))"
    )

    # 7. Remaining tenant tables (B2-B7): restrictive tenant gate already attached above;
    #    add permissive tenant-member policy so authorized B2-B7 work operates strictly inside tenant boundary.
    for tbl in ALL_TENANT_TABLES:
        if tbl in CUSTOM_POLICY_TABLES:
            continue
        if tbl in APPEND_ONLY_TENANT_TABLES:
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


def downgrade() -> None:
    # Drop all policies & disable RLS, drop functions, clear permissions seed
    op.execute("DROP POLICY IF EXISTS workspaces_definer ON zo.workspaces")
    op.execute("DROP POLICY IF EXISTS workspaces_tenant ON zo.workspaces")
    op.execute("DROP POLICY IF EXISTS workspaces_select ON zo.workspaces")
    op.execute("DROP POLICY IF EXISTS workspaces_update ON zo.workspaces")
    op.execute("ALTER TABLE zo.workspaces NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE zo.workspaces DISABLE ROW LEVEL SECURITY")

    for tbl in ALL_TENANT_TABLES:
        op.execute(
            f"DO $$ DECLARE r record; BEGIN "
            f"FOR r IN SELECT policyname FROM pg_policies WHERE schemaname = 'zo' AND tablename = '{tbl}' LOOP "
            f"  EXECUTE format('DROP POLICY IF EXISTS %I ON zo.{tbl}', r.policyname); "
            f"END LOOP; END $$;"
        )
        op.execute(f"ALTER TABLE zo.{tbl} NO FORCE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE zo.{tbl} DISABLE ROW LEVEL SECURITY")

    for fn in (
        "zo.auth_accept_invitation(uuid, citext, bytea)",
        "zo.bootstrap_create_workspace(uuid, text, citext, text, text, jsonb, bytea)",
        "zo.auth_resolve_member(uuid, uuid)",
        "zo.auth_list_user_workspaces(uuid)",
        "zo.auth_mark_email_verified(uuid)",
        "zo.auth_set_user_password(uuid, text)",
        "zo.auth_consume_account_token(bytea, text)",
        "zo.auth_create_account_token(uuid, bytea, text, timestamptz)",
        "zo.auth_revoke_all_user_sessions(uuid)",
        "zo.auth_revoke_session(uuid)",
        "zo.auth_get_session_by_token_hash(bytea)",
        "zo.auth_create_session(uuid, bytea, bytea, timestamptz, uuid)",
        "zo.auth_update_user_profile(uuid, text, text, text)",
        "zo.auth_get_user_by_id(uuid)",
        "zo.auth_get_user_by_email(citext)",
        "zo.auth_register_user(citext, text, text, text, text)",
        "zo.can_control_run(uuid, uuid)",
        "zo.can_create_run(uuid, uuid, uuid)",
        "zo.can_read_run(uuid, uuid)",
        "zo.has_capability(text)",
        "zo.ctx_principal_valid()",
        "zo.ctx_principal_kind()",
        "zo.ctx_user_id()",
        "zo.ctx_member_id()",
        "zo.ctx_workspace()",
    ):
        op.execute(f"DROP FUNCTION IF EXISTS {fn}")

    op.execute(
        "DELETE FROM zo.permissions p "
        "WHERE NOT EXISTS (SELECT 1 FROM zo.role_permissions rp WHERE rp.permission_id = p.id)"
    )
