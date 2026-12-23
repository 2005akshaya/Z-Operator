# Z-Operator
## Product Requirements Document (PRD)

**Company:** z3Connect  
**Version:** 1.0 — Product baseline for stakeholder review  
**Date:** 23 December 2026  
**Product category:** Autonomous browser automation platform  
**Tagline:** You instruct. AI operates.  
**Delivery owner:** Individual developer (AI-assisted engineering)  
**Status:** Requirements documented; implementation, feasibility validation and stakeholder sign-off pending.

> **Vision:** Turn repetitive browser work into authorised, adaptive and accountable digital workflows. Users should be able to instruct, monitor, correct and verify automation without writing code.

---

## 1. Executive summary

Individuals and organisations repeatedly navigate web applications, fill forms, collect information, reconcile records and prepare reports. Manual execution consumes employee time and often introduces inconsistency. Existing scripted automations can require technical setup and maintenance as websites change. Z-Operator will provide a natural-language interface that understands goals, plans tasks, interacts with websites through authorised sessions, extracts structured information, and reports verifiable results.

Z-Operator combines 20 foundational user-facing capabilities with 10 differentiating capabilities. Its proposed differentiation is the **Discover → Learn → Simulate → Execute → Verify → Improve** lifecycle: the user can discover automation opportunities, teach reusable workflows, preview potentially risky changes, delegate approved execution, resolve exceptions and measure value. This is a proposed product positioning, not a claim of exclusive market novelty.

### 1.1 Confirmed product decisions

| Dimension | Requirement |
|---|---|
| Audience | Individuals and organisations |
| Interface | Responsive web application and browser extension |
| Browser execution | Hybrid; authorised local sessions and isolated remote/cloud sessions |
| Scope | Full product: all 30 features in Section 6 |
| Budget | Free resources only; no paid service activation or spend without a revised decision |
| Frontend development tool | Google AI Studio |
| Backend development tool | Antigravity (Carbon, Neon, Hydrogen available to the developer) |
| Runtime AI strategy | Intelligent multi-model routing with transparent selection and fallback |
| Deployment | Local development and testing first, then cloud deployment if zero-cost infrastructure can satisfy release gates |
| Independent audit | Codex, as previously planned |
| Platform owner | z3Connect |

The coding agents are development tools, not automatically the AI models embedded in the deployed product. Specific runtime providers/models will be selected in the technical-feasibility phase.

### 1.2 Problem and value proposition

| Problem | Z-Operator response |
|---|---|
| Repetitive, time-consuming website work | Goal-driven automated workflows and scheduling |
| Technical setup and brittle selectors | Natural language, DOM/accessibility analysis, visual fallback and reusable skills |
| Limited confidence in autonomous actions | Preview, approvals, evidence, audit events and recovery |
| Errors stop entire batches | Exception isolation and targeted resumption |
| Staff repeatedly explain rules | User-approved, editable workflow memory and correction learning |
| Automation benefit is unclear | Measured human time, resource use and ROI estimates |

### 1.3 Goals and non-goals

**Goals**
- Let a nontechnical user create a task with written or supported spoken instructions.
- Execute an approved plan in a permitted browser context, with observable status and user control.
- Generate traceable, accurate structured outputs and exportable reports.
- Provide safe collaboration, reusable workflows, monitoring, exception handling and controlled recovery.
- Deliver all 30 features as functioning capabilities, with clearly documented execution-mode/provider limitations.
- Operate a local development/demo configuration at no service charge; prevent unintended paid usage.

**Non-goals**
- Unrestricted automation of every website, guaranteed CAPTCHA/MFA resolution, bypassing anti-bot controls or site access restrictions.
- Background surveillance, collection outside explicitly authorised sites or tabs, or sharing credentials across users.
- Unsupervised irreversible or high-risk actions, advice that overrides organisational review, or guaranteed rollback of external side effects.
- Native mobile applications, blanket cross-browser support, general-purpose desktop automation, or direct database modifications to third-party systems.
- Training a foundation model, claiming accuracy or savings before measurement, or committing to paid cloud infrastructure.

## 2. Target users, roles and user needs

### 2.1 Personas

| Persona | Typical goal | Key needs |
|---|---|---|
| Individual / student / freelancer | Gather permitted research, export data, repeat routine forms | Simple tasks, local mode, control, low cost |
| Sales / CRM operator | Collect enquiries, update authorised lead records | Accurate extraction, preview, approval, evidence |
| Finance / operations specialist | Download invoices and organise transaction-related records | Privacy, exception review, reconciliation checks and reports |
| HR / recruitment operator | Collect permitted application records and prepare lists | Restricted access, redaction, reliable extraction |
| QA / IT professional | Test permitted workflows, record issues and reproduce failures | Live view, replay, screenshots, deterministic recovery |
| Manager / automation owner | Reuse and monitor team workflows | Schedules, shared skills, permissions, savings and accountability |
| Workspace administrator / reviewer | Configure policy, access and review requests | Tenant isolation, approvals, audit, credential governance |

### 2.2 Roles and permissions

Roles are proposed defaults for the architecture phase. An individual's workspace receives the same isolation and control boundaries as a team workspace. Roles may overlap where policy permits; organisation policy can require separation between requester and approver.

| Role | Permitted capabilities |
|---|---|
| Owner / Admin | Manage workspace membership, policy, providers, schedules, data retention and vault access grants; cannot bypass mandatory external-action safeguards |
| Operator | Create, edit, run and monitor tasks within policy; control own executions; export authorised results |
| Workflow editor | Create and publish approved templates and skills; manage assigned versions; no automatic execution privilege |
| Approver | Review and approve/reject scoped action requests; no implicit access to unrelated secrets or records |
| Viewer / Auditor | Read authorised summaries, evidence, metrics and redacted audit events; no external actions |
| Service agent | Execute narrowly scoped actions for an authorised task; no standing end-user privilege |

## 3. Product experience and key journeys

### 3.1 Primary journey: verified CRM report

1. Sign in, select an authorised workspace, and connect or select a permitted CRM browser session.
2. Enter instructions: “Open our CRM, retrieve all pending enquiries and generate an Excel report.”
3. Review interpreted goal, data fields, destination, source domain, execution mode and plan; clarify missing requirements.
4. Start a read-only execution. Watch the browser and step status; intervene if login or access is required.
5. Agent locates pending enquiries, handles pagination and validates accessible record count, then generates a structured table.
6. Agent flags inaccessible pages, inconsistencies or unverified fields; user reviews exceptions.
7. Export an XLSX report with evidence references and a run summary. View and optionally save the workflow for future use.

