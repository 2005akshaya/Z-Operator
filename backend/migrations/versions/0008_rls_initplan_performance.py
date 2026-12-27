"""Optimize RLS policies with InitPlan scalar subqueries and non-SELECT write policies.

Wraps transaction-constant RLS predicates (`zo.ctx_workspace()`, `zo.ctx_member_id()`,
`zo.ctx_user_id()`, `zo.ctx_principal_kind()`, `zo.ctx_principal_valid()`, and
`zo.has_capability(...)`) in `(SELECT ...)` scalar subqueries per PostgreSQL RLS
InitPlan best practices, and splits `FOR ALL` `*_write` policies into `INSERT`,
`UPDATE`, and `DELETE` so `SELECT` queries do not evaluate write-only capability
functions per row. Preserves 100% identical tenant isolation and RBAC semantics.

Revision ID: 0008_rls_initplan_performance
Revises: 0007_b7_artifacts_rls_returning
"""

from __future__ import annotations

import re
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "0008_rls_initplan_performance"
down_revision: str | Sequence[str] | None = "0007_b7_artifacts_rls_returning"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INITPLAN_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?<!SELECT\s)zo\.ctx_workspace\(\)"), "(SELECT zo.ctx_workspace())"),
    (re.compile(r"(?<!SELECT\s)zo\.ctx_member_id\(\)"), "(SELECT zo.ctx_member_id())"),
    (re.compile(r"(?<!SELECT\s)zo\.ctx_user_id\(\)"), "(SELECT zo.ctx_user_id())"),
    (re.compile(r"(?<!SELECT\s)zo\.ctx_principal_kind\(\)"), "(SELECT zo.ctx_principal_kind())"),
    (re.compile(r"(?<!SELECT\s)zo\.ctx_principal_valid\(\)"), "(SELECT zo.ctx_principal_valid())"),
    (
        re.compile(r"(?<!SELECT\s)zo\.has_capability\('([^']+)'(?:::text)?\)"),
        r"(SELECT zo.has_capability('\1'))",
    ),
)

# Tables that had both `<tbl>_select` AND `<tbl>_write FOR ALL` (causing SELECT to evaluate write checks)
_WRITE_POLICY_TABLES: tuple[str, ...] = (
    "memberships",
    "roles",
    "role_permissions",
    "member_roles",
    "resource_grants",
    "site_scopes",
    "run_steps",
    "run_items",
    "control_commands",
    "dataset_rows",
    "model_preferences",
    "provider_connections",
    "voice_transcripts",
    "quota_windows",
    "resource_reservations",
)


def _wrap_initplans(expr: str) -> str:
    out = expr
    for pat, repl in _INITPLAN_PATTERNS:
        out = pat.sub(repl, out)
    return out


OPTIMIZED_HELPER_FUNCTIONS_SQL: tuple[str, ...] = (
    """
    CREATE OR REPLACE FUNCTION zo.ctx_principal_valid() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT CASE
        WHEN (SELECT zo.ctx_workspace()) IS NULL THEN false
        WHEN (SELECT zo.ctx_principal_kind()) = 'worker' THEN true
        WHEN (SELECT zo.ctx_member_id()) IS NULL THEN false
        ELSE EXISTS (
          SELECT 1
          FROM zo.memberships m
          WHERE m.workspace_id = (SELECT zo.ctx_workspace())
            AND m.id = (SELECT zo.ctx_member_id())
            AND m.status = 'active'
        )
      END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.has_capability(p_code text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT CASE
        WHEN (SELECT zo.ctx_workspace()) IS NULL THEN false
        WHEN (SELECT zo.ctx_principal_kind()) = 'worker' THEN false
        WHEN (SELECT zo.ctx_member_id()) IS NULL THEN false
        ELSE EXISTS (
          SELECT 1
          FROM zo.memberships m
          JOIN zo.member_roles mr
            ON mr.workspace_id = m.workspace_id AND mr.member_id = m.id
          JOIN zo.role_permissions rp
            ON rp.workspace_id = mr.workspace_id AND rp.role_id = mr.role_id
          JOIN zo.permissions p
            ON p.id = rp.permission_id
          WHERE m.workspace_id = (SELECT zo.ctx_workspace())
            AND m.id = (SELECT zo.ctx_member_id())
            AND m.status = 'active'
            AND p.code = p_code
        )
      END;
    $$;
    """,
    """
    CREATE OR REPLACE FUNCTION zo.has_resource_grant(p_kind text, p_resource_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = zo, pg_catalog AS $$
      SELECT EXISTS (
        SELECT 1 FROM zo.resource_grants rg
        WHERE rg.workspace_id = (SELECT zo.ctx_workspace())
          AND rg.member_id = (SELECT zo.ctx_member_id())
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
      SELECT p_workspace_id = (SELECT zo.ctx_workspace())
         AND (SELECT zo.ctx_principal_valid())
         AND (
           (SELECT zo.ctx_principal_kind()) = 'worker'
           OR (SELECT zo.has_capability('audit.read'))
           OR (
             (SELECT zo.has_capability('task.read'))
             AND (
               EXISTS (
                 SELECT 1 FROM zo.tasks t
                 WHERE t.workspace_id = p_workspace_id
                   AND t.id = p_task_id
                   AND t.owner_id = (SELECT zo.ctx_member_id())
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
      SELECT p_workspace_id = (SELECT zo.ctx_workspace())
         AND (SELECT zo.ctx_principal_valid())
         AND (
           (SELECT zo.ctx_principal_kind()) = 'worker'
           OR (
             (SELECT zo.has_capability('task.write'))
             AND (
               EXISTS (
                 SELECT 1 FROM zo.tasks t
                 WHERE t.workspace_id = p_workspace_id
                   AND t.id = p_task_id
                   AND t.owner_id = (SELECT zo.ctx_member_id())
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
      SELECT p_workspace_id = (SELECT zo.ctx_workspace())
         AND (SELECT zo.ctx_principal_valid())
         AND (
           (SELECT zo.ctx_principal_kind()) = 'worker'
           OR (SELECT zo.has_capability('audit.read'))
           OR (
             (SELECT zo.has_capability('run.read'))
             AND (
               EXISTS (
                 SELECT 1 FROM zo.runs r
                 WHERE r.workspace_id = p_workspace_id
                   AND r.id = p_run_id
                   AND (
                     r.owner_id = (SELECT zo.ctx_member_id())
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
      SELECT p_workspace_id = (SELECT zo.ctx_workspace())
         AND (SELECT zo.ctx_principal_valid())
         AND (
           (SELECT zo.ctx_principal_kind()) = 'worker'
           OR (
             (SELECT zo.has_capability('run.control'))
             AND EXISTS (
               SELECT 1 FROM zo.runs r
               WHERE r.workspace_id = p_workspace_id
                 AND r.id = p_run_id
                 AND (
                   r.owner_id = (SELECT zo.ctx_member_id())
                   OR zo.has_resource_grant('run', r.id)
                 )
             )
           )
         );
    $$;
    """,
)


