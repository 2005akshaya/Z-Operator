# Z-Operator — UI/UX & Frontend Specification
## Phase 4 | Product interface design and integration handoff

**Company:** z3Connect  
**Version:** 1.0 - proposed design baseline  
**Date:** 23 December 2026  
**Status:** Design only; no application/frontend/backend/extension implementation or deployment.  
**Companion:** [07_Z-Operator_Frontend_Development_Prompt.md](07_Z-Operator_Frontend_Development_Prompt.md)  
**Visual reference:** [08_Z-Operator_High_Fidelity_Mockups.pdf](08_Z-Operator_High_Fidelity_Mockups.pdf) (23 original static vector frames; all sample values fictional)

## 1. Source baseline and product decisions

Use the current five documents: [01_Z-Operator_PRD.md](01_Z-Operator_PRD.md), [02_Z-Operator_Technical_Feasibility.md](02_Z-Operator_Technical_Feasibility.md), [03_Z-Operator_System_Architecture.md](03_Z-Operator_System_Architecture.md), [04_Z-Operator_Database_Schema.md](04_Z-Operator_Database_Schema.md), [05_Z-Operator_API_Contracts.md](05_Z-Operator_API_Contracts.md), all v1.0, Library version 0 verified. F01–F30 scope remains mandatory. Web app + Chrome/Edge MV3 extension, hybrid local/cloud execution, independently selected inference/control plane, free-only resources, individual/organization tenants. Google AI Studio is a development tool, not the runtime model authority; React/TypeScript/Vite/Tailwind, React Router, TanStack Query, Zod, shared DTOs; backend remains FastAPI/PostgreSQL with authorized runner. No new backend endpoints assumed.

**Product position:** “Delegate browser work. Review every effect.” Distinctive pillars: transparent execution, scoped human review, evidence, recoverable supported effects, deliberate learning, finite goals and measured value. The UI must avoid claiming browser access it does not have. Target individual operators, business operators, workflow editors, approvers, administrators, viewers/auditors. Use permission and resource scope from verified backend principal; roles can be combined but owner/admin alone cannot execute or approve. 
   
**Design decisions proposed here:** light-first operational interface with dark ink sidebar; teal action color, neutral surface, data-first typography; optional dark theme only after contrast QA, no mandatory photography or illustrations, no branding borrowed from competitor; English interface initially, Tamil/Hindi/English voice where eligible. UI locale/timezone preferences are separate from validated speech support. Design uses synthetic “Northstar CRM” / example.test fixture, not a real CRM or private organization. Static mockups illustrate representative screens/states (not every modal variant or functional app).

## 2. Information architecture

Navigation grouped by task lifecycle rather than one menu per feature. Desktop sidebar 232px; workspace switcher with plane, creation action, then grouped routes. On desktop sidebar can collapse to 64px icons with tooltips; on tablet drawer; mobile bottom navigation (Overview, Tasks, Runs, Inbox, More) + drawer. Exception/approval counts are real recipient-scoped values, not decorative badges. Top bar breadcrumb, online/local/cloud context, notifications, profile. Global command/search only within loaded/authorized records; no endpoint for global server search, so use page-specific query/cursor filters. Every link deep-links to the relevant scoped route, not copied IDs from other tenants. Denied routes generic 403/404; remove permitted UI on membership revoke.

| Group | Primary links | Subviews |
|---|---|---|
| Workspace | Overview, Tasks, Live runs, Approvals | Composer, plan, simulations, run details, mappings, agents, approval detail |
| Build | Workflows, Templates, Recordings | Builder, version, clone, recording review |
| Operate | Schedules, Digital employees, Goals, Discovery | Trigger configuration, duties, skill library, goal checks, candidates |
| Review | History, Datasets, Reports, Exceptions, Recovery | Replay, verification, row source, artifact, exception resolution, change compensation |
| Insights | Analytics | ROI, baselines, quota usage |
| Settings | Models, Vault, Connections, Team, Roles, Security, Audit | Preferences, device pairing, consent, policies, assignments, retention |
| Global | Notifications, profile, workspace switch | Unread, channel prefs, session/account |

Routes in this document are UI routes; REST paths are separate. API base /api/v1/workspaces/{workspace_id}; absolute /api/v1 routes remain global. Dataset/report/change list require run context because Phase 3 contracts have no workspace-wide list; show run picker using GET /runs then selected run scoped lists; never invent aggregate endpoint. Navigation to run list can use /runs or /history sharing underlying query; real-time run page /runs/:id vs read-only /history/:id.

~~~mermaid
flowchart TD
  A[Sign in / workspace] --> D[Overview]
  D --> T[Task assistant]
  T --> P[Clarify and plan]
  P --> SIM[Dry run]
  P --> R[Start real run]
  SIM --> P
  R --> L[Live run]
  L --> AP[Approval review]
  AP --> L
  L --> EX[Exception inbox]
  L --> V[Verification]
  V --> DATA[Dataset and report]
  L --> H[History and replay]
  H --> CH[Supported recovery]
  T --> W[Workflow builder]
  W --> S[Schedule / employee / goal]
  S --> R
  EX --> C[Correction and skills]
  DISC[Opt-in discovery] --> W
  DATA --> ROI[ROI analytics]
~~~

## 3. Core journeys

### J01 - verified CRM report (F01,02,04,05,06,10,11,16,25,30)
1. Sign in → select personal/organization workspace → confirm local plane; pair compatible runner if needed. Check approved site and current capability.
2. Create task: “Retrieve all pending enquiries from Northstar CRM and generate an Excel report.” Select authorized origin, output fields and filters, browser/inference mode, privacy, finite limits. If unclear, answer server clarifications.
3. Review ordered plan, read classification, expected output and scope; confirm current digest where needed. Optional dry run read-only. Start real run creates new run ID.
4. Live screen shows run accepted/queued, then actual step events, redacted frame if available, independent verification, pause/stop controls. On blocked quota show eligible local alternative only after explicit approval.
5. Dataset preview shows expected/observed/verified counts, per-row source, unknown/partial gaps. Request XLSX; ready only after server-generated artifact validation. Download, review verification and immutable history.
6. Analytics counts verified comparable item and measured intervention; success metric/estimate explicitly labelled.

### J02 - sensitive form fill (F08,09,24,25,26,29)
Task mapping → required fields/error → confirm mapped values (not submit) → dry-run predicted diff → new real run → exact assigned approval. Reviewer sees records, old/new values, evidence, risk, expiry and limited digest. Approve/reject/change request; if changed, refresh and re-evaluate. Server confirms dispatch at safe point; independent verification. Unknown effect → exception reconcile instead of retry. Supported recovery preview starts new reviewed compensating run; original history unchanged.

### J03 - voice and manual takeover (F03,05,07,18)
Consent and choose supported language → capture → editable transcript → explicit confirm and text fallback. Local browser needs login/MFA → request takeover → pending safe-stop acknowledgement → manual owner → user navigates authorized tab only, secret view suppressed → handback → re-observe/current policy → resume or block. Consent can be withdrawn; no password in composer/voice logs.

### J04 - reusable workflow (F12,13,14,15,21,27)
Opt-in recording of approved tab (or template clone) → redacted event list → convert to draft → parameterize → keyboard or visual builder → validate and publish immutable version → review and start or configure disabled schedule → enable finite scoped schedule/employee. Correct mistaken field → one-time correction or reviewed versioned rule → test and approve → later use only within same site/task scope.

### J05 - proactive monitoring (F22,23,28,29)
Grant narrow discovery consent → repeated permitted metadata → candidate suggestion with rationale/estimate → accept as draft or dismiss. Define goal with measurable condition, allowed workflow, finite deadline/check count, cadence and alert → activate → checks, status, evidence → met/expired/blocked/stopped. Specialist subtasks visible with scope/dependencies; one failed item enters exception queue while independently safe items may continue; no self-authorized autonomous behavior.

### J06 - organization review (F17–20,30)
Admin creates organization + membership/role/assignment, configures approved site, policy, privacy and eligible providers; operator runs assigned scope; approver reviews only assigned exact changes; auditor sees scoped redacted evidence; revoke immediately detaches stream and controls. ROI manager selects comparable baseline and period, sees observed and estimated data, exports private artifact. No cross-tenant state.

## 4. Design system

