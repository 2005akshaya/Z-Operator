# Z-Operator — Phase 8 I3: Extended Features Live Integration (B4–B7 + M3–M5 + R2/R3)

**Milestone:** I3 (`codex/integration-i3-extended-features`, base I2 commit `8d8d12e`)  
**Authority:** Document 12 §2 & §5 (`F03`, `F05`, `F07–F09`, `F12–F16`, `F18–F24`, `F26–F30`), Document 05 + v1.1 Amendments  
**Date:** 24 December 2026  
**Stack Under Test:** Real React UI (`VITE_API_MODE=http`) -> Vite same-origin `/api` proxy -> Live FastAPI (`uvicorn`) -> Real Standalone PostgreSQL Worker (`python -m z_operator.worker`) -> Real PostgreSQL 16.8 (`z_operator_test`, `FORCE RLS`, `ZO_FREE_ONLY=true`)

---

## 1. Implemented Deliverables

- **[e2e/i3_extended_features.e2e.mjs](../../e2e/i3_extended_features.e2e.mjs):** Live full-stack Playwright E2E harness exercising separation of duties, dry-run zero-write simulation, multi-agent subtasks, read-only replay, immutable workflow publication, voice & recording consents, disabled-by-default scheduling, finite goal monitoring, cloud-vault blocking (`403`) vs local keyring (`201`), Ed25519 companion device pairing, all 11 extended B5–B7 workspace collections, and 17 live extended React UI routes.

---

## 2. Executed Verification Results

| Check | Command | Result |
|---|---|---|
| I3 Extended Features Live Full-Stack E2E | `node e2e\i3_extended_features.e2e.mjs` | **4/4 suites passed** (`41s`, `17` live UI routes, `0` `pageerror`s) |
| Frontend TypeScript + ESLint | `npm run typecheck; npm run eslint` | **Passed** (`0` errors) |

### Specific Live Checks Verified (`e2e/i3_extended_features.e2e.mjs`)
- `workspaceSeparationAndInvite`: Created workspace, assigned `owner + operator + workflow_editor + auditor` (deliberately excluding `approver`), invited separate `Approver B` (`POST /invitations` -> `201`), and verified owner-only cannot create tasks without `operator` (`403 SCOPE_DENIED`).
- `dryRunZeroWritesAgentsAndReplay`: Created task, ran async plan generation through standalone worker, confirmed exact digest, executed `kind="dry_run"` through standalone worker + R1 Chromium, verified `0` `change_receipts` (`GET /changes`), `>= 1` persisted specialist subtasks (`GET /runs/{id}/agents`), and `>= 6` read-only replay events (`GET /runs/{id}/replay`).
- `b5b6b7ExtendedApisAndGuards`:
  - Workflow version created -> validated (`200`, `If-Match: "1"`, `Idempotency-Key`) -> published (`200`, `If-Match: "2"`, 64-hex digest).
  - Voice & recording consents granted (`201`) + recording created (`201`).
  - Schedule created (`201`, `enabled === false` by default, pinned to published workflow version) + finite goal monitor created (`201`).
  - Vault security boundary enforced: `storage_mode="encrypted_cloud"` rejected (`403`), `storage_mode="local_keyring"` accepted (`201`).
  - Companion Ed25519 device pairing challenge created (`201`).
  - All 11 extended collections returned `200`: `/templates`, `/discovery/candidates`, `/skills`, `/notifications`, `/notification-preferences`, `/roi/summary`, `/usage`, `/exceptions`, `/audit`, `/deletions`, `/employees`.
- `liveExtendedUiRoutesRendered`: Rendered all 17 extended M3–M5 routes (`/exceptions`, `/history`, `/workflows`, `/templates`, `/recordings`, `/schedules`, `/goals`, `/employees`, `/discovery`, `/skills`, `/notifications`, `/analytics`, `/settings/models`, `/settings/vault`, `/settings/devices`, `/settings/team`, `/settings/workspace`) against the live HTTP backend with `0` uncaught `pageerror`s and `0` fixture toolbars.

---

## 3. Next Gate
Stopping after **I3**. **I4 (Release Integration: full 49-screen manifest audit, responsive 1440/768/390 + axe-core WCAG 2.2 AA verification across preview & HTTP builds, complete 30-feature traceability, and handoff to Phase 9 QA/Security `Q0–Q4`)** awaits explicit approval.