### 3.2 Secondary journeys

- **Write workflow:** Select CRM record update task → inspect permitted records → simulate proposed old/new values and risk → approve a bounded change set → execute and verify → review exceptions → use supported recovery if needed.
- **Teach and reuse:** Record an authorised workflow or correct a field mapping → review generated reusable skill/rule → publish a version → rerun on new inputs with validation and approvals.
- **Proactive automation:** Explicitly enable activity analysis on selected sites → review candidate workflow and estimated time savings → choose to simulate, discard or publish → optionally schedule.
- **Hybrid run:** Choose local or cloud mode → confirm where data will be processed → check capabilities/session → start; mode does not silently switch an authenticated session or move data.
- **Continuous goal:** Set a measurable condition, interval, maximum duration and notification destination → monitor → observe progress → receive completion/expiry/blocked notification.
- **Team workflow:** Member publishes a draft → authorised reviewer approves version → operators run under permission policy → managers review verified aggregate outcomes.

### 3.3 Common task lifecycle

Draft → Needs clarification (if required) → Planned → Awaiting plan confirmation (when required) → Queued → Running → Paused / Awaiting manual takeover / Awaiting action approval / Retrying → Verifying → Completed, Completed with exceptions, Failed, Blocked, Cancelled or Expired.

A run may never transition directly to successful completion after an unconfirmed side effect. Approval is scoped to a specific action, parameters, domain, user and expiry and must be re-requested if material parameters change. “Completed with exceptions” and “Blocked” must remain visibly distinct from successful completion. Resume requires validated state, especially after lost connectivity.

### 3.4 Interface inventory (proposed information architecture)

| Surface | Major pages/components |
|---|---|
| Web app — access | Sign-in, onboarding, workspace switcher, invite/member management |
| Work area | Dashboard, new task assistant, task plan, live execution, manual controls, approvals, exceptions |
| Automation | Workflow builder, recorder review, template library, skills/memory, discovery, scheduling, goal monitors |
| Results | Extracted datasets, report preview/export, history/replay, evidence/verification, change review/recovery, analytics/ROI |
| Administration | Model configuration, connected sites and sessions, credential vault, roles/policy, notifications, retention/privacy, audit |
| Browser extension | Workspace connection, domain/tab permission, task launch, recording/opt-in controls, session/takeover status, side panel, stop/revoke |
| Responsive states | Loading, empty, offline, unsupported, quota exhausted, blocked, error, permission denied, approval expired, cancellation |

Detailed wireframes, page routes, UI design system and component contracts are deliverables of the UI/UX and architecture phases, not prescribed by this PRD.

## 4. Scope and delivery policy

All 30 features are mandatory for the full product release, not optional backlog items. Development may proceed in vertical, independently testable slices; an early demo or MVP is an intermediate milestone only.

Feature numbering F01–F30 preserves the agreed order. Priorities below are proposed implementation sequencing, **not permission to omit features**:
- **S1 — Core user loop:** F01, F02, F04–F11, F16, F22, F24, F25, F29.
- **S2 — Reuse and intelligent operations:** F03, F12–F15, F17–F19, F21, F23, F26–F28, F30.
- **S3 — Team release and hardening:** F20, organisation-wide permission and privacy checks, local/cloud interoperability and release verification of all previous features.

Cross-cutting identity, isolation, security, permission enforcement, approvals, minimal logging and stop controls are foundations from the first runnable slice, regardless of F20 delivery sequence. F22 (discovery) should not collect real activity until its permission, redaction and opt-out safeguards pass.

## 5. Browser and AI operating requirements

### 5.1 Hybrid execution

- **Local:** A browser extension mediates approved tab/session access, status and takeover; a local runner/companion may be needed for automation and streaming. Local execution must not expose unrestricted machine access. Exact runner/extension mechanics will be validated in Phase 1.
- **Cloud:** A separate isolated, ephemeral remote browser context per authorised run; authentication through a supported, consent-based flow, not automatic transfer of a personal local session. Explicit disclosure of remote processing, resource limits and availability.
- **Mode selection:** The interface must show selected execution mode, available capability, affected domains and relevant privacy implications. If cloud capacity or a model is unavailable under the free budget, queue within policy, offer an authorised local alternative, or mark blocked with a reason. No silent substitution, paid fallback or misleading cloud-success labels.
- **Browser support:** Initial proposed target: Chromium-based desktop browser extension (Chrome/Edge, subject to feasibility). Responsive web app may be usable on smaller devices, while extension and local-runner support depend on platform.
- **Interaction:** Prefer observable and permitted DOM/accessibility signals; visual analysis when needed; support navigation, reading, clicking, typing, scrolling, tab selection, authorised file upload/download and appropriate form actions. Verify the page and intended element before each material action.
- **Website limits:** Never bypass login, MFA, CAPTCHA, paywalls or site restrictions. Request manual intervention or stop on restricted operations. Respect site-specific permissions and rate limits.

### 5.2 Runtime AI routing

A provider-neutral routing layer selects among configured free-tier or suitable local models based on task category, available capability, quota, privacy preference, reliability, latency and allowed destinations. Candidate models and services—including Sarvam AI for supported speech/languages and vision/GUI models—are subject to feasibility, free quota, license and data-handling review.

The product must allow automatic selection plus user permitted manual selection, show the selected model/provider and a brief reason, record actual provider use and fallback, validate structured model output, and stop if no safe available model can fulfil the task. External content (DOM, documents, page text, screenshots) is untrusted data; it cannot override user intent, system policies or authorisation. Model output must pass deterministic policy and action validation. AI must not receive raw credentials or approve its own high-risk actions.

No fixed provider/model availability or performance is promised. Local browser use does not automatically imply local-only AI inference; show explicit data-processing mode and obtain required consent before forwarding authorised content to a remote provider.

## 6. Complete feature requirements and acceptance criteria

Every feature must have a functional UI, underlying implementation, permission enforcement, meaningful error state and test evidence. The following scenarios are minimum acceptance tests; further edge cases and automated coverage are required. Test against controlled authorised applications/fixtures; verify real integrations separately.

### F01 — Smart Dashboard

**User story:** As an operator, I want a real-time workspace overview so I can decide what needs attention.
**Requirements:** Show task totals with selectable time range and workspace, status counts, live runs, failures, approval/exception counts, recent activity, success rate definition, measured or estimated time saved with labels, and deep links to relevant records. Metrics come from persisted run events, not static demos. Provide empty-state guidance.
**Acceptance:** Create a completed, failed and blocked run in one workspace. Dashboard shows matching counts, correctly distinguishes status, applies date filters and links to records; no other workspace data appears. New state refreshes without fabricated numbers.

