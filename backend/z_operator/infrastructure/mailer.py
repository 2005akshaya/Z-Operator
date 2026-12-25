"""Optional SMTP email delivery for account verification and password reset tokens (stdlib smtplib, zero extra deps)."""

from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage

from z_operator.config import Settings

logger = logging.getLogger(__name__)


def _public_base_url(settings: Settings) -> str:
    origins = sorted(settings.allowed_origins_set)
    return origins[0] if origins else "http://127.0.0.1:4173"


def _smtp_configured(settings: Settings) -> bool:
    return bool(settings.zo_smtp_host and settings.zo_smtp_from)


def _send_email(settings: Settings, *, to_email: str, subject: str, body: str) -> bool:
    if not _smtp_configured(settings):
        return False

    msg = EmailMessage()
    msg["From"] = str(settings.zo_smtp_from)
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body)

    host = str(settings.zo_smtp_host)
    port = int(settings.zo_smtp_port)
    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=15) as server:
                if settings.zo_smtp_username and settings.zo_smtp_password:
                    server.login(settings.zo_smtp_username, settings.zo_smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                server.ehlo()
                if settings.zo_smtp_use_tls:
                    server.starttls()
                    server.ehlo()
                if settings.zo_smtp_username and settings.zo_smtp_password:
                    server.login(settings.zo_smtp_username, settings.zo_smtp_password)
                server.send_message(msg)
        return True
    except Exception as exc:  # noqa: BLE001 — never leak raw token or break anti-enumeration 202
        logger.warning("SMTP delivery failed (%s); token was persisted without leaking details.", type(exc).__name__)
        return False


def send_verification_email(settings: Settings, *, to_email: str, token: str) -> bool:
    base = _public_base_url(settings)
    body = (
        "Welcome to Z-Operator.\n\n"
        f"Your email verification token is:\n{token}\n\n"
        f"Enter it at: {base}/auth/verify\n\n"
        "This token expires in 24 hours. If you did not create an account, you can ignore this email.\n"
    )
    return _send_email(settings, to_email=to_email, subject="Z-Operator — Verify your email", body=body)


def send_password_reset_email(settings: Settings, *, to_email: str, token: str) -> bool:
    base = _public_base_url(settings)
    body = (
        "A password reset was requested for your Z-Operator account.\n\n"
        f"Your one-time password reset token is:\n{token}\n\n"
        f"Enter it at: {base}/auth/reset\n\n"
        "This token expires in 1 hour. If you did not request a reset, you can safely ignore this email.\n"
    )
    return _send_email(settings, to_email=to_email, subject="Z-Operator — Password reset token", body=body)
