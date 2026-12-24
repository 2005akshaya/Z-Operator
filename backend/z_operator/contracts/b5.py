"""Strict closed Pydantic v2 DTOs for Phase 6 B5.

Covers Workflows & Versions, Templates, Recordings, Discovery Candidates,
Teach-by-Correction, and Reusable Skills per Document 05 §3.6, §3.7, and §3.9.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field

from z_operator.contracts.b1 import StrictModel

WorkflowStatus = Literal["draft", "published", "archived"]
WorkflowVersionStatus = Literal["draft", "published", "retired"]
TemplateVisibility = Literal["private", "workspace"]
TemplateStatus = Literal["active", "retired"]
RecordingStatus = Literal["recording", "stopped", "converted", "discarded"]
DiscoveryStatus = Literal["new", "accepted", "dismissed", "expired"]
DiscoveryDecision = Literal["accept", "dismiss"]
CorrectionStatus = Literal["proposed", "accepted", "rejected", "withdrawn"]
SkillStatus = Literal["draft", "active", "disabled", "archived"]
SkillVersionStatus = Literal["draft", "approved", "retired"]


# --- Workflows & Versions (§3.6) ---

class WorkflowCreateRequest(StrictModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)


class WorkflowPatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    status: WorkflowStatus | None = None


class WorkflowDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    name: str
    description: str
    status: WorkflowStatus


class WorkflowVersionCreateRequest(StrictModel):
    graph: dict[str, Any] = Field(default_factory=lambda: {"schema_version": 1, "nodes": []})
    input_schema: dict[str, Any] = Field(default_factory=lambda: {"fields": []})
    output_schema: dict[str, Any] = Field(default_factory=lambda: {"fields": []})


class WorkflowVersionPatchRequest(StrictModel):
    graph: dict[str, Any] | None = None
    input_schema: dict[str, Any] | None = None
    output_schema: dict[str, Any] | None = None


class WorkflowVersionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    workflow_id: UUID
    version: int
    author_id: UUID
    graph: dict[str, Any]
    input_schema: dict[str, Any]
    output_schema: dict[str, Any]
    validation: dict[str, Any]
    status: WorkflowVersionStatus
    digest: str | None = None
    published_at: datetime | None = None


class WorkflowValidationDTO(StrictModel):
    workflow_id: UUID
    version_id: UUID
    valid: bool
    errors: list[str]
    warnings: list[str]
    digest: str | None = None
    revision: str


class WorkflowCloneRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    version_id: UUID | None = None


# --- Templates (§3.6) ---

class TemplateCreateRequest(StrictModel):
    workflow_version_id: UUID
    name: str = Field(min_length=1, max_length=160)
    category: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=2000)
    tags: list[str] = Field(default_factory=list)
    visibility: TemplateVisibility = "workspace"


class TemplatePatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    tags: list[str] | None = None
    visibility: TemplateVisibility | None = None
    status: TemplateStatus | None = None


class TemplateDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    workflow_version_id: UUID
    name: str
    category: str
    description: str
    tags: list[str]
    visibility: TemplateVisibility
    status: TemplateStatus


class TemplateInstantiateRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)


# --- Recordings (§3.6 B5/R2) ---

class RecordingCreateRequest(StrictModel):
    name: str = Field(min_length=1, max_length=160)
    site_id: UUID
    device_id: UUID | None = None
    consent_id: UUID


class RecordingDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    device_id: UUID
    site_id: UUID
    name: str
    consent_at: datetime
    status: RecordingStatus
    workflow_id: UUID | None = None
    started_at: datetime
    stopped_at: datetime | None = None


class RecordingEventDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    recording_id: UUID
    seq: int
    action_kind: str
    target: dict[str, Any]
    value_placeholder: str | None = None
    occurred_at: datetime


class RecordingConvertRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)


# --- Discovery (§3.7 B5/R2) ---

class DiscoveryCandidateDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    member_id: UUID
    signal_id: UUID | None = None
    title: str
    rationale: str
    proposal: dict[str, Any]
    status: DiscoveryStatus
    workflow_id: UUID | None = None


class DiscoveryDecisionRequest(StrictModel):
    decision: DiscoveryDecision
    name: str | None = Field(default=None, min_length=1, max_length=160)


# --- Teach-by-Correction (§3.9) ---

class CorrectionCreateRequest(StrictModel):
    run_id: UUID
    step_id: UUID | None = None
    consent_id: UUID
    reusable: bool = False
    correction: dict[str, Any]


class CorrectionPatchRequest(StrictModel):
    status: CorrectionStatus
    reason: str | None = Field(default=None, max_length=1000)


class CorrectionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    run_id: UUID
    step_id: UUID | None = None
    member_id: UUID
    consent_id: UUID
    correction: dict[str, Any]
    status: CorrectionStatus


# --- Skills & Skill Versions (§3.9) ---

class SkillCreateRequest(StrictModel):
    site_id: UUID
    name: str = Field(min_length=1, max_length=160)


class SkillPatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    status: SkillStatus | None = None


class SkillDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    site_id: UUID
    name: str
    status: SkillStatus


class SkillVersionCreateRequest(StrictModel):
    correction_id: UUID | None = None
    matcher: dict[str, Any]
    rules: dict[str, Any]
    tests: dict[str, Any] = Field(default_factory=dict)


class SkillVersionTestRequest(StrictModel):
    fixtures: list[dict[str, Any]] = Field(default_factory=list)


class SkillVersionApproveRequest(StrictModel):
    digest: str = Field(min_length=64, max_length=64)
    reason: str | None = Field(default=None, max_length=1000)


class SkillVersionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    skill_id: UUID
    correction_id: UUID | None = None
    version: int
    matcher: dict[str, Any]
    rules: dict[str, Any]
    tests: dict[str, Any]
    digest: str
    status: SkillVersionStatus
    approved_by: UUID | None = None
    approved_at: datetime | None = None
