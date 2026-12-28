"""Strict closed Pydantic v2 request/response DTOs for Phase 6 B1 endpoints (Doc 05 v1.0 + v1.1)."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Generic, Literal, TypeVar
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

T = TypeVar("T")

PrivacyClass = Literal["public", "internal", "confidential", "restricted"]
WorkspaceKind = Literal["individual", "organization"]
WorkspacePlane = Literal["local", "cloud"]
MemberStatus = Literal["invited", "active", "suspended", "revoked"]
InviteStatus = Literal["pending", "accepted", "revoked", "expired"]
ResourceKind = Literal["task", "run", "workflow", "site", "credential", "goal", "employee"]
ConsentKind = Literal["voice", "recording", "discovery", "correction", "cloud_egress", "live_capture"]
ConsentDecision = Literal["grant", "withdraw"]
ActionKind = Literal[
    "navigate",
    "observe",
    "scroll",
    "click",
    "type",
    "select",
    "read",
    "extract",
    "wait",
    "screenshot",
    "download",
    "auth_handoff",
    "submit",
    "checkpoint",
]
RiskClass = Literal["read", "reversible_write", "sensitive_write", "unknown"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PageResponse(StrictModel, Generic[T]):
    items: list[T]
    next_cursor: str | None = None
    has_more: bool


class AcceptedResponse(StrictModel):
    accepted: Literal[True] = True


class HealthLiveResponse(StrictModel):
    ok: bool = True


class HealthReadyResponse(StrictModel):
    ok: bool
    dependencies: dict[str, str]


# --- Auth & User DTOs (§3.1 + v1.1) ---

class UserDTO(StrictModel):
    id: UUID
    email: str
    name: str
    locale: str
    timezone: str
    status: str
    verified_at: datetime | None


class WorkspaceDTO(StrictModel):
    id: UUID
    name: str
    slug: str
    kind: WorkspaceKind
    plane: WorkspacePlane
    status: str
    revision: str


class SessionDTO(StrictModel):
    user: UserDTO
    csrf_token: str
    expires_at: datetime
    workspaces: list[WorkspaceDTO]


class RegistrationResult(AcceptedResponse):
    recovery_codes: list[str] | None = None


class AccountIdentifier(StrictModel):
    email: EmailStr | Annotated[str, Field(pattern=r"^[a-zA-Z][a-zA-Z0-9_]{2,31}$")]

    @field_validator("email")
    @classmethod
    def normalize_handle(cls, value: str) -> str:
        return value if "@" in value else value.lower()


class RegisterRequest(AccountIdentifier):
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=12, max_length=128)
    locale: str = Field(default="en", min_length=2, max_length=16)
    timezone: str = Field(default="UTC", min_length=1, max_length=64)


class LoginRequest(AccountIdentifier):
    password: str = Field(min_length=1, max_length=128)


class UserPatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    locale: str | None = Field(default=None, min_length=2, max_length=16)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)


class RecoveryRequest(StrictModel):
    email: EmailStr


class ResetPasswordRequest(StrictModel):
    token: str = Field(min_length=16, max_length=256)
    new_password: str = Field(min_length=12, max_length=128)


class VerifyEmailRequest(StrictModel):
    token: str = Field(min_length=16, max_length=256)


class WorkspaceCreateRequest(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    kind: WorkspaceKind


class WorkspacePatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)


class AcceptInvitationRequest(StrictModel):
    token: str = Field(min_length=16, max_length=256)


# --- Workspace Governance, RBAC, Policy, Sites, Consents, Audit, Operations (§3.2 + v1.1) ---

class RoleSummaryDTO(StrictModel):
    id: UUID
    key: str
    label: str
    builtin: bool


class WorkspaceMembershipDTO(StrictModel):
    """Document 05 v1.1 Amendment B: Backend-authoritative membership & capabilities projection."""
    member_id: UUID
    workspace_id: UUID
    user_id: UUID
    status: MemberStatus
    roles: list[RoleSummaryDTO]
    capabilities: list[str]
    separate_approver_required: bool
    policy_id: UUID
    revision: str


class RoleDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    key: str
    label: str
    builtin: bool
    permissions: list[str]


class RoleCreateRequest(StrictModel):
    key: str = Field(min_length=2, max_length=64, pattern=r"^[a-z][a-z0-9_-]*$")
    label: str = Field(min_length=1, max_length=120)
    permissions: list[str] = Field(min_length=1)


class RolePatchRequest(StrictModel):
    label: str | None = Field(default=None, min_length=1, max_length=120)
    permissions: list[str] | None = Field(default=None, min_length=1)


class MemberDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    user_id: UUID
    name: str
    email: str
    status: MemberStatus
    roles: list[RoleDTO]


class MemberPatchRequest(StrictModel):
    status: Literal["active", "suspended", "revoked"]


class MemberRolesPutRequest(StrictModel):
    role_ids: list[UUID] = Field(min_length=1)


class InviteCreateRequest(AccountIdentifier):
    role_id: UUID
    expires_in_seconds: int = Field(default=86400, ge=300, le=604800)


class InviteDTO(StrictModel):
    invitation_token: str | None = None
    id: UUID
    workspace_id: UUID
    created_at: datetime
    email: str
    role_id: UUID
    expires_at: datetime
    status: InviteStatus


class LimitsDTO(StrictModel):
    max_steps: int = Field(ge=1, le=500)
    max_pages: int = Field(ge=1, le=200)
    max_items: int = Field(ge=1, le=10000)
    timeout_seconds: int = Field(ge=10, le=3600)
    max_model_calls: int = Field(ge=1, le=200)
    max_browser_seconds: int = Field(ge=10, le=3600)


def _default_require_review() -> list[RiskClass]:
    return ["sensitive_write", "unknown"]


class PolicyRulesDTO(StrictModel):
    allowed_site_ids: list[UUID] = Field(default_factory=list)
    deny_action_kinds: list[ActionKind] = Field(default_factory=list)
    require_review: list[RiskClass] = Field(default_factory=_default_require_review)
    separate_reviewer: bool = True
    allowed_privacy_routes: dict[PrivacyClass, list[str]] = Field(default_factory=dict)
    max_bulk: int = Field(default=100, ge=1, le=10000)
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


class PolicyCreateRequest(StrictModel):
    rules: PolicyRulesDTO
    expected_policy_id: UUID


class PolicyDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    version: int
    rules: PolicyRulesDTO
    digest: str


class SettingsDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    policy_id: UUID
    privacy_default: PrivacyClass
    retention: dict[str, int]
    timezone: str
    max_runs: int
    free_only: Literal[True]


class SettingsPatchRequest(StrictModel):
    privacy_default: PrivacyClass | None = None
    retention: dict[str, int] | None = None
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    max_runs: int | None = Field(default=None, ge=1, le=10)

    @field_validator("retention")
    @classmethod
    def validate_retention_positive(cls, value: dict[str, int] | None) -> dict[str, int] | None:
        if value is not None:
            for k, v in value.items():
                if v < 0:
                    raise ValueError(f"Retention value for '{k}' must be non-negative.")
        return value


class ResourceGrantCreateRequest(StrictModel):
    member_id: UUID
    resource_kind: ResourceKind
    resource_id: UUID
    capability: str = Field(min_length=2, max_length=64)
    expires_at: datetime | None = None


class ResourceGrantDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    member_id: UUID
    resource_kind: ResourceKind
    resource_id: UUID
    capability: str
    expires_at: datetime | None
    revoked_at: datetime | None


class SiteRestrictionsDTO(StrictModel):
    max_pages: int = Field(default=10, ge=1, le=200)
    allow_frames: bool = False
    allowed_paths: list[str] = Field(default_factory=lambda: ["/"])


class SiteCreateRequest(StrictModel):
    origin: str = Field(min_length=8, max_length=256)
    label: str = Field(min_length=1, max_length=120)
    capabilities: list[ActionKind] = Field(min_length=1)
    restrictions: SiteRestrictionsDTO = Field(default_factory=SiteRestrictionsDTO)

    @field_validator("origin")
    @classmethod
    def validate_origin(cls, value: str) -> str:
        clean = value.strip().rstrip("/")
        if not (
            clean.startswith("https://")
            or clean.startswith("http://127.0.0.1")
            or clean.startswith("http://localhost")
        ):
            raise ValueError(
                "Origin must be a canonical HTTPS origin or explicit local test fixture origin."
            )
        return clean


class SitePatchRequest(StrictModel):
    label: str | None = Field(default=None, min_length=1, max_length=120)
    capabilities: list[ActionKind] | None = Field(default=None, min_length=1)
    restrictions: SiteRestrictionsDTO | None = None
    enabled: bool | None = None


class SiteDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    origin: str
    label: str
    capabilities: list[ActionKind]
    restrictions: SiteRestrictionsDTO
    enabled: bool


class ConsentScopeDTO(StrictModel):
    site_ids: list[UUID] | None = None
    resource_id: UUID | None = None
    provider: str | None = None


class ConsentCreateRequest(StrictModel):
    kind: ConsentKind
    decision: ConsentDecision
    scope: ConsentScopeDTO = Field(default_factory=ConsentScopeDTO)
    expires_at: datetime | None = None


class ConsentDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    kind: ConsentKind
    decision: ConsentDecision
    scope: ConsentScopeDTO
    expires_at: datetime | None


class AuditEventDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    actor_id: UUID | None
    device_id: UUID | None
    operation: str
    resource_kind: str
    resource_id: UUID | None
    outcome: str
    correlation_id: UUID
    occurred_at: datetime
    details: dict[str, Any]


class OperationDTO(StrictModel):
    id: UUID
    kind: str
    status: Literal["queued", "running", "complete", "failed", "blocked", "cancelled"]
    result_resource_id: UUID | None = None
    error: dict[str, Any] | None = None
