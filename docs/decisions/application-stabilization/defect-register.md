# Z-Operator — Application Stabilization Defect Register

**Branch:** `fix/full-application-stabilization`
**Original Audited Commit:** `4f05409` (`main`)
**Final Status:** All 23 confirmed defects fixed and regression-verified (`0` unresolved release blockers)

---

## Severity Summary

| Severity | Discovered | Fixed & Verified | Remaining Open |
|---|---:|---:|---:|
| **Critical** | 2 (`AUTH-07`, `B1`) | 2 | 0 |
| **High** | 11 (`AUTH-01`, `AUTH-02`, `PERF-02`, `PERF-05`, `B2`, `B3`, `B4`, `B5`, `B6`, `B7`, `R1-01`) | 11 | 0 |
| **Medium** | 10 (`AUTH-03`, `AUTH-04`, `AUTH-05`, `AUTH-06`, `PERF-01`, `PERF-03`, `PERF-04`, `B8`, `TEST-01..03`, `TEST-04..05`) | 10 | 0 |
| **Total** | **23** | **23** | **0** |

---

## Complete Defect Inventory

### AUTH-01 — Reserved `.test` example email addresses and origins rejected by real HTTP backend
- **Severity:** High
- **Affected component:** Frontend Auth, Team Invitations, Site Scope, and Workflow/Intelligence Forms
- **Original reproduction:** Open `/auth/login`, `/auth/register`, `/auth/recovery`, `/settings/team` (Invite modal), `/settings/security` (Add site), or workflow/corrections inputs in HTTP mode and submit displayed `.test` examples (`operator@example.test`, `portal.example.test`). FastAPI/Pydantic `EmailStr` rejects RFC 2606 `.test` domains with `HTTP 422 VALIDATION_FAILED`.
- **Root cause:** Design-mockup `.test` literals were rendered unconditionally in user-facing `placeholder` and initial form state across both preview and HTTP modes.
- **Changed files:** `src/features/auth/authValidation.ts`, `src/features/auth/SignInPage.tsx`, `src/features/auth/AccountAccessPages.tsx`, `src/features/settings/TeamSettingsPage.tsx`, `src/features/settings/SecurityPrivacyPage.tsx`, `src/features/workflows/WorkflowLibraryPage.tsx`, `src/features/workflows/WorkflowBuilderPage.tsx`, `src/features/intelligence/CorrectionsPage.tsx`, `src/features/intelligence/SkillsPage.tsx`, `src/features/runs/AgentSubtasksPage.tsx`
- **Fix details:** Replaced user-facing HTTP placeholders with validator-compatible examples (`name@company.com`, `teammate@company.com`, `https://portal.company.com`), cleared pre-populated HTTP defaults, added client-side `.test`/`.invalid` guidance in `authValidation.ts`, and kept synthetic `.test` identities gated strictly behind `isPreviewMode`.
- **Regression test:** `src/tests/authAndStartupStabilization.test.tsx`, `e2e/i1_live_foundation.e2e.mjs` (`uiRegistrationFormAndValidation`)
- **Final status:** **FIXED & VERIFIED**

---

### AUTH-02 — Registration and password-reset length policy mismatch (10 vs 12–128 characters)
- **Severity:** High
- **Affected component:** Frontend Account Registration & Password Reset (`/auth/register`, `/auth/reset`)
- **Original reproduction:** Follow UI helper text ("Use at least 10 characters") on `/auth/register` or `/auth/reset` and submit a 10- or 11-character password; backend returns `HTTP 422 VALIDATION_FAILED`.
- **Root cause:** Frontend advertised a 10-character minimum while `RegisterRequest` and `ResetPasswordRequest` in `backend/z_operator/contracts/b1.py` enforce `12–128` characters.
- **Changed files:** `src/features/auth/authValidation.ts`, `src/features/auth/AccountAccessPages.tsx`, `src/features/auth/SignInPage.tsx`
- **Fix details:** Added Unicode code-point counting (`Array.from(password).length`, never trimming whitespace), aligned registration and password-reset helper text, `minLength={12}`, `maxLength={128}`, and client validation to `12–128` characters while keeping `/auth/login` separate (`1–128` characters). Verified boundary lengths `0, 1, 9, 10, 11, 12, 13, 127, 128, 129`.
- **Regression test:** `src/tests/authAndStartupStabilization.test.tsx` (boundary matrix + whitespace + Unicode), `e2e/i1_live_foundation.e2e.mjs`
- **Final status:** **FIXED & VERIFIED**

