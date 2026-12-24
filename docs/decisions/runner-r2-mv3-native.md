# R2 — MV3 Extension & Per-User Native Companion Host

**Milestone:** Phase 7 R2 (`codex/runner-r2-mv3-native`)  
**Scope:** Least-privilege unpacked Chromium MV3 extension (`apps/extension/`), per-user Native Messaging host (`companion/`), Windows DPAPI / POSIX `0600` protected keystore, hostile content-message rejection, and consent-gated `recording.event` + `discovery.signal` forwarding over Document 05 §6.3 `RunnerEnvelope`.

---

## 1. Security & Permission Boundaries

- **MV3 Manifest (`apps/extension/manifest.json`):**
  - `manifest_version: 3`, strictly minimal permissions: `["activeTab", "scripting", "nativeMessaging", "storage"]`.
  - Zero `<all_urls>`, `cookies`, `webRequest`, `history`, `tabs`, `debugger`, or permanent `content_scripts`.
  - `optional_host_permissions` restricted exclusively to loopback fixtures (`http://127.0.0.1/*`, `http://localhost/*`).
- **Hostile Content-Script & Secret Protection (`apps/extension/sanitizer.js`, `background.js`, `content.js`):**
  - Every message from a content script is validated against `sender.id === chrome.runtime.id`, `sender.tab.id === attachedTabId`, and exact `sender.origin === attachedOrigin`.
  - Tab closure (`chrome.tabs.onRemoved`) or origin navigation (`chrome.tabs.onUpdated`) immediately revokes tab attachment.
  - Secret fields (`password`, `token`, `otp`, `cvv`, `ssn`, `cookie`, `api_key`, etc.) and raw input values are excluded at both the extension sanitizer and the native companion host; only parameterized placeholders (`{{field_key}}`) are permitted.
  - Zero bearer tokens, signing keys, or cookies are stored in `chrome.storage`.
- **Native Companion Host (`companion/`):**
  - Chrome Native Messaging 32-bit little-endian length-prefixed JSON framing (`MAX_NATIVE_FRAME_BYTES = 64 KiB`), zero shell bridge.
  - Ed25519 private key and device bearer token are encrypted at rest via Windows DPAPI (`CryptProtectData` / `CryptUnprotectData`) on Windows (`0o600` on POSIX) and wiped cleanly on `device.revoke`.
  - Per-user installer (`python -m companion.installer install|uninstall|dry-run`) writes strictly to `HKCU` on Windows (`~/.config/google-chrome/NativeMessagingHosts` on Linux, `~/Library/Application Support/Google/Chrome/NativeMessagingHosts` on macOS) allowlisted to one exact 32-character extension ID (`chrome-extension://<id>/`).

---

## 2. Local Unpacked Installation Checklist (Windows)

1. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `E:\Zoperator\apps\extension`.
2. Copy the 32-character Extension ID shown by the browser.
3. Inspect the generated per-user native host manifest with zero system changes:
   ```powershell
   E:\Zoperator\backend\.venv\Scripts\python.exe -m companion.installer dry-run --extension-id <32-char-id> --executable E:\Zoperator\backend\.venv\Scripts\python.exe
   ```
4. Install per-user (`HKCU` only, no administrator rights required):
   ```powershell
   E:\Zoperator\backend\.venv\Scripts\python.exe -m companion.installer install --extension-id <32-char-id> --executable <path-to-launcher>
   ```
5. Uninstall cleanly:
   ```powershell
   E:\Zoperator\backend\.venv\Scripts\python.exe -m companion.installer uninstall
   ```

---

## 3. Verified R2 Evidence (P05 & P10)

- **MV3 Manifest & Hostile Content-Message Suite:** `node --test tests/extension/mv3_security.test.mjs` — **4/4 passed**.
- **Native Framing, Windows DPAPI Keystore, Per-User Installer, P05/P10 PostgreSQL Flow & Real Chromium Unpacked MV3 Load:** `pytest -v tests/test_r2_mv3_native.py` — **3/3 passed** (verified Chromium `145.0.7632.6` loads `apps/extension`, starts `background.js` service worker, and renders `popup.html`).
- **Remaining Gates:** R3 (live pause/stop/takeover/crash recovery) and R4 (optional isolated cloud runner) remain gated.