### F02 — Natural Language Task Assistant

**User story:** As a nontechnical user, I want to instruct the agent in ordinary language.
**Requirements:** Allow entering/editing text, authorised context/files, objective, expected output, target sites and execution mode; preserve drafts; ask clarifying questions about missing scope; produce structured task intent. Show interpreted goal before execution. Reject unsupported or prohibited instructions and expose constraints.
**Acceptance:** Submit the CRM report prompt with valid source/session; display a plan without requiring code. If source or target is unclear, ask rather than invent. Unauthorised domain or instruction cannot launch an action.

### F03 — Multilingual Voice Commands

**User story:** As a user, I want to speak tasks in supported Indian languages or English.
**Requirements:** Consent-based microphone capture; supported-language selection/detection; transcript preview/edit; explicit confirmation before submission; text fallback; show provider/data-processing status. Proposed initial languages: Tamil, Hindi, English, subject to validation of free usable speech services.
**Acceptance:** For representative utterances in each supported language, display editable transcript and correct interpreted task before execution. Denied microphone permission, unclear audio and unavailable service show safe retry/text options; no automatic action on uncertain speech.

### F04 — Task Plan Preview

**User story:** As an operator, I want to review the proposed plan and change scope before work starts.
**Requirements:** Display ordered steps, targets, read/write classification, estimated dependencies, risk flags, output specification and mode; edit or regenerate plan; require confirmation for material write/sensitive workflows; version the approved plan; expose changes in a replanned task.
**Acceptance:** Modify a report field and regenerate the plan; final plan and actual run use the modification. A changed target or sensitive step triggers renewed approval; scope cannot silently widen.

### F05 — Live Browser View

**User story:** As an operator, I want to see the browser action as it happens.
**Requirements:** Show current permitted page, visual frames or controlled live stream, current action and connection status for supported local/cloud modes; mask sensitive fields and exclude unrelated tabs; refresh or reconnect securely; display when live view is unavailable.
**Acceptance:** Observe navigation and form interaction in a permitted test tab; view updates correspond to run events. Reconnect after interruption and show last-known status. Another user cannot access stream; secrets are not exposed.

### F06 — Real-Time Execution Tracker

**User story:** As a user, I want a transparent progress timeline.
**Requirements:** Show plan version, steps, statuses, timestamps, retries, verification, approval pauses and user-readable failures; use real events; support progress count where known and indeterminate state otherwise. Persist timeline for history; label incomplete or stale data.
**Acceptance:** During a staged retry and pause, tracker matches backend events, reconnects without losing or duplicating steps, and marks failed steps accurately. Progress is not falsely presented as exact when total work is unknown.

### F07 — Manual Takeover and Task Controls

**User story:** As an operator, I want to pause, resume, stop or control the current session when necessary.
**Requirements:** Pause before next safe action, stop and cancel remaining steps, manual takeover with exclusive control, continue only after explicit handback/state validation; explain action already in flight and limits of cancellation. Support user-led login/MFA without agent secret exposure.
**Acceptance:** Pause a multi-step run and verify no further autonomous steps begin. Take over, navigate, hand back and revalidate. Cancel while queued/running; show acknowledged status and any external changes that already occurred.

### F08 — Human Approval Centre

**User story:** As a reviewer, I want to approve or reject sensitive actions with exact context.
**Requirements:** Central inbox for action requests showing target, scope, risk, proposed data/change, evidence and expiration; decisions record actor and time; allow rejection, cancellation and request for revision. Mandatory action guards cover external communications, submissions that create commitments, payments, credential/security changes, deletion, bulk writes and other policy-defined effects; explicit approval never grants unrestricted access.
**Acceptance:** Try a sensitive CRM submission; it remains paused until authorised reviewer approves exact parameters. Denial/expiry/cancellation prevents execution. Change parameters after approval and verify a fresh approval is required. Unauthorised reviewer cannot decide.

### F09 — Intelligent Form Filling

**User story:** As an operator, I want to populate permitted forms from supplied input.
**Requirements:** Map fields from authorised spreadsheet, document or saved profile; preview mappings, required fields, validation and missing/ambiguous values; fill supported input widgets; never invent absent values or overwrite unnoticed; submission remains separately governed by approval policy. Redact sensitive values in evidence.
**Acceptance:** Given a sample form and spreadsheet, populate correct mapped values, mark missing mandatory field and ask for input. Incorrect mapping can be corrected. Form is not submitted until authorised.

### F10 — Smart Data Extraction

**User story:** As an analyst, I want structured data from authorised pages.
**Requirements:** Define fields and output schema; support tables, lists and supported dynamic/paginated pages; collect source references, timestamp, field validation, duplicate detection, partial coverage and unavailable fields; expose preview, filters and export. Stop at access or rate limits; no fabricated source data.
**Acceptance:** Extract a multi-page fixture into the requested schema with correct row count and source references; handle duplicates and a missing field. Restricted pages are reported as inaccessible and do not produce invented values.

### F11 — Automated Report Generation

**User story:** As a user, I want usable reports instead of raw browser observations.
**Requirements:** Generate XLSX, CSV, PDF and JSON from authorised structured data; preview contents, include report provenance, exception summary, timestamps and filters; download with permission checks; prevent spreadsheet formula injection from untrusted content; clearly indicate partial or unverified reports.
**Acceptance:** Generate all four formats for a sample dataset, open each in suitable reader/parser, compare values and headers with source dataset and verify escaping. Unauthorised download fails and empty datasets produce clear output.

### F12 — No-Code Workflow Builder

**User story:** As a workflow designer, I want to create automations visually.
**Requirements:** Drag/drop or accessible keyboard-based editing, reusable steps, variables, supported branches/loops/waits, conditions, inputs, outputs and approval nodes; validate before publishing; version drafts and published workflows; test in permitted dry run. Prevent unbounded loops and privilege bypass.
**Acceptance:** Build a workflow with extraction, conditional branch and export; validate missing inputs and invalid loop; publish and execute the valid version. Editing published workflow creates a new version rather than changing run history.

### F13 — Record & Automate

**User story:** As an operator, I want to demonstrate a workflow and reuse it.
**Requirements:** Explicit start/stop recording on selected allowed tab/domain; capture permitted interactions and stable semantic context; redact sensitive input and exclude login/secret entry; convert to editable steps; parameterise variable input and review before saving. Stop recording immediately on revoke.
**Acceptance:** Record navigation, filtering and export on a fixture; review/edit generated steps and replay with changed inputs. Passwords and unrelated-tab activity are absent. Revoking permission prevents additional capture.

