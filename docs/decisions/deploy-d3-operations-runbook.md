# Z-Operator — Phase 10 D3: Operations, Backup/Restore, Rollback & Incident Runbook

**Milestone:** D3 (`codex/deploy-d3-operations-handoff`, base `cd93c9c`)  
**Authority:** Document 14 §5–§6, Document 13, `AGENTS.md`  
**Date:** 24 December 2026  
**Operating Profile:** Local Windows Pilot (`127.0.0.1`, `free_only=true`) + Conditional Hosted Packaging (`Dockerfile` for Render Free + Supabase Free PostgreSQL/Storage)

---

## 1. Routine Local Pilot Operations (Windows PowerShell)

| Operation | Verified Command | Notes |
|---|---|---|
| Preflight & secret hygiene | `.\scripts\local\check-env.ps1` | Confirms Git/Node/Python/.venv/Playwright/MV3/companion & `0` tracked secrets |
| Apply & verify migrations | `.\scripts\local\migrate.ps1` (`-TestDb` for test DB) | Runs `alembic upgrade head` & asserts `90` tables + `85` `FORCE RLS` |
| Start local stack | `.\scripts\local\start-local.ps1` | Starts FastAPI (`127.0.0.1:8000`), standalone worker, and Vite HTTP preview (`127.0.0.1:4173`) |
| Stop local stack | `.\scripts\local\stop-local.ps1` | Stops tracked PIDs from `backend/data/pids.json` |
| Smoke verification | `.\scripts\local\smoke-local.ps1` | Builds `VITE_API_MODE=http`, runs MV3 (`4/4`), OpenAPI `203/203`, live I1 (`9/9`) |
| Backup rehearsal | `.\scripts\local\backup-restore-rehearsal.ps1` | Writes timestamped dump/snapshot to gitignored `backend/data/backups/` + SHA-256 checksum |

---

## 2. Incident Response Matrix (Document 14 §5)

| Event | Immediate Operator Action |
|---|---|
| **1. Health / Readiness Failure** | Query `GET /api/v1/health/live` and `GET /api/v1/health/ready`. If DB is unreachable, stop accepting new runs; verify native PostgreSQL 16.8 (`E:\pgdata\zoperator`) is listening on `127.0.0.1:5432`. Never expose DB URLs or stack traces externally. |
| **2. Quota / Capacity Exhaustion** | Inspect `GET /api/v1/workspaces/{id}/quota` and `GET /usage`. Free-only policy (`ZO_FREE_ONLY=true`) is immutable — allow runs to pause/block cleanly; **never** enable paid fallback or billing. |
| **3. Worker or Runner Crash / Restart** | Restart via `.\scripts\local\stop-local.ps1` then `.\scripts\local\start-local.ps1`. Worker automatically reclaims expired leases (`fence` incremented). Any in-flight external write is marked `effect='unknown'` + `UNKNOWN_EXTERNAL_EFFECT` exception; reconcile via independent read-only observation — **never blindly retry**. |
| **4. Local Device Offline** | Devices show offline after heartbeat expiry (`45s`). Active leases expire safely; missed schedules follow configured misfire policy (`coalesce_one`/`skip`) with zero silent cloud failover. Re-pair via `POST /devices/pairings` if revoked. |
| **5. Credential or Session Compromise** | (a) Stop active runs (`POST /runs/{id}/commands` `cancel`), (b) revoke compromised member (`PATCH /members/{id}` `status="revoked"`) and device (`POST /devices/{id}/revoke`), (c) rotate `ZO_CSRF_SECRET` & `ZO_CURSOR_SECRET` in local ignored `backend/.env`, (d) wipe Windows DPAPI companion keystore via revoke, and (e) inspect redacted `GET /audit`. |
| **6. Unauthorized Site / Prompt Injection** | Confirm policy blocked execution (`SCOPE_INVALIDATED` / `POLICY_DENIED`). Preserve redacted run events and verification record; never widen `site_scopes` or `allowed_paths` without owner review. |
| **7. Artifact Storage Full / Retention** | Check disk space under `E:\Zoperator\backend\data\`. Run authorized deletion requests via `POST /api/v1/workspaces/{id}/deletions` (never delete `zo.audit_events` manually). |
| **8. DB Backup & Isolated Restore** | Run `.\scripts\local\backup-restore-rehearsal.ps1`. For full restore: provision a clean isolated PostgreSQL 16.8 database, verify SHA-256 checksum, restore via `pg_restore --clean --if-exists`, verify `90` tables & `85` `FORCE RLS` via `.\scripts\local\migrate.ps1`, and rotate any exposed session/CSRF keys so restored leases cannot duplicate external effects. |
| **9. Safe Release Rollback** | Stop intake (`.\scripts\local\stop-local.ps1`), drain/reconcile active sessions, record current commit & `alembic_version`, check out last verified tag/commit (e.g., `85c6ad0`), and prefer forward-fix schema migrations or verified backup restore — **never** run destructive `alembic downgrade` on live data. |
| **10. MV3 Extension / Companion Update** | Keep unpacked extension (`apps/extension/`) and native host (`companion/host.py`) protocol versions aligned (`v=1`). Revoke old pairing before replacing extension ID; verify `node --test tests\extension\mv3_security.test.mjs` (`4/4`) after any update. |

---

## 3. Redacted Monitoring Checklist

Monitor only safe operational metadata (zero raw DOM, passwords, bearer tokens, or private user prompts in logs):
- API liveness/readiness (`/api/v1/health/live`, `/api/v1/health/ready`) and `X-Request-Id` / RFC 9457 `correlation_id`.
- PostgreSQL job queue depth, lease expiry reclaims, and run verification outcomes (`pass`, `partial`, `unknown`, `blocked`).
- Quota window consumption (`GET /quota`) and `free_only = true` enforcement.
- Disk utilization on `E:\` (`backend/data/artifacts`, `backend/data/backups`, `E:\pgdata\zoperator`).
