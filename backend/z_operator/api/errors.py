"""RFC 9457 application/problem+json error contracts and FastAPI handlers."""
from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from z_operator.infrastructure.storage import ArtifactStorageError

logger = logging.getLogger("z_operator.api.errors")

PROBLEM_BASE_URI = "https://z-operator.invalid/problems"


class FieldError(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str
    code: str
    message: str


class ProblemDetail(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: str
    title: str
    status: int
    detail: str
    instance: str
    code: str
    correlation_id: str
    retry_after: int | None = None
    field_errors: list[FieldError] | None = None
    current_revision: str | None = None
    current_status: str | None = None


class ApiProblem(Exception):
    def __init__(
        self,
        *,
        status: int,
        code: str,
        title: str,
        detail: str,
        retry_after: int | None = None,
        field_errors: list[FieldError] | None = None,
        current_revision: str | None = None,
        current_status: str | None = None,
    ) -> None:
        super().__init__(detail)
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.retry_after = retry_after
        self.field_errors = field_errors
        self.current_revision = current_revision
        self.current_status = current_status


def _correlation_id(request: Request) -> str:
    req_id = getattr(request.state, "request_id", None)
    return str(req_id) if req_id else str(uuid4())


def _problem_response(
    request: Request,
    *,
    status: int,
    code: str,
    title: str,
    detail: str,
    retry_after: int | None = None,
    field_errors: list[FieldError] | None = None,
    current_revision: str | None = None,
    current_status: str | None = None,
) -> JSONResponse:
    corr_id = _correlation_id(request)
    slug = code.lower().replace("_", "-")
    payload = ProblemDetail(
        type=f"{PROBLEM_BASE_URI}/{slug}",
        title=title,
        status=status,
        detail=detail,
        instance=request.url.path,
        code=code,
        correlation_id=corr_id,
        retry_after=retry_after,
        field_errors=field_errors,
        current_revision=current_revision,
        current_status=current_status,
    ).model_dump(exclude_none=True)

    headers: dict[str, str] = {
        "X-Request-Id": corr_id,
        "Cache-Control": "no-store",
    }
    if retry_after is not None:
        headers["Retry-After"] = str(retry_after)
    return JSONResponse(
        status_code=status,
        content=payload,
        media_type="application/problem+json",
        headers=headers,
    )


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ArtifactStorageError)
    async def handle_storage_error(request: Request, _exc: ArtifactStorageError) -> JSONResponse:
        return _problem_response(
            request,
            status=503,
            code="STORAGE_UNAVAILABLE",
            title="Storage unavailable",
            detail="Private artifact storage is unavailable.",
        )

    @app.exception_handler(ApiProblem)
    async def handle_api_problem(request: Request, exc: ApiProblem) -> JSONResponse:
        return _problem_response(
            request,
            status=exc.status,
            code=exc.code,
            title=exc.title,
            detail=exc.detail,
            retry_after=exc.retry_after,
            field_errors=exc.field_errors,
            current_revision=exc.current_revision,
            current_status=exc.current_status,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        field_errs: list[FieldError] = []
        for err in exc.errors():
            loc_parts = [str(p) for p in err.get("loc", ()) if p != "body"]
            field_errs.append(
                FieldError(
                    path=".".join(loc_parts) or "$",
                    code=str(err.get("type", "validation_error")),
                    message=str(err.get("msg", "Invalid value")),
                )
            )
        return _problem_response(
            request,
            status=422,
            code="VALIDATION_FAILED",
            title="Validation failed",
            detail="One or more request fields failed schema validation.",
            field_errors=field_errs,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Any) -> JSONResponse:
        logger.error(
            "Unhandled API error correlation_id=%s method=%s path=%s error_type=%s",
            _correlation_id(request),
            request.method,
            request.url.path,
            type(exc).__name__,
        )
        return _problem_response(
            request,
            status=500,
            code="INTERNAL_ERROR",
            title="Internal server error",
            detail="An unexpected internal error occurred.",
        )
