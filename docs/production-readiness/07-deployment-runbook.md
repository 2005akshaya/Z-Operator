# Deployment & Rollback Runbook

## 1. Pre-Deploy Gates (Must Pass Before Owner Approval)

1. Verify clean working tree and secret hygiene: `.\scripts\local\check-env.ps1` (`0` leaks).
2. Confirm CI workflow `.github/workflows/ci.yml` passes (`typecheck`, `eslint`, `vitest`, `mv3_security`, `ruff`, `mypy`, `alembic upgrade head`, `pytest`).
3. Confirm `verify_restore.py` passes on PostgreSQL 16 (`90` tables, `342` policies).
4. Record the current live Render deploy ID and commit hash (currently `dep-dcpsjetckfvc73cpcs00` @ `f06b5d2`) as the rollback target.

## 2. Production Deployment Procedure (Requires Explicit Owner Approval)

1. Merge `fix/production-readiness-completion` into `main` via reviewed PR.
2. Trigger manual deploy on Render service `z-operator-pilot` (`autoDeploy: false`). Note: this release includes **zero new Alembic schema migrations** (`0009_groq_public_planner` remains head).
3. Wait for Render deploy status `live` and verify commit SHA matches the merged `main` commit.
4. Run post-deploy health & anonymous browser verification:
   ```powershell
   curl.exe -sS -D - --max-time 120 https://z-operator-pilot-c9bh.onrender.com/api/v1/health/ready
   node e2e\d2_hosted_anonymous.e2e.mjs
   $env:PLAYWRIGHT_BROWSERS_PATH = (Resolve-Path backend\data\playwright).Path
   .\backend\.venv\Scripts\python.exe e2e\reader_smoke.py
   ```
5. Execute disposable pilot-account verification (registration, workspace creation, role separation, dashboard ROI/counts, approval decision, dataset/report download, cleanup).

## 3. Rollback Procedure

1. **Application Rollback:** In Render Dashboard -> `z-operator-pilot` -> **Rollback to `dep-dcpsjetckfvc73cpcs00` (`f06b5d2`)**. Because no schema migration was added in this release, rollback is instantaneous and zero-data-loss.
2. **Database Backup & Restore:** Supabase Free includes no automatic point-in-time backups; run `pg_dump -Fc` before any future schema migration and rehearse restores with `scripts/local/verify_restore.py`.
3. **Isolation Emergency:** On any unexpected cross-tenant or authorization anomaly, pause public registration (`ZO_ALLOW_SELF_REGISTRATION=false`) and rollback immediately.