### Brand tokens (CSS names; exact hex in mockups)
| Token | Light | Usage |
|---|---|---|
| --color-bg | #F4F7FA | Shell canvas |
| --color-surface | #FFFFFF | Panels, cards and controls |
| --color-ink | #14283C | Primary content |
| --color-muted | #526779 | Secondary text |
| --color-line | #D9E3E9 | Borders and separators |
| --color-nav | #11263A | Sidebar |
| --color-nav-text | #D8E6ED | Sidebar content |
| --color-primary | #007C76 | Main action / active navigation accent |
| --color-primary-hover | #00645F | Hover |
| --color-primary-soft | #DBF4EF | Selected/eligible backgrounds |
| --color-info | #245B9B | Running/read or informational |
| --color-info-soft | #E7F0FC | Information background |
| --color-success | #166B47 | Verified/completed |
| --color-success-soft | #E2F5EA | Success background |
| --color-warning | #895213 | Pending/review/partial |
| --color-warning-soft | #FFF1D9 | Warning background |
| --color-danger | #A32C39 | Destructive/failed |
| --color-danger-soft | #FDE9EA | Error background |
| --color-focus | #215FBC | Visible focus ring |

Typography: Inter (locally bundled OFL or system fallback), Noto Sans Tamil/Devanagari fallback as eligible; system monospace for IDs/UTC, tabular numerals. Desktop page title 28/36 semibold, section 18/26 semibold, body 14/22, labels 13/18, captions 12/18, hero metric 32/40. Mobile 24/32 title, 14/22 body. No decorative headings, slogans or badge numbering. Spacing scale 4,8,12,16,24,32,40,48px; surface radius 10–12, input radius 8, modal radius 16; subtle elevation only popover/modal. Grid 12 columns (24 gap), max width 1440+ fluid, table sticky headers. Border and contrast not color alone. Button heights 40 desktop, 44 touch; icon hit areas 44 touch; destructive actions red outline and explicit confirmation. Primary button meaningful verb, one per dominant panel. Focus ring 2px + 2px offset; no motion required; prefers-reduced-motion. 

Components: AppShell, WorkspaceSwitcher, PageHeader, SidebarNav, MobileNav, Breadcrumbs, Button, IconButton, TextField, TextArea, Select, MultiSelect, RadioCards, Toggle, FileDropzone, FilterBar, CursorPagination, DataTable, KeyValue, Skeleton, EmptyState, InlineProblem, StatusChip (text+icon), RiskChip, MetricCard, ProgressBar, Banner, Tabs, Modal, Drawer, Toast, ConfirmationDialog, ActionPendingBanner, EvidenceCard, ScopeSummary, ConsentDialog, ModeBadge, ModelRouteBadge, QuotaMeter, BrowserViewport, EventTimeline, ControlBar, ApprovalDiff, GraphCanvas + accessible step list, TranscriptEditor, ObjectInspector, SourceLink, CoverageSummary, ChartWithTable, ArtifactDownload.
   
Icons: Lucide-style consistent outline 18–20px, accessible name for icon-only controls, do not use icon alone as colored status. Buttons/states: default/hover/focus/active/disabled/loading; tooltip explains disabled action. Inputs: helper text, inline error linked via aria-describedby, read-only distinct, no placeholder-only label. Charts: text/table alternative, labelled axes, zero vs unknown, no misleading scales. Tables: row labels, keyboard reachable actions, stable sort/filter, no invisible offscreen action. Focus trap modal, restore triggering focus, Esc closes non-destructive dialogs; don't dismiss while secret/action pending without clear status.

**Accessibility target:** WCAG 2.2 AA, normal text contrast at least 4.5:1, large text 3:1, non-text UI contrast 3:1 where required; prefer 44px actionable target (minimum WCAG requirement subject to exceptions 24px); keyboard alternatives to drag, skip link, focus visible/not obscured, aria-live polite status, assertive critical safety, semantic heading landmarks; screen reader table/graph alternative, no color-only meaning. Contrast and screen-reader audits remain implementation gates, not claimed certification.

## 5. Screen-by-screen specifications

Screen IDs are stable handoff IDs. Scope legend: U active member own, RD authorized read, OP operator, ED workflow editor, AP scoped approver, AD admin, VW auditor, SV device. Controls render only with capability + resource scope; disabled reasons when action visible but unavailable. Every route supports global states in §7 and screen-specific states below. 
### A01 - Sign in

- **UI route:** /auth/login
- **Access:** Public | **Features:** F20 | **Visual frame:** M01
- **Components/layout:** Email/password, show/hide, sign in, recovery, session error; demo switch explicit in preview only.
- **Interaction, validation and failure:** Validate required fields; pending submit; generic invalid credentials; redirect only authorized route.
- **API mapping (Phase 3):** **POST /api/v1/auth/login**; **GET /api/v1/auth/me**

### A02 - Account access

- **UI route:** /auth/register | /auth/recovery | /auth/reset | /auth/verify
- **Access:** Public | **Features:** F20 | **Visual frame:** M01
- **Components/layout:** Registration form, verification/recovery confirmation, token reset form.
- **Interaction, validation and failure:** Display generic acceptance; token invalid/expired; local bootstrap alternative; no real email if unavailable.
- **API mapping (Phase 3):** **POST /api/v1/auth/register**; **POST /api/v1/auth/recovery**; **POST /api/v1/auth/reset**; **POST /api/v1/auth/verify-email**

### A03 - Setup & pairing

- **UI route:** /onboarding
- **Access:** U, AD | **Features:** F05, F17, F18, F20 | **Visual frame:** M01/M22
- **Components/layout:** Workspace name/type, plane badge, provider availability, companion installation/pair, site permission checklist.
- **Interaction, validation and failure:** Create workspace; show fingerprint; explicit confirm; skip pairing to browse; offline/unsupported status.
- **API mapping (Phase 3):** **POST /api/v1/workspaces**; **GET /models/availability**; **POST /devices/pairings**; **POST /devices/pairings/{id}/approve**; **GET /devices**

### A04 - Workspace switcher

