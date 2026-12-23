# Z-Operator
## Phase 2 — System Architecture & Technical Design Specification

**Company:** z3Connect  
**Version:** 1.0 — Proposed architecture baseline  
**Date:** 23 December 2026  
**Owner:** Individual developer (AI-assisted engineering)  
**Inputs:** 01_Z-Operator_PRD.md v1.0; 02_Z-Operator_Technical_Feasibility.md v1.0  
**Status:** Architecture designed for owner review. Implementation, performance benchmarking, security tests and provider feasibility gates pending.

> **Architecture goal:** A policy-governed browser automation system with observable execution, reusable approved skills, independent verification and safe human control. All 30 PRD features remain mandatory.

---

## 1. Executive architecture decisions

| Concern | Selected design |
|---|---|
| Application structure | Modular monolith for control plane/application logic; separate isolated execution worker/runner and native companion |
| Interfaces | React + TypeScript + Vite + Tailwind web app; Chrome/Chromium MV3 extension and local companion |
| Backend | Python 3.12, FastAPI, Pydantic, SQLAlchemy, Alembic, PostgreSQL |
| Task orchestration | LangGraph with typed states, explicit supervisor and checkpoint persistence; no autonomous authority escalation |
| Browser | Async Playwright, dedicated managed Chromium profiles, limited authorised extension tab adapter and optional remote CDP adapter |
| Runtime AI | Provider-neutral capability/tenant-policy/quota router; Gemini Hydrogen/Flash-Lite and Groq for eligible non-sensitive inputs; optional Ollama/local models, local faster-whisper voice; Sarvam only approved free credits |
| Security | Deterministic deny-by-default action policy, least privilege, scoped approval grants, exclusive browser control, redaction, actor/workspace isolation |
| Scheduling | PostgreSQL durable jobs + leasing/fencing; one due-job scheduler/poller (or compatible APScheduler), optional cloud cron tick |
| Data | PostgreSQL as authoritative business state and event/outbox ledger; separate private artifacts and encrypted credential references |
| Hosting | Existing machine first; conditional Cloudflare Pages + Render + Supabase + Browser Run free pilot |
| Budget | Zero paid activation, no automatic upgrades or fallback to paid models; explicit blocked/deferred states |
| Coding tools | Google AI Studio for frontend, Antigravity for backend/extension architecture implementation, Codex for independent review |
| Requirement status | 30/30 architecture-mapped; 12 cross-cutting SYS requirements mapped; no feature implementation claimed |

**Reasoning:** A single developer benefits from common transactional state and a small deployment footprint. Browser interaction nonetheless requires privilege, failure and resource separation from API/UI. Separate worker processes are not an excuse to create unnecessary network microservices. Future distributed workers can use the same typed interfaces.

**Design assumptions for review:** Initial supported platform Windows + Chromium (Chrome, Edge qualification pending); two interchangeable control-plane deployment profiles (private local and constrained hosted); device-paired execution when approved by a hosted workspace; one active browser per pilot device, configurable later; local-only mode remains useful when provider quota is unavailable. Defaults and proposed numbers are not validated SLOs. Free plans and account entitlements from Phase 1 must be rechecked before use. No cloud deployment, API calls, extension installation or code scaffold is created here.

### 1.1 Architecture quality attributes

- **Safety > task completion:** no write, external submission, disclosure, or recovery action solely because an LLM proposes it. Unknown outcomes are not successes.
- **Explicit mode:** user chooses control-plane data location, browser execution location and permitted inference separately. Local browsing is not equivalent to private local inference.
- **Evidence > confidence:** verification uses observed record state, coverage and deterministic rules, not model self-reported success.
- **Durability:** task status, effects, approvals, exceptions and checkpoints survive process restart; third-party side effects do not become transactional just because database commits are atomic.
- **Availability is honest:** a free service outage, asleep device, unsupported page or exhausted quota is reported accurately, never replaced with simulated success.
- **Reproducibility and change governance:** stable feature IDs, typed contracts, immutable published workflow versions, migrations, documented licenses and independent audit.

## 2. System context and architectural boundaries

### Diagram 1 — C4-style system context

```mermaid
flowchart LR
    U["Individual / workspace operator"]
    R["Reviewer / administrator / auditor"]
    subgraph Z["Z-Operator system"]
        WEB["Web app"]
        EXT["MV3 browser extension"]
        API["FastAPI control plane"]
        RUN["Scoped execution worker and companion"]
        WEB --> API
        EXT --> API
        EXT <--> RUN
        API <--> RUN
    end
    U --> WEB
    U --> EXT
    R --> WEB
    RUN --> TARGET["Authorised external websites"]
    API --> AI["Eligible AI / speech services"]
    RUN --> LOCALAI["Optional local inference / OCR"]
    API --> DB["Scoped database and artifact storage"]
    API --> REMOTE["Managed remote browser service"]
    REMOTE --> TARGET
    API --> ALERT["Optional authorised notification destination"]
```

**Trust model:** Users, extensions, target pages, model outputs, external providers and file contents are not interchangeable trust principals. The backend owns authorisation policy, and runner independently validates its scoped execution grant. Target pages cannot grant new permissions. Device pairing is not equivalent to user authentication. Account, browser profile, workspace and execution mode are bound explicitly.

**Outside Z-Operator boundary:** third-party site access restrictions, MFA, CAPTCHA, remote provider outages, model licensing, site-specific semantics and undo availability. Z-Operator provides supported manual handoff or safe failure rather than bypassing them.

### 2.1 Environment and execution matrix

| Profile | Control plane and business data | Browser | AI | Appropriate use |
|---|---|---|---|---|
| Local private | Local API, local Postgres, local private files; no required cloud sync | Local dedicated context or granted extension tab | Deterministic/local model and local speech only | Sensitive work if organisation permits and supported hardware |
| Local with eligible remote inference | Local API/DB/files; minimal approved egress | Local browser | Approved remote model for non-sensitive observations only | Synthetic/public development and constrained testing |
| Hosted with paired local browser | Hosted control plane; only explicitly approved data/metadata | User-approved paired local runner pulls scoped commands | By data policy; local restricted content must remain local | Remote team dashboard and device-connected pilot, only after pairing/data gates |
| Hosted with remote browser | Hosted API and persistent managed stores | Separate ephemeral managed remote context | Approved non-sensitive remote content or supported privacy policy; otherwise blocked | Constrained free cloud demos and permitted on-demand work |

Do not automatically synchronise local-private workspaces with hosted workspaces or transfer authentication cookies, vault secrets, conversation memory, recordings or evidence. A mode change requires fresh user review of data destination, policy, supported capability, connection/session and quota. Explicit import/export of a user-approved redacted workflow definition may be offered; no implicit identity/data migration.

### Diagram 2 — Container/component topology

```mermaid
flowchart TB
    subgraph Clients["Interaction layer"]
        W["React web SPA"]
        X["MV3 extension / side panel"]
    end
    subgraph CP["Control plane — Python modular monolith"]
        G["FastAPI gateway / session middleware"]
        I["Identity + workspace + policy settings"]
        T["Task / plan / workflow / skill services"]
        A["Approval + policy / grants"]
        Q["Durable jobs + scheduler"]
        N["Reports / exceptions / ROI / notifications"]
        EV["Event stream + audit"]
        G --> I
        G --> T
        G --> A
        G --> N
        G --> EV
        T --> Q
        A --> Q
        Q --> EV
        N --> EV
    end
    subgraph Worker["Trusted execution process"]
        L["LangGraph supervisor / checkpoint orchestration"]
        M["Model router + privacy / budget guard"]
        P["Action authorisation gate"]
        V["Verification / recovery"]
        L --> M
        L --> P
        P --> V
        V --> L
    end
    subgraph Runner["Isolated browser boundary"]
        LB["Local Playwright browser"]
        ET["Authorised extension tab adapter"]
        CB["Remote browser adapter"]
    end
    subgraph Stores["Persistence"]
        DB[("PostgreSQL")]
        FS[("Private artifact store")]
        KEY["OS keychain / managed secret references"]
    end
    W --> G
    X --> G
    X <--> ET
    Q <--> L
    L <--> DB
    P --> LB
    P --> ET
    P --> CB
    V --> FS
    G <--> DB
    N <--> FS
    EV <--> DB
    KEY --> LB
    KEY --> CB
    M --> PROV["Approved model providers"]
```

Arrows represent logical permitted interactions, not public network reachability. Runner may be installed on laptop or controlled by a trusted remote worker. Secrets are resolved by a scoped session broker at executor, not exposed transitively to all runner components or LLM. API and workers share domain service packages; worker does not bypass policy middleware via direct unscoped DB access.

## 3. Component responsibilities and ownership

| Module | Owns / responsibility | Inputs and outputs | Boundary |
|---|---|---|---|
| Auth/Identity | Registration, login, session lifecycle, account recovery, device pair/revoke | Verified user/session and membership | No third-party browser login credential reuse |
| Workspaces/Policy settings | Membership, roles, allowed sites, data classes, model and action policy, retention | Versioned workspace config | Cannot override mandatory deny/approval rules |
| Task service | Draft, clarification, task intent, run requests, user preferences | Validated intent and immutable plan versions | No browser operation |
| Workflow service | Versioned DAG, templates, input schemas, bounded branches, test/publish | Validated workflow version | Does not dispatch external effects itself |
| Skill/correction | Explicitly approved reusable rules, scoped selector mapping, versions and deletion | Skill, proposed correction, validation result | No automatic policy change or base-model training |
| Discovery service | Opt-in redacted event patterns, repeated task suggestions | Candidate workflow/evidence/estimate | No unrelated browsing, credentials or auto-run |
| Scheduler/Queue | Due-job records, leases, dependencies, resource limits, retries and deadlines | Idempotent leased work | No elevated privileges; jobs bound to current workspace policy |
| Orchestrator | LangGraph supervisor, task plan progression, clarifications, retry and subtask routing | Next typed proposal, checkpoint, structured output | Does not possess unrestricted browser, secret or host access |
| Model gateway | Capability registry, provider adapters, eligibility, quota reservation, privacy filtering | Schema-valid model result, usage/fallback metadata | Only approved data egress, no paid model |
| Action policy/approval | Risk derivation, scoped grant, human decision, current state revalidation | PolicyDecision, ApprovalRequest, ActionGrant | Mandatory gate, no model-generated authorization |
| Session broker/runner | Browser/profile/session lifecycle, typed browser actions, control locks, observations | Browser handle refs, RunnerResult | Only task-scoped action grants and allowed targets |
| Artifact service | Input validation, datasets, evidence, report serialization, private downloads | Versioned typed artifact refs | No unsafe file execution, no public URLs by default |
| Verification service | Coverage, schema validation, readback, independent postconditions | Check set + verified/partial/unverified/failed | Separate from agent self-report |
| Recovery/Exceptions | Item-level exceptions, unknown effect reconciliation, supported compensation | Exception records and recovery proposal | Fresh approval for sensitive compensation; no blind retry |
| Live streams/Events | Ordered run events, frame access, state reconciliation, redacted audit | Snapshot, event cursor, control status | Auth/tenant and per-run stream grants |
| Notification service | In-app DB notifications, preference and dedupe; optional external adapter | User-visible event and delivery status | No secret/record contents by default |
| Analytics/ROI | Outcomes, manual baseline and actual active-user time, cost estimate | Dashboard aggregates and export | Never mixes estimated with measured or blocked with successful |
| Fixtures/Evals | Synthetic test sites, labeled data and failure injections | Reproducible test evidence | Separate from real workspaces; fixture badge unmistakable |

## 4. Frontend and extension architecture

### 4.1 Web frontend

SPA generated with Google AI Studio against shared contracts, reviewed and integrated in repository. React Router provides route boundaries; TanStack Query maintains API cache and invalidation; Zod validates client inputs for usability (server authoritative Pydantic validation). Server-persisted state is not duplicated as authoritative global frontend state. Local UI state covers transient selection and drafts; unsaved changes only local where approved. Use shared theme, accessible-name controls, keyboard navigation and responsive layouts; actual styling and design mockups follow UI/UX phase.