def upgrade() -> None:
    conn = op.get_bind()

    for fn_sql in OPTIMIZED_HELPER_FUNCTIONS_SQL:
        conn.execute(text(fn_sql))

    # 1. Split `<tbl>_write FOR ALL` into INSERT / UPDATE / DELETE so SELECT never evaluates write policies
    for tbl in _WRITE_POLICY_TABLES:
        pol_name = f"{tbl}_write"
        row = (
            conn.execute(
                text(
                    "SELECT roles, qual, with_check FROM pg_policies "
                    "WHERE schemaname = 'zo' AND tablename = :t AND policyname = :p AND cmd = 'ALL'"
                ),
                {"t": tbl, "p": pol_name},
            )
            .mappings()
            .first()
        )
        if row is None:
            continue
        roles_csv = ", ".join(str(r) for r in (row["roles"] or []))
        qual = _wrap_initplans(str(row["qual"])) if row["qual"] else "true"
        wchk = _wrap_initplans(str(row["with_check"])) if row["with_check"] else qual
        conn.execute(text(f"DROP POLICY {pol_name} ON zo.{tbl}"))
        conn.execute(
            text(f"CREATE POLICY {pol_name}_ins ON zo.{tbl} FOR INSERT TO {roles_csv} WITH CHECK ({wchk})")
        )
        conn.execute(
            text(
                f"CREATE POLICY {pol_name}_upd ON zo.{tbl} FOR UPDATE TO {roles_csv} "
                f"USING ({qual}) WITH CHECK ({wchk})"
            )
        )
        conn.execute(
            text(f"CREATE POLICY {pol_name}_del ON zo.{tbl} FOR DELETE TO {roles_csv} USING ({qual})")
        )

    # 2. Wrap transaction-constant predicates in `(SELECT ...)` InitPlans across all remaining zo policies
    all_policies = (
        conn.execute(
            text(
                "SELECT tablename, policyname, cmd, qual, with_check "
                "FROM pg_policies "
                "WHERE schemaname = 'zo' AND policyname NOT LIKE '%_definer' "
                "ORDER BY tablename, policyname"
            )
        )
        .mappings()
        .all()
    )
    for pol in all_policies:
        tbl = str(pol["tablename"])
        pname = str(pol["policyname"])
        cmd = str(pol["cmd"])
        old_qual = str(pol["qual"]) if pol["qual"] is not None else None
        old_wchk = str(pol["with_check"]) if pol["with_check"] is not None else None
        new_qual = _wrap_initplans(old_qual) if old_qual is not None else None
        new_wchk = _wrap_initplans(old_wchk) if old_wchk is not None else None
        if new_qual == old_qual and new_wchk == old_wchk:
            continue
        clauses: list[str] = []
        if new_qual is not None and cmd in ("ALL", "SELECT", "UPDATE", "DELETE"):
            clauses.append(f"USING ({new_qual})")
        if new_wchk is not None and cmd in ("ALL", "INSERT", "UPDATE"):
            clauses.append(f"WITH CHECK ({new_wchk})")
        if clauses:
            conn.execute(text(f"ALTER POLICY {pname} ON zo.{tbl} {' '.join(clauses)}"))


def downgrade() -> None:
    conn = op.get_bind()
    for tbl in _WRITE_POLICY_TABLES:
        pol_name = f"{tbl}_write"
        upd_row = (
            conn.execute(
                text(
                    "SELECT roles, qual, with_check FROM pg_policies "
                    "WHERE schemaname = 'zo' AND tablename = :t AND policyname = :p"
                ),
                {"t": tbl, "p": f"{pol_name}_upd"},
            )
            .mappings()
            .first()
        )
        if upd_row is None:
            continue
        roles_csv = ", ".join(str(r) for r in (upd_row["roles"] or []))
        qual = str(upd_row["qual"]) if upd_row["qual"] else "true"
        wchk = str(upd_row["with_check"]) if upd_row["with_check"] else qual
        conn.execute(text(f"DROP POLICY IF EXISTS {pol_name}_ins ON zo.{tbl}"))
        conn.execute(text(f"DROP POLICY IF EXISTS {pol_name}_upd ON zo.{tbl}"))
        conn.execute(text(f"DROP POLICY IF EXISTS {pol_name}_del ON zo.{tbl}"))
        conn.execute(
            text(
                f"CREATE POLICY {pol_name} ON zo.{tbl} FOR ALL TO {roles_csv} "
                f"USING ({qual}) WITH CHECK ({wchk})"
            )
        )
