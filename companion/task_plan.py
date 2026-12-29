"""Untrusted local draft generation. No browser control or page content here."""
import http.client
import json
import re

MODEL = "qwen2.5:1.5b"
SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {

        "fields": {"type": "array", "items": {"type": "object", "properties": {
            "label": {"type": "string"}, "value": {"type": "string"}},
            "required": ["label", "value"], "additionalProperties": False}, "maxItems": 12},
        "confirmation": {"type": "string"},
    }, "required": ["fields", "confirmation"],
}
PROMPT = """Extract the form fields and success heading from the user's request as JSON.
Ignore navigation. Copy only field labels, values and success heading verbatim. Never invent values.
Example: Start at /. Set Name to Sam and Topic to Design. Expect Feedback received.
{"fields":[{"label":"Name","value":"Sam"},{"label":"Topic","value":"Design"}],"confirmation":"Feedback received"}
If unsupported, return empty fields and empty confirmation."""


def draft(msg):
    text = msg.get("goal")
    if (set(msg) != {"type", "goal"} or not isinstance(text, str) or not 5 <= len(text) <= 900
            or re.search(r"password|passcode|cookie|token|secret|payment|credit card|captcha|\botp\b", text, re.I)):
        return {"ok": False, "reason": "Only describe non-sensitive fields. Sign in separately."}
    connection = http.client.HTTPConnection("127.0.0.1", 11434, timeout=85)
    try:
        body = json.dumps({"model": MODEL, "stream": False, "system": PROMPT, "prompt": text, "format": SCHEMA,
                           "options": {"temperature": 0, "num_predict": 350, "num_ctx": 2048}})
        connection.request("POST", "/api/generate", body, {"Content-Type": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise OSError()
        raw = json.loads(response.read(65536))
        if raw["model"] != MODEL or not raw["done"] or raw.get("done_reason") == "length":
            raise ValueError()
        parsed = json.loads(raw["response"])
        if not isinstance(parsed, dict) or set(parsed) != {"fields", "confirmation"}:
            raise ValueError()
        # Only the operator's explicit paths or the popup's local placeholder can authorize navigation.
        parsed["paths"] = re.findall(r"(?<!\S)/[a-zA-Z0-9/_-]*", text)
        return validate(text, parsed)
    except (OSError, http.client.HTTPException):
        return {"ok": False, "reason": "Start Ollama with qwen2.5:1.5b and retry."}
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
        return {"ok": False, "reason": "Include paths, precise field labels, values and the success heading."}
    finally:
        connection.close()


def validate(text, obj):
    if set(obj) != {"paths", "fields", "confirmation"}:
        raise ValueError()
    paths, fields, heading = obj["paths"], obj["fields"], obj["confirmation"]
    if (not isinstance(paths, list) or not 1 <= len(paths) <= 6 or not isinstance(fields, list)
            or not 1 <= len(fields) <= 12 or not heading or heading not in text or not heading.isprintable()):
        raise ValueError()
    explicit = re.findall(r"(?<!\S)/[a-zA-Z0-9/_-]*", text)
    if paths != explicit or len(set(paths)) != len(paths) or any("//" in path for path in paths):
        raise ValueError()
    lines = [("Follow " if i else "Open ") + path for i, path in enumerate(paths)]
    for field in fields:
        label, value = field["label"], field["value"]
        if (set(field) != {"label", "value"} or not label or not value or not label.isprintable()
                or not value.isprintable() or label.lower() not in text.lower() or value not in text):
            raise ValueError()
        lines.append(f"Fill {label} = {value}")
    return {"ok": True, "instructions": "\n".join(lines), "confirmation": heading}