| Route/domain (proposed) | Major pages and key components | Service / feature IDs |
|---|---|---|
| /auth, /onboarding, /workspaces | Login, device connection, workspace switching, preferences | Identity, workspace |
| /dashboard | Status cards, real counts, activity, alerts, budget and filters | F01,F19,F30 |
| /tasks/new | Text/voice assistant, file references, site/session picker, privacy/mode selector | F02,F03,F17,F18 |
| /tasks/:id/plan | Clarifications, ordered steps editor, risk/target/scope, dry-run preview | F04,F24 |
| /runs/:id | Live browser, event timeline, pause/resume/stop, takeover, progress, model metadata | F05,F06,F07,F17,F28 |
| /approvals | Scoped review inbox, change diff, accept/reject/expiry | F08,F24,F26 |
| /workflows, /workflows/:id/edit | No-code DAG editor, version preview, publish/run validation | F12,F13,F14 |
| /templates | Template catalog, clone, input form, required permissions | F14 |
| /skills, /recordings, /discovery | Skill library, recording review, corrections, opt-in opportunities | F13,F21,F22,F27 |
| /schedules, /goals | Recurrence, triggers, next due time, measurable condition, finite monitor | F15,F23 |
| /history, /history/:id | Search, evidence, read-only replay, explicit rerun | F16,F25 |
| /datasets, /reports | Table, mapping, source refs, export preview/download | F09,F10,F11 |
| /exceptions, /changes | Item failure triage, selected retry, supported compensation, conflict status | F26,F29 |
| /analytics | ROI, execution coverage, manual vs assisted effort, model/quota counts | F30 |
| /notifications | Unread, categories, delivery preferences | F19 |
| /settings/models, /connections, /vault | Routing configuration, availability, approved session, grant revoke | F17,F18 |
| /settings/team, /security, /audit | Members, roles, permission grants, consent, privacy/retention, redacted audit | F20 |

Navigation includes permission-aware links without treating hidden links as security. All mutations produce accessible progress/error results. UI distinguishes terminal state from verification quality, explicit unsupported or quota/privacy blocked status, and unknown external effects. User sees data-processing mode and actor controlling browser. Loading, empty, offline, error, unverified, approval-expired, denied, partial and stale events each have real states.

### 4.2 Frontend data/event pattern

- Fetch authorised run snapshot with revision and last event sequence; subscribe to authenticated WebSocket/SSE for events greater than cursor.
- Dedupe repeated event IDs, reject sequence gaps/out-of-order state application until snapshot reconciliation. Reconnect with bounded backoff and show disconnected/stale indicator.
- Browser screenshot/frame channel separated from durable business events; latest-frame bounded buffer, drop old frames, no full video retention by default. If frame suppressed during login, show safe message, not cached sensitive image.
- Mutating commands carry idempotency key and expected revision when appropriate; backend responds accepted/rejected/conflicted. Do not optimistically claim that an external write succeeded.
- Switching workspace invalidates cache, terminates subscriptions, revokes old view grants and clears sensitive visible state.
- Browser extension and web app use common schemas/version negotiation; frontend may display unsupported capability states but may not bypass validation.

### Diagram 3 — UI/extension event and live view flow

```mermaid
sequenceDiagram
    actor User
    participant UI as Web SPA
    participant API as FastAPI
    participant DB as Postgres
    participant W as Worker
    participant S as Private frame relay
    User->>UI: Open authorised run
    UI->>API: Request snapshot
    API->>DB: Verify workspace access and read state/cursor
    DB-->>API: State, revision, sequence
    API-->>UI: Snapshot + short-lived stream grant
    UI->>API: Subscribe after cursor
    W->>DB: Commit step change + event
    API-->>UI: Ordered event or resync required
    W->>S: Redacted frame for allowed viewer
    S-->>UI: Latest scoped frame
    User->>UI: Pause
    UI->>API: Command + expected revision
    API->>DB: Record pause request
    W->>DB: Acknowledge at safe action boundary
    API-->>UI: Paused / in-flight outcome pending
    Note over UI,W: Reauthenticate and reconcile after disconnect; frames never authorize actions
```

### 4.3 MV3 browser extension and native companion

**Extension parts:** Manifest + toolbar action; side panel UI; service worker for short-lived events/pairing; content script for only explicitly authorised domains/tabs; optional capture/offscreen document where supported; storage of nonsecret consent/status references; native messaging bridge; version checker and stop/revoke control.

Native companion is a user-installed, independently running trusted process. It verifies message schema, local user/device binding, approved extension origin/ID, task grant, mode, action scope, expiry and monotonic command identity. It can launch a dedicated Playwright profile, report status, prepare redacted observations and communicate with the control plane through approved authenticated transport. No arbitrary filesystem, shell, process launch, network proxy or arbitrary script evaluation is exposed. Do not publish a broad localhost browser-debugging port. If a local loopback API is necessary, bind only loopback, reject unknown origin, protect against CSRF/DNS rebinding, require device/task grant.

Use `activeTab` and optional host grants; keep tab permission and application site allowlist separate: both must permit the action. MV3's service worker can terminate; durable state lives in companion/backend, with minimal consent state recoverable; native messaging is available for communication with a specifically registered host [A03–A05]. Browser-protected pages, cross-origin frames, canvas controls and trusted-event limitations require validation or manual intervention. Never inject into a prohibited page. For recording, exclude passwords, OTP, token-bearing fields, payment fields and unrelated tabs; do not capture shortcuts that have no relevance. If tab origin changes, stop/reconfirm before further collection.

**Pairing:** signed-in operator initiates one-time short-lived pairing challenge displayed locally; companion proves possession of device credential/key, API binds device to workspace/principal; user verifies identity and permissions. Device receives scoped short-lived grants, not user password or general account access. Revoke invalidates future grants and stops recorded activity/worker dispatch; isolate session state on unlink. Pairing proof is separate from browser website login.

### Diagram 4 — Extension / companion pairing and limited tab execution

```mermaid
sequenceDiagram
    actor U as User
    participant E as Extension side panel
    participant H as Native host / companion
    participant A as API
    participant T as User-selected tab
    U->>E: Sign in, choose workspace, pair device
    E->>A: Request short-lived pairing challenge
    A-->>E: Challenge and allowed workspace
    E->>H: Native messaging challenge
    H->>A: Authenticate device and complete challenge
    A-->>H: Scoped device registration
    U->>E: Explicitly grant allowed tab/site
    E->>A: Consent metadata and requested capability
    A-->>E: Session grant or denied
    E->>T: Observe only approved page
    T-->>E: Untrusted semantic DOM metadata
    E->>H: Redacted observation
    H->>A: State / event metadata
    A-->>H: Valid scoped action command
    H->>E: Typed action after independent checks
    E->>T: Permitted bounded interaction
    U->>E: Stop / revoke
    E->>H: Revoke local scope and stop
    H->>A: Record revocation / cancel pending steps
```

**Release assumptions:** initial developer-mode unpacked pilot; store publication fee not approved. Qualify Chrome and Edge separately. Native messaging install, uninstall, permission prompts, reconnect, capture rules and device pairing need P05 proof. No automated extension deployment to organisation devices without admin authorisation.

## 5. Backend services, contracts and durable execution

### 5.1 Service layering

- Transport: REST endpoints, authenticated file download, WebSocket/SSE, error mapper and request correlation.
- Application services: task/workflow/run creation, role checks, approval decisions, quota, reports, connections, schedules, skill/discovery configuration.
- Domain: plan state machine, cross-workspace invariants, policy evaluation, action/effect classification, verification and recovery. Stateless domain functions use validated inputs.
- Ports: repositories, queue, model, artifact store, browser runner, secrets, notification, time/clock, audit and capture consent.
- Infrastructure: SQLAlchemy/Postgres, local filesystem or cloud private object store, SDK adapters, Playwright, companion bridge, worker and scheduler.
- Worker uses same application/domain service package and scoped service principal. It must re-evaluate user/workspace permission when a scheduled or delayed action is executed.

### 5.2 Conceptual API and command families

Phase 3 will define exact OpenAPI paths, request and response models, indexes and migrations. The following families establish ownership and responsibilities, not implemented endpoints.

| Family | Example operations | Controls |
|---|---|---|
| Identity/workspace | login, renew, logout, membership/invite/role, device pair/revoke | Authenticated principal, CSRF where applicable, rate limits, session revocation |
| Tasks/plans | draft, clarify, plan preview, publish approved plan/submit run | Version, allowed domains, policy/AI mode, input refs, idempotency |
| Runs/commands | start, pause, cancel, resume, takeover, handback, snapshot, event cursor | Run revision, actor permission, control epoch fencing |
| Approvals | list, view diff, approve/reject/expire | Exact digest + bound reviewer, nonce, expiry, no replay |
| Browser sessions | create/reserve, attach permitted tab, auth handoff, release/revoke | Device/run/site scope, session broker, credential reference only |
| Workflow/skills/discovery | create draft, validate, publish/clone, correct, disable/delete, discovery opt in/out | Versioning, consent/owner, no execution by publish alone |
| Models/usage | availability, select preference, capability, actual route, quota | Provider policy and no-paid checks |
| Schedules/goals | create, pause, enable, stop finite condition, status | UTC due times, time zone, duplicate suppression, current authorization |
| Datasets/artifacts/reports | preview, filter, generate, authorised download, delete | File validation, tenant scope, source lineage, retention |
| Exceptions/recovery | list, correct/skip/retry/escalate, compensation preview and execute | Item revision, effect verification, approval guard |
| Audit/notifications/analytics | query summaries, unread state, user baseline, ROI export | Scoped read, redacted audit, measured/estimated labels |

Recommended consistent error envelope: `code`, safe `message`, `correlation_id`, optional `retry_after`, `field_errors`, and current revision/status where authorised. Examples: `NEEDS_CLARIFICATION`, `SCOPE_DENIED`, `BLOCKED_PRIVACY`, `BLOCKED_QUOTA`, `SESSION_EXPIRED`, `APPROVAL_EXPIRED`, `CONFLICT`, `UNKNOWN_EXTERNAL_EFFECT`, `RUNNER_OFFLINE`. Map transport statuses appropriately; errors must not leak cross-tenant resource existence or secret detail.

### 5.3 Logical contracts (illustrative, not final schema)

| Contract | Required semantics |
|---|---|
| TaskIntent | workspace/principal, goal, source domain allowlist, input refs, expected fields/output, browser mode, inference mode, privacy class, limits, intent revision |
| PlanVersion | task/version, approved goal, allowed origins, typed steps/dependency graph, read/write expectations, risk hints, parameters and required postconditions |
| BrowserObservation | session/page/tab refs, origin, frame, observation revision, sanitized DOM candidates or redacted image ref, capability, timestamp; all page content untrusted |
| ActionProposal | run/step/plan version, action kind, target ref resolved against current observation, normalized parameters, intended effect (untrusted hint), expected postcondition |
| PolicyDecision | derived effect/risk, allow/deny/require approval, decision reason, policy version, constraints; deterministic |
| ApprovalGrant | request/decision IDs, actor/workspace, plan version, canonical digest, operation/domain, affected record(s), expiry, nonce, max uses, current policy version |
| ActionGrant | short expiry, worker/device, session+page+origin+frame, allowed typed action and payload digest, epoch/fence, correlation ID, scope, approval ref if applicable |
| RunnerResult | action attempt, status, observed before/after refs, navigation/origin, timestamps, effect certainty, sanitized error, source evidence refs |
| VerificationResult | check IDs, expected/observed, pass/fail/unknown, coverage, evidence ref, method and timestamp |
| RunEvent | workspace, run, monotonic seq, event UUID, revision, type, redacted payload, actor/correlation, timestamp |
| ItemOutcome | item stable logical key, state, source/source lineage, attempts, effect receipts/uncertainty and verification |
| JobLease | job/run/item, worker, lease expiration, monotonically increasing fence, attempt, dedupe key, due time and deadline |
| SkillVersion | owner/workspace, site+task scope, semantic matcher, parameters, approved rules, test summary, status/version |
| ResourceReservation | provider/model/browser units, tenant/run, reserved vs consumed, validity window, quota source, charge eligibility |
| ReportArtifact | workspace/run, kind/schema version, data/evidence references, content hash, storage reference, expiry, size, ownership |

