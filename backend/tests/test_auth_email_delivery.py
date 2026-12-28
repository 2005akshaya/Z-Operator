"""Tests for optional SMTP verification & password-reset email delivery."""

from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from typing import Any

import pytest
from z_operator.config import Settings
from z_operator.infrastructure.mailer import send_password_reset_email, send_verification_email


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
