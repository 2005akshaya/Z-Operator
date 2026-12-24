# Z-Operator — Phase 8 I2: Core Operator Live Full-Stack Integration

**Milestone:** I2 (`codex/integration-i2-core-operator`, base I1 commit `dbdada5`)  
**Authority:** Document 12 §2–§5 (`F01`, `F02`, `F04`, `F06`, `F10`, `F11`, `F16`, `F17`, `F25`), Document 05 + v1.1 Amendments  
**Date:** 24 December 2026  
**Stack Under Test:** Real React UI (`VITE_API_MODE=http`) -> Vite same-origin `/api` + `/ws` proxy -> Live FastAPI (`uvicorn`) -> Real Standalone PostgreSQL Worker (`python -m z_operator.worker`) -> Real Playwright Chromium `145.0.7632.6` R1 Engine -> Real PostgreSQL 16.8 (`z_operator_test`, `FORCE RLS`, `ZO_FREE_ONLY=true`)

---

## 1. Implemented Deliverables

- **[e2e/i2_core_operator.e2e.mjs](../../e2e/i2_core_operator.e2e.mjs):** Full-stack Playwright E2E harness that spawns FastAPI, the standalone PostgreSQL worker (`--poll-interval 0.25`), and `vite preview` in the same process lifecycle, executing the Document 12 §4 core operator reference workflow end-to-end against `fixtures/browser_sites/synthetic-crm/` (served by R1's authenticated `_serve_fixture` with per-run `HttpOnly` cookie on `ZO_R1_FIXTURE_PORT`).

---

## 2. Executed Verification Results

| Check | Command | Result |
|---|---|---|
| I2 Core Operator Live Full-Stack E2E | `node e2e\i2_core_operator.e2e.mjs` | **5/5 checks passed** (`1m20s`, `2` rows, `13` WS events) |
| Frontend TypeScript + ESLint | `npm run typecheck; npm run eslint` | **Passed** (`0` errors) |

### Specific Live Checks Verified (`e2e/i2_core_operator.e2e.mjs`)
- `workspaceModelsAndQuotas`: Registered & logged in via real React `/auth/login`, created workspace (`201`), granted `owner + operator` roles, authorized loopback synthetic CRM site (`navigate`, `observe`, `read`, `extract`, `screenshot`), and verified live `GET /models/availability` (`200`) and `GET /quota` (`200`).
- `taskPlanWorkerRunAndExtraction`: Created task (`201`), triggered async plan generation (`202`), polled `GET /operations/{id}` until standalone worker completed (`complete`), rejected wrong plan digest (`409 APPROVAL_DIGEST_MISMATCH`), confirmed exact digest (`201`), started run (`201`), and verified standalone worker + Playwright Chromium R1 extracted `2` pending rows (with 1 blank `amount` field honestly marked `runStatus: "partial"`), `3` evidence records (`2` DOM extracts + `1` redacted screenshot), and `13` monotonic read-only replay events.
- `wsStreamAndReconnectReplay`: Connected live browser `WebSocket` over Vite's same-origin proxy (`ws://127.0.0.1:<webPort>/api/v1/workspaces/<wsId>/ws/events`) using a one-use `POST /stream-tickets` (`audience: "web_events"`), received all `13` monotonic `seq` events, disconnected, obtained a fresh ticket, and reconnected with `after_seq="3"` receiving the exact gapless tail.
- `xlsxAndCsvBinaryDownloads`: Requested XLSX & CSV reports (`202`), waited for standalone worker rendering (`status: "ready"`), and downloaded via `GET /reports/{id}/download` (`200`), verifying valid `PK\x03\x04` XLSX ZIP magic bytes and non-empty CSV output.
- `liveUiCoreRoutesRendered`: Rendered `/dashboard`, `/runs/{runId}`, `/datasets`, and `/reports` in Playwright Chromium against the live HTTP backend with `0` uncaught `pageerror`s and `0` fixture-preview toolbars.

---

## 3. Next Gate
Stopping after **I2**. **I3 (Extended Features Live Integration: B4–B7 + M3–M5 + R2/R3 — human approval separation, guarded form write, dry-run simulation, history/recovery, workflows, voice consent, vault, team/RBAC, schedules/goals/employees, notifications, ROI, and extension)** awaits explicit approval.