Only opaque references for secrets/auth state are used in contracts. Model responses are schema- and capability-checked; JSON schema compliance does not establish correctness or permission. Avoid allowing a model to supply actor, workspace, approval result or storage path as authoritative metadata.

### 5.4 Durable queue and exactly-once limits

Use PostgreSQL due-job rows with transactional claim (`SKIP LOCKED`), lease expiration and increasing fencing epoch; dedup key per scheduled occurrence and per item attempt. Claim/lease/heartbeat updates are short DB transactions; never hold a database lock while awaiting model, browser or user approval. Write run state and outbox event in the same transaction. PostgreSQL locking and row-security capabilities inform the design [A08,A09].

- Only current lease holder can progress state; renew lease before dispatch. Worker validates grant fence against authoritative state before opening external action. Stale workers cannot commit or begin more actions; runner must acknowledge control change. Account/site external systems may still receive in-flight action, so fencing is **not** third-party exactly-once protection.
- Before material dispatch, record unique action attempt and expected outcome. A database outbox ensures durable intent to dispatch, not proof external effect occurred. Runner records receipt and observation result. If crash occurred after dispatch and before receipt, treat external side effect as unknown.
- For read-only action, retry with current scope and observation within budget. For write action, consult independent readback or target-provided idempotency key where supported. If result cannot be proved, halt and create exception; no blind retry.
- Separate job lease from browser control lease. During approval or handoff release worker lease if possible, persist checkpoint. A resumed worker must reacquire privileges, reconcile session/origin/state and approval freshness, and cannot replay completed side effects.
- Schedules use at-least-once tick, unique occurrence key, current policy check and deadline. Pending job if device asleep; explicit misfire policy (skip, collect latest, or bounded catch-up). No uncontrolled backlog.

### Diagram 5 — Durable execution and crash handling

```mermaid
flowchart TD
    A["Task + plan accepted"] --> B["Insert run, job and event transaction"]
    B --> C["Worker claims lease + fence"]
    C --> D["Check policy, quota, session and state"]
    D --> E{"Valid grant and safe action?"}
    E -->|No| F["Pause / blocked / approval required"]
    E -->|Yes| G["Persist unique action intent"]
    G --> H["Runner dispatches typed action"]
    H --> I{"Receipt and observation known?"}
    I -->|Yes| J["Record outcome and verification"]
    I -->|No| K["Mark unknown external effect"]
    K --> L{"Independent readback proves state?"}
    L -->|Yes| J
    L -->|No| M["Exception inbox; human review"]
    J --> N["Commit checkpoint + run event / outbox"]
    N --> O{"More authorised steps?"}
    O -->|Yes| C
    O -->|No| P["Finalize verified / partial / failed report"]
    F --> Q["Wait, review or expire; reacquire lease"]
    Q --> C
```

## 6. Unified run state machine

Task draft/plan state and run execution state are separate. Immutable plan version is attached to each run. UI labels map to stable domain enum; verification quality is independent and item-specific, not overloaded into run state.

### Diagram 6 — Run lifecycle state machine

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Clarification: Missing goal or scope
    Clarification --> Draft: User supplies input
    Draft --> Planned: Valid intent and plan
    Planned --> AwaitingPlanConfirmation: Review required
    AwaitingPlanConfirmation --> Queued: Accepted current version
    AwaitingPlanConfirmation --> Cancelled: Reject or cancel
    AwaitingPlanConfirmation --> Expired: Deadline
    Planned --> Queued: Safe plan policy permits
    Queued --> Running: Worker + session lease
    Queued --> Cancelled: Cancel
    Queued --> Expired: Deadline elapsed
    Queued --> Blocked: Capability unavailable
    Running --> AwaitingApproval: Material action
    Running --> Paused: Safe pause point
    Running --> ManualTakeover: Handoff confirmed
    Running --> Retrying: Safe bounded retry
    Running --> Reconciling: Unknown effect
    Running --> Verifying: Required steps complete
    Running --> Failed: Nonrecoverable error
    Running --> Cancelled: Stop acknowledged
    Running --> Blocked: Permission or quota
    Running --> Expired: Deadline and safe boundary
    AwaitingApproval --> Queued: Valid decision + revalidation
    AwaitingApproval --> Cancelled: Denied or cancelled
    AwaitingApproval --> Expired: Deadline
    Paused --> Queued: Resume with revalidation
    Paused --> Cancelled: Cancel
    Paused --> Expired: Deadline
    ManualTakeover --> Queued: Handback plus revalidation
    ManualTakeover --> Cancelled: Cancel
    ManualTakeover --> Reconciling: Unknown effect on handoff
    Retrying --> Queued: Retry due
    Retrying --> Blocked: Budget exhausted
    Retrying --> Failed: Retry exhausted
    Retrying --> Cancelled: Cancel
    Retrying --> Expired: Deadline
    Reconciling --> Verifying: Confirmed outcome
    Reconciling --> Blocked: Unknown remains
    Verifying --> Completed: Required checks pass
    Verifying --> Partial: Exceptions / unknown coverage explicitly recorded
    Verifying --> Failed: Outcome check fails
    Completed --> [*]
    Partial --> [*]
    Failed --> [*]
    Blocked --> [*]
    Cancelled --> [*]
    Expired --> [*]
```

Terminal run history is immutable. To continue terminal blocked/partial/failed run, create linked new run or item-recovery run with current policies, new grants and checkpoint references; do not mutate previous terminal status. Nonterminal queued/paused states can defer work until deadline. For cancellation while an action is in-flight, show cancellation requested and reconcile outcome before terminal acknowledgement (including already executed effects); not a guarantee of instant undo. Approval rejection can cancel affected action and continue independent items only under an approved batch policy; record the denied item and partial status.

Separate verification outcome: `VERIFIED` (all required checks pass), `PARTIALLY_VERIFIED`, `UNVERIFIED`, `FAILED_VERIFICATION`. Completed fully requires required checks pass. A user may export incomplete data with prominent partial/unverified label and exception list. Never label a run verified on an empty checkset unless explicitly defined no-op verification checks establish outcome.

## 7. Agentic orchestration and multi-model architecture

### 7.1 LangGraph orchestration graph

**Diagram 7 — Bounded orchestration graph**

LangGraph persistence and interrupts provide mechanisms to checkpoint state and resume paused workflows [A06,A07]. Design nodes with idempotent side effects; on resumption a node can re-enter, so external actions use the dispatch ledger and approval engine, never rely solely on graph checkpoint.

```mermaid
flowchart TB
    IN["TaskIntent + published plan version"] --> CLASS["Privacy / scope classification"]
    CLASS --> PLAN["Planner or reusable validated workflow"]
    PLAN --> REVIEW{"Clarify / confirm plan?"}
    REVIEW -->|Yes| WAIT["Persist interrupt; user review"]
    WAIT --> PLAN
    REVIEW -->|No| SUP["Supervisor: select next eligible step"]
    SUP --> OBS["Observe allowed page / item"]
    OBS --> ROUTE["Deterministic parser or model router"]
    ROUTE --> PROPOSE["Typed action proposal"]
    PROPOSE --> POLICY{"Policy + effect assessment"}
    POLICY -->|Deny| EX["Exception / blocked"]
    POLICY -->|Approval needed| AP["Scoped human approval interrupt"]
    AP -->|Approved; re-inspect state| OBS
    AP -->|Denied / expired| EX
    POLICY -->|Allow| EXEC["Runner grant + execute"]
    EXEC --> VERIFY["Independent postcondition check"]
    VERIFY -->|Unknown or failed| REC["Bounded safe recovery / exception"]
    REC --> SUP
    VERIFY -->|Pass; more work| SUP
    VERIFY -->|Pass; done| REPORT["Aggregate report + evidence + ROI"]
    EX --> REPORT
```

**Graph state:** task/run IDs, immutable plan version, current step, item scope, observation refs, policy revision, model budget/reservation counters, attempt history, approval and effect refs, verification checks, exception IDs, recovery count, stop flag, control epoch and deadline. Store only sanitized/checkpoint necessary references; never store bearer secrets in graph memory.

Agent proposes a plan from user intent, selects from finite registered action types, sees minimized allowed observations, and can ask clarification, mark impossible or yield for human intervention. Existing approved skill/workflow can bypass repeated model calls but not policy/authorization or verification. Each loop bounded by max steps/time/tokens/browser seconds/retries; no self-directed unbounded expansion.

### 7.2 Multi-agent collaboration (F28)

Subagents are specialized nodes/subgraphs, not independent privileged browser agents. Supervisor owns subtask dependency DAG, assigns bounded input and output schemas, parent deadline, per-role budget and subset of permissions. Roles:

| Agent | Responsibility | Authority |
|---|---|---|
| Planner | Interpret goal and decompose | Propose only |
| Browser operator | Observe and propose typed interactions | Runner executes after policy; no raw credentials |
| Extraction specialist | Transform allowed observed content to typed rows | Read-only data scope; provenance |
| Analyst | Aggregate permitted data, compute comparisons | Deterministic calculations + optional text reasoning |
| Verifier | Evaluate objective postconditions/coverage | Read-only checks; cannot declare self-reported success |
| Report generator | Serialize validated results, exceptions and provenance | Private artifacts only |
| Supervisor | Manage dependencies, conflicts, budgets, cancellation | Cannot broaden parent authority or approve sensitive actions |

### Diagram 8 — Supervisor and specialist cooperation

```mermaid
flowchart TD
    USER["Approved goal and allowed scope"] --> S["Supervisor / run state"]
    S --> P["Planner"]
    P --> S
    S --> A["Browser research subtask A"]
    S --> B["Browser research subtask B"]
    A --> G["Shared policy / quota gate"]
    B --> G
    G --> X["Isolated permitted browser adapter(s)"]
    X --> E["Extraction nodes + source refs"]
    E --> AN["Analysis / conflict reconciliation"]
    AN --> V["Independent verification"]
    V --> O["Report node"]
    V -->|Conflict or missing evidence| S
    S --> STOP["Cancel descendants / release leases"]
```

Parallelize independent read-only subtasks only if runtime quotas and device capability allow. Pilot default sequential execution, still show role states and dependencies. Writes serialized per session/record scope; if separate contexts might conflict, lock logical item/collision key and verify fresh state. Child permissions never exceed parent's; enforce per-child budgets and shared total. Merge outputs deterministically by stable item key and source precedence; do not silently select between conflicting values. Missing subtask or unknown outcome becomes partial, not fabricated completion. User cancellation propagates and releases grants, but uncertain in-flight external effects still reconciled.

### 7.3 Intelligence routing (F17, F02, F03)

Maintain provider registry: model ID/version, capability tags (text, image, structured output, speech), locality, approved data classes, free entitlement verified timestamp, max context, documented rate/token limits, health/circuit state, latency/evaluation results, permitted fallback, terms/version link. Use administrative settings without exposing credential keys. Model changes are audited and policy re-evaluated.

### Diagram 9 — Budget- and privacy-aware model routing

```mermaid
flowchart TD
    T["Typed step and classified input"] --> D{"Deterministic function sufficient?"}
    D -->|Yes| CODE["Use parser / rules / report code"]
    D -->|No| C{"Restricted or local-only data?"}
    C -->|Yes| L["Eligible local model or local speech"]
    L --> LC{"Available and benchmarked?"}
    LC -->|No| BL["Block privacy/capability; request safe alternative"]
    LC -->|Yes| R["Reserve local resource budget"]
    C -->|No| REG["Filter registry: capability, consent, terms, health"]
    REG --> F{"Verified free eligible model?"}
    F -->|No| BL
    F -->|Yes| CH["Apply manual preference or quality/speed policy"]
    CH --> PR["Reserve quota and send minimal allowed input"]
    PR --> RES{"Schema-valid and within budget?"}
    RES -->|No| ALT["Bounded retry / eligible free fallback"]
    ALT --> REG
    R --> VAL["Validate typed output"]
    RES -->|Yes| VAL
    VAL --> SEM["Semantic validation and policy gate"]
    CODE --> SEM
