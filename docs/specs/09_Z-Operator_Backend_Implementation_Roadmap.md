# Z-Operator — Backend Implementation Roadmap
## Phase 6 | Antigravity engineering execution plan

**Company:** z3Connect  
**Prepared for:** Akshaya R.  
**Version:** 1.0 • 23 December 2026  
**Status:** Implementation instructions; backend code, migrations and tests are not yet executed.

### Decision and source baseline

Frontend Milestones 1–5 and the Frontend Hardening & API Contract Alignment phase are complete and locally verified against deterministic fixtures and mocked HTTP/WebSocket contract harnesses (61/61 Vitest tests, `tsc --noEmit`, `eslint .`, production `vite build`, and Playwright desktop/tablet/mobile + axe-core WCAG 2.2 AA checks; live backend integration remains pending Phase 8). Do not regenerate or rewrite the frontend. Backend and browser runtime are to be developed with Google Antigravity against one private/restricted Git repository. Scope remains all 30 user-facing features for individuals and organizations; web + Chromium MV3 extension; independently chosen control plane, browser execution and model inference modes; intelligent multi-model routing; local first followed by conditional zero-cost cloud pilot.

**Authoritative inputs:** 01_Z-Operator_PRD.md (F01–F30, SYS01–SYS12), 02_Z-Operator_Technical_Feasibility.md (POCs P01–P15), 03_Z-Operator_System_Architecture.md (ADR01–12, trust boundaries), 04_Z-Operator_Database_Schema.md (90 tables + v1.1 composite indexes & RLS), 05_Z-Operator_API_Contracts.md v1.0 + `docs/05_v1.1_API_Contract_Amendments.md` (203 REST rows: 197 v1.0 + 6 v1.1 additive, WS, native/runner contracts), 06_Z-Operator_UI_UX_Specification.md (49 screen groups), 07_Z-Operator_Frontend_Development_Prompt.md (six frontend milestones), 08_Z-Operator_High_Fidelity_Mockups.pdf (23 representative frames). Current 01–07 documents reviewed. Document 08 is a visual reference, not a backend artifact. Documents 10–14 accompany this roadmap.

**New phase numbering proposed (no change to approved product scope):** Phase 5 frontend M1–M6; Phase 6 backend B0–B7; Phase 7 runner/extension R0–R4; Phase 8 integration I0–I4; Phase 9 QA Q0–Q4; Phase 10 local release/conditional hosted pilot D0–D3. All milestones are gated, not completion claims. B1 can begin after B0 local tool/contract readiness; external POCs must precede enabling the relevant adapters rather than blocking all deterministic development.

## 1. Development setup and source control

Use a single repository named Z-Operator. Add 01–14 to docs/ (no fabricated versions or modified requirements). Export Google AI Studio frontend once and place reviewed source in apps/web/; do not overwrite concurrent frontend exports. If frontend GitHub repo already exists, clone that private/restricted repo, use separate backend branch/worktree, and first move frontend to apps/web using a reviewed migration commit if necessary. If not created, initialize local repo only; user controls remote creation/access. Never push private keys, actual site state, credentials, browser profiles, local DB dumps, real customer data or .env. Use .gitignore, .env.example variable names only, lockfiles and sanitized fixtures. An earlier unrelated project preference for no .gitignore does not override secret hygiene here.

~~~text
Z-Operator/
  docs/01...14, decisions/, runbooks/, threat-model/
  apps/web/                      # AI Studio export: protected frontend ownership
  apps/extension/                # R milestones; MV3 UI + reviewed runtime
  backend/
    pyproject.toml, lockfile, alembic.ini, migrations/
    z_operator/
      api/routes/, middleware/, dependencies/
      contracts/                 # Pydantic DTOs, problem/event/protocol schemas
      domain/{identity,workspaces,tasks,workflows,runs,approvals,browser_sessions,
              skills,discovery,scheduling,verification,exceptions,recovery,analytics}
      application/               # handlers/use cases; transaction boundaries
      orchestration/{supervisor,nodes,checkpoints,specialist_roles}
      policy/{actions,data_egress,site_scope,quota,grants}
      infrastructure/{db,repositories,queue,event_outbox,models,browser,credentials,
                      artifacts,reports,notifications}
      worker/, scheduler/, observability/
    tests/{unit,integration,contract}
  companion/{pairing,grants,protocol,browser_control,installation,tests}
  packages/{shared-contracts,ui-components}
  fixtures/{synthetic-crm,invoice-portal,test-forms,pagination,adversarial-pages}
  tests/{contract,e2e,isolation,failure-recovery,security,evaluations}
  infra/{local,cloud-pilot,optional-cron-dispatcher}
  scripts/, .github/workflows/, AGENTS.md, README.md, .env.example, .gitignore
~~~

Folders are proposed. Underlying API behavior and SQL constraints remain normative 04–05; don't invent additional routes/tables or change contracts silently. Generated OpenAPI is reviewed against 05 before export to frontend. Choose maintained compatible versions and lock them after local install (no arbitrary date-based version guesses).