---

### AUTH-03 — Stale field and server validation errors & race conditions on auth forms
- **Severity:** Medium
- **Affected component:** `SignInPage.tsx`, `AccountAccessPages.tsx`
- **Original reproduction:** Trigger a backend `422` email error and edit the email field; the stale error remained visible while unrelated field errors were either lost or unmapped.
- **Root cause:** Form `onChange` handlers did not clear field-scoped validation errors or map RFC 9457 `problem.field_errors`, and submission handlers lacked monotonic request-sequence guards.
- **Changed files:** `src/features/auth/authValidation.ts`, `src/features/auth/SignInPage.tsx`, `src/features/auth/AccountAccessPages.tsx`
- **Fix details:** Mapped `problem.field_errors` to per-field state, cleared only the edited field's error (plus stale validation banner) while preserving unrelated field errors, and added `submitSeqRef` / `submitting` guards against duplicate clicks and out-of-order responses.
- **Regression test:** `src/tests/authAndStartupStabilization.test.tsx`, `e2e/i1_live_foundation.e2e.mjs`
- **Final status:** **FIXED & VERIFIED**

---

### AUTH-04 — Registration post-submit flow, anti-enumeration copy, and missing UI invitation acceptance / member revocation
- **Severity:** Medium
- **Affected component:** `/auth/register`, `/workspaces`, `/onboarding`, `/settings/team`
- **Original reproduction:** Complete registration in local HTTP mode (where SMTP is optional and newly registered users are `active`), or attempt to accept a team invitation token or revoke a member via the UI.
- **Root cause:** Post-registration CTA routed primarily to `/auth/verify`, `apiClient.acceptInvitation` had no UI modal on `WorkspacesPage`, and `TeamSettingsPage` lacked a `Revoke` member button.
- **Changed files:** `src/features/auth/AccountAccessPages.tsx`, `src/features/auth/WorkspacesPage.tsx`, `src/features/auth/OnboardingPage.tsx`, `src/features/settings/TeamSettingsPage.tsx`
- **Fix details:** Preserved generic `202` anti-enumeration copy ("Registration request received") with a primary `"Continue to sign in"` CTA, added the `"Accept workspace invitation"` modal on `WorkspacesPage`, and added `"Revoke"` member action + `refreshWorkspaceMembership()` on `TeamSettingsPage`.
- **Regression test:** `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journeys A & D)
- **Final status:** **FIXED & VERIFIED**

---

### AUTH-05 — Session renewal calls read-only endpoint, hardcoded Verified badge, and cross-tab logout sync
- **Severity:** Medium
- **Affected component:** `AppProvider.tsx`, `ProfileSettingsPage.tsx`
- **Original reproduction:** Click `"Renew session"` on `/settings/profile` (called `GET /auth/session` instead of `POST /auth/renew`), inspect `"Account status"` for an unverified account (hardcoded `"Verified"`), or sign out in one tab while another tab remained open.
- **Root cause:** `AppContext` lacked a mutating `renewSession()` action, `ProfileSettingsPage` ignored `user.verified_at`, and cross-tab logout broadcast was absent.
- **Changed files:** `src/app/appContext.ts`, `src/app/AppProvider.tsx`, `src/features/settings/ProfileSettingsPage.tsx`, `src/shared/api/client.ts`, `src/shared/api/fixtureClient.ts`
- **Fix details:** Wired `renewSession()` to `POST /api/v1/auth/renew` (rotating `HttpOnly` cookie and `X-CSRF-Token`), rendered `user.verified_at` status honestly, added `BroadcastChannel('zo_auth_channel')` cross-tab logout purge (with zero tokens in `localStorage`), and cleared revoked workspace state on `403`.
- **Regression test:** `e2e/i1_live_foundation.e2e.mjs` (`sessionRenewAndCsrfRotation`, `logoutAndCachePurge`), `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journeys D & E)
- **Final status:** **FIXED & VERIFIED**

---

