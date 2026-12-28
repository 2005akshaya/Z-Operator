"""Personal, single-run form task. No workspace/session/cookie reuse or model authority."""
import hashlib
import json
import re
import secrets
import time
from urllib.parse import parse_qsl

from playwright.sync_api import sync_playwright

from form_transport import Site

PATH = r"/[a-zA-Z0-9/_-]*"
SENSITIVE = re.compile(r"password|passcode|payment|card|token|secret|credential|otp|captcha|pin\b|cvv|ssn", re.I)


class Blocked(Exception):
    pass


def require(ok, reason):
    if not ok:
        raise Blocked(reason)


def parse(text):
    require(isinstance(text, str) and 1 <= len(text) <= 1800, "Enter task instructions.")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    paths, fields = [], {}
    for line in lines:
        if not fields and (match := re.fullmatch(rf"(Open|Follow) ({PATH})", line, re.I)):
            path = match[2]
            require((match[1].lower() == "open") == (not paths) and "//" not in path
                    and path not in paths and len(paths) < 6, "Use Open once, then unique Follow paths.")
            paths.append(path)
        elif paths and (match := re.fullmatch(r"Fill ([\w .'-]{1,70}) = (.{1,200})", line, re.I)):
            key, value = match[1].strip(), match[2].strip()
            require(key and key not in fields and value and len(fields) < 12 and value.isprintable()
                    and not SENSITIVE.search(key), "Use unique, non-sensitive labels and values.")
            fields[key] = value
        else:
            raise Blocked("Use Open /path, Follow /path and Fill Label = value on separate lines.")
    require(paths and fields, "Include a page and at least one field.")
    return paths, fields


