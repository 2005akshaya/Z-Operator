import json
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "companion"))
from task_plan import draft, validate  # noqa: E402

TEXT = "Start at / then go to /feedback and set Name to Alex. Expect Received."
PLAN = {"paths": ["/", "/feedback"], "fields": [{"label": "Name", "value": "Alex"}],
        "confirmation": "Received"}


def test_draft_is_editable_text_only():
    assert validate(TEXT, PLAN) == {"ok": True, "instructions": "Open /\nFollow /feedback\nFill Name = Alex",
                                    "confirmation": "Received"}


@pytest.mark.parametrize("changes", [
    {"paths": ["/", "/other"]},
    {"paths": ["/feedback", "/"]},
    {"confirmation": "Unexpected"},
    {"fields": [{"label": "Name", "value": "Sam"}]},
    {"fields": [{"label": "Name", "value": "Alex", "click": True}]},
    {"submit": True},
])
def test_reject_invented_steps(changes):
    with pytest.raises(ValueError):
        validate(TEXT, {**PLAN, **changes})


def test_model_cannot_add_navigation():
    with patch("task_plan.http.client.HTTPConnection") as http:
        response = http.return_value.getresponse.return_value
        response.status = 200
        raw = {"model": "qwen2.5:1.5b", "done": True, "response": json.dumps(PLAN)}
        response.read.return_value = json.dumps(raw).encode()
        request = {"type": "task.plan.v3", "goal": TEXT}
        assert not draft(request)["ok"]
        raw["response"] = json.dumps({k: v for k, v in PLAN.items() if k != "paths"})
        response.read.return_value = json.dumps(raw).encode()
        assert draft(request)["instructions"] == "Open /\nFollow /feedback\nFill Name = Alex"


def test_no_sensitive_goal_to_model():
    with patch("task_plan.http.client.HTTPConnection") as http:
        assert not draft({"type": "task.plan.v3", "goal": "Enter the password"})["ok"]
        http.assert_not_called()