### AUTH-06 — Password recovery implies email delivery when local SMTP is unconfigured
- **Severity:** Medium
- **Affected component:** `RecoveryPage` (`src/features/auth/AccountAccessPages.tsx`)
- **Original reproduction:** Submit `/auth/recovery` in a local deployment without `ZO_SMTP_HOST`; UI claimed a password reset token had been sent.
- **Root cause:** Confirmation banner overstated outbound email delivery instead of explaining SMTP-conditional local behavior.
- **Changed files:** `src/features/auth/AccountAccessPages.tsx`
- **Fix details:** Updated recovery acknowledgement to preserve account privacy (`202 Accepted`) while explicitly stating that reset emails are delivered only when outbound `ZO_SMTP_*` is configured and providing actionable local-pilot guidance without exposing tokens.
- **Regression test:** `src/tests/authAndStartupStabilization.test.tsx`, `backend/tests/test_auth_email_delivery.py`
- **Final status:** **FIXED & VERIFIED**

---

### AUTH-07 — First-time workspace creator trapped in `/403` Permission Required loop on `/dashboard`
- **Severity:** Critical
- **Affected component:** RBAC Landing & `/dashboard` Route Guard (`src/App.tsx`, `src/shared/security/rbac.ts`, `src/app/RouteGuards.tsx`, `src/features/dashboard/DashboardPage.tsx`)
- **Original reproduction:** Register a brand-new user, sign in, create a workspace (`zo.bootstrap_create_workspace` assigns only the governance `owner` role per separation of duties), and land on `/dashboard` — frontend redirected to `/403`, and clicking `"Go to overview"` looped back to `/403`.
- **Root cause:** Backend `GET /api/v1/workspaces/{id}/dashboard` permits `audit.read` (`owner`/`auditor`), whereas frontend `App.tsx` gated `/dashboard` to `['read']` (`task.read`/`run.read`) and lacked role-aware default landing resolution.
- **Changed files:** `src/shared/security/rbac.ts`, `src/app/RouteGuards.tsx`, `src/App.tsx`, `src/app/AppShell.tsx`, `src/features/dashboard/DashboardPage.tsx`, `src/features/system/SystemStatePages.tsx`
- **Fix details:** Aligned `/dashboard` `RoleGuard` to `['read', 'admin', 'auditor']`, added a `"Governance-only role active"` guidance banner on `DashboardPage` linking to `/settings/team`, and added `resolveDefaultLandingPath` routing 0-workspace users to `/workspaces`, `approver`-only users to `/approvals`, and `editor`-only users to `/workflows`.
- **Regression test:** `src/tests/authAndStartupStabilization.test.tsx`, `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journeys A & D)
- **Final status:** **FIXED & VERIFIED**

---

### PERF-01 — Silent skeleton on delayed/unreachable session bootstrap and unbounded HTTP fetch
- **Severity:** Medium
- **Affected component:** `ProtectedRoute` (`src/app/RouteGuards.tsx`), `HttpApiClient` (`src/shared/api/httpClient.ts`)
- **Original reproduction:** Simulate a 6-second `/api/v1/auth/session` delay; UI showed a blank skeleton with `0` `role="status"` announcements and no retry or sign-in escape control for 6.7 seconds.
- **Root cause:** `ProtectedRoute` rendered an unlabeled `SkeletonBlock`, and `HttpApiClient.request` had no default timeout when callers omitted `AbortSignal`.
- **Changed files:** `src/app/RouteGuards.tsx`, `src/shared/api/httpClient.ts`
- **Fix details:** Added bounded `15_000 ms` default request timeout with composed `AbortSignal`, rendered an accessible `role="status"` `"Restoring workspace session…"` card immediately, and surfaced `"Retry session check"` + `"Continue to sign in"` controls after `2,200 ms` (cutting usable sign-in time under a 6s stall from `6,705.6 ms` to `3,398.5 ms`, `-49.3%`).
- **Regression test:** `src/tests/authAndStartupStabilization.test.tsx`, `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journey E)
- **Final status:** **FIXED & VERIFIED**

---

