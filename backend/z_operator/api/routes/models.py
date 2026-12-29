"""B3 Model Catalog, Availability, Preferences, Provider Connections, Model Routes, and Quotas (§3.1 & §3.8)."""
from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import text

from z_operator.api.dependencies import (
    AuthSessionContext,
    WorkspacePrincipal,
    check_idempotency,
    record_audit_event,
    require_capability,
    require_session,
    require_workspace_member,
    require_workspace_member_csrf,
    save_idempotency,
)
from z_operator.api.errors import ApiProblem
from z_operator.api.security import (
    decode_cursor,
    decode_str_cursor,
    encode_cursor,
    encode_str_cursor,
    parse_if_match,
)
from z_operator.application.model_router import SUPPORTED_PROVIDERS, ModelRouter
from z_operator.application.quotas import ensure_default_quota_window
from z_operator.config import Settings, get_settings
from z_operator.contracts.b1 import LimitsDTO, PageResponse
from z_operator.contracts.b2 import AcceptedOperationDTO
from z_operator.contracts.b3 import (
    ModelDTO,
    ModelPreferenceDTO,
    ModelPreferencePutRequest,
    ProviderDTO,
    ProviderPutRequest,
    ProviderSecretRequest,
    QuotaDTO,
    RouteRecordDTO,
)
from z_operator.infrastructure.db import DatabaseRegistry, get_db_registry

global_models_router = APIRouter(prefix="/api/v1/models", tags=["models"])
workspace_models_router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", tags=["models"])


def _req_id(request: Request) -> str | None:
    val = getattr(request.state, "request_id", None)
    return str(val) if val else None


# --- Global §3.1: GET /api/v1/models/catalog ---

@global_models_router.get("/catalog", response_model=PageResponse[ModelDTO])
def list_model_catalog(
    capability: str | None = Query(default=None),
    provider: str | None = Query(default=None),
    _session: AuthSessionContext = Depends(require_session),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ModelDTO]:
    """Safe global free-eligible model catalog (zero API keys or tenant secrets)."""
    with db.api_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT id, provider, model_key, capabilities, free_eligible, enabled, checked_at "
                "FROM zo.model_catalog WHERE enabled = true AND free_eligible = true "
                "ORDER BY provider ASC, model_key ASC"
            )
        ).mappings().all()

    settings = get_settings()
    items: list[ModelDTO] = []
    for r in rows:
        prov = str(r["provider"])
        caps = [str(c) for c in (r["capabilities"] or [])]
        if provider and prov != provider:
            continue
        if capability and capability not in caps:
            continue
        items.append(
            ModelDTO(
                id=r["id"],
                provider=prov,
                model_key=str(r["model_key"]),
                capabilities=caps,
                free_eligible=bool(r["free_eligible"]),
                enabled=bool(r["enabled"]),
                checked_at=r["checked_at"],
                availability="ready" if (settings.zo_allow_synthetic_adapters and prov == "ollama") else "unknown",
            )
        )
    return PageResponse[ModelDTO](items=items, next_cursor=None, has_more=False)


# --- Workspace §3.8: Availability, Preferences, Providers, Model Routes, Quota ---

@workspace_models_router.get("/models/availability", response_model=PageResponse[ModelDTO])
def list_model_availability(
    modality: str | None = Query(default=None),
    privacy: str | None = Query(default=None),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ModelDTO]:
    if privacy is not None and privacy not in ("public", "internal", "confidential", "restricted"):
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid privacy", detail="Unsupported privacy class.")

    settings = get_settings()
    router = ModelRouter.configured(
        synthetic=settings.zo_allow_synthetic_adapters, live=settings.zo_allow_live_providers and settings.zo_free_only,
        key=settings.zo_groq_api_key.get_secret_value() if settings.zo_groq_api_key else None,
    )
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        cands = router.list_available_models(
            conn,
            workspace_id=principal.workspace_id,
            modality=modality,
            privacy=privacy,
            inference_mode="auto",
            member_id=principal.member_id,
        )
        checked_rows = conn.execute(
            text("SELECT id, checked_at FROM zo.model_catalog")
        ).mappings().all()
        checked_map = {r["id"]: r["checked_at"] for r in checked_rows}

    return PageResponse[ModelDTO](
        items=[
            ModelDTO(
                id=c.id,
                provider=c.provider,
                model_key=c.model_key,
                capabilities=c.capabilities,
                free_eligible=c.free_eligible,
                enabled=c.enabled,
                checked_at=checked_map[c.id],
                availability=c.availability,  # type: ignore[arg-type]
            )
            for c in cands
        ],
        next_cursor=None,
        has_more=False,
    )


