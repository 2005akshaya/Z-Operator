"""Strict closed Pydantic v2 DTOs for Phase 6 B7 (Notifications, ROI/Usage, Retention/Deletions).

Covers the final 14 normative REST routes (#39-40, #156-160, #182-187, #200) -> 203/203 cumulative coverage.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import Field, field_validator

from z_operator.contracts.b1 import StrictModel

NotificationChannel = Literal["in_app", "email", "webhook"]
NotificationFrequency = Literal["instant", "digest"]
DeletionState = Literal["pending", "running", "blocked", "completed", "failed"]
ReportFormat = Literal["xlsx", "csv", "pdf", "json"]


# --- Notifications (§3.8 #156–160) ---


class NotificationDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID | None = None
    exception_id: UUID | None = None
    kind: str
    title: str
    body: str
    read_at: datetime | None = None
    data: dict[str, Any] = Field(default_factory=dict)


class NotificationReadAllRequest(StrictModel):
    through: datetime | None = None


class NotificationReadAllResponse(StrictModel):
    updated: int = Field(ge=0)


class NotificationPreferenceConfigDTO(StrictModel):
    frequency: NotificationFrequency = "instant"
    target_label: str | None = Field(default=None, max_length=120)


class NotificationPreferenceUpdateRequest(StrictModel):
    enabled: bool
    config: NotificationPreferenceConfigDTO = Field(default_factory=NotificationPreferenceConfigDTO)


class NotificationPreferenceDTO(StrictModel):
    channel: NotificationChannel
    label: str
    enabled: bool
    available: bool
    availability_note: str
    config: NotificationPreferenceConfigDTO
    revision: str


# --- ROI & Usage (§3.9 #182–187) ---


class RoiBaselineCreateRequest(StrictModel):
    workflow_id: UUID | None = None
    name: str = Field(min_length=1, max_length=160)
    manual_minutes: Decimal = Field(ge=Decimal("0"), max_digits=20, decimal_places=6)
    hourly_rate: Decimal | None = Field(default=None, ge=Decimal("0"), max_digits=20, decimal_places=6)
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    source: str = Field(default="workspace_estimate", min_length=1, max_length=160)
    effective_at: datetime | None = None

    @field_validator("currency")
    @classmethod
    def _upper_currency(cls, v: str | None) -> str | None:
        return v.strip().upper() if v is not None else None


class RoiBaselinePatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    manual_minutes: Decimal | None = Field(default=None, ge=Decimal("0"), max_digits=20, decimal_places=6)
    hourly_rate: Decimal | None = Field(default=None, ge=Decimal("0"), max_digits=20, decimal_places=6)
    currency: str | None = Field(default=None, min_length=3, max_length=8)
    source: str | None = Field(default=None, min_length=1, max_length=160)
    effective_at: datetime | None = None

    @field_validator("currency")
    @classmethod
    def _upper_currency(cls, v: str | None) -> str | None:
        return v.strip().upper() if v is not None else None


class RoiBaselineDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    workflow_id: UUID | None = None
    workflow_name: str | None = None
    name: str
    manual_minutes: str
    hourly_rate: str | None = None
    currency: str | None = None
    source: str
    effective_at: datetime
    revision: str
    updated_at: datetime


class RoiSummaryDTO(StrictModel):
    window_start: datetime
    window_end: datetime
    completed: int
    partial: int
    failed: int
    eligible_items: int
    manual_baseline_minutes: str | None = None
    human_intervention_minutes: str | None = None
    time_saved_minutes: str | None = None
    elapsed_minutes: str
    estimated_labor_value: str | None = None
    currency: str | None = None
    estimated: bool = True
    methodology_version: str = "roi_v1.0_gross_labor_only"
    net_savings_note: str = "Net savings unavailable (costs not provided)"


class UsageRecordDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    run_id: UUID | None = None
    metric: str
    units: str
    unit: str
    measured: bool
    occurred_at: datetime
    source: str


class RoiExportRequest(StrictModel):
    from_at: datetime | None = Field(default=None, alias="from")
    to_at: datetime | None = Field(default=None, alias="to")
    workflow_id: UUID | None = None
    format: ReportFormat = "csv"

    model_config = {"extra": "forbid", "populate_by_name": True}


class RoiExportResultDTO(StrictModel):
    artifact_id: UUID
    filename: str
    format: ReportFormat
    sha256: str
    generated_at: datetime
    content_preview: str


# --- Retention & Deletions (§3.2 #39–40, #200) ---


class DeletionCreateRequest(StrictModel):
    resource_kind: Literal["artifact", "recording", "voice_transcript", "discovery_signals", "dataset", "report"]
    resource_id: UUID | None = None
    reason: str = Field(min_length=3, max_length=500)


class DeletionJobDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    requester_id: UUID | None = None
    resource_kind: str
    resource_id: UUID | None = None
    state: DeletionState
    removed_count: int = Field(ge=0)
    reason: str
    progress: dict[str, Any] = Field(default_factory=dict)
    expires_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
