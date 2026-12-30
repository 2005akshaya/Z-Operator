# Z-Operator Production-Readiness Audit · Current State (30 December 2026)

## 1. Repository & Deployment Baseline

- **Repository Root:** `E:\Zoperator`
- **Production URL:** `https://z-operator-pilot-c9bh.onrender.com` (Render Free web service `z-operator-pilot`, region `singapore`, `autoDeploy: false`)
- **Last Confirmed Deployed Commit on Production:** `f06b5d2f3dd49715b7bee5c3b6ec602fe3aa0271` (`f06b5d2`, deploy `dep-dcpsjetckfvc73cpcs00`)
- **Verification Branch:** `fix/production-readiness-completion` (branched from `feat/phase2-core-execution` @ `64a38b5`, which incorporated `fix/phase1-account-workspace` @ `dd956bb`..`7c02d6c` on top of `main` @ `f06b5d2`)
- **Database & Storage:** PostgreSQL 16.8 (90 tables in schema `zo`, 85 tables with `ENABLE` + `FORCE ROW LEVEL SECURITY`, 342 RLS policies, Alembic head `0009_groq_public_planner`); local private artifact store / hosted private Supabase Storage bucket `z-operator-artifacts`
- **Extension & Companion:** Manifest V3 `Z-Operator Reader` (`apps/extension/manifest.json` v0.6.1, `activeTab` + `nativeMessaging` + `storage` + `downloads` only, zero `host_permissions`), Windows native companion (`companion/`, DPAPI keystore, Ed25519 pairing, `dist/z-operator-reader.zip`)

## 2. Independent Verification Summary (Post-Final-Edit)

| Check / Suite | Scope | Outcome | Notes |
|---|---|---|---|
| `.\scripts\local\check-env.ps1` | Tracked files & secret hygiene | **PASS** | 359+ tracked files, 0 secret leaks |
| `npm run typecheck` (`tsc --noEmit`) | Frontend TypeScript strict check | **PASS** | 0 errors |
| `npm run eslint` (`eslint .`) | Frontend + extension lint | **PASS** | 0 errors after excluding gitignored `test-results/**` & `playwright-report/**` |
| `npm test -- --maxWorkers=1` (Vitest) | 15 test files | **PASS** | **181 / 181** tests passed (100%) |
| `node tests\extension\mv3_security.test.mjs` | MV3 manifest, origin revocation, sanitizer | **PASS** | **4 / 4** tests passed |
| `.\backend\.venv\Scripts\pytest.exe tests -v` | Companion unit tests (`tests/test_form_task.py`, `tests/test_task_plan.py`) | **PASS** | **33 / 33** tests passed |
| `ruff check z_operator tests` | Backend lint & security rules | **PASS** | All checks passed |
| `mypy z_operator tests` | Backend strict typing (`101` files) | **PASS** | 0 errors (fixed from 52 baseline errors) |
| `pytest -v --tb=short` (`ZO_PG_PORT_OVERRIDE=45432`, `ZO_D1_NATIVE_SMOKE=true`) | Full PostgreSQL 16 + RLS + Worker + Native + Playwright suite | **PASS** | **119 passed, 1 skipped** (`test_d2_private_pilot.py` requires live `ZO_D2_PILOT_RUN=true` Supabase env) |
| `node e2e\user-journeys\run-all.e2e.mjs` | 5 sequential real-browser Playwright suites (`VITE_API_MODE=http` -> Uvicorn -> PG16 -> Worker -> R1 Chromium) | **PASS** | **5 / 5 suites passed** (`auth-and-onboarding`, `schedule-lifecycle`, `workspace-management`, `core-features-and-persistence`, `extended-business-and-governance`) |
| `.\backend\.venv\Scripts\python.exe e2e\form_smoke.py` | Unpacked MV3 extension + Native Host + TLS form + manual login handoff + restart persistence | **PASS** | All 6 assertions passed (`cancel=0`, `confirmed=1`, `unknown=2` preserved on restart) |
| `.\backend\.venv\Scripts\python.exe e2e\reader_smoke.py` | Packaged MV3 extension against live `https://z-operator-pilot-c9bh.onrender.com/auth/login` | **PASS** | Title, headings, sanitized links, JSON download, manual field selection |
| `.\backend\.venv\Scripts\python.exe scripts\local\verify_restore.py` | Isolated PG16 `initdb` -> `alembic upgrade head` -> `pg_dump -Fc` -> `pg_restore --exit-on-error --single-transaction` | **PASS** | **90 tables**, row counts, **342 policies**, Alembic revision & restore probe verified |
| `node e2e\d2_hosted_anonymous.e2e.mjs` | Live hosted `https://z-operator-pilot-c9bh.onrender.com` signed-out probe (1366px & 390px) | **PASS** | `200 OK` on `/api/v1/health/ready` (`postgres: ready`, `embedded_worker: ready`), `401` + `no-store` on `/auth/session`, `/auth/recovery` -> `/auth/reset`, 0 overflow, 0 page errors |

## 3. Production Blockers Remaining

1. **Branch Fixes Not Yet Deployed to Render Production:** Production at `https://z-operator-pilot-c9bh.onrender.com` still runs commit `f06b5d2` (`autoDeploy: false`). None of the fixes committed on `fix/production-readiness-completion` are live on production until owner-approved deployment.
2. **Hosted External Dependencies Unconfigured / Gated by Policy:**
   - **Live AI Provider:** `ZO_ALLOW_LIVE_PROVIDERS=false` / no `ZO_GROQ_API_KEY` configured on Render; Gemini free tier is ineligible for this account; `ZO_FREE_ONLY=true` forbids paid fallback.
   - **Hosted SMTP Delivery:** Render Free blocks outbound ports `25`, `465`, and `587`; port `2525` transactional SMTP credentials are not configured, so production uses `VITE_RECOVERY_CODE_MODE=true` offline recovery codes and manual invitation links.
   - **Unattended Render Free Execution:** Render Free spins down after ~15 minutes of inactivity and does not support free Always-On Background Workers. While `pg_cron` + `pg_net` wake-up reduces downtime, Render cold starts (observed `502 x-render-routing: no-deploy` / `503 hibernate-pending-wake` for 40–120+ seconds) prevent sub-minute schedule SLAs.
   - **Cloud Browser Execution for Arbitrary Sites:** `ZO_CLOUD_BROWSER_PROVIDER=none`; remote headless cloud browser runs are restricted to the fixed allowlisted public-page monitor (`public_page.py`). Arbitrary customer sites require the local Windows companion + MV3 extension.