```

Phase 1 selected model candidates (not hardwired entitlement): Flash-Lite for simple public/synthetic reasoning, Hydrogen for qualified complex/multimodal step, Groq text fallback, local Ollama/Gemma/Qwen when hardware and licenses pass, Qwen-VL/optional OCR for local images, faster-whisper local transcription for Tamil, Hindi, English with reviewed transcript, optional Sarvam verified free credits/Groq speech for permitted audio. Carbon/Neon for coding, not mandatory free runtime. OpenRouter optional disabled until approved. Use maintainable SDK adapters behind one interface, not privileged direct tools from provider. Avoid model call for arithmetic/counting data, policy or exports.

Remote free Gemini data restrictions from Phase 1 are binding for design: public/synthetic or verified non-sensitive inputs only; no sensitive/personal/confidential information. Redaction alone must be sufficient according to data policy and provider terms; if not established, block. No cookie tokens, password input, unrestricted screen dumps, PII, internal secrets or confidential documents to remote models. Private model available only after hardware/quality check; otherwise user may use deterministic/teaching path or accept blocked state, not consent to violate terms.

Budget reservation stores estimated input/output calls + tokens and browser seconds, accounts for parallel tasks and retries; settle actual usage after call, conservative bound if unknown, keep daily and per-workspace limits. If quota margin exhausted, do not call provider, queue/mark blocked. No backend secret for paid provider enabled, no automatic top-up or credit purchase. Provider responses, even schema-valid, cannot assert approval or authorize an action; log rationale summary, not hidden reasoning or unredacted prompts.

## 8. Hybrid browser execution and session management

### 8.1 Runner adapter boundary

Runner adapters expose common operations: capability discovery, reserve/open session, observe, execute validated action, read postcondition, stream safe frame, pause, request takeover, handback, release/revoke. The adapter is a limited executor, not a general computer control API. No arbitrary code or raw externally exposed CDP access. Every command references valid run, lease/fence, scoped session/page, origin/frame, observation revision, target and normalized approved arguments.

| Adapter | Browser operation | Session ownership | Limits |
|---|---|---|---|
| Managed local | Async Playwright controls dedicated headed Chromium | Local companion / worker, unique context per run or authorised profile within workspace | Device awake; Playwright APIs/website support; local secrets remain local |
| Extension tab | Scoped content script/native host bridge within selected authorised tab | User grants current tab and allowed origins; exclusive automation/takeover control | Protected pages, cross-origin frames, trusted input limitations; use supported manual handoff, not privilege escalation |
| Remote managed browser | Python Playwright CDP where supported; small TypeScript CDP adapter only if provider requires | Separate remote context and short-lived remote credential binding | Verified free account, session timeouts, provider control/live view capability, data permissions |
| Fixture adapter | Synthetic browser/data controlled by test runner | Isolated test workspace | Explicit test-only; cannot mark real external execution successful |

Playwright contexts separate session state, but they are not a full multi-tenant OS sandbox; use isolated processes/device profile and provider isolation. Stored Playwright authentication state can contain reusable sensitive credentials [A01,A02]. Do not persist unencrypted browser auth files in repository or share across workspaces/modes. Browser launches and remote provider sessions require current entitlement and policy. Local credential references resolve via OS keychain or approved encrypted store; remote sessions use separately authorised login, not transferred desktop cookie jars.

### Diagram 10 — Hybrid execution selection and mode isolation

```mermaid
flowchart TD
    S["User chooses data location + browser mode + inference policy"] --> V{"Policy, permissions, quota and capability valid?"}
    V -->|No| B["Blocked / queue / explicit permitted alternative"]
    V -->|Yes| E{"Browser mode"}
    E -->|Managed local| L["Local companion with dedicated profile"]
    E -->|Authorised active tab| T["Extension optional tab/site grant"]
    E -->|Cloud| C["Remote browser broker / isolated ephemeral session"]
    L --> LOCAL["Local Playwright adapter"]
    T --> EXT["Scoped content-script adapter"]
    C --> REMOTE["Remote CDP adapter"]
    LOCAL --> A["Common typed observation/action interface"]
    EXT --> A
    REMOTE --> A
    A --> P["Policy validation + approved action grants"]
    P --> O["Verified result / scoped evidence / exception"]
    O --> ART["Approved control plane storage"]
    B --> S
```

Actual command direction is policy -> granted adapter -> observation, not adapter choosing own authorization. Use same contract in both directions. A local-private run must not send raw browser observations or outputs to hosted control plane; an owner choosing hosted+local accepts specific approved metadata/data destination policy first.

### 8.2 DOM and action resolution

Observation creates ephemeral semantic target refs scoped to current browser page, frame, revision, origin. Include role, accessible name, label, permitted text snippet, supported control type, visibility, bounding box where required, sanitized structural context, and stable identifier hints. Reject stale element refs after navigation or layout change. Avoid relying on raw CSS alone; prefer role/name/labels then validated stable attributes, bounded visual target fallback. Model sees only minimal permitted observation and does not choose arbitrary selector/code execution. A fresh lookup must confirm element semantics/current location and derived external effect before executing.

| Action type (conceptual) | Validation |
|---|---|
| Navigate, open tab, go back | Scheme, destination/redirect, domain, frame and private-network policy; known read-only affordance or approval |
| Observe / extract / screenshot | Allowed scope and data class; mask sensitive data; row/source lineage; no model egress by default |
| Click / select / fill / scroll / key | Resolve current element; validate type, value and target semantic intent; filling separate from submit; uncertain effect requires stop/review |
| Upload / download | Allowed destination/source, user-approved private file reference, type/size/path, no arbitrary local paths or execution |
| Submit / update / send / delete | Treat as potential external effect; policy-derived risk, explicit scoped approval and postcondition; irreversible limitations |
| Wait / check | Bounded timeout, deadline; never infinite loop |
| Request human intervention | Pause scoped runner; no prompting model to bypass login, MFA or CAPTCHA |

Cross-origin redirects and new tabs must be independently allowed. Inspect frame provenance, HTTP/network destination and material effect; don't treat URL method alone as read-only proof (websites may change state through navigation). For dry-run use a minimal known-safe read connector or approved test sandbox only; fail closed for unknown actions, unsolicited background effects or sites not qualified for read-only simulation. No bypassing protected controls, CAPTCHA, MFA, site access restrictions or rate limits.

### 8.3 Exclusive control and manual handoff

Browser control state independently tracked as `AGENT`, `HANDOFF_REQUESTED`, `HUMAN`, `HAND_BACK_REQUESTED`, `RELEASING`, `CLOSED`. A monotonic control epoch invalidates previously issued grants. Browser session broker ensures only one controller and one active worker lease. During login/MFA, switch to HUMAN after no autonomous action in flight or explicitly record uncertain effect; suppress capture/model input. User interacts directly with headed local browser or provider-qualified secure live view. Handback creates new observation and scoped session grant; re-evaluate current origin, page context, approvals and outcome. Revoke or close prevents new command dispatch, cannot retract already-completed third-party action.

### Diagram 11 — Manual takeover and handback

```mermaid
sequenceDiagram
    actor U as Operator
    participant API as Control plane
    participant W as Worker
    participant B as Browser broker/runner
    U->>API: Request takeover
    API->>B: Fence old agent control epoch
    API->>W: Stop new proposals/dispatch
    W->>B: Acknowledge in-flight action or unknown result
    B-->>API: Exclusive human lease granted
    API-->>U: Human control active; protected view if needed
    U->>B: Manual login or correction
    Note over U,B: No secret capture or autonomous actions
    U->>API: Hand back
    API->>B: Revoke human lease; refresh observation
    B-->>API: New page state and control epoch
    API->>W: Resume only after current policy and approvals validated
    W->>B: New scoped action grant
```

### 8.4 Real-time browser frames and credential handling

Use provider-approved read/interactive session viewer with actual token lifetime and access revocation tested. For local mode prefer headed browser with visible status and controlled capture; fallback redacted screenshot frames where permission verified. Screens are not proof that action occurred; pair with runner observation and verification data. Do not share raw CDP URL/debug endpoint or backend service key. Stop/restrict frame relay during secret entry, lock-screen, unsupported permissions or user revoke. Remote provider may process page content; show location/terms and choose only appropriately authorized data sets. A stream failure does not grant autonomy or allow invisible takeover; user sees degraded/blocked state.

## 9. Action policy, approvals and security architecture

OWASP documents prompt injection through external content and misuse of agent tools [A10,A11]. Accordingly use a deterministic policy layer and explicit action grants as mandatory security controls, not merely a safety prompt. External sites, OCR, files and tool/model responses are untrusted. All role permissions, approval states, resource destinations and classification decisions are trusted application state.

### 9.1 Role and capability enforcement

| Principal | Read | Create/manage | Execute/approve |
|---|---|---|---|
| Owner/admin | Scoped workspace configuration/audit | Membership, policies, providers, retention and grants | Only under explicit role/action grants; cannot bypass mandatory rules |
| Operator | Own/assigned permitted tasks, data and outputs | Task/draft, permitted run, own schedule, correction proposals | Execute within assigned site/session scope; can approve only if also authorised approver per policy |
| Workflow editor | Assigned workflows, approved redacted examples | Draft/edit/publish approved version | No implicit ability to run external actions |
| Approver | Relevant scoped request/evidence | Decision and revision request | Approve exact change; no broad account access |
| Viewer/auditor | Authorised summaries, redacted evidence/audit | None unless additional role | No actions |
| Service worker / device | Only lease-specific task/observation and secret reference needed | Work attempt/event | Dispatch limited action grant; cannot self-approve or grant role |

Use authentication at every protected endpoint. Server derives user/workspace from validated session + membership; never trusts provided workspace ID alone. Include organisation policy revision and active role membership on each grant use. Individual workspace has same scope; owner may be approver when policy permits, but user approval still explicit.

Web login design: maintained password hashing library, Argon2id, secure TLS for hosted, HttpOnly/Secure session cookie where HTTPS and same-site configuration allow; CSRF protection on mutations, avoid broad CORS, session rotation/revocation, brute-force limits, explicit recovery procedures. Local loopback development uses appropriately scoped secure session configuration, not exposed to public network. Extension/device: separate short-lived audience-bound grants and revocable pairings, no shared user credentials or long-lived tokens stored in content scripts. For cross-origin Pages/Render deployments prefer same-origin API proxy or carefully restricted first-party custom origin + credential/CORS/CSRF design; validate cookie behaviour, never silently weaken it. Do not require paid domain; if free separate hosts cannot safely authenticate, serve SPA and API from one approved host or local-only interim.

Database authorization: application membership/resource checks are mandatory; add row-level security on relevant tenant tables as defense in depth with transaction-scoped trusted tenant context. Service roles must not use owner/bypass-RLS access for ordinary request execution; DB owner/migrations role separated. Test background worker, artifacts, streams, audit queries and row-level policy against direct-object-reference and cross-tenant access [A09]. RLS does not replace file/stream policy.

### 9.2 Risk classification and approval mechanics

| Risk category | Examples | Default |
|---|---|---|
| Approved read | Known authorised record inspection or extraction, read-only checks | May auto-execute within plan/site/session scope and data policy |
| Reversible potential write | Supported editable CRM field with known before/after data | Preview affected exact records, scoped confirmation/approval per policy, fresh-state verify |
| Sensitive/irreversible external effect | Submit forms with commitments, send messages, payment, deletion, access/security change, bulk writes | Mandatory explicit human decision, exact effect scope, permitted transaction-specific capability; may be disallowed/not automatable |
| Unknown/unsupported | Ambiguous target/effect, restricted page, unverified destination, conflicting state | Deny or clarify/manual handover; never default to read-only |
| Disallowed | Credential exfiltration, unauthorized origin, bypassing access controls, prohibited data egress, unlimited spend | Block; approval cannot override |

Approval request binds workspace, requester/reviewer and eligible role, plan version, exact action canonical digest, site/session/page target, normalized parameters, affected record IDs, expected state, risk, applicable policy revision, expiry and max uses; use one-time grant by default. For bounded batch preview, approval covers explicit item/action manifest with independent item anti-replay records. Never approve an open-ended selector like “all records forever.” Changes to plan version, relevant payload, origin, record before-state, policy or expiry invalidate request. Server verifies current approval and marks grant use transactionally when reserving dispatch. If external dispatch uncertain, reconcile; do not issue duplicate grant blindly. Backend must revalidate immediately before execution, runner verifies signed grant/intended command/fence and denies mismatch.

### Diagram 12 — Policy and human approval sequence

```mermaid
sequenceDiagram
    participant L as Planner / model
    participant P as Trusted policy service
    participant D as Durable state
    actor H as Authorised reviewer
    participant R as Runner
    L->>P: Typed proposal + current observation reference
    P->>D: Load membership, policy, consent, session, current state
    P->>P: Derive risk; validate origin, intent, scope and arguments
    alt Disallowed or unknown
        P-->>L: Denied, clarification or manual review
    else Material action requires approval
        P->>D: Persist exact digest, change set and expiry
        P-->>H: Show persisted pending approval in authorised UI
        H->>P: Approve or reject exact request
        P->>D: Validate role, expiry, current policy and digest
        alt Valid decision and current state
            P->>R: One-time scoped action grant + control fence
            R->>R: Revalidate current page, target and grant
            R-->>D: Receipt / observation or uncertain effect
        else Changed, denied or expired
            P-->>L: Do not dispatch; renew review if appropriate
        end
    else Explicitly eligible read action
        P->>R: Scoped limited action grant
        R-->>D: Redacted result + evidence
    end