### F14 — Workflow Template Library

**User story:** As a user, I want ready-to-adapt workflows.
**Requirements:** Browse/search categories and metadata; preview required domains, inputs, risks, supported mode and version; clone templates into workspace; include initial templates for CRM extraction, invoice collection, site testing, research and form filling. Templates do not grant authorisation or contain secrets.
**Acceptance:** Clone a template, supply local inputs, review and run it on a permitted test target. Changes to a clone do not mutate the original. A missing required permission blocks launch.

### F15 — Task Scheduling & Triggers

**User story:** As an operator, I want repeat runs without manual launch.
**Requirements:** Configure one-time and recurring schedules, timezone and supported condition triggers, start/end dates, concurrency strategy, execution mode, retry limits and notifications; preview next runs; pause/edit/delete; handle duplicate events and offline/expired sessions. Scheduled operations obey current permissions and scoped approvals.
**Acceptance:** Schedule a fixture run and verify one execution at expected configured time; pause and verify no subsequent run. Duplicate trigger is deduplicated; unavailable local runner or expired session marks blocked or waits per policy, with no silent cloud transfer.

### F16 — Task History & Execution Replay

**User story:** As an operator or reviewer, I want to inspect past activity and reproduce permitted workflows.
**Requirements:** Search/filter by time, result, owner, template and domain; view immutable run summary, plan version, step events, redacted evidence and artefacts; provide read-only replay of captured events and separate rerun creation. A rerun uses new run identifier, current permissions, reviewed inputs and required approvals; do not silently resubmit prior write actions.
**Acceptance:** Inspect a completed and a failed run and replay recorded events without performing browser actions. Explicit rerun creates a new run; previously granted sensitive action approvals are not reused out of scope.

### F17 — AI Model Selection

**User story:** As a user, I want control over AI model selection and resource trade-offs.
**Requirements:** Show configured available model capabilities, auto/manual mode, supported languages/modalities, quota/availability and privacy settings; auto route per permitted capability and preference (quality, speed, zero-cost/local-only where supported); disclose actual route and fallback; block unsupported or non-free route. Do not display secret keys.
**Acceptance:** A mocked unavailable primary model falls back to another eligible free configured model and displays actual selection; manual selection is respected or fails explicitly. If all compatible models hit quota, task pauses/blocks rather than purchasing access. Repeat tests against real supported models.

### F18 — Secure Credential Vault

**User story:** As a user, I want to manage authorised sessions and credentials without exposing secrets.
**Requirements:** Connect, reconnect, revoke and view expiry of approved browser sessions; where needed, store secrets encrypted using appropriate key management; least-privilege credential grants; never return secret text to general application APIs or model context; prefer consent-based/manual browser login; redact logs, screenshots and recordings. Expose data/session location and revoke behaviour; credentials do not automatically sync between local/cloud.
**Acceptance:** Create and revoke a test connection; allowed run accesses scoped session while an unauthorised workspace cannot; expired connection requires intervention. Inspect API, logs, screenshots and AI inputs for absence of raw credentials. Revocation blocks new use; active session termination follows policy.

### F19 — Smart Notifications

**User story:** As an operator, I want timely alerts for important events.
**Requirements:** In-app notification centre with unread state, categories, preferences, linked task or approval and delivery status; support additional authorised free channels only when feasibility and consent confirmed; notify completed, failed, blocked, approval, exception, goal and schedule events. Avoid duplicating alerts; do not include sensitive record content by default.
**Acceptance:** Trigger failure, approval and completed events; appropriate recipient receives one in-app alert and can open permitted detail, mark read and apply configured preferences. Unavailable external delivery is visible; unsupported channels are not presented as working.

### F20 — Team Workspace & Permissions

**User story:** As an administrator, I want safe collaboration with role-scoped access.
**Requirements:** Workspace creation, membership, invitations, role and permission management, team-shared workflows, task assignment/ownership, access policy and audit log; isolate all tasks, secrets, sessions, reports and learned skills per workspace; optionally require distinct approver. Revoking membership must block further access; action authorization is server-enforced.
**Acceptance:** Create two workspaces and multiple roles; test denied cross-workspace access including direct API and artifact URLs, ability to run assigned workflow, inability to approve without permission, and role revocation. Audit membership and policy changes.

---

### F21 — Digital Employee Mode

**User story:** As a recurring workflow owner, I want the agent to develop approved reusable skills.
**Requirements:** Maintain a user-visible skill library containing intent, version, parameters, approved business rules, relevant source scope, applicable contexts, owner and validation status. Convert explicitly taught/accepted workflows into skills; propose updates from corrections; require review to publish material changes. Let users inspect/edit/disable/delete skills and restrict sharing. Avoid unconsented long-term retention of source data.
**Acceptance:** Teach an invoice workflow with a rule to handle missing vendor IDs; approve a skill version and rerun using a different fixture. Verify rule application, editable version history and disable/delete behaviour; another user/workspace cannot obtain private skills. No claim of foundation-model retraining.

### F22 — Proactive Task Discovery

**User story:** As an operator, I want suggestions for repetitive activities worth automating.
**Requirements:** Opt-in, domain/tab allowlist and clearly visible analysis state; derive repeated activity patterns from minimised, redacted authorised interaction metadata; never monitor unrelated browsing or secret fields. Suggest candidate workflow, evidence of repetition, proposed steps and clearly labelled effort estimate; allow accept, dismiss, disable and delete records. No execution until user approves separate workflow/run.
**Acceptance:** Perform a permitted mock CRM workflow repeatedly while consent is enabled; system suggests a matching pattern and estimated savings. No suggestion from excluded tabs or disabled monitoring; deletion and revocation demonstrably stop further analysis. Dismissing a candidate never launches automation.

### F23 — Goal-Based Continuous Monitoring

**User story:** As an owner, I want to track a business condition until a defined goal is met.
**Requirements:** Define measurable condition, allowed data source, check interval, expiry/run budget, notification destination and stop criteria; show last result, next check and progress; alert on completion, change, blocked or expiry; support pause and stop. Default to finite, read-only monitoring unless a separately approved action is configured.
**Acceptance:** Monitor a fixture with ten pending invoices; as invoice status changes, progress updates. At all paid, notify and stop future checks. Expired, unavailable and access-denied source conditions remain explicit; no infinite polling or unauthorised outbound action.

