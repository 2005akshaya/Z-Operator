"""Real-PostgreSQL 16+ verification of 90-table schema, rollback, roles, FORCE RLS, and tenant isolation."""
from __future__ import annotations

import json
import os
import secrets
import subprocess
import sys
from pathlib import Path

import psycopg
import pytest
from sqlalchemy import create_engine, text
from z_operator.api.security import canonical_json_sha256, hash_password
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry

BACKEND_DIR = Path(__file__).resolve().parent.parent

EXPECTED_ENUMS = {
    "privacy_class",
    "browser_mode",
    "inference_mode",
    "run_state",
    "verification_state",
    "risk_class",
    "effect_state",
}

EXPECTED_ROLES = {
    "zo_owner",
    "zo_migrator",
    "zo_api",
    "zo_worker",
    "zo_auth",
    "zo_scheduler",
    "zo_retention",
}


def test_90_tables_7_enums_and_v11_indexes(test_settings: Settings) -> None:
    engine = create_engine(test_settings.zo_db_migrator_url)
    try:
        with engine.connect() as conn:
            table_count = conn.execute(
                text(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_schema = 'zo' AND table_type = 'BASE TABLE'"
                )
            ).scalar_one()
            assert table_count == 90

            enums = set(
                conn.execute(
                    text(
                        "SELECT t.typname FROM pg_type t "
                        "JOIN pg_namespace n ON n.oid = t.typnamespace "
                        "WHERE n.nspname = 'zo' AND t.typtype = 'e'"
                    )
                ).scalars().all()
            )
            assert enums == EXPECTED_ENUMS

            # Verify Document 04 v1.1 workspace-list composite indexes exist
            for tbl in ("datasets", "reports", "change_receipts", "deletion_jobs"):
                idx_defs = conn.execute(
                    text(
                        "SELECT indexdef FROM pg_indexes "
                        "WHERE schemaname = 'zo' AND tablename = :t"
                    ),
                    {"t": tbl},
                ).scalars().all()
                assert any("created_at DESC, id DESC" in d for d in idx_defs), (
                    f"Missing v1.1 keyset index on zo.{tbl}: {idx_defs}"
                )
    finally:
        engine.dispose()


def test_7_least_privilege_roles_and_force_rls(test_settings: Settings) -> None:
    engine = create_engine(test_settings.zo_db_migrator_url)
    try:
        with engine.connect() as conn:
            roles = conn.execute(
                text(
                    "SELECT rolname, rolcanlogin, rolsuper, rolbypassrls "
                    "FROM pg_roles WHERE rolname LIKE 'zo_%'"
                )
            ).mappings().all()
            role_map = {r["rolname"]: r for r in roles}
            assert set(role_map.keys()) == EXPECTED_ROLES
            assert role_map["zo_owner"]["rolcanlogin"] is False
            for rname, r in role_map.items():
                assert r["rolsuper"] is False, f"{rname} must never be SUPERUSER"
                assert r["rolbypassrls"] is False, f"{rname} must never have BYPASSRLS"

            # Verify ENABLE + FORCE ROW LEVEL SECURITY on workspaces + all 84 tenant tables = 85
            rls_rows = conn.execute(
                text(
                    "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity "
                    "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE n.nspname = 'zo' AND c.relkind = 'r'"
                )
            ).mappings().all()
            forced = [
                r["relname"] for r in rls_rows if r["relrowsecurity"] and r["relforcerowsecurity"]
            ]
            assert len(forced) == 85
            assert "workspaces" in forced
            assert "datasets" in forced
            assert "reports" in forced
            assert "change_receipts" in forced
            assert "deletion_jobs" in forced
    finally:
        engine.dispose()


