"""Fail-closed configuration for Z-Operator backend."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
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

    zo_allowed_origins: str = (
        "http://127.0.0.1:5173,http://localhost:5173,"
        "http://127.0.0.1:4173,http://localhost:4173"
    )

    zo_db_migrator_url: str = Field(..., min_length=10)
    zo_db_api_url: str = Field(..., min_length=10)
    zo_db_auth_url: str = Field(..., min_length=10)
    zo_db_worker_url: str = Field(..., min_length=10)

    zo_csrf_secret: str = Field(..., min_length=32)
    zo_cursor_secret: str = Field(..., min_length=32)

    zo_cookie_name: str = "zo_session"
    zo_cookie_secure: bool = False
    zo_cookie_samesite: Literal["lax", "strict"] = "lax"
    zo_session_ttl_seconds: int = Field(default=28800, ge=300, le=86400)

    zo_allow_self_registration: bool = True
    zo_free_only: bool = True
    # Strict synthetic/provider boundary: disabled by default in normal HTTP operation;
    # enable explicitly only in isolated test or teaching mode.
    zo_allow_synthetic_adapters: bool = False
    zo_allow_live_providers: bool = False
    # Opt in only on an isolated local fixture stack. No external origins are accepted.
    zo_r1_fixture_port: int | None = Field(default=None, ge=1024, le=65535)
    # R4 Hybrid/Cloud Runner gate: disabled by default; never claims unsupported capabilities.
    zo_allow_cloud_runner: bool = False
    zo_cloud_browser_provider: Literal["none", "ephemeral_local_parity", "cloudflare_browser_run"] = "none"
    zo_cloud_max_concurrent_sessions: int = Field(default=2, ge=1, le=10)
    zo_cloudflare_account_id: str | None = None
    zo_cloudflare_api_token: str | None = None

    @field_validator("zo_free_only")
    @classmethod
    def enforce_free_only(cls, value: bool) -> bool:
        if not value:
            raise ValueError("ZO_FREE_ONLY must remain true; paid fallback is prohibited.")
        return value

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


@lru_cache(maxsize=4)
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