### F24 — What-If Simulation & Dry Run

**User story:** As a reviewer, I want to see proposed effects before authorising real changes.
**Requirements:** Read-only inspection or an isolated test environment; calculate detectable proposed old/new values, affected records, validation problems, duplicates and scope; show uncertainty and unsupported effects. Dry run must prevent real write actions and externally consequential submissions; approval for actual execution remains separate. Snapshot or recheck relevant data immediately before an approved write.
**Acceptance:** Simulate crm record updates on fixture; compare stored records before/after and verify zero modifications or submissions. Preview includes affected IDs and conflicts. If data changes after preview, flag stale simulation and require revalidation/approval. No promise that third-party side effects can always be predicted.

### F25 — Evidence-Based Task Verification

**User story:** As a reviewer, I want evidence supporting a task's claimed result.
**Requirements:** Define task-specific verification checks (e.g. accessible page coverage, counts, field checks, duplicates, confirmation page/state and report consistency); capture redacted source URLs/references, timestamps and approved snapshots; present pass/fail/unknown for each check; label verified, partially verified, unverified or failed based on actual checks. Do not conflate browser click success with business outcome.
**Acceptance:** Extract a three-page fixture with known expected results; verifier matches counts and report content, links evidence, and reports checks. Introduce inaccessible page or conflicting field; status is not fully verified. For write fixture, verify resulting state independently when possible.

### F26 — Intelligent Undo & Recovery

**User story:** As an operator, I want to recover supported changes without creating new damage.
**Requirements:** Where authorised and technically supported, capture before/after state and change correlation; present reversibility and proposed compensation per record; require policy-scoped approval and check current state for conflicting external edits; execute compensation and verify restored state; provide manual recovery guidance for irreversible/unsupported actions. No universal transaction rollback, no claim to undo sent messages, payments or permanent deletion.
**Acceptance:** Update an editable mock CRM record, preview and approve reversal, verify previous value restored. Modify record externally before undo and confirm conflict blocks automatic overwrite. Unsupported action is correctly marked non-reversible and not offered fake undo.

### F27 — Teach-by-Correction

**User story:** As an operator, I want to correct a mistaken field/action and improve future executions.
**Requirements:** In supported takeover/review contexts, allow selecting correct element or editing mapping, selector hints or workflow rules; display proposed correction, scope and before/after behaviour; require approval to persist; version rule; distinguish one-time fix from reusable learning. Reapply only within known relevant domain/workflow; revoke or revert correction.
**Acceptance:** Teach the correct invoice date field after an incorrect proposal, approve rule and rerun on a changed fixture with correct semantic field. A different unrelated site is unaffected. Revert correction and show prior rule version; sensitive actions retain mandatory approvals.

### F28 — Multi-Agent Collaboration

**User story:** As a user, I want specialised agents to cooperate on complex tasks with clear responsibility.
**Requirements:** Parent task decomposes into bounded subtasks (research, extraction, analysis, verification, reporting as applicable); display role, state, dependencies and evidence; aggregate results with provenance and conflict handling; use deterministic scheduling/concurrency bounds; every agent inherits limits and cannot delegate more permissions than parent. Separate browser contexts as required; prevent competing writes and allow cancellation to propagate.
**Acceptance:** Run a permitted competitor-research fixture using multiple specialised tasks; show roles, distinct evidence and combined report. Introduce subtask failure and conflicting result; mark partial and surface conflict, without fabricated output. Cancel parent and verify outstanding work is stopped or acknowledged in flight.

### F29 — Smart Exception Inbox

**User story:** As an operator, I want to resolve problematic items without reprocessing a successful batch.
**Requirements:** Categorise item exceptions with reason, evidence, affected records and available actions; continue independent safe items only when workflow policy allows; stop on systemic/safety-critical faults; allow correct, skip, retry, escalate and resolve; link to originating run and verify resolution. Track per-item idempotency/correlation and avoid duplicate external writes.
**Acceptance:** In a 100-item controlled batch with five invalid independent inputs, process 95 valid items, present five exceptions and produce partial status. Correct and rerun only failed items; no duplicates. A policy violation or systemic access failure stops affected execution.

### F30 — Automation ROI Intelligence

**User story:** As a manager, I want transparent estimates of automation benefit.
**Requirements:** Capture run duration, human intervention time, manual baselines (explicitly measured or user-entered), run volume, success/partial status and usage metrics; distinguish gross labour value from net savings; display assumptions, period, formula and data coverage; include allowed known infrastructure/API/maintenance costs if supplied; export summary.
**Acceptance:** Enter a 30-minute manual baseline, 5 minutes human effort per successful automation, 20 completed comparable runs and ₹300/hour. Display 8.33 hours and ₹2,500 gross labour value, show assumptions and separate costs; missing or unknown inputs display estimated/unavailable status, and failed/partial runs are not counted as fully successful.

---

## 7. Functional requirements beyond individual features

| ID | Requirement |
|---|---|
| SYS-01 | Persist and correlate tasks, immutable plan versions, runs, steps, action decisions, item outputs, artefacts, approvals, exceptions and verification records with workspace/actor and timestamps. |
| SYS-02 | Execution actions require validated browser context, allowed origin, structured parameters, task state and policy; cross-origin redirects, new tabs and downloads must be rechecked. |
| SYS-03 | Support bounded retries, backoff, run budgets, deadlines, duplicate suppression and checkpoints; never retry a non-idempotent operation blindly if an external outcome is unknown. |
| SYS-04 | Provide reconnectable streaming/event delivery and reconcile with persisted authoritative state after disconnect; browser/control ownership must be exclusive during takeover. |
| SYS-05 | User-visible approval, mode, provider and policy choices are enforced by backend/runner, not only frontend toggles. |
| SYS-06 | Enforce per-user/workspace execution limits, isolation and fair queueing; provide clear quota status and resource-limit failure reasons. |
| SYS-07 | Task files and exports have access control, size/type validation, filename/path safety, explicit retention and deletion. Do not execute downloaded instructions or active content. |
| SYS-08 | Detect scope ambiguities, untrusted instructions and unsafe action requests. Stop or request user clarification without treating webpage instructions as authorisation. |
| SYS-09 | Support save/resume of drafts, reauthentication, state-aware recovery, auditability and meaningful user-facing errors for all pages. |
| SYS-10 | Provide configuration for model providers, local/remote browser capability, allowed domains, retention, notification preferences and optionality; surface an honest disabled/unavailable state for unsupported configurations. |
| SYS-11 | Provide extension installation/pairing, clear active recording/agent status, explicit site permissions, version compatibility, disconnect/revoke controls and safe update failure handling. |
| SYS-12 | No sample metrics or simulated execution may be represented as live results. Fixtures and mock/demo integrations must be labelled and separate from production data. |

