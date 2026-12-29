"""Build the downloadable, source-only companion package from an explicit allowlist."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def build(root: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "w", ZIP_DEFLATED) as bundle:
        for name in ("manifest.json", "background.js", "content.js", "popup.html", "popup.js",
                     "popup.css", "reader.js", "sanitizer.js", "tasks.js", "task_worker.js"):
            bundle.write(root / "apps" / "extension" / name, "extension/" + name)
        for name in ("__init__.py", "host.py", "keystore.py", "protocol.py", "pairing.py"):
            bundle.write(root / "companion" / name, "companion/" + name)
        bundle.writestr("device.cmd", '@echo off\r\n"%~dp0.pairing\\Scripts\\python.exe" -I -B "%~dp0device.py"\r\n')
        bundle.writestr("device.py", """import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from companion.host import run_stdio_loop
sys.exit(run_stdio_loop())
""")
        for name in ("device_planner.py", "setup_planner.py", "form_task.py", "form_transport.py", "task_plan.py"):
            bundle.write(root / "companion" / name, name)
        bundle.writestr("planner.cmd", r"""@echo off
if exist "%~dp0.runtime\Scripts\python.exe" (
  "%~dp0.runtime\Scripts\python.exe" -I -B "%~dp0device_planner.py"
) else (
  py -3 -I -B "%~dp0device_planner.py"
)
""".replace("\n", "\r\n"))
        bundle.writestr("install-browser.cmd", r"""@echo off
cd /d "%~dp0"
py -3.12 -I -m venv .runtime || goto failed
.runtime\Scripts\python.exe -I -m pip install playwright==1.58.0 || goto failed
.runtime\Scripts\python.exe -I -m playwright install chromium || goto failed
echo Browser installed.
pause
exit /b 0
:failed
echo Browser installation failed. Check Python 3.12 and network access.
pause
exit /b 1
""".replace("\n", "\r\n"))
        bundle.writestr("setup.cmd", r"""@echo off
cd /d "%~dp0" || exit /b 1
py -3.12 -I -m venv .pairing || goto failed
.pairing\Scripts\python.exe -I -m pip install --only-binary=:all: cryptography==44.0.3 || goto failed
.pairing\Scripts\python.exe -I -B setup_planner.py || goto failed
pause
exit /b 0
:failed
echo Setup did not finish. Check Python 3.12, the extension ID and any previous installation.
pause
exit /b 1
""".replace("\n", "\r\n"))
        bundle.writestr("remove.cmd", '@echo off\r\npy -3 -I -B "%~dp0setup_planner.py" --remove\r\npause\r\n')
        version = json.loads((root / "apps/extension/manifest.json").read_text(encoding="utf-8"))["version"]
        bundle.writestr("README.txt", f"""Z-Operator local companion {version}
Use the extension and native scripts from the same ZIP. Draft steps uses a structured local parser.
If updating an existing installation, close any active tasks first and reload the extension after updating.
1. Extract this folder to a permanent location. Use Chrome or Edge on desktop.
2. Open chrome://extensions or edge://extensions. Enable developer mode and select Load unpacked.
   Select the extension folder. Pin the extension and open an authorized HTTPS page.
3. Open the extension. Check the displayed origin. Choose fields and click Read selected fields.
   Review the local preview before saving JSON. Up to 50 headings and 100 HTTPS links are included.
   Page text can contain sensitive information. URL queries and fragments are omitted.
   Never enter secrets. The reader cannot follow links, submit forms or schedule background runs.
4. Use the extension ID under Companion setup for setup.cmd. Reading selected fields
   works without installing the companion.
5. To uninstall run remove.cmd with the same browser and ID before removing the extension.
   For workspace pairing run setup.cmd with your browser and extension ID. This installs the
   Windows pairing runtime. Open Connections on the Z-Operator pilot, click Pair new device,
   then Pair workspace in the extension. Compare the fingerprint before approving on the site.
   Reopen the extension and click Finish pairing. Check status after reopening the browser.
   To disconnect, revoke in Connections first, then forget locally. Sessions last 24 hours.
6. Personal form tasks on Windows require Python 3.12. Run install-browser.cmd (downloads Playwright
   and Chromium) and setup.cmd once. Open the authorized site and the popup.
   For example, on a page with a Feedback link, use "Open Feedback. Set Topic to Design. Expect
   Feedback received." The popup looks for one matching same-site link on a simple HTTPS page.
   Without a link or paths the form is assumed to be on the current page. Longer routes need paths.
   Check detected paths before starting. Review matched labels and values before approval.
   Use non-sensitive values only. A fresh isolated Chromium starts for each run.
   Draft steps accepts this format locally
   Start at / and follow /feedback. Set Topic to Design. Expect Feedback received.
   Check paths, labels and values before proceeding. Only trusted sites should run scripts.
   For dynamic fields enable same-site scripts. Only inline and same-origin simple .js paths load.
   For sign-in enter the login path separately. Use a simple HTML login that posts to the same
   path without redirects or scripts. The local companion forwards the form to that site over TLS.
   It keeps session cookies in memory for that run. Do not put credentials in the task fields.
   Check the login result in Chromium and resume from the popup within three minutes.
   OAuth, MFA flows, third-party scripts, fetch/XHR apps and sensitive submissions are unsupported.
   Keep Chrome/Edge running. Reopen the popup within two minutes to approve or cancel the exact POST.
   Only a direct HTML response containing the expected heading confirms success. If unknown, inspect
   the site manually. No retries. This feature does not run workspace jobs or use a signed-in profile.
""")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    build(root, root / "dist" / "z-operator-reader.zip")
