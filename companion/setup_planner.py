"""Per-user registration for planning and reviewed personal form tasks."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

HOST = "com.z3connect.zoperator.planner"
DEVICE_HOST = "com.z3connect.zoperator.companion"


def register(folder: Path, extension_id: str, vendor: str, *, remove: bool = False, device: bool = False) -> None:
    import winreg

    if vendor not in ("Google\\Chrome", "Microsoft\\Edge") or not re.fullmatch("[a-p]{32}", extension_id):
        raise ValueError("Check your browser and the 32-letter extension ID.")
    host = DEVICE_HOST if device else HOST
    key = rf"Software\{vendor}\NativeMessagingHosts\{host}"
    manifest = folder / (host + "." + extension_id + ".json")
    launcher = folder / ("device.cmd" if device else "planner.cmd")
    if not launcher.is_file() or not (folder / ("companion/host.py" if device else "device_planner.py")).is_file():
        raise ValueError("Extract all files first.")
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as current:
            if winreg.QueryValueEx(current, "")[0] != str(manifest):
                raise ValueError("A different installation is registered. Remove it from its original folder first.")
    except FileNotFoundError:
        if remove:
            return
    if remove:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key)
        return
    manifest.write_text(json.dumps({
        "name": host, "description": "Z-Operator Windows companion", "type": "stdio",
        "path": str(launcher), "allowed_origins": ["chrome-extension://" + extension_id + "/"],
    }), encoding="utf-8")
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as handle:
        winreg.SetValueEx(handle, "", 0, winreg.REG_SZ, str(manifest))


if __name__ == "__main__":
    try:
        browser = {"1": "Google\\Chrome", "2": "Microsoft\\Edge"}[input("1 Chrome or 2 Edge? ").strip()]
        identifier = input("Extension ID from Companion setup? ").strip()
        for device in (False, True):
            register(Path(__file__).resolve().parent, identifier, browser, remove="--remove" in sys.argv, device=device)
        print("Done. Reopen the extension.")
    except (ValueError, OSError, KeyError) as error:
        sys.exit(str(error))