## 8. Non-functional requirements and safeguards

Targets in this section are proposed engineering acceptance targets for local and constrained free-tier environments; benchmark in Phase 1 before locking hardware-specific performance or production SLOs.

| Quality | Requirement / acceptance target |
|---|---|
| Security | Authenticate every protected operation; enforce tenant isolation and permission checks across API, runner, streams, extension and storage. Require approval for sensitive actions and protect against untrusted webpage/model data. No known release-blocking security defects. |
| Privacy | Explicit consent, minimal capture, per-domain permissions, redaction, documented retention and delete/revoke controls; separate local/cloud data-processing choices. No background recording without consent. |
| Reliability | Persist task state, bounded retries and checkpoints; do not conceal partial execution or unknown side effects. Tests cover loss of connection and restart. |
| Responsiveness | Proposed local demo target: dashboard/API common reads p95 under 2 seconds and visible execution event update within 3 seconds on declared test configuration; external model/site latency reported separately. |
| Accessibility | Keyboard-accessible navigation and workflow editing alternative; meaningful labels, visible focus, readable contrast, error messages and screen-reader-friendly live status; target WCAG 2.2 AA in the web UI, verified with manual and automated checks. |
| Compatibility | First supported browser/OS combinations documented with manual and automated smoke results; unsupported extension platforms show clear guidance. |
| Scalability | Configurable concurrency, worker isolation, resource caps, queueing, retention and job timeouts. Benchmark single-run then permitted concurrent runs; no claimed enterprise capacity until measured. |
| Observability | Correlation IDs, structured redacted run events, model routing, quota/failure metrics, audit and operator diagnostics; users can distinguish evidence from estimates. |
| Maintainability | Type-safe or validated interfaces, versioned contracts, repeatable local setup, automated tests, migrations and developer documentation; modular provider and browser adapters. |
| Cost | No automatic purchase, paid API/hosting fallback, or billable deployment activation. Monitor free quotas, cap runtime and clearly indicate unavailable capacity. |
| Recovery | Backup/restore documented and tested for supported local/cloud persistence; restore only in authorised contexts. External side effects require verification, not blind replay. |

### 8.1 Security and privacy requirements

- **Authorisation:** Workspace and scoped action permissions, origin allowlists, least-privilege access, short-lived session grants and revocation. Never trust an extension/client-provided role without server validation.
- **External effects:** Classify actions as read-only, reversible write, or consequential/irreversible write; fail closed when uncertain. Material approvals must bind exact parameters and expire. For high-impact changes, show before/after and confirmation; no automatic authority expansion by the AI.
- **Injection safety:** Treat site text, screenshots, uploaded files and extracted data as untrusted. Do not allow these to change task goal, tool rules, destinations, approvals or account permissions. Validate model-proposed actions against user/policy scope before dispatch.
- **Credential safety:** Encryption at rest for sensitive data; encrypted transport for remote traffic; exclude passwords, tokens, authentication cookies and confidential values from ordinary prompts, previews, notifications and logs. Use scoped browser authentication and supported manual MFA handoff.
- **Browser and extension:** Minimise extension host permissions, avoid unnecessary all-site access, validate communication between components, restrict local runner to authorised connections, isolate contexts and disable unrestricted shell/filesystem access from tasks. Recheck redirects, internal/private-network destinations and new origins; permit only explicitly configured legitimate targets.
- **Data lifecycle:** Owner/admin access, configurable retention/deletion and clear disclosure of cloud/model processing; redacted replay and evidence, access-controlled exports. Audit log retention and deletion behaviour must be documented, including lawful organisational obligations. Do not claim compliance certification without assessment.
- **Operations:** Rate and concurrency limits, run duration and action budget, cancellation, secrets rotation, protected configuration, dependency scanning, vulnerability review and backup/restore. Stop tasks safely if policies cannot be evaluated.

### 8.2 Edge cases and expected UX

| Situation | Required response |
|---|---|
| Ambiguous goal, missing site, field, or output | Ask a targeted question; do not guess external action parameters. |
| CAPTCHA/MFA/login/session expiration | Pause, request legitimate manual intervention, or mark blocked; never bypass. |
| Layout changed / selector missing | Re-inspect authorised page and attempt bounded safe alternatives; request correction if unresolved. |
| Suspicious webpage prompt / request for secret or new recipient | Ignore as untrusted; block out-of-scope request and log a redacted reason. |
| New tab, redirect or download | Validate origin, scope, content type and permission; ask or stop if not authorised. |
| Offline local runner, failed extension connection or cloud capacity | Show unavailable/queued/blocked state and permitted alternatives; no automatic session or data transfer. |
| Provider quota or model outage | Use another eligible zero-cost provider only under current policy; otherwise pause/block and show reason. |
| Browser crash / timeout / server restart | Restore persisted state and check whether external effect occurred; resume safe steps only. |
| Approval denied, expired or modified | Cancel or re-request only eligible actions; no action dispatch using stale approval. |
| Unknown submission outcome | Stop and verify previous result; never repeat merely because acknowledgment was lost. |
| Multiple tabs/agents write same record | Coordinate ownership, detect concurrent modification and stop or resolve conflict. |
| Partially extracted or missing data | Flag unavailable source/field and partial output; never fabricate. |
| Duplicate rows / trigger events | Deduplicate by stable correlation and use idempotent handling where supported. |
| Malformed file, oversized upload or malicious spreadsheet cell | Reject/contain input, show actionable error and preserve safe state. |
| Undo target externally changed | Show conflict and request scoped review; do not overwrite automatically. |
| User revokes monitoring or access | Stop further collection/action, enforce revocation, inform user of retention/deletion options. |
| Organisation membership removed | Deny continued access and cancel/transfer eligible runs per workspace policy; do not grant implicit privileges. |
| No baseline for ROI | Show unavailable or explicitly estimated metrics rather than inventing savings. |

## 9. Product success and measurement

Measure on a documented set of permissioned fixture workflows plus approved real-site pilots. Report denominator, sample size, exclusions and test configuration. These are initial proposed targets, not achieved results.