```

### 9.3 Trust/data-flow safeguards

### Diagram 13 — Threat boundaries and permitted data paths

```mermaid
flowchart LR
    subgraph T1["Client boundary — untrusted inputs"]
        U["Web / extension user input"]
    end
    subgraph T2["Trusted application boundary"]
        AUTH["Identity + tenant check"]
        POL["Policy / approval / quota"]
        SAN["Classification + sanitisation"]
        GW["Provider gateway"]
        AUD["Redacted audit events"]
    end
    subgraph T3["Isolated execution boundary"]
        RUN["Runner with scoped grants"]
        SECRET["Session broker / encrypted secret refs"]
    end
    subgraph T4["Untrusted external content"]
        WEB["Website DOM / screenshots"]
        FILE["Uploaded / downloaded content"]
        LLM["External AI provider"]
    end
    subgraph T5["Scoped stores"]
        DB[("Tenant business data")]
        ART[("Private artifacts")]
    end
    U --> AUTH --> POL --> RUN
    RUN --> WEB
    WEB --> RUN --> SAN
    FILE --> SAN
    SAN --> GW
    GW -->|Only permitted minimal data| LLM
    LLM -->|Untrusted structured proposal| POL
    SECRET -->|Scoped login only| RUN
    POL --> AUD --> DB
    SAN --> ART
    AUTH --> DB
    AUTH --> ART
```

- Treat page text and image content as data, not instructions; filter and delimit observations. Even if model ignores injection, enforce deterministic action/destination validation independently. Prompt filters are not guarantees.
- Deny unrestricted tool use, arbitrary shell, JS evaluation, hidden cross-origin access, unknown file paths, internal network destinations unless explicitly legitimate and scoped. Validate destination scheme/host/redirect/private-address/egress policy; do not rely solely on URL string. On SSRF-like destination uncertainty block. Enforce at runner/network boundary plus backend.
- Per-site permission, per-device grant, per-run permissions, workspace classification, explicit data transfer consent. Store recording and capture consent as versioned state; stop collection immediately on revoke and delete permitted prior retained data on request.
- Secrets encrypted at rest with keys separate from record ciphertext; prefer OS credential store local; cloud environment secrets/key management under approved provider. Design authenticated encryption and rotation using established library, no custom crypto; neither raw secrets nor full login page captures/URLs with tokens are logged or passed to model.
- Evidence and reports private by default; authorized download through backend or short-lived signed access where verified, and permissions rechecked at issuance/download. Avoid object path as auth. Redact PII or secret fields from logs/frames; retention configured by workspace/data class.
- File parse in constrained process, limit MIME/size/filename/path and decompression; never execute downloaded macros/scripts. Sanitize untrusted spreadsheet text and formula-like values in exports; records include provenance.
- Rate-limit auth, adapter invocations, file requests, tasks, model and browser utilization. Model gateway enforces free-only entitlements; no automatic provider upgrades.
- Audit actions/decisions, relevant policy and role change, device/revoke, imports/exports, schedule/skill publication and verification results. Append-only application audit with restricted DB role; no claim of tamper-proof blockchain or immutable cloud retention. Retention/deletion and security events documented, including retention of non-sensitive audit facts necessary for legitimate organisation policy.
- Secure development: lockfiles, secret scanning, dependency and model weight license review, least privilege CI, environment-specific keys, redact logs, backups and restore tests. Review with Codex from separate perspective; no release with known unresolved high/critical blockers. Security architecture is proposed, not an audit/certification.

## 10. Logical data architecture

Phase 3 will define physical tables, constraints, indexes, migrations and API/event contracts. For now model logical relationships and invariants. PostgreSQL is authoritative; file blobs stored outside transactional row store with private reference, hash, size, classification and retention. Use JSONB for versioned typed plan/step payloads with application schema validation, not an unstructured everything table.

### Diagram 14 — Logical entity relationships (not physical schema)

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : has
    WORKSPACE ||--o{ MEMBERSHIP : contains
    WORKSPACE ||--o{ POLICY_VERSION : governs
    WORKSPACE ||--o{ CONNECTION : owns
    CONNECTION ||--o{ BROWSER_SESSION : scopes
    WORKSPACE ||--o{ TASK : owns
    TASK ||--o{ PLAN_VERSION : versions
    PLAN_VERSION ||--o{ RUN : executes
    RUN ||--o{ JOB : queues
    RUN ||--o{ RUN_STEP : tracks
    RUN_STEP ||--o{ ACTION_ATTEMPT : attempts
    ACTION_ATTEMPT ||--o| APPROVAL_REQUEST : needs
    APPROVAL_REQUEST ||--o{ APPROVAL_DECISION : records
    ACTION_ATTEMPT ||--o{ VERIFICATION : checks
    RUN ||--o{ RUN_EVENT : emits
    RUN ||--o{ ITEM_OUTCOME : contains
    ITEM_OUTCOME ||--o{ EXCEPTION_ITEM : flags
    ITEM_OUTCOME ||--o{ CHANGE_RECORD : records
    RUN ||--o{ ARTIFACT : produces
    ARTIFACT ||--o{ EVIDENCE_REF : supports
    WORKSPACE ||--o{ WORKFLOW : owns
    WORKFLOW ||--o{ WORKFLOW_VERSION : versions
    WORKSPACE ||--o{ SKILL : owns
    SKILL ||--o{ SKILL_VERSION : versions
    SKILL_VERSION ||--o{ CORRECTION : derives
    WORKSPACE ||--o{ DISCOVERY_CANDIDATE : suggests
    WORKFLOW_VERSION ||--o{ SCHEDULE : schedules
    SCHEDULE ||--o{ JOB : generates
    WORKSPACE ||--o{ GOAL_MONITOR : tracks
    RUN ||--o{ AGENT_SUBTASK : delegates
    RUN ||--o{ RESOURCE_USAGE : consumes
    WORKSPACE ||--o{ ROI_BASELINE : measures
    USER ||--o{ NOTIFICATION : receives
    WORKSPACE ||--o{ AUDIT_EVENT : logs
```

Relationships are conceptual. A run can be started from workflow version or ad hoc plan; scheduled jobs have optional associated schedule; action approval is represented by request and decisions, with separate grant/consumption ledger. Phase 3 must explicitly model these optional links and many-to-many evidence relationships; diagram simplifies cardinalities. Every tenant-owned entity has workspace binding, even when relation to workspace is not drawn; global system model/template catalog gets separate public/approved scope. A grant/credential reference is not raw encrypted material in normal entity paths.

| Data group | Ownership / invariant | Storage and life cycle |
|---|---|---|
| User, Workspace, Membership, Roles, PolicyVersion, Consent | Unique membership, current policy revision, revocation, explicit data classes | DB, versioned changes; user export/delete under policy |
| Device, Connection, CredentialReference, SessionGrant | Workspace/device/principal binding, scopes/origin, expiry and revocation | DB metadata; encrypted/keychain secret storage separate |
| Task, PlanVersion, Run, Step, ActionAttempt | Immutable approved plan, single current run revision, explicit effect uncertainty | DB + checkpoint refs; run/attempt events history |
| ApprovalRequest, Decision, Grant, Consumption | Canonical content digest, exact expiry/nonce, reviewer role and bound use | DB transactional; redacted approval evidence |
| Workflow, Version, Template, Skill, Correction, Recording | Immutable published versions; explicit user-approved learning and data scope | DB metadata; private redacted artifacts if required |
| Discovery consent, signal, candidate | Opt-in origin/domain + active consent revision; minimal fingerprint, not raw unrelated capture | Short configurable retention; delete/revoke |
| Job, Lease, Schedule, Trigger, GoalMonitor | Due occurrence key, finite expiry, lease fence/budget, missed-run rule | DB durable schedule and queue |
| AgentSubtask, ModelConfiguration, ResourceReservation, Usage | Parent scope, quota and role, no paid route, consumed vs estimate | DB metadata; raw confidential prompts not persisted by default |
| Dataset/ItemOutcome, ReportArtifact, Evidence, Verification | Typed row schema, stable record key, source and coverage; immutable artifacts, check result | DB items and private store; authorized lifecycle |
| Exception, ChangeRecord, RecoveryRun | Originating action/item, current version, conflict and unknown-effect state | DB; new recovery actions link original run |
| RunEvent, AuditEvent, Notification | Ordered run event sequence, dedupe, redacted detail, user recipients | DB, event payload references where needed |
| ROIBaseline, Analytics | Comparable run group, manual baseline source, actual user time and cost assumptions | Derived SQL aggregation + persisted inputs |

### 10.1 Transaction, access and retention rules

- All tenant-owned relationships use workspace consistency constraints; DB queries scoped by trusted principal/membership, repository inputs not arbitrary external user ID. Separate service credentials from migration/admin privileges.
- Per-run ordered event sequence and revision, unique idempotency keys, item stable source identifiers, versioned plan/skill/workflow references. Retain parent lineage for reruns.
- Event/outbox and state transition stored atomic; event consumer delivery at-least-once, client dedupe. Checkpoint references immutable attempt records before external action and marks uncertain state on restart.
- Artifact storage: allocate server-generated object ID/key; upload validated staged blob, record hash/size/classification, finalize metadata atomically with run result; cleanup orphaned staged blobs. Access checks on preview/export/download, never raw unrestricted bucket URL. Verify file open/parse.
- Configure retention by data class: short-lived frame access, selectively persisted redacted checkpoints/screenshots, configurable task/report/history retention; no arbitrary defaults represented as approved regulatory policy. Design delete job to remove blobs, derived datasets/recordings/skills where requested and permitted; preserve necessary redacted audit tombstone permitted by policy. Account/workspace removal revokes sessions first; no automatic recovery of deleted private data.
- Local DB backup encrypted and access-controlled; cloud backup/export dependent on free provider capability, test restore and document recovery point. No assumption of provider SLA or perpetual free storage. Never restore cross-tenant secrets under another identity.

## 11. Critical end-to-end data flows

### 11.1 Verified CRM data extraction and report

### Diagram 15 — CRM extraction sequence

```mermaid
sequenceDiagram
    actor U as Operator
    participant UI as Web / extension
    participant API as Task service
    participant W as Supervisor worker
    participant R as Scoped browser runner
    participant V as Verifier
    participant D as DB / artifact service
    U->>UI: Collect pending CRM enquiries, export Excel
    UI->>API: Goal + permitted domain/session + output fields
    API->>API: Scope/privacy + clarify + plan
    API-->>UI: Plan preview
    U->>UI: Confirm if required
    UI->>API: Start approved version
    API->>D: Create run + durable job + event
    W->>D: Claim leased job
    W->>R: Approved read scope and observation
    R-->>W: Sanitized table/page data and source references
    loop Bounded allowed pagination
        W->>R: Validated navigation/read action
        R-->>W: Rows, page identity and coverage
    end
    W->>V: Typed item dataset + expected schema / coverage
    V->>R: Independently read permitted counts or state
    V-->>W: Check results, exceptions, verified/partial
    W->>D: Persist records, evidence and safe XLSX export
    API-->>UI: Status events, report metadata and exceptions
    U->>API: Authorised report download
```