### PERF-02 — `238.4 kB` `fixtures-*.js` bundle eagerly downloaded in production HTTP mode
- **Severity:** High
- **Affected component:** Frontend Code Splitting & Adapter Factory (`vite.config.ts`, `src/shared/api/adapterFactory.ts`, `DashboardPage.tsx`, `LiveRunPage.tsx`, `FormMappingPage.tsx`)
- **Original reproduction:** Build production HTTP bundle (`VITE_API_MODE=http npm run build`) and open `/auth/login`; browser downloaded `790.9 kB` of initial JS including `fixtures-C1LwL-bZ.js` (`238.4 kB`).
- **Root cause:** Static imports of `fixtureClient.ts` / `milestone2Fixtures.ts` plus Rolldown merging `contracts.ts` and `api/client.ts` into the `fixtures` chunk group in `vite.config.ts`.
- **Changed files:** `vite.config.ts`, `src/shared/api/adapterFactory.ts`, `src/app/AppProvider.tsx`, `src/features/dashboard/DashboardPage.tsx`, `src/features/runs/LiveRunPage.tsx`, `src/features/runs/FormMappingPage.tsx`
- **Fix details:** Added synchronous `createHttpAdapterBundle()` with lazy `import('./fixtureClient')` only when preview mode is requested, removed static fixture imports from feature pages, and added a dedicated `contracts` chunk group before `fixtures` in `vite.config.ts`. Initial HTTP JS dropped from **`790.9 kB` to `586.3 kB` (`-204.6 kB` / `-25.9%`)** with `0 B` of `fixtures-*.js` loaded in HTTP mode.
- **Regression test:** `perf_after.json` benchmark & `e2e/hardening.e2e.mjs` (`httpAdapterActiveByDefault`)
- **Final status:** **FIXED & VERIFIED**

---

### PERF-03 — Duplicate `GET /runs` startup query on `/dashboard`
- **Severity:** Medium
- **Affected component:** `src/features/dashboard/DashboardPage.tsx`
- **Original reproduction:** Restore an authenticated session on `/dashboard`; frontend issued 5 startup API calls including a redundant `GET /runs` alongside `GET /dashboard` (which already returns `recent_runs`).
- **Root cause:** Unconditional `useQuery(['runs', ...])` in `DashboardPage.tsx`.
- **Changed files:** `src/features/dashboard/DashboardPage.tsx`
- **Fix details:** Derived recent runs directly from `dashboardQuery.data.recent_runs`, reducing authenticated dashboard bootstrap requests from **5 to 4**.
- **Regression test:** `perf_after.json` (`authenticated_restore_api_sequence`)
- **Final status:** **FIXED & VERIFIED**

---

### PERF-04 — Sequential `db.auth_tx()` connection pool checkouts per authenticated API request
- **Severity:** Medium
- **Affected component:** `backend/z_operator/api/dependencies.py`, `backend/z_operator/api/routes/auth.py`, `backend/z_operator/api/routes/streams.py`
- **Original reproduction:** Every workspace-scoped API request acquired `db.auth_tx()` twice (once in `require_session`, once in `require_workspace_member`), doubling pool churn under parallel frontend queries.
- **Root cause:** Unconsolidated auth/membership helper transactions.
- **Changed files:** `backend/z_operator/api/dependencies.py`, `backend/z_operator/api/routes/auth.py`, `backend/z_operator/api/routes/streams.py`
- **Fix details:** Added `authenticate_session_on_conn` and consolidated session + workspace membership verification into a single `db.auth_tx()` transaction checkout.
- **Regression test:** `backend/tests/test_b1_api.py`, `perf_after.json`
- **Final status:** **FIXED & VERIFIED**

---

### PERF-05 — PostgreSQL RLS per-row `SECURITY DEFINER` evaluation causing `>1,000 ms` multi-workspace queries
- **Severity:** High
- **Affected component:** PostgreSQL Row-Level Security Policies (`backend/migrations/versions/0008_rls_initplan_performance.py`)
- **Original reproduction:** Run `EXPLAIN ANALYZE` on tenant capability/list queries as workspace rows accumulate (`~50+` workspaces); a single `zo.has_capability` / `GET /workspaces/{id}/me` query took **`1,043.5 ms`**.
- **Root cause:** `0002_rls_roles_and_seed.py` created `*_write FOR ALL` policies (evaluated on every `SELECT` alongside `*_select`) and called `zo.ctx_principal_valid()` / `zo.has_capability(...)` bare instead of wrapped in `(SELECT ...)` PostgreSQL `InitPlan` scalar subqueries.
- **Changed files:** `backend/migrations/versions/0008_rls_initplan_performance.py`
- **Fix details:** Authored reversible Alembic migration `0008_rls_initplan_performance` (preserving all `90` tables and `85` `FORCE ROW LEVEL SECURITY` tables), splitting `*_write` into `INSERT`/`UPDATE`/`DELETE` and wrapping transaction-constant context calls in `(SELECT ...)` `InitPlan` subqueries. `EXPLAIN ANALYZE` dropped from **`1,043.5 ms` to `10.98 ms` (~`95×` faster)**.
- **Regression test:** `backend/tests/test_schema_and_rls.py::test_alembic_downgrade_and_reapply_roundtrip`, `perf_after.json`
- **Final status:** **FIXED & VERIFIED**