| Layer | Approved approach |
|---|---|
| Local runtime | Python 3.12 venv on Windows, Node LTS for existing frontend/extension, PostgreSQL 16+; optional Docker Compose only if installed/licensed and RAM adequate |
| API/DB | FastAPI/Pydantic, Uvicorn, SQLAlchemy 2.x, psycopg, Alembic, relational PostgreSQL RLS |
| Queue/event | PostgreSQL durable jobs, transactional leasing, outbox, due scheduler; no required Redis/Celery/Kafka |
| AI | LangGraph typed supervisor, deterministic nodes, provider adapter registry (Gemini/Groq/Ollama conditional, Whisper/Sarvam conditional); no mandatory paid model |
| Browser | async Playwright local Chromium isolated process, MV3 native runner, remote adapter conditional (document 11) |
| Output | deterministic JSON/CSV/XLSX/PDF (OpenPyXL, ReportLab), private artifact store, verification and source lineage; Pandas only when beneficial |
| Security | Argon2id maintained library; opaque HttpOnly cookie + CSRF, device proof + short scoped credentials, OS keyring/DPAPI or approved encrypted vault; trusted DB context / RLS |
| Test | pytest, real PostgreSQL integration tests, synthetic fixture websites, Vitest/Playwright frontend when available; Ruff/format/type checking as chosen in repo, no claims tests passed without logs |

**Local preflight commands for the developer to run after approving B0 (not executed here):** inspect Python/Node/Postgres/Git versions, available RAM/CPU/VRAM/disk and Chromium; use Python 3.12 venv. Choose native PostgreSQL or existing Docker (do not silently install system software). Example PowerShell:

~~~powershell
git status --short
py -0p
node --version
npm --version
psql --version
Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory
Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores
~~~

Create branch or reviewed worktree in Antigravity only after checking working-tree status and current branch; never destructive reset/force push. Suggested backend branch feature/backend-foundation and later feature/runner, feature/integration; avoid parallel edits to shared contracts; use reviewed merges and commit hashes in handoff. Antigravity project local mode can use repo folders and worktree mode supports isolated changes; check current UI/account availability in Antigravity. Do not enable automatic unrestricted terminal permissions.

## 2. Architecture and control flow

~~~mermaid
flowchart LR
  UI[Existing frontend] -->|cookie, CSRF, REST / WS| API[FastAPI control plane]
  API --> APP[Application use cases]
  APP --> POL[Deterministic policy / grants]
  APP --> DB[(Postgres: tenant/RLS + queue + outbox)]
  W[Durable worker / scheduler] --> DB
  W --> ORCH[LangGraph supervisor]
  ORCH --> ROUTER[Capability and quota router]
  ROUTER --> LOCAL[Local eligible model]
  ROUTER --> CLOUD[Eligible cloud model, conditional]
  ORCH --> POL
  POL -->|Typed scoped single-use action grant| RUN[Paired runner]
  RUN -->|Redacted observation and action receipt| APP
  APP --> VER[Independent verification]
  VER --> ART[Private artifact storage]
  ART --> API
  DB -->|Ordered events| API
~~~

Domain pure logic never imports browser SDK/model provider/HTTP transport. Infrastructure uses ports; application coordinates transactions. Workers do not execute arbitrary commands or model outputs. Every run pins immutable plan, current policy reference, workspace/actor/site, limits, no-cost boundary and execution modes. Browser executor receives typed action grants only; prompt injection is untrusted data. Site allowlist and browser permission both needed. Never log secrets or raw auth state, no raw CDP port, no unrestricted proxy. All public/hosted lanes gated by POC and consent; synthetic fixtures first.

### 2.1 Non-negotiable cross-cutting controls

- **DB and security:** every tenant FK uses (workspace_id,id), RLS ENABLE + FORCE appropriately, service never owner/superuser/BYPASSRLS. Context transaction-local set from verified membership/worker lease, not caller-supplied actor; fail closed if absent. Bootstrap/claim functions live in narrowly granted role, fixed search path, no default public execute. RLS plus application resource ownership, revision lock, same-run nested constraints; verify pool checked out to different tenant does not inherit context. Direct file/WS access authorized separately. Append-only audit, secrets separate from metadata. 
- **Identity:** hashed passwords and opaque random session tokens, expiration/rotation/revoke, current membership/role and policy recheck. Admin alone doesn't grant OP/AP. Explicit scoped assignment and last active owner rule. CSRF, exact Origin, secure cookie configuration on hosted TLS; test localhost exceptions deliberately. Recovery/verification delivery only approved; mock email in fixture mode label. Device protocol separate. 
- **API:** closed Pydantic DTO and enums exactly 05, UUIDs, UTC RFC3339, revision/seq/fence/epoch decimal strings (not JSON number), money/usage Decimal strings. Page default25/max100, replay max500; cursor auth binds actor, workspace, filters and order. C idempotency key, R If-Match quoted revision. 428 absent R, 409 changed revision/body, 404 inaccessible, 403 permitted-visible forbidden, 429 free limit, 410 expired cursor, 202 accepted with durable operation_id; don't cache token or secret response. RFC9457 Problem and correlation ID; never reveal secret or other tenant existence. 
- **State:** use exact run enums from 04–05; verification pass/fail/unknown independent. Worker safe-point acknowledgement; no UI/executor pretending a request completed. Cancel request not proof prior action undone. Terminal states immutable; new run for rerun/recovery. Check every action origin, frame, observation revision, scope, policy, epoch/fence, lease and expiry before dispatch. Grant + approval one-use atomic consume; durable attempt marker before dispatch. An ACK or HTTP 202 isn't proof external effect. Lost result/crash after action -> reconciling, not blind retry. 
- **Events and queue:** process state + run event + outbox committed in same DB txn; per-run monotonic seq, no lock over model/browser/human wait. Claim due job with short SKIP LOCKED txn and lease/fence, renew only current holder; retry budget and deadlines. Checkpoint includes safe refs and run scope, no raw tokens. Outbox at-least-once; recovery handles duplicates/gaps with snapshot + cursor. Scheduler due ticks idempotent, wall clock UTC + IANA schedule timezone/misfire policy; never emulate always-on when asleep. 
- **Router:** no model decides policy. Structured schema proposals revalidated, capabilities, data classification, site egress and budget evaluated before provider request; atomically reserve free units; known actual usage settles, unknown holds; global provider account limits plus tenant limits. Eligible fallback only (same privacy and explicit mode). No provider keys exposed to frontend, no premium models silently chosen. Model availability/route reason recorded. P03 and P04 gate model/voice adapters.
- **Evidence/data:** deterministic read-back of expected vs observed, coverage source timestamps and safe refs; partial/unknown not fabricated. Reports artifact staged, hash/size/MIME checked; escape spreadsheet formulas; private authorized download and removal. Raw secrets/page login never persisted. Retention/erasure execute controlled dependency order with consent withdrawal, invalidate access first, verify cleanup. 
- **Action approval and recovery:** exact normalized proposal includes affected records, intended effect, before/after, scope, digest, nonce, reviewer, version and expiry. Denied/expired/stale approval no dispatch; cannot batch approve unrelated effects. Dry-run no external writes, including hidden submits; replay never browser execution. Compensation supported only when after-state still matches, new guarded run and new approval, no universal undo. 
- **Observability:** sanitized JSON structured logs, stable reason codes/correlation IDs, PII redaction, no browser raw sessions. Audit security decisions and state transitions; no raw prompt/cookies. Do not ship or sync diagnostic data externally without consent.

