# Z-Operator — Autonomous Browser Automation Platform

**Company:** z3Connect  
**Product:** Autonomous browser automation platform with policy-governed execution, scoped human approvals, evidence-based verification, and guarded recovery.

> **Current Verified Baseline:**
> - **Frontend (`src/`):** Milestones 1–5 + Hardening + B3–B7 Wire Contract Alignment verified (`49` screen groups, `71` routes, `30` feature mappings, `63/63` passing Vitest tests, Playwright responsive/a11y/E2E).
> - **Backend (`backend/`):** Phase 6 **B1–B7 Complete** verified on real native PostgreSQL 16.8 (`90/90` tables, `85` FORCE RLS tables, `7` least-privilege roles, migrations `0001–0007`, **203/203** mounted normative REST endpoints, authenticated `/ws/events`, standalone `python -m z_operator.worker` runtime-wired for due schedules/goals/subtasks/deletions, LangGraph planner, provider-neutral router with `ZO_ALLOW_SYNTHETIC_ADAPTERS=false` default, atomic quotas, hardened voice pipeline, guarded execution/approvals/simulations/exceptions/recovery, form mappings, browser session/auth-handoff foundations, opaque credentials/grants, device pairing/runner protocol foundations, workflows/versions/templates, consent-scoped recordings, discovery candidates, teach-by-correction, site-scoped skills, schedules/DST/misfire/signed webhooks, digital employees, finite goal monitoring, bounded agent subtasks, deduplicated in-app notifications, exact `Decimal` ROI/usage/4-format exports, and retry-safe retention deletions; `43/43` real-PG tests + live HTTP smoke). Live AI/ASR providers, external email/webhook deliveries, cloud vault secrets, `/ws/runner`, external browser execution, and native MV3 integration remain gated.

---

## Architecture & Authoritative Specifications

The R0 runner work is documented in [Runner protocol and environment](./docs/decisions/runner-r0-preflight.md). It covers device proof, HTTP connection messages, and the browser-free attempt journal.

The [R1 local Chromium fixture](./docs/decisions/runner-r1-local-engine.md) describes the opt-in read-only browser path, local setup, and remaining acceptance checks.

Internal specification documents (Documents 01–14) are stored outside `public/` under [`docs/specs/`](./docs/specs/) so they are never bundled or served as public production assets:

- `docs/specs/01_Z-Operator_PRD_03d9602c.md` — Product Requirements (F01–F30, SYS01–SYS12)
- `docs/specs/02_Z-Operator_Technical_Feasibility_1e47ccb7.md` — Technical Feasibility & Free-Only Gates
- `docs/specs/03_Z-Operator_System_Architecture_a6437c85.md` — System Architecture & Trust Boundaries
- `docs/specs/04_Z-Operator_Database_Schema_a75a48b0.md` — 90-Table PostgreSQL Schema, RBAC & FORCE RLS
- `docs/specs/05_Z-Operator_API_Contracts_b77d164c.md` — Normative REST, WebSocket & Runner Contracts
- `docs/specs/06_Z-Operator_UI_UX_Specification_dea30e14.md` — UI/UX & 49 Screen Groups
- `docs/specs/07_Z-Operator_Frontend_Development_Prompt_145ecdfb.md` — Frontend Handoff & Checklist
- `docs/specs/08_Z-Operator_High_Fidelity_Mockups_f65dab13.pdf` — 23 Static Design Frames (M01–M23)
- `docs/specs/09`–`14` — Backend, Runner/Extension, Integration, QA & Deployment Plans
- [`docs/05_v1.1_API_Contract_Amendments.md`](./docs/05_v1.1_API_Contract_Amendments.md) — Endpoint Reconciliation (203 REST endpoints: 197 v1.0 + 6 v1.1) & Finalized v1.1 Amendments
- [`docs/decisions/`](./docs/decisions/) — B0 Preflight, B1 Reconciliation, 90-Table/203-Endpoint Inventory, Contract Gap Register, and P01–P15 Readiness Matrix

---

## Prerequisites

- **Node.js:** v20+ (verified with Node v24.18.0 and npm v11.16.0)
- **Python:** 3.12 + `uv` package manager (`backend/uv.lock`)
- **PostgreSQL:** Native PostgreSQL 16+ (verified with PostgreSQL 16.8 on loopback `127.0.0.1:5432`, data directory `E:\pgdata\zoperator`)

---

## Local Startup Instructions (Reproducible Stack)

For a fresh Windows pilot, follow the [D1 local pilot runbook](./docs/decisions/deployment-d1-local-pilot.md). It covers an isolated PostgreSQL cluster, the compiled same-origin UI, Chromium and native companion setup, and the verified rehearsal results.

### 1. Database (Native PostgreSQL 16+, Loopback-Only)

Start the local PostgreSQL 16 cluster bound to `127.0.0.1:5432`:

```powershell
& E:\PostgreSQL\16\pgsql\bin\pg_ctl.exe -D E:\pgdata\zoperator -l E:\pgdata\zoperator\postgresql.log start
```

Use [`backend/.env.example`](./backend/.env.example) as the single template. Copy it to `backend/.env` only on a fresh checkout. Keep existing credentials when updating. Set local connection URLs for `zo_migrator`, `zo_api`, `zo_auth`, and `zo_worker`. Keep the test URLs pointed at a separate local test database.

