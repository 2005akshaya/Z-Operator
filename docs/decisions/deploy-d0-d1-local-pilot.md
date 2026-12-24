# Z-Operator — Phase 10 D0 & D1: Local Windows Pilot Readiness & Release Packaging

**Milestone:** D0 + D1 (`codex/deploy-d0-d1-local-pilot`, base Phase 9 QA commit `083da0d`)  
**Authority:** Document 14 §1–§3, Document 13 (`Q0–Q4` conditional local-pilot sign-off)  
**Date:** 24 December 2026  
**Release Scope:** **Local-Only Windows Pilot (`free_only=true`, loopback-only)** — external cloud pilot (`D2`) and final operations handoff (`D3`) remain separate gated milestones.

---

## 1. D0 Readiness Verification

- **Selected QA Baseline:** Commit `083da0d` (`codex/qa-phase9-security-audit`), `0` critical/high findings, [qa-evidence-register-q4.json](qa-evidence-register-q4.json) (`13` passing suites, `0` failures, `3` explicitly disclosed external-provider gates).
- **Verified Local Runtime Versions:**
  - Git `2.56.1.windows.2`
  - Node `v24.18.0` / npm `11.16.0` (locked via `package-lock.json`)
  - Python `3.12.16` (`backend/.venv`, locked via `backend/uv.lock`)
  - Native PostgreSQL `16.8` (`127.0.0.1:5432`, `E:\pgdata\zoperator`, `90` tables / `85` FORCE RLS / `7` least-privilege roles)
  - Playwright Chromium `145.0.7632.6` (`backend/data/playwright`)
- **Secret Hygiene:** `251` Git tracked files checked -> **`0` leaked `.env`, keys, DB dumps, or `dist/` artifacts**.

---

## 2. D1 Reproducible Windows Operational Scripts (`scripts/local/`)

All scripts are loopback-only (`127.0.0.1`), store runtime PIDs/backups exclusively under gitignored `backend/data/`, and were executed and verified on Windows PowerShell 5.1:

| Script | Purpose | Executed Result |
|---|---|---|
| [check-env.ps1](../../scripts/local/check-env.ps1) | Read-only tool, lockfile, extension, companion & Git secret hygiene check | **PASS** (`251` tracked files, `0` leaks) |
| [migrate.ps1](../../scripts/local/migrate.ps1) | Runs `alembic upgrade head` (`-TestDb` optional) & verifies `90` tables / `85` FORCE RLS | **PASS** (`VERIFIED: tables=90/90 force_rls=85/85`) |
| [backup-restore-rehearsal.ps1](../../scripts/local/backup-restore-rehearsal.ps1) | Timestamped backup under `backend/data/backups/` (`pg_dump`/`pg_restore --list` on host, or verified logical snapshot) + SHA-256 checksum | **PASS** (`90` tables, rev `0007_b7_artifacts_rls_returning`, SHA-256 verified) |
| [smoke-local.ps1](../../scripts/local/smoke-local.ps1) | Builds HTTP-mode bundle (`VITE_API_MODE=http`), runs MV3 security (`4/4`), OpenAPI `203/203`, and live I1 Foundation E2E (`9/9`) | **PASS** (`1m03s` end-to-end) |
| [start-local.ps1](../../scripts/local/start-local.ps1) & [stop-local.ps1](../../scripts/local/stop-local.ps1) | Starts/stops FastAPI (`127.0.0.1:8000`), standalone worker (`python -m z_operator.worker`), and Vite HTTP preview (`127.0.0.1:4173`) with PID tracking in `backend/data/pids.json` | Verified script syntax & loopback bindings |

---

## 3. Exact Local Pilot Startup Commands (Windows PowerShell)

```powershell
# 1. Verify environment & secret hygiene
.\scripts\local\check-env.ps1

# 2. Apply and verify PostgreSQL migrations (90 tables, 85 FORCE RLS)
.\scripts\local\migrate.ps1

# 3. Build HTTP-mode UI bundle & run smoke check
.\scripts\local\smoke-local.ps1

# 4. Start loopback local stack (Web UI at http://127.0.0.1:4173)
.\scripts\local\start-local.ps1

# 5. Backup rehearsal & clean shutdown
.\scripts\local\backup-restore-rehearsal.ps1
.\scripts\local\stop-local.ps1
```

---

## 4. Next Gates
Stopping after **D0 + D1**.
- **D2 (Conditional Free Cloud Pilot):** Recommended architecture is **Render Free (FastAPI serving compiled `dist/` same-origin) + Supabase Free PostgreSQL** (skipping Netlify due to WebSocket/cookie origin constraints), gated on owner-verified zero-cost accounts.
- **D3 (Operations, Incident/Rollback Runbooks & Final Handoff Sign-Off):** Awaits explicit approval.
