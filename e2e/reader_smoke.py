"""Opt-in Windows test. Only the reviewed public login page, temporary browser and planner host."""
import importlib.util
import json
import sys
import tempfile
import winreg
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TARGET = "https://z-operator-pilot-c9bh.onrender.com/auth/login"


def run() -> None:
    with tempfile.TemporaryDirectory() as td, sync_playwright() as pw:
        tmp = Path(td)
        with ZipFile(ROOT / "dist/z-operator-reader.zip") as pkg:
            pkg.extractall(tmp)
        spec = importlib.util.spec_from_file_location("setup_planner", tmp / "setup_planner.py")
        assert spec and spec.loader
        setup = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(setup)
        vendor = r"Google\Chrome"
        try:
            winreg.OpenKey(winreg.HKEY_CURRENT_USER, rf"Software\{vendor}\NativeMessagingHosts\{setup.HOST}")
        except FileNotFoundError:
            pass
        else:
            sys.exit("Existing planner registration. Use an isolated user.")
        ext = tmp / "extension"
        # Chromium 145 has no Extensions.triggerAction. Restrict this disposable test
        # profile to the approved origin. The shipped extension only uses activeTab.
        manifest = ext / "manifest.json"
        config = json.loads(manifest.read_text())
        assert "host_permissions" not in config and "activeTab" in config["permissions"]
        config["host_permissions"] = ["https://z-operator-pilot-c9bh.onrender.com/*"]
        manifest.write_text(json.dumps(config))
        ctx = pw.chromium.launch_persistent_context(
            str(tmp / "profile"), headless=False,
            args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                  "--no-first-run"],
        )
        installed = False
        try:
            worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker")
            extension_id = worker.url.split("/")[2]
            setup.register(tmp, extension_id, vendor)
            installed = True
            page = ctx.pages[0]
            page.goto(TARGET, timeout=120000)
            page.get_by_label("Email address").wait_for(timeout=60000)
            assert page.url == TARGET
            popup = ctx.new_page()
            page.bring_to_front()
            popup.goto(f"chrome-extension://{extension_id}/popup.html")
            print("origin", popup.locator("#site").inner_text())
            popup.locator("#verify-ai").click()
            popup.locator("#verify-ai:enabled").wait_for(timeout=80000)
            print("verification", popup.locator("#ai-status").inner_text())
            assert "Verified locally" in popup.locator("#ai-status").inner_text()
            popup.locator("#plan").click()
            popup.locator("#plan:enabled").wait_for(timeout=80000)
            print("plan", popup.locator("#ai-status").inner_text())
            assert popup.locator("#reader input:checked").count() == 3
            popup.locator("#read").click(timeout=6000)
            popup.locator("#result").wait_for(timeout=8000)
            result = json.loads(popup.locator("#result").inner_text())
            assert result["origin"] == "https://z-operator-pilot-c9bh.onrender.com"
            assert result["title"] == page.title()
            assert "Sign in to Z-Operator" in result["headings"]
            assert any(link["url"].endswith("/auth/recovery") or link["url"].endswith("/auth/reset")
                       for link in result["links"])
            assert all("?" not in a["url"] and "#" not in a["url"] for a in result["links"])
            print("result", result)
            with popup.expect_download(timeout=10000) as download:
                popup.locator("#save").click()
            assert json.loads(download.value.path().read_text(encoding="utf-8")) == result
            print("PASS downloaded JSON equals the reviewed extraction")
        finally:
            if installed:
                setup.register(tmp, extension_id, vendor, remove=True)
            ctx.close()


if __name__ == "__main__":
    run()
