# Environment & Local Verification Guide

## 1. Environment Consistency Rules

- **Frontend (`VITE_*`):**
  - Never put secrets, database URLs, or API keys in `VITE_*` variables.
  - Production/HTTP mode build: `VITE_API_MODE=http` and `VITE_RECOVERY_CODE_MODE=true`.
- **Backend (`backend/.env` — never commit):**
  - Local dedicated PostgreSQL 16.8 cluster (`E:\pgdata\zoperator`) runs on `127.0.0.1:45432` (or `55432`), avoiding system PostgreSQL on `5432`.
  - Set `$env:ZO_PG_PORT_OVERRIDE='45432'` when running local migrations, `pytest`, or Playwright E2E suites. `e2e/user-journeys/_harness.mjs` also auto-probes `55432` and `45432`.
  - Least-privilege DB roles (`zo_migrator`, `zo_auth`, `zo_api`, `zo_worker`): `zo_api` and `zo_worker` must **never** hold `SUPERUSER` or `BYPASSRLS`.
  - `ZO_FREE_ONLY=true` is immutable across all environments.
- **Hosted Production (`Render` + `Supabase`):**
  - `ZO_ENV=production`, `ZO_PLANE=cloud`, `ZO_COOKIE_SECURE=true`, `ZO_ARTIFACT_BACKEND=supabase`, `ZO_EMBEDDED_WORKER_ENABLED=true`, `ZO_ALLOW_SYNTHETIC_ADAPTERS=false`, `ZO_CLOUD_BROWSER_PROVIDER=none`.

## 2. Exact Verification Commands

### Static, Lint, Unit & Packaging Checks (Sandboxed)

```powershell
.\scripts\local\check-env.ps1
npm run typecheck
npm run eslint
npm test -- --maxWorkers=1
node tests\extension\mv3_security.test.mjs
.\backend\.venv\Scripts\python.exe companion\build_reader.py
.\backend\.venv\Scripts\pytest.exe tests -v
```

### Backend Strict Typing, Lint, Migrations & PostgreSQL Suite (Host Access for PG `45432`)

```powershell
# Start dedicated local PostgreSQL 16.8 cluster on 127.0.0.1:45432
& E:\PostgreSQL\16\pgsql\bin\postgres.exe -D E:\pgdata\zoperator -h 127.0.0.1 -p 45432

$env:ZO_PG_PORT_OVERRIDE='45432'
$env:ZO_D1_NATIVE_SMOKE='true'
.\scripts\local\migrate.ps1 -TestDb
Set-Location backend
.\.venv\Scripts\ruff.exe check z_operator tests
.\.venv\Scripts\mypy.exe z_operator tests
.\.venv\Scripts\pytest.exe -v --tb=short
Set-Location ..
```

### Real-Browser Playwright E2E, Extension & Backup/Restore Rehearsal

```powershell
$env:ZO_PG_PORT_OVERRIDE='45432'
node e2e\user-journeys\run-all.e2e.mjs

$env:PLAYWRIGHT_BROWSERS_PATH = (Resolve-Path backend\data\playwright).Path
.\backend\.venv\Scripts\python.exe e2e\form_smoke.py
.\backend\.venv\Scripts\python.exe e2e\reader_smoke.py --fixture
.\backend\.venv\Scripts\python.exe e2e\reader_smoke.py   # Live hosted login read-only check
node e2e\d2_hosted_anonymous.e2e.mjs                      # Live hosted anonymous check
.\backend\.venv\Scripts\python.exe scripts\local\verify_restore.py
```
