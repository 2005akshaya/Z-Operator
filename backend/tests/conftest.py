"""Pytest fixtures wired to real native PostgreSQL 16+ (z_operator_test)."""
from __future__ import annotations

import os
from collections.abc import Generator
from pathlib import Path

import pytest
from dotenv import load_dotenv
from fastapi.testclient import TestClient
from z_operator.config import Settings, get_settings
from z_operator.infrastructure.db import DatabaseRegistry, reset_db_registry
from z_operator.main import create_app

BACKEND_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = BACKEND_ROOT / ".env"

# Use the repository's local runner installation when no browser path is configured.
browser_cache = BACKEND_ROOT / "data" / "playwright"
if any(browser_cache.glob("chromium-*")):
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(browser_cache))


@pytest.fixture(scope="session")
def test_settings() -> Settings:
    pg_port_override = os.environ.get("ZO_PG_PORT_OVERRIDE", "").strip()
    load_dotenv(ENV_PATH, override=True)
    if pg_port_override.isdigit():
        for key in (
            "ZO_TEST_DB_MIGRATOR_URL",
            "ZO_TEST_DB_API_URL",
            "ZO_TEST_DB_AUTH_URL",
            "ZO_TEST_DB_WORKER_URL",
        ):
            if key in os.environ:
                os.environ[key] = os.environ[key].replace("@127.0.0.1:5432/", f"@127.0.0.1:{pg_port_override}/")
    # Point runtime DB URLs at isolated z_operator_test
    os.environ["ZO_ENV"] = "test"
    os.environ["ZO_ALLOW_SYNTHETIC_ADAPTERS"] = "true"
    os.environ["ZO_DB_MIGRATOR_URL"] = os.environ["ZO_TEST_DB_MIGRATOR_URL"]
    os.environ["ZO_DB_API_URL"] = os.environ["ZO_TEST_DB_API_URL"]
    os.environ["ZO_DB_AUTH_URL"] = os.environ["ZO_TEST_DB_AUTH_URL"]
    os.environ["ZO_DB_WORKER_URL"] = os.environ["ZO_TEST_DB_WORKER_URL"]
    get_settings.cache_clear()
    reset_db_registry()
    return get_settings()


@pytest.fixture(scope="session")
def db_registry(test_settings: Settings) -> Generator[DatabaseRegistry, None, None]:
    reg = DatabaseRegistry(test_settings)
    yield reg
    reg.dispose()


@pytest.fixture()
def client(test_settings: Settings) -> Generator[TestClient, None, None]:
    app = create_app(test_settings)
    with TestClient(app, base_url="http://127.0.0.1:8000") as c:
        yield c
