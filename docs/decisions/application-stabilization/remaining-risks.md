# Z-Operator — Remaining Risks, Architectural Boundaries & Limitations

**Branch:** `fix/full-application-stabilization`
**Status:** Post-stabilization honest capability and risk disclosure

---

## 1. Unresolved Release Blockers

- **None (`0` Critical / `0` High unresolved defects)** for local HTTP operation. All 23 defects identified across the baseline QA audit (`4f05409`) and full-stack verification (`AUTH-01..07`, `PERF-01..05`, `B1..B8`, `R1-01`, `TEST-01..05`) have been resolved and covered by automated regression tests.

---

## 2. Documented Architectural & Free-Only Capability Boundaries (Intentional, Non-Defects)

1. **Immutable Zero-Paid-Spend Policy (`free_only = true`):**
   - Paid LLM/voice/vision providers and paid cloud browser tiers remain disabled and fail-closed (`403` on any attempt to disable `free_only`).
   - Live external LLM/STT providers (`zo_allow_live_providers = false` by default) and cloud browser runners (`zo_allow_cloud_runner = false` by default) remain opt-in behind free-tier provider configuration (`Ollama` local models or free-tier keys enrolled via local keyring/vault). When unconfigured, endpoints return explicit `PROVIDER_UNAVAILABLE` / `blocked` states rather than fabricating outputs.
2. **Real-Time Live Browser Video Streaming vs. Redacted Observation/Evidence (`F05`, `B7`):**
   - Continuous WebRTC/MJPEG browser video streaming is not enabled on the local 8 GB pilot plane. `LiveRunPage` now strictly distinguishes DOM observation metadata (`POST /sessions/{id}/capture`) from retrievable redacted image frames (`GET /sessions/{id}/frame`) and displays an explicit unavailable notice when no frame artifact exists.
3. **Outbound Email & Webhook Notification Channels (`F19`, `AUTH-06`):**
   - When `ZO_SMTP_HOST` is not configured in `backend/.env`, account verification and password recovery operate in privacy-preserving local mode (`202 Accepted` without claiming an email was transmitted), and external notification channels (`email`, `webhook`) return `403 CHANNEL_UNAVAILABLE` rather than pretending alerts were delivered. In-app notifications (`in_app`) are fully active.
4. **Phase 3 Skill & Correction Reversion Scope (`F21`, `F27`):**
   - Skills enforce tested-only version approval and corrections require explicit consent and review. Historical runs retain immutable version references; editing or disabling a skill/workflow creates or gates future runs without mutating historical run records.
5. **ROI Net Savings Without Infrastructure Cost Inputs (`F30`):**
   - `AnalyticsPage` computes gross saved hours and gross labour value strictly from user-entered manual baselines (`BaselinesPage`) and completed runs, while keeping net savings explicitly labeled unavailable when external cost inputs are absent.

---

## 3. Host Hardware & Environment Risks

1. **8 GB Physical RAM Concurrency Ceiling (`P01`):**
   - The host machine has `7.73 GB` total physical RAM and runs unrelated Docker containers concurrently. Running multiple Playwright Chromium instances simultaneously can cause Windows memory pressure and Defender scan spikes. Keep `workspace_settings.max_runs = 1` and run automated test suites sequentially (`--maxWorkers=1`).
2. **Port Conflicts on `:5432`, `:8000`, and `:5173`:**
   - Unrelated local services on the developer workstation may bind `:5432`, `:8000`, or `:5173`. `z_operator.config.Settings` and `scripts/local/start-local.ps1` now support `ZO_PG_PORT_OVERRIDE` (`-PgPortOverride 55432`) and custom `-ApiPort` / `-WebPort` flags so Z-Operator runs cleanly without stopping other containers or editing `backend/.env`.
3. **Offline Font Stylesheet Resolution in Air-Gapped Sandboxes:**
   - `index.html` references Google Fonts (`Inter` / `JetBrains Mono`) with system sans/mono CSS fallbacks. In air-gapped or offline environments, browsers log a benign `ERR_NAME_NOT_RESOLVED` for the external font CSS and fall back cleanly to system fonts with zero layout overflow.

---

## 4. Opt-In Test Not Executed Automatically

- **`backend/tests/test_d1_native_pilot.py` (`1` skipped in standard `pytest`):**
  - Gated behind `ZO_D1_NATIVE_SMOKE=true` because it registers and removes a real per-user Windows registry key under `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.z3connect.z_operator.companion`. Per Section 16, host-mutating opt-in tests were not forced during automated regression runs; the exact verified command is documented in `local-run-guide.md` §6.

---

## 5. Production Deployment Gate (Out of Current Local Scope)

- This engagement authorizes **local HTTP verification and stabilization only**. Public internet or multi-tenant cloud production deployment remains gated on `D2`/`D3` TLS termination (`ZO_ENV=production`, `ZO_COOKIE_SECURE=true`, single exact `https://` `ZO_ALLOWED_ORIGINS`), dedicated >8 GB host capacity, and owner sign-off.
