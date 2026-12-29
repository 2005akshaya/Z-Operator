"""Fail-closed configuration for Z-Operator backend."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parent.parent / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    zo_env: Literal["development", "test", "production"] = "development"
    zo_plane: Literal["local", "cloud"] = "local"
    zo_api_host: str = "127.0.0.1"
    zo_api_port: int = 8000
    zo_web_dist: Path | None = None
    zo_artifact_backend: Literal["local", "supabase"] = "local"
    zo_supabase_project_url: str = ""
    zo_supabase_publishable_key: str = ""
    zo_supabase_storage_bucket: str = ""
    zo_supabase_storage_email: str = ""
    zo_supabase_storage_password: SecretStr = SecretStr("")

    zo_allowed_origins: str = (
        "http://127.0.0.1:3000,http://localhost:3000,"
        "http://127.0.0.1:5173,http://localhost:5173,"
        "http://127.0.0.1:4173,http://localhost:4173"
    )

    zo_db_migrator_url: str = Field(..., min_length=10)
    zo_db_api_url: str = Field(..., min_length=10)
    zo_db_auth_url: str = Field(..., min_length=10)
    zo_db_worker_url: str = Field(..., min_length=10)
    zo_pg_port_override: int | None = Field(default=None, ge=1024, le=65535)

    zo_csrf_secret: str = Field(..., min_length=32)
    zo_cursor_secret: str = Field(..., min_length=32)

    zo_cookie_name: str = "zo_session"
    zo_cookie_secure: bool = False
    zo_cookie_samesite: Literal["lax", "strict"] = "lax"
    zo_session_ttl_seconds: int = Field(default=28800, ge=300, le=86400)

    zo_recovery_code_mode: bool = False
    zo_allow_self_registration: bool = True
    zo_free_only: bool = True
    # Strict synthetic/provider boundary: disabled by default in normal HTTP operation;
    # enable explicitly only in isolated test or teaching mode.
    zo_allow_synthetic_adapters: bool = False
    zo_allow_live_providers: bool = False
    zo_groq_api_key: SecretStr | None = None
    # Opt in only on an isolated local fixture stack. No external origins are accepted.
    zo_r1_fixture_port: int | None = Field(default=None, ge=1024, le=65535)
    # R4 Hybrid/Cloud Runner gate: disabled by default; never claims unsupported capabilities.
    zo_allow_cloud_runner: bool = False
    zo_pilot_crm_workspace_id: str = ""
    zo_cloud_browser_provider: Literal["none", "ephemeral_local_parity", "cloudflare_browser_run"] = "none"
    zo_cloud_max_concurrent_sessions: int = Field(default=2, ge=1, le=10)
    zo_cloudflare_account_id: str | None = None
    zo_cloudflare_api_token: str | None = None
    # Hosted embedded background worker (for single-container free hosted deployments where a separate worker dyno is paid).
    zo_embedded_worker_enabled: bool = False
    zo_worker_poll_interval: float = Field(default=0.5, ge=0.05, le=30.0)
    zo_worker_schedule_poll_interval: float = Field(default=1.0, ge=0.1, le=60.0)
    zo_worker_reclaim_interval: float = Field(default=15.0, ge=1.0, le=300.0)
    zo_worker_lease_seconds: int = Field(default=45, ge=5, le=600)
    # Public authentication sliding-window abuse limit (requests per 60s window per IP/account key).
    zo_auth_rate_limit_per_minute: int = Field(default=60, ge=1, le=1000)

    # Optional SMTP delivery for email verification & password reset (e.g., Gmail App Password / Brevo Free).
    zo_smtp_host: str | None = None
    zo_smtp_port: int = Field(default=587, ge=1, le=65535)
    zo_smtp_username: str | None = None
    zo_smtp_password: str | None = None
    zo_smtp_from: str | None = None
    zo_smtp_use_tls: bool = True

    @field_validator("zo_free_only")
    @classmethod
    def enforce_free_only(cls, value: bool) -> bool:
        if not value:
            raise ValueError("ZO_FREE_ONLY must remain true; paid fallback is prohibited.")
        return value

    @model_validator(mode="after")
    def apply_local_pg_port_override(self) -> Settings:
        if self.zo_plane == "local" and self.zo_pg_port_override is not None:
            port = self.zo_pg_port_override
            for attr in ("zo_db_migrator_url", "zo_db_api_url", "zo_db_auth_url", "zo_db_worker_url"):
                current = getattr(self, attr)
                updated = (
                    current.replace("@127.0.0.1:5432/", f"@127.0.0.1:{port}/")
                    .replace("@localhost:5432/", f"@127.0.0.1:{port}/")
                )
                object.__setattr__(self, attr, updated)
        return self

    @property
    def allowed_origins_set(self) -> frozenset[str]:
        origins = {
            o.strip().rstrip("/")
            for o in self.zo_allowed_origins.split(",")
            if o.strip()
        }
        if "*" in origins:
            raise ValueError("Wildcard origin '*' is prohibited with credentialed sessions.")
        return frozenset(origins)

    def validate_hosted_web(self) -> None:
        if self.zo_env != "production" or not self.zo_cookie_secure:
            raise ValueError("Serving the hosted web build requires production mode and Secure session cookies.")
        origins = self.allowed_origins_set
        if len(origins) != 1:
            raise ValueError("Serving the hosted web build requires one exact HTTPS origin.")
        origin = next(iter(origins))
        url = urlsplit(origin)
        if url.scheme != "https" or not url.hostname or url.username or url.password or url.path or url.query or url.fragment:
            raise ValueError("Serving the hosted web build requires one exact HTTPS origin.")
        if self.zo_plane == "cloud":
            if self.zo_artifact_backend != "supabase":
                raise ValueError(
                    "Cloud hosted deployments must use private persistent storage (ZO_ARTIFACT_BACKEND=supabase), not ephemeral container disk."
                )
            for attr in ("zo_db_migrator_url", "zo_db_api_url", "zo_db_auth_url", "zo_db_worker_url"):
                db_host = (urlsplit(getattr(self, attr)).hostname or "").lower()
                if db_host in {"127.0.0.1", "localhost", "::1"}:
                    raise ValueError(f"Cloud hosted deployment cannot depend on loopback PostgreSQL ({attr}).")


@lru_cache(maxsize=4)
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
