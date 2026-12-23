# Z-Operator — Full-Stack Integration Plan
**Phase 8 | z3Connect | 23 December 2026 | v1.0 | Planned**

## 1. Integration strategy

Two parallel delivery tracks: web frontend milestones M1–M5 + Frontend Hardening (completed and locally verified: 61/61 Vitest tests, ESLint, TypeScript, production build, and Playwright desktop/tablet/mobile + axe-core WCAG 2.2 AA checks; M6 live backend hardening pending); Antigravity backend B0–B7 and runtime R0–R4 (not yet started). One versioned repository, one API contract, separate code ownership. Live backend integration, real PostgreSQL persistence, and real runner/extension execution remain pending. Import actual current code and tests, never regenerate. Document 05 + `docs/05_v1.1_API_Contract_Amendments.md` (203 REST rows) are authoritative for wire fields and methods; 04 for database identity/constraints; 06/07 for UI; 08 is visual reference. Record contract deviations in reviewed change log and update generated shared schemas together.

~~~mermaid
flowchart LR
  F[AI Studio web / feature branches] --> I[Reviewed integration branch]
  E[Antigravity backend B0-B7] --> I
  R[Runner + MV3 extension R0-R4] --> I
  C[Doc 05 + OpenAPI / shared wire contracts] --> I
  I --> T[Real PostgreSQL + local test site + HTTP / WS]
  T --> Q[Phase 9 quality gate]
  Q --> D[Phase 10 release]
~~~

## 2. Synchronization gates

| Gate | Work and dependency | Proof |
|---|---|---|
| I0 — Baseline sync | export AI Studio source, inspect actual git tree and lockfiles, preserve its tests and mockup references; B0; shared contract diff and fixture inventory | source commit hashes, signed-off file ownership and schema snapshot; no merging unresolved overwrites |
| I1 — Live foundation | B1 + M1: actual registration/login/session, account paths according to enabled policy, workspaces/memberships/device status, capabilities | real PostgreSQL and HTTP session; no silent fixture fallback; server role matrix; cross-tenant negative tests |
| I2 — Core operator | B2/B3 + M2 and runner R1: task/clarification/plan preview/confirm, quota/model states, read-only real runs, event/step/log, extraction/report preview and downloads | deterministic local CRM task; authenticated WS reconnect and replay; accurate extraction, evidence and report |
| I3 — Extended features | B4–B7 + corresponding M3–M5 and R2/R3: approval controls, guarded form fill, simulation, history/recovery, reusable workflows, voice, model/vault/team, orchestration, notification/ROI and extension | separate human permission, revocation, real local approval/write test, run replay non-mutating; all 30 feature checks |
| I4 — Release integration | all M1–M6, all B stages, R0–R3; R4 only when validated; actual 49-screen manifest and 23 frame reference audit | no remaining placeholders incorrectly labeled implemented; responsive screenshots, accessibility, contract/E2E runs; conditional cloud capability labels; handoff to Q gates |

Milestone boundaries follow AI Studio document 07, not invented feature grouping. I1–I3 may overlap after their prerequisites. I4 only after both tracks. Track feature completeness (UI implemented, live API, runtime, end-to-end test, evidence, known limits) separately, not percent from route count.

## 3. HTTP and WebSocket binding

