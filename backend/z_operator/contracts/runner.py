"""Document 05 §6.3 runner wire types used by the R0 transport."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, Field, model_validator

from z_operator.contracts.b1 import StrictModel

Revision = Annotated[str, Field(pattern=r"^(0|[1-9][0-9]{0,18})$")]
CapabilityName = Annotated[str, Field(min_length=1, max_length=64)]
RunnerType = Literal[
    "hello", "welcome", "heartbeat", "heartbeat_ack", "lease.assigned", "lease.renew",
    "lease.revoke", "session.open", "session.ready", "tab.attach", "observe.request",
    "observe.result", "action.dispatch", "action.preflight", "action.result", "control.stop",
    "control.stopped", "control.resume", "capture.frame", "recording.event", "discovery.signal",
    "vault.enrolled", "session.close", "ack", "error",
]
MAX_REVISION = 2**63 - 1


class RunnerHello(StrictModel):
    protocol_min: int = Field(ge=1, strict=True)
    protocol_max: int = Field(ge=1, strict=True)
    capabilities: list[CapabilityName] = Field(max_length=32)
    fingerprint: str = Field(min_length=1, max_length=128)
    last_received_seq: Revision
    last_sent_seq: Revision


class RunnerHeartbeat(StrictModel):
    active_session_ids: list[UUID] = Field(max_length=32)
    last_received_seq: Revision
    health: Literal["ready", "busy", "offline"]
    capabilities: list[CapabilityName] = Field(max_length=32)


class RunnerStopped(StrictModel):
    command_id: UUID
    new_epoch: Revision
    in_flight: bool
    unknown_attempt_ids: list[UUID] = Field(max_length=100)


class RunnerEnvelope(StrictModel):
    v: Literal[1]
    message_id: UUID
    seq: Revision
    workspace_id: UUID
    device_id: UUID
    session_id: UUID | None
    run_id: UUID | None
    job_id: UUID | None
    fence: Revision | None
    control_epoch: Revision | None
    correlation_id: UUID
    sent_at: AwareDatetime
    type: RunnerType
    payload: dict[str, Any]

    @model_validator(mode="after")
    def validate_scope_and_payload(self) -> RunnerEnvelope:
        if not 0 < int(self.seq) <= MAX_REVISION:
            raise ValueError("seq must be a positive bigint")
        scope = (self.session_id, self.run_id, self.job_id, self.fence, self.control_epoch)
        if self.type in {"hello", "heartbeat"} and any(value is not None for value in scope):
            raise ValueError("connection messages must have null execution scope")
        if self.type.startswith(("action.", "control.", "observe.")) and any(value is None for value in scope):
            raise ValueError("scoped messages require session, run, job, fence and epoch")
        for value in (self.fence, self.control_epoch):
            if value is not None and int(value) > MAX_REVISION:
                raise ValueError("scope revision exceeds bigint")
        if self.type == "hello":
            hello = RunnerHello.model_validate(self.payload)
            if not hello.protocol_min <= 1 <= hello.protocol_max:
                raise ValueError("device does not support runner protocol v1")
        elif self.type == "heartbeat":
            RunnerHeartbeat.model_validate(self.payload)
        elif self.type == "control.stopped":
            stopped = RunnerStopped.model_validate(self.payload)
            if stopped.new_epoch != self.control_epoch:
                raise ValueError("stop receipt epoch must match the envelope")
        return self


class RunnerAck(StrictModel):
    ack_message_id: UUID
    ack_seq: Revision
    status: Literal["accepted", "duplicate", "rejected"]
    code: str | None = None
    expected_seq: Revision | None = None
    server_time: datetime


class RunnerPoll(StrictModel):
    items: list[RunnerEnvelope]
    last_seq: Revision
