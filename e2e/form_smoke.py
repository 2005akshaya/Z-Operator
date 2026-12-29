"""Windows Chromium E2E. A temporary TLS site and native registration, no user profile."""
import datetime
import json
import ssl
import sys
import tempfile
import threading
import winreg
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOST = "forms.example.org"
ORIGIN = "https://" + HOST
writes = []
paths = []


class Handler(BaseHTTPRequestHandler):
    def respond(self, html, cookie=False, script=False):
        self.send_response(200)
        if cookie:
            self.send_header("Set-Cookie", "qa=ok; Path=/; Secure; HttpOnly")
        self.send_header("Content-Type", "application/javascript" if script else "text/html")
        self.end_headers()
        self.wfile.write(html.encode())

    def do_GET(self):
        paths.append(self.path)
        if self.path == "/login":
            self.respond('<form method="post" action="/login"><input type="password" name="demo"><button>Enter</button></form>')
        elif self.path == "/dynamic":
            assert self.headers.get("Cookie") == "qa=ok"
            self.respond('<script src="/fields.js" defer></script><main></main>')
        elif self.path == "/fields.js":
            assert self.headers.get("Cookie") == "qa=ok"
            self.respond("""setTimeout(() => {
              document.querySelector('main').innerHTML = '<form method="post" action="/save"><label for="n">Name</label><input id="n" name="name"><button>Save</button></form>'
            }, 220)""", script=True)
        elif self.path == "/":
            self.respond('<a href="/help">Help</a>')
        elif self.path == "/help":
            self.respond('<a href="/feedback">Feedback</a>')
        elif self.path == "/feedback":
            self.respond("""<form method="post" action="/save">
            <label for="n">Full name *</label><input id="n" name="name" required>
            <label for="t">Subject</label><select name="topic" id="t" required>
            <option value="">Choose</option><option value="design">Design</option></select>
            <label for="c">Your comments</label><textarea name="comment" id="c"></textarea>
            <button>Send feedback</button></form>""")
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path == "/login":
            assert self.rfile.read(int(self.headers["Content-Length"])) == b"demo=synthetic"
            self.respond("<h1>Signed in</h1>", cookie=True)
            return
        assert self.path == "/save"
        writes.append(self.rfile.read(int(self.headers["Content-Length"])))
        self.respond("<h1>Feedback received</h1>")


