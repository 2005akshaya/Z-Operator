"""Z-Operator FastAPI application entry point (Phase 6 B1 Foundation)."""
from __future__ import annotations

import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from z_operator.api.errors import register_exception_handlers
from z_operator.api.routes import (
    approvals,
    auth,
    credentials,
    devices_runner,
    employees_goals_agents,
    health,
    models,
    notifications_retention,
    outputs,
    recordings_discovery,
    roi_usage,
    runs,
    schedules_triggers,
    sessions_forms,
    simulations_recovery,
    skills_corrections,
    streams,
    tasks,
    voice,
    workflows,
    workspace,
)
from z_operator.api.web import CompiledWeb, WebMount
from z_operator.config import Settings, get_settings
from z_operator.infrastructure.db import get_db_registry
from z_operator.infrastructure.storage import get_artifact_store
from z_operator.worker.supervisor import EmbeddedWorkerSupervisor

logger = logging.getLogger("z_operator.http")


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI) -> AsyncIterator[None]:
        supervisor: EmbeddedWorkerSupervisor | None = None
        if cfg.zo_embedded_worker_enabled:
            shared_db = get_db_registry() if settings is None else None
            supervisor = EmbeddedWorkerSupervisor(cfg, db=shared_db)
            supervisor.start()
            app_instance.state.embedded_worker = supervisor
        try:
            yield
        finally:
            if supervisor is not None:
                supervisor.stop()
                app_instance.state.embedded_worker = None

    app = FastAPI(
        title="Z-Operator Control Plane API",
        version="1.1.0-b7",
        openapi_url="/api/v1/openapi.json",
        docs_url="/api/v1/docs" if cfg.zo_env != "production" else None,
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.embedded_worker = None
    app.state.settings = cfg
    if settings is not None:
        app.dependency_overrides[get_settings] = lambda: cfg

    # Exact Origin allowlist; never wildcard with credentials
    app.add_middleware(
        CORSMiddleware,
        allow_origins=sorted(cfg.allowed_origins_set),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-CSRF-Token",
            "Idempotency-Key",
            "If-Match",
            "X-Request-Id",
        ],
        expose_headers=["ETag", "X-Request-Id", "Location", "Retry-After"],
    )

    @app.middleware("http")
    async def request_context_headers(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        req_id = request.headers.get("x-request-id") or str(uuid4())
        request.state.request_id = req_id
        started = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - started) * 1000.0, 2)
        response.headers.setdefault("X-Request-Id", req_id)
        if not request.url.path.startswith("/api/v1/health/live"):
            response.headers.setdefault("Cache-Control", "no-store")
        if request.url.path.startswith("/api/"):
            logger.info(
                "http_request correlation_id=%s method=%s path=%s status=%d duration_ms=%.2f",
                req_id,
                request.method,
                request.url.path,
                response.status_code,
                duration_ms,
            )
        return response

    register_exception_handlers(app)
    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(models.global_models_router)
    app.include_router(workspace.router)
    app.include_router(tasks.router)
    app.include_router(runs.router)
    app.include_router(outputs.router)
    app.include_router(streams.router)
    app.include_router(models.workspace_models_router)
    app.include_router(voice.router)
    app.include_router(approvals.router)
    app.include_router(simulations_recovery.router)
    app.include_router(sessions_forms.router)
    app.include_router(credentials.router)
    app.include_router(devices_runner.router)
    app.include_router(workflows.router)
    app.include_router(recordings_discovery.router)
    app.include_router(skills_corrections.router)
    app.include_router(schedules_triggers.router)
    app.include_router(employees_goals_agents.router)
    app.include_router(notifications_retention.router)
    app.include_router(roi_usage.router)

    if cfg.zo_web_dist is not None:
        cfg.validate_hosted_web()
        app.router.routes.append(WebMount("/", app=CompiledWeb(cfg.zo_web_dist), name="web"))

    if cfg.zo_artifact_backend == "supabase" and settings is None:
        get_artifact_store()

    return app


app = create_app()
