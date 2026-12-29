"""Untrusted local draft generation. No browser control or page content here."""
import re


def draft(msg):
    text = msg.get("goal")
    if (set(msg) != {"type", "goal"} or not isinstance(text, str) or not 5 <= len(text) <= 900
            or re.search(r"password|passcode|cookie|token|secret|payment|credit card|captcha|\botp\b", text, re.I)):
        return {"ok": False, "reason": "Only describe non-sensitive fields. Sign in separately."}
    # Only accept literal user-authored fields. Never infer a missing path or value.
    failure = {"ok": False, "reason": "Use Start at /. Set Topic to Design. Expect Feedback received."}
    match = re.fullmatch(r"Start at (/[A-Za-z0-9/_-]*(?: and follow /[A-Za-z0-9/_-]*)*)\. Set (.+?)\. Expect ([^.]+)\.?", text.strip(), re.I)
    if not match:
        return failure
    paths = re.split(" and follow ", match[1], flags=re.I)
    fields = []
    seen = set()
    for pair in re.split(" and ", match[2], flags=re.I):
        parts = re.split(" to ", pair, flags=re.I)
        if len(parts) != 2 or any(not v.strip() for v in parts):
            return failure
        key, value = (v.strip() for v in parts)
        if key.casefold() in seen or "=" in key or ". " in value:
            return failure
        seen.add(key.casefold())
        fields.append({"label": key, "value": value})
    try:
        return validate(text, {"paths": paths, "fields": fields, "confirmation": match[3].strip()})
    except ValueError:
        return failure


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
