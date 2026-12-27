# Z-Operator — Verified Windows PowerShell Local Run & Verification Guide

**Platform:** Windows 10/11 · Windows PowerShell 5.1+
**Policy:** Loopback-only (`127.0.0.1`), `free_only = true`, zero external paid services, zero hardcoded secrets.

---

## 1. Prerequisites

Verify your local toolchain and repository secret hygiene from `E:\Zoperator`:

```powershell
Set-Location E:\Zoperator
.\scripts\local\check-env.ps1
```

Expected prerequisites:
- **Node.js** `v22+` / `v24+` and **npm** `10+` / `11+` (`npm ci` already installed in `node_modules/`)
- **Python** `3.12` virtual environment in `E:\Zoperator\backend\.venv`
- **PostgreSQL** `16+` (`E:\PostgreSQL\16\pgsql\bin\postgres.exe` with initialized cluster `E:\pgdata\zoperator` containing `z_operator_dev` and `z_operator_test`)
- **Playwright Chromium** binary installed under `E:\Zoperator\backend\data\playwright`

---

## 2. Environment Setup & PostgreSQL Readiness

1. Ensure `E:\Zoperator\backend\.env` exists (copied from `backend\.env.example` with local random 32+ character `ZO_CSRF_SECRET` and `ZO_CURSOR_SECRET`, and local PostgreSQL role URLs for `zo_migrator`, `zo_api`, `zo_auth`, and `zo_worker`). Never commit `backend\.env`.
2. **Start PostgreSQL 16.8:**
   - **Standard port `5432`** (when port `5432` is free):
     ```powershell
     Start-Process -FilePath 'E:\PostgreSQL\16\pgsql\bin\postgres.exe' `
       -ArgumentList @('-D', 'E:\pgdata\zoperator', '-h', '127.0.0.1', '-p', '5432') `
       -WindowStyle Hidden
     ```
   - **Conflict-free port `55432`** (recommended when another local Postgres/Docker container occupies `:5432`):
     ```powershell
     Start-Process -FilePath 'E:\PostgreSQL\16\pgsql\bin\postgres.exe' `
       -ArgumentList @('-D', 'E:\pgdata\zoperator', '-h', '127.0.0.1', '-p', '55432') `
       -WindowStyle Hidden
     $env:ZO_PG_PORT_OVERRIDE = '55432'
     ```
3. **Apply & verify Alembic migrations (`90/90` tables, `85/85` `FORCE RLS`):**
   ```powershell
   # Development database (z_operator_dev)
   .\scripts\local\migrate.ps1

   # Isolated test database (z_operator_test)
   .\scripts\local\migrate.ps1 -TestDb
   ```

---

## 3. Building & Starting the Local HTTP Application

### Option A — One-Command Production HTTP Preview Stack (Recommended)

Build the production HTTP frontend (`VITE_API_MODE=http`, zero fixture fallback) and start FastAPI, the standalone PostgreSQL worker, and Vite HTTP preview:

```powershell
Set-Location E:\Zoperator
$env:VITE_API_MODE = 'http'
npm run build
Remove-Item Env:VITE_API_MODE -ErrorAction SilentlyContinue

# Default ports (API 127.0.0.1:8000, Web 127.0.0.1:4173):
.\scripts\local\start-local.ps1

# Or if ports 5432 / 8000 are in use by other local projects:
.\scripts\local\start-local.ps1 -ApiPort 8015 -WebPort 4173 -PgPortOverride 55432
```

Verify readiness:

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8015/api/v1/health/ready'
# Open http://127.0.0.1:4173 in Chrome or Edge
```

### Option B — Starting Services Individually (Development Mode)

Run each service in its own PowerShell terminal from `E:\Zoperator`:

**Terminal 1 — FastAPI Control Plane:**
```powershell
Set-Location E:\Zoperator\backend
# Optional if PostgreSQL runs on 55432: $env:ZO_PG_PORT_OVERRIDE = '55432'
.\.venv\Scripts\python.exe -m uvicorn z_operator.main:create_app --factory --host 127.0.0.1 --port 8015
```

**Terminal 2 — Standalone Background Worker:**
```powershell
Set-Location E:\Zoperator\backend
# Optional if PostgreSQL runs on 55432: $env:ZO_PG_PORT_OVERRIDE = '55432'
$env:PLAYWRIGHT_BROWSERS_PATH = 'E:\Zoperator\backend\data\playwright'
.\.venv\Scripts\python.exe -m z_operator.worker --poll-interval 0.25
```

**Terminal 3 — Frontend Dev Server (HTTP Mode):**
```powershell
Set-Location E:\Zoperator
$env:VITE_API_MODE = 'http'
$env:VITE_API_PROXY_TARGET = 'http://127.0.0.1:8015'
npx vite --host 127.0.0.1 --port 4173
```

---

## 4. First-Time Registration, Login & Workspace Setup

1. Open `http://127.0.0.1:4173/auth/login` and click **Create workspace** (navigates to `/auth/register`).
2. Enter:
   - **Full name:** e.g. `Local Operator`
   - **Work email:** any standard validator-accepted domain such as `operator@company.com` or `pilot@zoperator.dev` *(do not use RFC 2606 `.test` or `.invalid` domains, which FastAPI rejects by design)*.
   - **Password:** **12 to 128 characters** (e.g. a strong 14+ character passphrase).
