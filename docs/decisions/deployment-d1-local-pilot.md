# D1 Windows local pilot

Use a clean checkout on E: with PostgreSQL 16, Node 24, Python 3.12 and uv. This pilot listens on loopback and uses synthetic CRM data. Development and hosted services stay separate. Set aside enough memory for one worker and one Chromium instance. [D0 profile](deployment-d0-readiness.md)

## Prepare the clean checkout

Run from the checkout root in PowerShell. The bootstrap refuses to overwrite `backend/.env` or an existing pilot cluster and checks its four ports before writing anything. It creates isolated pilot and rehearsal databases, generates separate role passwords, applies the pinned migrations, and checks API/worker role flags. It uses a fresh cluster on `55432` and keeps configuration and state in ignored paths.

```powershell
npm ci --no-audit --no-fund
Set-Location backend
uv sync --frozen --extra runner
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'data/playwright'
.\.venv\Scripts\python.exe -m playwright install chromium
Set-Location ..
.\backend\.venv\Scripts\python.exe scripts/windows/bootstrap_pilot.py --pg-bin 'E:/PostgreSQL/16/pgsql/bin'
$env:VITE_API_MODE = 'http'
Remove-Item Env:VITE_API_BASE_URL -ErrorAction SilentlyContinue
npm run build
```

The installer disables its temporary PostgreSQL bootstrap login after role and database creation. Private `backend/.env` supports the launch commands below. Protect and back up it separately from source. On a setup failure, inspect the log and use a new clean rehearsal directory if a fresh retry is needed. Keep any existing cluster and configuration intact.

## Start the local pilot

Run each block in its own PowerShell terminal from the same checkout. After a reboot, start the dedicated PostgreSQL cluster with the first block. Skip its start command when the pilot cluster is already running.

```powershell
$pilot = Join-Path $PWD 'backend/data/windows-pilot'
& 'E:/PostgreSQL/16/pgsql/bin/pg_ctl.exe' -D "$pilot/postgres" -l "$pilot/postgres.log" -w start
```

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m uvicorn z_operator.main:app --host 127.0.0.1 --port 18000 --workers 1
```

```powershell
Set-Location backend
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'data/playwright'
.\.venv\Scripts\python.exe -m z_operator.worker
```

```powershell
Invoke-RestMethod 'http://127.0.0.1:18000/api/v1/health/ready'
$env:VITE_API_PROXY_TARGET = 'http://127.0.0.1:18000'
npm run preview -- --host 127.0.0.1 --port 14173 --strictPort
```

Open [the pilot UI](http://127.0.0.1:14173). Browser requests use Vite's same-origin proxy to FastAPI. This preview server is suitable for the loopback pilot. Stop new runs and let active jobs settle before stopping the worker with Ctrl+C. Stop the web and API terminals, then shut down the dedicated PostgreSQL cluster using `pg_ctl -D <pilot-postgres-directory> -m fast -w stop`.

## Synthetic demo and native companion

Create a local test account and workspace. Assign the Operator role explicitly if the owner will run tasks. Register `http://127.0.0.1:18765` as the local fixture site with `navigate`, `observe`, `read` and `extract` and allowed path `/`. The worker starts its own fixture for each run. Create a read-only pending enquiries task and inspect the result and XLSX. A guarded fixture update uses a separate Approver and the reviewed digest. The native and integration tests cover the controlled write and recovery fixture scenarios for the pilot handoff.

1. Use a dedicated browser profile. Load `apps/extension` unpacked and copy its actual extension ID. Check for an existing native host registration before installing and preserve registrations from other workspaces.
2. From the checkout root, review `python -m companion.installer dry-run --extension-id <id> --executable <absolute-path-to-companion/launch-local.cmd>` using `backend\.venv\Scripts\python.exe`. Run the same command with `install` only after verifying the launcher path and ID.
3. Use `backend\.venv\Scripts\python.exe -m scripts.windows.pair_companion pair --workspace <uuid> --email <local-email>` from the checkout root. The helper prompts for the local password and exact fingerprint confirmation. The private key and device token go into the current Windows user's DPAPI keystore. The popup's status shows the companion connection.
4. To revoke, run `pair_companion revoke` with the same origin, workspace and email. This revokes the server token and wipes the keystore. Then run `python -m companion.installer uninstall` for this pilot's registration and remove the unpacked extension from the isolated profile. For Windows tests, `ZO_NATIVE_KEYSTORE_PATH` can point both the shell and browser process to a separate DPAPI file.