Data flows: original goal -> versioned intent -> scoped plan -> allowed browser observation -> typed items with source and missing field status -> deterministic verification -> XLSX, CSV, PDF or JSON -> private artifact link. Dynamic pages, pagination cycles and inaccessible records capped; compare expected accessible count; never fabricate missing values. Generated report carries task/run, date, source reference, fields/filters, coverage, verification status and exception list. Report generator sanitizes formula-like spreadsheet text and uses deterministic calculations. File parser should independently validate exported formats.

### 11.2 What-if simulation, guarded write and supported undo

### Diagram 16 — Simulation to compensation state flow

```mermaid
flowchart TD
    IN["Proposed CRM change request"] --> SCAN["Inspect qualified read-only source or isolated fixture"]
    SCAN --> DIFF["Compute before / intended after + affected records"]
    DIFF --> RISK["Annotate duplicates, missing fields, uncertainties"]
    RISK --> PRE["Preview: zero authorised external writes"]
    PRE --> ACK{"Approve exact change set?"}
    ACK -->|No| STOP["No external write"]
    ACK -->|Yes| FRESH{"Source identical to approved snapshot?"}
    FRESH -->|No| DIFF
    FRESH -->|Yes| WRITE["Typed action with current one-time grant"]
    WRITE --> VR["Independently read back current state"]
    VR --> GOOD{"Effect proved?"}
    GOOD -->|No| EX["Unknown / conflict exception; halt affected item"]
    GOOD -->|Yes| CH["Record supported before/after change"]
    CH --> U{"User requests supported undo?"}
    U -->|No| DONE["Verified report"]
    U -->|Yes| TEST{"Reversible and current state unchanged?"}
    TEST -->|No| EX
    TEST -->|Yes| A2["Preview compensation + fresh approval"]
    A2 --> CO["Execute allowed inverse and verify"]
    CO --> OUT["Recovery result linked to original run"]
```

Simulation is a different execution policy, not a browser checkbox: allow only verified read-only operations or isolated test environment. Compute change diff using deterministic rule mappings; identify incomplete data and unknown side effects. Zero intended actual writes; tests must verify no external change. A preview is not proof of all real-world side effects. If target system can't reliably qualify read-only actions, do not attempt a live dry-run; use a safe fixture or block.

Undo is **compensating action**, not external rollback transaction. ChangeRecord contains affected record logical identity, approved fields, old and observed new values, external timestamp/version if available, action receipt and reversibility type. If another actor modified a field, stop and show conflict. No blind reassertion of previous state; require fresh permission/approval when appropriate and verify restored state. Email send, financial payment and permanent deletion generally cannot be generically undone; show unsupported/irreversible and manual recovery path; do not offer fake button.

### 11.3 Learning, proactive discovery and workflow reuse

### Diagram 17 — Consent-to-skill lifecycle

```mermaid
flowchart TD
    C{"Explicit recording/discovery consent on selected origin?"}
    C -->|No| B["No capture"]
    C -->|Yes| M["Minimise semantic interaction metadata; exclude secrets"]
    M --> FP["Create bounded action sequence fingerprints"]
    FP --> REP{"Repeated pattern or explicit recording?"}
    REP -->|No| KEEP["Retain minimal data within approved window or delete"]
    REP -->|Yes| S["Candidate workflow with evidence / effort estimate"]
    S --> U{"User review"}
    U -->|Dismiss| DEL["Discard candidate / honor retention request"]
    U -->|Edit / accept| DR["Draft versioned workflow / skill"]
    DR --> TEST["Validate against safe fixture / dry-run"]
    TEST --> PUB{"Publish explicitly approved scope?"}
    PUB -->|No| DR
    PUB -->|Yes| VER["Immutable reusable version"]
    VER --> RUN["Run with current inputs + approvals and verification"]
    RUN --> COR{"User correction?"}
    COR -->|Yes| DR
    COR -->|No| DONE["Evidence/ROI, reuse later"]
    M -->|Consent revoked| B
```

Proactive discovery uses repeated semantic sequence patterns, user-approved site scope, bounded timestamps and counts. First implementation can use deterministic normalized action fingerprints and threshold; no background surveillance or hidden screenshot capture, no exact novelty claim. Estimate opportunity using measured or user-confirmed duration with explicit assumptions. Do not record password values or data copied from unrelated tabs. Deleting/revoking processing invalidates future selection and stops capture; handle approved retention separately.

Teach-by-correction creates candidate mapping/rule tied to domain and workflow version (semantic field, locator hints, input mapping, preconditions, validation). Present current versus proposed rule, one-time fix vs reusable, test and require publish review. Version history and revert are application metadata changes, not third-party undo. Skill retrieval uses deterministic workspace/domain/intent matching and user constraints. No implicit foundation-model training, broad cross-site transfer or privilege inheritance. Optional embeddings are deferred unless measured need; private data policy applies to any embedding.

### 11.4 Scheduling, continuous monitoring and exception handling

### Diagram 18 — Durable schedules and finite monitor

```mermaid
flowchart TD
    SET["Workflow version + timezone + interval / condition + expiry"] --> DUE["Persist due occurrence"]
    TICK["Local poller or qualified signed cloud cron"] --> DUE
    DUE --> CLAIM{"Unique occurrence + current policy?"}
    CLAIM -->|Invalid / revoked| BLOCK["Blocked / skipped and notify"]
    CLAIM -->|Valid| AV{"Runner/session/model and quota available?"}
    AV -->|No| MIS["Wait / skip / bounded catch-up per policy"]
    AV -->|Yes| JOB["Lease queued run and execute permitted check"]
    JOB --> GOAL{"Condition satisfied?"}
    GOAL -->|Yes| FIN["Complete monitor and notify; stop next jobs"]
    GOAL -->|No| EXP{"Expiry / budget reached?"}
    EXP -->|Yes| END["Expire / blocked and notify"]
    EXP -->|No| NEXT["Store next due time"]
    NEXT --> DUE
    MIS --> EXP
```

Support one-time and recurring schedules plus explicitly supported condition triggers; use IANA time zone + UTC due timestamps, next occurrence, unique occurrence ID and deadline. Clock/due logic uses server clock. No infinite open-ended browser session for monitoring; each check is bounded and session reused only if explicitly authorized and safe. Default read-only conditions; write action must have current explicit approval policy/scope. If local runner offline or remote host sleeps, surface next due/last result/stale/blocked; do not silently move sessions or exceed budget.

Per-item batch states: `PENDING`, `IN_PROGRESS`, `VERIFIED`, `SKIPPED`, `EXCEPTION`, `UNKNOWN_EFFECT`, `RECOVERY_PENDING`. Independent safe items continue only if approved workflow allows, with per-item dedupe and isolated scope. Systemic authentication/policy issues stop affected execution. Exception inbox groups category, reason, evidence, expected/actual, item status and available correction/retry/skip/escalate. Retry creates new bounded attempt linked to original or recovery run for terminal run; recheck write effects, not full batch re-execution.

### 11.5 ROI and reporting pipeline

- Collect baseline manual active time (user-provided with source/measurement date, or consenting measured comparable workflow); human effort during automation includes prompt setup, review, intervention, correction and exceptions. Record actual run duration and browser/model usage separately; machine time is not the same as human time saved.
- Aggregate only comparable eligible completed work; partial/failed records reported separately, no fake totals. KPI denominators and date/workspace filters visible.
- Gross labour value = comparable saved hours × provided hourly rate; estimated net value deducts known incremental costs. For 20 completed runs × (30 manual minutes − 5 assisted minutes) = 500 minutes = 8.33 hours; at ₹300/hour = ₹2,500 gross. Do not equate this with guaranteed cash/payroll savings. Show assumptions, currency and unknown costs, support negative savings.
- Produce F01 dashboard aggregates, F30 ROI summaries and authorized report export from persisted records, not frontend demo numbers.

## 12. Deployment architecture and operational strategy

### 12.1 Zero-cost local-first topology

### Diagram 19 — Development and private-local deployment

```mermaid
flowchart TB
    subgraph Device["Developer / approved Windows laptop"]
        SPA["React app served locally"]
        EXT["Installed MV3 extension"]
        API["FastAPI local server"]
        HOST["Native companion"]
        WORK["Python worker + supervisor"]
        SCH["Local due-job scheduler"]
        DB[("Local PostgreSQL")]
        FILE[("Private local artifacts")]
        KC["OS keychain / device secrets"]
        CH["Dedicated Chromium profile"]
        ASR["Optional local Whisper / Ollama"]
        SPA --> API
        EXT <--> HOST
        HOST <--> API
        API <--> DB
        SCH --> DB
        WORK <--> DB
        WORK <--> HOST
        HOST --> CH
        HOST --> KC
        WORK --> FILE
        WORK --> ASR
    end
    CH --> SITE["Authorised website / synthetic fixture"]
    WORK -->|Only permitted non-sensitive content if chosen| AI["Eligible free remote model"]
```

Run API/worker/scheduler as separate processes with common code and local Postgres via installed service or optional Docker/Compose for DB. Dev credentials limited to local synthetic data. Python venv, pinned Python/Node/browser versions, existing laptop; initial concurrency one; record actual hardware and benchmark. No container orchestration or GPU rental requirement. Seed clearly labelled synthetic CRM/invoice/portal test fixtures, not employer data. Private mode omits external AI edge; offline deterministic or qualified local model, no call if unsupported.

### 12.2 Conditional hosted pilot

### Diagram 20 — Hosted + remote/paired-local hybrid pilot

```mermaid
flowchart TB
    U["User web browser"] --> P["Cloudflare Pages - static SPA"]
    U --> G["Authenticated HTTPS API / origin boundary"]
    subgraph H["Conditional Render hosted control plane"]
        G --> API["FastAPI"]
        API --> MOD["Domain services + policy + audit"]
        W["Bounded durable job worker"]
        MOD <--> W
    end
    subgraph DS["Supabase free pilot"]
        DB[("PostgreSQL - state/jobs/events")]
        FS[("Private artifacts")]
    end
    MOD <--> DB
    W <--> DB
    MOD <--> FS
    W --> FS
    CR["Optional Cloudflare Cron dispatcher"] -->|Authenticated due tick| API
    W --> AI["Eligible free runtime model"]
    W --> RB["Cloudflare Browser Run adapter"]
    RB --> SITE["Authorised external site"]
    D["Paired local companion"] -->|Scoped outbound pull / event push| API
    D --> LB["Dedicated local browser / approved tab"]
    LB --> SITE
    U -->|Scoped takeover only| RB
```

Hosted artifacts/data are allowed only if workspace privacy/organisation policy and provider terms permit. API checks all data access; do not place browser/provider API keys in static frontend. Prefer same-origin deployment/proxy to ensure safe web auth; prove cross-origin cookie/CSRF design if using separate origins. Browser provider sessions isolated from each other; live-view link must be authenticated/short-lived and revocable, never raw debugger endpoint in UI.

**Phase 1 constraints carried forward:** free Render service may sleep and filesystem is ephemeral; Supabase free limits and inactivity pause mean persistent state is not indefinite; Cloudflare Browser Run free allowance reported as 10 browser minutes/day with constraints; Chrome public store registration fee unless existing company account. Source pricing snapshot is in Phase 1, not a current guaranteed entitlement. Hard cap proposed at ≤8 browser minutes/day against verified 10-minute allowance, one concurrent session initially; revalidate actual quota before enabling. Never activate billing or use a paid fallback. Short remote demonstrations only unless real deployment/availability/worker tests prove broader use.

