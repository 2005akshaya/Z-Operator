"""Build the downloadable, source-only companion package from an explicit allowlist."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def build(root: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "w", ZIP_DEFLATED) as bundle:
        for name in ("manifest.json", "background.js", "content.js", "popup.html", "popup.js",
                     "popup.css", "reader.js", "sanitizer.js"):
            bundle.write(root / "apps" / "extension" / name, "extension/" + name)
        for name in ("device_planner.py", "setup_planner.py"):
            bundle.write(root / "companion" / name, name)
        bundle.writestr("planner.cmd", '@echo off\r\npy -3 -I -B "%~dp0device_planner.py"\r\n')
        for name, flag in (("setup", ""), ("remove", " --remove")):
            bundle.writestr(name + ".cmd", '@echo off\r\npy -3 -I -B "%~dp0setup_planner.py"' + flag + '\r\npause\r\n')
        bundle.writestr("README.txt", """Z-Operator page reader 0.2
1. Extract this folder to a permanent location. Use Chrome or Edge on desktop.
2. Open chrome://extensions or edge://extensions. Enable developer mode and select Load unpacked.
   Select the extension folder. Pin the extension and open an authorized HTTPS page.
3. Open the extension. Check the displayed origin. Choose fields and click Read selected fields.
   Review the local preview before saving JSON. Up to 50 headings and 100 HTTPS links are included.
   Page text can contain sensitive information. URL queries and fragments are omitted.
   Never enter secrets. The reader cannot follow links, submit forms or schedule background runs.
4. Optional Windows AI requires Python 3.12 with the py launcher, Ollama running and qwen2.5:1.5b
   installed locally. Run setup.cmd once. Choose the browser and enter the extension ID shown in
   Local AI setup. Use Verify Ollama, type your goal, select Plan with AI and review the proposed fields.
   Keep the popup open. The model receives the typed goal only. No page contents go to the model.
5. To uninstall run remove.cmd with the same browser and ID before removing the extension.
   This package does not pair an account or install the separate recording and device-pairing host.
""")


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    build(root, root / "dist" / "z-operator-reader.zip")