## 3. Milestones and dependency gates

**B0 — readiness & contract baseline (no application feature yet).** 
- Files: docs/decisions/preflight.md, docs/decisions/contract-gap-register.md, AGENTS.md, README setup outline, repo inventory.
- Inventory actual repo, local hardware, Python/Node/Postgres, current .gitignore/secret state, and committed frontend baseline (Milestones 1–5 + hardening). Verify exact doc names/content. Parse 203 endpoints (197 v1.0 + 6 v1.1) and 90 tables; enumerate schema gaps (see §7), prepare migration graph. Verify dependency versions/licensing. Choose local default with no network calls; plan P01–P06, execute only permitted synthetic/local tests and report blocked external gates. 
- Exit: reviewed plan, known setup and no secret tracked, API/database catalogue and dependency ordering reviewed, no real provider/browser invocation. Do not claim all POCs passed.

**B1 — identity, tenancy, physical schema, API foundation.**
- Files: backend/pyproject.toml, app factory, config, contracts, middleware/problem, auth/workspaces/settings/sites/consents/audit/deletion routes, repositories, Alembic revisions, seed, tests.
- Generate migrations for 90 tables by 04 dependency order; explicit enums/checks/FKs/indexes/RLS/grants; use PostgreSQL integration test with dedicated DB, not SQLite substitute. Application startup config fail closed; migrate separately, no automatic prod admin. Atomic scoped workspace bootstrap. Auth sessions, token hashing, invite/recovery eligibility, RBAC, site/policy/consent, settings, audit, idempotency, operation/status ledger. Health live vs ready. Global model catalog can stay disabled pending B3. 
- Exit: migrations up/down/restore tested against isolated local PG; exact scope of schema and every RLS table covered by positive and negative two-tenant tests, no BYPASSRLS, no secret echo. Auth expiry/CSRF/CORS/role separation, last owner, idempotency concurrency/stale revision, 404 and 403 correct. B1 owns schema infrastructure for all tables; subsequent stages implement domain behavior. 

**B2 — deterministic task/plan/run kernel and read-only fixture vertical slice.**
- Files: task/clarification/plan/run domain, job lease/outbox/checkpoint/WS, app handlers, typed policy engine and read-only runner port, dataset/evidence/artifact/report pipeline baseline, synthetic CRM. 
- Persist intent revisions, field schemas, site scopes, plan graph/digest and confirmation. Deterministic fixture planner (clearly labelled, not AI). Create run/job/event atomic, queued→running→verifying→completed/partial/etc. Claim due job with fences, exactly trace events with sequence/cursor and WS tickets/auth. Implement cancel/stop status guarded and R0/R1 runner interface. Read-only extraction through test adapter then actual R1 local Chromium only after gate. Dashboard scoped counts, dataset rows/source missing fields, report provenance and safe artifact. History/replay read-only, verification separate, recheck safe. Writes remain disabled. 
- Exit: synthetic authorized 3-page fixture expected fields and source evidence, partial coverage when unavailable, generated XLSX/CSV/PDF/JSON roundtrip tests; events replay/reconnect/duplicate, concurrent jobs and lost worker, no writes. Mark B2 kernel tested vs actual R1 browser pending; F02 AI and F05 live capabilities not claimed until B3/R.

