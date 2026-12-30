"""Packaged reader in a disposable browser, with no planner host. Use --fixture for offline testing."""
import json
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import sync_playwright
from extension_startup import installed_extension_id

ROOT = Path(__file__).resolve().parents[1]
PILOT = "https://z-operator-pilot-c9bh.onrender.com"


def run(*, fixture: bool = False) -> None:
    origin = "https://reader.example.test" if fixture else PILOT
    target = origin + "/auth/login"
    with tempfile.TemporaryDirectory() as td, sync_playwright() as pw:
        tmp = Path(td)
        with ZipFile(ROOT / "dist/z-operator-reader.zip") as pkg:
            pkg.extractall(tmp)
        ext = tmp / "extension"
        # Chromium 145 has no Extensions.triggerAction. Restrict this disposable test
        # profile to the approved origin. The shipped extension only uses activeTab.
        manifest = ext / "manifest.json"
        config = json.loads(manifest.read_text())
        assert "host_permissions" not in config and "activeTab" in config["permissions"]
        config["host_permissions"] = [origin + "/*"]
        manifest.write_text(json.dumps(config))
        ctx = pw.chromium.launch_persistent_context(
            str(tmp / "profile"), headless=False,
            args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                  "--no-first-run"],
        )
        try:
            extension_id = installed_extension_id(ctx)
            page = ctx.pages[0]
            if fixture:
                page.route("**/*", lambda route: route.fulfill(content_type="text/html", body="""
                    <title>Reader fixture</title><h1>Sign in to Z-Operator</h1>
                    <form><h2>Private</h2><label>Email address<input value="private@example.test"></label></form>
                    <a href="/auth/recovery?example=1#sample">Recover</a>
                """))
            response = page.goto(target, timeout=120000)
            assert response and response.ok, f"Login page HTTP {response.status if response else 'unavailable'}"
            page.get_by_label("Email address").wait_for(timeout=60000)
            assert page.url == target
            popup = ctx.new_page()
            page.bring_to_front()
            popup.goto(f"chrome-extension://{extension_id}/popup.html")
            print("origin", popup.locator("#site").inner_text())
            assert popup.locator("#verify-ai, #plan").count() == 0
            assert popup.locator("#reader input:checked").count() == 3
            popup.locator("#read").click(timeout=6000)
            popup.locator("#result").wait_for(timeout=8000)
            result = json.loads(popup.locator("#result").inner_text())
            assert result["origin"] == origin
            if fixture:
                assert result["headings"] == ["Sign in to Z-Operator"]
                assert "private" not in json.dumps(result).lower()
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
            popup.locator('#reader input[value="links"]').uncheck()
            popup.locator("#read").click()
            popup.locator("#result").wait_for(timeout=8000)
            assert json.loads(popup.locator("#result").inner_text()) == {k: v for k, v in result.items() if k != "links"}
            print("PASS manual field selection")
            attached = popup.evaluate("chrome.runtime.sendMessage({type:'popup.attach_active_tab'})")
            assert attached["ok"] and attached["state"]["attachedOrigin"] == origin
            page.route("https://other.example.test/**", lambda route: route.fulfill(
                content_type="text/html", body="<h1>Different origin</h1>"))
            page.goto("https://other.example.test/")
            popup.wait_for_function("""async () => {
                const {zoperator_r2_state_v1: state} = await chrome.storage.session.get('zoperator_r2_state_v1');
                return state.attachedTabId === null && state.attachedOrigin === null;
            }""", timeout=6000)
            print("PASS detached after origin change")
        finally:
            ctx.close()


if __name__ == "__main__":
    run(fixture="--fixture" in sys.argv)
