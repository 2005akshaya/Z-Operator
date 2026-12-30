"""Device-only model boundary. Uses no model network requests."""
from __future__ import annotations

import importlib.util
from pathlib import Path
from unittest.mock import patch

import pytest

spec = importlib.util.spec_from_file_location(
    "device_planner", Path(__file__).resolve().parents[2] / "companion" / "device_planner.py",
)
assert spec and spec.loader
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)
assert planner.__file__ is not None
draft_spec = importlib.util.spec_from_file_location("task_plan", Path(planner.__file__).with_name("task_plan.py"))
assert draft_spec and draft_spec.loader
task_plan = importlib.util.module_from_spec(draft_spec)
draft_spec.loader.exec_module(task_plan)


@pytest.mark.parametrize("msg", [
    {"type": "local.plan", "goal": "click submit"},
    {"type": "local.plan", "goal": "send password"},
    {"type": "local.plan", "goal": "read title", "url": "https://example.org"},
    {"type": "local.plan", "goal": "x" * 401},
    {"type": "local.verify", "model": "something-else"},
    {"type": "local.plan", "goal": 1},
])
def test_reject_before_contact(msg: dict[str, object]) -> None:
    with patch("socket.socket") as request:
        assert not planner.handle(msg)["ok"]
        request.assert_not_called()


@pytest.mark.parametrize("msg", [{"type": "local.verify"}, {"type": "local.plan", "goal": "Read title"}])
def test_retired_messages_do_not_connect(msg: dict[str, object]) -> None:
    with patch("socket.socket") as request:
        assert not planner.handle(msg)["ok"]
        request.assert_not_called()


@pytest.mark.parametrize("text", [
    "Start at /. Set Name to Sam. Expect Saved.",
    "Start at / and follow /feedback. Set Name to QA and Topic to Design and Comment to Excellent. Expect Feedback received.",
])
def test_local_template_drafts_without_network(text: str) -> None:
    with patch("socket.socket") as request:
        result = task_plan.draft({"type": "task.plan.v3", "goal": text})
        assert result["ok"] and result["instructions"].startswith("Open /")
        assert result["confirmation"] in text
        assert result["instructions"].count("Fill ") == text.count(" to ")
        request.assert_not_called()


@pytest.mark.parametrize("text", [
    "Start at /. Set Password to 1234. Expect Done.",
    "Start at //. Set Name to Sam. Expect Done.",
    "Start at /. Set Name to Sam and Name to Ed. Expect Done.",
    "Start at /. Set Name to Sam.",
])
def test_reject_ambiguous_or_sensitive_drafts(text: str) -> None:
    assert not task_plan.draft({"type": "task.plan.v3", "goal": text})["ok"]