**B3 — models, voice, agentic routing and provider budgets.**
- Files: orchestration/nodes/supervisor, infrastructure/models/router, Gemini/Groq/Ollama/speech adapters, model routes/preferences, quotas, model_calls/reservations, voice transcripts, tests/evaluations.
- Typed task analysis and plan proposal via bounded LangGraph; schema validation, deterministic policy, no direct tool execution. Provider interface, per-capability eligibility/health/privacy/route, explicit local/cloud/auto, quota reserve/settle and backoff. Mock adapter for tests only; provider secrets enrollment gated, no-key local supported conditional. Gemini/Groq use synthetic public data only until approved; sensitive context stays eligible local. Implement ASR optional Whisper or approved eligible service; microphone consent and editable transcript handled client, backend processes approved temp artifact, erases according to policy. Tamil/Hindi/English and code-mixed P04, text fallback. 
- Exit: 30+ labelled P03 tasks and forced quota/invalid schema; adapter tests using stubs, actual eligible provider proof separate. No paid or unauthorized egress; privacy block visible. P04 measured intent and correction when provider available, otherwise blocked. Free-account limits record timestamp without secrets, no unconditional availability.

**B4 — guarded interaction, approval, dry-run, exception and compensation.**
- Files: approvals, action proposals/decisions/grants/attempts, sessions/commands/form mappings, simulations, verification/recovery, exceptions, policy and R1/R2 protocol. 
- Implement typed proposal validation, read vs form-edit vs material external effect, exact approval digest + separate reviewer, preflight transactional consumption, command pending/ack and exclusive control. Manual handoff masks all auth frames. Dry-run fixture predictions with no site mutations. Verify actual state under new read authorization; if unknown, reconcile and exception. Item-level retry only verified safe, skip/escalate/correct/resolution; use new run and scoped approval for compensation; unsupported inverse blocked. Credential references/grants/enrollment gated via R1/R2 and local OS keyring; secret endpoint disabled unless reviewed.
- Exit: P07/P08/P09 safety regression against synthetic mutable test site: 0 dry-run writes, no dispatch before approved authorization, changed target/reviewer/nonce/lease/epoch blocked, external conflict blocks inverse, crash uncertainty no duplicates, 95/100 fixture successful and 5 exceptions expected, only failed safe items retried. Actual runner/control features require R signoff.

**B5 — reuse, recording, discovery and skills.**
- Files: workflow versions/DAG validation, templates, recordings/review, correction/skills, discovery, consent retention, services/tests. 
- Validate bounded typed DAG, dependency cycles, input schema, outputs and scope; immutable publication, template instantiate draft. Recording producer is R2; server receives sanitized explicit-consent events, validates sequence + scope, stops on revoke; no secret fields or unrelated tabs. Parameterize draft. Discovery signals minimized; candidates only proposals, no launch. Corrections one-time vs reusable, test and review immutable skill version, use scoped match/correction provenance. No vector DB or fine-tuning requirement. 
- Exit: P10 fixture sequence, consent withdraw/stop and scoped correction, malformed/cyclic graph denied, version pinned across old runs; clone has no inherited site grant, preview and publish do not execute.

**B6 — scheduling, digital employees, finite monitoring and subtasks.**
- Files: scheduler/trigger service, goals & employee duty scopes, agent subtasks, webhook signatures, notifications event planning, tests/failure injection. 
- Create schedules disabled, pinned approved workflow, timezone, finite deadlines/check budget; due claim and unique occurrence key; webhook signed/replay protected and disabled until eligible. Host sleep/missed tick explicit; no duplicate run/replay. Digital employee binds finite scope and reviewed skills/duties. Goal polling read-only unless separately approved, stop met/expired/max budget; model/agent role sharing budget and scope, deterministic supervisor and cancellation; all writes serialized through guard. Agent events provenance and conflicts surface. 
- Exit: P11/P12 event and dependency traces, concurrent claim duplicate suppression, DST, local sleep/restart, finite checks and parent cancel; no actual external webhook delivery until configuration approved, no always-on claim.

**B7 — notifications, analytics, security/operational completion.**
- Files: notification preferences and delivery queue, ROI baselines/snapshots/usage aggregation and export, audit and deletion workflow, actual provider/vault policies; all API endpoint coverage and migration review. 
- In-app recipient scoped, read states, deduped events and safe summaries; external channels optional/blocked until eligible. Baseline Decimal, comparable verified completed items/runs only, elapsed/human effort distinct; gross estimated value vs net unavailable if costs absent. Reports export scoped. Complete protected audit/retention deletion jobs, resource grants, model/credential quotas. Verify every 05 route (including internal runner/protocol endpoints with R ownership) and WS event catalogue; schema constraints all 90; publish generated OpenAPI and contract drift report. Never mark unavailable/unimplemented route successful. 
- Exit: P13/P14 and 30-feature traceability, all configured routes/handlers and security tests executed; missing external capability reported blocked. Phase 8 integration + Phase 9 QA still required; local release and conditional cloud only Phase 10. 

## 4. Parallel delivery with frontend

| Frontend progress | Backend/runner compatible milestone | Integration artifact |
|---|---|---|
| M1–M5 + hardening complete (fixture + mocked HTTP/WS verified) | B0/B1 | validated OpenAPI identity/session/membership/Problem DTOs (`GET /api/v1/auth/session`, `GET /me`); no live auth until gate |
| M2 core operator | B2, B3, B4, R1 | read-only sample task/run + event cursor, then exact approval/control |
| M3 outputs/recovery | B2/B4 | datasets/artifact/download/verification/exceptions/recovery with fixture POCs |
| M4 workflows/reuse | B5/B6, R2 | draft/publish/review, consent, finite schedule goals and specialist timeline |
| M5 settings/ROI/extension | B1/B3/B4/B7, R2/R3 | scoped models, vault, team, notifications, ROI; MV3 runtime distinctly gated |
| M6 hardening | I0–I4, Q0–Q4 | contract diff, UI/API/WS tests, screenshots, real local evidence |

