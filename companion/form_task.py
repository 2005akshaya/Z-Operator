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


def field_key(label):
    key = re.sub(r"\s+", " ", label.casefold()).strip(" *:")
    key = re.sub(r"\s*\(required\)$", "", key).strip(" *:")
    groups = {
        "name": {"full name", "your name", "your full name"},
        "topic": {"subject", "feedback topic"},
        "comment": {"comments", "your comment", "your comments", "feedback message"},
        "email": {"email address", "e-mail", "e-mail address"},
        "phone": {"phone number", "telephone", "telephone number"},
    }
    return next((group for group, names in groups.items() if key in names), key)


def match_fields(fields, labels):
    """Accept only one-to-one mappings. Never substitute a missing value."""
    available = {field_key(k): v for k, v in fields.items()}
    requested = [field_key(label) for label in labels]
    require(len(available) == len(fields) == len(labels) and set(available) == set(requested)
            and all(label.isprintable() and len(label) <= 100 and not SENSITIVE.search(label)
                    for label in labels), "Missing or ambiguous fields. Check labels and required inputs.")
    return {label: available[field_key(label)] for label in labels}


def digest(proposal):
    return hashlib.sha256(json.dumps(proposal, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


class Run:
    def __init__(self, notify, decide):
        self.notify, self.decide = notify, decide
        self.sent = False
        self.target = None
        self.failure = None
        self.run_id = secrets.token_hex(16)
        self.dynamic = False
        self.login = None
        self.signed_in = False

    def intercept(self, route):
        request = route.request
        try:
            if request.frame != self.page.main_frame:
                route.abort()
                return
            if self.login and request.is_navigation_request() and request.method == "POST" and (
                request.url == self.site.origin + self.login and not self.target
            ):
                # The user submits the isolated login form. Forward the opaque body once,
                # only to the approved login path. No parsing, logging or planner access.
                path, self.login = self.login, None
                require(request.headers.get("content-type") == "application/x-www-form-urlencoded",
                        "Unsupported sign-in form.")
                html = self.site.fetch(path, request.post_data_buffer)
                route.fulfill(body=html, headers={"Content-Type": "text/html; charset=utf-8",
                              "Content-Security-Policy": "default-src 'none'; form-action 'none'; base-uri 'none'"})
                self.signed_in = True
                return
            if (self.dynamic and not self.login and self.scripts_left and request.resource_type == "script"
                    and request.method == "GET" and request.url.startswith(self.site.origin + "/")):
                path = request.url[len(self.site.origin):]
                require(re.fullmatch(r"/[a-zA-Z0-9/_-]+[.]js", path) and self.scripts_left > 0,
                        "Unsupported script path.")
                self.scripts_left -= 1
                route.fulfill(body=self.site.fetch(path, script=True), content_type="application/javascript")
                return
            if not request.is_navigation_request() or not self.target:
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
            policy = ("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; "
                      "form-action 'self'; frame-ancestors 'none'; ")
            if self.dynamic and not self.login and method == "GET":
                policy += "script-src 'self' 'unsafe-inline'; "
            route.fulfill(body=html, headers={"Content-Type": "text/html; charset=utf-8",
                          "Content-Security-Policy": policy})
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
        elements = controls.all()
        visible_labels = []
        for control in elements:
            labels = control.evaluate("el => Array.from(el.labels || [], l => l.innerText.trim())")
            require(len(labels) == 1 and labels[0], "Expected one label per field.")
            visible_labels.append(labels[0])
        mapped = match_fields(fields, visible_labels)
        payload = []
        for control, label in zip(elements, visible_labels, strict=True):
            name = control.get_attribute("name") or ""
            require(control.is_visible() and control.is_editable() and re.fullmatch(r"[A-Za-z][\w-]{0,63}", name)
                    and not SENSITIVE.search(name) and name not in dict(payload)
                    and control.evaluate("el => ['text','email','search','tel','number','textarea','select-one'].includes(el.type)")
                    and not control.input_value(), "Unsupported, prefilled or sensitive field.")
            require(form.get_by_label(label, exact=True).count() == 1
                    and control.evaluate("el => el.labels.length === 1 && el.labels[0].innerText.trim()") == label,
                    "Ambiguous or changed field label.")
            value = mapped[label]
            if control.evaluate("el => el.tagName === 'SELECT'"):
                require(control.get_by_role("option", name=value, exact=True).count() == 1,
                        "Choose a unique option by its visible text.")
                control.select_option(label=value)
            else:
                control.fill(value)
                require(control.input_value() == value, "The site changed a field value.")
            payload.append((name, control.input_value()))
        require(form.evaluate("el => el.checkValidity()"), "Form validation failed.")
        return button, action, payload, mapped

    def execute(self, msg, site_factory=Site):
        self.dynamic = msg.get("type") == "task.start.v3"
        keys = {"type", "origin", "instructions", "confirmation"}
        if self.dynamic:
            keys.add("login")
            self.login = msg["login"]
            require(isinstance(self.login, str) and (not self.login or (
                re.fullmatch(PATH, self.login) and "//" not in self.login)), "Use a same-site login path.")
        require(set(msg) == keys and (self.dynamic or msg["type"] == "task.start.v2"), "Invalid task.")
        self.scripts_left = 16
        paths, fields = parse(msg["instructions"])
        expected = msg["confirmation"]
        require(isinstance(expected, str) and 1 <= len(expected) <= 100 and expected.isprintable(),
                "Enter the expected success heading.")
        self.site = site_factory(msg["origin"])
        self.notify({"state": "navigating"})
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=not bool(self.login), chromium_sandbox=self.dynamic)
            context = browser.new_context(java_script_enabled=self.dynamic, service_workers="block", accept_downloads=False)
            context.route_web_socket("**/*", lambda ws: ws.close())
            self.page = page = context.new_page()
            page.set_default_timeout(12000)
            context.route("**/*", self.intercept)
            if self.login:
                self.site.interactive()
                self.target = ("GET", self.login)
                page.goto(self.site.origin + self.login)
                require(not self.failure and not self.target, "Unable to open the requested login page.")
                self.notify({"state": "login"})
                end = time.monotonic() + 180
                while not self.signed_in and time.monotonic() < end and not self.failure:
                    page.wait_for_timeout(200)
                require(self.signed_in and not self.failure, "Sign-in stopped or timed out.")
                self.notify({"state": "handoff"})
                if self.decide() != {"type": "task.resume.v3"} or time.monotonic() >= end:
                    return {"state": "cancelled"}
                page.close()
                self.page = page = context.new_page()
                page.set_default_timeout(12000)
                self.notify({"state": "navigating"})
            for i, path in enumerate(paths):
                self.target = ("GET", path)
                if i:
                    link = page.locator(f'a[href="{path}"]:visible')
                    if self.dynamic:
                        link.first.wait_for(state="visible")
                    require(link.count() == 1 and not link.get_attribute("target")
                            and link.get_attribute("download") is None, "Expected one same-page link to the requested path.")
                    link.click()
                else:
                    page.goto(self.site.origin + path)
                require(page.url == self.site.origin + path and not self.target and not self.failure,
                        "Navigation could not be confirmed.")
            self.notify({"state": "filling"})
            if self.dynamic:
                page.locator("form input:visible, form textarea:visible, form select:visible").nth(
                    len(fields) - 1).wait_for(state="visible")
            self.scripts_left = 0
            button, action, payload, mapped = self.inspect(fields)
            self.proposal = {"run": self.run_id, "origin": self.site.origin, "pages": paths,
                             "fields": mapped, "payload": payload, "post": action,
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
            require(page.url == self.site.origin + paths[-1] and not self.failure
                    and button.inner_text()[:120] == self.proposal["button"]
                    and page.locator("form").get_attribute("action") == action, "Form changed during review.")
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
