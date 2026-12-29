from pathlib import Path
import sys
import time
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "companion"))
from form_task import Blocked, Run, digest, match_fields, parse  # noqa: E402
from form_transport import Site, public_host  # noqa: E402


@pytest.mark.parametrize("origin", ["http://forms.example.org", "https://localhost", "https://127.0.0.1",
                                    "https://a.example.org:1234", "https://a.example.org@b.example.org",
                                    "https://forms.example.org/path", "https://foo.internal"])
def test_bad_origin(origin):
    with pytest.raises(ValueError):
        public_host(origin)


def test_label_variations():
    assert match_fields({"Name": "QA", "Comment": "Hi"}, ["Comments", "Full name *"]) == {
        "Comments": "Hi", "Full name *": "QA",
    }


@pytest.mark.parametrize("labels", [["Name", "Full name"], ["Name", "Secret"], ["Name"], ["Name", "Unknown"]])
def test_ambiguous_mapping(labels):
    with pytest.raises(Blocked):
        match_fields({"Name": "QA", "Topic": "Design"}, labels)


def test_mixed_addresses(monkeypatch):
    monkeypatch.setattr("socket.getaddrinfo", lambda *args: [(None,) * 4 + ((ip, 443),)
                                                           for ip in ("8.8.8.8", "10.0.0.1")])
    with pytest.raises(ValueError):
        Site("https://forms.example.org")


@pytest.mark.parametrize("text", ["Open //other.org\nFill Name = QA", "Open /../../admin\nFill Name = QA",
                                  "Open /\nFill Password = secret", "Open /\nFill Name = QA\nFill Name = QB",
                                  "Open /\nFill Name = QA\nSubmit", "Open /\nFollow /test\nFollow /test"])
def test_block_unexpected_instructions(text):
    with pytest.raises(Blocked):
        parse(text)


@pytest.mark.parametrize("case", ["expired", "changed", "wrong-grant", "wrong-destination", "replay"])
def test_single_post(case):
    run = Run(Mock(), Mock())
    run.site = SimpleNamespace(origin="https://forms.example.org", fetch=Mock(return_value=b"ok"))
    run.page = SimpleNamespace(main_frame=object())
    run.proposal = {"payload": [("name", "QA")], "post": "/save"}
    run.grant = digest(run.proposal) if case != "wrong-grant" else "x"
    run.deadline = time.monotonic() + (-1 if case == "expired" else 10)
    run.target = ("POST", "/save")
    route = Mock()
    route.request = SimpleNamespace(is_navigation_request=lambda: True, frame=run.page.main_frame,
                                    url=run.site.origin + ("/other" if case == "wrong-destination" else "/save"),
                                    method="POST", post_data_buffer=b"name=QB" if case == "changed" else b"name=QA",
                                    headers={"content-type": "application/x-www-form-urlencoded"})
    run.intercept(route)
    if case == "replay":
        run.target = ("POST", "/save")
        run.intercept(route)
        run.site.fetch.assert_called_once_with("/save", b"name=QA")
    else:
        run.site.fetch.assert_not_called()
    route.abort.assert_called_once()
