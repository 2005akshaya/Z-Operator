"""Health and readiness endpoints (§3.1)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import HealthLiveResponse, HealthReadyResponse
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry
from z_operator.worker.supervisor import EmbeddedWorkerSupervisor

router = APIRouter(prefix="/api/v1/health", tags=["health"])


@router.get("/live", response_model=HealthLiveResponse)
def health_live() -> HealthLiveResponse:
    return HealthLiveResponse(ok=True)


@router.get("/ready", response_model=HealthReadyResponse)
def health_ready(
    request: Request,
    db: DatabaseRegistry = Depends(get_db_registry),
    settings: Settings = Depends(get_settings),
) -> HealthReadyResponse | JSONResponse:
    pg_ok = db.check_ready()
    app_cfg: Settings = getattr(request.app.state, "settings", settings)
    deps: dict[str, str] = {"postgres": "ready" if pg_ok else "unavailable"}
    overall_ok = pg_ok
    if app_cfg.zo_embedded_worker_enabled:
        sup: EmbeddedWorkerSupervisor | None = getattr(request.app.state, "embedded_worker", None)
        worker_ok = sup is not None and sup.is_healthy()
        deps["embedded_worker"] = "ready" if worker_ok else "unavailable"
        overall_ok = overall_ok and worker_ok
    payload = HealthReadyResponse(ok=overall_ok, dependencies=deps)
    if not overall_ok:
        return JSONResponse(status_code=503, content=payload.model_dump())
    return payload
