"""Health and readiness endpoints (§3.1)."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from z_operator.contracts.b1 import HealthLiveResponse, HealthReadyResponse
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

router = APIRouter(prefix="/api/v1/health", tags=["health"])


@router.get("/live", response_model=HealthLiveResponse)
def health_live() -> HealthLiveResponse:
    return HealthLiveResponse(ok=True)


@router.get("/ready", response_model=HealthReadyResponse)
def health_ready(
    db: DatabaseRegistry = Depends(get_db_registry),
) -> HealthReadyResponse | JSONResponse:
    pg_ok = db.check_ready()
    payload = HealthReadyResponse(
        ok=pg_ok,
        dependencies={"postgres": "ready" if pg_ok else "unavailable"},
    )
    if not pg_ok:
        return JSONResponse(status_code=503, content=payload.model_dump())
    return payload