---

### B1 — Scheduled workflows with missing field `label` break `/tasks`, `/datasets`, and `/reports` with HTTP 500
- **Severity:** Critical
- **Affected component:** Backend Workflow Reuse, Scheduling, Worker Engine, and Task/Dataset/Report Read Serialization
- **Original reproduction:** Publish and schedule a workflow whose `output_schema.fields` omits `label` (`{"key": "enquiry_id", "type": "string", "required": true}`), execute via worker, then call `GET /tasks`, `GET /datasets`, or `GET /reports` — all failed with `HTTP 500 INTERNAL_ERROR` (`FieldDefDTO.label` missing).
- **Root cause:** Workflow draft/version validation permitted `fields` entries without `label`, while `FieldDefDTO` (`contracts/b2.py`) required `label` strictly during read serialization.
- **Changed files:** `backend/z_operator/contracts/b2.py`, `backend/z_operator/application/workflow_reuse.py`, `backend/z_operator/api/routes/workflows.py`, `backend/z_operator/application/scheduling_monitoring.py`, `backend/z_operator/worker/engine.py`, `backend/z_operator/api/routes/tasks.py`, `backend/z_operator/api/routes/outputs.py`
- **Fix details:** Implemented mechanical `key` fallback normalization (`normalize_stored_field_defs`, `normalize_stored_output_spec`, `normalize_workflow_field_schema` — zero invented prose) across workflow creation/update, scheduled task creation, worker dataset creation, and read deserialization for historical stored rows.
- **Regression test:** `backend/tests/test_stabilization_regressions.py` (`test_b1_scheduled_workflow_without_field_label_preserves_lists`, `test_b1_historical_stored_records_missing_label_remain_readable`), `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journey C)
- **Final status:** **FIXED & VERIFIED**

---

### B2 — Frontend `OutputSpecWireSchema` rejects nullable `output_spec.filters` and `output_spec.format`
- **Severity:** High
- **Affected component:** `src/shared/types/contracts.ts`, `src/shared/api/httpClient.ts`
- **Original reproduction:** Open `/tasks` when any task has `output_spec.filters: null`; frontend displayed `Response contract validation failed`.
- **Root cause:** `OutputSpecWireSchema` used `.optional()` instead of `.nullish()` for `filters` and `format` (and `InputRefWireSchema` for `artifact_id` / `credential_id`).
- **Changed files:** `src/shared/types/contracts.ts`, `src/shared/api/httpClient.ts`
- **Fix details:** Updated nullable wire fields in `OutputSpecWireSchema` and `InputRefWireSchema` to `.nullish()` with clean UI normalization.
- **Regression test:** `src/tests/phase4ContractsStabilization.test.tsx`, `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journey B)
- **Final status:** **FIXED & VERIFIED**

---

### B3 — Embedded `RunSnapshot` `steps` and `session` fail Zod validation on `/runs` and nested run views
- **Severity:** High
- **Affected component:** `src/shared/api/wireResponses.ts`, `src/shared/api/httpClient.ts`, `backend/z_operator/api/routes/runs.py`
- **Original reproduction:** Open `/runs`, `/runs/:id`, `/runs/:id/verification`, or `/runs/:id/mappings` for a real run with steps; HTTP `GET /runs/{id}` returned `200`, while frontend threw `Response contract validation failed` on `steps.0`.
- **Root cause:** `HttpApiClient.getRun` and `getRunSnapshot` parsed `GET /runs/{id}` directly against UI `RunSnapshotSchema` instead of adapting wire `RunStepDTO` and `BrowserSessionDTO`, and backend `runs.py` left `SnapshotDTO.session` unpopulated.
- **Changed files:** `src/shared/api/wireResponses.ts`, `src/shared/api/httpClient.ts`, `backend/z_operator/api/routes/runs.py`
- **Fix details:** Added `wire.snapshot` in `wireResponses.ts` (composing `RunSchema`, `wire.step`, and `wire.session` without fabricating `risk`, which maps honestly to `'unknown'`), wired `getRun`/`getRunSnapshot` to `wire.snapshot`, and populated `SnapshotDTO.session` from `zo.browser_sessions` in `runs.py`.
- **Regression test:** `src/tests/phase4ContractsStabilization.test.tsx`, `e2e/i2_core_operator.e2e.mjs`, `e2e/stabilization_journeys_and_routes.e2e.mjs`
- **Final status:** **FIXED & VERIFIED**