| Scope | Configuration |
| --- | --- |
| Local API and worker | Both read `backend/.env`. Live providers and cloud execution default to off. Set `ZO_ALLOW_LIVE_PROVIDERS=true` and supply a local `ZO_GROQ_API_KEY` only for approved free public planning. |
| Local frontend | No separate file needed. The Vite proxy uses `http://127.0.0.1:8000`. Override `VITE_API_PROXY_TARGET` in the shell if the API port changes. |
| Tests | The backend suite loads test URLs from `backend/.env`. Only the opt-in D2 storage test reads `backend/.env.hosted.local` or the path in `ZO_D2_STORAGE_ENV`. Keep hosted credentials separate. |
| Hosted service | Configure secrets in the hosting environment. Local changes do not sync to Render. Use production mode, secure cookies and the exact HTTPS origin. |

Files under `test-results/` and `backend/data/` belong to isolated runs. Editing those copies will not configure the main application. Never commit local or hosted credentials.

For local companion downloads, run `python companion/build_reader.py` from the repository root after a web build or changes to the extension or companion. The development server serves only the generated `dist/z-operator-reader.zip` at the existing download link. Use the extension and native scripts from the same package. Version 0.6.1 uses structured local instructions for form drafts.

After configuring the local database, apply migrations:

```powershell
Set-Location backend
uv sync --frozen
.venv\Scripts\alembic.exe upgrade head
```

### 2. Backend Control Plane (FastAPI, Single-Worker)

```powershell
Set-Location backend
.venv\Scripts\uvicorn.exe z_operator.main:app --host 127.0.0.1 --port 8000 --workers 1
```

### 3. Durable Background Worker Process (Independent CLI)

Run the PostgreSQL `SKIP LOCKED` worker in a separate terminal (supports `--poll-interval`, `--lease-seconds`, `--reclaim-interval`, and clean `SIGINT`/`SIGTERM` shutdown):

```powershell
Set-Location backend
.venv\Scripts\python.exe -m z_operator.worker --poll-interval 0.25 --lease-seconds 45
```

### 4. Web Frontend (Vite / React)

```powershell
npm ci
# Development uses the local API through the Vite proxy. Start FastAPI first.
npm run dev
```

---

## Environment Configuration

| Variable | Default (Dev) | Default (Prod Build) | Description |
|---|---|---|---|
| `VITE_API_MODE` | `http` | `http` | For an isolated UI preview only, set `VITE_API_MODE=fixture` in the shell before starting Vite. |
| `VITE_API_BASE_URL` | `""` (same-origin) | `""` (same-origin) | Optional FastAPI control-plane origin (e.g. `http://127.0.0.1:8000`). WebSocket base URL (`ws://`/`wss://`) is derived automatically. |

**Security & Zero-Cost Rules:**
- `ZO_FREE_ONLY=true` is immutable; no paid APIs, paid fallback models, or unapproved cloud deployments are enabled.
- In normal HTTP mode, open **Tasks → New task → Voice input**. On supported browsers, select a device language, grant consent and start dictation. Review the text and select **Add to instructions**. Audio stays on the device. The text becomes part of the task when saved. If the browser lacks a local speech pack, use the task text field.
- The extension reads selected fields and drafts structured form steps without Ollama. For example, enter `Open Feedback. Set Topic to Design. Expect Feedback received.` Review each step before running. Legacy model records remain for compatibility and isolated tests.
- Never store API keys, provider secrets, or credentials in `VITE_*` variables, `localStorage`, or Git.
- Web authentication uses `HttpOnly` SameSite cookies (`credentials: 'include'`) and a session-bound in-memory `X-CSRF-Token` restored read-only via `GET /api/v1/auth/session` and rotated via CSRF-protected `POST /api/v1/auth/renew`.
- Runtime database roles (`zo_api`, `zo_worker`, `zo_auth`) never hold `SUPERUSER` or `BYPASSRLS`; tenant tables enforce `ENABLE` + `FORCE ROW LEVEL SECURITY`.

---

## Verification Commands

### Backend (Real PostgreSQL `z_operator_test`)

```powershell
Set-Location backend
.venv\Scripts\ruff.exe check z_operator tests
.venv\Scripts\mypy.exe z_operator tests
.venv\Scripts\pytest.exe -v
```

### Frontend

| Command | Description |
|---|---|
| `npm run typecheck` | Run strict TypeScript checking (`tsc --noEmit`). |
| `npm run eslint` | Run ESLint across the repository. |
| `npm test` | Run Vitest unit, integration, and HTTP contract test suites (`63` tests). |
| `npm run build` | Build production static bundle (`dist/`; locked to strict `http` mode). |
| `node e2e/hardening.e2e.mjs` | Run Playwright responsive, accessibility (axe-core WCAG 2.2 AA), and E2E checks. |

## Local Windows Pilot Packaging (`scripts/local/`, Phase 10 D0/D1)

Loopback-only (`127.0.0.1`), `free_only=true` operational scripts verified on Windows PowerShell 5.1 + PostgreSQL 16.8:

| Script | Purpose |
|---|---|
| `.\scripts\local\check-env.ps1` | Verify Git/Node/Python/.venv/Playwright/MV3/companion prerequisites and Git secret hygiene. |
| `.\scripts\local\migrate.ps1` (`-TestDb`) | Run `alembic upgrade head` and verify `90` tables + `85` `FORCE RLS` tables. |
| `.\scripts\local\smoke-local.ps1` | Build HTTP-mode UI (`VITE_API_MODE=http`), run MV3 security (`4/4`), OpenAPI `203/203`, and live I1 E2E (`9/9`). |
| `.\scripts\local\start-local.ps1` | Start FastAPI (`127.0.0.1:8000`), standalone worker, and Vite HTTP preview (`127.0.0.1:4173`). |
| `.\scripts\local\stop-local.ps1` | Stop tracked local stack processes cleanly (`backend/data/pids.json`). |
| `.\scripts\local\backup-restore-rehearsal.ps1` (`-TestDb`) | Create timestamped backup in gitignored `backend/data/backups/` with SHA-256 checksum. |
