"""Optional SMTP email delivery for account verification and password reset tokens (stdlib smtplib, zero extra deps)."""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage

from z_operator.config import Settings

logger = logging.getLogger(__name__)


def _public_base_url(settings: Settings) -> str:
    origins = sorted(settings.allowed_origins_set)
    if origins:
        https_origins = [o for o in origins if o.startswith("https://")]
        return https_origins[0] if https_origins else origins[0]
    if settings.zo_plane == "cloud" or settings.zo_env == "production":
        raise RuntimeError("ZO_ALLOWED_ORIGINS must specify the public HTTPS origin in hosted/production mode.")
    return "http://127.0.0.1:4173"


def smtp_configured(settings: Settings) -> bool:
    if not (settings.zo_smtp_host or "").strip() or not (settings.zo_smtp_from or "").strip():
        return False
    if bool(settings.zo_smtp_username) != bool(settings.zo_smtp_password):
        return False
    if settings.zo_plane == "cloud" or settings.zo_env == "production":
        return settings.zo_smtp_port == 465 or settings.zo_smtp_use_tls
    return True


def _send_email(settings: Settings, *, to_email: str, subject: str, body: str) -> bool:
    if not smtp_configured(settings):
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
            with smtplib.SMTP_SSL(host, port, timeout=15, context=ssl.create_default_context()) as server:
                if settings.zo_smtp_username and settings.zo_smtp_password:
                    server.login(settings.zo_smtp_username, settings.zo_smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                server.ehlo()
                if settings.zo_smtp_use_tls:
                    server.starttls(context=ssl.create_default_context())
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


def send_workspace_invitation(settings: Settings, *, to_email: str, token: str) -> bool:
    if not smtp_configured(settings):
        return False
    body = (
        "You have been invited to a Z-Operator workspace. Sign in with this email at "
        f"{_public_base_url(settings)}/workspaces and choose Accept invitation.\n"
        f"Invitation token: {token}\n"
        "Keep this single-use token private. Ignore this message if you were not expecting it."
    )
    return _send_email(settings, to_email=to_email, subject="Z-Operator workspace invitation", body=body)
