"""Chrome Native Messaging 32-bit little-endian length-prefixed JSON framing (strict max 64 KiB)."""

from __future__ import annotations

import json
import struct
from typing import Any, BinaryIO

MAX_NATIVE_FRAME_BYTES = 64 * 1024


class NativeFramingError(ValueError):
    """Raised when a native messaging frame is malformed or exceeds size bounds."""


def encode_native_message(payload: dict[str, Any]) -> bytes:
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    if len(raw) > MAX_NATIVE_FRAME_BYTES:
        raise NativeFramingError(f"Outbound native frame exceeds {MAX_NATIVE_FRAME_BYTES} bytes.")
    return struct.pack("<I", len(raw)) + raw


def read_native_message(stream: BinaryIO) -> dict[str, Any] | None:
    """Read one Chrome native messaging frame; returns None on clean EOF."""
    header = stream.read(4)
    if not header:
        return None
    if len(header) != 4:
        raise NativeFramingError("Truncated native messaging length prefix.")
    (length,) = struct.unpack("<I", header)
    if length == 0 or length > MAX_NATIVE_FRAME_BYTES:
        raise NativeFramingError(f"Invalid native frame length: {length}.")
    body = stream.read(length)
    if len(body) != length:
        raise NativeFramingError("Truncated native messaging payload.")
    try:
        parsed = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise NativeFramingError("Native frame payload is not valid UTF-8 JSON.") from exc
    if not isinstance(parsed, dict):
        raise NativeFramingError("Native frame payload must be a JSON object.")
    return parsed


def write_native_message(stream: BinaryIO, payload: dict[str, Any]) -> None:
    stream.write(encode_native_message(payload))
    stream.flush()
