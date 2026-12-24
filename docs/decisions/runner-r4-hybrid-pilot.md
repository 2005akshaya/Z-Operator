# Z-Operator — Phase 7 R4: Hybrid Browser Pilot, Capability Discovery, Quotas & Auth Handoff

**Milestone:** R4 (`codex/runner-r4-hybrid-pilot`, base R3 commit `015626e`)  
**Authority:** Document 11 §1 & §4, Document 05, Document 04  
**Date:** 24 December 2026  
**REST Contract Impact:** `0` new REST routes (`203/203` preserved; cloud session gating, quota checks, and auth handoff wired through existing `POST /runs/{run_id}/sessions`, `POST /sessions/{session_id}/auth-handoff`, and `POST /sessions/{session_id}/release`)

---

## 1. Implemented Components

1. **Gated Cloud Runner Configuration (`backend/z_operator/config.py`):**
   - Added fail-closed settings (disabled by default in normal HTTP operation): `zo_allow_cloud_runner=False`, `zo_cloud_browser_provider="none" | "ephemeral_local_parity" | "cloudflare_browser_run"`, `zo_cloud_max_concurrent_sessions=2`, `zo_cloudflare_account_id`, and `zo_cloudflare_api_token`.
   - `zo_free_only=True` remains immutable.

2. **Capability Discovery, Local-vs-Cloud Routing, Quotas & Isolated Ephemeral Chromium Parity (`backend/z_operator/application/runner_hybrid.py`):**
   - `discover_cloud_capabilities(settings)`: reports actual tested capabilities only. Default config (`CLOUD_RUNNER_DISABLED`) and unconfigured Cloudflare Browser Run (`CLOUDFLARE_ACCOUNT_UNCONFIGURED`) both report `supported=False`, `live_view=False`, `takeover=False`, `interactive_auth=False`. Even when Cloudflare credentials are supplied, headless Browser Rendering never falsely claims `live_view` or `takeover`.
   - `select_execution_plane(...)`:
     - Keeps `confidential` and `restricted` data strictly local-only (`403 POLICY_DENIED` on explicit cloud request; routes to `local` in `auto` mode).
     - Rejects unconfigured/disabled cloud requests with `403 REMOTE_BROWSER_GATED`.
     - Rejects unsupported `live_view` or `takeover` requests on cloud with `409 CAPABILITY_UNSUPPORTED`.
     - Enforces concurrent cloud session quotas (`429 CLOUD_QUOTA_EXCEEDED`).
   - `run_ephemeral_remote_observation(...)`:
     - Launches a completely separate, ephemeral Playwright Chromium incognito context (`browser.new_context(accept_downloads=False)`) with zero local profile, cookie, or `localStorage` transfer and automatic teardown.
     - Enforces strict origin/egress allowlisting via `context.route("**/*", ...)` — blocks unallowlisted origins and private/metadata IPs (`169.254.169.254`) before network dispatch.
     - Detects login/auth walls (`data-auth-required="true"` or HTTP `401`/`403`) and raises `RemoteAuthHandoffRequired` when `interactive_auth` is unsupported rather than exporting local credentials.

3. **Session Route Integration (`backend/z_operator/api/routes/sessions_forms.py`):**
   - Wired `select_execution_plane(...)` and live `zo.browser_sessions` cloud concurrency counting into `POST /api/v1/workspaces/{workspace_id}/runs/{run_id}/sessions`.

---

## 2. Executed Verification Results

All checks executed against real PostgreSQL 16.8 (`z_operator_test`, `FORCE RLS`, least-privilege `zo_api`/`zo_worker`), Playwright Chromium `145.0.7632.6`, and local loopback fixtures (`free_only=true`, zero external cloud spend or unapproved accounts):

| Check | Command | Result |
|---|---|---|
| Python lint | `.\.venv\Scripts\ruff.exe check z_operator tests ..\companion` | **Passed** (`0` errors) |
| Python static types | `.\.venv\Scripts\mypy.exe z_operator tests ..\companion` | **Passed** (`86` source files, `0` errors) |
| R4 Hybrid Pilot real-PG & Chromium suite | `.\.venv\Scripts\pytest.exe -v tests\test_r4_hybrid_pilot.py` | **2/2 passed** |
| B4 session/approval/recovery regression | `.\.venv\Scripts\pytest.exe -v tests\test_b4_guarded_execution.py -k "session or approval or recovery"` | **3/3 passed** |
| B7 OpenAPI 203/203 contract check | `.\.venv\Scripts\pytest.exe -v tests\test_b7_operational_completion.py -k "openapi"` | **1/1 passed** (`203/203`) |

### Specific R4 Assertions Verified (`tests/test_r4_hybrid_pilot.py`)
- Default settings (`zo_allow_cloud_runner=False`) and unconfigured `cloudflare_browser_run` honestly report `supported=False`, `live_view=False`, `takeover=False`.
- `confidential`/`restricted` data blocked from cloud (`403 POLICY_DENIED`) and routed to `local` in `auto` mode.
- Requesting unsupported `takeover` on cloud fails with `409 CAPABILITY_UNSUPPORTED`.
- Concurrent cloud session quota (`max_concurrent_sessions=1`) allows first `POST /runs/{id}/sessions` (`201`), blocks second (`429 CLOUD_QUOTA_EXCEEDED`), and re-allows after `POST /sessions/{id}/release`.
- **P06 two-independent-sessions isolation:** Local session populates cookie `zo_local_cookie` and `localStorage.zo_local_marker`; isolated ephemeral remote session observes `cookies=[]` and `local_storage={}` (zero leakage) and blocks `169.254.169.254` metadata SSRF probe.
- **Auth handoff:** Remote `/login-required` raises `RemoteAuthHandoffRequired`; `POST /sessions/{id}/auth-handoff` transitions the session to `status='manual'`, `owner_kind='human'` without exporting local credentials.
- **P15 local restart persistence:** Recreating the FastAPI app against real PostgreSQL preserves persisted cloud session state with `free_only=true`.

---

## 3. Honest Remaining External Gates

- **Live external Cloudflare Browser Run account (`P06` external cloud execution):** remains gated until an owner-verified zero-cost account and credentials are explicitly approved; live-view and interactive takeover on Cloudflare remain marked `False` (unsupported).
- **Hosted cloud deployment (`P15` cloud pilot):** remains gated to Phase 10 (`D2`) pending owner-verified free-tier accounts (Render/Supabase/Cloudflare) with zero billing activation.
- **Phase 8 (`I0–I4`), Phase 9 (`Q0–Q4`), and Phase 10 (`D0–D3`)** require separate explicit approval.