1. Use one explicit apiMode configuration, development fixtures versus actual HTTP. Production build and preview-to-HTTP never simulate missing live endpoint responses; fixture indicators and role switches absent in HTTP. No accidental use of development fixtures at release. Use runtime capability flags from backend only; disabled external providers distinguish unavailable vs failed.
2. Preserve document 05 + v1.1 (`docs/05_v1.1_API_Contract_Amendments.md`) request method, route, DTO, optional/null semantics, required headers, RFC9457 errors and exact wire field names. Generate OpenAPI snapshot from actual validated Pydantic DTOs and contract inventory; compare 203 REST rows (197 v1.0 + 6 v1.1) with baseline 05/05-v1.1; generate or validate frontend TS/Zod shared schemas. Any mismatch fails CI until approved. UUID, RFC3339 UTC, 64-bit decimal strings with BigInt comparison, Decimal values with exact wire precision, quoted If-Match and stable Idempotency-Key when required. Never convert sequence/revision to JS Number. Keep cursor opaque, bounded; do not fake next cursor.
3. Prefer same-origin HTTP/WS via Vite dev proxy and same-origin static hosting/reverse proxy. Local loopback only; hosted TLS Secure HttpOnly session cookie, read-only CSRF bootstrap via `GET /api/v1/auth/session`, CSRF header on all mutations (including `POST /api/v1/auth/renew`), exact Origin allowlist, credentials enabled only for trusted origin. No bearer token in localStorage or URL. Actual session renewal and logout. API backend remains source of truth for membership and capabilities via `GET /api/v1/workspaces/{workspace_id}/me`, including admin-only exclusion of operator/approver actions. UI guards complement but never replace server checks.
4. Sign out/workspace/role change: close event streams, cancel in-flight queries, purge query cache and sensitive client state, revoke/disallow stale subscriptions, fetch authoritative capabilities. Abort stale responses; never merge data from previous tenant.
5. Document 05 WS ticket and event contracts, per-run ordering, durable ledger and resume. Reconnect handles duplicate event, missing sequence, stale retention/re-fetch, lease loss, session revoke, exponential backoff. Apply optimistic updates only for reversible local UI interactions, never claim external effect or confirmed run until server receipt and verification. Distinguish run status from verification.
6. Generic RFC9457 problem display with correlation ID and retry guidance. Test 401, 403, 404, 409 revision/idempotency conflict, 410 stale ticket/cursor, 422 invalid input, 423 locked, 428 missing revision, 429 quota and 503 unavailable per applicable operation. No leakage of tenant existence or credentials. Disable buttons during pending mutation and re-use key for same request; conflict requires reload and explicit decision. 202 shows acceptance, not completion.
7. Fixture scenarios normal, offline, stale_revision, quota_blocked, session_expired, cross_tenant_denied stay development-only for safe review. Integration tests use real API and synthetic accounts, not real CRM/customer data. Error and loading states are required wherever applicable.

## 4. Concrete end-to-end reference

Register/login verified local user, choose a workspace, authorize fixture origin, create a natural-language task: retrieve pending enquiries and produce Excel. User previews actual versioned plan and confirms. Worker claims lease, reads authorized fixture via isolated browser, records observations and typed items; actual live step events feed UI. Verify extraction count/coverage; generate XLSX with formula safety and bounded private download; display run status and independent verification; history replay is read-only. Then separately test updating a synthetic enquiry: capture preview, mandatory scoped approval, preflight grant, external effect verification. Change target or revision before acceptance: old approval fails. Inject lost result: unknown effect, exception and reconciliation; no blind retry. Revoke membership while UI open: REST/WS blocked and local cache cleared. Evidence files use synthetic IDs.

## 5. Feature-to-integration traceability
All IDs and names follow PRD. The named case must actually cross HTTP + appropriate runner; fixture-only is not live completion.

