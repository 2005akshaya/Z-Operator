"""Per-user Chrome/Edge Native Messaging Host installer & uninstaller (zero admin privileges)."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

HOST_NAME = "com.z3connect.zoperator.companion"
EXTENSION_ID_RE = re.compile(r"^[a-p]{32}$")


def validate_extension_id(extension_id: str) -> str:
    cleaned = extension_id.strip().lower()
    if not EXTENSION_ID_RE.match(cleaned):
        raise ValueError("Chrome MV3 extension_id must be exactly 32 lowercase characters in [a-p].")
    return cleaned


def build_native_host_manifest(
    *,
    extension_id: str,
    executable_path: Path,
) -> dict[str, Any]:
    """Generate a strict per-user Native Messaging host manifest allowlisted to one extension ID."""
    valid_id = validate_extension_id(extension_id)
    return {
        "name": HOST_NAME,
        "description": "Z-Operator Local Companion Native Messaging Host (per-user, zero shell bridge)",
        "path": str(executable_path.resolve()),
        "type": "stdio",
        "allowed_origins": [f"chrome-extension://{valid_id}/"],
    }


def default_manifest_path() -> Path:
    home = Path.home()
    if sys.platform == "win32":
        return home / "AppData" / "Local" / "z-operator" / "native-host" / f"{HOST_NAME}.json"
    if sys.platform == "darwin":
        return home / "Library" / "Application Support" / "Google" / "Chrome" / "NativeMessagingHosts" / f"{HOST_NAME}.json"
    return home / ".config" / "google-chrome" / "NativeMessagingHosts" / f"{HOST_NAME}.json"


def install_per_user_host(
    *,
    extension_id: str,
    executable_path: Path,
    manifest_path: Path | None = None,
    register_windows_hkcu: bool = True,
) -> Path:
    target = manifest_path or default_manifest_path()
    manifest = build_native_host_manifest(extension_id=extension_id, executable_path=executable_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    if sys.platform == "win32" and register_windows_hkcu:
        import winreg

        for subkey in (
            rf"Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}",
            rf"Software\Microsoft\Edge\NativeMessagingHosts\{HOST_NAME}",
        ):
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, subkey) as key:
                winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(target.resolve()))
    return target


def uninstall_per_user_host(*, manifest_path: Path | None = None, unregister_windows_hkcu: bool = True) -> bool:
    target = manifest_path or default_manifest_path()
    removed = False
    if target.exists():
        target.unlink()
        removed = True
    if sys.platform == "win32" and unregister_windows_hkcu:
        import winreg

        for subkey in (
            rf"Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}",
            rf"Software\Microsoft\Edge\NativeMessagingHosts\{HOST_NAME}",
        ):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, subkey)
                removed = True
            except FileNotFoundError:
                pass
    return removed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Install/uninstall per-user Z-Operator native messaging host")
    parser.add_argument("action", choices=["install", "uninstall", "dry-run"])
    parser.add_argument("--extension-id", help="32-char unpacked Chromium extension ID")
    parser.add_argument("--executable", help="Path to native host launcher (.cmd/.exe/script)")
    args = parser.parse_args(argv)

    if args.action == "uninstall":
        removed = uninstall_per_user_host()
        print(json.dumps({"ok": True, "uninstalled": removed}))
        return 0
    if not args.extension_id or not args.executable:
        parser.error("--extension-id and --executable are required for install/dry-run")
    manifest = build_native_host_manifest(extension_id=args.extension_id, executable_path=Path(args.executable))
    if args.action == "dry-run":
        print(json.dumps({"ok": True, "manifest": manifest, "target": str(default_manifest_path())}, indent=2))
        return 0
    written = install_per_user_host(extension_id=args.extension_id, executable_path=Path(args.executable))
    print(json.dumps({"ok": True, "installed_manifest": str(written)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
