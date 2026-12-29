"""Opt-in Windows rehearsal for the real Chrome Native Messaging launcher."""
from __future__ import annotations

import asyncio
import os
import shutil
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from z_operator.api.security import canonical_json_bytes
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(sys.platform != "win32" or os.getenv("ZO_D1_NATIVE_SMOKE") != "true", reason="opt-in Windows HKCU rehearsal")
def test_native_browser_pair_status_and_revocation(
    test_settings: Settings, db_registry: DatabaseRegistry, tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    import winreg

    from companion import installer
    from companion.installer import install_per_user_host, uninstall_per_user_host
    from companion.keystore import CompanionIdentity, ProtectedKeyStore

    from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver

    playwright = pytest.importorskip("playwright.async_api")
    # Use a unique registration and a disposable extension copy. Never replace a paired host.
    original = installer.HOST_NAME
    test_host = f"{original}.qa_{uuid4().hex}"
    monkeypatch.setattr(installer, "HOST_NAME", test_host)
    ext_dir = tmp_path / "extension"
    shutil.copytree(ROOT / "apps" / "extension", ext_dir)
    for script in ("background.js", "popup.js"):
        path = ext_dir / script
        source = path.read_text(encoding="utf-8")
        assert f"'{original}'" in source
        path.write_text(source.replace(original, test_host), encoding="utf-8")
    keys = [rf"Software\{vendor}\NativeMessagingHosts\{test_host}" for vendor in (r"Google\Chrome", r"Microsoft\Edge")]
    for name in keys:
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, name):
                pytest.skip("Existing host registration belongs to another checkout. Use an isolated Windows user.")
        except FileNotFoundError:
            pass

    app = create_app(test_settings)
    owner, _, ws_id, csrf, _, _, _, _, _ = _bootstrap_b4_workspace_with_approver(app, db_registry)
    store_path = tmp_path / "d1-companion.dpapi.json"
    monkeypatch.setenv("ZO_NATIVE_KEYSTORE_PATH", str(store_path))
    key_store = ProtectedKeyStore(store_path)
    manifest = tmp_path / "native-host.json"
    base = f"/api/v1/workspaces/{ws_id}"

    def headers() -> dict[str, str]:
        return {"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())}

    with owner:
        key = Ed25519PrivateKey.generate()
        pk = f"ed25519:{key.public_key().public_bytes_raw().hex()}"
        requested = owner.post(f"{base}/devices/pairings", headers=headers(), json={
            "kind": "companion", "name": "D1 isolated native smoke", "public_key": pk,
        })
        assert requested.status_code == 201
        data = requested.json()
        pairing = data["pairing_id"]
        assert owner.post(f"{base}/devices/pairings/{pairing}/approve", headers=headers(), json={}).status_code == 200
        proof = {"challenge": data["challenge"], "public_key": pk, "client_nonce": str(uuid4())}
        signed = canonical_json_bytes({**proof, "purpose": "zoperator-runner-pairing-v1", "workspace_id": ws_id, "pairing_id": pairing})
        exchanged = owner.post(f"{base}/devices/pairings/{pairing}/exchange", json={**proof, "signature": f"ed25519sig:{key.sign(signed).hex()}"})
        assert exchanged.status_code == 200
        token = exchanged.json()
        key_store.save(CompanionIdentity(
            api_base_url="http://127.0.0.1:18000", workspace_id=ws_id, device_id=token["device_id"],
            fingerprint=data["fingerprint"], private_key_hex=key.private_bytes_raw().hex(), public_key=pk, device_token=token["token"],
        ))

        async def browser_run() -> None:
            async with playwright.async_playwright() as p:
                context = await p.chromium.launch_persistent_context(
                    str(tmp_path / "profile"), headless=False,
                    args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}", "--no-first-run"],
                )
                try:
                    workers = context.service_workers
                    worker = workers[0] if workers else await context.wait_for_event("serviceworker", timeout=45000)
                    extension_id = worker.url.split("/")[2]
                    install_per_user_host(extension_id=extension_id, executable_path=ROOT / "companion" / "launch-local.cmd",
                                          manifest_path=manifest)
                    page = await context.new_page()
                    await page.goto(f"chrome-extension://{extension_id}/popup.html")
                    try:
                        await playwright.expect(page.locator("#host-badge")).to_have_text("Companion connected", timeout=10000)
                    except AssertionError as exc:
                        raise AssertionError(await page.locator("#status-msg").inner_text()) from exc
                    await page.get_by_text("Workspace pairing and recording", exact=True).click()
                    await playwright.expect(page.locator("#dev-id")).to_be_visible()
                    await playwright.expect(page.locator("#dev-id")).to_have_text(data["fingerprint"])
                    revoked = await asyncio.to_thread(owner.delete, f"{base}/devices/{token['device_id']}", headers=headers())
                    assert revoked.status_code == 204
                    await page.locator("#btn-revoke").click()
                    await playwright.expect(page.locator("#ws-id")).to_have_text("Not paired")
                    assert key_store.load() is None
                finally:
                    await context.close()

        try:
            asyncio.run(browser_run())
        finally:
            if manifest.exists():
                uninstall_per_user_host(manifest_path=manifest)
        for name in keys:
            with pytest.raises(FileNotFoundError), winreg.OpenKey(winreg.HKEY_CURRENT_USER, name):
                pass
        assert owner.get(f"{base}/runner/messages", headers={"Authorization": f"Bearer {token['token']}"}).status_code == 401