Frontends may consume deterministic fixture adapters while backend is incomplete; HTTP mode never falls back to fixture. Use branch ownership apps/web vs backend/companion; packages/shared-contracts and docs edits reviewed jointly. Share OpenAPI schema snapshots and examples per milestone; don't merge WIP migrations or commit secret data.

## 5. All 30 features — backend ownership and integration exit

| Feature | Primary backend milestone | Backend behavior and gate |
|---|---|---|
| F01 — Smart Dashboard | B2 | Scoped dashboard queries from durable runs/events; no fake counts; P14 |
| F02 — Natural Language Task Assistant | B2/B3 | Structured intent and clarification, bounded model plan; P02/P03 |
| F03 — Multilingual Voice Commands | B3 | Consented ASR/transcript, language and eligibility; P04 |
| F04 — Task Plan Preview | B2/B3 | Immutable plan/digest/confirmation and scope; P03/P07 |
| F05 — Live Browser View | B2/B4 + R1/R2 | Authorized redacted observations/current origin and frame hints; P05/P06 |
| F06 — Real-Time Execution Tracker | B2 | Run state/events, safe progress, sequence/replay; P09 |
| F07 — Manual Takeover and Task Controls | B4 + R1/R2 | Commands with safe-stop and control epoch; P05/P06 |
| F08 — Human Approval Centre | B4 | Policy approval exact scope/nonce/revision and separate reviewer; P07/P13 |
| F09 — Intelligent Form Filling | B4 + R1/R2 | Typed form mappings and missing input guard, submit separately; P02/P07 |
| F10 — Smart Data Extraction | B2 + R1 | Typed rows, coverage/source lineage; P02 |
| F11 — Automated Report Generation | B2/B7 | Report provenance, validated 4 formats, private access; P14 |
| F12 — No-Code Workflow Builder | B5 | Bounded graph, validation, publish immutable version; P10 |
| F13 — Record & Automate | B5 + R2 | Consented redacted recording -> draft; P05/P10 |
| F14 — Workflow Template Library | B5 | Scoped template, instantiate draft; P10 |
| F15 — Task Scheduling & Triggers | B6 | Unique finite due occurrences/timezone, no fake uptime; P12 |
| F16 — Task History & Execution Replay | B2/B4 | Immutable events/checkpoints, read-only replay, fresh rerun; P09 |
| F17 — AI Model Selection | B3 | Eligibility, actual route/quota/reserve; P03 |
| F18 — Secure Credential Vault | B4 + R1/R2 | Credential reference/grants/keyring and revoke; P05/P13 |
| F19 — Smart Notifications | B7 | Recipient notifications, opt-in eligible external channel; P12 |
| F20 — Team Workspace & Permissions | B1/B7 | Server roles/site/policy/tenant RLS/audit; P13 |
| F21 — Digital Employee Mode | B5/B6 | Finite duties + approved scoped skills; P10/P12 |
| F22 — Proactive Task Discovery | B5 + R2 | Explicit consent, minimized signals and draft suggestions; P10 |
| F23 — Goal-Based Continuous Monitoring | B6 | Finite read-only default goal monitor; P12 |
| F24 — What-If Simulation & Dry Run | B4 | No external writes in simulation; P07 |
| F25 — Evidence-Based Task Verification | B2/B4 | Independent expected/observed and pass/fail/unknown; P08 |
| F26 — Intelligent Undo & Recovery | B4 | Supported inverse new approval and state conflict check; P08 |
| F27 — Teach-by-Correction | B5 | Versioned scoped correction with tests and user approval; P10 |
| F28 — Multi-Agent Collaboration | B6 | Supervisor bounded subtasks, shared scope/budget/cancel; P11 |
| F29 — Smart Exception Inbox | B4 | Per-item exception, no retry unknown effect; P09 |
| F30 — Automation ROI Intelligence | B7 | Actual measured vs estimated baseline/gross value, export; P14 |

## 6. Cross-cutting SYS requirements and safety-release criteria

Preserve exact SYS01–SYS12 clauses in PRD section 7. Use its stable IDs in test tracker; do not invent replacement definitions. The PM and coding agent compare each source acceptance requirement, not merely the feature name. Test policy, permissions, privacy, replay/retention, data integrity, recovery and availability across each applicable feature. A gate failure blocks affected operations even if UI is completed. Phase 9 document 13 contains P01–P15, feature acceptance and release tracker.

## 7. Contract review and unresolved decisions