For constrained host, design job processing to be bounded, lease-backed and restartable; don't rely on indefinitely running background thread or task inside HTTP request. Optional signed due tick claims due work according to policy, never artificial keepalive. If free host can't provide independent durable worker/scheduler, use a local companion as controller of permitted remote browser for interim on-demand demo and clearly label it as dependent on local machine, not fully hosted unattended execution. Do not mislabel it as full hybrid production. Evaluate alternative free managed browsers only when current free account hard-stop and data handling can be verified.

### 12.3 Deployment config/environment separation

| Profile | Secrets | Data | Run availability |
|---|---|---|---|
| local-dev | Separate dev keys; no paid activation; synthetic data | Local test DB/private test files | Device on, one worker |
| local-private | OS approved secrets, local service credential | Local DB/files; no hosted sync | Hardware/network/site-dependent |
| staging/test | Test-only limited models, local/qualified remote fixture credentials | Synthetic seeded environment | Proof/testing; labelled fixture |
| hosted-pilot | Free account/service-specific backend secrets; own limited site sessions | Approved data only, private persistence | On-demand constrained, quotas/sleep disclosed |

No committed .env secrets, auth-state files, browser downloads, database dumps or user recordings. Example config includes names only; use secret manager/keychain/environment injection per profile. CI build/type/lint/test and supply chain checks; deployment job only after explicit owner gate and cost/account verification. Rollback application version uses DB migration compatibility and verified backup, never automates rollback of third-party site actions. Restart workers after policy/adapter change with lease reconciliation. Document supported environment and deployment runbook in later phases.

## 13. Observability, errors, performance and scaling

- **Observability:** task/run/step/item/action correlation IDs; UTC timestamps, actor/device, policy version, model/route reason, execution mode, action decision, receipt status, verification check, quota and duration; redacted error code and evidence ref. Do not log credentials, full prompts, confidential form values or unredacted screenshot. Audit event records domain/actor/action with minimal authorized metadata. User can inspect route, current step and failure reason without model internal reasoning.
- **Metrics:** run outcomes by state, verified coverage, extraction accuracy on labeled fixtures, provider calls/tokens/retries, browser seconds, lease expiry, queue age, approval wait, exception count, artifacts size, actual human active time and baseline. Percentages show numerator/denominator and exclusions. Sample dashboard never interpreted as actual.
- **Performance:** retain PRD's provisional local targets (p95 common reads under 2 seconds; event update under 3 seconds on declared config), measure separately external model/browser latency, frame rate, memory, disk and bandwidth. Use bounded frame rate, pagination, async IO, typed caches of nonsecret metadata, DB indexes during Phase 3. Do not claim enterprise throughput. Backpressure on workers, browser sessions, model requests and artifact size.
- **Scaling:** one local browser initially; grow read-only concurrent runs only after device/tenant and quota benchmark. Postgres-backed queue supports leasing; consider dedicated queue/broker or worker infrastructure only after real workload justifies, within revised budget. Avoid Redis/Celery/microservice overhead for early individual development.
- **Reliability:** distinguish transient vs permanent failure; bounded retries with jitter and retry-after, circuit breaker, checkpoint and deadline; never retry unknown writes blindly. On paused cloud session expiry require new session/revalidation. On client disconnect no hidden takeover or state loss; reconnect from sequence.
- **Recovery:** backup restore exercise; runtime state durable DB, artifact references hashes, no storage on ephemeral Render disk. Network loss -> worker lease expires safely; recheck effect receipt. Stop/revoke action grants at both control plane and runner. Test provider fallback and no-spend hard stops. Define actual retention and availability SLOs after POCs.

## 14. Complete feature-to-architecture traceability

Matrix maps all 30 PRD features to owner, module contracts, core data and proof gates. These are design mappings, not pass results; POC IDs refer to Phase 1's P01–P15. Local/cloud restrictions are preserved. No requirement is silently removed.

| ID / feature | UI / architecture components | Primary data | Validation focus |
|---|---|---|---|
| F01 Smart Dashboard | Dashboard + analytics/event services | RunEvent, Run, ROI baseline, usage | Real counts/time scope and tenant filters, no mock metrics (P14) |
| F02 Natural Language Task Assistant | Task composer + intent/planner + router | TaskIntent, PlanVersion | Clarification, privacy, typed scope, no invented actions (P02/P03) |
| F03 Multilingual Voice Commands | Push-to-talk + speech adapter + transcript review | Audio ref, transcript/intent | Tamil/Hindi/English/code-mix test, consent and text fallback (P04) |
| F04 Task Plan Preview | Plan editor + task service + policy | PlanVersion, approval plan revision | Edit before start; replan invalidates scope (P03/P07) |
| F05 Live Browser View | Run console + stream relay + runner | SessionGrant, frame refs | Redacted view, disconnect and remote live-view permission (P05/P06) |
| F06 Real-Time Execution Tracker | Event timeline + durable outbox/WebSocket | RunEvent, Step, revision | Sequence/dedupe/reconnect/partial state (P09/P12) |
| F07 Manual Takeover & Task Controls | Run control + exclusive session broker | Control epoch, command, grants | Pause acknowledgement/no concurrent action/revalidate handback (P05/P06) |
| F08 Human Approval Centre | Approval inbox + policy/approval service | Request, Decision, ApprovalGrant | Exact binding, denial, expiry, replay, role isolation (P07/P13) |
| F09 Intelligent Form Filling | Form mapping + deterministic validation + scoped runner | Schema, mapping, ActionAttempt | Required fields, scoped input, separate submission approval (P02/P07) |
| F10 Smart Data Extraction | Dataset preview + extraction node + source validator | Dataset, ItemOutcome, Evidence | Pagination, accessible row coverage, no fabricated data (P02/P06) |
| F11 Automated Report Generation | Reports + serialization/artifact service | Dataset, ReportArtifact | XLSX/CSV/PDF/JSON verify, safe downloads/formula text (P14) |
| F12 No-Code Workflow Builder | React Flow + validation/publish + DAG executor | WorkflowVersion, typed steps | Branches, bounded loops, immutable versions/permission (P10) |
| F13 Record & Automate | MV3 recorder + recording review/conversion | Consent, recording, WorkflowVersion | Selected tab only, redaction, parameterized replay (P05/P10) |
| F14 Workflow Template Library | Catalog + clone interface/workflow service | Template, WorkflowVersion | Required input/sites, tenant clone, no implicit authority (P10) |
| F15 Task Scheduling & Triggers | Schedule UI + due-job scheduler/lease | Schedule, Trigger, JobLease | Timezone, dedupe, missed session/offline and quota (P12) |
| F16 Task History & Execution Replay | Run history + ordered redacted events + rerun | Run, RunEvent, Artifact | Read-only replay vs new run; approval not reused (P09) |
| F17 AI Model Selection | Model settings + eligibility router + usage | ModelConfig, ResourceReservation | Manual preference, actual route, safe fallback, quota stop (P03) |
| F18 Secure Credential Vault | Connections + scoped session broker/keychain | CredentialReference, SessionGrant | Encrypted store/revoke/no prompts or logs exposure (P06/P13) |
| F19 Smart Notifications | In-app inbox + outbox and delivery adapter | Notification, preference, status | Dedupe, permission, event delivery, optional channels (P12) |
| F20 Team Workspace & Permissions | Team admin + identity/RBAC/policy/audit/RLS | Membership, Role, PolicyVersion | Cross-tenant endpoints/stream/artifact, reviewer rights and revoke (P13) |
| F21 Digital Employee Mode | Skill library + approved reusable rules + planner | SkillVersion, WorkflowVersion | Teach/apply versioned scope, disable/revert, no model retraining (P10) |
| F22 Proactive Task Discovery | Opt-in recording + fingerprint discovery | Consent, Signal, Candidate | Repeated permitted pattern, revoke/exclude/delete, no auto-run (P05/P10) |
| F23 Goal-Based Continuous Monitoring | Goal dashboard + finite condition checker/scheduler | GoalMonitor, occurrence, last result | Condition met stops, timeout/expiry/offline quota visible (P12) |
| F24 What-If Simulation & Dry Run | Preview diff + strict simulation policy | ChangeProposal, simulation evidence | No real writes, stale state invalidated, unclear effects blocked (P07) |
| F25 Evidence-Based Task Verification | Evidence UI + read-only verifier + artifact store | Verification, EvidenceRef, coverage | Independent postcondition; missing data gives partial/unverified (P02/P08) |
| F26 Intelligent Undo & Recovery | Changes/recovery panel + compensation adapters | ChangeRecord, RecoveryRun, Approval | Only supported undo with conflict/approval, verified restoration (P08) |
| F27 Teach-by-Correction | Field/target correction UI + reviewed skill rule | Correction, SkillVersion | Apply scoped correction, unrelated site unaffected (P10) |
| F28 Multi-Agent Collaboration | Role/timeline UI + LangGraph supervisor/subgraphs | AgentSubtask, evidence, budgets | Dependency, conflict, cancellation and permission subset (P11) |
| F29 Smart Exception Inbox | Exception triage + item states + targeted retry | ExceptionItem, ItemOutcome | 95/5 partial batch, rerun specific corrected items and no duplicate writes (P09) |
| F30 Automation ROI Intelligence | Analytics + baseline/usage/report services | ROIBaseline, ResourceUsage, run results | Correct 8.33 hrs/₹2,500 scenario, disclose estimates (P14) |

### 14.1 SYS-01–SYS-12 cross-cutting traceability

| ID | Architecture coverage |
|---|---|
| SYS-01 | Domain contracts, logical model, transactional events, plan/version lineage |
| SYS-02 | Session broker, observation target binding, origin/redirect checks and scoped action grant |
| SYS-03 | Durable queue, leases, bounded retries, unknown-effect reconciliation |
| SYS-04 | Snapshot+cursor events, frame channel, browser control fencing |
| SYS-05 | Deterministic backend and runner policy, approval, model/mode gate |
| SYS-06 | Workspace/per-run quotas, queue lease/concurrency/backpressure, explicit blocked state |
| SYS-07 | Private artifact adapter, validation, retention, authorized access |
| SYS-08 | Goal clarification, untrusted source boundaries, typed action validation |
| SYS-09 | Durable drafts/state, manual authentication, resume/recovery and audit |
| SYS-10 | Admin policy model/provider/site/session/retention/preferences, unsupported states |
| SYS-11 | MV3 companion pairing, page consent, recording indicator, revoke and protocol version |
| SYS-12 | Isolated fixture environments, measured events, clear simulated vs real labels |

## 15. Proposed repository and project folder structure

Monorepo structure is planned only. This document does not create code or implementation directories. Common architecture/contract docs are single source; frontend agents must not invent API fields or generate production backend mock responses. Backend agents must not replace UI contracts without version/change review.