---

### B4 — Missing `next_cursor` when `has_more=true` on `GET /datasets/{id}/rows` and workspace list endpoints
- **Severity:** High
- **Affected component:** `backend/z_operator/api/security.py`, `backend/z_operator/api/routes/outputs.py`, and 15 additional list route modules
- **Original reproduction:** Query `GET /datasets/{id}/rows?limit=1` on a multi-row dataset; backend returned `has_more: true, next_cursor: null`, disabling Next pagination in the UI.
- **Root cause:** `list_dataset_rows` and several B2–B7 list routes returned `next_cursor=None` without HMAC cursor encoding/decoding.
- **Changed files:** `backend/z_operator/api/security.py`, `backend/z_operator/api/routes/outputs.py`, `runs.py`, `tasks.py`, `workflows.py`, `approvals.py`, `schedules_triggers.py`, `employees_goals_agents.py`, `simulations_recovery.py`, `recordings_discovery.py`, `skills_corrections.py`, `notifications_retention.py`, `credentials.py`, `devices_runner.py`, `roi_usage.py`, `sessions_forms.py`, `models.py`
- **Fix details:** Added `encode_int_cursor`/`decode_int_cursor` and `encode_str_cursor`/`decode_str_cursor` alongside `encode_cursor`/`decode_cursor`, and wired keyset `cursor` continuation across all 38 `limit`-paginated `PageResponse` endpoints.
- **Regression test:** `backend/tests/test_stabilization_regressions.py` (`0, 1, 2, 5, 6, 10, 11, 25, 100` rows + across-API sweep), `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journey B)
- **Final status:** **FIXED & VERIFIED**

---

### B5 — Dataset row status filtering ignored by backend
- **Severity:** High
- **Affected component:** `backend/z_operator/api/routes/outputs.py`, `src/shared/api/httpClient.ts`, `src/features/datasets/DatasetsPage.tsx`
- **Original reproduction:** Filter dataset rows by status (`qualified` or `closed`); backend ignored `status` and returned unfiltered rows.
- **Root cause:** `outputs.py:list_dataset_rows` omitted Document 05 §3.5 `field`, `op`, `value` filtering parameters while `httpClient.ts` sent unimplemented `status`.
- **Changed files:** `backend/z_operator/api/routes/outputs.py`, `src/shared/api/httpClient.ts`, `src/features/datasets/DatasetsPage.tsx`
- **Fix details:** Implemented server-side Document 05 §3.5 `field`, `op` (`eq`, `ne`, `contains`, `exists`), `value` JSONB filtering (plus `status` convenience alias and strict `verification` enum validation) bound into HMAC pagination cursors, and reset pagination cursors on filter change in `DatasetsPage.tsx`.
- **Regression test:** `backend/tests/test_stabilization_regressions.py`, `backend/tests/test_b2_core_operator.py`, `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journey B)
- **Final status:** **FIXED & VERIFIED**

---

### B6 — Report generation drops verification-summary choice, uses invalid default field key, and stubs empty preview
- **Severity:** High
- **Affected component:** `src/features/reports/ReportsPage.tsx`, `src/shared/api/httpClient.ts`, `src/shared/api/wireResponses.ts`, `backend/z_operator/worker/engine.py`, `backend/z_operator/application/reports.py`
- **Original reproduction:** Generate a report on `/reports` in HTTP mode with default fields (`"source reference"` with space caused `422`) or toggle `"Include verification checks and exception summary"` (discarded by `httpClient.ts` and ignored by worker).
- **Root cause:** Invalid space-containing default field key in `ReportsPage.tsx`, dropped `filters.include_verification_summary` in `httpClient.ts`, ignored `rep["parameters"]` in `_handle_report_generate`, and empty `preview_rows` without live dataset row preview.
- **Changed files:** `src/features/reports/ReportsPage.tsx`, `src/shared/api/httpClient.ts`, `src/shared/api/wireResponses.ts`, `backend/z_operator/worker/engine.py`, `backend/z_operator/application/reports.py`
- **Fix details:** Derived default report fields from the selected dataset's valid `field_schema`, preserved `filters.include_verification_summary` end-to-end through `httpClient.ts` -> `zo.reports.parameters` -> `engine.py` -> `generate_report_bytes` (across CSV, XLSX, JSON, and PDF), and wired live dataset preview rows with explicit capability messaging.
- **Regression test:** `backend/tests/test_stabilization_regressions.py::test_b6_report_generation_preserves_fields_and_verification_summary_toggle`, `e2e/stabilization_journeys_and_routes.e2e.mjs` (Journey B)
- **Final status:** **FIXED & VERIFIED**

