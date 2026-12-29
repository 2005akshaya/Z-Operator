"""Real-PostgreSQL B1 API tests: auth, CSRF, RBAC separation, idempotency, If-Match, RFC 9457, OpenAPI."""
from __future__ import annotations

import secrets
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text
from z_operator.api.security import sha256_bytes
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app


def _register_and_login(
    client: TestClient, *, email: str, name: str, password: str = "StrongPassword123!"
) -> dict[str, object]:
    r_reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "name": name, "password": password},
    )
    assert r_reg.status_code == 202
    assert r_reg.json() == {"accepted": True}

    r_login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert r_login.status_code == 200
    return dict(r_login.json())


def test_health_endpoints(client: TestClient) -> None:
    live = client.get("/api/v1/health/live")
    assert live.status_code == 200
    assert live.json() == {"ok": True}
    assert "X-Request-Id" in live.headers

    ready = client.get("/api/v1/health/ready")
    assert ready.status_code == 200
    assert ready.json() == {"ok": True, "dependencies": {"postgres": "ready"}}


def test_auth_csrf_bootstrap_renew_and_logout_lifecycle(client: TestClient) -> None:
    email = f"auth-{secrets.token_hex(4)}@example.com"
    session = _register_and_login(client, email=email, name="Auth Tester")
    csrf_token = str(session["csrf_token"])
    assert len(csrf_token) >= 32

    # Duplicate registration returns identical generic 202 (anti-enumeration)
    dup = client.post(
        "/api/v1/auth/register",
        json={"email": email, "name": "Dup", "password": "StrongPassword123!"},
    )
    assert dup.status_code == 202
    assert dup.json() == {"accepted": True}

    # v1.1 GET /api/v1/auth/session restores exact CSRF token read-only
    boot = client.get("/api/v1/auth/session")
    assert boot.status_code == 200
    assert boot.headers.get("cache-control") == "no-store"
    assert "Cookie" in boot.headers.get("vary", "")
    assert boot.json()["csrf_token"] == csrf_token

    # Cross-origin rejected
    bad_origin = client.get("/api/v1/auth/session", headers={"Origin": "https://evil.invalid"})
    assert bad_origin.status_code == 403
    assert bad_origin.headers["content-type"].startswith("application/problem+json")
    assert bad_origin.json()["code"] == "CSRF_INVALID"

    # POST /api/v1/auth/renew REQUIRES X-CSRF-Token (403 without)
    no_csrf = client.post("/api/v1/auth/renew")
    assert no_csrf.status_code == 403
    assert no_csrf.json()["code"] == "CSRF_INVALID"

    # POST /api/v1/auth/renew with valid X-CSRF-Token rotates cookie and csrf_token
    renewed = client.post("/api/v1/auth/renew", headers={"X-CSRF-Token": csrf_token})
    assert renewed.status_code == 200
    new_csrf = str(renewed.json()["csrf_token"])
    assert new_csrf != csrf_token

    # GET/PATCH /auth/me
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == email

    patched = client.patch(
        "/api/v1/auth/me",
        headers={"X-CSRF-Token": new_csrf},
        json={"name": "Updated Name", "locale": "ta"},
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Updated Name"
    assert patched.json()["locale"] == "ta"

    # Logout revokes session; subsequent GET /auth/session fails with 401 SESSION_EXPIRED
    lo = client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": new_csrf})
    assert lo.status_code == 204
    after_lo = client.get("/api/v1/auth/session")
    assert after_lo.status_code == 401
    assert after_lo.json()["code"] == "SESSION_EXPIRED"

    # Anti-enumeration recovery endpoint
    rec = client.post("/api/v1/auth/recovery", json={"email": "nonexistent@example.com"})
    assert rec.status_code == 202
    assert rec.json() == {"accepted": True}


def test_workspace_rbac_separation_idempotency_concurrency_and_cross_tenant(
    test_settings: Settings, db_registry: DatabaseRegistry
) -> None:
    app = create_app(test_settings)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client_a, TestClient(
        app, base_url="http://127.0.0.1:8000"
    ) as client_b:
        suffix = secrets.token_hex(4)
        sess_a = _register_and_login(client_a, email=f"owner-{suffix}@example.com", name="Owner A")
        csrf_a = str(sess_a["csrf_token"])
        sess_b = _register_and_login(client_b, email=f"other-{suffix}@example.com", name="User B")
        csrf_b = str(sess_b["csrf_token"])

        # Create workspace A
        ws_resp = client_a.post(
            "/api/v1/workspaces",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-ws-{uuid4()}"},
            json={"name": "Alpha Ops", "kind": "organization"},
        )
        assert ws_resp.status_code == 201
        ws_id = ws_resp.json()["id"]
        assert ws_resp.headers["etag"] == '"1"'

        # v1.1 GET /me: owner role alone MUST NOT have run.start, run.control, or approval.decide
        me_ws = client_a.get(f"/api/v1/workspaces/{ws_id}/me")
        assert me_ws.status_code == 200
        me_data = me_ws.json()
        assert me_data["status"] == "active"
        assert [r["key"] for r in me_data["roles"]] == ["owner"]
        caps = set(me_data["capabilities"])
        assert {"workspace.manage", "members.manage", "policy.manage", "audit.read"}.issubset(caps)
        assert "run.start" not in caps
        assert "run.control" not in caps
        assert "approval.decide" not in caps
        owner_member_id = me_data["member_id"]

        # Cross-tenant access by User B -> 404 NOT_FOUND (zero existence disclosure)
        for path in ("/", "/me", "/settings", "/members", "/sites", "/audit"):
            cross = client_b.get(f"/api/v1/workspaces/{ws_id}{path}")
            assert cross.status_code == 404
            assert cross.json()["code"] == "NOT_FOUND"

        # Optimistic concurrency If-Match on PATCH /
        no_if_match = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/",
            headers={"X-CSRF-Token": csrf_a},
            json={"name": "Renamed"},
        )
        assert no_if_match.status_code == 428
        assert no_if_match.json()["code"] == "PRECONDITION_REQUIRED"

        stale = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"99"'},
            json={"name": "Renamed"},
        )
        assert stale.status_code == 409
        assert stale.json()["code"] == "STALE_REVISION"
        assert stale.json()["current_revision"] == "1"

        ok_patch = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"'},
            json={"name": "Alpha Ops Renamed"},
        )
        assert ok_patch.status_code == 200
        assert ok_patch.headers["etag"] == '"2"'

        # Settings: free_only immutable; unknown field rejected 422
        settings_get = client_a.get(f"/api/v1/workspaces/{ws_id}/settings")
        assert settings_get.status_code == 200
        assert settings_get.json()["free_only"] is True
        policy_id = settings_get.json()["policy_id"]

        bad_free = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/settings",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"'},
            json={"free_only": False},
        )
        assert bad_free.status_code == 422
        assert bad_free.json()["code"] == "VALIDATION_FAILED"

        # Policies: Idempotency replay & 409 IDEMPOTENCY_CONFLICT
        pol_key = f"idem-pol-{uuid4()}"
        pol_body = {
            "expected_policy_id": policy_id,
            "rules": {
                "allowed_site_ids": [],
                "deny_action_kinds": ["submit"],
                "require_review": ["sensitive_write", "unknown"],
                "separate_reviewer": True,
                "allowed_privacy_routes": {},
                "max_bulk": 50,
                "limits": {
                    "max_steps": 30,
                    "max_pages": 10,
                    "max_items": 200,
                    "timeout_seconds": 300,
                    "max_model_calls": 15,
                    "max_browser_seconds": 240,
                },
            },
        }
        p1 = client_a.post(
            f"/api/v1/workspaces/{ws_id}/policies",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": pol_key},
            json=pol_body,
        )
        assert p1.status_code == 201
        assert p1.json()["version"] == 2

        # Exact replay returns original 201 resource
        p1_replay = client_a.post(
            f"/api/v1/workspaces/{ws_id}/policies",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": pol_key},
            json=pol_body,
        )
        assert p1_replay.status_code == 201
        assert p1_replay.json()["id"] == p1.json()["id"]

        # Same key with different payload -> 409 IDEMPOTENCY_CONFLICT
        pol_body_diff = {**pol_body, "rules": {**pol_body["rules"], "max_bulk": 99}}
        p1_conflict = client_a.post(
            f"/api/v1/workspaces/{ws_id}/policies",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": pol_key},
            json=pol_body_diff,
        )
        assert p1_conflict.status_code == 409
        assert p1_conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"

        # Builtin role immutability & last-owner protection
        roles_page = client_a.get(f"/api/v1/workspaces/{ws_id}/roles").json()
        roles_by_key = {r["key"]: r for r in roles_page["items"]}
        builtin_patch = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/roles/{roles_by_key['owner']['id']}",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"'},
            json={"label": "Hacked Owner"},
        )
        assert builtin_patch.status_code == 403
        assert builtin_patch.json()["code"] == "POLICY_DENIED"

        last_owner_revoke = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/members/{owner_member_id}",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"'},
            json={"status": "revoked"},
        )
        assert last_owner_revoke.status_code == 409
        assert last_owner_revoke.json()["code"] == "CONFLICT"

        last_owner_demote = client_a.put(
            f"/api/v1/workspaces/{ws_id}/members/{owner_member_id}/roles",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"'},
            json={"role_ids": [roles_by_key["operator"]["id"]]},
        )
        assert last_owner_demote.status_code == 409
        assert last_owner_demote.json()["code"] == "CONFLICT"

        # Sites & Consents
        site = client_a.post(
            f"/api/v1/workspaces/{ws_id}/sites",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-site-{uuid4()}"},
            json={
                "origin": "http://127.0.0.1:4173",
                "label": "Local Fixture CRM",
                "capabilities": ["navigate", "observe", "read", "extract"],
                "restrictions": {"max_pages": 5, "allow_frames": False, "allowed_paths": ["/"]},
            },
        )
        assert site.status_code == 201
        site_id = site.json()["id"]

        consent = client_a.post(
            f"/api/v1/workspaces/{ws_id}/consents",
            headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": f"idem-cons-{uuid4()}"},
            json={"kind": "recording", "decision": "grant", "scope": {"site_ids": [site_id]}},
        )
        assert consent.status_code == 201

        # Invite User B as operator, accept invitation, verify access, then revoke User B -> 403 SCOPE_DENIED
        raw_invite_token = f"invite-tok-{secrets.token_hex(16)}"
        with db_registry.tenant_tx(
            workspace_id=ws_id,
            member_id=owner_member_id,
            user_id=sess_a["user"]["id"],  # type: ignore[index]
        ) as conn:
            conn.execute(
                text(
                    "INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) "
                    "VALUES (:ws, :email, :rid, :inv, :th, now() + interval '1 hour')"
                ),
                {
                    "ws": ws_id,
                    "email": f"other-{suffix}@example.com",
                    "rid": roles_by_key["operator"]["id"],
                    "inv": owner_member_id,
                    "th": sha256_bytes(raw_invite_token),
                },
            )

        acc = client_b.post(
            "/api/v1/invitations/accept",
            headers={"X-CSRF-Token": csrf_b},
            json={"token": raw_invite_token},
        )
        assert acc.status_code == 200
        member_b_id = acc.json()["id"]

        # Operator B can read /me and /sites, but CANNOT read /members (403 SCOPE_DENIED)
        b_me = client_b.get(f"/api/v1/workspaces/{ws_id}/me")
        assert b_me.status_code == 200
        assert "run.start" in b_me.json()["capabilities"]
        assert "members.manage" not in b_me.json()["capabilities"]

        b_members = client_b.get(f"/api/v1/workspaces/{ws_id}/members")
        assert b_members.status_code == 403
        assert b_members.json()["code"] == "SCOPE_DENIED"

        # Owner A revokes Member B -> Member B gets 403 SCOPE_DENIED on /me
        rev = client_a.patch(
            f"/api/v1/workspaces/{ws_id}/members/{member_b_id}",
            headers={"X-CSRF-Token": csrf_a, "If-Match": '"1"'},
            json={"status": "revoked"},
        )
        assert rev.status_code == 200
        assert rev.json()["status"] == "revoked"

        b_after_revoke = client_b.get(f"/api/v1/workspaces/{ws_id}/me")
        assert b_after_revoke.status_code == 403
        assert b_after_revoke.json()["code"] == "SCOPE_DENIED"

        # Audit trail populated
        audit = client_a.get(f"/api/v1/workspaces/{ws_id}/audit")
        assert audit.status_code == 200
        assert len(audit.json()["items"]) >= 4
        operations = {event["operation"] for event in audit.json()["items"]}
        assert {"site.create", "member.update"} <= operations
        assert all(secret not in audit.text for secret in (raw_invite_token, csrf_a, csrf_b))
        assert client_b.get(f"/api/v1/workspaces/{ws_id}/audit").status_code == 403


