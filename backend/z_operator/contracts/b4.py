"""Strict closed Pydantic v2 DTOs for Phase 6 B4.

Covers Guarded Execution, Approvals, Exceptions, Recovery, Sessions, Credentials, and Devices
per Document 05 §3.4, §3.8, §3.9, §3.10, and v1.1.
"""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import Field

from z_operator.contracts.b1 import StrictModel
from z_operator.contracts.b2 import BrowserMode

RiskClass = Literal["read", "reversible_write", "sensitive_write", "unknown"]
EffectState = Literal["none", "applied", "unknown", "failed", "compensated"]
ApprovalStatus = Literal["pending", "approved", "rejected", "expired", "revoked", "consumed"]
ApprovalDecisionKind = Literal["approve", "reject", "request_revision"]
SimulationStatus = Literal["pending", "ready", "failed"]
ExceptionSeverity = Literal["info", "warning", "error", "critical"]
ExceptionStatus = Literal["open", "assigned", "resolving", "resolved", "skipped"]
ExceptionOp = Literal["assign", "correct", "skip", "retry", "reconcile", "escalate"]
RecoveryStatus = Literal["proposed", "approved", "executing", "verified", "conflict", "failed", "rejected"]
FormMappingStatus = Literal["proposed", "confirmed", "rejected", "applied"]
SessionStatus = Literal["reserved", "active", "manual", "reconciling", "closed", "expired"]
SessionOwnerKind = Literal["agent", "human", "none"]
CredentialStorageMode = Literal["local_keyring", "encrypted_cloud"]
CredentialStatus = Literal["active", "revoked", "missing"]
DeviceKind = Literal["extension", "companion", "cloud_runner"]
DeviceStatus = Literal["pending", "active", "offline", "revoked"]


# --- Approvals (§3.4) ---

class ApprovalRequestDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    proposal_id: UUID
    decision_id: UUID
    run_id: UUID | None = None
    requested_by: UUID
    assigned_reviewer: UUID | None = None
    digest: str
    diff: dict[str, Any]
    status: ApprovalStatus
    expires_at: datetime
    separate_reviewer: bool = True
    action_kind: str | None = None
    target: dict[str, Any] = Field(default_factory=dict)


class ApprovalDecisionCreateRequest(StrictModel):
    decision: ApprovalDecisionKind
    digest: str = Field(min_length=64, max_length=64)
    reason: str | None = Field(default=None, max_length=2000)


class ApprovalDecisionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    request_id: UUID
    reviewer_id: UUID
    decision: ApprovalDecisionKind
    digest: str
    reason: str | None = None
    grant_id: UUID | None = None
    status: ApprovalStatus


# --- Simulations / Dry-Run (§3.9) ---

class SimulationCreateRequest(StrictModel):
    plan_id: UUID
    run_id: UUID | None = None


class SimulationDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    run_id: UUID | None = None
    plan_id: UUID | None = None
    predicted_changes: list[dict[str, Any]]
    assumptions: list[str]
    limitations: list[str]
    status: SimulationStatus
    external_writes: int = 0


# --- Exceptions & Item-Level Triage (§3.9) ---

class ExceptionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    run_id: UUID
    item_id: UUID | None = None
    attempt_id: UUID | None = None
    assigned_to: UUID | None = None
    code: str
    severity: ExceptionSeverity
    status: ExceptionStatus
    effect_state: EffectState = "none"
    allowed_operations: list[ExceptionOp] = Field(default_factory=list)
    detail: dict[str, Any]
    resolved_at: datetime | None = None


class ExceptionResolutionCreateRequest(StrictModel):
    operation: ExceptionOp
    reason: str = Field(min_length=1, max_length=2000)
    patch: dict[str, Any] | None = None


class ExceptionResolutionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    exception_id: UUID
    member_id: UUID
    operation: ExceptionOp
    reason: str
    patch: dict[str, Any] | None = None
    result: dict[str, Any] | None = None


# --- Change Receipts & Guarded Recovery (§3.9 & v1.1) ---

class ChangeReceiptDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    run_id: UUID
    attempt_id: UUID
    item_id: UUID | None = None
    before_state: dict[str, Any] | None = None
    after_state: dict[str, Any] | None = None
    target_ref: dict[str, Any]
    effect: EffectState
    reversible: bool
    compensation_spec: dict[str, Any] | None = None


class RecoveryCreateRequest(StrictModel):
    reason: str | None = Field(default=None, max_length=1000)


class RecoveryDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    change_id: UUID
    requested_by: UUID
    preview: dict[str, Any]
    digest: str
    recovery_run_id: UUID | None = None
    status: RecoveryStatus


class RecoveryExecuteRequest(StrictModel):
    digest: str = Field(min_length=64, max_length=64)
    reason: str | None = Field(default=None, max_length=1000)


class RecoveryRejectRequest(StrictModel):
    reason: str = Field(min_length=1, max_length=1000)


