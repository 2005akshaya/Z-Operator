"""Multilingual Voice Transcription service (Tamil, Hindi, English, code-mixed) with zero fabrication.

Strict boundary:
- Never fabricates default transcripts on empty, invalid, or unreadable audio.
- Synthetic ASR is strictly gated behind allow_synthetic_asr=True (explicit test/teaching mode)
  and ONLY accepts explicitly marked synthetic fixture envelopes.
- Real local/cloud ASR adapters remain disabled until separately approved.
"""
from __future__ import annotations

import json
from dataclasses import dataclass

ASR_ADAPTER_LABEL = "synthetic_multilingual_asr_v1"

SUPPORTED_LOCALES: frozenset[str] = frozenset({
    "en",
    "en-US",
    "en-IN",
    "ta",
    "ta-IN",
    "hi",
    "hi-IN",
    "ta-en",
    "hi-en",
})

ALLOWED_AUDIO_MEDIA_PREFIXES: tuple[str, ...] = ("audio/",)
_SENSITIVE_KEYWORDS = ("password=", "otp=", "cvv=", "pin=", "secret=")


class VoiceTranscriptionError(Exception):
    """Raised when audio is empty, invalid, unreadable, or no eligible ASR adapter is enabled."""


@dataclass(frozen=True)
class TranscriptionResult:
    transcript: str
    detected_locale: str
    adapter_label: str
    is_synthetic: bool


def transcribe_audio_bytes(
    *,
    audio_bytes: bytes,
    locale: str,
    allow_synthetic_asr: bool = False,
) -> TranscriptionResult:
    """Transcribe audio bytes with strict non-fabrication and synthetic/live boundary enforcement."""
    if locale not in SUPPORTED_LOCALES:
        raise VoiceTranscriptionError(f"Unsupported voice locale '{locale}'.")

    if not audio_bytes or len(audio_bytes) == 0:
        raise VoiceTranscriptionError("Audio payload is empty; refusing to fabricate transcript.")

    if not allow_synthetic_asr:
        raise VoiceTranscriptionError(
            "No live ASR provider is enabled in this environment; synthetic ASR is disabled."
        )

    # Synthetic mode ONLY accepts explicitly marked synthetic fixtures — never arbitrary/corrupt bytes
    raw_text: str | None = None
    try:
        decoded = audio_bytes.decode("utf-8").strip()
        if decoded.startswith("{") and decoded.endswith("}"):
            parsed = json.loads(decoded)
            if (
                isinstance(parsed, dict)
                and parsed.get("synthetic_fixture") is True
                and isinstance(parsed.get("utterance"), str)
                and parsed["utterance"].strip()
            ):
                raw_text = parsed["utterance"].strip()
        elif decoded.startswith("SYNTHETIC_AUDIO:"):
            candidate = decoded.removeprefix("SYNTHETIC_AUDIO:").strip()
            if candidate:
                raw_text = candidate
    except Exception as exc:
        raise VoiceTranscriptionError("Unreadable or malformed audio payload.") from exc

    if not raw_text:
        raise VoiceTranscriptionError(
            "Audio payload is not a valid marked synthetic fixture; refusing to fabricate transcript."
        )

    sanitized = raw_text
    for kw in _SENSITIVE_KEYWORDS:
        if kw in sanitized.lower():
            sanitized = "[REDACTED_SENSITIVE_UTTERANCE]"
            break

    return TranscriptionResult(
        transcript=sanitized,
        detected_locale=locale,
        adapter_label=ASR_ADAPTER_LABEL,
        is_synthetic=True,
    )