@workspace_models_router.get("/models/preferences", response_model=ModelPreferenceDTO)
def get_model_preferences(
    response: Response,
    scope: str = Query(default="workspace"),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ModelPreferenceDTO:
    if scope not in ("member", "workspace"):
        raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Invalid scope", detail="scope must be 'member' or 'workspace'.")

    target_mid = str(principal.member_id) if scope == "member" else None
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        if target_mid is None:
            row = conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, member_id, "
                    "preference, model_id, inference_mode, allowed_providers, limits "
                    "FROM zo.model_preferences WHERE workspace_id = :ws AND member_id IS NULL"
                ),
                {"ws": str(principal.workspace_id)},
            ).mappings().first()
        else:
            row = conn.execute(
                text(
                    "SELECT id, workspace_id, created_at, updated_at, revision, member_id, "
                    "preference, model_id, inference_mode, allowed_providers, limits "
                    "FROM zo.model_preferences WHERE workspace_id = :ws AND member_id = :mid"
                ),
                {"ws": str(principal.workspace_id), "mid": target_mid},
            ).mappings().first()

        if row is None:
            # Lazily seed default free-only local-first preference on first read
            default_limits = LimitsDTO(
                max_steps=40,
                max_pages=10,
                max_items=500,
                timeout_seconds=600,
                max_model_calls=20,
                max_browser_seconds=480,
            ).model_dump(mode="json")
            if target_mid is None and not (
                "workspace.manage" in principal.capabilities or "provider.manage" in principal.capabilities
            ):
                # Non-admin reading unseeded workspace default gets synthetic default view without write
                with db.worker_tx(workspace_id=principal.workspace_id) as wconn:
                    row = wconn.execute(
                        text(
                            "INSERT INTO zo.model_preferences "
                            "(workspace_id, member_id, preference, inference_mode, allowed_providers, limits, revision) "
                            "VALUES (:ws, NULL, 'auto', 'local'::zo.inference_mode, '[\"ollama\"]'::jsonb, CAST(:lim AS jsonb), 1) "
                            "ON CONFLICT (workspace_id, member_id) DO UPDATE SET updated_at = now() "
                            "RETURNING id, workspace_id, created_at, updated_at, revision, member_id, "
                            "preference, model_id, inference_mode, allowed_providers, limits"
                        ),
                        {"ws": str(principal.workspace_id), "lim": json.dumps(default_limits)},
                    ).mappings().one()
            else:
                row = conn.execute(
                    text(
                        "INSERT INTO zo.model_preferences "
                        "(workspace_id, member_id, preference, inference_mode, allowed_providers, limits, revision) "
                        "VALUES (:ws, :mid, 'auto', 'local'::zo.inference_mode, '[\"ollama\"]'::jsonb, CAST(:lim AS jsonb), 1) "
                        "ON CONFLICT (workspace_id, member_id) DO UPDATE SET updated_at = now() "
                        "RETURNING id, workspace_id, created_at, updated_at, revision, member_id, "
                        "preference, model_id, inference_mode, allowed_providers, limits"
                    ),
                    {"ws": str(principal.workspace_id), "mid": target_mid, "lim": json.dumps(default_limits)},
                ).mappings().one()

    dto = ModelPreferenceDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=str(row["revision"]),
        member_id=row["member_id"],
        preference=row["preference"],
        model_id=row["model_id"],
        inference_mode=row["inference_mode"],
        allowed_providers=[str(p) for p in (row["allowed_providers"] or [])],
        limits=LimitsDTO.model_validate(row["limits"]),
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@workspace_models_router.put("/models/preferences", response_model=ModelPreferenceDTO)
def put_model_preferences(
    payload: ModelPreferencePutRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ModelPreferenceDTO:
    expected_rev = parse_if_match(if_match)
    if payload.scope == "workspace":
        require_capability(principal, "workspace.manage", "provider.manage")
    target_mid = str(principal.member_id) if payload.scope == "member" else None

    for prov in payload.allowed_providers:
        if prov not in SUPPORTED_PROVIDERS:
            raise ApiProblem(status=422, code="VALIDATION_FAILED", title="Unsupported provider", detail=f"Provider '{prov}' is not supported.")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        if target_mid is None:
            cur = conn.execute(
                text(
                    "SELECT id, revision, limits FROM zo.model_preferences "
                    "WHERE workspace_id = :ws AND member_id IS NULL FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id)},
            ).mappings().first()
        else:
            cur = conn.execute(
                text(
                    "SELECT id, revision, limits FROM zo.model_preferences "
                    "WHERE workspace_id = :ws AND member_id = :mid FOR UPDATE"
                ),
                {"ws": str(principal.workspace_id), "mid": target_mid},
            ).mappings().first()

        if cur is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Preference not found", detail="Fetch preferences before updating.")
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh model preferences before updating.",
                current_revision=str(cur["revision"]),
            )

        effective_limits = (
            payload.limits.model_dump(mode="json")
            if payload.limits is not None
            else dict(cur["limits"] or {})
        )

        row = conn.execute(
            text(
                "UPDATE zo.model_preferences SET "
                "preference = :pref, model_id = :modid, "
                "inference_mode = CAST(:im AS zo.inference_mode), "
                "allowed_providers = CAST(:ap AS jsonb), "
                "limits = CAST(:lim AS jsonb), "
                "revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :id "
                "RETURNING id, workspace_id, created_at, updated_at, revision, member_id, "
                "preference, model_id, inference_mode, allowed_providers, limits"
            ),
            {
                "ws": str(principal.workspace_id),
                "id": str(cur["id"]),
                "pref": payload.preference,
                "modid": str(payload.model_id) if payload.model_id else None,
                "im": payload.inference_mode,
                "ap": json.dumps(payload.allowed_providers),
                "lim": json.dumps(effective_limits),
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="model_preferences.update",
            resource_kind="model_preference",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"scope": payload.scope, "inference_mode": payload.inference_mode},
        )

    dto = ModelPreferenceDTO(
        id=row["id"],
        workspace_id=row["workspace_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        revision=str(row["revision"]),
        member_id=row["member_id"],
        preference=row["preference"],
        model_id=row["model_id"],
        inference_mode=row["inference_mode"],
        allowed_providers=[str(p) for p in (row["allowed_providers"] or [])],
        limits=LimitsDTO.model_validate(row["limits"]),
    )
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


def _ensure_workspace_providers(conn: Any, workspace_id: UUID, owner_id: UUID) -> None:
    allow_synth = get_settings().zo_allow_synthetic_adapters
    for prov in SUPPORTED_PROVIDERS:
        default_status = "ready" if (allow_synth and prov == "ollama") else "disabled"
        default_classes = (
            '["public", "internal", "confidential", "restricted"]'
            if prov == "ollama"
            else '["public"]'
        )
        conn.execute(
            text(
                "INSERT INTO zo.provider_connections "
                "(workspace_id, provider, owner_id, status, allowed_classes, quota_config, revision) "
                "VALUES (:ws, :prov, :own, :st, CAST(:ac AS jsonb), '{\"daily_requests\": \"50.000000\"}'::jsonb, 1) "
                "ON CONFLICT (workspace_id, provider) DO NOTHING"
            ),
            {"ws": str(workspace_id), "prov": prov, "own": str(owner_id), "st": default_status, "ac": default_classes},
        )


def _row_to_provider_dto(r: Any) -> ProviderDTO:
    settings = get_settings()
    raw_qc = dict(r["quota_config"] or {})
    is_synth_verified = raw_qc.get("verification_mode") == "synthetic"
    # Never expose synthetic verification timestamps or synthetic-ready state in normal HTTP mode
    status = r["status"]
    verified_at = r["verified_at"]
    if not settings.zo_allow_synthetic_adapters:
        if (is_synth_verified or not settings.zo_allow_live_providers or not settings.zo_groq_api_key
                or r["provider"] != "groq"):
            verified_at = None
            if is_synth_verified and status == "ready":
                status = "disabled"
    if r["provider"] == "ollama" and not settings.zo_allow_synthetic_adapters:
        if status == "ready":
            status = "disabled"
        verified_at = None
    qc = {str(k): str(v) for k, v in raw_qc.items() if str(k) != "verification_mode"}
    return ProviderDTO(
        id=r["id"],
        workspace_id=r["workspace_id"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
        revision=str(r["revision"]),
        provider=str(r["provider"]),
        status=status,
        allowed_classes=list(r["allowed_classes"] or []),
        verified_at=verified_at,
        quota_config=qc,
    )


@workspace_models_router.get("/providers", response_model=PageResponse[ProviderDTO])
def list_providers(
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[ProviderDTO]:
    require_capability(principal, "provider.manage", "workspace.manage")
    filters: dict[str, Any] = {}
    clauses = ["workspace_id = :ws"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "lim": limit + 1}
    if cursor is not None:
        cur_prov, cur_id = decode_str_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /providers",
            filters=filters,
        )
        clauses.append("(provider, id) > (:cur_prov, CAST(:cur_id AS uuid))")
        params["cur_prov"] = cur_prov
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        _ensure_workspace_providers(conn, principal.workspace_id, principal.member_id)
        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, updated_at, revision, provider, status, "
                f"allowed_classes, verified_at, quota_config "
                f"FROM zo.provider_connections WHERE {' AND '.join(clauses)} "
                f"ORDER BY provider ASC, id ASC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_str_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route="GET /providers",
            filters=filters,
            sort_str=str(page[-1]["provider"]),
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[ProviderDTO](
        items=[_row_to_provider_dto(r) for r in page],
        next_cursor=next_cur,
        has_more=has_more,
    )


@workspace_models_router.put("/providers/{provider}", response_model=ProviderDTO)
def put_provider(
    provider: str,
    payload: ProviderPutRequest,
    request: Request,
    response: Response,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> ProviderDTO:
    require_capability(principal, "provider.manage", "workspace.manage")
    if provider not in SUPPORTED_PROVIDERS:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Provider not found", detail=f"Unknown provider '{provider}'.")
    expected_rev = parse_if_match(if_match)

    # Document 03 governing privacy boundary: confidential & restricted data are strictly local-only
    if provider == "ollama" and payload.enabled and not get_settings().zo_allow_synthetic_adapters:
        raise ApiProblem(status=503, code="PROVIDER_UNAVAILABLE", title="Provider retired",
                         detail="This provider has been removed from device execution.")
    if provider in ("gemini", "groq") and any(c in ("confidential", "restricted") for c in payload.allowed_classes):
        raise ApiProblem(
            status=403,
            code="BLOCKED_PRIVACY",
            title="Sensitive privacy classes cannot use remote free-tier providers",
            detail=(
                "Privacy classes 'confidential' and 'restricted' are strictly local-only per Document 03 "
                "and cannot be enabled on remote free-tier cloud providers."
            ),
        )

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        _ensure_workspace_providers(conn, principal.workspace_id, principal.member_id)
        cur = conn.execute(
            text(
                "SELECT id, revision, quota_config FROM zo.provider_connections "
                "WHERE workspace_id = :ws AND provider = :prov FOR UPDATE"
            ),
            {"ws": str(principal.workspace_id), "prov": provider},
        ).mappings().one()
        if int(cur["revision"]) != expected_rev:
            raise ApiProblem(
                status=409,
                code="STALE_REVISION",
                title="Resource changed",
                detail="Refresh provider configuration before updating.",
                current_revision=str(cur["revision"]),
            )

        new_status = "ready" if payload.enabled else "disabled"
        existing_qc = dict(cur["quota_config"] or {})
        if payload.quota_config is None:
            qc_json = existing_qc
        else:
            qc_json = {k: str(v) for k, v in payload.quota_config.items()}
            if "verification_mode" in existing_qc:
                qc_json["verification_mode"] = existing_qc["verification_mode"]
        row = conn.execute(
            text(
                "UPDATE zo.provider_connections SET "
                "status = :st, allowed_classes = CAST(:ac AS jsonb), "
                "quota_config = CAST(:qc AS jsonb), revision = revision + 1 "
                "WHERE workspace_id = :ws AND id = :id "
                "RETURNING id, workspace_id, created_at, updated_at, revision, provider, status, "
                "allowed_classes, verified_at, quota_config"
            ),
            {
                "ws": str(principal.workspace_id),
                "id": str(cur["id"]),
                "st": new_status,
                "ac": json.dumps(payload.allowed_classes),
                "qc": json.dumps(qc_json),
            },
        ).mappings().one()

        record_audit_event(
            conn,
            workspace_id=principal.workspace_id,
            actor_id=principal.member_id,
            operation="provider.update",
            resource_kind="provider_connection",
            resource_id=row["id"],
            outcome="success",
            request_id=_req_id(request),
            details={"provider": provider, "status": new_status},
        )

    dto = _row_to_provider_dto(row)
    response.headers["ETag"] = f'"{dto.revision}"'
    return dto


@workspace_models_router.post("/providers/{provider}/verify", status_code=202, response_model=AcceptedOperationDTO)
def verify_provider(
    provider: str,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> AcceptedOperationDTO | JSONResponse:
    require_capability(principal, "provider.manage", "workspace.manage")
    if provider not in SUPPORTED_PROVIDERS:
        raise ApiProblem(status=404, code="NOT_FOUND", title="Provider not found", detail=f"Unknown provider '{provider}'.")

    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        idem_key, req_digest, cached = check_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /providers/{provider}/verify",
            raw_idem_key=idempotency_key,
            canonical_payload={"provider": provider},
        )
        if cached is not None:
            return JSONResponse(status_code=cached[0], content=cached[1])

        _ensure_workspace_providers(conn, principal.workspace_id, principal.member_id)
        p_row = conn.execute(
            text("SELECT id FROM zo.provider_connections WHERE workspace_id = :ws AND provider = :prov"),
            {"ws": str(principal.workspace_id), "prov": provider},
        ).mappings().one()

        jrow = conn.execute(
            text(
                "INSERT INTO zo.jobs "
                "(workspace_id, kind, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) "
                "VALUES (:ws, 'provider.verify', CAST(:pl AS jsonb), 'queued', 0, 3, 0, now(), now() + interval '5 minutes', :dk) "
                "RETURNING id"
            ),
            {
                "ws": str(principal.workspace_id),
                "pl": json.dumps(
                    {
                        "provider": provider,
                        "result_resource_id": str(p_row["id"]),
                        "requester_id": str(principal.member_id),
                    }
                ),
                "dk": f"provider.verify:{provider}:{idem_key}",
            },
        ).mappings().one()

        dto = AcceptedOperationDTO(
            operation_id=jrow["id"],
            state="queued",
            resource_id=p_row["id"],
            status_url=f"/api/v1/workspaces/{principal.workspace_id}/operations/{jrow['id']}",
        )
        save_idempotency(
            conn,
            workspace_id=principal.workspace_id,
            principal_key=f"member:{principal.member_id}",
            route=f"POST /providers/{provider}/verify",
            idem_key=idem_key,
            request_digest=req_digest,
            status_code=202,
            response_body=dto.model_dump(mode="json"),
        )
    response.headers["Location"] = dto.status_url or ""
    return dto


@workspace_models_router.post("/providers/{provider}/secret", status_code=204)
def enroll_provider_secret(
    provider: str,
    _payload: ProviderSecretRequest,
    if_match: str | None = Header(default=None, alias="If-Match"),
    principal: WorkspacePrincipal = Depends(require_workspace_member_csrf),
) -> Response:
    """Conditional secret enrollment endpoint — disabled by default unless verified vault is enabled (Doc 05 §3.8)."""
    require_capability(principal, "provider.manage")
    parse_if_match(if_match)
    raise ApiProblem(
        status=403,
        code="POLICY_DENIED",
        title="Cloud provider secret enrollment disabled",
        detail=f"Direct secret enrollment for '{provider}' is disabled in zero-cost local pilot mode.",
    )


@workspace_models_router.get("/runs/{run_id}/model-routes", response_model=PageResponse[RouteRecordDTO])
def list_run_model_routes(
    run_id: UUID,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    settings: Settings = Depends(get_settings),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> PageResponse[RouteRecordDTO]:
    require_capability(principal, "run.read", "audit.read")
    filters = {"run_id": str(run_id)}
    clauses = ["workspace_id = :ws", "(run_id = :rid OR task_id = :tid)"]
    params: dict[str, Any] = {"ws": str(principal.workspace_id), "rid": str(run_id), "lim": limit + 1}
    if cursor is not None:
        cur_ts, cur_id = decode_cursor(
            token=cursor,
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/model-routes",
            filters=filters,
        )
        clauses.append("(created_at, id) < (:cur_ts, CAST(:cur_id AS uuid))")
        params["cur_ts"] = cur_ts
        params["cur_id"] = str(cur_id)
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        run_row = conn.execute(
            text("SELECT id, task_id FROM zo.runs WHERE workspace_id = :ws AND id = :rid"),
            {"ws": str(principal.workspace_id), "rid": str(run_id)},
        ).mappings().first()
        if run_row is None:
            raise ApiProblem(status=404, code="NOT_FOUND", title="Run not found", detail="Run not found.")
        params["tid"] = str(run_row["task_id"])

        rows = conn.execute(
            text(
                f"SELECT id, workspace_id, created_at, run_id, task_id, agent_id, model_id, "
                f"modality, privacy, route_reason, input_tokens, output_tokens, latency_ms, status "
                f"FROM zo.model_calls "
                f"WHERE {' AND '.join(clauses)} "
                f"ORDER BY created_at DESC, id DESC LIMIT :lim"
            ),
            params,
        ).mappings().all()

    has_more = len(rows) > limit
    page = rows[:limit]
    next_cur = (
        encode_cursor(
            secret=settings.zo_cursor_secret,
            actor_id=str(principal.member_id),
            workspace_id=str(principal.workspace_id),
            route=f"GET /runs/{run_id}/model-routes",
            filters=filters,
            created_at=page[-1]["created_at"],
            row_id=page[-1]["id"],
        )
        if has_more and page
        else None
    )
    return PageResponse[RouteRecordDTO](
        items=[
            RouteRecordDTO(
                id=r["id"],
                workspace_id=r["workspace_id"],
                created_at=r["created_at"],
                run_id=r["run_id"],
                task_id=r["task_id"],
                agent_id=r["agent_id"],
                model_id=r["model_id"],
                modality=str(r["modality"]),
                privacy=r["privacy"],
                route_reason=str(r["route_reason"]),
                input_tokens=str(r["input_tokens"]),
                output_tokens=str(r["output_tokens"]),
                latency_ms=int(r["latency_ms"]),
                status=str(r["status"]),
            )
            for r in page
        ],
        next_cursor=next_cur,
        has_more=has_more,
    )


@workspace_models_router.get("/quota", response_model=list[QuotaDTO])
def list_quota_windows(
    provider: str | None = Query(default=None),
    principal: WorkspacePrincipal = Depends(require_workspace_member),
    db: DatabaseRegistry = Depends(get_db_registry),
) -> list[QuotaDTO]:
    with db.tenant_tx(
        workspace_id=principal.workspace_id,
        member_id=principal.member_id,
        user_id=principal.session.user_id,
    ) as conn:
        if "provider.manage" in principal.capabilities or "task.write" in principal.capabilities:
            ensure_default_quota_window(conn, workspace_id=principal.workspace_id, provider="ollama")
        clauses = ["workspace_id = :ws"]
        params: dict[str, Any] = {"ws": str(principal.workspace_id)}
        if provider is not None:
            clauses.append("provider = :prov")
            params["prov"] = provider

        rows = conn.execute(
            text(
                f"SELECT provider, resource, unit, window_start, window_end, "
                f"hard_limit, reserved, consumed, source, checked_at "
                f"FROM zo.quota_windows WHERE {' AND '.join(clauses)} "
                f"ORDER BY provider ASC, window_start DESC"
            ),
            params,
        ).mappings().all()

    return [
        QuotaDTO(
            provider=str(r["provider"]),
            resource=str(r["resource"]),
            unit=str(r["unit"]),
            window_start=r["window_start"],
            window_end=r["window_end"],
            hard_limit=str(r["hard_limit"]),
            reserved=str(r["reserved"]),
            consumed=str(r["consumed"]),
            source=str(r["source"]),
            checked_at=r["checked_at"],
        )
        for r in rows
    ]