| Gap | Required handling |
|---|---|
| Phase 3 textual schemas, not executable SQL/OpenAPI | Generate actual SQLAlchemy/Alembic/OpenAPI and Pydantic response projections; contract tests enumerate 203 rows (197 v1.0 + 6 v1.1) and 90 tables. Version any approved changes. |
| User/session role/capability projection & CSRF reload | Resolved in Document 05 v1.1 (`GET /api/v1/auth/session` for read-only CSRF bootstrap; `GET /me` for backend-authoritative workspace membership, roles & capabilities projection). Client RBAC remains UI hint only; backend authorization is final. |
| DAG loops and unsupported gestures | v1 bounded DAG/typed branch; bounded repeated validated steps only; explicit gap if PRD requests formal loop syntax. Never interpret arbitrary script. |
| Run-based outputs & v1.1 workspace-level lists | Document 05 v1.1 adds strictly read-scoped `GET /datasets`, `GET /reports`, `GET /changes`, and `GET /deletions` (backed by Document 04 composite indexes & RLS) alongside v1.0 run-scoped routes. Creation/recovery capabilities never implicitly grant read access. |
| Skill version retirement/revert | Use documented status/disable routes; future explicit transition if contract requires, only after change review. |
| ROI net cost | Gross estimate only; net unavailable until explicit approved cost fields. No fabricated cost. |
| Durable grant/attempt/crash boundary | Exact atomic one-use control and independent site verification, same-run relationship. Test duplicate ACK and lost result; external exactly-once not guaranteed. |
| Artifact/frame expiry and quota | Validate actual storage/capture and retention policy; proposed defaults require owner review, no unrestricted URL. |
| Email/webhook, cloud provider and remote runner | Disabled/blocked if absent or not verified. Free tier cannot be assumed always available. |
| Production policy and site authorization | Sensitive data/real work requires organizational approval, consent and verified scope; synthetic only until authorized. |

Stop for owner decision on contract revision, paid usage, new infrastructure, actual site data, non-reversible actions, external disclosure, destructive environment changes or security failures. Maintain docs/decisions/ADR and contract change log with impacted migration, frontend DTO, tests and version. Do not silently add API paths.

## 8. Exact endpoint and table implementation inventories

All rows below are derived from current document 05 and 04, not newly invented. Endpoint milestones assign **primary handler ownership**; shared policies/auth and migration exist in B1, real runner and extension dependencies in Phase 7. This is a tracking list, not an API spec substitute. Status for every route/table is **planned, unimplemented in this documentation turn**. C and R markings preserved. Paths beginning /api/v1 are global; all other ones relative to /api/v1/workspaces/{workspace_id}. 
   