---

### B7 — Live Run UI claims "Redacted frame captured" and displays synthetic CRM table without retrievable frame image
- **Severity:** High
- **Affected component:** `src/features/runs/LiveRunPage.tsx`, `src/shared/api/httpClient.ts`
- **Original reproduction:** Inspect `/runs/:id` or trigger capture in HTTP mode; UI displayed hardcoded `"Northstar CRM"` table chrome and toasted `"Redacted frame captured"` even when only DOM observation metadata existed (`GET /sessions/{id}/frame` unavailable).
- **Root cause:** `LiveRunPage.tsx` conflated `POST /sessions/{id}/capture` DOM observation metadata with a retrievable redacted screenshot and rendered fixture viewport chrome unconditionally.
- **Changed files:** `src/features/runs/LiveRunPage.tsx`, `src/shared/api/httpClient.ts`
- **Fix details:** Separated DOM observation recording from visual frame retrieval (`GET /sessions/{id}/frame`), removed fake `"Northstar CRM"` viewport chrome in HTTP mode, and displayed honest session metadata + explicit frame-unavailable status whenever no redacted image artifact is available.
- **Regression test:** `src/tests/phase4ContractsStabilization.test.tsx`, `e2e/i2_core_operator.e2e.mjs`
- **Final status:** **FIXED & VERIFIED**

---

### B8 — Fabricated zero fallbacks in `wireResponses.ts` for unmeasured or unavailable metrics
- **Severity:** Medium
- **Affected component:** `src/shared/api/wireResponses.ts`, `src/shared/types/contracts.ts`, and 8 monitoring/analytics UI pages
- **Original reproduction:** Inspect Goal monitors, Discovery, Digital employees, Datasets, Reports, Schedules, Recordings, or Exceptions in HTTP mode when metrics are unmeasured; UI rendered literal `0` instead of `"Not yet measured"` / `"—"`.
- **Root cause:** `wireResponses.ts` substituted `0` for absent wire properties (`current_metric_value`, `remaining_checks`, `observed_value`, `inaccessible_count`, `runs_completed`, `event_count`, `preserved_success_count`).
- **Changed files:** `src/shared/types/contracts.ts`, `src/shared/api/wireResponses.ts`, `GoalsPage.tsx`, `DiscoveryPage.tsx`, `EmployeesPage.tsx`, `DatasetsPage.tsx`, `ReportsPage.tsx`, `SchedulesPage.tsx`, `RecordingsPage.tsx`, `ExceptionsPage.tsx`
- **Fix details:** Made unmeasured view fields nullable (`number | null`), preserved `null` in `wireResponses.ts` (keeping literal `0` strictly for measured zeroes), and rendered honest `"Not yet measured"` / `"—"` labels in UI components.
- **Regression test:** `src/tests/phase4ContractsStabilization.test.tsx`
- **Final status:** **FIXED & VERIFIED**

---

