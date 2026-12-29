"""Native host for local planning and personal form tasks. No workspace credentials."""
from __future__ import annotations

import http.client
import json
import re
import struct
import sys
from typing import Any

MODEL = "qwen2.5:1.5b"
FIELDS = ("title", "headings", "links")
OPTIONS = {
    "title": ["title"], "headings": ["headings"], "links": ["links"],
    "title_headings": ["title", "headings"], "title_links": ["title", "links"],
    "headings_links": ["headings", "links"], "title_headings_links": list(FIELDS), "unsupported": [],
}
SCHEMA = {
    "type": "object",
    "properties": {"plan": {"type": "string", "enum": list(OPTIONS)}},
    "required": ["plan"],
    "additionalProperties": False,
}
INSTRUCTIONS = """Classify a website inspection request. Respond with one JSON object.
Examples:
Read the page title => {"plan":"title"}
List section headings only => {"plan":"headings"}
List hyperlinks => {"plan":"links"}
Read the page title, headings and links. => {"plan":"title_headings_links"}
Read headings and links => {"plan":"headings_links"}
Extract title and headers => {"plan":"title_headings"}
Page title and links => {"plan":"title_links"}
Enter details or change the site => {"plan":"unsupported"}
Use "title_headings_links" for title AND headings AND links. Only select requested fields."""


def generate(goal: str) -> dict[str, Any]:
    # Fixed local model, host and path. Never follow redirects or use proxy environment variables.
    conn = http.client.HTTPConnection("127.0.0.1", 11434, timeout=60)
    try:
        body = json.dumps({
            "model": MODEL, "stream": False, "system": INSTRUCTIONS, "prompt": goal + " =>",
            "format": SCHEMA, "options": {"temperature": 0, "num_predict": 80, "num_ctx": 1024},
        })
        conn.request("POST", "/api/generate", body, {"Content-Type": "application/json"})
        response = conn.getresponse()
        if response.status == 404:
            return {"ok": False, "code": "MODEL_MISSING"}
        if response.status != 200:
            return {"ok": False, "code": "MODEL_UNAVAILABLE"}
        data = json.loads(response.read(65536))
    finally:
        conn.close()
    if (not isinstance(data, dict) or data.get("done") is not True or data.get("model") != MODEL
            or not isinstance(data.get("response"), str) or data.get("done_reason") == "length"):
        return {"ok": False, "code": "INVALID_PLAN"}
    plan = json.loads(data["response"])
    if not isinstance(plan, dict) or set(plan) != {"plan"} or not isinstance(plan["plan"], str):
        return {"ok": False, "code": "INVALID_PLAN"}
    fields = OPTIONS.get(plan["plan"])
    if not fields:
        return {"ok": False, "code": "UNSUPPORTED_GOAL"}
    requested = {field for field, pattern in {
        "title": r"\btitles?\b", "headings": r"\b(headings?|headers?)\b", "links": r"\b(hyper)?links?\b",
    }.items() if re.search(pattern, goal, re.I)}
    if requested and requested != set(fields):
        return {"ok": False, "code": "REVIEW_FIELDS"}
    return {"ok": True, "model": MODEL, "fields": fields}


def handle(msg: Any) -> dict[str, Any]:
    if not isinstance(msg, dict):
        return {"ok": False, "code": "INVALID_REQUEST"}
    verify = msg == {"type": "local.verify"}
    goal = "Read just the page title." if verify else msg.get("goal")
    if not verify and (set(msg) != {"type", "goal"} or msg["type"] != "local.plan"):
        return {"ok": False, "code": "INVALID_REQUEST"}
    if not isinstance(goal, str) or not 1 <= len(goal.strip()) <= 400:
        return {"ok": False, "code": "INVALID_REQUEST"}
    if re.search(r"\b(password|secret|cookie|token|otp|bearer|submit|delete|buy|send|click|payment)\b", goal, re.I):
        return {"ok": False, "code": "UNSUPPORTED_GOAL"}
    try:
        result = generate(goal.strip())
    except (http.client.HTTPException, OSError):
        return {"ok": False, "code": "OLLAMA_OFFLINE"}
    except (ValueError, RecursionError):
        return {"ok": False, "code": "INVALID_PLAN"}
    if verify and result.get("ok") and result["fields"] != ["title"]:
        return {"ok": False, "code": "INVALID_PLAN"}
    return result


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
