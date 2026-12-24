"""Real-PostgreSQL & Chromium R2 tests: Native Messaging framing, DPAPI keystore, installer, P05/P10 companion flow & unpacked MV3 load."""

from __future__ import annotations

import asyncio
import io
import json
import sys
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from z_operator.api.security import canonical_json_bytes
from z_operator.config import Settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.main import create_app

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from companion.host import NativeCompanionHost  # noqa: E402
from companion.installer import build_native_host_manifest, install_per_user_host, uninstall_per_user_host  # noqa: E402
from companion.keystore import CompanionIdentity, ProtectedKeyStore  # noqa: E402
from companion.protocol import MAX_NATIVE_FRAME_BYTES, NativeFramingError, encode_native_message, read_native_message  # noqa: E402

from test_b4_guarded_execution import _bootstrap_b4_workspace_with_approver  # noqa: E402


def test_r2_native_framing_dpapi_keystore_and_per_user_installer(tmp_path: Path) -> None:
    """Verify Chrome 32-bit LE framing, DPAPI/0600 keystore secret protection, and per-user manifest install/uninstall."""
    # 1. Native framing round-trip + oversized rejection
    encoded = encode_native_message({"type": "status", "ok": True})
    buf = io.BytesIO(encoded)
    assert read_native_message(buf) == {"type": "status", "ok": True}
    assert read_native_message(buf) is None

    with pytest.raises(NativeFramingError):
        encode_native_message({"blob": "x" * (MAX_NATIVE_FRAME_BYTES + 10)})

    # 2. Protected keystore encrypts secrets on Windows DPAPI and wipes cleanly
    ks_path = tmp_path / "companion-identity.dpapi.json"
    ks = ProtectedKeyStore(ks_path)
    ident = CompanionIdentity(
        api_base_url="http://127.0.0.1:8000",
        workspace_id=str(uuid4()),
        device_id=str(uuid4()),
        fingerprint="ABCDEF1234567890",
        private_key_hex="01" * 32,
        public_key="ed25519:" + "02" * 32,
        device_token="zod_secret_token_never_plaintext",
        last_sent_seq=3,
    )
    ks.save(ident)
    raw_disk = ks_path.read_text(encoding="utf-8")
    if sys.platform == "win32":
        assert "zod_secret_token_never_plaintext" not in raw_disk
    loaded = ks.load()
    assert loaded == ident
    summary = ident.public_summary()
    assert "device_token" not in summary and "private_key_hex" not in summary
    ks.wipe()
    assert ks.load() is None

    # 3. Per-user manifest installer rejects bad extension IDs and writes/removes strict allowlist manifest
    with pytest.raises(ValueError):
        build_native_host_manifest(extension_id="not-a-valid-id", executable_path=tmp_path / "host.cmd")

    ext_id = "abcdefghijklmnopabcdefghijklmnop"
    manifest_file = tmp_path / "com.z3connect.zoperator.companion.json"
    written = install_per_user_host(
        extension_id=ext_id,
        executable_path=tmp_path / "host.cmd",
        manifest_path=manifest_file,
        register_windows_hkcu=False,
    )
    parsed = json.loads(written.read_text(encoding="utf-8"))
    assert parsed["allowed_origins"] == [f"chrome-extension://{ext_id}/"]
    assert parsed["type"] == "stdio"
    assert uninstall_per_user_host(manifest_path=manifest_file, unregister_windows_hkcu=False) is True
    assert not manifest_file.exists()


