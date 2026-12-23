# Z-Operator — Phase 6 (B0) Local Preflight & Environment Readiness

**Company:** z3Connect  
**Milestone:** B0 — Backend Readiness & Contract Baseline  
**Branch:** `feature/backend-b0-preflight` (branched from accepted frontend baseline `main` @ `dfe6338`)  
**Date:** 24 December 2026  
**Status:** B0 documentation only — no backend application code, migrations, PostgreSQL installation, external provider calls, or deployments executed.

---

## 1. Repository & Architectural Baseline

- **Repository root:** `E:\Zoperator`
- **Accepted frontend commit:** `dfe6338` (`chore(frontend): complete hardening, Document 05 v1.1 alignment, and doc reconciliation`)
- **Approved repository layout:**
  - Preserve existing verified frontend at repository root (`src/`, `index.html`, `package.json`, `package-lock.json`, `e2e/`, `vite.config.ts`, `vitest.config.ts`).
  - Add backend and supporting directories alongside root frontend without moving or rewriting frontend files:
    - `backend/` — FastAPI control plane, domain/application/policy/infrastructure layers, Alembic migrations, and pytest suite (created in B1+)
    - `fixtures/` — Local synthetic test sites and deterministic evaluation fixtures (created in B2+)
    - `docs/decisions/` — B0 preflight, gap register, schema/API inventory, POC readiness matrix, and ADRs
    - `AGENTS.md` — Shared repository engineering and safety rules