def test_b1_openapi_inventory_alignment(test_settings: Settings) -> None:
    """Verify all 40 B1 endpoints from the 203-endpoint Document 05 v1.1 inventory are mounted."""
    app = create_app(test_settings)
    schema = app.openapi()
    mounted: set[tuple[str, str]] = set()
    for path, ops in schema["paths"].items():
        for method in ops:
            if method.lower() in ("get", "post", "put", "patch", "delete"):
                mounted.add((method.upper(), path))

    ws = "/api/v1/workspaces/{workspace_id}"
    expected_b1: set[tuple[str, str]] = {
        # Global §3.1 + v1.1 (15)
        ("GET", "/api/v1/health/live"),
        ("GET", "/api/v1/health/ready"),
        ("POST", "/api/v1/auth/register"),
        ("POST", "/api/v1/auth/login"),
        ("GET", "/api/v1/auth/session"),
        ("POST", "/api/v1/auth/renew"),
        ("POST", "/api/v1/auth/logout"),
        ("GET", "/api/v1/auth/me"),
        ("PATCH", "/api/v1/auth/me"),
        ("POST", "/api/v1/auth/recovery"),
        ("POST", "/api/v1/auth/reset"),
        ("POST", "/api/v1/auth/verify-email"),
        ("GET", "/api/v1/workspaces"),
        ("POST", "/api/v1/workspaces"),
        ("POST", "/api/v1/invitations/accept"),
        # Workspace §3.2 + v1.1 (25)
        ("GET", f"{ws}/"),
        ("PATCH", f"{ws}/"),
        ("GET", f"{ws}/me"),
        ("GET", f"{ws}/settings"),
        ("PATCH", f"{ws}/settings"),
        ("GET", f"{ws}/policies"),
        ("POST", f"{ws}/policies"),
        ("GET", f"{ws}/members"),
        ("POST", f"{ws}/invitations"),
        ("DELETE", f"{ws}/invitations/{{invitation_id}}"),
        ("PATCH", f"{ws}/members/{{member_id}}"),
        ("GET", f"{ws}/roles"),
        ("POST", f"{ws}/roles"),
        ("PATCH", f"{ws}/roles/{{role_id}}"),
        ("PUT", f"{ws}/members/{{member_id}}/roles"),
        ("GET", f"{ws}/resource-grants"),
        ("POST", f"{ws}/resource-grants"),
        ("DELETE", f"{ws}/resource-grants/{{grant_id}}"),
        ("GET", f"{ws}/sites"),
        ("POST", f"{ws}/sites"),
        ("PATCH", f"{ws}/sites/{{site_id}}"),
        ("GET", f"{ws}/consents"),
        ("POST", f"{ws}/consents"),
        ("GET", f"{ws}/audit"),
        ("GET", f"{ws}/operations/{{operation_id}}"),
    }

    assert len(expected_b1) == 40
    missing = expected_b1 - mounted
    assert not missing, f"Missing B1 endpoints from OpenAPI schema: {missing}"
