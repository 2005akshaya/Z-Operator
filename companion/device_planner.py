"""Native host for local planning and personal form tasks. No workspace credentials."""
from __future__ import annotations

import json
import struct
import sys
from typing import Any

def handle(msg: Any) -> dict[str, Any]:
    # Retired local-model messages fail closed, including calls from older popups.
    return {"ok": False, "code": "INVALID_REQUEST"}


def send(result):
    payload = json.dumps(result).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(payload)) + payload)
    sys.stdout.buffer.flush()


def receive():
    stdin = sys.stdin.buffer
    size = struct.unpack("<I", stdin.read(4))[0]
    if not 0 < size <= 4096:
        return
    return json.loads(stdin.read(size))


def main() -> None:
    try:
        msg = receive()
        if isinstance(msg, dict) and msg.get("type") in {"task.start.v2", "task.start.v3", "task.plan.v3"}:
            from pathlib import Path

            sys.path.append(str(Path(__file__).resolve().parent))
            if msg["type"] == "task.plan.v3":
                from task_plan import draft

                send(draft(msg))
                return
            try:
                from form_task import Run
            except ImportError:
                send({"state": "blocked", "reason": "Extract the complete ZIP and run install-browser.cmd."})
                return
            send(Run(send, receive).run(msg))
            return
        result = handle(msg)
    except (ValueError, RecursionError, struct.error):
        result = {"ok": False, "code": "INVALID_REQUEST"}
    send(result)


if __name__ == "__main__":
    main()
