"""Device-only model boundary. Uses no model network requests."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

spec = importlib.util.spec_from_file_location(
    "device_planner", Path(__file__).resolve().parents[2] / "companion" / "device_planner.py",
)
assert spec and spec.loader
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)


@pytest.mark.parametrize("msg", [
    {"type": "local.plan", "goal": "click submit"},
    {"type": "local.plan", "goal": "send password"},
    {"type": "local.plan", "goal": "read title", "url": "https://example.org"},
    {"type": "local.plan", "goal": "x" * 401},
    {"type": "local.verify", "model": "something-else"},
    {"type": "local.plan", "goal": 1},
])
def test_reject_before_contact(msg: dict[str, object]) -> None:
    with patch.object(planner, "generate") as request:
        assert not planner.handle(msg)["ok"]
        request.assert_not_called()


@pytest.mark.parametrize(("plan", "expected"), [
    ({"plan": "title_headings_links"}, True),
    ({"plan": "title"}, False),
    ({"plan": "navigate"}, False),
    ({"plan": "title_headings_links", "command": "submit"}, False),
])
def test_model_return_boundaries(plan: dict[str, str], expected: bool) -> None:
    response = MagicMock(status=200)
    response.read.return_value = json.dumps({
        "model": planner.MODEL, "done": True, "response": json.dumps(plan),
    }).encode()
    with patch.object(planner.http.client, "HTTPConnection") as ctor:
        ctor.return_value.getresponse.return_value = response
        outcome = planner.handle({"type": "local.plan", "goal": "Get title headings links"})
        assert outcome["ok"] is expected
        ctor.assert_called_once_with("127.0.0.1", 11434, timeout=60)
        ctor.return_value.close.assert_called_once()
        if expected:
            assert outcome["fields"] == ["title", "headings", "links"]