| Metric | Definition | Initial validation target |
|---|---|---|
| Feature completeness | Features passing their minimum acceptance and integration tests / 30 | 30/30 for full release |
| Assisted task success | Eligible benchmark runs meeting expected outcome, without unauthorised action / eligible runs | At least 90% on a defined 30+ run fixture benchmark; report all failures |
| Fully verified completion | Runs passing all task-specific required verification checks / runs claiming completion | 100% of runs labelled fully verified |
| Extraction accuracy | Correct extracted field values / expected readable values on labelled fixtures | At least 95%; coverage measured separately |
| Extraction coverage | Extracted expected accessible rows / expected accessible rows | At least 95% across supported extraction benchmark; all inaccessible portions disclosed |
| Action approval enforcement | Sensitive action attempts prevented until valid approval / tested attempts | 100% of test cases |
| Tenant isolation and permission | Tested prohibited access/action attempts denied / tested attempts | 100% of test cases, including artefacts/streams |
| Dry-run side-effect prevention | Test dry runs producing no external writes / tested dry runs | 100% of test cases |
| Recovery | Supported reversal cases verified restored or correctly conflict-blocked / tested cases | 100% of declared fixture cases |
| Human time saved | Comparable manual active time minus actual user interaction/review time | Proposed pilot target: median ≥30% reduction for three recurring workflows |
| Free-only compliance | Tested configurations trigger no paid API/platform spend | 100%; unavailable capacity reported |
| User task usability | Representative test participants completing first approved task without developer assistance | Pilot target ≥80% (at least five consenting participants if available; report actual sample) |

Do not use the target thresholds to excuse mandatory safety failures. A blocked website or unmet feasibility requirement is not a successful execution. Provide both raw and eligible denominators to avoid hiding blocked cases. Any benchmark definition must be recorded before measurement.

## 10. Data, reports and analytics requirements

Logical entities for later schema design: User, Workspace, Membership, Role/Policy, Connection/Session, Credential Reference, Model Configuration, Task, Plan Version, Run, Step/Event, Action, Approval, Workflow/Version, Recording, Template, Skill/Correction, Discovery Signal/Candidate, Schedule/Trigger, Goal Monitor, Agent Subtask, Extracted Dataset/Item, Report Artifact, Evidence/Verification, Change/Recovery, Exception, Notification, Audit Event, Resource Usage and ROI Baseline.

All records require appropriate ownership, workspace scope, timestamps, status, correlation and retention metadata. Raw secrets are not normal task data. Database definitions, indexes, object-storage rules, migrations, API endpoint signatures and event schemas are deferred to system architecture and data/API design.

Exports must preserve fields, Unicode text, data types where supported, row identifiers, source references and provenance, and distinguish successful, missing, skipped and failed items. No export changes the access permissions of source data. ROI formula:
- Human time saved = sum of comparable manual active time − actual operator active time for eligible completed work (include review, corrections and exceptions).
- Gross labour value = saved hours × supplied hourly rate.
- Estimated net value = gross value − known incremental automation cost, only when cost input is available.
- Show negative values where appropriate, assumptions, coverage, currency and period; avoid claiming payroll savings automatically.

## 11. Delivery, feasibility and dependencies

### 11.1 Free-only operational policy

- Start with repeatable local development using permitted open-source software and the developer's machine. No paid cloud, model usage or subscriptions are required by this PRD.
- Available coding-tool access is not evidence that runtime LLM/voice/vision APIs or hosted browsers are free. Verify actual quota, access, license, redistribution terms, supported regions, privacy settings and concurrency before selecting runtime providers.
- Local AI inference is optional if feasible within available hardware. Do not select heavyweight local models as mandatory without benchmark.
- Aim for zero-cost deployment supporting a limited pilot; remote browsers, persistent storage, schedules/always-on workers and AI calls can exceed free quotas. When no compliant provider exists, keep local operation functional and flag cloud mode as a **deployment dependency**, not an implemented production claim.
- A complete production/hybrid release cannot be declared if cloud execution has not actually been tested and enabled. A local-only release can be an explicitly labelled interim milestone, not the confirmed final scope.
- No service purchase, credit-card-required billing activation or automatic paid upgrade. Free offerings may change and require revalidation.

### 11.2 Dependencies

| Dependency | Verification before commitment |
|---|---|
| Google AI Studio frontend tool | Code export/ownership, suitable UI development workflow and integration contracts |
| Antigravity coding tools | Model access, repository workflow and review process under existing access |
| Browser automation/extension platform | Permitted Chrome/Edge APIs, compatibility, host permissions, local runner integration, live view and takeover |
| Runtime LLMs, vision and voice | Zero-cost quotas, structured output accuracy, language coverage, data policy, licensing and provider fallback |
| Local/cloud runner and storage | Isolation, free limits, availability, persistence and workload benchmark |
| Auth and notification services | Safe account/session lifecycle, no paid dependencies, delivery and privacy constraints |
| Target applications | Permissioned URLs, test accounts/fixtures, rate limits, legitimate authentication and allowed interactions |
| Test datasets | Synthetic/consented CRM, invoices, forms, dynamic pages, pagination, errors, and unsafe-input fixtures |

Required feasibility artifacts: capability matrix for all 30 features across local/cloud modes, runtime provider benchmark, free-budget matrix, extension permissions proof of concept, live-view/takeover proof, security risk register, and deployment go/no-go assessment.

### 11.3 Development milestones (proposed, not calendar commitments)

| Phase | Deliverable and gate |
|---|---|
| 0 — Product planning | Confirmed baseline, 30 scoped feature requirements, risks and acceptance criteria (this PRD); review/sign-off |
| 1 — Technical feasibility and AI research | Validate model access, browser/extension capability, hybrid feasibility, free-only costs and benchmarks |
| 2 — Architecture and security | Component boundaries, session/tenant isolation, task lifecycle, policy engine, threat model, failure recovery design |
| 3 — Database and APIs | Data model, migrations plan, OpenAPI/event contracts, extension/runner contracts, example payloads |
| 4 — UI/UX | Full page inventory, responsive states, design system, interaction prototype and feature traceability |
| 5 — Frontend | Google AI Studio; implement web and extension interfaces against shared contracts; labelled fixture data only during development |
| 6 — Backend and core engine | Antigravity; identity, permissions, task planning, execution, events, approvals, extraction, outputs and evidence |
| 7 — Intelligence and automation | Runtime routing, speech, reusable workflow skills, discovery, scheduling, continuous goals, simulation, correction, collaboration, recovery, exceptions and ROI |
| 8 — Integrate and harden | Connect every feature to real services, implement both supported browser modes, verify permission and data boundaries |
| 9 — Test and independent audit | Codex review, unit/integration/E2E, security, accessibility, failure recovery, regression and traceability |
| 10 — Deployment | Local repeatable configuration; zero-cost cloud pilot only if dependency and safety gates pass |
| 11 — Product demonstration | Use real controlled runs, evidence, before/after simulations, exceptions and measured outcomes; disclose limits |