def digest(proposal):
    return hashlib.sha256(json.dumps(proposal, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


class Run:
    def __init__(self, notify, decide):
        self.notify, self.decide = notify, decide
        self.sent = False
        self.target = None
        self.failure = None
        self.run_id = secrets.token_hex(16)

    def intercept(self, route):
        request = route.request
        try:
            if not request.is_navigation_request() or request.frame != self.page.main_frame or not self.target:
                route.abort()
                return
            method, path = self.target
            require(request.method == method and request.url == self.site.origin + path, "Unexpected navigation.")
            self.target = None
            data = None
            if method == "POST":
                data = request.post_data_buffer
                require(data and len(data) < 16384 and request.headers.get("content-type") ==
                        "application/x-www-form-urlencoded", "Unexpected form encoding.")
                pairs = parse_qsl(data.decode("ascii"), strict_parsing=True, keep_blank_values=True,
                                  errors="strict", max_num_fields=12)
                require(pairs == self.proposal["payload"] and not self.sent
                        and time.monotonic() < self.deadline and self.grant == digest(self.proposal),
                        "Form changed or approval expired.")
                self.grant = None
                self.notify({"state": "submitting"})
                self.sent = True
            html = self.site.fetch(path, data)
            route.fulfill(body=html, headers={"Content-Type": "text/html; charset=utf-8",
                          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; "
                          "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"})
        except Exception:
            self.failure = "Site response or request was outside the approved scope."
            route.abort()

    def inspect(self, fields):
        page = self.page
        require(page.locator("form").count() == 1 and not page.locator(
            "base,iframe,frame,meta[http-equiv='refresh' i],[form],[formaction],[formmethod],"
            "[formenctype],[formtarget],[formnovalidate],form[novalidate]").count(),
            "Use one plain form without redirects, frames or action overrides.")
        form = page.locator("form")
        action = form.get_attribute("action")
        require(action and re.fullmatch(PATH, action) and "//" not in action
                and (form.get_attribute("method") or "").lower() == "post"
                and (form.get_attribute("target") or "_self") == "_self"
                and (form.get_attribute("enctype") or "application/x-www-form-urlencoded")
                == "application/x-www-form-urlencoded", "Use a same-site POST form with an explicit /path.")
        controls = form.locator("input,textarea,select")
        require(controls.count() == len(fields), "Specify every field once. Hidden fields are unsupported.")
        button = form.locator("button")
        require(button.count() == 1 and button.is_visible() and button.is_enabled()
                and (button.get_attribute("type") or "submit") == "submit"
                and button.get_attribute("name") is None, "Expected one visible submit button.")
        payload = []
        for control in controls.all():
            name = control.get_attribute("name") or ""
            require(control.is_visible() and control.is_editable() and re.fullmatch(r"[A-Za-z][\w-]{0,63}", name)
                    and not SENSITIVE.search(name) and name not in dict(payload)
                    and control.evaluate("el => ['text','email','search','tel','number','textarea','select-one'].includes(el.type)")
                    and not control.input_value(), "Unsupported, prefilled or sensitive field.")
            labels = control.evaluate("el => Array.from(el.labels || [], l => l.innerText.trim())")
            require(len(labels) == 1 and labels[0] in fields, "Use the exact visible field labels.")
            label = labels[0]
            require(form.get_by_label(label, exact=True).count() == 1, "Ambiguous field label.")
            value = fields[label]
            if control.evaluate("el => el.tagName === 'SELECT'"):
                require(control.get_by_role("option", name=value, exact=True).count() == 1,
                        "Choose a unique option by its visible text.")
                control.select_option(label=value)
            else:
                control.fill(value)
                require(control.input_value() == value, "The site changed a field value.")
            payload.append((name, control.input_value()))
        require(form.evaluate("el => el.checkValidity()"), "Form validation failed.")
        return button, action, payload

    def execute(self, msg, site_factory=Site):
        require(set(msg) == {"type", "origin", "instructions", "confirmation"}
                and msg["type"] == "task.start.v2", "Invalid task.")
        paths, fields = parse(msg["instructions"])
        expected = msg["confirmation"]
        require(isinstance(expected, str) and 1 <= len(expected) <= 100 and expected.isprintable(),
                "Enter the expected success heading.")
        self.site = site_factory(msg["origin"])
        self.notify({"state": "navigating"})
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            context = browser.new_context(java_script_enabled=False, service_workers="block", accept_downloads=False)
            self.page = page = context.new_page()
            page.set_default_timeout(12000)
            context.route("**/*", self.intercept)
            for i, path in enumerate(paths):
                self.target = ("GET", path)
                if i:
                    link = page.locator(f'a[href="{path}"]:visible')
                    require(link.count() == 1 and not link.get_attribute("target")
                            and link.get_attribute("download") is None, "Expected one same-page link to the requested path.")
                    link.click()
                else:
                    page.goto(self.site.origin + path)
                require(page.url == self.site.origin + path and not self.target and not self.failure,
                        "Navigation could not be confirmed.")
            self.notify({"state": "filling"})
            button, action, payload = self.inspect(fields)
            self.proposal = {"run": self.run_id, "origin": self.site.origin, "pages": paths,
                             "fields": fields, "payload": payload, "post": action,
                             "button": button.inner_text()[:120], "confirmation": expected}
            key = digest(self.proposal)
            expires = time.monotonic() + 120
            self.notify({"state": "review", "proposal": self.proposal, "digest": key})
            decision = self.decide()
            if decision != {"type": "task.approve.v2", "digest": key} or time.monotonic() >= expires:
                return {"state": "cancelled"}
            self.grant = key
            self.deadline = time.monotonic() + 15
            self.target = ("POST", action)
            button.click()
            require(self.sent and not self.failure and page.url == self.site.origin + action,
                    "Submission could not be verified.")
            heading = page.get_by_role("heading", name=expected, exact=True)
            require(heading.count() == 1 and heading.is_visible(), "Confirmation missing.")
            return {"state": "confirmed"}

    def run(self, msg, site_factory=Site):
        try:
            return self.execute(msg, site_factory)
        except Exception as error:
            if self.sent:
                return {"state": "unknown", "reason": "Check the website before any further action."}
            return {"state": "blocked", "reason": str(error) if isinstance(error, Blocked) else
                    self.failure or "Check the public HTTPS site, task setup and browser installation."}
