# Reproducing the Phase 1 checks

Windows PowerShell in E:\Zoperator with installed Node dependencies, backend virtual environment, Chromium and PostgreSQL 16.8. All four ZO_TEST_DB_* URLs were checked for loopback and /z_operator_test. Use only a disposable test database. The schema suite downgrades and reapplies migrations. Never use a shared or production database.

The documented 55432 bind failed with permission denied. The local cluster recovered from an earlier unclean shutdown and accepted 45432. The sandbox could not see the host listener. The tests ran with local host access. The cluster was stopped cleanly afterwards.

Executed commands grouped by purpose follow. Output redirection is omitted. Run suites serially. The code recovery suite builds with VITE_RECOVERY_CODE_MODE=true. The team and onboarding suites use loopback mail. No live provider is needed.

```powershell
& E:\PostgreSQL\16\pgsql\bin\pg_ctl.exe -D E:\pgdata\zoperator -l E:\Zoperator\test-results\phase1-pg.log -o "-h 127.0.0.1 -p 45432" -w start
& E:\PostgreSQL\16\pgsql\bin\pg_isready.exe -h 127.0.0.1 -p 45432
$env:ZO_PG_PORT_OVERRIDE='45432'; Set-Location backend; .venv\Scripts\python.exe -m pytest -q --tb=short tests/test_b1_api.py tests/test_schema_and_rls.py tests/test_email_accounts.py tests/test_auth_email_delivery.py tests/test_b2_core_operator.py::test_e2e_synthetic_crm_extraction_and_all_report_formats tests/test_b7_operational_completion.py::test_b7_notifications_dedupe_recipient_scoping_and_gated_channels -rA
.venv\Scripts\python.exe -m pytest -q --tb=short tests/test_b1_api.py::test_workspace_rbac_separation_idempotency_concurrency_and_cross_tenant tests/test_b2_core_operator.py::test_e2e_synthetic_crm_extraction_and_all_report_formats tests/test_b7_operational_completion.py::test_b7_notifications_dedupe_recipient_scoping_and_gated_channels -rA
.venv\Scripts\ruff.exe check z_operator/api/routes/tasks.py z_operator/api/routes/notifications_retention.py tests/test_b1_api.py tests/test_b2_core_operator.py tests/test_b7_operational_completion.py
Set-Location ..
npm run test:e2e:auth
node e2e/user-journeys/workspace-management.e2e.mjs
node e2e/user-journeys/email-access.e2e.mjs
node e2e/user-journeys/email-access.e2e.mjs --approved-pilot   # 29 Dec attempt stopped at registration on DNS lookup failure, no hosted records created
npm run typecheck
npm test -- --maxWorkers=1
node node_modules/eslint/bin/eslint.js src/app/AppShell.tsx src/features/dashboard/DashboardPage.tsx e2e/d2_hosted_anonymous.e2e.mjs e2e/user-journeys/email-access.e2e.mjs e2e/user-journeys/workspace-management.e2e.mjs
node --check e2e/d2_hosted_anonymous.e2e.mjs
node --check e2e/user-journeys/email-access.e2e.mjs
node --check e2e/user-journeys/workspace-management.e2e.mjs
git diff --check
& E:\PostgreSQL\16\pgsql\bin\pg_ctl.exe -D E:\pgdata\zoperator -m smart -w -t 12 stop
```

Hosted reads used the following commands. No local credentials or browser profiles are required.

```powershell
foreach($p in '/auth/login','/api/v1/health/ready','/api/v1/auth/session'){ $p; curl.exe -sS -D - -o NUL --max-time 90 "https://z-operator-pilot-c9bh.onrender.com$p" | Select-String '^(HTTP|date:|rndr|x-render|cf-ray|cache-control|content-type)' }
node e2e/d2_hosted_anonymous.e2e.mjs
```

Keep hosted and local environments separate. The local browser scripts generate synthetic accounts. The signed-out hosted script uses GET only. Never commit generated builds, browser state or environment files.