def test_rls_two_tenant_isolation_pool_reset_and_append_only(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    """Verify cross-tenant isolation, pool reset, absent-context deny, and append-only REVOKE under zo_api."""
    suffix = secrets.token_hex(4)
    rules = {"separate_reviewer": True}
    digest = canonical_json_sha256(rules)

    with db_registry.auth_tx() as conn:
        u1 = conn.execute(
            text("SELECT * FROM zo.auth_register_user(:e, 'Tenant A', :pw, 'en', 'UTC')"),
            {"e": f"rls-a-{suffix}@example.com", "pw": hash_password("StrongPassA123!")},
        ).mappings().one()
        u2 = conn.execute(
            text("SELECT * FROM zo.auth_register_user(:e, 'Tenant B', :pw, 'en', 'UTC')"),
            {"e": f"rls-b-{suffix}@example.com", "pw": hash_password("StrongPassB123!")},
        ).mappings().one()

        ws_a = conn.execute(
            text(
                "SELECT * FROM zo.bootstrap_create_workspace("
                ":uid, 'Workspace A', :slug, 'organization', 'local', CAST(:r AS jsonb), :d)"
            ),
            {"uid": str(u1["id"]), "slug": f"ws-a-{suffix}", "r": json.dumps(rules), "d": digest},
        ).mappings().one()
        ws_b = conn.execute(
            text(
                "SELECT * FROM zo.bootstrap_create_workspace("
                ":uid, 'Workspace B', :slug, 'organization', 'local', CAST(:r AS jsonb), :d)"
            ),
            {"uid": str(u2["id"]), "slug": f"ws-b-{suffix}", "r": json.dumps(rules), "d": digest},
        ).mappings().one()

    # 1. Absent context under zo_api -> fail closed (0 rows visible)
    with db_registry.api_engine.begin() as conn:
        visible_ws = conn.execute(text("SELECT COUNT(*) FROM zo.workspaces")).scalar_one()
        visible_members = conn.execute(text("SELECT COUNT(*) FROM zo.memberships")).scalar_one()
        assert visible_ws == 0
        assert visible_members == 0

    # 2. Tenant A sees ONLY Workspace A; cannot see Workspace B
    with db_registry.tenant_tx(
        workspace_id=ws_a["workspace_id"],
        member_id=ws_a["member_id"],
        user_id=u1["id"],
    ) as conn:
        ids = conn.execute(text("SELECT id FROM zo.workspaces")).scalars().all()
        assert ids == [ws_a["workspace_id"]]

        # Insert an audit event in Tenant A
        conn.execute(
            text(
                "INSERT INTO zo.audit_events "
                "(workspace_id, actor_id, operation, resource_kind, outcome, correlation_id, details, occurred_at) "
                "VALUES (:ws, :mid, 'test.op', 'workspace', 'success', gen_random_uuid(), '{}'::jsonb, now())"
            ),
            {"ws": str(ws_a["workspace_id"]), "mid": str(ws_a["member_id"])},
        )

    # 3. Pool connection reuse: immediately after Tenant A tx commits, absent context sees 0 rows
    with db_registry.api_engine.begin() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM zo.workspaces")).scalar_one() == 0
        assert conn.execute(text("SELECT COUNT(*) FROM zo.audit_events")).scalar_one() == 0

    # 4. Tenant B sees ONLY Workspace B and 0 audit events from Tenant A
    with db_registry.tenant_tx(
        workspace_id=ws_b["workspace_id"],
        member_id=ws_b["member_id"],
        user_id=u2["id"],
    ) as conn:
        ids = conn.execute(text("SELECT id FROM zo.workspaces")).scalars().all()
        assert ids == [ws_b["workspace_id"]]
        audit_cnt = conn.execute(text("SELECT COUNT(*) FROM zo.audit_events")).scalar_one()
        assert audit_cnt == 0

    # 5. Append-only enforcement: zo_api CANNOT UPDATE or DELETE zo.audit_events or zo.policy_versions
    with pytest.raises(Exception) as exc_upd:
        with db_registry.tenant_tx(
            workspace_id=ws_a["workspace_id"],
            member_id=ws_a["member_id"],
            user_id=u1["id"],
        ) as conn:
            conn.execute(text("UPDATE zo.audit_events SET outcome = 'tampered'"))
    assert "permission denied" in str(exc_upd.value).lower()

    with pytest.raises(Exception) as exc_del:
        with db_registry.tenant_tx(
            workspace_id=ws_a["workspace_id"],
            member_id=ws_a["member_id"],
            user_id=u1["id"],
        ) as conn:
            conn.execute(text("DELETE FROM zo.policy_versions"))
    assert "permission denied" in str(exc_del.value).lower()


def test_alembic_downgrade_and_reapply_roundtrip(test_settings: Settings) -> None:
    """Verify full Alembic rollback to base and clean reapplication on disposable *_test DB only."""
    from urllib.parse import urlparse

    parsed = urlparse(test_settings.zo_db_migrator_url.replace("postgresql+psycopg://", "postgresql://"))
    db_name = parsed.path.lstrip("/")
    assert db_name.endswith("_test") and db_name != "z_operator_dev", (
        f"Refusing destructive downgrade test on non-disposable database '{db_name}'"
    )

    alembic_exe = str(Path(sys.executable).parent / "alembic.exe")
    env = {**os.environ, "ZO_DB_MIGRATOR_URL": test_settings.zo_db_migrator_url}

    subprocess.run([alembic_exe, "downgrade", "base"], cwd=str(BACKEND_DIR), env=env, check=True)

    # Confirm zo schema is completely removed after downgrade
    raw_url = test_settings.zo_db_migrator_url.replace("postgresql+psycopg://", "postgresql://")
    with psycopg.connect(raw_url) as conn:
        schema_exists = conn.execute(
            "SELECT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'zo')"
        ).fetchone()
        assert schema_exists is not None and schema_exists[0] is False

    subprocess.run([alembic_exe, "upgrade", "head"], cwd=str(BACKEND_DIR), env=env, check=True)

    with psycopg.connect(raw_url) as conn:
        cnt = conn.execute(
            "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'zo' AND table_type = 'BASE TABLE'"
        ).fetchone()
        assert cnt is not None and cnt[0] == 90
