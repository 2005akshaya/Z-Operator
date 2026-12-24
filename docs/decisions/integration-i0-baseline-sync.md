# Z-Operator — Phase 8 I0: Baseline Synchronization, Schema Snapshot & Ownership Sign-Off

**Milestone:** I0 (`codex/integration-i0-baseline-sync`, base R4 commit `5d0641a`)  
**Authority:** Document 12 §1–§2, Document 05 + v1.1 Amendments, `AGENTS.md`  
**Date:** 24 December 2026  
**Status:** I0 complete — ready for explicit owner approval to begin **I1 (Live Foundation)**

---

## 1. Verified Source Commit Baseline

| Track | Branch / Milestone | Verified Commit | Scope Summary |
|---|---|---|---|
| **Frontend Baseline** | `main` (M1–M5 + Hardening) | `dfe6338` | 49 screen groups, 71 mounted routes, 30 feature mappings, Zod/HTTP alignment |
| **Backend B0–B7** | `codex/backend-b7-operational-completion` | `fc31e7e` | 90 PostgreSQL tables, 85 FORCE RLS tables, 7 roles, migrations `0001–0007`, `203/203` REST routes, standalone worker, `/ws/events` |
| **Runner R0–R4** | `codex/runner-r4-hybrid-pilot` | `5d0641a` | `RunnerEnvelope` + `/ws/runner`, Playwright Chromium `145.0.7632.6` (P02/P07), MV3 extension + DPAPI companion (P05/P10), `control.stopped` + crash journal + P08 compensation (R3), hybrid capability/quota/ephemeral parity (R4) |

---

## 2. Repository File Ownership & Lockfile Integrity

| Directory / Artifact | Owner Track | Lockfile / Manifest Status |
|---|---|---|
| `src/`, `index.html`, `package.json`, `vite.config.ts`, `e2e/` | Frontend (`z-operator-web`) | `package-lock.json` committed & verified; no UI redesign or route breakage |
| `backend/` | Backend (`FastAPI` + `PostgreSQL 16.8`) | `backend/uv.lock` committed & verified (`Python 3.12`, `backend/.venv`) |
| `apps/extension/`, `tests/extension/` | Runner R2 (MV3 Extension) | `apps/extension/manifest.json` minimal (`activeTab`, `scripting`, `nativeMessaging`, `storage`) |
| `companion/` | Runner R2 (Native Messaging Host) | Python 3.12 (`companion/host.py`, DPAPI keystore, HKCU per-user installer) |
| `fixtures/` | Shared Synthetic Test Sites | Loopback synthetic CRM HTML (`fixtures/browser_sites/synthetic-crm/{index,page-2,page-3}.html`) + backend loopback write/hybrid fixtures |
| `docs/specs/`, `docs/decisions/` | Architecture & Traceability | Kept outside `public/`; OpenAPI snapshot saved at [openapi-snapshot-i0.json](openapi-snapshot-i0.json) |

---

## 3. OpenAPI Schema Snapshot & Shared Contract Diff

- **Snapshot Artifact:** [openapi-snapshot-i0.json](openapi-snapshot-i0.json) generated directly from live `z_operator.main.create_app(get_settings()).openapi()`.
- **Exact Counts:** **`203`** REST operations (`197` Document 05 v1.0 + `6` v1.1 amendments), **`243`** Pydantic component schemas.
- **Frontend HTTP Adapter (`src/shared/api/httpClient.ts`):** All concrete API path templates match the OpenAPI snapshot (only 2 dynamic prefix helpers `/api/v1/auth/` and `/api/v1/workspaces/${encodeURIComponent(...)}` are interpolated at call sites).
- **Contract Drift:** `0` unapproved endpoint or schema deviations. `free_only = true` remains immutable across both frontend and backend.

---

## 4. Baseline Sync Fix Applied in I0

- **Cross-track ESLint alignment (`eslint.config.js`, `apps/extension/background.js`, `apps/extension/sanitizer.js`):**
  - Root `npm run eslint` initially reported 40 `no-undef` / `no-useless-assignment` errors on R2's `apps/extension/*.js` because `eslint.config.js` lacked browser + `chrome` globals for the MV3 extension files.
  - Added scoped `apps/extension/**/*.js` (`globals.browser` + `chrome: 'readonly'`) and `tests/extension/**/*.mjs` (`globals.node`) flat-config entries and cleaned two redundant initializers.

---

## 5. Executed I0 Verification Results

| Check | Command | Result |
|---|---|---|
| OpenAPI snapshot & count | `.\.venv\Scripts\python.exe ...` -> `openapi-snapshot-i0.json` | **Passed** (`203` REST ops, `243` schemas) |
| Frontend TypeScript | `npm run typecheck` | **Passed** (`0` errors) |
| Frontend + Extension ESLint | `npm run eslint` | **Passed** (`0` errors, `0` warnings) |
| Frontend Vitest suite | `npm test` | **Passed** (`6/6` files, `63/63` tests) |
| Frontend production build | `npm run build` | **Passed** (`dist/` built in `1.94s`, gitignored) |
| MV3 extension security tests | `node --test tests\extension\mv3_security.test.mjs` | **Passed** (`4/4` tests) |

---

## 6. Prerequisites Identified for I1 (Live Foundation)

1. Configure same-origin Vite dev proxy (`/api` and `/ws` -> `http://127.0.0.1:8000`) in `vite.config.ts` per Document 12 §3.3 so `HttpOnly` SameSite session cookies and `Origin` checks work cleanly in local HTTP mode without CORS relaxation or `localStorage` tokens.
2. Verify live HTTP registration, login, `GET /api/v1/auth/session` CSRF bootstrap, `POST /api/v1/auth/renew`, workspace creation/switching, `GET /api/v1/workspaces/{id}/me` authoritative RBAC capabilities, cross-tenant denial, and zero silent fixture fallback against real FastAPI + PostgreSQL 16.8.