| ID | Feature | Live integration acceptance |
|---|---|---|
| F01 | Smart Dashboard | I2 – dashboard counts and real run summaries |
| F02 | Natural Language Task Assistant | I2 – create/clarify task with scoped inputs |
| F03 | Multilingual Voice Commands | I3 – consent, voice transcription, edit before confirm |
| F04 | Task Plan Preview | I2 – exact versioned plan and confirmation |
| F05 | Live Browser View | I2/I3 – scoped sanitized live frame, expiry |
| F06 | Real-Time Execution Tracker | I2 – step stream ordering and reconnect |
| F07 | Manual Takeover and Task Controls | I3 – pause, safe takeover and handback |
| F08 | Human Approval Centre | I3 – assigned human review, stale approval reject |
| F09 | Intelligent Form Filling | I3 – mapped form fill, actual fixture write and verify |
| F10 | Smart Data Extraction | I2 – paginated data rows with coverage |
| F11 | Automated Report Generation | I2 – generated Excel and other configured formats |
| F12 | No-Code Workflow Builder | I3 – validated/versioned workflow DAG |
| F13 | Record & Automate | I3 – consented extension record and template creation |
| F14 | Workflow Template Library | I3 – template instantiate as authorized workflow |
| F15 | Task Scheduling & Triggers | I3 – scheduled occurrence dedupe and offline status |
| F16 | Task History & Execution Replay | I2/I3 – read-only replay, explicit rerun |
| F17 | AI Model Selection | I2/I3 – eligible model routing, actual quota/reservation and route reason |
| F18 | Secure Credential Vault | I3 – scoped vault enrollment/revoke, no raw secret |
| F19 | Smart Notifications | I3 – real in-app notices, unread state |
| F20 | Team Workspace & Permissions | I1/I3 – workspace roles/policy and revoked membership |
| F21 | Digital Employee Mode | I3 – digital employee with schedule/goal/budget |
| F22 | Proactive Task Discovery | I3 – opt-in discovery, no silent monitoring |
| F23 | Goal-Based Continuous Monitoring | I3 – goal check and bounded continuous monitoring |
| F24 | What-If Simulation & Dry Run | I3 – dry-run comparison, zero writes |
| F25 | Evidence-Based Task Verification | I2/I3 – independent verifier and evidence refs |
| F26 | Intelligent Undo & Recovery | I3 – inverse or manual recovery with conflict and fresh approval |
| F27 | Teach-by-Correction | I3 – correction test + approved skill version |
| F28 | Multi-Agent Collaboration | I3 – typed agents, progress and cancellation |
| F29 | Smart Exception Inbox | I3 – classified exceptions and per-item resolution |
| F30 | Automation ROI Intelligence | I3 – measured vs estimated ROI, actual usage |

## 6. Browser extension and environment integration

Load extension unpacked only after R2 test; use actual stable extension ID, native host, authenticated companion and visible consent. Test web pairing -> extension connected -> local tab authorized -> backend session opens -> real events, and revocation. Confirm extension does not expose API credentials to content script; no broad permissions. Use same approved contract registry and status flags. Local runtime is useable while device/runner online; cloud requires real eligible isolated runner and separately authenticated session. If a cloud operation is unsupported, UI explains why and does not silently switch or upload sensitive local state.

Local config: distinguish WEB_ORIGIN, API_BASE, runner transport URL, database URL, artifact path, optional provider configuration. These labels are illustrative; use final approved names from B0 implementation. Do not deploy dev secrets, enable auth bypass or expose local ports externally. TLS/reverse proxy readiness is Phase 10. Test frontend build once in preview mode and once in HTTP mode against a live server; verify HTTP bundle cannot enable fixture role switch by query parameter or hidden control.

## 7. Handoff checklist and prompt

Each integration gate: exact frontend/backend/extension commit hashes, versioned schema and route diff, commands and logs, fixture data setup/reset, role and security cases, actual screenshots at desktop 1440, tablet 768–1023, phone 390 px and keyboard/reduced motion, browser matrix, unresolved issues. Screenshots are evidence of rendered state only, not functional proof. Every 49-screen route categorized implemented/verified/blocked. Capture feature status independently, do not mark entire product ready until Q4.

> Antigravity: inspect the exported AI Studio frontend and existing backend on the integration branch. Read 01–14 and follow document 12. Plan only the next integration gate I0–I4 and request approval. Do not rewrite frontend styling or navigation. Connect only ready backend endpoints using exact 05 contracts, preserve Zod/RBAC/query-cache/fixture separation, test against real local PostgreSQL and a synthetic browser fixture, and run both preview and HTTP builds. Add tests for invalid scope, replay, stale revision, lost event, sign-out and workspace switching. Report screenshots, commands, pass/fail/blocked, actual commits and remaining screen/feature coverage; then stop. No external site operation, paid provider or cloud deploy without approval.

**Status:** planning only; no source imported, live APIs connected or tests run.