| Phase 3 section | Endpoint | Primary milestone | Review gate |
|---|---|---|---|
| 3.1 | GET /api/v1/health/live | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | GET /api/v1/health/ready | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/register | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/login | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/renew | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/logout | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | GET /api/v1/auth/me | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | PATCH /api/v1/auth/me | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/recovery | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/reset | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/auth/verify-email | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | GET /api/v1/workspaces | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/workspaces C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | POST /api/v1/invitations/accept | B1 | Contract + scoped auth negative + state-specific tests |
| 3.1 | GET /api/v1/models/catalog | B3 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET / | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | PATCH / R | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /settings | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | PATCH /settings R | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /policies | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /policies C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /members | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /invitations C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | DELETE /invitations/{id} C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | PATCH /members/{id} R | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /roles | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /roles C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | PATCH /roles/{id} R | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | PUT /members/{id}/roles R | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /resource-grants | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /resource-grants C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | DELETE /resource-grants/{id} C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /sites | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /sites C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | PATCH /sites/{id} R | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /consents | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /consents C | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /audit | B1 | Contract + scoped auth negative + state-specific tests |
| 3.2 | POST /deletions C | B7 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /deletions/{id} | B7 | Contract + scoped auth negative + state-specific tests |
| 3.2 | GET /operations/{id} | B1 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /dashboard | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /tasks | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | POST /tasks C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /tasks/{id} | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | PATCH /tasks/{id} R | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | DELETE /tasks/{id} R | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /tasks/{id}/clarifications | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | POST /tasks/{id}/clarifications/{qid}/answer C,R | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | POST /tasks/{id}/plan C,R | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /tasks/{id}/plans | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /tasks/{id}/plans/{pid} | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | POST /tasks/{id}/plans/{pid}/confirm C,R | B2 | Contract + scoped auth negative + state-specific tests |
| 3.3 | POST /voice/transcriptions C | B3 | Contract + scoped auth negative + state-specific tests |
| 3.3 | GET /voice/transcriptions/{id} | B3 | Contract + scoped auth negative + state-specific tests |
| 3.3 | PATCH /voice/transcriptions/{id} R | B3 | Contract + scoped auth negative + state-specific tests |
| 3.3 | DELETE /voice/transcriptions/{id} R | B3 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /runs C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id} | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/steps | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/items | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/events | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /runs/{id}/commands C,R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/commands/{cid} | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /runs/{id}/rerun C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/sessions | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /runs/{id}/sessions C,R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /sessions/{id} | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /sessions/{id}/frame | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /sessions/{id}/capture C | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /sessions/{id}/auth-handoff C | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /sessions/{id}/release C | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/form-mappings | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | PATCH /form-mappings/{id} R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/agents | B6 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /runs/{id}/replay | B2 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /approvals | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | GET /approvals/{id} | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.4 | POST /approvals/{id}/decisions C,R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /runs/{id}/datasets | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /datasets/{id} | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /datasets/{id}/rows | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | POST /artifacts C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /artifacts/{id} | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /artifacts/{id}/download | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | DELETE /artifacts/{id} C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | POST /runs/{id}/reports C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /runs/{id}/reports | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /reports/{id} | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /reports/{id}/download | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | DELETE /reports/{id} C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /runs/{id}/evidence | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | GET /runs/{id}/verification | B2 | Contract + scoped auth negative + state-specific tests |
| 3.5 | POST /runs/{id}/verification C | B2 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /workflows | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /workflows C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /workflows/{id} | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | PATCH /workflows/{id} R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /workflows/{id}/versions | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /workflows/{id}/versions C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /workflows/{id}/versions/{vid} | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | PATCH /workflows/{id}/versions/{vid} R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /workflows/{id}/versions/{vid}/validate C,R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /workflows/{id}/versions/{vid}/publish C,R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /workflows/{id}/clone C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /templates | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /templates C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | PATCH /templates/{id} R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /templates/{id}/instantiate C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /recordings | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /recordings C | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.6 | GET /recordings/{id}/events | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /recordings/{id}/stop C,R | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.6 | POST /recordings/{id}/convert C,R | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.6 | DELETE /recordings/{id} R | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /schedules | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /schedules C | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /schedules/{id} | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | PATCH /schedules/{id} R | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | DELETE /schedules/{id} R | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /schedules/{id}/occurrences | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /schedules/{id}/test-trigger C,R | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /schedules/{id}/webhook-key C,R | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /triggers/{schedule_id}/webhook | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /employees | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /employees C | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /employees/{id} | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | PATCH /employees/{id} R | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /employees/{id}/runs | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /discovery/candidates | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /discovery/candidates/{id}/decision C,R | B5 / R2 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /goals | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | POST /goals C | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /goals/{id} | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | PATCH /goals/{id} R | B6 | Contract + scoped auth negative + state-specific tests |
| 3.7 | GET /goals/{id}/checks | B6 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /models/availability | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /models/preferences | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | PUT /models/preferences R | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /providers | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | PUT /providers/{provider} R | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /providers/{provider}/verify C | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /providers/{provider}/secret R | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /runs/{id}/model-routes | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /quota | B3 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /credentials | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /credentials C | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | PATCH /credentials/{id} R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /credentials/{id}/enroll C,R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /credentials/{id}/secret R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | DELETE /credentials/{id} R | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /credentials/{id}/grants | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /credentials/{id}/grants C | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | DELETE /credentials/{id}/grants/{gid} C | B4 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /notifications | B7 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /notifications/{id}/read C | B7 | Contract + scoped auth negative + state-specific tests |
| 3.8 | POST /notifications/read-all C | B7 | Contract + scoped auth negative + state-specific tests |
| 3.8 | GET /notification-preferences | B7 | Contract + scoped auth negative + state-specific tests |
| 3.8 | PUT /notification-preferences/{channel} R | B7 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /simulations C | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /simulations/{id} | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /runs/{id}/changes | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /changes/{id}/recoveries C | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /recoveries/{id} | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /recoveries/{id}/execute C,R | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /recoveries/{id}/reject C,R | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /corrections | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /corrections C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | PATCH /corrections/{id} R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /skills | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /skills C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | PATCH /skills/{id} R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /skills/{id}/versions | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /skills/{id}/versions C | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /skills/{id}/versions/{vid}/test C,R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /skills/{id}/versions/{vid}/approve C,R | B5 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /exceptions | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /exceptions/{id} | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /exceptions/{id}/resolutions C,R | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /exceptions/{id}/resolutions | B4 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /roi/baselines | B7 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /roi/baselines C | B7 | Contract + scoped auth negative + state-specific tests |
| 3.9 | PATCH /roi/baselines/{id} R | B7 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /roi/summary | B7 | Contract + scoped auth negative + state-specific tests |
| 3.9 | GET /usage | B7 | Contract + scoped auth negative + state-specific tests |
| 3.9 | POST /roi/export C | B7 | Contract + scoped auth negative + state-specific tests |
| 3.10 | GET /devices | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /devices/pairings C | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /devices/pairings/{id}/approve C | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /devices/pairings/{id}/exchange | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /devices/token/renew | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | DELETE /devices/{id} C | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /stream-tickets | B2 / R1 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /runner/messages | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | GET /runner/messages | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.10 | POST /runner/artifacts | R1 / B4 | Contract + scoped auth negative + state-specific tests |
| 3.1 (v1.1) | GET /api/v1/auth/session | B1 | Read-only CSRF/session bootstrap; Origin/Sec-Fetch-Site + no-store + 401 tests |
| 3.2 (v1.1) | GET /me | B1 | Backend-authoritative membership/roles/capabilities projection; separation-of-duties + 404/403 tests |
| 3.2 (v1.1) | GET /deletions | B7 | Admin (`retention.manage`) vs non-admin own-requester RLS + cursor pagination tests |
| 3.5 (v1.1) | GET /datasets | B2 | Explicit `data.read` + `can_read_run` RLS + cursor pagination + whitelisted filter tests |
| 3.5 (v1.1) | GET /reports | B2 | Explicit `data.read`/`report.read` (`report.create` excluded) + `can_read_run` RLS + cursor pagination tests |
| 3.9 (v1.1) | GET /changes | B4 | Explicit `run.read` (`recovery.request` excluded) + `can_read_run` RLS + cursor pagination tests |

### Table migration inventory

All schema tables created through reviewed B1 migrations; feature logic staged as indicated. G = global protected, T = mutable tenant, A = append-only tenant. 04 defines exact columns/keys and invariants. Every table needs migration/FK/index and access review; tenant rows FORCE RLS and privilege checks.

