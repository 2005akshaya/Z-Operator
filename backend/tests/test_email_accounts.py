from uuid import uuid4

from fastapi.testclient import TestClient
from z_operator.config import Settings
from z_operator.main import create_app


def test_email_lifecycle(test_settings: Settings) -> None:
    origin = "https://app.example.com"
    cfg = test_settings.model_copy(update={
        "zo_allowed_origins": origin, "zo_allow_self_registration": True, "zo_plane": "cloud",
        "zo_recovery_code_mode": True, "zo_smtp_host": None,
    })
    with TestClient(create_app(cfg), base_url=origin, headers={"Origin": origin}) as client:
        base = "/api/v1/auth/"
        handle = "Tester_" + uuid4().hex[:10] + "@example.com"
        login = {"email": handle, "password": "StrongPassword123!"}
        signup = {**login, "name": "Test"}
        response = client.post(base + "register", json=signup)
        assert response.status_code == 202
        assert response.headers["cache-control"] == "no-store"
        codes = response.json()["recovery_codes"]
        assert len(set(codes)) == 3
        dup = client.post(base + "register", json={**signup, "email": handle.lower()})
        assert dup.status_code == 409 and "recovery_codes" not in dup.json()
        assert client.post(base + "register", json={**signup, "email": "username_only"}).status_code == 422
        assert client.post(base + "login", json={**login, "email": "username_only"}).status_code == 422
        assert client.post(base + "login", json={**login, "email": handle.upper()}).status_code == 200
        reset = {"token": codes[0], "new_password": "DifferentPassword123!"}
        assert client.post(base + "reset", json=reset).status_code == 204
        assert client.get(base + "session").status_code == 401
        assert client.post(base + "reset", json=reset).status_code == 400
        assert client.post(base + "login", json=login).status_code == 401
        login["password"] = reset["new_password"]
        assert client.post(base + "login", json=login).status_code == 200


def test_private_link_and_replay(test_settings: Settings) -> None:
    cfg = test_settings.model_copy(update={"zo_recovery_code_mode": True, "zo_allow_self_registration": True})
    with TestClient(create_app(cfg), base_url="http://127.0.0.1:8000") as client:
        def signup() -> tuple[str, str]:
            handle = "user_" + uuid4().hex[:12] + "@example.com"
            login = {"email": handle, "password": "StrongPassword123!"}
            assert client.post("/api/v1/auth/register", json={**login, "name": "User"}).status_code == 202
            return handle, client.post("/api/v1/auth/login", json=login).json()["csrf_token"]

        recipient, _ = signup()
        _, csrf = signup()
        headers = {"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())}
        ws = client.post("/api/v1/workspaces", headers=headers, json={"name": "Private Ops", "kind": "organization"})
        assert ws.status_code == 201
        base = "/api/v1/workspaces/" + ws.json()["id"]
        roles = client.get(base + "/roles").json()["items"]
        role = next(r["id"] for r in roles if r["key"] == "operator")
        headers["Idempotency-Key"] = str(uuid4())
        body = {"email": recipient, "role_id": role}
        invite = client.post(base + "/invitations", headers=headers, json=body)
        assert invite.status_code == 201
        assert invite.headers["cache-control"] == "no-store"
        token = invite.json()["invitation_token"]
        replay = client.post(base + "/invitations", headers=headers, json=body)
        assert replay.status_code == 201 and token not in replay.text
        accept = "/api/v1/invitations/accept"
        assert client.post(accept, headers=headers, json={"token": token}).status_code == 400
        login = client.post("/api/v1/auth/login", json={"email": recipient, "password": "StrongPassword123!"})
        headers = {"X-CSRF-Token": login.json()["csrf_token"]}
        assert client.post(accept, headers=headers, json={"token": token}).status_code == 200
        assert client.post(accept, headers=headers, json={"token": token}).status_code == 400
