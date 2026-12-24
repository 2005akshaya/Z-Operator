"""Browser-free runner wire, scope, and durable receipt tests."""
from __future__ import annotations

import json
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError
from z_operator.application.runner_journal import RunnerAttemptJournal
from z_operator.application.runner_protocol import execution_scope_matches
from z_operator.contracts.runner import RunnerEnvelope

HEARTBEAT_WIRE = (
    '{"v":1,"message_id":"00000000-0000-4000-8000-000000000001","seq":"9007199254740993",'
    '"workspace_id":"00000000-0000-4000-8000-000000000002",'
    '"device_id":"00000000-0000-4000-8000-000000000003",'
    '"session_id":null,"run_id":null,"job_id":null,"fence":null,"control_epoch":null,'
    '"correlation_id":"00000000-0000-4000-8000-000000000004","sent_at":"2026-01-01T12:00:00Z",'
    '"type":"heartbeat","payload":{"active_session_ids":[],"last_received_seq":"0",'
    '"health":"ready","capabilities":[]}}'
)


def test_runner_heartbeat_wire_preserves_bigint_and_closed_payload() -> None:
    message = RunnerEnvelope.model_validate_json(HEARTBEAT_WIRE)
    assert message.model_dump_json() == HEARTBEAT_WIRE
    invalid = json.loads(HEARTBEAT_WIRE)
    invalid["payload"]["unexpected"] = "ignored only by an open schema"
    with pytest.raises(ValidationError):
        RunnerEnvelope.model_validate(invalid)


def test_mock_transport_drops_stale_scope() -> None:
    payload = json.loads(HEARTBEAT_WIRE)
    payload.update(type="control.stopped", session_id=uuid4(), run_id=uuid4(), job_id=uuid4(),
                   fence="5", control_epoch="8", payload={
                       "command_id": uuid4(), "new_epoch": "8", "in_flight": False, "unknown_attempt_ids": [],
                   })
    current = RunnerEnvelope.model_validate(payload)
    assert execution_scope_matches(current, current)
    for scope_update in (
        {"device_id": uuid4()}, {"fence": "4"},
        {"control_epoch": "7", "payload": payload["payload"] | {"new_epoch": "7"}},
    ):
        stale = RunnerEnvelope.model_validate(payload | scope_update)
        assert not execution_scope_matches(stale, current)
    with pytest.raises(ValidationError):
        RunnerEnvelope.model_validate(payload | {"job_id": None})


def test_interrupted_attempt_stays_unknown_after_reopen(tmp_path: Path) -> None:
    path = tmp_path / "runner-journal.sqlite3"
    attempt_id = uuid4()
    assert RunnerAttemptJournal(path).reserve(attempt_id)

    restarted = RunnerAttemptJournal(path)
    assert restarted.state(attempt_id) == "unknown"
    assert not restarted.reserve(attempt_id)
    assert restarted.mark_verified(attempt_id)
    assert RunnerAttemptJournal(path).state(attempt_id) == "verified"
    assert not restarted.reserve(attempt_id)
