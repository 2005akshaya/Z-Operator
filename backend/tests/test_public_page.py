from types import SimpleNamespace
from typing import Any, cast

from z_operator.application import public_page as monitor
from z_operator.config import Settings


def test_public_read_scope() -> None:
    cfg = SimpleNamespace(zo_plane="cloud", zo_free_only=True, zo_allow_cloud_runner=True,
                          zo_allow_synthetic_adapters=False, allowed_origins_set={monitor.ORIGIN},
                          zo_cloud_browser_provider="none")
    assert monitor.enabled(cast(Settings, cfg))
    cfg.zo_allow_cloud_runner = False
    assert not monitor.enabled(cast(Settings, cfg))
    assert monitor.permitted("GET", monitor.PAGE, "document")
    assert not monitor.permitted("POST", monitor.PAGE, "document")
    assert not monitor.permitted("GET", monitor.ORIGIN + "/api/v1/auth/session", "fetch")
    assert not monitor.permitted("GET", monitor.PAGE + "?token=x", "document")
    assert not monitor.permitted("GET", "https://other.example/assets/a.js", "script")


def test_pinned_read_only_graph() -> None:
    nodes: list[dict[str, Any]] = [
        dict(key=k, kind=k, site_id="a", site_origin=monitor.ORIGIN, risk="read",
             fields=monitor.FIELDS if previous else [], depends_on=[previous] if previous else [],
             max_items=1 if k == "extract" else None)
        for k, previous in (("navigate", ""), ("extract", "navigate"), ("verify", "extract"))
    ]
    assert monitor.matches(nodes, "a")
    assert not monitor.matches(nodes, "b")
    changes: tuple[dict[str, Any], ...] = (
        {"kind": "submit"},
        {"arguments": {"url": "x"}},
        {"risk": "write"},
        {"site_origin": "other"},
    )
    for change in changes:
        assert not monitor.matches([nodes[0], {**nodes[1], **change}, nodes[2]], "a")
