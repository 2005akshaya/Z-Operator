"""Provider-neutral AI model router (Ollama, Gemini, Groq) with strict privacy, free-only, and quota gates.

All model outputs are untrusted proposals; no model may execute browser actions or bypass policy/approvals.
No live external API calls are made unless explicitly configured and verified; clearly labelled synthetic
test adapters are used in offline/pilot test mode.
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Protocol
from uuid import UUID, uuid4

from sqlalchemy import Connection, text

from z_operator.api.errors import ApiProblem
from z_operator.application.quotas import release_quota, reserve_quota, settle_quota

SUPPORTED_PROVIDERS: tuple[str, ...] = ("ollama", "gemini", "groq")
CLOUD_PROVIDERS: frozenset[str] = frozenset({"gemini", "groq"})


class ProviderRateLimitedError(Exception):
    """Raised when a free provider returns HTTP 429 rate limit."""


class ProviderUnavailableError(Exception):
    """Raised when a provider is unreachable or returns an error."""


@dataclass(frozen=True)
class ModelCandidate:
    id: UUID
    provider: str
    model_key: str
    capabilities: list[str]
    free_eligible: bool
    enabled: bool
    availability: str  # "ready" | "blocked" | "unknown"


@dataclass(frozen=True)
class ModelInvocationResult:
    model_id: UUID
    provider: str
    model_key: str
    route_reason: str
    raw_output: str
    input_tokens: int
    output_tokens: int
    latency_ms: int
    adapter_label: str


class ModelAdapter(Protocol):
    adapter_label: str

    def invoke(self, *, model_key: str, prompt: str, modality: str) -> tuple[str, int, int]:
        """Return (raw_json_text, input_tokens, output_tokens)."""
        ...


class SyntheticLocalOllamaAdapter:
    """Clearly labelled deterministic local-simulation adapter (no external network, no large weights)."""

    adapter_label = "synthetic_ollama_local_v1"

    def invoke(self, *, model_key: str, prompt: str, modality: str) -> tuple[str, int, int]:
        in_tok = max(12, len(prompt.split()) * 2)
        parsed = _deterministic_structured_plan(prompt)
        out_str = json.dumps(parsed)
        out_tok = max(20, len(out_str.split()) * 2)
        return out_str, in_tok, out_tok


class SyntheticCloudAdapter:
    """Clearly labelled synthetic cloud-provider adapter for Gemini/Groq offline evaluation."""

    def __init__(self, provider: str) -> None:
        self.provider = provider
        self.adapter_label = f"synthetic_{provider}_free_v1"

    def invoke(self, *, model_key: str, prompt: str, modality: str) -> tuple[str, int, int]:
        in_tok = max(12, len(prompt.split()) * 2)
        parsed = _deterministic_structured_plan(prompt)
        out_str = json.dumps(parsed)
        out_tok = max(20, len(out_str.split()) * 2)
        return out_str, in_tok, out_tok


def _deterministic_structured_plan(prompt: str) -> dict[str, Any]:
    """Produce a structured untrusted proposal JSON for bounded LangGraph planning."""
    lower = prompt.lower()
    needs_clarification = "clarify" in lower or "ambiguous" in lower
    clarification_q = (
        "Which enquiry status filter should be applied (e.g. pending or all)?"
        if needs_clarification
        else None
    )
    return {
        "needs_clarification": needs_clarification,
        "clarification_question": clarification_q,
        "steps": [
            {"key": "observe_crm", "kind": "observe", "title": "Observe permitted origin (read-only)"},
            {"key": "extract_enquiries", "kind": "extract", "title": "Extract matching records into dataset"},
            {"key": "verify_dataset", "kind": "verify", "title": "Independently verify extracted rows and coverage"},
        ],
    }


class ModelRouter:
    """Capability-, privacy-, preference-, and quota-aware free-only model router."""

    def __init__(
        self,
        adapters: dict[str, ModelAdapter] | None = None,
    ) -> None:
        self.adapters: dict[str, ModelAdapter] = adapters or {
            "ollama": SyntheticLocalOllamaAdapter(),
            "gemini": SyntheticCloudAdapter("gemini"),
            "groq": SyntheticCloudAdapter("groq"),
        }

    def list_available_models(
        self,
        conn: Connection,
        *,
        workspace_id: UUID,
        modality: str | None = None,
        privacy: str | None = None,
        inference_mode: str = "auto",
    ) -> list[ModelCandidate]:
        catalog_rows = conn.execute(
            text(
                "SELECT id, provider, model_key, capabilities, enabled, free_eligible "
                "FROM zo.model_catalog WHERE enabled = true AND free_eligible = true "
                "ORDER BY CASE provider WHEN 'ollama' THEN 0 WHEN 'gemini' THEN 1 ELSE 2 END, model_key ASC"
            )
        ).mappings().all()

        prov_rows = conn.execute(
            text(
                "SELECT provider, status, allowed_classes FROM zo.provider_connections "
                "WHERE workspace_id = :ws"
            ),
            {"ws": str(workspace_id)},
        ).mappings().all()
        prov_map = {str(r["provider"]): dict(r) for r in prov_rows}

        candidates: list[ModelCandidate] = []
        for row in catalog_rows:
            prov = str(row["provider"])
            caps = [str(c) for c in (row["capabilities"] or [])]
            if modality and modality not in caps:
                continue

            # Compute privacy + mode + connection availability
            availability = "unknown"
            pconn = prov_map.get(prov)

            if inference_mode == "local" and prov in CLOUD_PROVIDERS:
                availability = "blocked"
            elif inference_mode == "cloud" and prov == "ollama":
                availability = "blocked"
            elif privacy == "restricted" and prov in CLOUD_PROVIDERS:
                # Restricted data is strictly local-only; never leaves machine
                availability = "blocked"
            elif pconn is not None:
                pstatus = str(pconn["status"])
                allowed = [str(c) for c in (pconn["allowed_classes"] or [])]
                if pstatus != "ready":
                    availability = "blocked"
                elif privacy and allowed and privacy not in allowed:
                    availability = "blocked"
                elif privacy in ("confidential", "restricted") and prov in CLOUD_PROVIDERS and privacy not in allowed:
                    availability = "blocked"
                else:
                    availability = "ready"
            else:
                # Unconfigured cloud providers are blocked by default; local ollama is ready in local synthetic pilot
                if prov == "ollama":
                    availability = "ready"
                else:
                    availability = "blocked"

            candidates.append(
                ModelCandidate(
                    id=row["id"],
                    provider=prov,
                    model_key=str(row["model_key"]),
                    capabilities=caps,
                    free_eligible=bool(row["free_eligible"]),
                    enabled=bool(row["enabled"]),
                    availability=availability,
                )
            )
        return candidates

    def invoke_routed(
        self,
        conn: Connection,
        *,
        workspace_id: UUID,
        modality: str,
        privacy: str,
        inference_mode: str,
        prompt: str,
        task_id: UUID | None = None,
        run_id: UUID | None = None,
        correlation_id: UUID | None = None,
        dedupe_prefix: str = "route",
    ) -> ModelInvocationResult:
        """Select eligible free model, reserve quota atomically, invoke with 429 fallback, and log model_calls."""
        candidates = self.list_available_models(
            conn,
            workspace_id=workspace_id,
            modality=modality,
            privacy=privacy,
            inference_mode=inference_mode,
        )
        eligible = [c for c in candidates if c.availability == "ready"]
        if not eligible:
            if privacy in ("restricted", "confidential") and inference_mode == "cloud":
                raise ApiProblem(
                    status=403,
                    code="BLOCKED_PRIVACY",
                    title="Privacy policy blocked cloud model routing",
                    detail=f"No cloud model is eligible for privacy class '{privacy}'.",
                )
            raise ApiProblem(
                status=503,
                code="PROVIDER_UNAVAILABLE",
                title="No eligible free model available",
                detail="No enabled, free-eligible model satisfies the requested modality, privacy, and inference mode.",
            )

        corr = correlation_id or uuid4()
        last_error: Exception | None = None

        for idx, cand in enumerate(eligible):
            adapter = self.adapters.get(cand.provider)
            if adapter is None:
                continue

            res_key = f"{dedupe_prefix}:{cand.provider}:{corr}:{idx}"
            try:
                reservation = reserve_quota(
                    conn,
                    workspace_id=workspace_id,
                    provider=cand.provider,
                    resource="requests",
                    amount=Decimal("1.000000"),
                    dedupe_key=res_key,
                    run_id=run_id,
                )
            except ApiProblem as exc:
                last_error = exc
                self._record_model_call(
                    conn,
                    workspace_id=workspace_id,
                    run_id=run_id,
                    task_id=task_id,
                    model_id=cand.id,
                    modality=modality,
                    privacy=privacy,
                    route_reason=f"quota_blocked:{cand.provider}",
                    input_tokens=0,
                    output_tokens=0,
                    latency_ms=0,
                    status="quota_blocked",
                    correlation_id=corr,
                )
                continue

            t0 = time.monotonic()
            try:
                raw_out, in_tok, out_tok = adapter.invoke(
                    model_key=cand.model_key,
                    prompt=prompt,
                    modality=modality,
                )
                latency_ms = max(1, int((time.monotonic() - t0) * 1000))
                settle_quota(
                    conn,
                    workspace_id=workspace_id,
                    reservation=reservation,
                    actual_consumed=Decimal("1.000000"),
                    run_id=run_id,
                    metric="model_calls",
                    unit="count",
                )
                reason = (
                    f"fallback_after_error:{cand.provider}:{adapter.adapter_label}"
                    if idx > 0
                    else f"primary:{cand.provider}:{adapter.adapter_label}"
                )
                self._record_model_call(
                    conn,
                    workspace_id=workspace_id,
                    run_id=run_id,
                    task_id=task_id,
                    model_id=cand.id,
                    modality=modality,
                    privacy=privacy,
                    route_reason=reason,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    latency_ms=latency_ms,
                    status="ok",
                    correlation_id=corr,
                )
                return ModelInvocationResult(
                    model_id=cand.id,
                    provider=cand.provider,
                    model_key=cand.model_key,
                    route_reason=reason,
                    raw_output=raw_out,
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    latency_ms=latency_ms,
                    adapter_label=adapter.adapter_label,
                )
            except (ProviderRateLimitedError, ProviderUnavailableError) as exc:
                latency_ms = max(1, int((time.monotonic() - t0) * 1000))
                release_quota(conn, workspace_id=workspace_id, reservation=reservation)
                last_error = exc
                status_str = "rate_limited" if isinstance(exc, ProviderRateLimitedError) else "unavailable"
                self._record_model_call(
                    conn,
                    workspace_id=workspace_id,
                    run_id=run_id,
                    task_id=task_id,
                    model_id=cand.id,
                    modality=modality,
                    privacy=privacy,
                    route_reason=f"{status_str}:{cand.provider}",
                    input_tokens=0,
                    output_tokens=0,
                    latency_ms=latency_ms,
                    status=status_str,
                    correlation_id=corr,
                )
                continue

        if isinstance(last_error, ApiProblem):
            raise last_error
        if isinstance(last_error, ProviderRateLimitedError):
            raise ApiProblem(
                status=429,
                code="RATE_LIMITED",
                title="All eligible free providers rate limited",
                detail="All eligible free-tier providers returned 429; paid fallback is disabled.",
                retry_after=30,
            )
        raise ApiProblem(
            status=503,
            code="PROVIDER_UNAVAILABLE",
            title="All eligible providers unavailable",
            detail="No eligible free-tier model provider could complete the request.",
        )

    def _record_model_call(
        self,
        conn: Connection,
        *,
        workspace_id: UUID,
        run_id: UUID | None,
        task_id: UUID | None,
        model_id: UUID,
        modality: str,
        privacy: str,
        route_reason: str,
        input_tokens: int,
        output_tokens: int,
        latency_ms: int,
        status: str,
        correlation_id: UUID,
    ) -> None:
        conn.execute(
            text(
                "INSERT INTO zo.model_calls "
                "(workspace_id, run_id, task_id, model_id, modality, privacy, route_reason, "
                " input_tokens, output_tokens, latency_ms, status, correlation_id) "
                "VALUES (:ws, :rid, :tid, :mid, :mod, CAST(:priv AS zo.privacy_class), :rr, "
                " :itok, :otok, :lat, :st, :corr)"
            ),
            {
                "ws": str(workspace_id),
                "rid": str(run_id) if run_id else None,
                "tid": str(task_id) if task_id else None,
                "mid": str(model_id),
                "mod": modality,
                "priv": privacy,
                "rr": route_reason,
                "itok": input_tokens,
                "otok": output_tokens,
                "lat": latency_ms,
                "st": status,
                "corr": str(correlation_id),
            },
        )