### R1-01 — Intermittent R1 Chromium backend failures (`blocked`) and Windows closed-pipe warnings
- **Severity:** High
- **Affected component:** `backend/z_operator/application/local_browser.py`, `fixture_write_browser.py`, `fixture_write.py`, `backend/z_operator/worker/engine.py`
- **Original reproduction:** Run full sequential `pytest` suite on this 7.73 GB Windows host; `test_r1_fixture_write.py[False]` and `test_r1_local_browser.py` intermittently ended in `blocked` and emitted `ValueError: I/O operation on closed pipe`.
- **Root cause:** Cold Chromium first-launch under Windows Defender occasionally exceeded hardcoded `14s`/`20s` outer caps (despite 45s worker leases) and `2500ms`/`3500ms` action caps; `ThreadingHTTPServer` lacked `allow_reuse_address = True`; and `asyncio.run()` closed Windows `ProactorEventLoop` before Playwright driver pipe callbacks drained.
- **Changed files:** `backend/z_operator/application/local_browser.py`, `backend/z_operator/application/fixture_write_browser.py`, `backend/z_operator/application/fixture_write.py`, `backend/z_operator/worker/engine.py`
- **Fix details:** Added `_ReusableThreadingHTTPServer` (`allow_reuse_address = True`, `daemon_threads = True`), aligned browser launch/action budgets with the 45s worker lease (`min(40, ...)` / `min(38, ...)`), explicitly closed `page`/`context` before `browser.close()`, added `await asyncio.sleep(0.05)` after `async_playwright()` exit to drain Windows Proactor pipe callbacks, and recorded sanitized `error_detail` diagnostics in `engine.py`.
- **Regression test:** 4 consecutive zero-warning passes of `test_r1_fixture_write.py` + `test_r1_local_browser.py` (2 standalone + 2 full 83-test `pytest` runs)
- **Final status:** **FIXED & VERIFIED**

---

### TEST-01..03 — Direct-API-only registration test, `/approvals` heading race, and false-positive/404 route checks
- **Severity:** Medium
- **Affected component:** `e2e/hardening.e2e.mjs`, `e2e/i1_live_foundation.e2e.mjs`, `e2e/i2_core_operator.e2e.mjs`, `e2e/i3_extended_features.e2e.mjs`, `e2e/i4_release_audit.e2e.mjs`, `e2e/stabilization_journeys_and_routes.e2e.mjs`
- **Original reproduction:** `hardening.e2e.mjs` intermittently read stale `Workspaces` `h1` during role switch; `i3` navigated to nonexistent `/settings/vault`, `/settings/devices`, `/settings/workspace` and ignored handled 404/contract error banners; `i1` only tested `/auth/register` via `fetch()`.
- **Root cause:** Generic `waitForSelector('h1')`, `domcontentloaded`-only route checks without heading/banner assertions, and unverified route strings in `i3`.
- **Changed files:** `e2e/hardening.e2e.mjs`, `e2e/i1_live_foundation.e2e.mjs`, `e2e/i2_core_operator.e2e.mjs`, `e2e/i3_extended_features.e2e.mjs`, `e2e/i4_release_audit.e2e.mjs`, `e2e/stabilization_journeys_and_routes.e2e.mjs`
- **Fix details:** Added real browser UI registration form tests (`TEST-01`), deterministic URL + heading + approval-inbox synchronization in `hardening.e2e.mjs` (`TEST-02`), canonical router paths (`/vault`, `/connections`, `/settings/security`, `/workspaces`) + strict contract-banner/HTTP assertions (`TEST-03`), and a new 72-route + Journeys `A–E` HTTP suite.
- **Regression test:** 2 consecutive passes of `npm run test:e2e`, plus `I1–I4` and `stabilization_journeys_and_routes.e2e.mjs`
- **Final status:** **FIXED & VERIFIED**

---

### TEST-04..05 — `VITE_API_MODE=http` contaminating unit tests and missing populated wire contract regressions
- **Severity:** Medium
- **Affected component:** `vitest.config.ts`, `src/tests/authAndStartupStabilization.test.tsx`, `src/tests/phase4ContractsStabilization.test.tsx`, `backend/tests/test_stabilization_regressions.py`
- **Original reproduction:** Running `npm test` in a shell where `VITE_API_MODE=http` remained set caused fixture-mode Vitest unit tests to fail.
- **Root cause:** `vitest.config.ts` did not pin `env.VITE_API_MODE = 'fixture'` for deterministic unit test isolation.
- **Changed files:** `vitest.config.ts`, `src/tests/authAndStartupStabilization.test.tsx`, `src/tests/phase4ContractsStabilization.test.tsx`, `backend/tests/test_stabilization_regressions.py`
- **Fix details:** Pinned `env: { VITE_API_MODE: 'fixture' }` in `vitest.config.ts` (while HTTP unit tests pass explicit `HttpApiClient` / `initialMode="http"`), and added `11` Vitest + `11` Pytest populated wire/DB regression tests + `72`-route / `5`-journey live HTTP E2E coverage (`TEST-05`).
- **Regression test:** `npm test -- --maxWorkers=1` (`144/144` passed) & `pytest` (`82 passed, 1 skipped`)
- **Final status:** **FIXED & VERIFIED**