def fixture(tmp):
    key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.datetime.now(datetime.UTC)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, HOST)])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(minutes=1))
            .not_valid_after(now + datetime.timedelta(hours=1))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(HOST)]), False)
            .sign(key, hashes.SHA256()))
    pem = tmp / "site.pem"
    pem.write_bytes(cert.public_bytes(serialization.Encoding.PEM) + key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(pem)
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_ui(tmp, pw, server):
    sys.path.insert(0, str(tmp))
    import setup_planner as setup
    vendor = r"Google\Chrome"
    try:
        winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf"Software\{vendor}\NativeMessagingHosts\{setup.HOST}")
    except FileNotFoundError:
        pass
    else:
        sys.exit("Existing registration. Use an isolated user.")
    ext = tmp / "extension"
    manifest = ext / "manifest.json"
    config = json.loads(manifest.read_text())
    assert "host_permissions" not in config
    config["host_permissions"] = [ORIGIN + "/*"]
    manifest.write_text(json.dumps(config))
    # Only the disposable test launcher substitutes the DNS destination and test CA.
    (tmp / "test.py").write_text(f"""
import sys, socket, ssl
sys.path.append({str(tmp)!r})
import form_transport, device_planner
connect = socket.create_connection
context = ssl.create_default_context
def pin(host):
    assert host == {HOST!r}
    return "127.0.0.1"
def local(addr, timeout, *args):
    if addr == ("127.0.0.1", 11434):
        return connect(addr, timeout, *args)
    assert addr == ("127.0.0.1", 443)
    return connect(("127.0.0.1", {server.server_port}), timeout)
form_transport.pin = pin
socket.create_connection = local
ssl.create_default_context = lambda: context(cafile={str(tmp / 'site.pem')!r})
# Synthetic user operates only the temporary fixture's login form.
from playwright.sync_api import Page
wait = Page.wait_for_timeout
def act(page, milliseconds):
    if page.url == "https://forms.example.org/login" and page.locator("input[type=password]").count():
        page.locator("input[type=password]").fill("synthetic")
        page.get_by_text("Enter", exact=True).click()
    wait(page, milliseconds)
Page.wait_for_timeout = act
device_planner.main()
""")
    (tmp / "planner.cmd").write_text(
        f'@echo off\nset "PLAYWRIGHT_BROWSERS_PATH={ROOT.parents[1] / "backend/data/playwright"}"\n'
        f'"{sys.executable}" -I -B "%~dp0test.py" 2>"%~dp0err.log"\n')
    ctx = pw.chromium.launch_persistent_context(
        str(tmp / "profile"), headless=False, args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"])
    installed = False
    try:
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker", timeout=70000)
        identifier = worker.url.split("/")[2]
        setup.register(tmp, identifier, vendor)
        installed = True
        page = ctx.pages[0]
        page.route(ORIGIN + "/**", lambda route: route.fulfill(content_type="text/html", body='<a href="/feedback">Feedback</a>'))
        page.goto(ORIGIN)
        def popup():
            panel = ctx.new_page()
            page.bring_to_front()
            panel.goto(f"chrome-extension://{identifier}/popup.html", wait_until="domcontentloaded", timeout=60000)
            if not panel.locator("#task").evaluate("el => el.open"):
                panel.locator("#task summary").click()
            return panel
        panel = popup()
        panel.fill("#steps", "Open /dynamic\nFill Name = QA")
        panel.fill("#expected", "Feedback received")
        panel.check("#dynamic")
        panel.fill("#login-path", "/login")
        panel.click("#start-task")
        try:
            panel.wait_for_selector("#resume", timeout=30000)
            panel.click("#resume")
            panel.wait_for_selector("#approve", timeout=20000)
            assert not writes
            panel.click("#approve")
            panel.get_by_text("Submitted.", exact=False).first.wait_for(timeout=16000)
            assert writes == [b"name=QA"]
            assert paths[-3:] == ["/login", "/dynamic", "/fields.js"]
            print("PASS isolated login, session cookie, delayed dynamic fields, approved POST")
            writes.clear()
        except Exception:
            print(panel.inner_text("#progress"), (tmp / "err.log").read_text() if (tmp / "err.log").exists() else "")
            raise
        panel.close()
        for outcome in ("cancel", "confirmed", "unknown"):
            if outcome == "confirmed" and "--ollama" in sys.argv:
                page.goto(ORIGIN + "/help")
            panel = popup()
            if outcome == "confirmed" and "--ollama" in sys.argv:
                panel.fill("#natural", "Open Feedback. Set Name to QA and Topic to Design and Comment to Excellent. Expect Feedback received.")
                panel.click("#draft-task")
                panel.locator("#draft-task:enabled").wait_for(timeout=100000)
                assert panel.input_value("#expected") == "Feedback received", panel.inner_text("#draft-result")
                assert "Fill Comment = Excellent" in panel.input_value("#steps")
                assert panel.input_value("#steps").startswith("Open /help\nFollow /feedback\n")
                print("PASS path-free local draft through popup and native port")
            else:
                panel.fill("#steps", "Open /\nFollow /help\nFollow /feedback\nFill Name = QA\n"
                           "Fill Topic = Design\nFill Comment = A & B")
            panel.fill("#expected", "Missing" if outcome == "unknown" else "Feedback received")
            before = len(writes)
            panel.click("#start-task")
            panel.locator("#start-task:disabled").wait_for(state="attached", timeout=18000)
            panel.close()
            panel = popup()
            try:
                panel.wait_for_selector("#approve", timeout=40000)
            except Exception:
                print(panel.locator("#progress").inner_text(), (tmp / "err.log").read_text() if (tmp / "err.log").exists() else "")
                raise
            ai = outcome == "confirmed" and "--ollama" in sys.argv
            route = ["/help", "/feedback"] if ai else ["/", "/help", "/feedback"]
            assert paths[-len(route):] == route and len(writes) == before
            assert all(label in panel.inner_text("#review") for label in ["Full name *", "Subject", "Your comments"])
            assert ("Excellent" if ai else "A & B") in panel.inner_text("#review") and "/save" in panel.inner_text("#review")
            altered = panel.evaluate("""async () => chrome.runtime.sendMessage({
                type: 'task.approve.v2', digest: 'changed'
            })""")
            assert altered["state"] == "review" and len(writes) == before
            panel.click("#cancel" if outcome == "cancel" else "#approve")
            expected = {"cancel": "Cancelled", "confirmed": "Submitted.", "unknown": "Outcome unknown"}[outcome]
            panel.get_by_text(expected, exact=False).first.wait_for(timeout=16000)
            assert len(writes) == before + int(outcome != "cancel")
            if outcome != "cancel":
                assert writes[-1] == b"name=QA&topic=design&comment=" + (b"Excellent" if ai else b"A+%26+B")
            if outcome == "unknown":
                assert panel.locator("#start-task").is_disabled()
                saved = panel.evaluate("async () => chrome.storage.local.get('formTaskStatus')")
                assert saved == {"formTaskStatus": "unknown"}
            print("PASS", outcome, "total POSTs", len(writes))
            panel.close()
        ctx.close()
        ctx = pw.chromium.launch_persistent_context(
            str(tmp / "profile"), headless=False, args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}"])
        panel = ctx.pages[0]
        panel.goto(f"chrome-extension://{identifier}/popup.html")
        panel.get_by_text("Outcome unknown", exact=False).first.wait_for(timeout=8000)
        assert len(writes) == 2
        print("PASS unknown preserved on restart")
    finally:
        if installed:
            setup.register(tmp, identifier, vendor, remove=True)
        ctx.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory, sync_playwright() as playwright:
        root = Path(directory)
        with ZipFile(ROOT / "dist/z-operator-reader.zip") as archive:
            archive.extractall(root)
        with fixture(root) as site:
            try:
                test_ui(root, playwright, site)
            finally:
                site.shutdown()