3. Click **Create account**, then click **Continue to sign in**.
4. Sign in with the same email and password on `/auth/login`.
5. On `/workspaces`, click **Create workspace** (or **Accept invitation** if joining an existing workspace via token).
6. Note on **Separation of Duties:** Creating a new workspace grants the `Owner` governance role (`audit.read`, `members.manage`, `policy.manage`). To create tasks and execute runs as the same local pilot user, open **Settings → Team & permissions** (`/settings/team`) and assign yourself the **Operator** and **Workflow Editor** roles (keep **Approver** assigned to a second account whenever testing two-person human approval).

---

## 5. Stopping Services Safely

```powershell
Set-Location E:\Zoperator
.\scripts\local\stop-local.ps1

# If you started a dedicated PostgreSQL 16.8 process for Z-Operator and wish to stop it cleanly:
& 'E:\PostgreSQL\16\pgsql\bin\pg_ctl.exe' stop -D 'E:\pgdata\zoperator' -m fast
```

---

## 6. Running All Verification Suites Sequentially (8 GB RAM Safe)

Run suites sequentially so Vitest, Pytest, and Playwright Chromium never compete for RAM:

```powershell
Set-Location E:\Zoperator
# Set if PostgreSQL is running on 55432:
$env:ZO_PG_PORT_OVERRIDE = '55432'

# 1. Frontend static analysis, unit tests (pinned to fixture mode automatically), build, extension, and E2E hardening
npm run lint
npm test -- --maxWorkers=1
$env:VITE_API_MODE = 'http'; npm run build; Remove-Item Env:VITE_API_MODE -ErrorAction SilentlyContinue
node --test tests\extension\mv3_security.test.mjs
npm run test:e2e

# 2. Backend lint, typecheck, and full PostgreSQL + R1 Chromium pytest suite
Push-Location backend
.\.venv\Scripts\ruff.exe check z_operator tests migrations ..\companion
.\.venv\Scripts\mypy.exe z_operator
.\.venv\Scripts\python.exe -m pytest -v --tb=short -rs
Pop-Location

# 3. Live HTTP full-stack integration suites (I1-I4) + 72-route & Journeys A-E suite
node e2e\i1_live_foundation.e2e.mjs
node e2e\i2_core_operator.e2e.mjs
node e2e\i3_extended_features.e2e.mjs
node e2e\i4_release_audit.e2e.mjs
node e2e\stabilization_journeys_and_routes.e2e.mjs
```

### Opt-In Windows Native Companion Registry Smoke Test (`D1`)
Only run when explicitly rehearsing Windows `HKCU` native messaging host registration (writes and cleans up a temporary user-level registry key):

```powershell
Push-Location E:\Zoperator\backend
$env:ZO_PG_PORT_OVERRIDE = '55432'
$env:ZO_D1_NATIVE_SMOKE = 'true'
.\.venv\Scripts\python.exe -m pytest tests\test_d1_native_pilot.py -v
Remove-Item Env:ZO_D1_NATIVE_SMOKE -ErrorAction SilentlyContinue
Pop-Location
```

---

## 7. Safe Source Packaging Command (Zero Secrets / Zero `.env` Leaks)

Always export source archives from **reviewed tracked Git files only** via `git archive` (never `Compress-Archive` over the working directory, which would bundle ignored `.env*`, `.venv/`, `node_modules/`, or `backend/data/`):

```powershell
Set-Location E:\Zoperator
.\scripts\local\check-env.ps1
git archive --format=zip --output="..\Z-Operator-stabilized-clean-source.zip" HEAD
```

---

## 8. Troubleshooting

- **`password authentication failed for user "zo_auth"` on `127.0.0.1:5432`:** Another PostgreSQL instance or Docker container (e.g. `docker ps` binding `0.0.0.0:5432`) is listening on port `5432`. Start Z-Operator's cluster `E:\pgdata\zoperator` on `-p 55432` and set `$env:ZO_PG_PORT_OVERRIDE = '55432'`.
- **`Address already in use` on `:8000` or `:5173`:** Pass `-ApiPort 8015 -WebPort 4173` to `.\scripts\local\start-local.ps1` (`start-local.ps1` automatically configures `VITE_API_PROXY_TARGET` and `ZO_ALLOWED_ORIGINS`).
- **`Origin not allowed` (`403`) on login:** Access the web app via the exact origin printed by `start-local.ps1` (e.g. `http://127.0.0.1:4173`, matching `ZO_ALLOWED_ORIGINS`).
