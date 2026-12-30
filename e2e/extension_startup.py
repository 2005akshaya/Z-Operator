"""Open the packaged popup across fresh and repeated launches in a disposable profile."""
import json
import tempfile
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import BrowserContext, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def installed_extension_id(ctx: BrowserContext) -> str:
    """Find the installed extension even if the MV3 worker is asleep."""
    tab = ctx.new_page()
    try:
        tab.goto("chrome://extensions")
        item = tab.locator("extensions-item").filter(has_text="Z-Operator Local Companion")
        item.wait_for(state="attached", timeout=30000)
        identifier = item.get_attribute("id")
        assert identifier and item.evaluate("item => item.data.state") == "ENABLED"
        return identifier
    finally:
        tab.close()


def main() -> None:
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        root = Path(folder)
        with ZipFile(ROOT / "dist/z-operator-reader.zip") as archive:
            archive.extractall(root)
        ext = root / "extension"
        manifest = json.loads((ext / "manifest.json").read_text(encoding="utf-8"))
        assert not manifest.get("host_permissions")
        for headless in (False, True):
            previous = None
            for attempt in range(3):
                ctx = pw.chromium.launch_persistent_context(
                    str(root / f"profile-{headless}"), headless=headless, channel="chromium",
                    args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}", "--no-first-run"],
                )
                try:
                    page = ctx.pages[0]
                    identifier = installed_extension_id(ctx)
                    assert identifier and (previous is None or identifier == previous)
                    previous = identifier
                    page.goto(f"chrome-extension://{identifier}/popup.html")
                    # This profile deliberately has no companion registration.
                    badge = page.locator("#host-badge")
                    expect(badge).to_have_text("Companion unavailable", timeout=15000)
                    page.locator("#retry-status").click()
                    expect(badge).to_have_text("Companion unavailable", timeout=15000)
                    expect(page.locator("#ws-id")).to_have_text("Not paired")
                    print("PASS popup", "headless" if headless else "headed", attempt + 1, flush=True)
                finally:
                    ctx.close()


if __name__ == "__main__":
    main()
