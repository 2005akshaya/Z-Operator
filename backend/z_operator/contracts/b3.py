"""Strict closed Pydantic v2 DTOs for Phase 6 B3 (Models, Routing, Quotas, Voice — Doc 05 §3.1, §3.3, §3.8)."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import Field

from z_operator.contracts.b1 import LimitsDTO, PrivacyClass, StrictModel
from z_operator.contracts.b2 import InferenceMode

ModelAvailability = Literal["ready", "blocked", "unknown"]
PreferenceMode = Literal["auto", "local", "explicit"]
PreferenceScope = Literal["member", "workspace"]
ProviderStatus = Literal["disabled", "ready", "blocked", "expired"]
VoiceStatus = Literal["pending", "ready", "failed", "confirmed", "deleted"]


class ModelDTO(StrictModel):
    id: UUID
    provider: str
    model_key: str
    capabilities: list[str]
    free_eligible: bool
    enabled: bool
    checked_at: datetime
    availability: ModelAvailability


class ModelPreferenceDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    member_id: UUID | None = None
    preference: PreferenceMode
    model_id: UUID | None = None
    inference_mode: InferenceMode
    allowed_providers: list[str]
    limits: LimitsDTO


class ModelPreferencePutRequest(StrictModel):
    preference: PreferenceMode
    model_id: UUID | None = None
    inference_mode: InferenceMode
    allowed_providers: list[str] = Field(default_factory=list)
    limits: LimitsDTO
    scope: PreferenceScope


class ProviderDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    provider: str
    status: ProviderStatus
    allowed_classes: list[PrivacyClass]
    verified_at: datetime | None = None
    quota_config: dict[str, str]


class ProviderPutRequest(StrictModel):
    enabled: bool
    allowed_classes: list[PrivacyClass]
    quota_config: dict[str, Decimal] = Field(default_factory=dict)


class ProviderSecretRequest(StrictModel):
    secret: str = Field(min_length=8, max_length=512)


class RouteRecordDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID | None = None
    task_id: UUID | None = None
    agent_id: UUID | None = None
    model_id: UUID
    modality: str
    privacy: PrivacyClass
    route_reason: str
    input_tokens: str
    output_tokens: str
    latency_ms: int
    status: str


class QuotaDTO(StrictModel):
    provider: str
    resource: str
    unit: str
    window_start: datetime
    window_end: datetime
    hard_limit: str
    reserved: str
    consumed: str
    source: str
    checked_at: datetime


class VoiceTranscriptionCreateRequest(StrictModel):
    audio_artifact_id: UUID
    locale: str = Field(min_length=2, max_length=16)
    consent_id: UUID
    task_id: UUID | None = None


class VoiceDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    task_id: UUID | None = None
    locale: str
    transcript: str | None = None
    status: VoiceStatus
    model_id: UUID | None = None
    confirmed_at: datetime | None = None


class VoicePatchRequest(StrictModel):
    transcript: str = Field(min_length=1, max_length=16384)
    confirm: bool = False
