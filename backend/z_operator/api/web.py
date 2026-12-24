"""Serve an opt-in compiled React build alongside the existing FastAPI routes."""
from __future__ import annotations

from pathlib import Path

from starlette._utils import get_route_path
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.routing import Match, Mount
from starlette.staticfiles import StaticFiles
from starlette.types import Scope


class WebMount(Mount):
    def matches(self, scope: Scope) -> tuple[Match, Scope]:
        if scope["type"] != "http":
            return Match.NONE, {}
        namespace = get_route_path(scope).lstrip("/").partition("/")[0]
        if namespace in {"api", "ws"}:
            return Match.NONE, {}
        return super().matches(scope)


class CompiledWeb(StaticFiles):
    def __init__(self, directory: Path) -> None:
        if not (directory / "index.html").is_file():
            raise ValueError("The configured hosted web directory must contain the compiled index.html.")
        super().__init__(directory=directory)

    async def get_response(self, path: str, scope: Scope) -> Response:
        if path == ".":
            path = "index.html"
        try:
            return await super().get_response(path, scope)
        except HTTPException as error:
            # Deep links need the SPA shell. Missing assets must stay 404.
            accept = dict(scope["headers"]).get(b"accept", b"")
            if error.status_code != 404 or Path(path).suffix or b"text/html" not in accept:
                raise
            return await super().get_response("index.html", scope)