## Rehearsal commands

`node e2e/i2_core_operator.e2e.mjs` from the checkout root starts its own loopback processes, uses the `ZO_TEST_DB_*` URLs for the dedicated rehearsal database and exercises the live browser data/export flow. From `backend`, run `.\.venv\Scripts\python.exe -m pytest -q tests/test_r1_fixture_write.py tests/test_r3_control_recovery.py` with the local cache in `PLAYWRIGHT_BROWSERS_PATH`. The native test is opt-in with `ZO_D1_NATIVE_SMOKE=true`; it temporarily uses an unused HKCU registration and a separate profile and keystore. Never enable that test on another live companion's registration.

```powershell
# Run from backend in the clean checkout.
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'data/playwright'
$env:PYTHONPATH = (Resolve-Path ..).Path
$env:ZO_D1_NATIVE_SMOKE = 'true'
.\.venv\Scripts\python.exe -m pytest -q tests/test_d1_native_pilot.py
```

## Verified D1 evidence

The rehearsal used a detached Windows checkout of `a3bb6c3` with the D1 files overlaid. Frontend and Python dependencies were rebuilt from their locks. The installed, pinned Chromium binaries were copied into the checkout's ignored cache. The dedicated PostgreSQL 16.8 cluster initialized on `55432`; both databases migrated to `0007_b7_artifacts_rls_returning` and passed the runtime role checks.

| Executed check | Result |
|---|---|
| `npm ci`, `uv sync --frozen --extra runner`, `npm run build` | Passed in the clean checkout. Vite reported the existing future config loader warning and large bundle warning. |
| `node e2e/i2_core_operator.e2e.mjs` | 5/5 passed with real local HTTP, the standalone worker, PostgreSQL and Chromium. Two synthetic enquiry rows, 13 WebSocket events, XLSX and CSV downloads. |
| `python -m pytest -q -o addopts='' --tb=short tests/test_d1_native_pilot.py tests/test_r1_fixture_write.py tests/test_r3_control_recovery.py` | Guarded write and recovery passed 4/4. The first native popup run exposed a sender check that rejected the extension's own popup when opened as an extension page. It was scoped to the exact popup URL and the Chrome-supplied extension ID. |
| `python -m pytest -q -o addopts='' --tb=short tests/test_d1_native_pilot.py` | 1/1 passed on the corrected code. Actual Chromium popup reached the Windows launcher and showed the API-paired fingerprint. Server revocation, DPAPI identity wipe, and temporary Chrome/Edge HKCU registration removal were verified. |
| `python -m scripts.windows.smoke_pilot` | Passed. Compiled same-origin UI reached 203 API operations, launched the worker, exercised the pairing/revocation CLI, and restored the authenticated session and workspace after restarting the processes. Uses synthetic accounts and a private temporary companion identity. |
| Ruff, mypy with the repo root in `MYPYPATH`, `npm run eslint`, and `node --test tests/extension/mv3_security.test.mjs` | Passed. MV3 tests 4/4. |

D1 release rehearsal is complete for the restricted local Windows pilot. External providers, real company data, hosted provisioning, and encrypted backup/restore rehearsal are outside this evidence. D2 still needs the owner-verified hosted prerequisites from D0. D3 is the separate operations handoff gate.

The temporary API, worker and frontend processes exited after their smoke checks. The dedicated rehearsal PostgreSQL cluster was stopped with `pg_ctl -m fast -w stop`. The existing PostgreSQL listener on port `5432` was still accepting connections afterward.
