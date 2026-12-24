from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from z_operator.config import Settings, get_settings
from z_operator.main import create_app

ORIGIN = "https://operator.example.test"


@pytest.fixture
def hosted_settings(tmp_path: Path) -> Settings:
    (tmp_path / "index.html").write_text("<!doctype html><title>Z-Operator</title>", encoding="utf-8")
    (tmp_path / "app.js").write_text("/* compiled asset */", encoding="utf-8")
    return get_settings().model_copy(update={
        "zo_env": "production",
        "zo_web_dist": tmp_path,
        "zo_cookie_secure": True,
        "zo_allowed_origins": ORIGIN,
    })


def test_compiled_web_deep_links_preserve_api_and_assets(hosted_settings: Settings) -> None:
    app = create_app(hosted_settings)
    html = {"Accept": "text/html"}
    with TestClient(app, base_url=ORIGIN) as client:
        for path in ("/", "/auth/login", "/workspaces/overview"):
            page = client.get(path, headers=html)
            assert page.status_code == 200
            assert page.headers["content-type"].startswith("text/html")
            assert page.headers["cache-control"] == "no-store"
            assert "Z-Operator" in page.text
        assert client.get("/app.js").text == "/* compiled asset */"
        assert client.get("/missing.js", headers=html).status_code == 404
        assert client.get("/api/v1/health/live", headers=html).json() == {"ok": True}
        assert client.get("/api/missing", headers=html).status_code == 404
        assert client.get("/ws/missing", headers=html).status_code == 404
        assert client.get("/api/v1/docs", headers=html).status_code == 404
        assert client.get("/api/v1/openapi.json").json()["paths"] == create_app(
            hosted_settings.model_copy(update={"zo_web_dist": None})
        ).openapi()["paths"]


@pytest.mark.parametrize(
    "unsafe",
    [
        {"zo_env": "development"},
        {"zo_cookie_secure": False},
        {"zo_allowed_origins": "http://operator.example.test"},
        {"zo_allowed_origins": f"{ORIGIN},https://other.example.test"},
    ],
)
def test_hosted_web_rejects_unsafe_settings(hosted_settings: Settings, unsafe: dict[str, object]) -> None:
    with pytest.raises(ValueError, match="Serving the hosted web build"):
        create_app(hosted_settings.model_copy(update=unsafe))


def test_hosted_web_requires_compiled_index(hosted_settings: Settings, tmp_path: Path) -> None:
    missing = tmp_path / "empty"
    missing.mkdir()
    with pytest.raises(ValueError, match="compiled index.html"):
        create_app(hosted_settings.model_copy(update={"zo_web_dist": missing}))