# --- Form Mappings (§3.4) ---

class FormMappingDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    step_id: UUID
    field_key: str
    target: dict[str, Any]
    value_ref: dict[str, Any] | None = None
    confidence: Decimal | None = None
    status: FormMappingStatus


class FormMappingPatchRequest(StrictModel):
    value_ref: dict[str, Any] | None = None
    status: FormMappingStatus | None = None


# --- Browser Sessions & Control Handoff Foundations (§3.4 B4/R1) ---

class BrowserSessionCreateRequest(StrictModel):
    site_id: UUID | None = None
    device_id: UUID | None = None
    credential_id: UUID | None = None
    mode: BrowserMode = "local"


class BrowserSessionDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    run_id: UUID
    device_id: UUID | None = None
    site_id: UUID | None = None
    credential_id: UUID | None = None
    mode: BrowserMode
    status: SessionStatus
    control_epoch: str
    owner_kind: SessionOwnerKind
    session_ref: str
    current_origin: str | None = None
    last_seen_at: datetime | None = None
    expires_at: datetime


class SessionCaptureRequest(StrictModel):
    page_ref: str = Field(min_length=1, max_length=256)
    origin: str = Field(min_length=1, max_length=512)
    dom: dict[str, Any] = Field(default_factory=dict)


class SessionAuthHandoffRequest(StrictModel):
    reason: str = Field(min_length=1, max_length=500)


class SessionReleaseRequest(StrictModel):
    reason: str | None = Field(default=None, max_length=500)


# --- Credentials & Grants Foundations (§3.8 B4/R1) ---

class CredentialCreateRequest(StrictModel):
    site_id: UUID
    label: str = Field(min_length=1, max_length=160)
    storage_mode: CredentialStorageMode = "local_keyring"
    opaque_ref: str = Field(min_length=1, max_length=256)


class CredentialPatchRequest(StrictModel):
    label: str | None = Field(default=None, min_length=1, max_length=160)


class CredentialEnrollRequest(StrictModel):
    device_id: UUID | None = None
    opaque_ref: str | None = Field(default=None, min_length=1, max_length=256)


class CredentialSecretRequest(StrictModel):
    secret: str = Field(min_length=4, max_length=1024)


class CredentialDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    site_id: UUID
    label: str
    storage_mode: CredentialStorageMode
    opaque_ref: str
    key_version: str | None = None
    status: CredentialStatus
    last_used_at: datetime | None = None


class CredentialGrantCreateRequest(StrictModel):
    member_id: UUID
    allowed_ops: list[str] = Field(min_length=1)
    expires_in_seconds: int = Field(default=86400, ge=300, le=2592000)


class CredentialGrantDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    credential_id: UUID
    member_id: UUID
    granted_by: UUID
    allowed_ops: list[str]
    expires_at: datetime | None = None
    revoked_at: datetime | None = None


# --- Devices, Pairing & Runner Protocol Foundations (§3.10 R1/B4) ---

class DeviceDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    owner_id: UUID
    kind: DeviceKind
    name: str
    capabilities: list[str]
    protocol_version: str
    status: DeviceStatus
    last_seen_at: datetime | None = None
    revoked_at: datetime | None = None


class PairingCreateRequest(StrictModel):
    kind: DeviceKind
    name: str = Field(min_length=1, max_length=160)
    public_key: str = Field(min_length=16, max_length=512)
    protocol_version: str = Field(default="1.0", min_length=1, max_length=32)
    capabilities: list[str] = Field(default_factory=list)


class PairingChallengeDTO(StrictModel):
    pairing_id: UUID
    device_id: UUID
    challenge: str
    fingerprint: str
    expires_at: datetime
    approved_at: datetime | None = None


class PairingExchangeRequest(StrictModel):
    challenge: str = Field(min_length=16, max_length=256)
    public_key: str = Field(min_length=16, max_length=512)
    signature: str = Field(min_length=16, max_length=512)
    client_nonce: str = Field(min_length=8, max_length=128)


class DeviceTokenDTO(StrictModel):
    device_id: UUID
    token: str
    audience: str
    scopes: list[str]
    expires_at: datetime


class DeviceTokenRenewRequest(StrictModel):
    token: str = Field(min_length=16, max_length=512)


class RunnerEnvelopeDTO(StrictModel):
    v: int = 1
    message_id: UUID
    session_id: UUID | None = None
    seq: int = Field(ge=1)
    kind: str = Field(min_length=1, max_length=64)
    correlation_id: UUID
    payload: dict[str, Any] = Field(default_factory=dict)


class RunnerMessageDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    device_id: UUID
    session_id: UUID | None = None
    message_id: UUID
    direction: Literal["inbound", "outbound"]
    seq: int
    kind: str
    payload_digest: str
    correlation_id: UUID
    result_code: str | None = None
    received_at: datetime | None = None
