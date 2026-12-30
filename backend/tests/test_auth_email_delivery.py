"""Tests for optional SMTP verification & password-reset email delivery."""

from __future__ import annotations

import smtplib
import ssl
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from socketserver import StreamRequestHandler, TCPServer
from threading import Thread
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from z_operator.config import Settings
from z_operator.infrastructure.mailer import send_password_reset_email, send_verification_email, send_workspace_invitation
from z_operator.main import create_app


@pytest.mark.parametrize("host,sender,tls", [(None, None, True), ("smtp.example.com", " ", True),
                                             ("smtp.example.com", "sender@example.com", False)])
def test_cloud_signup_requires_mail_configuration(
    test_settings: Settings, host: str | None, sender: str | None, tls: bool,
) -> None:
    origin = "https://app.example.com"
    cfg = test_settings.model_copy(update={
        "zo_allowed_origins": origin, "zo_allow_self_registration": True, "zo_plane": "cloud",
        "zo_smtp_host": host, "zo_smtp_from": sender, "zo_smtp_port": 2525, "zo_smtp_use_tls": tls,
    })
    with TestClient(create_app(cfg), base_url=origin) as client:
        response = client.post("/api/v1/auth/register", headers={"Origin": origin}, json={
            "email": "closed@example.com", "password": "Example-Password-321!", "name": "Closed Signup",
        })
        assert response.status_code == 403
        assert response.json()["code"] == "POLICY_DENIED"


def test_local_smtp_receives_all_three_messages(test_settings: Settings) -> None:
    """Use a real loopback SMTP conversation with an in-memory sink. Never relay mail."""
    received: list[bytes] = []

    class Mailbox(StreamRequestHandler):
        def handle(self) -> None:
            self.connection.settimeout(5)
            self.wfile.write(b"220 localhost ready\r\n")
            for line in self.rfile:
                command = line.split()[0].upper()
                if command == b"QUIT":
                    self.wfile.write(b"221 bye\r\n")
                    return
                if command == b"DATA":
                    self.wfile.write(b"354 send mail\r\n")
                    body = bytearray()
                    for chunk in self.rfile:
                        if chunk == b".\r\n":
                            break
                        body.extend(chunk)
                    received.append(bytes(body))
                self.wfile.write(b"250 ok\r\n")

    with TCPServer(("127.0.0.1", 0), Mailbox) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        cfg = test_settings.model_copy(update={
            "zo_plane": "local", "zo_env": "test", "zo_smtp_host": "127.0.0.1",
            "zo_smtp_port": server.server_address[1], "zo_smtp_use_tls": False,
            "zo_smtp_from": "sender@example.com", "zo_smtp_username": None, "zo_smtp_password": None,
            "zo_allowed_origins": "https://app.example.com",
        })
        try:
            for i, send in enumerate((send_verification_email, send_password_reset_email, send_workspace_invitation)):
                assert send(cfg, to_email="inbox@example.com", token=f"local-{i}")
                assert not send(cfg.model_copy(update={"zo_plane": "cloud"}), to_email="inbox@example.com", token="blocked")
        finally:
            server.shutdown()
            thread.join(timeout=5)
    assert len(received) == 3
    for i, path in enumerate(("/auth/verify", "/auth/reset", "/workspaces")):
        msg = BytesParser(policy=cast(Any, policy.default)).parsebytes(received[i])
        assert msg["To"] == "inbox@example.com"
        content = msg.get_payload(decode=True)
        assert isinstance(content, bytes)
        assert f"local-{i}".encode() in content and path.encode() in content


def test_mailer_noop_when_unconfigured(test_settings: Settings) -> None:
    cfg = test_settings.model_copy(update={"zo_smtp_host": None, "zo_smtp_from": None})
    assert send_verification_email(cfg, to_email="u@example.com", token="tok-1") is False
    assert send_password_reset_email(cfg, to_email="u@example.com", token="tok-2") is False


def test_mailer_dispatches_verification_and_reset_via_starttls(
    test_settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    sent: list[EmailMessage] = []

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: int = 15) -> None:
            assert port == 2525
            self.host = host
            self.port = port
            self.started_tls = False
            self.logged_in = False

        def __enter__(self) -> FakeSMTP:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def ehlo(self) -> None:
            return None

        def starttls(self, *, context: ssl.SSLContext) -> None:
            assert context.check_hostname and context.verify_mode == ssl.CERT_REQUIRED
            self.started_tls = True

        def login(self, user: str, pwd: str) -> None:
            assert user == "sender@example.com" and pwd == "app-secret"
            self.logged_in = True

        def send_message(self, msg: EmailMessage) -> None:
            assert self.started_tls and self.logged_in
            sent.append(msg)

    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    cfg = test_settings.model_copy(
        update={
            "zo_allowed_origins": "https://z-operator-pilot-c9bh.onrender.com",
            "zo_smtp_host": "smtp-relay.brevo.com",
            "zo_smtp_port": 2525,
            "zo_smtp_username": "sender@example.com",
            "zo_smtp_password": "app-secret",
            "zo_smtp_from": "Z-Operator <sender@example.com>",
        }
    )

    assert send_verification_email(cfg, to_email="akshuraj2005@gmail.com", token="ver-tok-123") is True
    assert send_password_reset_email(cfg, to_email="akshuraj2005@gmail.com", token="rst-tok-456") is True
    assert len(sent) == 2
    assert "ver-tok-123" in sent[0].get_content()
    assert "https://z-operator-pilot-c9bh.onrender.com/auth/verify" in sent[0].get_content()
    assert "rst-tok-456" in sent[1].get_content()
    assert "https://z-operator-pilot-c9bh.onrender.com/auth/reset" in sent[1].get_content()