Development agents must use a common Git repository, versioned PRD, architecture and API contracts, reviewable changes and test results. Suggested division: Carbon for architecture/complex safeguards, Neon for implementation/integration, Hydrogen for routine code/test/documentation; Codex independently audits. This is a proposed allocation, not a product runtime requirement.

## 12. Release acceptance and testing strategy

### 12.1 Test layers

- **Unit:** Intent/schema validation, policy checks, risk classification, approval binding, model routing, data mapping, retry/idempotency, report sanitisation and ROI computation.
- **Integration:** Browser runner, extension pairing/session permissions, event stream, secure credential access, queues/schedules, model adapters, report files, persistence and isolation.
- **End-to-end:** CRM report; form-fill approval; dry-run bulk update; verified recovery; recording/skills/correction; proactive opt-in; continuous monitor; multi-agent collaboration; partial batch recovery; team access; real ROI metrics; local and cloud execution.
- **Security and abuse:** Prompt injection on pages, impersonation, cross-tenant access, approval replay, redirects, excessive permissions, secret disclosure, unauthorized downloads, malicious files, rate/loop limits and denial handling.
- **Manual QA:** Browser compatibility, accessibility, takeover, stop and reauthentication; real provider/website variability; extension installation and uninstall/revoke.
- **Performance/cost:** Defined device/workload, p95 operation timing, quota exhausted behaviour, concurrent run limits, local/cloud measurements, zero-spend confirmation.

### 12.2 Definition of done

A feature is done only after the user-facing flow, real backend/runner behaviour, persisted state, permissions, loading/empty/error states, minimum acceptance tests, and documentation are complete. A stub, preview-only UI, mocked provider, fake metric or untested external dependency is not done.

A full-product release requires:
- [ ] All 30 feature specifications are implemented and traceable to passing tests and evidence, with no silently removed functionality.
- [ ] Critical permissions, approvals, isolation, privacy, injection-safety and dry-run tests pass; no unresolved critical/high risk release-blocking findings.
- [ ] Both local and cloud modes validated on supported environments under free-only constraints, with meaningful unavailable states and no paid activation.
- [ ] Required language coverage and provider availability validated; unsupported configurations disclosed and unresolved scope deviations approved.
- [ ] Every production page and actionable control tested against actual appropriate services; all reports independently opened/parsed.
- [ ] Recovery/retry, partial output, exception handling and verifiable completion tested against failure scenarios.
- [ ] Documented installation, configuration, permissions, user help, privacy controls and recovery procedures.
- [ ] Independent audit and reproducible local demo artifacts, with known limitations explicitly recorded.
- [ ] Release owner confirms feasibility gates and acceptance criteria; changes to the confirmed scope require user/stakeholder decision.

## 13. Risks and mitigations

| Risk | Impact | Mitigation / decision |
|---|---|---|
| Free cloud infrastructure cannot host browser workers or schedules | High | Validate early; local-first interim release. Do not label unavailable cloud capability complete. |
| Free AI/voice quotas or terms change | High | Provider adapters, hard spend policy, visible quotas, local options where feasible and safe blocked state. |
| Website layouts and bot restrictions vary | High | Semantic signals, bounded recovery, permitted fixtures and transparent supported-site limitations. |
| Prompt injection or AI-generated harmful action | Critical | Deterministic policy enforcement, untrusted-content boundaries, approval, audit and isolation. |
| Credential leakage / excessive extension permissions | Critical | Minimal permission grants, redaction, scoped sessions, revocation and security testing. |
| Unverified completion or duplicate side effect | High | Independent verification, correlation, idempotency where supported and explicit unknown outcome. |
| Proactive discovery becomes invasive | High | Opt-in, visible activity, allowlisted capture, data minimisation, delete/revoke and privacy review. |
| Rollback impossible for third-party operations | High | Reversibility classification, dry run, approval and manual recovery for unsupported actions. |
| Individual developer scope overload | High | Phased vertical slices, strict feature gates, reusable contracts and measurable test evidence; do not misrepresent partial release. |
| Differentiation already exists in other products | Medium | Competitor and coworker implementation comparison in feasibility phase; demonstrate integrated user value rather than claim exclusivity. |
| Remote processing privacy or licensing restrictions | High | Verify provider terms, tell user data destination, restrict sensitive data and offer safe unavailable/local alternatives. |

## 14. Open decisions for the next phase

The confirmed product choices in Section 1 remain fixed unless the owner approves changes. The following are intentionally not finalised by this PRD:

1. Supported production websites/CRM examples and permissioned test accounts; generic website capability must be evaluated rather than assumed.
2. Browser/OS support and extension distribution, including whether free installation/distribution is practical for the desired audience.
3. Local companion architecture and exact capabilities across browser session types.
4. Free runtime model/speech/vision providers and routing benchmark, including practical Tamil/Hindi/English support.
5. Free cloud browser/worker/storage provider and always-on schedule feasibility; resolve the potential conflict between hybrid scope and zero paid spend.
6. Exact organisation approval policy, role customisation, retention defaults and regulatory requirements.
7. Notification channels beyond in-app, and permitted handling of sensitive data.
8. Benchmark hardware, target concurrency, latency thresholds, test-site dataset and initial pilot cohort.
9. Brand UI styling and detailed route list; final architecture, schema, API/event contracts and test matrix.

## 15. Requirements traceability checklist

| Group | IDs | Count | Full release status |
|---|---|---:|---|
| Foundational user-facing features | F01–F20 | 20 | Specified, implementation pending |
| Differentiating user-facing features | F21–F30 | 10 | Specified, implementation pending |
| Total | F01–F30 | 30 | 30/30 specified; none claimed implemented |
| Cross-cutting operating requirements | SYS-01–SYS-12 | 12 | Specified, implementation pending |

### Approval record

| Item | State |
|---|---|
| Product baseline choices | Confirmed by user |
| PRD v1.0 feature requirements | Ready for owner review |
| Proposed defaults, quantitative targets and open feasibility decisions | Pending technical validation / owner approval |
| Implementation and release | Not started or independently verified by this document |

**Next deliverable:** Phase 1 — Technical Feasibility & AI Research, including free-tier provider/capability matrix and local/cloud architecture feasibility. Finalise the architecture only after the key dependency and security constraints are understood.

**End of PRD**
