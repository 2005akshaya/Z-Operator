"""PostgreSQL 16+ SQLAlchemy engine registry and transaction-local RLS context helpers."""
from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
from uuid import UUID

from sqlalchemy import Connection, Engine, create_engine, text

from z_operator.config import Settings, get_settings


class DatabaseRegistry:
    def __init__(self, settings: Settings) -> None:
        # Low-RAM single-worker pool sizes for 7.73 GB laptop and Supabase Session Pooler limits
        pool_kwargs: dict[str, object] = {
            "pool_size": 2,
            "max_overflow": 2,
            "pool_timeout": 15,
            "pool_pre_ping": True,
            "pool_recycle": 1800,
            "connect_args": {"connect_timeout": 10},
        }
        self.auth_engine: Engine = create_engine(settings.zo_db_auth_url, **pool_kwargs)
        self.api_engine: Engine = create_engine(settings.zo_db_api_url, **pool_kwargs)
        self.worker_engine: Engine = create_engine(settings.zo_db_worker_url, **pool_kwargs)

    def dispose(self) -> None:
        self.auth_engine.dispose()
        self.api_engine.dispose()
        self.worker_engine.dispose()

    @contextmanager
    def auth_tx(self) -> Generator[Connection, None, None]:
        """Transaction using narrow zo_auth role (SECURITY DEFINER auth/bootstrap functions only)."""
        with self.auth_engine.begin() as conn:
            yield conn

    @contextmanager
    def worker_claim_tx(self) -> Generator[Connection, None, None]:
        """Transaction using zo_worker for narrow SKIP LOCKED job claim/reclaim functions."""
        with self.worker_engine.begin() as conn:
            yield conn

    @contextmanager
    def worker_tx(self, *, workspace_id: UUID) -> Generator[Connection, None, None]:
        """Transaction using zo_worker (NOBYPASSRLS) with transaction-local tenant worker context."""
        with self.worker_engine.begin() as conn:
            conn.execute(
                text(
                    "SELECT "
                    "set_config('zo.workspace_id', :ws, true), "
                    "set_config('zo.principal_kind', 'worker', true)"
                ),
                {"ws": str(workspace_id)},
            )
            yield conn

    @contextmanager
    def tenant_tx(
        self,
        *,
        workspace_id: UUID,
        member_id: UUID,
        user_id: UUID,
    ) -> Generator[Connection, None, None]:
        """Transaction using zo_api (NOBYPASSRLS) with transaction-local SET LOCAL context.

        Context is automatically cleared at COMMIT/ROLLBACK, preventing cross-tenant pool bleed.
        """
        with self.api_engine.begin() as conn:
            conn.execute(
                text(
                    "SELECT "
                    "set_config('zo.workspace_id', :ws, true), "
                    "set_config('zo.member_id', :mem, true), "
                    "set_config('zo.user_id', :usr, true), "
                    "set_config('zo.principal_kind', 'member', true)"
                ),
                {
                    "ws": str(workspace_id),
                    "mem": str(member_id),
                    "usr": str(user_id),
                },
            )
            yield conn

    def check_ready(self) -> bool:
        try:
            with self.api_engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return True
        except Exception:
            return False


_registry: DatabaseRegistry | None = None


def get_db_registry() -> DatabaseRegistry:
    global _registry
    if _registry is None:
        _registry = DatabaseRegistry(get_settings())
    return _registry


def reset_db_registry() -> None:
    global _registry
    if _registry is not None:
        _registry.dispose()
        _registry = None