def test_r2_p05_p10_native_companion_consented_recording_discovery_and_revoke(
    test_settings: Settings, db_registry: DatabaseRegistry, tmp_path: Path
) -> None:
    """End-to-end P05/P10 on real PostgreSQL: Ed25519 pair -> native host -> sanitized recording & discovery -> consent withdrawal -> revoke."""
    app = create_app(test_settings)
    owner, _, ws_id, csrf, _, _, _, site_id, _ = _bootstrap_b4_workspace_with_approver(
        app, db_registry, origin="http://127.0.0.1:4173", workflow_editor=True
    )
    base = f"/api/v1/workspaces/{ws_id}"

    with owner:
        # Pair companion device via real Ed25519 proof
        key = Ed25519PrivateKey.generate()
        pub_key = f"ed25519:{key.public_key().public_bytes_raw().hex()}"
        pr = owner.post(
            f"{base}/devices/pairings",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={"kind": "companion", "name": "R2 Native Host", "public_key": pub_key},
        )
        assert pr.status_code == 201
        pairing_id = str(pr.json()["pairing_id"])
        fingerprint = str(pr.json()["fingerprint"])
        assert (
            owner.post(
                f"{base}/devices/pairings/{pairing_id}/approve",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={},
            ).status_code
            == 200
        )
        proof = {"challenge": pr.json()["challenge"], "public_key": pub_key, "client_nonce": str(uuid4())}
        signed = canonical_json_bytes(
            {**proof, "purpose": "zoperator-runner-pairing-v1", "workspace_id": ws_id, "pairing_id": pairing_id}
        )
        ex = owner.post(
            f"{base}/devices/pairings/{pairing_id}/exchange",
            json={**proof, "signature": f"ed25519sig:{key.sign(signed).hex()}"},
        )
        assert ex.status_code == 200
        device_id = str(ex.json()["device_id"])
        device_token = str(ex.json()["token"])

        ks = ProtectedKeyStore(tmp_path / "r2-companion.dpapi.json")
        ks.save(
            CompanionIdentity(
                api_base_url="http://127.0.0.1:8000",
                workspace_id=ws_id,
                device_id=device_id,
                fingerprint=fingerprint,
                private_key_hex=key.private_bytes_raw().hex(),
                public_key=pub_key,
                device_token=device_token,
                last_sent_seq=0,
            )
        )

        def _post_to_api(url: str, headers: dict[str, str], body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
            path = url.replace("http://127.0.0.1:8000", "")
            r = owner.post(path, headers=headers, json=body)
            return r.status_code, r.json() if r.content else {}

        host = NativeCompanionHost(ks, http_post=_post_to_api)
        st = host.handle_request({"type": "status"})
        assert st["ok"] is True and st["paired"] is True and st["fingerprint"] == fingerprint
        assert "device_token" not in st

        # Attach active tab
        att = host.handle_request({"type": "tab.attach", "tab_id": 7, "origin": "http://127.0.0.1:4173"})
        assert att["ok"] is True

        # Opt-in recording consent + start recording -> forward sanitized event through native host -> persisted in PG
        rec_consent = owner.post(
            f"{base}/consents",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={"kind": "recording", "decision": "grant", "scope": {"site_ids": [site_id]}},
        )
        assert rec_consent.status_code == 201
        rec = owner.post(
            f"{base}/recordings",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={"name": "R2 MV3 Recording", "site_id": site_id, "device_id": device_id, "consent_id": rec_consent.json()["id"]},
        )
        assert rec.status_code == 201
        rec_id = str(rec.json()["id"])

        # Secret/raw-value event MUST be rejected locally by native host
        bad_ev = host.handle_request(
            {
                "type": "recording.event",
                "recording_id": rec_id,
                "seq": 1,
                "origin": "http://127.0.0.1:4173",
                "event": {"action_kind": "type", "target": {"label": "Password"}, "value_placeholder": "{{pwd}}"},
            }
        )
        assert bad_ev["ok"] is False and bad_ev["code"] == "SECRET_FIELD_EXCLUDED"

        # Valid sanitized event forwarded via RunnerEnvelope -> persisted in zo.recording_events
        good_ev = host.handle_request(
            {
                "type": "recording.event",
                "recording_id": rec_id,
                "seq": 1,
                "origin": "http://127.0.0.1:4173",
                "event": {"action_kind": "click", "target": {"role": "button", "label": "Pending Enquiries", "path": "/"}},
            }
        )
        assert good_ev["ok"] is True, good_ev
        events = owner.get(f"{base}/recordings/{rec_id}/events").json()["items"]
        assert len(events) == 1 and events[0]["action_kind"] == "click"

        # Opt-in discovery consent -> 3 repeated signals via native host -> candidate generated; withdrawal blocks 4th (403)
        disc_consent = owner.post(
            f"{base}/consents",
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
            json={"kind": "discovery", "decision": "grant", "scope": {"site_ids": [site_id]}},
        )
        assert disc_consent.status_code == 201
        disc_cid = str(disc_consent.json()["id"])
        for _ in range(3):
            sig_res = host.handle_request(
                {
                    "type": "discovery.signal",
                    "site_id": site_id,
                    "consent_id": disc_cid,
                    "signal": {"pattern_key": "crm_pending_export", "summary": "Export pending CRM enquiries"},
                }
            )
            assert sig_res["ok"] is True, sig_res

        cands = owner.get(f"{base}/discovery/candidates").json()["items"]
        assert len(cands) >= 1

        # Withdraw discovery consent -> next signal blocked (403)
        assert (
            owner.post(
                f"{base}/consents",
                headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())},
                json={"kind": "discovery", "decision": "withdraw", "scope": {}},
            ).status_code
            == 201
        )
        blocked_sig = host.handle_request(
            {
                "type": "discovery.signal",
                "site_id": site_id,
                "consent_id": disc_cid,
                "signal": {"pattern_key": "crm_pending_export", "summary": "Should be blocked"},
            }
        )
        assert blocked_sig["ok"] is False and blocked_sig["status"] == 403

        # Revoke via native host -> local keystore wiped
        rev_res = host.handle_request({"type": "device.revoke"})
        assert rev_res["ok"] is True and ks.load() is None
        assert host.handle_request({"type": "status"})["paired"] is False


def test_r2_unpacked_mv3_extension_loads_in_chromium(tmp_path: Path) -> None:
    """Verify real Chromium loads apps/extension unpacked MV3 manifest, starts service worker, and renders popup.html."""
    playwright_async = pytest.importorskip("playwright.async_api")
    ext_dir = REPO_ROOT / "apps" / "extension"
    user_data_dir = tmp_path / "chromium-mv3-profile"

    async def _load_ext() -> tuple[str, str]:
        async with playwright_async.async_playwright() as p:
            context = await p.chromium.launch_persistent_context(
                str(user_data_dir),
                headless=False,
                args=[
                    f"--disable-extensions-except={ext_dir}",
                    f"--load-extension={ext_dir}",
                    "--no-first-run",
                ],
            )
            try:
                workers = context.service_workers
                if not workers:
                    sw = await context.wait_for_event("serviceworker", timeout=10000)
                else:
                    sw = workers[0]
                ext_id = sw.url.split("/")[2]
                page = await context.new_page()
                await page.goto(f"chrome-extension://{ext_id}/popup.html", wait_until="domcontentloaded")
                title = await page.locator("h1").inner_text()
                return ext_id, title
            finally:
                await context.close()

    ext_id, title = asyncio.run(_load_ext())
    assert len(ext_id) == 32
    assert "Z-Operator Companion" in title
