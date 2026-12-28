# Windows verification guide

Use PowerShell from the repository root. The test machine has Node dependencies, backend/.venv, the Chromium cache and the dedicated local PostgreSQL cluster already installed. Confirm the four ZO_TEST_DB URLs target the isolated z_operator_test database. Do not run concurrent worker suites against it. Stop any other Vite preview for this checkout before testing.

```powershell
Set-Location E:\Zoperator
$env:ZO_PG_PORT_OVERRIDE = '55432'
& 'E:\PostgreSQL\16\pgsql\bin\pg_isready.exe' -h 127.0.0.1 -p 55432
if ($LASTEXITCODE) { throw 'The dedicated PostgreSQL server must be ready first.' }
Remove-Item Env:ZO_SKIP_E2E_BUILD -ErrorAction SilentlyContinue
npm run test:e2e:schedules
if ($LASTEXITCODE) { throw 'Check the first failing schedule assertion.' }
```

For the four UI journeys use `npm run test:e2e:user`. The harness builds with HTTP mode and launches the local stack on disposable ports. Keep the computer awake. Use npm run test:e2e:auth, npm run test:e2e:core or node e2e/user-journeys/workspace-management.e2e.mjs for the other focused checks. Evidence uses synthetic identities only. Opening a second preview can cause a Vite lock failure.

For interactive development on a migrated local database with no other stack active, run the following separately.

```powershell
Set-Location E:\Zoperator
.\scripts\local\start-local.ps1 -ApiPort 8015 -WebPort 4173 -PgPortOverride 55432 -RebuildWeb
```

Check http://127.0.0.1:4173/api/v1/health/ready for PostgreSQL readiness before opening http://127.0.0.1:4173/auth/login. Standalone worker readiness requires a successful dispatch. Use an authorized site, assign operational roles, publish a valid workflow, then create a bounded schedule. This manual mode does not give arbitrary sites a browser runtime. Stop the stack you started with `./scripts/local/stop-local.ps1`. The launcher is separate from the verified ephemeral E2E harness. Do not reuse synthetic credentials for hosted use.
