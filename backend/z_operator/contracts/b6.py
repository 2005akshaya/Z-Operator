"""Strict closed Pydantic v2 DTOs for Phase 6 B6.

Covers Schedules & Triggers (§3.7 #117–125), Digital Employees (§3.7 #126–130),
Finite Goal Monitoring (§3.7 #133–137), and Agent Subtasks (§3.4 #76).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field

from z_operator.contracts.b1 import LimitsDTO, StrictModel

TriggerType = Literal["once", "cron", "webhook"]
OccurrenceStatus = Literal["pending", "dispatched", "blocked", "skipped"]
EmployeeStatus = Literal["draft", "active", "paused", "stopped"]
GoalStatus = Literal["active", "paused", "met", "expired", "stopped", "blocked"]
MonitorCheckStatus = Literal["pending", "complete", "blocked", "failed"]
AgentKind = Literal["planner", "navigator", "extractor", "verifier", "recovery", "reporter"]
AgentSubtaskStatus = Literal["pending", "running", "completed", "failed", "cancelled"]
ConcurrencyPolicy = Literal["forbid", "allow", "replace"]
MisfirePolicy = Literal["skip", "coalesce_one"]


# --- Schedules & Triggers (§3.7 #117–125) ---


class ScheduleConfigDTO(StrictModel):
    concurrency_policy: ConcurrencyPolicy = "forbid"
    misfire_policy: MisfirePolicy = "coalesce_one"
    inputs: dict[str, Any] = Field(default_factory=dict)


class ScheduleCreateRequest(StrictModel):
    workflow_version_id: UUID
    employee_id: UUID | None = None
    name: str = Field(min_length=1, max_length=160)
    trigger_type: TriggerType
    expression: str | None = Field(default=None, max_length=128)
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    next_due_at: datetime | None = None
    end_at: datetime | None = None
    max_runs: int | None = Field(default=None, ge=1, le=10000)
    config: ScheduleConfigDTO = Field(default_factory=ScheduleConfigDTO)


class SchedulePatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    expression: str | None = Field(default=None, max_length=128)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    next_due_at: datetime | None = None
    end_at: datetime | None = None
    max_runs: int | None = Field(default=None, ge=1, le=10000)
    config: ScheduleConfigDTO | None = None
    enabled: bool | None = None


class ScheduleDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    workflow_version_id: UUID
    employee_id: UUID | None = None
    name: str
    trigger_type: TriggerType
    expression: str | None = None
    timezone: str | None = None
    next_due_at: datetime | None = None
    end_at: datetime | None = None
    max_runs: int | None = None
    config: dict[str, Any]
    enabled: bool


class TriggerOccurrenceDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    schedule_id: UUID
    occurrence_key: str
    due_at: datetime
    payload: dict[str, Any] | None = None
    status: OccurrenceStatus


class ScheduleTestTriggerRequest(StrictModel):
    dry_run: bool = True
    payload: dict[str, Any] = Field(default_factory=dict)


class WebhookKeyDTO(StrictModel):
    schedule_id: UUID
    key_version: int
    signing_secret: str
    rotated_at: datetime | None = None


# --- Digital Employees (§3.7 #126–130) ---


class EmployeeScopeDTO(StrictModel):
    workflow_ids: list[UUID] = Field(default_factory=list)
    site_ids: list[UUID] = Field(default_factory=list)
    read_only: bool = True


class EmployeeCreateRequest(StrictModel):
    name: str = Field(min_length=1, max_length=160)
    goal: str = Field(min_length=1, max_length=2000)
    allowed_scope: EmployeeScopeDTO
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


class EmployeePatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    goal: str | None = Field(default=None, min_length=1, max_length=2000)
    allowed_scope: EmployeeScopeDTO | None = None
    limits: LimitsDTO | None = None
    status: EmployeeStatus | None = None


class EmployeeDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    name: str
    goal: str
    allowed_scope: dict[str, Any]
    limits: LimitsDTO
    status: EmployeeStatus


# --- Finite Goal Monitoring (§3.7 #133–137) ---


class GoalConditionDTO(StrictModel):
    field: str = Field(min_length=1, max_length=128)
    op: Literal["eq", "ne", "lt", "lte", "gt", "gte", "exists", "contains"]
    value: Any = None


class GoalMonitorCreateRequest(StrictModel):
    workflow_version_id: UUID
    employee_id: UUID | None = None
    name: str = Field(min_length=1, max_length=160)
    condition_spec: GoalConditionDTO
    interval_seconds: int = Field(ge=60, le=86400)
    deadline: datetime
    max_checks: int = Field(ge=1, le=500)


class GoalMonitorPatchRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    interval_seconds: int | None = Field(default=None, ge=60, le=86400)
    deadline: datetime | None = None
    max_checks: int | None = Field(default=None, ge=1, le=500)
    status: Literal["active", "paused", "stopped"] | None = None


class GoalMonitorDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    owner_id: UUID
    employee_id: UUID | None = None
    workflow_version_id: UUID
    name: str
    condition_spec: dict[str, Any]
    interval_seconds: int
    deadline: datetime
    max_checks: int
    checks_done: int
    next_check_at: datetime | None = None
    status: GoalStatus


class MonitorCheckDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    goal_id: UUID
    run_id: UUID | None = None
    check_no: int
    due_at: datetime
    result: str | None = None
    condition_result: dict[str, Any] | None = None
    status: MonitorCheckStatus


# --- Agent Subtasks (§3.4 #76) ---


class AgentSubtaskDTO(StrictModel):
    id: UUID
    workspace_id: UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    run_id: UUID
    step_id: UUID | None = None
    parent_id: UUID | None = None
    agent_kind: AgentKind
    scope: dict[str, Any]
    status: AgentSubtaskStatus
    attempt: int
    result: dict[str, Any] | None = None