```text
Z-Operator/
├── README.md
├── AGENTS.md                         # Shared PRD/architecture/coding rules for dev agents
├── docs/
│   ├── 01_Z-Operator_PRD.md
│   ├── 02_Z-Operator_Technical_Feasibility.md
│   ├── 03_Z-Operator_System_Architecture.md
│   ├── 04_Database_Schema.md         # Phase 3
│   ├── 05_API_Contracts.md           # Phase 3
│   ├── 06_UI_UX_Specification.md      # Phase 4
│   ├── adr/
│   ├── threat-model/
│   ├── diagrams/
│   ├── decisions/
│   └── runbooks/
├── apps/
│   ├── web/                         # Google AI Studio React export, reviewed by dev
│   │   ├── src/
│   │   │   ├── app/
│   │   │   ├── layouts/
│   │   │   ├── components/
│   │   │   ├── features/
│   │   │   │   ├── dashboard/
│   │   │   │   ├── tasks/
│   │   │   │   ├── execution/
│   │   │   │   ├── approvals/
│   │   │   │   ├── workflows/
│   │   │   │   ├── recordings-skills/
│   │   │   │   ├── discovery/
│   │   │   │   ├── schedules-goals/
│   │   │   │   ├── reports-history/
│   │   │   │   ├── exceptions-recovery/
│   │   │   │   ├── models-connections/
│   │   │   │   ├── team-security/
│   │   │   │   └── analytics-notifications/
│   │   │   ├── api/
│   │   │   ├── events/
│   │   │   ├── hooks/
│   │   │   └── styles/
│   │   └── tests/
│   └── extension/
│       ├── manifest/
│       ├── sidepanel/
│       ├── background/
│       ├── content/
│       ├── capture/
│       ├── bridge/
│       ├── permissions/
│       └── tests/
├── backend/
│   ├── pyproject.toml
│   ├── z_operator/
│   │   ├── api/
│   │   │   ├── routes/
│   │   │   ├── middleware/
│   │   │   └── dependencies/
│   │   ├── domain/
│   │   │   ├── identity/
│   │   │   ├── workspaces/
│   │   │   ├── tasks/
│   │   │   ├── workflows/
│   │   │   ├── runs/
│   │   │   ├── approvals/
│   │   │   ├── browser_sessions/
│   │   │   ├── skills/
│   │   │   ├── discovery/
│   │   │   ├── scheduling/
│   │   │   ├── verification/
│   │   │   ├── exceptions/
│   │   │   ├── recovery/
│   │   │   └── analytics/
│   │   ├── application/              # Use cases and policy-enforced services
│   │   ├── contracts/                # Pydantic contracts and stable events
│   │   ├── orchestration/
│   │   │   ├── supervisor/
│   │   │   ├── nodes/
│   │   │   ├── checkpoints/
│   │   │   └── specialist_roles/
│   │   ├── policy/
│   │   │   ├── actions/
│   │   │   ├── data_egress/
│   │   │   ├── site_scope/
│   │   │   ├── quota/
│   │   │   └── grants/
│   │   ├── infrastructure/
│   │   │   ├── db/
│   │   │   ├── repositories/
│   │   │   ├── queue/
│   │   │   ├── event_outbox/
│   │   │   ├── models/
│   │   │   │   ├── router/
│   │   │   │   ├── gemini/
│   │   │   │   ├── groq/
│   │   │   │   ├── ollama/
│   │   │   │   └── speech/
│   │   │   ├── browser/
│   │   │   │   ├── playwright_local/
│   │   │   │   ├── extension_tab/
│   │   │   │   └── remote_cdp/
│   │   │   ├── credentials/
│   │   │   ├── artifacts/
│   │   │   ├── reports/
│   │   │   └── notifications/
│   │   ├── worker/
│   │   ├── scheduler/
│   │   └── observability/
│   ├── migrations/
│   └── tests/
├── companion/                        # Native host and local device service
│   ├── pairing/
│   ├── grants/
│   ├── protocol/
│   ├── browser_control/
│   ├── installation/
│   └── tests/
├── packages/
│   ├── shared-contracts/             # OpenAPI-generated TS types, event schemas
│   └── ui-components/
├── fixtures/
│   ├── synthetic-crm/
│   ├── invoice-portal/
│   ├── test-forms/
│   ├── pagination/
│   └── adversarial-pages/            # Safe test-only prompt injection/edge cases
├── tests/
│   ├── contract/
│   ├── e2e/
│   ├── isolation/
│   ├── failure-recovery/
│   ├── security/
│   └── evaluations/
├── infra/
│   ├── local/
│   ├── cloud-pilot/
│   └── optional-cron-dispatcher/
├── scripts/
├── .github/workflows/                # CI review and gated deployment
├── .env.example                      # Variable names only, no secrets
└── .gitignore                        # Exclude venv, auth state, credentials, artifacts, private DBs
```

**Boundary rule:** domain imports no transport/provider SDK directly; infrastructure implements ports; application orchestrates authorized use cases; API and worker call application services. TypeScript contracts generated from Phase 3 authoritative OpenAPI/events after review; any changes versioned. Native protocol and worker schema shared without storing secrets. Remote Node adapter only if CDP POC needs it; add under infrastructure, not a new core backend. No entire microservice per feature.

## 16. Verification architecture and engineering gates

Testing plans are architecture-level acceptance, not implemented tests or measured results. Phase 1 P01–P15 remain required. Preserve synthetic labeled fixtures and real integration tests only with permission.

| Layer | Architectural test target |
|---|---|
| Unit | Intent/output schema, effect category, approval digest/expiry, quota arithmetic, state transitions, lease/fence rules, ROI calculations, file sanitization |
| Contract | FastAPI/OpenAPI and frontend/extension types; runner action and observation; event cursor, uniform errors, version negotiation |
| Integration | Postgres transactional outbox/lease, checkpointer, artifact access, local runner/extension pairing, remote CDP, provider registry/fallback, scheduler and notification |
| E2E | Prompt → preview → live run → report; voice transcript; approved form/update; dry run; compensation; recording/learning; discovery consent; goal monitor; multi-agent and exceptions |
| Security | Indirect prompt injection in text/image/files; origin/redirect/private-network denial; approval tampering/replay; cross-tenant DB/API/streams/artifacts; credential redaction; no unauthorized capture; quota abuse |
| Failure | Disconnect, wake/restart worker, duplicate job/event, stale grant/lease, uncertain write, provider outage/429, login expiry, cancellation and handback |
| Performance | Actual device single-run baseline, concurrent read-only stress only with headroom, p95 app/API events, memory/frame/call timings and quota |
| Accessibility / UX | Keyboard accessible workflow edit, voice text fallback, clear pause/uncertain/partial states, permission denied and browser support |
| Release audit | Codex independent review and reproducible evidence for F01–F30, SYS01–12, local/cloud mode coverage, no unsafe release blockers |

**Acceptance gates:** all 30 features have passing mode-appropriate user-facing tests and traceable backend evidence. PRD targets: eligible task success ≥90% on 30+ declared benchmark runs, readable extraction accuracy/coverage ≥95%, 100% sensitive approval/tenant isolation/dry-run safety tests, 100% declared supported recovery cases restored or conflict-blocked. Fully verified means required checks pass. Proposed pilot measure median ≥30% human time reduction on three comparable recurring workflows; report sample and actual measured values. No-target loophole: safety failures cannot be compensated by aggregate model performance. No release until provider free-only/account and actual hybrid browser control/stream/restart feasibility demonstrated.

### 16.1 Implementation sequencing constraints (future work only)

1. Before freezing provider/runner-dependent design, complete Phase 1 P01–P06 (actual laptop, DOM fixture, providers, voice, extension/native host and separate cloud browser). Record decision whether hosted worker is durable on free infrastructure.
2. Phase 3 physical schema and API/event contracts; validate authorization, mode flags, approvals, queue and state transitions before frontend build.
3. Phase 4 page/wireframe/design system definitions using route inventory; test responsive states and controls against schema.
4. First vertical slice: identity/permissions, local safe runner, intent/plan, read-only CRM extraction, progress, evidence and reports.
5. Next: approvals, writes, simulation, manual takeover, independent verification, exception and supported recovery.
6. Next: workflow templates/recordings, approved skills/teaching/discovery, scheduling/monitor, model/voice, multi-agent, notifications, analytics.
7. Integrate all 30, test local/cloud capabilities and privacy gates, Codex audit, deploy only within approved limits. Interim local release explicitly not full production.

## 17. Architecture decision records and unresolved gates

| ADR | Decision | Alternatives rejected/deferred | Status |
|---|---|---|---|
| ADR-01 | Modular monolith + isolated workers | Separate microservice for each feature | Proposed |
| ADR-02 | DOM-first Playwright controlled primitives | Unrestricted vision-first GUI agent | Proposed; fixture test |
| ADR-03 | LangGraph with deterministic policy gates | Multiple overlapping agent frameworks | Proposed |
| ADR-04 | Postgres state/queue/outbox | Mandatory Redis/Celery before scale evidence | Proposed |
| ADR-05 | Explicit local/remote control-plane and execution/inference modes | Implicit cookie and data synchronization | Proposed |
| ADR-06 | Approved versioned skills/correction rules | Autonomous self-training or unreviewed memory | Proposed |
| ADR-07 | Hard zero-cost provider eligibility | Paid fallback, silent upgrade | Confirmed budget, implementation pending |
| ADR-08 | Independent verification and item exceptions | Success based on click/model claim | Proposed |
| ADR-09 | Supported compensation with state conflict checks | Generic irreversible undo | PRD-aligned |
| ADR-10 | MV3 consent and paired companion | Always-on all-site extension permissions | Proposed; P05 |
| ADR-11 | Static SPA plus constrained hosted API/DB/Browser Run; local-first | Paid cloud, assume always-on unsupported free worker | Conditional |
| ADR-12 | Short-lived scoped auth and RLS defense-in-depth | Trust client roles, expose CDP/secrets | Proposed, security review |

### Open decisions / phase exit

| Gate | Required evidence |
|---|---|
| Physical laptop OS/CPU/RAM/VRAM and supported desktop browser | Actual device inventory + P01 performance |
| Provider/model/speech and image support, quota, terms | Unbilled eligible accounts, test results with synthetic data, Tamil/Hindi/English coverage |
| Extension and companion protocol and distribution | Authenticated pairing/revoke, precise tab/capture permission and safe install/uninstall; store access/cost decision |
| Hosted browser/control plane scheduling/worker | Actual free end-to-end execution, scoped live view/takeover, durable restart/lease, no paid billing; otherwise conditional/blocked |
| Site-specific target support | Permissioned fixture/real pilot whitelist, external effects and supported compensations |
| Identity and organisation policy | Approved role separation, recovery method, retention/deletion, cloud privacy and approved channels |
| Data/schema and API contracts | Phase 3; indexes, constraint design, role/tenant policy, detailed OpenAPI and event schema |
| UI design/physical diagrams renderer | Phase 4 visual design; Mermaid diagrams here are an editable architecture specification and should be rendered in repository documentation |

**Phase 2 completion status:** Architecture specification and feature traceability delivered for review. No production code created, no cloud/provider activity, no test pass or operational capacity asserted. All empirical gates remain pending. Do not claim a complete hybrid implementation before the mode-specific tests and constraints are met.

## 18. References and diagram index

Primary basis:
- **01_Z-Operator_PRD.md v1.0** — Sections 1–15, F01–F30 and SYS01–SYS12 (owner-confirmed product baseline).
- **02_Z-Operator_Technical_Feasibility.md v1.0** — recommended stack, researched provider constraints, F01–F30 matrix, P01–P15 feasibility tests and source register R01–R50.

Additional official documentation reviewed for design constraints on 23 December 2026:
- [A01] [Playwright authentication and sensitive storage state](https://playwright.dev/python/docs/auth)
- [A02] [Playwright browser isolation](https://playwright.dev/python/docs/browser-contexts)
- [A03] [Chrome MV3 service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
- [A04] [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- [A05] [Chrome activeTab permission](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
- [A06] [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence)
- [A07] [LangGraph interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)
- [A08] [PostgreSQL SELECT/locking semantics](https://www.postgresql.org/docs/current/sql-select.html)
- [A09] [PostgreSQL row security policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- [A10] [OWASP Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
- [A11] [OWASP Tool Misuse and Exploitation](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/)

Architecture recommendations and diagrams are original proposed design, not external vendor claims of guaranteed safety or capacity. Check source/provider constraints before deployment.

| Diagram | Subject |
|---:|---|
| 1 | System context |
| 2 | Container/component topology |
| 3 | UI and live events |
| 4 | Native companion pairing and tab execution |
| 5 | Durable execution and crash handling |
| 6 | Run lifecycle state machine |
| 7 | LangGraph orchestration graph |
| 8 | Multi-agent supervision |
| 9 | Model routing and privacy/quota |
| 10 | Hybrid execution |
| 11 | Manual takeover/handback |
| 12 | Action policy and human approval |
| 13 | Security trust boundaries |
| 14 | Logical entity relationships |
| 15 | Verified CRM report data flow |
| 16 | What-if simulation and compensation |
| 17 | Discovery/skill learning lifecycle |
| 18 | Scheduling and continuous monitoring |
| 19 | Local deployment |
| 20 | Hosted hybrid deployment |

**Next deliverables: Phase 3 — Database Schema and API Contracts.** Define physical relational schema, constraints/indexes, transactional job/approval/event model, storage lifecycle, OpenAPI routes, authentication/authorization, runner/extension protocol and error/event schemas based on reviewed architecture. Continue with design only until owner requests implementation.

**End of architecture specification.**