- **UI route:** /workspaces
- **Access:** U | **Features:** F20 | **Visual frame:** M16
- **Components/layout:** Available workspace cards, kind/plane, current membership; create dialog.
- **Interaction, validation and failure:** Clear query/subscriptions/transient sensitive data before switch; revoked workspace forbidden.
- **API mapping (Phase 3):** **GET /api/v1/workspaces**; **POST /api/v1/workspaces**; **GET /**

### D01 - Overview

- **UI route:** /dashboard
- **Access:** RD | **Features:** F01, F06, F08, F19, F29, F30 | **Visual frame:** M02
- **Components/layout:** Date filter, run metrics, active queue, attention list, recent runs, quota, ROI with basis.
- **Interaction, validation and failure:** Deep links; empty first task CTA only OP; skeleton/error/refresh; null unknown.
- **API mapping (Phase 3):** **GET /dashboard**; **GET /runs**; **GET /quota**; **GET /roi/summary**

### T01 - Tasks list

- **UI route:** /tasks
- **Access:** RD/OP | **Features:** F02, F04, F16 | **Visual frame:** M03/M13
- **Components/layout:** Search by locally loaded title (label limited), status/owner, list, create, draft/edit, archive.
- **Interaction, validation and failure:** Cursor pagination; confirm archive; active run history retained; access denied.
- **API mapping (Phase 3):** **GET /tasks**; **POST /tasks**; **DELETE /tasks/{id}**

### T02 - Task composer

- **UI route:** /tasks/new | /tasks/:id/edit
- **Access:** OP | **Features:** F02, F03, F09, F17, F18 | **Visual frame:** M03
- **Components/layout:** Goal, title, language, voice sheet, authorized sites, input refs/files, privacy, execution and inference, expected fields/format, limits.
- **Interaction, validation and failure:** Save draft/revision, generate plan, clarify, confirm transcript, inspect eligibility; attach scanned file only.
- **API mapping (Phase 3):** **POST /tasks**; **PATCH /tasks/{id}**; **GET /sites**; **GET /models/availability**; **GET /credentials**; **POST /artifacts**; **POST /voice/transcriptions**; **GET /voice/transcriptions/{id}**; **PATCH /voice/transcriptions/{id}**; **DELETE /voice/transcriptions/{id}**; **POST /consents**

### T03 - Clarification & plan preview

- **UI route:** /tasks/:id/plan
- **Access:** OP/RD | **Features:** F02, F04, F24 | **Visual frame:** M04
- **Components/layout:** Questions, interpreted goal, graph steps, target origin, risk, mode, output, versions and scope diff.
- **Interaction, validation and failure:** Answer required clarification, regenerate, confirm exact digest, simulate or start separate real run; conflict refresh.
- **API mapping (Phase 3):** **GET /tasks/{id}**; **GET /tasks/{id}/clarifications**; **POST /tasks/{id}/clarifications/{qid}/answer**; **POST /tasks/{id}/plan**; **GET /tasks/{id}/plans**; **GET /tasks/{id}/plans/{pid}**; **POST /tasks/{id}/plans/{pid}/confirm**; **POST /runs**; **POST /simulations**

### T04 - Dry-run result

- **UI route:** /simulations/:id
- **Access:** OP/RD | **Features:** F24, F08 | **Visual frame:** M04
- **Components/layout:** Dry-run banner, predicted diffs, assumptions, limitations, coverage, scope/revision.
- **Interaction, validation and failure:** Read-only result; explicitly return to current plan to start real; stale/no support visible; never apply directly.
- **API mapping (Phase 3):** **GET /simulations/{id}**; **GET /runs/{id}**; **POST /simulations**; **GET /operations/{id}**

### R01 - Live run command center

- **UI route:** /runs/:id
- **Access:** RD/OP | **Features:** F05, F06, F07, F17, F28 | **Visual frame:** M05/M20
- **Components/layout:** Run/verification separate chips, progress, browser stage, session owner, timeline, agent/model tabs, control commands.
- **Interaction, validation and failure:** Pause/cancel/takeover/handback pending until ack; reconnection; safe auth handoff; unknown effect block.
- **API mapping (Phase 3):** **GET /runs/{id}**; **GET /runs/{id}/steps**; **GET /runs/{id}/items**; **GET /runs/{id}/events**; **POST /runs/{id}/commands**; **GET /runs/{id}/commands/{cid}**; **GET /runs/{id}/sessions**; **POST /runs/{id}/sessions**; **GET /sessions/{id}**; **GET /sessions/{id}/frame**; **POST /sessions/{id}/capture**; **POST /sessions/{id}/auth-handoff**; **POST /sessions/{id}/release**; **GET /runs/{id}/agents**; **GET /runs/{id}/model-routes**; **POST /stream-tickets**

### R02 - Form field review

- **UI route:** /runs/:id/mappings
- **Access:** OP/RD | **Features:** F09, F08, F27 | **Visual frame:** M07
- **Components/layout:** Field table, required, input value reference, confidence, site/pinned step, preview and validation.
- **Interaction, validation and failure:** Confirm or reject mapping row with revision; missing value blocks; submission separately requires action policy.
- **API mapping (Phase 3):** **GET /runs/{id}/form-mappings**; **PATCH /form-mappings/{id}**; **POST /corrections**

### R03 - Agent subtasks

- **UI route:** /runs/:id/agents
- **Access:** RD | **Features:** F28, F06, F17 | **Visual frame:** M20
- **Components/layout:** Supervisor graph, roles, status, scope, dependency and evidence links, route history.
- **Interaction, validation and failure:** Read-only observability; navigate parent run controls; partial/conflict; no direct agent command.
- **API mapping (Phase 3):** **GET /runs/{id}/agents**; **GET /runs/{id}/model-routes**; **GET /runs/{id}/evidence**

### AP01 - Approval inbox

- **UI route:** /approvals
- **Access:** AP | **Features:** F08, F29 | **Visual frame:** M06
- **Components/layout:** Status/run filters, expiry, reviewer, risks, queue list.
- **Interaction, validation and failure:** Open scoped detail; read-only if expired/consumed; no select-all approval.
- **API mapping (Phase 3):** **GET /approvals**

### AP02 - Approval detail

- **UI route:** /approvals/:id
- **Access:** AP | **Features:** F08, F24, F26 | **Visual frame:** M06
- **Components/layout:** Exact diff, record keys, risk, origin, evidence, deadline, scope/plan digest, reviewer and reason.
- **Interaction, validation and failure:** Approve/reject/request revision; use fresh nonce and current revision; 409 refresh; approval not execution.
- **API mapping (Phase 3):** **GET /approvals/{id}**; **POST /approvals/{id}/decisions**

### DA01 - Datasets & preview

- **UI route:** /datasets?run=:id | /datasets/:id
- **Access:** RD/data.read | **Features:** F10, F11, F25 | **Visual frame:** M08
- **Components/layout:** Run selector, dataset list/schema, row table/filter, row/source drawer, coverage/missing fields.
- **Interaction, validation and failure:** Authorized run required; typed filter op/value, cursor; show evidence; generate report.
- **API mapping (Phase 3):** **GET /runs/{id}/datasets**; **GET /datasets/{id}**; **GET /datasets/{id}/rows**; **POST /runs/{id}/reports**

### DA02 - Reports & download

- **UI route:** /reports?run=:id | /reports/:id
- **Access:** RD/OP | **Features:** F11, F16, F25 | **Visual frame:** M09
- **Components/layout:** Run report list, format/parameters, report coverage/provenance and artifact details.
- **Interaction, validation and failure:** Generate pending operation, download ready only, erasure confirm; preview metadata/table from dataset; no unsafe HTML.
- **API mapping (Phase 3):** **GET /runs/{id}/reports**; **POST /runs/{id}/reports**; **GET /reports/{id}**; **GET /reports/{id}/download**; **DELETE /reports/{id}**; **GET /artifacts/{id}**; **GET /artifacts/{id}/download**

### W01 - Workflow library

- **UI route:** /workflows
- **Access:** RD/ED | **Features:** F12, F14, F21 | **Visual frame:** M10/M11
- **Components/layout:** Workflow cards/table, owner, status/version, filter, create and archive.
- **Interaction, validation and failure:** Create draft; clone selected version; no publish execution.
- **API mapping (Phase 3):** **GET /workflows**; **POST /workflows**; **GET /workflows/{id}**; **PATCH /workflows/{id}**; **POST /workflows/{id}/clone**

### W02 - Workflow builder

- **UI route:** /workflows/:id/edit?version=:vid
- **Access:** ED | **Features:** F12, F13, F14, F24 | **Visual frame:** M10
- **Components/layout:** Node palette, canvas, accessible step list, variable/form inspector, version history, validation results.
- **Interaction, validation and failure:** Save draft; validate; publish with digest; clone immutable published; dry-run via plan; undo local edits only.
- **API mapping (Phase 3):** **GET /workflows/{id}/versions**; **POST /workflows/{id}/versions**; **GET /workflows/{id}/versions/{vid}**; **PATCH /workflows/{id}/versions/{vid}**; **POST /workflows/{id}/versions/{vid}/validate**; **POST /workflows/{id}/versions/{vid}/publish**

### W03 - Template marketplace (workspace)

- **UI route:** /templates | /templates/:id
- **Access:** RD/ED | **Features:** F14 | **Visual frame:** M11
- **Components/layout:** Search/category, card requirements, clone dialog, published version and permission warning.
- **Interaction, validation and failure:** Instantiate creates draft; edit metadata or retire if ED; no purchase or runtime execution.
- **API mapping (Phase 3):** **GET /templates**; **POST /templates**; **PATCH /templates/{id}**; **POST /templates/{id}/instantiate**

### W04 - Record & review

- **UI route:** /recordings | /recordings/:id
- **Access:** ED | **Features:** F13, F12 | **Visual frame:** M11/M22
- **Components/layout:** Consent, site/device, recording indicator, event table, redacted placeholder fields, convert form.
- **Interaction, validation and failure:** Start, stop, review, parameterize, convert to draft/discard; stop on revoke; no raw event replay write.
- **API mapping (Phase 3):** **GET /recordings**; **POST /recordings**; **GET /recordings/{id}/events**; **POST /recordings/{id}/stop**; **POST /recordings/{id}/convert**; **DELETE /recordings/{id}**; **POST /consents**

### S01 - Schedules & triggers

- **UI route:** /schedules | /schedules/:id
- **Access:** OP/RD | **Features:** F15, F21 | **Visual frame:** M12
- **Components/layout:** List with next due local zone, trigger state, version selector, schedule editor, occurrence timeline.
- **Interaction, validation and failure:** Create disabled, validate finite limits, enable/pause, dry-run test, one-time webhook secret, disable.
- **API mapping (Phase 3):** **GET /schedules**; **POST /schedules**; **GET /schedules/{id}**; **PATCH /schedules/{id}**; **DELETE /schedules/{id}**; **GET /schedules/{id}/occurrences**; **POST /schedules/{id}/test-trigger**; **POST /schedules/{id}/webhook-key**

### S02 - Goal monitors

- **UI route:** /goals | /goals/:id
- **Access:** OP/RD | **Features:** F23, F21 | **Visual frame:** M18
- **Components/layout:** Measured condition/comparator, output field, source workflow, interval, expiry/check budget, result timeline.
- **Interaction, validation and failure:** Create paused, activate/pause/stop, progress vs known condition; blocked and stale due time visible.
- **API mapping (Phase 3):** **GET /goals**; **POST /goals**; **GET /goals/{id}**; **PATCH /goals/{id}**; **GET /goals/{id}/checks**

### H01 - Run history

- **UI route:** /history
- **Access:** RD | **Features:** F16, F01 | **Visual frame:** M13
- **Components/layout:** Date, status, task and kind filters, verification quality, timestamps and owner in authorized summary.
- **Interaction, validation and failure:** Inspect; use API filters only; domain/template filters deferred if server lacks support, no full-list claims.
- **API mapping (Phase 3):** **GET /runs**; **GET /runs/{id}**

### H02 - Read-only execution replay

- **UI route:** /history/:id
- **Access:** RD/OP | **Features:** F16, F25 | **Visual frame:** M13
- **Components/layout:** Immutable run, pinned plan, slider/step timeline, redacted snapshots, artifacts and verify tab.
- **Interaction, validation and failure:** Playback captured events only; explicit rerun modal using current plan/digest; new run; retention gaps.
- **API mapping (Phase 3):** **GET /runs/{id}**; **GET /runs/{id}/replay**; **GET /runs/{id}/evidence**; **GET /runs/{id}/verification**; **POST /runs/{id}/rerun**

### H03 - Evidence & verification

- **UI route:** /runs/:id/verification
- **Access:** RD/OP | **Features:** F25, F10, F11 | **Visual frame:** M13
- **Components/layout:** Summary pass/fail/unknown, accessible expected/observed, source + evidence artifact, coverage.
- **Interaction, validation and failure:** Read-only recheck request; show new check results; retention unavailable; no evidence fabricated.
- **API mapping (Phase 3):** **GET /runs/{id}/verification**; **GET /runs/{id}/evidence**; **GET /artifacts/{id}/download**; **POST /runs/{id}/verification**

### E01 - Exception inbox & resolution

- **UI route:** /exceptions | /exceptions/:id
- **Access:** OP/RD | **Features:** F29, F26 | **Visual frame:** M19
- **Components/layout:** Queue, severity filters, item/attempt context, effect certainty, evidence, assignment and resolution history.
- **Interaction, validation and failure:** Correct/skip/escalate/reconcile/retry only when allowed; unknown effect never retry; track pending.
- **API mapping (Phase 3):** **GET /exceptions**; **GET /exceptions/{id}**; **POST /exceptions/{id}/resolutions**; **GET /exceptions/{id}/resolutions**

### E02 - Changes & recovery

- **UI route:** /changes?run=:id | /recoveries/:id
- **Access:** OP/RD | **Features:** F26, F25, F08 | **Visual frame:** M19
- **Components/layout:** Change receipt, reversible status, before/after, supported inverse, preview/digest, conflict and recovery run.
- **Interaction, validation and failure:** Request preview; execute only fresh valid supported compensation pending new run/action review; reject unsupported.
- **API mapping (Phase 3):** **GET /runs/{id}/changes**; **POST /changes/{id}/recoveries**; **GET /recoveries/{id}**; **POST /recoveries/{id}/execute**; **POST /recoveries/{id}/reject**

### I01 - Digital employees

- **UI route:** /employees | /employees/:id
- **Access:** OP/RD | **Features:** F21, F15, F23, F27 | **Visual frame:** M17
- **Components/layout:** Duty profiles, workflow/site scope, finite limits, status, assigned run summaries; skills link.
- **Interaction, validation and failure:** Create draft, activate/pause/stop; show active run implication; no broad account authority.
- **API mapping (Phase 3):** **GET /employees**; **POST /employees**; **GET /employees/{id}**; **PATCH /employees/{id}**; **GET /employees/{id}/runs**

### I02 - Skill library & versions

- **UI route:** /skills | /skills/:id
- **Access:** ED/RD | **Features:** F21, F27 | **Visual frame:** M17/M20
- **Components/layout:** Skill cards, source/site, matcher, rules, tests, reviewer/version, active state.
- **Interaction, validation and failure:** Create draft, test, approve with permission; disable/archive; retire old version; no uncontrolled training.
- **API mapping (Phase 3):** **GET /skills**; **POST /skills**; **PATCH /skills/{id}**; **GET /skills/{id}/versions**; **POST /skills/{id}/versions**; **POST /skills/{id}/versions/{vid}/test**; **POST /skills/{id}/versions/{vid}/approve**

### I03 - Automation discovery

- **UI route:** /discovery
- **Access:** OP own | **Features:** F22 | **Visual frame:** M18
- **Components/layout:** Opt-in site list and capture state, suggestions, rationale, evidence of repetition, estimate/limitations.
- **Interaction, validation and failure:** Consent grant/withdraw; accept suggestion creates workflow draft; dismiss; erasure request.
- **API mapping (Phase 3):** **GET /consents**; **POST /consents**; **GET /discovery/candidates**; **POST /discovery/candidates/{id}/decision**; **POST /deletions**

### I04 - Teach by correction

- **UI route:** /corrections | /corrections/:id
- **Access:** ED/OP | **Features:** F27, F09 | **Visual frame:** M20
- **Components/layout:** Current incorrect mapping/action vs proposed expected, scope/consent, one-time vs reusable, status.
- **Interaction, validation and failure:** Create correction; accept/reject/withdraw; review and test skill version before approval.
- **API mapping (Phase 3):** **GET /corrections**; **POST /corrections**; **PATCH /corrections/{id}**; **POST /consents**

### AN01 - Automation ROI

- **UI route:** /analytics
- **Access:** RD/OP | **Features:** F30, F01, F17 | **Visual frame:** M21
- **Components/layout:** Date/workflow/baseline filters, observed time and comparable runs, gross value, usage, charts, methods.
- **Interaction, validation and failure:** Export private artifact; no cost/net unless supplied by reviewed future contract; null values explicit.
- **API mapping (Phase 3):** **GET /roi/summary**; **GET /usage**; **GET /quota**; **GET /roi/baselines**; **POST /roi/export**

### AN02 - Manual baselines

- **UI route:** /analytics/baselines
- **Access:** OP roi.write/RD | **Features:** F30 | **Visual frame:** M21
- **Components/layout:** Manual minutes, source, optional hourly rate/currency, effective date, baseline history.
- **Interaction, validation and failure:** Add/edit effective baseline; validate nonnegative units and currency; show estimated source.
- **API mapping (Phase 3):** **GET /roi/baselines**; **POST /roi/baselines**; **PATCH /roi/baselines/{id}**

### N01 - Notification center

- **UI route:** /notifications
- **Access:** U own | **Features:** F19 | **Visual frame:** M16
- **Components/layout:** Unread and category filter (client on loaded page), timeline, safe summary, mark read, preferences link.
- **Interaction, validation and failure:** Open authorized resource; mark read/all-through; blocked channels explicit.
- **API mapping (Phase 3):** **GET /notifications**; **POST /notifications/{id}/read**; **POST /notifications/read-all**

### N02 - Notification preferences

- **UI route:** /settings/notifications
- **Access:** U own | **Features:** F19 | **Visual frame:** M16
- **Components/layout:** In-app/email/webhook settings, frequency and eligibility, channel status.
- **Interaction, validation and failure:** Update supported preference; cannot enable unsupported channel as working; revision check.
- **API mapping (Phase 3):** **GET /notification-preferences**; **PUT /notification-preferences/{channel}**

### SET01 - Models & inference

- **UI route:** /settings/models
- **Access:** U/AD | **Features:** F17 | **Visual frame:** M14
- **Components/layout:** Preference auto/local/explicit, model capability list, privacy, language, quota, actual route link.
- **Interaction, validation and failure:** Update preference; AD provider eligibility/verify; no paid fallback, unsupported disabled reason.
- **API mapping (Phase 3):** **GET /models/availability**; **GET /models/preferences**; **PUT /models/preferences**; **GET /providers**; **PUT /providers/{provider}**; **POST /providers/{provider}/verify**; **GET /quota**

### SET02 - Credential vault

- **UI route:** /vault
- **Access:** OP/AD | **Features:** F18 | **Visual frame:** M15
- **Components/layout:** Alias/site/device, local/cloud vault location, status, grant management and enrollment.
- **Interaction, validation and failure:** Create missing ref, enroll via safe companion or gated approved secret endpoint, revoke confirmation; no reveal.
- **API mapping (Phase 3):** **GET /credentials**; **POST /credentials**; **PATCH /credentials/{id}**; **POST /credentials/{id}/enroll**; **DELETE /credentials/{id}**; **GET /credentials/{id}/grants**; **POST /credentials/{id}/grants**; **DELETE /credentials/{id}/grants/{gid}**

### SET03 - Devices & browser sessions

- **UI route:** /connections
- **Access:** U/AD | **Features:** F05, F07, F18 | **Visual frame:** M15/M22
- **Components/layout:** Paired device fingerprint, last seen, capabilities, local/remote session scope, pairing/revoke and auth handoff.
- **Interaction, validation and failure:** Pair/exchange via native protocol; revoke affects grants; explicit approved site/tab; no raw token.
- **API mapping (Phase 3):** **GET /devices**; **POST /devices/pairings**; **POST /devices/pairings/{id}/approve**; **DELETE /devices/{id}**; **GET /runs/{id}/sessions**; **POST /sessions/{id}/auth-handoff**

### SET04 - Team & invitations

- **UI route:** /settings/team
- **Access:** AD | **Features:** F20 | **Visual frame:** M16
- **Components/layout:** Member grid, active/suspended, role, invite and resource assignment drawers.
- **Interaction, validation and failure:** Invite, reassign, revoke/suspend member; last owner protected, no hidden server authority.
- **API mapping (Phase 3):** **GET /members**; **POST /invitations**; **DELETE /invitations/{id}**; **PATCH /members/{id}**; **PUT /members/{id}/roles**; **GET /resource-grants**; **POST /resource-grants**; **DELETE /resource-grants/{id}**

### SET05 - Roles & permissions

- **UI route:** /settings/roles
- **Access:** AD | **Features:** F20, F08 | **Visual frame:** M16
- **Components/layout:** Role table, capability matrix, custom role editor, separation of approver policy.
- **Interaction, validation and failure:** Create/edit nonbuiltin role; show effective scope and no implicit execution; stale revision refresh.
- **API mapping (Phase 3):** **GET /roles**; **POST /roles**; **PATCH /roles/{id}**

### SET06 - Site scopes, policy & privacy

- **UI route:** /settings/security
- **Access:** AD/U own consent | **Features:** F20, F18, F22, F27 | **Visual frame:** M15/M16
- **Components/layout:** Allowed origins/actions, policy versions, consent and retention settings, privacy egress and deletion request.
- **Interaction, validation and failure:** Add/disable site, new exact policy snapshot, withdraw consent/revoke, request deletion; clear sensitive cache.
- **API mapping (Phase 3):** **GET /sites**; **POST /sites**; **PATCH /sites/{id}**; **GET /policies**; **POST /policies**; **GET /settings**; **PATCH /settings**; **GET /consents**; **POST /consents**; **POST /deletions**; **GET /deletions/{id}**

### SET07 - Audit log

- **UI route:** /audit
- **Access:** AD/VW audit.read | **Features:** F20, F16, F08, F18 | **Visual frame:** M16
- **Components/layout:** Redacted immutable audit table, date/resource filters, correlation ID, outcome.
- **Interaction, validation and failure:** No edit/remove; copy safe correlation only; scope restricted.
- **API mapping (Phase 3):** **GET /audit**

### SET08 - Profile & session

- **UI route:** /settings/profile
- **Access:** U | **Features:** F20 | **Visual frame:** M01/M16
- **Components/layout:** Name, locale/timezone, session signout, workspace switch.
- **Interaction, validation and failure:** Patch own profile, renew/revoke; 401 redirects to login; no secret display.
- **API mapping (Phase 3):** **GET /api/v1/auth/me**; **PATCH /api/v1/auth/me**; **POST /api/v1/auth/renew**; **POST /api/v1/auth/logout**

### X01 - Extension toolbar

- **UI route:** extension/popup
- **Access:** U/device | **Features:** F05, F07, F13, F18 | **Visual frame:** M22
- **Components/layout:** Pair status, workspace, current permitted origin, open side panel, stop/revoke.
- **Interaction, validation and failure:** No action on nonapproved tab; explicit grant first; offline and incompatible version state.
- **API mapping (Phase 3):** **GET /devices**; **POST /devices/pairings**; **DELETE /devices/{id}**

### X02 - Extension task assistant

- **UI route:** extension/sidepanel/task
- **Access:** OP | **Features:** F02, F03, F04, F05, F09 | **Visual frame:** M22
- **Components/layout:** Selected tab authorization, text task, mode/limits, review web plan deep link; voice via supported web flow.
- **Interaction, validation and failure:** Create scoped draft; no immediate dispatch; explicit consent and permission; origin changes pause.
- **API mapping (Phase 3):** **POST /tasks**; **POST /tasks/{id}/plan**; **GET /tasks/{id}/plans**; **POST /consents**

### X03 - Extension run controls

- **UI route:** extension/sidepanel/run
- **Access:** OP/RD | **Features:** F05, F06, F07, F08, F09, F29 | **Visual frame:** M22
- **Components/layout:** Run/actor status, current step, counters, pause/cancel/takeover, approval link, permission indicator.
- **Interaction, validation and failure:** Pending safe-stop ack, handback recheck, approval exact detail in web; disconnected read-only; no content script bearer.
- **API mapping (Phase 3):** **GET /runs/{id}**; **GET /runs/{id}/events**; **POST /runs/{id}/commands**; **POST /stream-tickets**

### X04 - Extension recording

- **UI route:** extension/sidepanel/record
- **Access:** ED/U | **Features:** F13, F22, F27 | **Visual frame:** M22
- **Components/layout:** Explicit consent/domain, visible recording light, redacted actions, stop and review link.
- **Interaction, validation and failure:** Stop/revoke immediately; no passwords/other tabs; discovery opt-in distinct; native recording.event protocol.
- **API mapping (Phase 3):** **POST /consents**; **POST /recordings**; **POST /recordings/{id}/stop**; **GET /recordings/{id}/events**

### X05 - Device pairing & permissions

- **UI route:** extension/sidepanel/pair
- **Access:** U | **Features:** F05, F07, F18, F20 | **Visual frame:** M22
- **Components/layout:** Install companion instructions, fingerprint and expiry, permission request for active tab, revoke.
- **Interaction, validation and failure:** Device proof native; one-use challenge, mismatch/expired/denied, no blanket permission or store purchase.
- **API mapping (Phase 3):** **POST /devices/pairings**; **POST /devices/pairings/{id}/approve**; **POST /devices/pairings/{id}/exchange**; **DELETE /devices/{id}**

### SYS - System states

- **UI route:** /403 | /404 | /offline | /unsupported
- **Access:** Any | **Features:** F01, F05, F07, F20 | **Visual frame:** M23
- **Components/layout:** Permission denied/not found generic, retry connection, local device unsupported, go back/dash links.
- **Interaction, validation and failure:** Never disclose inaccessible IDs; offline only scoped cached redacted state; no queueing writes offline.
- **API mapping (Phase 3):** **GET /api/v1/health/live**; **GET /api/v1/auth/me**


## 6. Responsive and extension design

| Width | Shell | Content and action behavior |
|---|---|---|
| 1440+ desktop | 232px nav, top bar, 32px main margins, 12-column fluid | Live browser 7 columns + timeline 5; builder palette 220/graph fluid/inspector 300; 4 metric cards; approval inbox/detail split |
| 1024–1439 laptop | 216 or 64 collapsed nav, 24px margins | 3–4 KPI cards; live split 60/40 or stack; table bounded horizontal scroll; inspector drawer |
| 768–1023 tablet | drawer nav, 20px margins, 8 columns | 2 cards per row; live view over tracker; graph list/inspector drawer; details stack |
| 320–767 mobile web | compact header, bottom nav 56px + safe area, 16px margins | 1–2 KPI cards, table as labelled rows or horizontal scroll gated; full-screen drawers; sticky control bar not hiding focus; live preview read-only when unsupported; no claim local extension installs on mobile |
| MV3 side panel 320–480 | single column, 12–16px padding | workspace/connection/allowed origin always visible; compact task/record/run states, 44px targets; approval exact review opens scoped web page; overflow scroll; no desktop graph in panel |

Test 320, 390, 768, 1024, 1440 widths, 200% zoom, long goal/locale, RTL-ready spacing even though initial locales LTR. Don't hide risk, status, data location or stop controls on small screens. Device capability determines actions; mobile web can review/control a permitted remote/paired run via server if allowed, not host a local browser extension by assumption.

**Extension UI:** toolbar popup provides selected workspace, companion status, selected origin and “Open side panel”, “Pair device” or “Stop / revoke”. Side panel states: unpaired (install verified native host guidance, fingerprint/challenge expiry, no auto-link); paired but tab denied (request Chrome permission + app site grant separately), task composer (site + browser mode + review plan), running (actor, status, actual step/count, pause/cancel/takeover), paused awaiting approval (review in web, no one-click approve), manual control (hand back / revoke, masked captures), recording (visible opt-in redacted events, stop immediately), offline/reconnecting (last seen, safe unavailable action reason), incompatible version (update guidance), revoked (clear cache).
   
Native protocol details Phase 3 §6: content script only authorized tab/frame; service worker may suspend; companion/backend owns durable state; no raw site secrets, tokens, arbitrary script, broad permissions or CDP. UI state read from safe projection; native message handshake and approval are separate from website auth. Never persist bearer in content script, localStorage, or mock production storage. Action grants from backend only, no extension direct policy override. Force stop on origin changes/permission revocation and show explicit regrant. Dedicated local host install and Chrome/Edge qualification gated; include no paid store publish assumption.

## 7. State system and interaction rules

| State | UI design | Allowed next action |
|---|---|---|
| loading | skeleton stable dimensions, aria-busy; no fake data | wait, cancel safe request if supported |
| empty | meaningful reason, authorized next action | create task/clear filters, no filler |
| error | InlineProblem, safe code/message/correlation | retry only safe query (or same idempotency key) |
| queued | queued text, no fabricated progress | cancel request; wait |
| running | actual current step and actor; indeterminate if total unknown | request pause/cancel/takeover per permission |
| awaiting_approval | amber banner, exact request link/expiry, no progress pretending | reviewer decide; operator wait/cancel |
| paused | acknowledged safe stop; possible prior effects | resume after current scope or takeover |
| manual_takeover | human has control, suppress secret frame | handback request after login, recheck |
| retrying | retry attempt/count, reason | cancel safe boundary; no duplicate browser action |
| reconciling | unknown external effect warning | verify/reconcile, no blind retry |
| verifying | independent checks pending | wait or view evidence; no success yet |
| completed | terminal run, separate verification chip | review artifacts/evidence; rerun new ID |
| partial | terminal with coverage and unresolved exceptions | inspect affected items |
| failed | terminal with safe cause | new rerun if entitled, reconcile effects where needed |
| blocked | reason privacy/quota/session/policy, no paid fallback | review eligible alternative/current site if authorized |
| cancelled | server acknowledged, effect status as known/unknown | inspect receipts/effects |
| expired | deadline/session/grant ended; don't resume terminal | new request/run if allowed |
| connection stale | persistent “Last updated…” and watermark; no unsafe mutation while unresolved | reconnect, resync, reauth |
| approval stale/expired | decision controls disabled, refresh detail | generate new proposal if scope changed |
| unsupported browser/capability | clear explanation and manual alternative | use eligible paired device or authorized local alternative |
| 401/403/404 | reauth/generic permission denial or not found | return authorized workspace, no resource leak |
| storage/provider/quota unavailable | safe blocker, free-only labels | queue if backend permits, choose eligible mode with consent |
| dry-run | distinct banner “Simulation — no external writes” | view diff, return to plan; separate real start |
| replay | distinct banner “Read-only replay” | scrub recorded events, explicit fresh rerun |
| no verification | unknown, not verified; expected count unknown | request permitted recheck; don't invent data |
| retention | expired artifact/cursor, no preview | authorized current snapshot, new report only from available data |

**Action confirmation matrix:** read-only scope confirmation (task plan) vs exact action human approval are separate. Delete/revoke/cancel require explanation and confirmation for destructive or consequential control; no blanket “approve all.” Control request returns Command pending, not instant success; verify server status. Recovery confirmation shows current expected before/after, revalidation, no arbitrary undo. Buttons with uncertain effect remain disabled; no false green toast (use “Request accepted”, “Waiting for browser acknowledgement” or “Verified” only when evidence indicates). Consent dialogs show purpose, site scope, storage/location, duration, withdrawal; default opt-in off. Frame suppression overlays replace previous image; never show cached secrets during authentication.

## 8. Frontend API integration and state architecture

**Authoritative Phase 3 contract**: 197 REST endpoint rows in document 05; the UI maps visible user operations above and uses internal runner endpoints only via trusted extension/companion adapter. Not all internal/global operations require a visible screen. No fabricated GET detail endpoints for list-only resources. For pages with no GET single resource (template/recording/correction/skill), select from scoped cursor-loaded list or parent reference; show reliable “not loaded / refresh list” rather than claiming nonexistent server search. Use global user routes exactly. 
   
- JSON response typed projections, UUID strings, RFC3339 timestamps (render timezone with explicit label), decimal strings for cost, 64-bit revision/seq/fence/epoch as decimal strings; compare via BigInt, avoid lossy Number. Validate responses with Zod; malformed responses show safe problem. Page size 25 max100, cursor opaque. Never parse or mutate arbitrary schema data as code.
- API client one base URL via VITE_API_BASE_URL default same-origin; REST workspace prefix dynamic verified ID; credentials include for authorized web cookie; X-CSRF-Token in memory for mutations, origin enforcement on server. No credential API keys in web bundle. Authorization header device only in trusted transport per Phase 3, never browser content script. C/R: Idempotency-Key stable per action intent, If-Match quoted revision; same key retry only for unchanged request. 409/428 refresh required, 401 session, 403 policy, 404 generic, 410 cursor/deleted, 422 field errors, 429 quota/rate Retry-After, 503 unavailable. 202 means accepted not complete. Operation polling follows GET /operations/{id}; return actual resource or safe error. Binary downloads through scoped endpoint, revoke object URL after use, never treat downloaded HTML as app markup. 
- Query keys ['workspace',workspaceId,'runs',filters], ['workspace',workspaceId,'run',runId], etc; isolate workspace/identity, abort old queries and socket before switch/logout/revoke; clear private state including object URLs, frames and DOM. TanStack Query retries safe reads bounded; mutations no automatic blind retries. Local UI state only view/cursor/form; form drafts server persisted via task revision. No localStorage private data; theme preference only. SSE not a separate assumed path; polling via existing GET events if WS unavailable.
- Web UI stream: POST /stream-tickets audience web_events then WSS /api/v1/workspaces/{workspace_id}/ws/events; first auth ticket, then subscribe run_id after_seq from consistent GET snapshot. Apply ordered events only, dedupe event_id/seq, detect gap and GET /runs/{id}/events; 410 resnapshot; resync_required refetch. Inbox hint refetch notifications/dashboard. 20s ping and capped retry per Phase 3. No ticket in URL, no WS UI mutation; all commands REST. Redacted event placeholder preserves seq. Frame hints latest only; use scoped frame/artifact endpoints and explicit capture consent.
- Domain cache/event maps: run.state_changed/run.finished refetch Run and dashboard; step/item/agent changed targeted list invalidate; session/frame update authorized preview; approval.requested/changed inbox/detail; dataset/report/evidence/verification changed scoped detail; exception changed queue; quota/model route refresh; notification hints refresh own inbox. Do not treat event payload as auth or external action grant. RunState and Verification separate; replay timeline using event history only.
- UI capability adapter: server membership/role and scoped read select eligible visible actions, plus guard current state, policy, mode and device. Server authoritative; role check on frontend for usability only. If capabilities not exposed as full matrix in Phase 3, derive conservative UI role/owner hints from permitted member/role responses; backend refusal final; request backend contract review before adding capability endpoint.

~~~mermaid
sequenceDiagram
  actor U as Operator
  participant UI as React view
  participant Q as Query cache / API adapter
  participant API as Phase 3 API
  participant WS as Scoped event stream
  U->>UI: Open run
  UI->>Q: Load authorized snapshot
  Q->>API: GET /runs/{id}
  API-->>Q: Snapshot and cursor
  Q->>API: POST /stream-tickets
  Q->>WS: Auth + subscribe after_seq
  WS-->>Q: Ordered run events
  U->>UI: Pause
  Q->>API: POST /commands + If-Match + idempotency
  API-->>Q: 202 pending command
  WS-->>Q: Command acknowledged / status
  Q-->>UI: Paused or reconciling
~~~

**Frontend modules (future implementation, no files created now):**
- apps/web/src/app (router, providers, auth, workspace guard, layouts); features/{dashboard,tasks,voice,plans,runs,approvals,forms,datasets,reports,workflows,recordings,templates,schedules,history,models,vault,notifications,team,employees,discovery,goals,simulations,verification,recovery,corrections,agents,exceptions,analytics}; shared/{ui,theme,api,types,events,security,utils,fixtures}.
- apps/extension/src/{popup,sidepanel,service-worker,content-script,native-bridge}; packages/{contracts,ui,theme} shared where safe. Extension generated as UI scaffold/static fixture prototype only in AI Studio; native bridge remains future scoped backend/extension implementation. Do not invent successful pairing or Chrome actions in ordinary web preview.
- Tests colocated and tests/e2e: typed contract fixture validation, component keyboard/a11y, browser-render widths, 30 feature acceptance, permission negative, WS reconnect/sequence, stale revision/approval, dry-run, pending controls, unknown effect, no secret storage. Mock adapter explicit UI preview only separate from API mode; no fallback to fabricated success on network failure.
   
**Contract gaps and review requests** (do not extend backend unilaterally): user-facing PRD asks workflow loops/branches/variables, but current Graph contract bounded DAG with typed branch; UI supports DAG and explicit bounded repeated steps only; add formal bounded-loop contract if needed. PRD F01 success rate/owner filters and H01 domain/template text search need aggregate/filters beyond current REST; label locally loaded view or disable until authorized contract. Form mappings list/confirm lacks generic proposed target edit endpoint; use correction flow rather than unsafe arbitrary selector. F21 PRD emphasizes approved skill library; Phase 3 also models finite employees, so present both linked concepts. Template detail uses list selection; no GET /templates/{id}; recording detail uses authorized list + events. Skill version retirement/revert control needs explicit server transition if unavailable; display draft/disable workflow and flag contract gap. Full ROI net cost data absent in v1 DTO: present gross estimate and “Costs not provided; net unavailable”; only measured if baseline and source approved. Report preview safe metadata/dataset; no new PDF embed backend needed. Webhook, speech, hosted browser/runner, external notifications, live capture and cloud vault conditional pending P01–P15. Real user-facing supported language and modes require empirical tests; prototype fixture no substitute.

## 9. Complete feature acceptance and design traceability

Each row includes the user-facing outcome, components and crucial acceptance invariant. Screen references above define UI route/actions; mockup mapping below. Counts verify every F01–F30 appears in inventory and mockup plan.
   
| ID | Feature | User outcome | Core component / UI | Required acceptance invariant |
|---|---|---|---|---|
| F01 | Smart Dashboard | See what needs attention without investigating each run. | Dashboard, date range, status cards, active queue, approvals/exceptions, activity, quota and ROI overview. | Use server counts, denominator for success rate and deep links; unknown values are not zero. |
| F02 | Natural Language Task Assistant | Describe an authorized objective and review interpretation. | Goal composer, sites, input references, output schema, privacy, mode, limits, draft and clarification form. | Save draft first; never invent missing source; generate plan, not browser actions. |
| F03 | Multilingual Voice Commands | Speak in Tamil, Hindi or English where eligible. | Microphone permission, language selector, processing mode, stop, transcript edit and confirm. | No auto-submit; language support conditional; text fallback; withdraw consent/purge audio. |
| F04 | Task Plan Preview | Review steps and scope before running. | Version, dependencies, risk, targets, output schema, scope changes, confirmation and dry-run controls. | Change inputs invalidates old confirmation; plan preview is not action approval. |
| F05 | Live Browser View | See current permitted page when capture is available. | Redacted viewport, connection/age, current origin, device, local/cloud, actor and frame unavailable state. | No raw sensitive fields or unrelated tabs; no remote control based on screenshot alone. |
| F06 | Real-Time Execution Tracker | Follow the actual execution state and uncertainty. | Step list, event timeline, progress with known denominator, latency, retry status, run/item/agent/model tabs. | Use event sequence and revision; no simulated progress in API mode. |
| F07 | Manual Takeover and Task Controls | Pause, cancel or temporarily take control. | Safe-point acknowledgement, cancel remaining steps, control owner, manual login, handback and scope recheck. | Never show 'paused' until server acknowledgement; unknown in-flight effect reconciled. |
| F08 | Human Approval Centre | Decide exact proposed external change as authorized reviewer. | Inbox, scope, diff, risks, expiry, evidence, digest review, approve/reject/request revision. | No bulk approval shortcut; one-use decision, stale/expired refresh; service can't approve. |
| F09 | Intelligent Form Filling | Map known inputs to permitted form fields. | Field/semantic target, input picker, required marker, confidence, missing values, confirm/reject. | No guessed values; submit separate from mapping confirmation; credentials opaque. |
| F10 | Smart Data Extraction | Review structured records and coverage. | Schema fields, row filters, source lineage, missing/duplicate/verification fields, pagination. | Expected count can be unknown; no fabricated rows; show partial coverage. |
| F11 | Automated Report Generation | Produce and download a safe report. | Format selector, export scope, generation status, report preview/coverage/evidence, download. | Only ready artifact download; show partial/unverified; validate output on server. |
| F12 | No-Code Workflow Builder | Build a bounded reusable graph. | Node palette, DAG canvas and keyboard list, variable/condition inspector, validation, versions, publish. | No arbitrary code; published versions immutable; bounded loop via validated nodes/limits only. |
| F13 | Record & Automate | Capture a permitted demonstration and convert to draft. | Consent/site/device selection, recording indicator, event list, placeholders, stop, convert. | Exclude sensitive fields/other tabs; conversion never executes; revoke stops capture. |
| F14 | Workflow Template Library | Find and clone a scoped template. | Category/search, detail + requirements, version, risk, sample inputs, instantiate. | Clones draft; no inherited site authorization, credential data or execution. |
| F15 | Task Scheduling & Triggers | Create finite policy-scoped runs. | Workflow/version, once/cron/webhook, timezone, local next due, DST policy, deadline/run limits, enable/pause, occurrences. | Default disabled; offline blocks or waits; schedule test dry run by default; no cloud fallback. |
| F16 | Task History & Execution Replay | Inspect immutable history or explicitly rerun. | Filters, run detail, event timeline, replay controls, evidence, rerun review. | Read-only replay never executes anything; rerun creates new ID and fresh scope. |
| F17 | AI Model Selection | Choose allowed automatic or explicit routing. | Model list capabilities, availability, local/cloud/auto, quota, provider preferences and actual route. | No silent paid fallback; show actual route or blocked; no inference secrets. |
| F18 | Secure Credential Vault | Manage approved session/credential references. | Credential alias/site/location/expiry/status, enroll/reconnect/revoke, grant scope, device sessions. | Never reveal raw credentials or transfer local cookies; actual enrollment via approved secure path. |
| F19 | Smart Notifications | See and manage actionable alerts. | Recipient-only inbox, unread/priority/filter, deep links, mark-read, configured channel status. | Only in-app presumed pilot design; external channels conditional; no private content in alert. |
| F20 | Team Workspace & Permissions | Manage team role and resources safely. | Workspace switcher, members/invites, roles/capabilities, scoped assignment, sites, policy, audit, consent/retention. | Role visibility not authorization; owner/admin doesn't imply execute/approve; reauthorize on revoke. |
| F21 | Digital Employee Mode | Own finite recurring duties and approved skills. | Profile, goal, allowed workflows/sites, limits, status, assigned schedules/goals, reusable reviewed skills. | No unrestricted persona or self-learning; approved versioned skills link F27; every action scoped. |
| F22 | Proactive Task Discovery | Review opt-in repetition suggestions. | Consent/site scope, signal rationale, candidate workflow, estimated effort, accept/dismiss. | No activity capture without permission; accept makes draft only; withdraw disables and purges eligible signals. |
| F23 | Goal-Based Continuous Monitoring | Track a finite measurable condition. | Condition, workflow/source, interval, deadline/max checks, current/next result, pause/stop and notifications. | Read-only default; met/expired/stopped are terminal for monitor; no indefinite polling. |
| F24 | What-If Simulation & Dry Run | Preview potential effects before real run. | Predicted changes, affected records, assumptions, conflicts, limitations, plan/observation freshness. | No external writes or submissions; separate run/approval after fresh check; uncertainty explicit. |
| F25 | Evidence-Based Task Verification | Inspect checks supporting an outcome. | Expected versus observed, pass/fail/unknown, source evidence, coverage and recheck. | Execution status separate from verification; read-only recheck does not overwrite history. |
| F26 | Intelligent Undo & Recovery | Review and compensate supported effects. | Change receipts, before/after, reversible status, preview and conflict; new authorized run. | No universal undo; unknown or unsupported blocked; fresh check and approvals. |
| F27 | Teach-by-Correction | Propose, test and approve scoped improvements. | One-time mapping vs reusable rule, correction text, consent, test, approve/retire version. | No foundation-model retraining; revert via new or retired version; unrelated sites unaffected. |
| F28 | Multi-Agent Collaboration | Inspect bounded specialist subtasks. | Supervisor, agent states and dependency flow, scope, evidence, conflicts, route metadata. | No user freeform swarm privileges; parent cancellation and conflicts reflected; writes serialized. |
| F29 | Smart Exception Inbox | Resolve individual failures without redoing successful items. | Severity/status filters, item, effect certainty, cause, evidence, correct/skip/reconcile/retry/escalate. | Unknown external effect disables retry; systemic safety fault blocks affected work. |
| F30 | Automation ROI Intelligence | Understand estimated/measured automation value. | Date range, verified comparable volume, human intervention, baseline editor, value and quota charts, export. | Unknown baseline null; gross labor estimate not revenue/net savings; negative savings possible. |

### Screen-to-feature and visual coverage

| ID | UI screens | Mockup frame(s) |
|---|---|---|
| F01 | D01, H01, AN01, SYS | M02, M13, M21, M23 |
| F02 | T01, T02, T03, X02 | M03, M04, M13, M22 |
| F03 | T02, X02 | M03, M22 |
| F04 | T01, T03, X02 | M03, M04, M13, M22 |
| F05 | A03, R01, SET03, X01, X02, X03, X05, SYS | M01, M05, M15, M20, M22, M23 |
| F06 | D01, R01, R03, X03 | M02, M05, M20, M22 |
| F07 | R01, SET03, X01, X03, X05, SYS | M05, M15, M20, M22, M23 |
| F08 | D01, T04, R02, AP01, AP02, E02, SET05, SET07, X03 | M02, M04, M06, M07, M16, M19, M22 |
| F09 | T02, R02, I04, X02, X03 | M03, M07, M20, M22 |
| F10 | DA01, H03 | M08, M13 |
| F11 | DA01, DA02, H03 | M08, M09, M13 |
| F12 | W01, W02, W04 | M10, M11, M22 |
| F13 | W02, W04, X01, X04 | M10, M11, M22 |
| F14 | W01, W02, W03 | M10, M11 |
| F15 | S01, I01 | M12, M17 |
| F16 | T01, DA02, H01, H02, SET07 | M03, M09, M13, M16 |
| F17 | A03, T02, R01, R03, AN01, SET01 | M01, M03, M05, M14, M20, M21, M22 |
| F18 | A03, T02, SET02, SET03, SET06, SET07, X01, X05 | M01, M03, M15, M16, M22 |
| F19 | D01, N01, N02 | M02, M16 |
| F20 | A01, A02, A03, A04, SET04, SET05, SET06, SET07, SET08, X05, SYS | M01, M15, M16, M22, M23 |
| F21 | W01, S01, S02, I01, I02 | M10, M11, M12, M17, M18, M20 |
| F22 | I03, SET06, X04 | M15, M16, M18, M22 |
| F23 | S02, I01 | M17, M18 |
| F24 | T03, T04, AP02, W02 | M04, M06, M10 |
| F25 | DA01, DA02, H02, H03, E02 | M08, M09, M13, M19 |
| F26 | AP02, E01, E02 | M06, M19 |
| F27 | R02, I01, I02, I04, SET06, X04 | M07, M15, M16, M17, M20, M22 |
| F28 | R01, R03 | M05, M20 |
| F29 | D01, AP01, E01, X03 | M02, M06, M19, M22 |
| F30 | D01, AN01, AN02 | M02, M21 |

## 10. High-fidelity visual reference

The companion PDF contains 23 landscape vector mockups (not implemented app screenshots). The layout uses the actual proposed tokens, copy, states and fixture data. Frames group adjacent subviews to communicate the product coherently; pages/dialogs not individually illustrated have precise specs in §5. See frame label outside the mockup canvas.
   
| Frame | Main view | Screen references |
|---|---|---|
| M01 | Sign in and setup | A01–A03, SET08 |
| M02 | Operations dashboard | D01 |
| M03 | Task assistant and voice | T01–T02 |
| M04 | Plan preview and dry-run | T03–T04 |
| M05 | Live run command center | R01 |
| M06 | Approval center | AP01–AP02 |
| M07 | Form field mapping | R02 |
| M08 | Dataset preview | DA01 |
| M09 | Report generation and provenance | DA02 |
| M10 | No-code workflow builder | W01–W02 |
| M11 | Templates and recording | W03–W04 |
| M12 | Schedules and triggers | S01 |
| M13 | History, replay and evidence | H01–H03 |
| M14 | Model routing and quotas | SET01 |
| M15 | Credential vault and device status | SET02–SET03 |
| M16 | Team and notifications | A04, N01–N02, SET04–SET08 |
| M17 | Digital employees and skills | I01–I02 |
| M18 | Discovery and goal monitors | I03, S02 |
| M19 | Exceptions and recovery | E01–E02 |
| M20 | Corrections and agent collaboration | I04, R03, I02 |
| M21 | ROI analysis | AN01–AN02 |
| M22 | Extension side panel states | X01–X05 |
| M23 | Mobile responsive and offline states | D01, R01, SYS |

## 11. Design acceptance and handoff checklist

- **Coverage inventory:** 49 screen groups/routes including alternate views and extension states, 30/30 feature IDs; 23 visual frames; all listed UI API path/method strings matched against Phase 3 endpoint catalogue by specification check.
- UX review: each action has owner, clear label, pending/success/error/blocked state, data locality and scope; empty, offline, stale, permission denied, expired, unknown effect, partial and unsupported states testable.
- UI QA: desktop 1440/1024, tablet 768, mobile 390/320, extension 320/400; no truncation of critical approve/cancel/takeover or privacy labels; dialog focus, keyboard navigation, drag alternative, contrast, RTL/localization readiness, 200% zoom. Audit WCAG target after code.
- Backend handoff: validate current API requests, no invented endpoints, contract gap list prioritized, auth/cookie/CSRF and RBAC negative tests, real runner protocol and P01–P15 before claiming capability. Zero paid resource, no implicit cloud transfers. 
- Google AI Studio: use companion prompt as reviewed build instruction after user approval, local mock mode for visual QA, separate explicit API adapter, no full-stack substitution or generated paid infrastructure. Stage integration later. 
- No application code, real UI, migrations, cloud deployment, live model, device pair, credential or external site access performed by this phase. No runtime/browser/a11y test claims. 
   
## 12. References and decision log

- Prior Z-Operator documents 01–05 are source of truth; Phase 4 visual/IA decisions proposed for review.
- [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) and [Focus Not Obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum), checked 23 Dec 2026; accessibility targets pending empirical audit.
- [Google AI Studio Build mode docs](https://ai.google.dev/gemini-api/docs/aistudio-build-mode), checked 23 Dec 2026; tool can generate web projects, but prompt must constrain it to frontend scope and preserve FastAPI architecture. Tool/account availability and export behavior subject to actual environment.
- Design assumptions requiring user confirmation: teal/ink theme; English UI initial with multilingual voice conditional; static representative frames instead of one per modal; pilot API limits/retention already proposed in Phase 3; all external site and free provider gates pending. This phase changes no approved product decision.

**Phase 4 exit:** Review screen catalogue, visual frames and master prompt before authorizing actual frontend implementation.
