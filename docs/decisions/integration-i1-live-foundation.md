# Z-Operator — Phase 8 I1: Live Foundation Integration

**Milestone:** I1 (`codex/integration-i1-live-foundation`, base I0 commit `500d450`)  
**Authority:** Document 12 §2–§3, Document 05 + v1.1 Amendments, Document 04  
**Date:** 24 December 2026  
**Stack Under Test:** Real React UI (`VITE_API_MODE=http` production build) -> Vite same-origin `/api` proxy -> Live FastAPI (`uvicorn`) -> Real Native PostgreSQL 16.8 (`z_operator_test`, `FORCE RLS`, `ZO_ALLOW_SYNTHETIC_ADAPTERS=false`, `ZO_FREE_ONLY=true`)

---

## 1. Implemented Changes

1. **Same-Origin Vite Proxy (`vite.config.ts`):**
   - Added `/api` reverse-proxy with WebSocket upgrade (`ws: true`, `changeOrigin: false`, target `VITE_API_PROXY_TARGET || http://127.0.0.1:8000`) to both `server.proxy` and `preview.proxy` per Document 12 §3.3.
   - Enables `HttpOnly` SameSite session cookies, strict `Origin` validation, and `/ws/events` without CORS relaxation or `localStorage` tokens.

2. **Live Foundation Playwright E2E Suite (`e2e/i1_live_foundation.e2e.mjs`):**
   - Spawns isolated live FastAPI (`ZO_ALLOW_SYNTHETIC_ADAPTERS=false`, `ZO_FREE_ONLY=true`, `ZO_ALLOWED_ORIGINS=http://127.0.0.1:<webPort>`) and `vite preview` in the same process lifecycle and executes real Playwright Chromium (`145.0.7632.6`) checks across two independent browser contexts (`Tenant A` and `Tenant B`).

---

## 2. Executed Verification Results

| Check | Command | Result |
|---|---|---|
| HTTP-mode production build | `$env:VITE_API_MODE='http'; npm run build` | **Passed** (`1.87s`) |
| I1 Live Foundation E2E (real UI + FastAPI + PG 16.8) | `node e2e\i1_live_foundation.e2e.mjs` | **8/8 checks passed** (`21s`) |
| Frontend TypeScript | `npm run typecheck` | **Passed** (`0` errors) |
| Frontend + Extension ESLint | `npm run eslint` | **Passed** (`0` errors) |
| Frontend Vitest regression | `npm test` | **Passed** (`6/6` files, `63/63` tests) |

### Specific Live Checks Verified (`e2e/i1_live_foundation.e2e.mjs`)
- `noFixtureFallback`: `/auth/login?fixture=1&scenario=normal` renders strictly in HTTP mode (`dev-preview-toolbar` absent, zero fixture role-switchers).
- `liveRegistration`: `POST /api/v1/auth/register` returns anti-enumeration `202 {"accepted": true}` against real PostgreSQL.
- `httpOnlyAndZeroStorageTokens`: Real React `/auth/login` form submission authenticates via `HttpOnly` `zo_session` cookie (invisible to `document.cookie`), with zero bearer/CSRF tokens in `localStorage` or `sessionStorage`.
- `csrfSessionRestoreOnReload`: Full page reload restores session cleanly via `GET /api/v1/auth/session` and returns a valid CSRF token (`>= 16` chars).
- `authoritativeMeAndDevices`: `POST /api/v1/workspaces` (`201`) + `GET /workspaces/{id}/me`, `/members`, `/devices` (`200`) confirm authoritative `owner` role and verify `owner` alone does **not** hold `approval.decide`.
- `serverBackedRoleMatrixGuard`: Navigating to `/approvals` as `owner` without `approver` role redirects to `/403`.
- `crossTenantDenial`: Independent `Tenant B` browser context receives `403`/`404` on `Tenant A`'s `/me`, `/members`, and `/devices` (PostgreSQL `FORCE RLS`).
- `logoutAndCachePurge`: `POST /api/v1/auth/logout` invalidates the server session (`GET /api/v1/auth/session` returns `401`) and redirects `/dashboard` to `/auth/login`.

---

## 3. Next Gate
Stopping after **I1**. **I2 (Core Operator Live Integration: task creation, clarification, versioned plan preview/confirmation, live worker + R1 Chromium read-only synthetic CRM run, `/ws/events` streaming & reconnect, dataset extraction, and XLSX/CSV report download)** awaits explicit approval.
