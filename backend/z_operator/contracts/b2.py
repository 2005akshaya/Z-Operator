"""Strict closed Pydantic v2 DTOs for Phase 6 B2 Core Operator Loop (Doc 05 v1.0 + v1.1)."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field, field_validator

from z_operator.contracts.b1 import (
    ActionKind,
    LimitsDTO,
    PrivacyClass,
    RiskClass,
    StrictModel,
)

BrowserMode = Literal["local", "cloud"]
InferenceMode = Literal["local", "cloud", "auto"]
TaskStatus = Literal["draft", "clarifying", "planning", "planned", "archived"]
RunKind = Literal["real", "dry_run"]
RunState = Literal[
    "queued",
    "running",
    "awaiting_approval",
    "paused",
    "manual_takeover",
    "retrying",
    "reconciling",
    "verifying",
    "completed",
    "partial",
    "failed",
    "blocked",
    "cancelled",
    "expired",
]
VerificationState = Literal["pass", "fail", "unknown"]
StepStatus = Literal["pending", "running", "waiting", "completed", "failed", "skipped", "blocked"]
ItemState = Literal["pending", "processing", "done", "failed", "skipped", "unknown"]
ReportFormat = Literal["xlsx", "csv", "pdf", "json"]
ReportStatus = Literal["pending", "ready", "failed", "deleted"]
DatasetStatus = Literal["building", "ready", "partial", "deleted"]
ArtifactStatus = Literal["staged", "ready", "quarantined", "deleted"]
CommandKind = Literal["pause", "resume", "cancel", "takeover", "handback"]
CommandStatus = Literal["pending", "applied", "rejected", "expired"]
PlanConfirmDecision = Literal["confirm", "reject", "revoke"]

Scalar = str | int | float | bool | None


class AcceptedOperationDTO(StrictModel):
    operation_id: UUID
    state: Literal["queued", "accepted"] = "queued"
    resource_id: UUID | None = None
    status_url: str | None = None


class FieldDefDTO(StrictModel):
    key: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z][a-zA-Z0-9_]*$")
    label: str = Field(min_length=1, max_length=120)
    type: Literal["string", "integer", "decimal", "boolean", "date", "datetime"]
    required: bool = True


class OutputSpecDTO(StrictModel):
    fields: list[FieldDefDTO] = Field(default_factory=list)
    format: ReportFormat | None = None
    filters: dict[str, Scalar] | None = None


_VALID_FIELD_TYPES: set[str] = {"string", "integer", "decimal", "boolean", "date", "datetime"}
_VALID_REPORT_FORMATS: set[str] = {"xlsx", "csv", "pdf", "json"}
_FIELD_KEY_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]*$")


def normalize_stored_field_defs(raw_fields: Any) -> list[FieldDefDTO]:
    """Deterministically normalize stored/workflow FieldDef entries without inventing prose semantics.

    - Preserves any explicit valid label.
    - When a workflow schema or historical row omitted `label`, mechanically defaults `label` to `key`
      so workspace lists (`GET /tasks`, `GET /datasets`, `GET /reports`) never fail with HTTP 500.
    """
    if not isinstance(raw_fields, list):
        return []
    out: list[FieldDefDTO] = []
    seen: set[str] = set()
    for idx, item in enumerate(raw_fields):
        if isinstance(item, FieldDefDTO):
            if item.key not in seen:
                seen.add(item.key)
                out.append(item)
            continue
        if isinstance(item, str):
            raw_key = item.strip()
            raw_label: str | None = None
            raw_type = "string"
            raw_req = True
        elif isinstance(item, dict):
            raw_key = str(item.get("key") or "").strip()
            lbl = item.get("label")
            raw_label = lbl.strip() if isinstance(lbl, str) and lbl.strip() else None
            raw_type = str(item.get("type") or "string").strip()
            raw_req = bool(item.get("required", True))
        else:
            continue

        if not raw_key:
            continue
        if _FIELD_KEY_RE.match(raw_key):
            safe_key = raw_key[:64]
        else:
            cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", raw_key).strip("_")
            if not cleaned or not cleaned[0].isalpha():
                cleaned = f"f_{cleaned}" if cleaned else f"field_{idx + 1}"
            safe_key = cleaned[:64]

        if safe_key in seen:
            continue
        seen.add(safe_key)
        safe_label = (raw_label if raw_label else raw_key)[:120]
        safe_type: Any = raw_type if raw_type in _VALID_FIELD_TYPES else "string"
        out.append(
            FieldDefDTO(
                key=safe_key,
                label=safe_label,
                type=safe_type,
                required=raw_req,
            )
        )
    return out


def normalize_stored_output_spec(raw_spec: Any) -> OutputSpecDTO:
    """Normalize a stored JSONB output_spec / expected_output / report parameters object into OutputSpecDTO."""
    if isinstance(raw_spec, OutputSpecDTO):
        return raw_spec
    if not isinstance(raw_spec, dict):
        return OutputSpecDTO()
    fields = normalize_stored_field_defs(raw_spec.get("fields"))
    raw_fmt = raw_spec.get("format")
    fmt: Any = raw_fmt if isinstance(raw_fmt, str) and raw_fmt in _VALID_REPORT_FORMATS else None
    raw_filters = raw_spec.get("filters")
    filters: dict[str, Scalar] | None = None
    if isinstance(raw_filters, dict):
        filters = {
            str(k): (v if isinstance(v, str | int | float | bool) or v is None else str(v))
            for k, v in raw_filters.items()
        }
    return OutputSpecDTO(fields=fields, format=fmt, filters=filters)


class InputRefDTO(StrictModel):
    name: str = Field(min_length=1, max_length=64)
    kind: Literal["value", "artifact", "credential"]
    privacy: PrivacyClass = "internal"
    value: Scalar = None
    artifact_id: UUID | None = None
    credential_id: UUID | None = None


class TaskCreateRequest(StrictModel):
    title: str = Field(min_length=1, max_length=200)
    goal: str = Field(min_length=1, max_length=16384)
    locale: str = Field(default="en", min_length=2, max_length=16)
    privacy: PrivacyClass = "internal"
    browser_mode: BrowserMode = "local"
    inference_mode: InferenceMode = "local"
    site_ids: list[UUID] = Field(default_factory=list)
    inputs: list[InputRefDTO] = Field(default_factory=list)
    output_spec: OutputSpecDTO = Field(default_factory=OutputSpecDTO)
    limits: LimitsDTO = Field(
        default_factory=lambda: LimitsDTO(
            max_steps=40,
            max_pages=10,
            max_items=500,
            timeout_seconds=600,
            max_model_calls=20,
            max_browser_seconds=480,
        )
    )


class TaskPatchRequest(StrictModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    goal: str | None = Field(default=None, min_length=1, max_length=16384)
    locale: str | None = Field(default=None, min_length=2, max_length=16)
    privacy: PrivacyClass | None = None
    browser_mode: BrowserMode | None = None
    inference_mode: InferenceMode | None = None
    site_ids: list[UUID] | None = None
    inputs: list[InputRefDTO] | None = None
    output_spec: OutputSpecDTO | None = None
    limits: LimitsDTO | None = None


class TaskIntentDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    title: str
    goal: str
    locale: str
    privacy: PrivacyClass
    browser_mode: BrowserMode
    inference_mode: InferenceMode
    status: TaskStatus
    site_ids: list[UUID]
    inputs: list[InputRefDTO]
    output_spec: OutputSpecDTO
    limits: LimitsDTO
    parent_task_id: UUID | None = None


class ClarificationDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    task_id: UUID
    question: str
    required: bool
    answer: Scalar = None
    answered_at: datetime | None = None


class ClarificationAnswerRequest(StrictModel):
    answer: Scalar


class PlanRequest(StrictModel):
    workflow_version_id: UUID | None = None
    expected_intent_revision: str = Field(pattern=r"^[1-9][0-9]*$")


class PostconditionDTO(StrictModel):
    kind: Literal[
        "element_present",
        "url_matches",
        "value_equals",
        "record_count",
        "record_state",
        "no_external_effect",
    ]
    field: str | None = None
    expected: Scalar = None
    timeout_ms: int = Field(default=5000, ge=100, le=60000)


class PlanNodeDTO(StrictModel):
    key: str = Field(min_length=1, max_length=64)
    kind: ActionKind | Literal["verify", "report", "branch"]
    depends_on: list[str] = Field(default_factory=list)
    title: str = Field(min_length=1, max_length=200)
    site_id: UUID | None = None
    arguments: dict[str, Any] = Field(default_factory=dict)
    expected: PostconditionDTO
    risk_hint: RiskClass = "read"


class GraphDTO(StrictModel):
    schema_version: int = 1
    nodes: list[PlanNodeDTO] = Field(default_factory=list)


class PlanVersionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    task_id: UUID
    version: int
    intent_revision: str
    policy_id: UUID
    workflow_version_id: UUID | None = None
    graph: GraphDTO
    expected_output: OutputSpecDTO
    digest: str
    confirmation: Literal["pending", "confirmed", "rejected", "revoked"]


class PlanConfirmRequest(StrictModel):
    digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    decision: PlanConfirmDecision


class PlanConfirmationDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    plan_id: UUID
    member_id: UUID
    digest: str
    decision: PlanConfirmDecision
    expires_at: datetime | None = None


class SourceRefDTO(StrictModel):
    origin: str
    page_ref: str
    record_key: str | None = None
    locator_hint: str | None = None
    observed_at: datetime


class CoverageDTO(StrictModel):
    expected_count: int | None = None
    observed_count: int = 0
    verified_count: int = 0
    failed_count: int = 0
    unknown_count: int = 0
    missing_fields: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class RunCreateRequest(StrictModel):
    task_id: UUID
    plan_id: UUID
    plan_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    kind: RunKind = "real"
    device_id: UUID | None = None
    deadline: datetime


class RunRerunRequest(StrictModel):
    plan_id: UUID
    plan_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    deadline: datetime


class RunDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    task_id: UUID
    plan_id: UUID
    owner_id: UUID
    policy_id: UUID
    parent_run_id: UUID | None = None
    kind: RunKind
    status: RunState
    verification: VerificationState
    browser_mode: BrowserMode
    inference_mode: InferenceMode
    last_seq: str
    control_epoch: str
    cancel_requested_at: datetime | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    deadline: datetime
    summary: CoverageDTO | None = None


class RunStepDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    run_id: UUID
    node_key: str
    status: StepStatus
    ordinal: int
    attempt_count: int
    started_at: datetime | None = None
    ended_at: datetime | None = None


class ItemOutcomeDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    run_id: UUID
    step_id: UUID | None = None
    item_key: str
    source_ref: SourceRefDTO
    state: ItemState
    verification: VerificationState
    attempt_count: int


class SnapshotDTO(StrictModel):
    run: RunDTO
    steps: list[RunStepDTO]
    session: dict[str, Any] | None = None
    counts: CoverageDTO
    last_seq: str


class RunEventDTO(StrictModel):
    v: Literal[1] = 1
    event_id: UUID
    workspace_id: UUID
    run_id: UUID
    seq: str
    revision: str
    type: str
    occurred_at: datetime
    correlation_id: UUID
    actor_id: UUID | None = None
    payload: dict[str, Any]


class EventPageDTO(StrictModel):
    items: list[RunEventDTO]
    next_seq: str
    last_seq: str
    has_more: bool


class CommandCreateRequest(StrictModel):
    command: CommandKind
    expected_epoch: str = Field(pattern=r"^[0-9]+$")
    reason: str | None = Field(default=None, max_length=500)


class CommandDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID
    command: CommandKind
    status: CommandStatus
    expected_revision: str
    expected_epoch: str
    applied_at: datetime | None = None
    result_code: str | None = None


class DatasetDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    run_id: UUID
    name: str
    schema_version: int
    field_schema: list[FieldDefDTO]
    coverage: CoverageDTO
    verification: VerificationState
    status: DatasetStatus


class DatasetRowDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    dataset_id: UUID
    run_id: UUID
    item_id: UUID | None = None
    source_key: str
    values: dict[str, Scalar]
    missing_fields: list[str]
    source_ref: SourceRefDTO
    verification: VerificationState


class ArtifactDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    kind: str
    media_type: str
    bytes: str
    digest: str | None = None
    privacy: PrivacyClass
    status: ArtifactStatus
    expires_at: datetime | None = None


class ReportCreateRequest(StrictModel):
    dataset_id: UUID | None = None
    format: ReportFormat
    parameters: OutputSpecDTO = Field(default_factory=OutputSpecDTO)


class ReportDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID
    dataset_id: UUID | None = None
    artifact_id: UUID | None = None
    format: ReportFormat
    schema_version: int
    parameters: OutputSpecDTO
    status: ReportStatus
    verification: VerificationState
    coverage: CoverageDTO | None = None


class EvidenceDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID
    item_id: UUID | None = None
    attempt_id: UUID | None = None
    observation_id: UUID | None = None
    artifact_id: UUID | None = None
    kind: str
    source_ref: SourceRefDTO
    digest: str
    captured_at: datetime


class VerificationCheckDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID
    item_id: UUID | None = None
    evidence_id: UUID | None = None
    method: str
    expected: Any
    observed: Any = None
    outcome: VerificationState
    coverage: CoverageDTO
    verifier: str
    checked_at: datetime


class VerificationRecheckRequest(StrictModel):
    item_ids: list[UUID] | None = None
    method: Literal["read_only_recheck"] = "read_only_recheck"


class DashboardROISummaryDTO(StrictModel):
    window_start: datetime
    window_end: datetime
    completed: int = 0
    partial: int = 0
    failed: int = 0
    eligible_items: int = 0
    manual_baseline_minutes: str | None = None
    human_intervention_minutes: str | None = None
    time_saved_minutes: str | None = None
    elapsed_minutes: str = "0.000000"
    estimated_labor_value: str | None = None
    currency: str | None = None
    estimated: bool = True
    methodology_version: str = "v1"
    coverage: CoverageDTO


class DashboardDTO(StrictModel):
    window_start: datetime
    window_end: datetime
    counts: dict[str, int]
    pending_approvals: int = 0
    open_exceptions: int = 0
    unread_notifications: int = 0
    active_runs: list[RunDTO]
    recent_runs: list[RunDTO]
    quota: list[dict[str, Any]] = Field(default_factory=list)
    roi: DashboardROISummaryDTO


class StreamTicketCreateRequest(StrictModel):
    audience: Literal["web_events", "runner"]
    run_id: UUID | None = None
    session_id: UUID | None = None

    @field_validator("audience")
    @classmethod
    def check_audience(cls, v: Literal["web_events", "runner"]) -> Literal["web_events", "runner"]:
        return v


class StreamTicketDTO(StrictModel):
    ticket: str
    expires_at: datetime