- **Preserved frontend baseline metrics:**
  - 49 screen groups, 71 mounted routes, 30 feature mappings (F01–F30), 23 static mockup frame references (M01–M23)
  - 61/61 Vitest unit, integration, and HTTP/WebSocket contract tests passing
  - Playwright desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844`) responsive + axe-core WCAG 2.2 AA (`0` violations) + E2E passing
  - `tsc --noEmit` (`0` errors), `eslint .` (`0` errors/warnings), `vite build` clean (`dist/assets/aistudio` excluded)
- **Secret & VCS Hygiene:**
  - `.gitignore` excludes `.env*` (except `.env.example`), `node_modules/`, `dist/`, `.venv/`, `.aistudio/`, `*.pem`, `*.key`, `*.p12`, `*.sqlite`, `*.db`, `*.dump`, `auth-state/`, `playwright-report/`, and `test-results/`.
  - Zero credentials, provider keys, browser auth states, or build artifacts are tracked in Git.

---

## 2. Observed Local Hardware & Installed Toolchain

| Dimension | Observed Local Value | Engineering Constraint / Decision |
|---|---|---|
| Operating System | Windows 11 (`Windows_NT 10.0.26300 x64`) | Native Windows development; PowerShell 5.1 shell |
| CPU | Intel Pentium Gold 7505 @ 2.00 GHz (4 logical cores) | Single worker process, single active browser (`max_runs = 1`) |
| RAM | **7.73 GB total** (~0.71 GB free at preflight snapshot) | Matches Document 02 §7 **Minimal 8 GB laptop** profile; avoid Docker Desktop overhead and concurrent local VLMs; prioritize deterministic execution |
| Disk — `C:\` | 141.7 GB total / **8.7 GB free** | Avoid placing Python venvs, PostgreSQL data dirs, or artifacts on `C:\` |
| Disk — `E:\` | 78.1 GB total / **68.5 GB free** | Store `.venv`, PostgreSQL 16+ data directory (`E:\pgdata`), test DBs, and local private artifacts on `E:\` |
| Python | **Python 3.12.10** + **uv 0.13.7** | Approved Python 3.12 baseline ready; create isolated venv at `E:\Zoperator\backend\.venv` in B1 |
| Node / npm | **Node v24.18.0** / **npm 11.16.0** | Matches committed `package-lock.json` |
| PostgreSQL | **Not installed** (`psql` not on PATH; `C:\Program Files\PostgreSQL` absent) | **Primary B1 prerequisite** — native PostgreSQL 16+ on `E:\` approved; install/configure only upon `Approve B1` |
| Docker | `Docker 29.6.1` CLI present (daemon not used) | Deferred due to 7.73 GB RAM and 8.7 GB `C:\` free-space constraints |
| Browsers | Chrome `159.0.8154.113`, Edge `159.0.4402.72`, Playwright `chromium-1260` + `chromium_headless_shell-1260` | Available locally for Playwright E2E and future Phase 7 (R1/R2) |

---

## 3. Approved Native PostgreSQL 16+ Installation Requirements (For B1 — Not Executed in B0)

Per owner decision, **native PostgreSQL 16+ with its data directory on `E:\`** will be installed and configured only after `Approve B1`:

1. **Installation target:**
   - Binary directory: `E:\PostgreSQL\16` (or standard `C:\Program Files\PostgreSQL\16` if binary size fits, while **data directory MUST reside on `E:\pgdata\zoperator`**).
   - Bind strictly to loopback (`listen_addresses = '127.0.0.1'`, port `5432`).
   - Enable required extensions in migration bootstrap: `pgcrypto` (for `gen_random_uuid()` / SHA-256 helpers) and `citext` (for case-insensitive `users.email`, `workspaces.slug`, `invitations.email`).
2. **Database & Least-Privilege Role Topology (Document 04 §5):**
   - Separate local development database (`z_operator_dev`) and isolated disposable test database (`z_operator_test`). Never run pytest against `z_operator_dev`.
   - Create the 7 Document 04 §5 PostgreSQL roles:
     - `zo_owner` (`NOLOGIN` — owns schema `zo` and all 90 tables; never used at runtime)
     - `zo_migrator` (deployment/Alembic migration role; can `SET ROLE zo_owner`)
     - `zo_api` (runtime FastAPI CRUD + narrow function grants; `NOBYPASSRLS`, no direct secret/token table access)
     - `zo_worker` (lease-scoped worker role; `NOBYPASSRLS`, no admin privileges)
     - `zo_auth` (narrow session/identity lookup functions only)
     - `zo_scheduler` (narrow `claim_due` functions only)
     - `zo_retention` (controlled audited purge role only)
3. **Configuration hygiene:**
   - Store local dev DB connection strings and random session/CSRF HMAC keys strictly in gitignored `backend/.env` (derived from names-only `backend/.env.example`).
   - Verify `SET LOCAL app.workspace_id` / `zo.ctx_workspace()` transaction-local RLS context resets cleanly across pooled connections.

---

## 4. Planned Python 3.12 Backend Dependency Plan (Zero-Cost OSS Only)

Dependencies will be installed into `backend/.venv` and locked (`uv.lock` / `pyproject.toml`) only after `Approve B1`. No paid SDKs, no mandatory Redis/Celery, no vector DB, and no Node backend replacement.

| Category | Planned Package(s) | Purpose & License Check |
|---|---|---|
| Web API & Validation | `fastapi`, `pydantic[email]`, `pydantic-settings`, `uvicorn[standard]` | Strict closed DTOs, OpenAPI 3.1 generation, ASGI HTTP + WebSocket (`/ws/events`, `/ws/runner`) — MIT/BSD |
| Database & Migrations | `sqlalchemy>=2.0`, `psycopg[binary]`, `alembic` | Async/sync PostgreSQL 16+ driver, 90-table migrations, RLS & composite FK enforcement — MIT/LGPL |
| Auth & Cryptography | `argon2-cffi`, `cryptography` | Argon2id password hashing, SHA-256 token/CSRF hashing, authenticated envelope encryption — MIT/Apache-2.0 |
| Orchestration (B3+) | `langgraph` | Checkpointed typed supervisor graph with deterministic policy/approval interrupts — MIT |
| Reports & Artifacts (B2+) | `openpyxl`, `reportlab` | Deterministic XLSX/PDF generation alongside stdlib `csv`/`json`, formula-injection escaping — MIT/BSD |
| Browser Runner (Phase 7 R1+) | `playwright` | Isolated local Chromium automation (deferred to R1) — Apache-2.0 |
| Optional AI / Speech (B3+ gated) | `google-genai` (Python), `groq`, `faster-whisper` | Disabled by default until P03/P04 free-account eligibility and hardware benchmarks pass |
| Testing & Quality | `pytest`, `pytest-asyncio`, `httpx`, `ruff`, `mypy` | Real PostgreSQL two-tenant RLS tests, contract tests, static linting & typechecking — MIT |

---

## 5. Security & Operational Non-Negotiables Carried Into B1

1. **Tenant Isolation:** `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` on every tenant (`T`) and append-only (`A`) table + `workspaces`; runtime `zo_api` / `zo_worker` must never hold `SUPERUSER` or `BYPASSRLS`.
2. **CSRF & Session Integrity:** `HttpOnly` `SameSite=Lax` (or `Strict`) opaque random session cookie; read-only non-mutating `GET /api/v1/auth/session` with `Cache-Control: no-store`, `Vary: Cookie, Origin`, and `Sec-Fetch-Site`/exact `Origin` checks; mandatory `X-CSRF-Token` on `POST /api/v1/auth/renew` and all state-mutating requests.
3. **RBAC Separation:** `GET /api/v1/workspaces/{workspace_id}/me` computes authoritative server roles/capabilities; `owner`/`admin` alone never grants operator execution or approver decisions; `report.create` and `recovery.request` never implicitly grant unrelated read access.
4. **Zero-Cost Policy:** `workspace_settings.free_only = true` enforced via DB `CHECK` constraint; no paid API fallback or billable cloud activation.