| # | Table | Scope | Primary feature milestone |
|---|---|---|---|
| 01 | users | G | B1 |
| 02 | auth_sessions | G | B1 |
| 03 | account_tokens | G | B1 |
| 04 | workspaces | G | B1 |
| 05 | permissions | G | B1 |
| 06 | model_catalog | G | B3 |
| 07 | memberships | T | B1 |
| 08 | roles | T | B1 |
| 09 | role_permissions | T | B1 |
| 10 | member_roles | T | B1 |
| 11 | resource_grants | T | B1 |
| 12 | invitations | T | B1 |
| 13 | policy_versions | A | B1 |
| 14 | workspace_settings | T | B1 |
| 15 | site_scopes | T | B1 |
| 16 | devices | T | B4 / R1–R2 |
| 17 | pairing_requests | T | B4 / R1–R2 |
| 18 | device_tokens | T | B4 / R1–R2 |
| 19 | credential_refs | T | B4 / R1–R2 |
| 20 | credential_grants | T | B4 / R1–R2 |
| 21 | model_preferences | T | B3 |
| 22 | provider_connections | T | B3 |
| 23 | artifacts | T | B2 |
| 24 | tasks | T | B2 |
| 25 | task_sites | T | B2 |
| 26 | task_inputs | T | B2 |
| 27 | voice_transcripts | T | B3 |
| 28 | clarifications | T | B2 |
| 29 | workflows | T | B5 |
| 30 | workflow_versions | T | B5 |
| 31 | templates | T | B5 |
| 32 | plan_versions | A | B2 |
| 33 | plan_confirmations | A | B2 |
| 34 | employees | T | B6 |
| 35 | schedules | T | B6 |
| 36 | trigger_occurrences | T | B6 |
| 37 | goal_monitors | T | B6 |
| 38 | runs | T | B2 |
| 39 | browser_sessions | T | B4 / R1–R2 |
| 40 | browser_observations | A | B4 / R1–R2 |
| 41 | run_steps | T | B2 |
| 42 | run_items | T | B2 |
| 43 | agent_subtasks | T | B6 |
| 44 | jobs | T | B2 |
| 45 | action_proposals | A | B4 |
| 46 | policy_decisions | A | B4 |
| 47 | approval_requests | T | B4 |
| 48 | approval_decisions | A | B4 |
| 49 | action_grants | T | B4 |
| 50 | action_attempts | T | B4 |
| 51 | run_checkpoints | A | B2 |
| 52 | run_events | A | B2 |
| 53 | outbox | T | B2 |
| 54 | control_commands | T | B4 |
| 55 | datasets | T | B2 |
| 56 | dataset_rows | T | B2 |
| 57 | form_mappings | T | B4 |
| 58 | reports | T | B2 |
| 59 | recordings | T | B5 |
| 60 | recording_events | A | B5 |
| 61 | consents | A | B1 |
| 62 | discovery_signals | T | B5 |
| 63 | discovery_candidates | T | B5 |
| 64 | monitor_checks | T | B6 |
| 65 | simulations | T | B4 |
| 66 | evidence | A | B2 |
| 67 | verification_checks | A | B2 |
| 68 | change_receipts | A | B4 |
| 69 | recovery_requests | T | B4 |
| 70 | corrections | T | B5 |
| 71 | skills | T | B5 |
| 72 | skill_versions | T | B5 |
| 73 | run_skill_uses | A | B5 |
| 74 | exceptions | T | B4 |
| 75 | exception_resolutions | A | B4 |
| 76 | notifications | T | B7 |
| 77 | notification_preferences | T | B7 |
| 78 | notification_deliveries | T | B7 |
| 79 | model_calls | A | B3 |
| 80 | quota_windows | T | B3 |
| 81 | resource_reservations | T | B3 |
| 82 | usage_events | A | B7 |
| 83 | roi_baselines | T | B7 |
| 84 | roi_snapshots | A | B7 |
| 85 | audit_events | A | B1 |
| 86 | idempotency_records | T | B1 |
| 87 | deletion_jobs | T | B7 |
| 88 | runner_messages | A | B4 / R1–R2 |
| 89 | webhook_secrets | T | B6 |
| 90 | stream_tickets | T | B2 |

**Inventory verification:** 203 REST contract rows (197 v1.0 + 6 v1.1 additive), 90 table names, 30 feature IDs extracted from authoritative 04/05/05-v1.1/01. All mapped to implementation stage; not an execution test. Use 05 + 05_v1.1 for request bodies, responses, roles and event types. Internal action/runner data is never exposed indiscriminately to generic UI.

## 9. Evidence and references

- [Google Antigravity Projects](https://antigravity.google/docs/projects/) — local folders and worktree isolation; checked 23 Dec 2026. Actual account/approval and tool behavior must be confirmed.
- [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) and [SELECT locks](https://www.postgresql.org/docs/current/sql-select.html) (Phase 3 reference); verify installed version.
- [Playwright Python authentication](https://playwright.dev/python/docs/auth) — authenticated browser state is sensitive; checked 23 Dec 2026.
- [LangGraph durable execution](https://docs.langchain.com/oss/python/langgraph/durable-execution) (Phase 2 model); persist safe checkpoints and avoid assuming external exactly-once.
- [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html) (Phase 3 error contract).
- Prior source registers 01–08; empirical POC gates remain pending.

**Begin with Document 10 / B0.** Do not start B1–B7 or actual deployment until the owner approves each gate. No backend code or provider calls were performed by creating this plan.
