# Z-Operator
## Phase 1 — Technical Feasibility & AI Research
**Company:** z3Connect  
**Version:** 1.0 · Research snapshot: 23 December 2026  
**Baseline:** 01_Z-Operator_PRD.md, v1.0 (30 features, F01–F30)  
**Owner:** Individual developer, AI-assisted engineering  
**Decision:** Proceed with local-first engineering; cloud pilot and external integrations are conditional.  
**Evidence level:** Primary-source documentation review, not a live benchmark, deployed service or security certification.

---

## 1. Executive decision

Z-Operator can be designed as a real, useful autonomous browser platform on an existing laptop with open-source software, constrained free AI inference and a browser extension. All 30 PRD features have a plausible implementation path. Some require target-specific contracts, empirical testing, adequate hardware, user permissions or scarce hosted capacity; none is declared implemented.

The combination of **all 30 features, unrestricted always-on cloud sessions, public extension distribution and zero paid spend cannot be guaranteed**. Keep the agreed scope, but deliver progressively. A fully tested local pilot is a valid interim milestone; cloud/browser-store limitations must not be disguised as completion.

### Decisions at a glance

| Area | Recommendation | Gate |
|---|---|---|
| Core agent | Python + LangGraph + explicit deterministic policy engine | Validate action/recovery contract |
| Browser | Playwright Chromium; DOM/accessibility-first; constrained visual fallback | Authorised test sites and semantic locator benchmark |
| Browser extension | TypeScript Manifest V3 side panel, optional host permissions, native companion | Browser/OS pairing, consent, capture and takeover POC |
| Runtime reasoning | Gemini Hydrogen / 3.5 Flash-Lite (eligible unbilled project), Groq text fallback; local small model as hardware permits | Confirm actual free quota, privacy and structured outputs |
| Visual intelligence | Gemini image input only for approved non-sensitive observations; optional local Qwen3-VL | Accuracy and memory benchmark |
| Voice | Local faster-whisper multilingual; optional Groq Whisper; Sarvam SaaRas as credit-limited comparison | Tamil/Hindi/English accuracy and no-spend policy |
| Persistence | PostgreSQL + SQLAlchemy/Alembic; durable DB job queue and checkpoints | Restart/idempotency tests |
| Cloud pilot | Cloudflare Pages + Render free API + Supabase free data/storage + Cloudflare Browser Run (or qualified Browserbase fallback) | All accounts free without billing, remote control/auth/stream tests, data-processing consent |
| Distribution | Unpacked Chromium extension for developer/consenting pilot users | Public Chrome Web Store requires one-time registration fee unless already registered |
| Developer tooling | Google AI Studio for React UI; Antigravity Carbon/Neon/Hydrogen for implementation; Codex audit | Shared contracts, reviewable Git changes |

**Priority risks:** free browser capacity, remote-model confidentiality, extension permissions, unpredictable web changes, unreviewed external writes, and overlarge scope for one developer.

## 2. Research methodology and limits

- Re-read the saved PRD and matched the feature IDs and full scope. The PRD remains authoritative; this report provides technical recommendations and verification gates.
- Reviewed official pricing, product/platform documentation and maintainer repositories on the research date. Source references [R01]–[R50] resolve to direct primary URLs in Section 14. Pricing, models, regions and availability can change; account dashboards are authoritative for actual entitlements.
- Distinguished product capability, platform allowance, developer-tool access, open weights, hosted inference and production reliability. Open-source code does not make hosted inference or compute free.
- Ratings below are engineering assessments, not measured competitor scores. No real CRM, employer data, credentials, provider keys, coworker code, hardware inventory or billing account were accessed.
- No provider requests, deployment, benchmark or extension registration were performed. All empirical claims require the POCs in Section 12.
- Scope assumes Windows desktop development, Chromium browsers, permitted website fixtures, and existing internet/electricity/device. Hardware and quantitative thresholds are proposed; confirm actual laptop resources.

## 3. Runtime AI models and free API evaluation

### 3.1 Planning, reasoning and structured actions

| Candidate / current verified offering | Intended role | Free/cost reality | Data and implementation concern | Decision |
|---|---|---|---|---|
| Gemini Hydrogen — `gemini-4-hydrogen` | Complex plan/replan, text and eligible multimodal interpretation | Published free input/output tier; actual project eligibility, quota and tools differ [R01–R03] | Unpaid service content handling; no personal, confidential or sensitive data; independently validate action schema | Primary higher-complexity remote candidate for synthetic/public content |
| Gemini 3.5 Flash-Lite — `gemini-3.5-flash-lite` | Intent parsing, simple planning, field extraction and summaries | Free input/output listed; grounding/caching restrictions; quota account specific [R01–R03] | Same unpaid-data restriction; image input allowed only after content gate | Primary economical remote candidate; use first for simple reasoning |
| Gemini 3.1 Flash-Lite | Compatibility fallback | Pricing also lists free token tier on research date [R01] | Validate availability/deprecation and region; not a permanent fallback guarantee | Optional, not hardcoded |
| Gemini Carbon / Neon | Challenging architecture and coding in Antigravity | Current Gemini Developer API pricing explicitly does not provide free runtime tier [R01] | Existing Antigravity access is separate from deployed API rights | Development only; denylist for free runtime |
| Groq — GPT-OSS 20B/120B, Qwen 3.8 27B | Text-based planning, extraction schema, intent repair | Free limits table lists these models; each shown as 10 RPM, 100 RPD, 8k TPM, 200k TPD at snapshot [R04] | Check account limits and provider/data policy [R05]; selected models support strict structured mode, but not tool use/streaming together in that mode [R06] | GPT-OSS-20B initial fallback; benchmark Qwen as second |
| DeepSeek V4.1 Flash / V4-family hosted API | Complex reasoning | Official DeepSeek API lists metered token rates [R07]; no verified recurring zero-cost direct entitlement | Reasoning may enlarge tokens; model output still untrusted | Exclude paid direct API; optional free eligible intermediary/local distilled model |
| DeepSeek-R1 distilled Qwen variants | Small local fallback or reasoning experiment | Model weights released under MIT with upstream-license considerations [R08]; hardware/quantization cost borne locally | Distilled model accuracy, JSON output and latency not guaranteed | Optional 1.5B/7B class quantized trial, not required |
| Gemma 4 local via Ollama | Private intent parsing/summary and local inference | Local runtime and model downloads; no per-call hosted fee [R09] | Ollama example E2B has substantial download and memory requirements; review exact weights' terms and benchmark hardware | Optional model for privacy-only tasks after POC |
| Qwen3-VL 2B/4B/8B | Screen understanding and object localisation in local mode | Maintainer provides small multimodal variants; model-specific license and hardware check [R10] | CPU vision latency and cross-modal prompt injection | Try 2B/4B only if laptop permits |
| OpenRouter free variants | Contingency experimentation | 20 RPM and 50 RPD without purchased credits; higher limit requires purchase; only explicit free routes [R11] | Variable models, provider policy and availability; no broad automatic paid fallback | Optional disabled-by-default, use named free models only |
| Proprietary paid APIs | Additional models | Not within approved budget | No activation, runtime credentials or fallback | Excluded |

**Model choice rationale:** use the least expensive eligible model, efficiently limit inputs, and reserve stronger reasoning for genuine ambiguities. Do not use an LLM to parse a stable HTML table, generate spreadsheet formulas, count records, enforce policy or manage role permissions when deterministic code can do it.

**Critical privacy finding:** the unpaid Gemini terms describe provider use of submitted content and possible human review; they instruct users not to submit sensitive, confidential or personal data [R03]. Consequently default free Gemini access is NOT suitable for real confidential CRM, HR, or financial records. Synthetic CRM fixtures, public information and appropriately verified non-sensitive representations are acceptable testing targets. For private workloads, keep extraction, mapping, files and validation local; use approved local inference if feasible, otherwise mark the AI-dependent step blocked. Merely selecting local browser mode or obtaining user consent does not make a prohibited remote input permissible.

### 3.2 Voice: Tamil, Hindi and English

| Technology | Verified evidence | Proposed role |
|---|---|---|
| Sarvam Saaras v4 STT | Official 23-language list includes ta-IN, hi-IN, en-IN and code-mixed audio support [R12]. Pricing offers ₹100 signup credit to verified users; base STT ₹0.49/min before applicable taxes [R13]. | Credit-limited benchmark and optional adapter, never require purchase or automatic top-up |
| Faster-whisper (local) | Maintainer uses CTranslate2 and documents CPU INT8 support; Whisper multilingual architecture is documented [R14–R15]. | Default zero-per-call speech engine: small multilingual model; test smaller size on slow hardware |
| Groq Whisper large-v3 / turbo | Free table shows 10 RPM, 100 RPD, 1,800 audio seconds/hour and 7,200 seconds/day [R04] | Optional low-volume remote transcription of approved non-sensitive commands |
| Browser speech interfaces | Provider/platform implementation may vary; offline language coverage and privacy not established in this review | Not production dependency; text input always available |

Illustrative credit arithmetic: ₹100 / ₹0.49 per minute ≈ 204 minutes before taxes, rounding, other usage or expiry. This is **not** a recurring free allowance. Enforce no stored payment method, disable replenishment, and do not enable the adapter until the dashboard confirms non-billable use. The actual credit balance and limit govern.

**Voice design:** push-to-talk in web app; explicit microphone permission; local audio files or approved provider; language auto-detection or selection; show editable transcript, detected language and warning if low confidence; convert to task intent only after user confirms. Never act directly on unreviewed audio. Do not enable always-listening capture or record non-task conversation.

**Benchmark:** 30 consented or synthetic utterances (10 per language), plus 10 code-mixed Tanglish/Hinglish examples. Label intended language, entity, action and expected output. Measure command-intent exact match, word error rate separately for each language, latency and resource cost. Proposed gate ≥90% correct task intent after transcript review; any incorrect high-impact action must be blocked. F03 is not done until every required language is validated.

### 3.3 Vision, GUI grounding and OCR

| Component | Evidence | Decision |
|---|---|---|
| Playwright roles/labels/text/DOM | Locator-based browser operations and isolated contexts [R16] | Default; less data exposure, efficient and testable |
| Gemini Hydrogen/Flash-Lite multimodal | API model/pricing docs [R01–R02] | Eligible public/synthetic screenshots, cropped/masked and scoped; verify actual visual accuracy |
| Qwen3-VL | Maintained official code/model family including 2B/4B variants [R10] | Optional local screen-grounding fallback |
| Microsoft OmniParser | Maintainer describes screen-region parsing; newer detector/caption weights MIT, earlier detector weights may retain AGPL [R17] | Optional POC for difficult UI; pin exact weight revision and license. Not needed for normal DOM sites |
| ByteDance UI-TARS | Maintainer repository for UI-TARS Desktop is archived as of Nov 9, 2026 [R18]; GUI model project distinct | Research reference only. Avoid archived desktop stack as production dependency; verify current maintained alternatives |
| PaddleOCR | Maintainer describes multilingual document OCR [R19] | CPU OCR for scanned PDFs/images when needed; test specific Tamil/Hindi models and accuracy |
| Browser DOM screenshots | Sensitive data may be rendered as images or hidden in page content | Mask or suppress before any remote inference; do not send unrestricted screenshots |

Vision should **propose** target candidates, not click raw screen coordinates with unrestricted authority. Confirm page identity, visible hit target, accessible role and intent; if cannot verify reliably, ask for takeover. Browser zoom, dynamic layout, canvas widgets, shadow DOM, embedded frames and CAPTCHAs require separate coverage decisions. No CAPTCHA/anti-bot circumvention.

### 3.4 Intelligent multi-model router

Proposed router inputs: task capability, workspace data policy, source classification, user preference, model health/version, provider terms, eligible quota, context size, expected latency and last benchmark results. Routing is separate from policy permission.

1. **Classify** task step and data sensitivity before calling a model. Redact identifiers and unnecessary content; reject remote transport for restricted data.
2. **Prefer deterministic path** for known locators, structured extraction, validation, report generation, sorting, duplicate checks, scheduling and approval verification.
3. Build explicit eligible model list from registry with versioned model ID, modality, free entitlement, account/project and approved data classes. Reject paid and unknown pricing.
4. For ordinary public/synthetic tasks select Flash-Lite; for complex planning or visual ambiguity test Hydrogen; for text fallback evaluate GPT-OSS-20B/Qwen on Groq. For private tasks route local-only or blocked.
5. Reserve request and token budget; set timeout, bounded retries, schema validation, and circuit breaker on errors.
6. Validate JSON against Pydantic, then semantic checks (current page, selector, permitted domain, requested effect and approval). Invalid output may retry within budget; never execute invalid raw text.
7. Execute a typed permitted action; observe result independently, checkpoint, and repeat only if goal not verified.
8. Log provider/model selected, reason, fallback, latency, request counters, policy decision and redacted output reference. Display these in F17.
9. If no eligible model remains, surface `BLOCKED_QUOTA`, `BLOCKED_PRIVACY` or `BLOCKED_CAPABILITY`; preserve plan/state. Never upgrade automatically.

Illustrative structured action: `{action:"click", page_ref:"approved-tab", target_ref:"element-17", expected_effect:"read_only_navigation"}`. The policy engine derives actual classification; do not trust the model's claimed effect. Deny arbitrary JavaScript, shell, file paths, arbitrary network requests and unsupported actions.

**Quota capacity example:** Assume 8 model calls per short task (1 intent + 5 action decisions + 1 replan reserve + 1 review). A verified 100-call/day model quota would support at most 12 such tasks, with 4 requests left; tokens and per-minute limits can reduce this further. OpenRouter 50-call/day cap yields at most 6 comparable tasks. These are calculations, not actual throughput; use deterministic steps, reuse validated workflows and cap per-run calls to conserve the free allowance. Do not circumvent provider quotas by splitting accounts.

## 4. Framework and browser engine selection

| Framework | Strength / source | Trade-off | Decision |
|---|---|---|---|
| Playwright Python | DOM/role locators, browser contexts, screenshots, tracing, Chromium automation [R16] | Not inherently an AI planner; selectors and site state still fail; CDP connection may offer reduced fidelity [R20] | **Core engine** |
| Browser Use | Open-source Python agent with local or hosted browser, separate hosted charges [R21] | Higher autonomy and less direct control over every action; avoid unrelated bypass/proxy features | Optional benchmark/adapter; don't make core executor opaque |
| Stagehand | AI act/extract/observe alongside deterministic browser primitives, Python/TS support [R22] | Adds separate abstraction/provider and run-time surface | Benchmark self-healing; avoid unnecessary second engine |
| Skyvern | Natural-language workflows, cloud or self-host, scheduling and extraction [R23] | Full competing platform and extra infrastructure; hosted use not proven free | Competitor/reference, not embedded whole platform |
| LangGraph | Persistent state, checkpointing, interrupts and streaming [R24] | Requires correct checkpoints and external-effect guards; replay is not transactional safety | **Core orchestration**, explicit typed nodes |
| Google ADK | Agent and multi-agent workflows, related tooling [R25] | Strong ecosystem but alternative orchestration; cloud billing distinct | Consider for experiments given developer's ADK background; not required |
| CrewAI | Crews plus Flows for collaboration [R26] | Another orchestration dependency and possible extra inference calls | Do not combine with LangGraph by default |
| Celery + broker | Distributed workers support; docs explicitly do not support Windows directly [R27] | Redis/RabbitMQ deployment and operational complexity | Defer for scale; database-backed worker queue initially |
| APScheduler | Scheduler, persistent store options [R28] | Version compatibility, duplication, sleeping/free hosts | Use stable compatible release for local scheduler or simple DB due-job poller; single scheduler lease |

A modular monolith with an isolated runner process is more realistic for one developer than microservices for every screen. Keep one orchestration engine and one primary browser abstraction. F28 multi-agent collaboration means bounded roles and subtasks, not installing five agent frameworks. Persist policy/approvals outside model control.

### 4.1 Safe execution flow

```text
User goal -> Task intent / plan -> Review & scope
  -> LangGraph supervisor -> Observation / model router
  -> typed action proposal -> deterministic policy + approval gate
  -> Runner (authorised local OR isolated remote)
  -> new observation + independent verification -> checkpoint
  -> item exception / bounded recovery / next step
  -> verified or explicitly partial report + audit + ROI
```

The LLM never holds external authentication tokens or a raw unrestricted browser session. A browser adapter grants only task-scoped commands (navigation to allowed origins, observation, click/fill selected validated targets, permitted file actions, screenshot). High-impact operations require an exact scoped approval even when user previously approved the plan.

## 5. Browser extension and hybrid execution feasibility

### 5.1 Extension design

**Recommended:** MV3 TypeScript/React extension with side panel, toolbar status, per-domain opt-in, explicit recording, stop button and native companion pairing. Generate web UI in Google AI Studio; develop/validate the extension in the shared repository with Antigravity. AI Studio app builder supports web app code generation [R29]; this does not establish a deployed extension, local native host or actual backend.

- Default to temporary `activeTab` permission for a user-selected tab, scoped optional origin permissions for workflows; never request all-sites blanket permission merely for convenience. Separate authorisation for new cross-origin targets.
- Content scripts capture semantic interaction metadata only for enabled workflows, exclude secret/payment fields and unrelated browsing. Redact data locally before storing recordings.
- MV3 service worker can be stopped after idle time; store durable state in backend/local companion and reconcile on restart [R30]. Do not keep it alive indefinitely or implement long jobs exclusively in it.
- Pair installed native messaging host with allowed extension ID, signed minimal commands and expiring task grant [R31]. On Windows document installation/registry, revocation and uninstall. Avoid exposing an unrestricted localhost server; if loopback API is required, bind loopback, authenticate, reject unknown origins/CSRF and enforce action schemas.
- `activeTab` is temporary user-invoked access [R32]. For recording and live view, `tabCapture` requires user invocation; tested capture can freeze/suppress sensitive fields and end on revoke [R33]. Do not silently capture background tabs.
- Optional `debugger` permission is intrusive; use only qualified workflows with explicit consent, secure scope and implementation POC. Primary automation is a separate Playwright-managed Chromium profile, not blindly attaching to the user's everyday browser.
- Avoid copying personal auth cookies between local/cloud profiles. Use separate, consent-based session login and human takeover. For legitimate authentication, show the login page and pause agent.
- Dev install through Chrome Load unpacked (manual, developer mode) [R34]. Public Chrome Web Store publication requires one-time developer registration fee [R35]. Under zero budget, use unpacked pilot only or already registered approved company account; no unsafe sideload/update mechanism or invented free store publication. Evaluate Edge distribution separately; not verified here.

### 5.2 Local execution modes

| Mode | Implementation | Advantages | Limits |
|---|---|---|---|
| Managed local | Python Playwright launches dedicated headed Chromium context/profile for specific workspace/run | Controlled actions, local execution, visible browser, direct manual takeover | Requires installed companion and running device; not arbitrary personal session |
| Authorised active-tab | Extension controls/observes explicitly allowed tab through restricted content scripts; delegate only approved commands | Supports recording, existing permitted site interaction | Permissions, frames, trusted events and protected pages limit coverage; qualify supported targets, no universal automation |
| Privacy-only | Local runner + deterministic parser/rules + optional local LLM/Whisper | Avoid remote AI exposure | If hardware or capability insufficient, block model-dependent step |
| Local browser with remote AI | Local runner sends minimal approved non-sensitive observation | No GPU required for hosted model inference | Data must meet provider terms; local browser does not mean local inference |

Run only one local autonomous browser at first. Allow user to take over exclusive control; stop dispatching new actions, wait/verify any in-flight side effect, and validate URL/current state before handback. For recording, require a visible banner and start/stop control. Test extension reload/revocation and offline recovery.

### 5.3 Remote execution

Cloudflare Browser Run is a managed remote browser candidate that can be controlled using CDP, with official Playwright Node.js integration and live view [R36–R38]. Browserbase is an alternative managed browser with CDP and limited free tier [R39]. Do not expose provider API key or remote debugger URL to frontend/general users.

- Remote mode uses separate ephemeral browser session per run, workspace-scoped credential references, unique short-lived stream/view access and isolated runner host. No transfer of local profile without explicit supported authorisation. Browser contexts isolate storage but are not sufficient OS/tenant security boundaries on their own.
- Validate Python Playwright CDP compatibility first; if official supported control requires Node.js, build a small TypeScript browser adapter in backend trusted boundary. Keep same observation/action contracts; no need to rewrite Python reasoning.
- Prefer approved provider live view only with authenticated session access; otherwise use encrypted low-frame-rate screenshot stream and supported interactive takeover. Test actual ability to pause, exclusive takeover, resume and terminate. If live-view or takeover cannot be implemented safely on the chosen free tier, mark F05/F07 cloud blocked and do not call full hybrid complete.
- Security-critical screenshot redaction should occur before forwarding to other recipients/models; if impossible, suppress stream during secret entry. Real browser traffic, screenshots, files and provider processing are explained in UI.
- Cloud sessions can time out during approval. Persist task intent/checkpoint, release browser to save quota and reauthenticate/revalidate before continuing; cancellation cannot undo a completed external effect. Verify postconditions before any retry.
- Never treat free cloud browser limits as an enterprise SLA. Restrict approved sites and workspace concurrency; allow a bounded pilot, not a general hosted untrusted browsing service.

## 6. Free infrastructure and realistic deployment

The cost policy is **no paid activation, no linked billable account, no auto-upgrade, no automatic spend**. Every provider must pass account-specific checks before enablement. Existing hardware/network/electricity are excluded from incremental service charges. Free trials/promotional credits are not durable infrastructure.

| Component | Free candidate and verified constraint | Decision |
|---|---|---|
| Local web/API/runner | Existing laptop; open-source packages | Default for building/test; native Python venv and local PostgreSQL; containers optional |
| Static frontend | Cloudflare Pages free hosting [R40] | Deploy React/Vite build, not browser engine or secrets |
| Python API | Render free web service: 750 workspace hours/month, idle sleep after 15 min; non-persistent filesystem; free DB expires after 30 days; without payment method quota exhaustion suspends service [R41] | Pilot control plane only; don't run Chromium in constrained hosted API, don't depend on memory/filesystem to persist jobs |
| Postgres + private artefacts | Supabase Free: 500 MB DB, 1 GB files and inactivity pause after a week [R42] | Pilot managed Postgres and private storage; backend enforces access. Self-host PostgreSQL locally; artifact adapter local disk vs private object storage |
| Alternative DB | Neon Free: 100 CU-hours and 1 GB per project in published plan [R43] | Strong alternate Postgres if chosen; do not provision both by default |
| Cloud browser | Cloudflare Workers Free Browser Run: 10 min/day, 3 concurrent sessions, new sessions limited to one per 20 sec; idle timeout documented (default 60 sec), daily cap resets UTC [R36–R38] | Primary free remote POC; one session concurrently; hard cap local estimate ≤8 min/day (20% safety margin) |
| Alternate remote browser | Browserbase Free plan: 1 browser hour, 3 concurrent browsers, 15 min/session, free hosted-agent runs listed; verify reset period, hard-stop/no-charge behaviour [R39] | Optional fallback after confirming account caps and privacy; not automatic fallback unless explicitly configured |
| Cloud scheduling | Cloudflare Worker Cron Trigger UTC; Workers Free five cron triggers/account and tight runtime CPU limits [R44] | One periodic lightweight dispatcher to enqueue actual due jobs in persistent backend; not full browser execution in Cron |
| Always Free VM | Oracle publishes Always Free compute alongside limited trial [R45] | Consider only if no billing activation/card required for this account and region, provision capacity exists, and security hardening possible. Not selected or validated |
| Notifications | In-app DB events, no additional provider | Core; optional email/webhook external delivery only when approved free service, recipients and consent verified |
| Public extension distribution | Chrome developer registration fee [R35] | Deferred under budget unless company already has registered account |

**Cloud pilot topology:** browser UI (Pages) -> authenticated API (Render) -> durable Postgres plus private artefact store (Supabase) -> scoped browser adapter (managed remote Browser Run). A lightweight signed scheduled tick may wake the control plane to acquire due jobs if allowed by the free hosting terms; use retries/misfire policy and no artificial keepalive traffic. API requests enqueue/lease work; never depend on an ephemeral background task surviving a process restart. Validate worker lifetime, workload, persistence, and how to resume interrupted runs on Render. If free environment cannot support durable execution, retain local worker for interim and flag fully cloud-hosted execution blocked.

**Capacity example (not a measured limit for Z-Operator):** Cloudflare 10 browser-minutes/day can accommodate at most five 2-minute runs (with no overhead). With the recommended 8-minute guard and 2-minute average, plan for about four short runs/day; approvals, session setup and timeouts reduce capacity. Browser time is shared across usage methods and concurrent sessions; do not use parallelism to pretend capacity has expanded. Browserbase 1 hour allowance represents at most 12 five-minute sessions before other restrictions. Therefore demonstrations should be short, deterministic and preplanned; full commercial throughput is not established.

**Storage budget:** 1 GB nominal artifact storage is not unlimited video. Use text/events/redacted screenshots on meaningful steps, not continuous full video retention. Example: 30 runs × 20 screenshots × 150 kB = ~90 MB, excluding reports, metadata, retries and overhead. Keep configurable retention/size budgets; delete permitted old artifacts and report actual storage consumption. Never upload login captures or real confidential employer data for a demonstration.

**Schedule limits:** local schedules work while runner is on. Cloud cron may create due jobs but cannot promise always-on worker or an authorised live session. Store IANA timezone, due time (UTC), lease, deduplication key, retry limit, expiration and next check. Missed run is visible; do not silently spin up a paid service or move identity between modes. Continuous monitoring is finite, interval based, with a daily request/browser budget. Configure time zone Asia/Kolkata for initial demo but support user preferences.

**Service enable checklist (must pass per account):** free/unbilled account confirmed; pricing and current quota recorded; no saved payment method enabling overages; cancellation/deletion tested; region/data terms accepted by owner; quota error tested without cost; alerts and hard application limits enabled. Reject services that require billable account activation or can exceed allowance with charges. No paid service signups or deployment occurred in this phase.

## 7. Hardware and development environment

The developer's exact laptop CPU, RAM, disk and GPU are unknown. These ranges are engineering recommendations (not vendor minimums nor observed performance). Use hosted free reasoning for approved non-sensitive inputs first; no special GPU is mandatory to run Chromium automation.

| Profile | CPU / RAM / storage | What to run | Practical limitation |
|---|---|---|---|
| Minimal existing laptop | 4 logical cores, 8 GB RAM, ~15–25 GB available disk | One browser, native Python/FastAPI, React dev server, local PostgreSQL; remote eligible LLM; small speech model if RAM permits | Close unnecessary apps; no heavy Docker stack or concurrent local vision |
| Recommended development | 4–8 cores, 16 GB RAM, ~30–50 GB free SSD | Web + DB + single worker; extension; small local Whisper; testing | Larger language/vision models may be slow or not fit |
| Local/private AI experiments | 8+ cores, 24–32 GB RAM, ~50–100 GB free SSD; 8+ GB usable VRAM optional | Quantized small models, local speech/OCR, sequential browser + vision | Model size, memory, context cache, CPU/GPU drivers determine feasibility |
| Hosted pilot | Remote AI and managed remote browser; laptop only UI | No local GPU for cloud model/browser | Remote quota, consent, data rules and networking remain binding |

Ollama's official example recommends approximately 8 GB available VRAM or unified memory for its example Gemma 4 E2B model (download about 7.2 GB); CPU/system RAM fallback may be slower and longer context increases memory [R09]. This is not a claim that every small Gemma/Qwen model runs well on 8 GB total system RAM. Local models are optional until demonstrated on actual machine.

**Windows inventory and benchmark before dependency freeze:** collect CPU model/cores, total/available RAM, free SSD space, OS/browser version, GPU and dedicated VRAM (Task Manager/System Information). Run a 15-minute fixture workload: two extraction tasks, one form fill, 10 screenshots, speech sample and report generation; collect p50/p95 action latency, peak RAM, process CPU, disk and model timing. Then stress 2 parallel read-only runs only if headroom remains. Stop on pressure; resource limits are part of release configuration. Use Python 3.12 x64 as proposed baseline (matching prior Windows development experience), Node LTS chosen at setup, local PostgreSQL supported release, locked package versions and separate environments for optional AI/OCR dependencies. Verify Windows/WSL requirements rather than presuming all Linux packages work natively. No need for Kubernetes, GPU rental or paid VM during Phase 2 design.

## 8. Recommended final stack (architecture baseline)

This is a recommended stack, not a list of technologies to install indiscriminately. Select compatible stable versions in Phase 2/3 using lockfiles and dependency/installation tests. Core modules must be versioned and provider-neutral.

| Layer | Selected technology | Why / important boundary |
|---|---|---|
| Development workflow | Git/GitHub monorepo; Google AI Studio frontend; Antigravity development; Codex audit | Common PRD, OpenAPI, event/action contracts, branch reviews. No generated fake backend in release |
| Web frontend | React + TypeScript + Vite + Tailwind CSS + accessible component primitives | Responsive web SPA; portable static hosting; reusable design tokens |
| Frontend data | TanStack Query, React Router, Zod, WebSocket/SSE client | API cache, form validation, reconnect/reconcile by run event sequence; no reliance on client authorization |
| Visual workflow editor | React Flow / xyflow with keyboard editing alternative | Render/edit typed workflow DAG, parameters and supported bounded branches |
| Browser extension | TypeScript + React + Vite MV3 build, side panel/content scripts/service worker, native messaging | Browser interaction and consent state, not unrestricted desktop automation |
| API/control plane | Python 3.12 + FastAPI + Pydantic + Uvicorn | Typed intent/action contracts, OpenAPI and streaming; validates every request |
| Auth and RBAC | Maintained auth libraries, Argon2id password hashing, secure HttpOnly same-site cookies for web, short-lived scoped extension/device tokens; DB-owned membership/policy | Avoid long-lived tokens in browser storage; CSRF defenses, origin checks, server-side workspace permissions, revoke access |
| Orchestration | LangGraph + custom deterministic action/policy/approval/verification nodes | Persisted task states, bounded recovery and role-specific subtasks [R24] |
| Browser runner | Async Playwright Chromium in separate process; dedicated profiles, permissioned tabs, isolated remote CDP adapter | DOM-first, explicit control ownership, safe screenshots/traces, no unbounded tool access |
| Router and AI | Provider adapter interface; Gemini SDK, Groq SDK; optional local Ollama; Sarvam and Whisper adapters; optional OCR/vision | Capability, privacy, quota, typed output, no-paid fallback; choose runtime providers after POC |
| DB & migrations | PostgreSQL, SQLAlchemy 2.x, Alembic, psycopg | Relational integrity, tenant ownership, transactions, immutable event and workflow version records |
| Queue / schedule | PostgreSQL jobs table using transactional leasing and SKIP LOCKED; dedicated worker + APScheduler or DB due-job poller; optional Cron dispatcher | Minimises external infrastructure; lease renew/reclaim, unique keys, retry budgets, cancellation; Celery+broker only after scale need |
| Checkpoints / memory | LangGraph compatible PostgreSQL checkpointer; approved versioned skill/correction records as relational data + JSONB | No mandatory vector DB or fine-tuning. Search approved skills by workspace/domain/task intent; add embeddings only if benchmark proves need |
| Files/reports | Pandas, OpenPyXL, safe CSV/JSON serializer, ReportLab; optional pypdf/PaddleOCR for documents | Accurate deterministic output; formula injection guards; source lineage, private storage |
| Secrets | OS keyring/DPAPI where supported for local credentials; maintained cryptography library authenticated encryption with external secret key on remote; secure session stores | Keys separate from encrypted data, scoped credential grants, revocation, never expose raw secrets to models |
| Live execution | Authenticated WebSocket events + bounded screenshot frames; explicit local headed takeover; provider-approved remote live-view bridge | Separate stream permission, redaction, reconnect and control lock |
| Logs/analytics | Structured JSON logs, append-only application audit events, SQL metrics, lightweight charts | Persist observable data and distinguish status from verification |
| Tests | Pytest + Playwright E2E, Vitest + Testing Library, type/lint checks, API contract tests and synthetic test sites | Include failure injection, tenant isolation, extension and model privacy/approval tests |
| Packaging/deploy | Native Windows dev + Python venv, optional Docker Compose local DB/services; Cloudflare Pages + Render + Supabase + Browser Run pilot | Zero-credit local path; build remote only after policy and host tests; verify Docker image license and avoid running untrusted browser root |

**Why not Next.js server runtime or several hosted stacks?** React SPA and FastAPI avoid duplicating backend responsibilities or forcing server-side JS hosting. No need for Redis, vector DB, Kubernetes, Browser Use cloud, expensive GUI models or multi-framework agent orchestration in initial architecture. This narrows failure modes and service costs while staying capable of all PRD features. Evaluate Celery/Valkey or a dedicated durable worker tier only if real concurrency/throughput warrants and user revises constraints.

### 8.1 Shared architecture contracts for Phase 2

Define versioned OpenAPI and typed contracts for TaskIntent, PlanVersion, BrowserObservation, ActionProposal, PolicyDecision, ApprovalGrant, RunnerResult, VerificationResult, ExceptionItem, RunEvent, ReportArtifact, SkillVersion, SessionGrant, QuotaReservation. Every record carries workspace, actor/device, run and step identifiers where relevant. Use canonical action digest to bind approvals; server-derived timestamp and expiry; no ambiguous last-write-wins for concurrent changes.

Separate components: web UI, extension/native companion, API/control plane, durable DB, local worker, remote browser adapter, model adapters, artifact store, event/status stream. No model performs SQL directly or controls arbitrary host tools. A planner requests typed browser actions; trusted executor and policy authorize them. Phase 2 diagrams/threat model and Phase 3 API/database schema must detail trust boundaries, data flows, retries, failure states and migrations.

## 9. Complete F01–F30 feasibility matrix

Legend:
- **A — implementable:** conventional software or deterministic workflow. No confirmed external blocker for scoped local implementation; all functionality still untested.
- **C — conditional:** requires POC, provider quota, site support, scoped permission, resource or workflow-specific verification.
- **R — restricted:** only supported operations or explicit consent; the unrestricted interpretation is not feasible/allowed.

Cloud column rates execution on remote mode, not simply hosting the UI. Free limits apply across the matrix. All features must ultimately pass the PRD acceptance criteria; this table adds technical evidence and tests.

| ID / PRD feature | Implementation path | Local | Cloud | Key dependency and feasibility/acceptance test |
|---|---|:---:|:---:|---|
| F01 Smart Dashboard | SQL counts/metrics + React charts and deep links; event aggregation | A | A | Persist real completed/failed/blocked events, verify counts/date filters/tenant isolation |
| F02 Natural Language Task Assistant | Router + validated Pydantic intent; clarification for missing inputs | C | C | Model free eligibility or local inference; text task translates to correct structured intent; blocked restricted content |
| F03 Multilingual Voice Commands | Browser mic consent + faster-whisper; optional Sarvam/Groq adapters; transcript review | C | C | 3-language + code-mixed benchmark, audio permission/no-spend tests; local transcription may require companion even when browser is remote |
| F04 Task Plan Preview | LangGraph plan graph rendered as editable version; classify risk | A | A | Verify edited target/field used; material replanning invalidates old approvals; preview independent of provider availability |
| F05 Live Browser View | Headed local + scoped capture/screenshot frames; remote session live view | C | C | Verify redaction, reconnect, foreground permission, per-run stream authorization and capture availability |
| F06 Real-Time Execution Tracker | Durable RunEvent sequence, WebSocket/SSE, reconnect by cursor | A | C | Simulated disconnect/restart creates no duplicate status; remote host sleep handled visibly |
| F07 Manual Takeover & Controls | Exclusive control lock; pause/cancel/ack in-flight; native headed/remote interaction | C | C | Demonstrate no autonomous steps while user controls; validate state on handback; provider live-control permission |
| F08 Human Approval Centre | RBAC inbox, immutable action digest, expiry, single-use decision | A | A | Sensitive write blocked until valid scoped grant; denial/replay/mutation ignored |
| F09 Intelligent Form Filling | DOM labels and file mapping, deterministic validation, optional model suggestion | C | C | Test tricky inputs/frames; missing field never invented and submit separately guarded |
| F10 Smart Data Extraction | DOM/table/list extraction, schema, pagination, provenance, partial flags | C | C | Fixture exact row/value benchmark, source coverage; rate limits/inaccessible data explicit |
| F11 Automated Report Generation | Pandas/OpenPyXL/ReportLab/safe CSV and JSON; artifact adapter | A | A | Parse XLSX/CSV/PDF/JSON and compare contents; formula injection and download permission checks |
| F12 No-Code Workflow Builder | React Flow + typed validated DAG, versioning, bounded loop/branch runner | A | A | Publish/replay fixture with branch; reject cycles/unbounded loops and missing permission |
| F13 Record & Automate | Explicit allowlisted DOM event recording, parameterize semantic actions | C | C | Record and replay changed fixture, exclude login/secret/unrelated events; cloud recording imports only explicitly authorised metadata |
| F14 Workflow Template Library | Versioned catalog, clone with parameter/destination permissions | A | A | Clone five domain templates; original unchanged; no secrets or implicit permission |
| F15 Task Scheduling & Triggers | DB due jobs + lease, APScheduler, optional cloud cron | C | C | Local offline, timezone, duplicate/misfire tests; remote sleep/live session/quota gate |
| F16 Task History & Execution Replay | Persist redacted step/evidence timeline and read-only replay separate from rerun | A | A | Replay makes no browser action; new run ID for rerun; source and policy checked |
| F17 AI Model Selection | Runtime registry, capability/quota/privacy filtering, manual and auto mode | C | C | Force 429 and provider denial; eligible fallback only; show actual provider and stop when depleted |
| F18 Secure Credential Vault | OS keyring and encrypted scoped session references; secure remote secrets | C | C | Revoke expiry, membership denial, secret scan prompts/logs/artifacts; remote session separate; provider terms |
| F19 Smart Notifications | DB-backed in-app notifications; optional approved external channels | A | C | In-app end-to-end and dedup; delayed cloud job visible; external channel optional until verified |
| F20 Team Workspace & Permissions | Relational tenants/RBAC, member grants, audited actions, artifact isolation | A | C | Two-tenant API/stream/file tests, reviewer separation and revocation; hosted pilot isolation/hardening |
| F21 Digital Employee Mode | Approved versioned reusable skill with conditions/rules; deterministic target selection | A | A | Teach rule on synthetic invoice, apply to new fixture, disable/delete, private skill protection; no foundation-model training |
| F22 Proactive Task Discovery | Explicit opt-in event fingerprints, repeated sequence clustering and suggestion, delete/revoke | R | R | Allowed browser interaction only; data minimisation; never record secret/unrelated activity; no auto-execution; discover repeated fixture |
| F23 Goal-Based Continuous Monitoring | Finite persisted condition + interval, budget, schedule/notify/stop | C | C | Local runner awake or remote due jobs; quota/expiry safe; simulated invoice statuses satisfy goal and stop |
| F24 What-If Simulation & Dry Run | Read-only action allowlist + fixture simulation + before/after proposed diff; revalidate before commit | R | R | Prove zero real writes; block uncertain navigation/submission; show unsupported predicted side effects/changed-source stale plan |
| F25 Evidence-Based Task Verification | Deterministic postcondition checks against DOM/readback, field/row counts, evidence | C | C | Inaccessible page -> partial; verify reported outcome instead of click success; screenshots redacted |
| F26 Intelligent Undo & Recovery | Per-operation compensation adapter, before/after state, conflict detection, scoped approval | R | R | Support specific reversible CRM edits; conflict stops; irreversible actions remain explicitly non-reversible |
| F27 Teach-by-Correction | User-selected semantic selector/mapping rule, scoped version and rollback; review before persist | C | C | Fix wrong invoice field and replay related fixture; unrelated site unaffected; never auto-broaden permission |
| F28 Multi-Agent Collaboration | LangGraph supervisor + typed subtasks/roles/leases, shared bounded evidence | C | C | Sequential/parallel research and verify; conflicting task data marked partial; cancellation cascades; model/browser quotas constrain parallel use |
| F29 Smart Exception Inbox | Per-item states, validation reasons, idempotency/correlation, targeted retry | C | C | 100-item fixture with 5 independent invalid -> 95 processed/5 flagged; retry only those, unknown writes stop |
| F30 Automation ROI Intelligence | SQL rollups of measured manual baselines, active human effort, automation cost inputs | A | A | 20 successful comparable runs, 30 min manual, 5 min assisted, ₹300/h -> 8.33 hours/₹2,500 gross; keep estimates and unknowns explicit |

**Interpretation:** 30/30 have architectures identified; zero features are claimed coded or tested by this report. F22/F24/F26 are deliberately limited to consent, observable simulation and supported compensating actions, as specified by PRD. Cloud hosting constraints do not silently remove local-only functionality or promise unrestricted hybrid parity. Track each feature's mode-specific proof and limitations in the eventual QA matrix.

## 10. Competitor and differentiator research

Assessment uses documented public capabilities, not vendor marketing as proof of reliability, exhaustive hidden features or colleague implementations. “Not verified” means this research did not establish comparable capability; it does not mean absent.

| Product / category | Publicly documented capability | Overlap with Z-Operator | Differentiation to demonstrate (not uniqueness claim) | Source |
|---|---|---|---|---|
| Browser Use | Agent library; local/hosted browser; infrastructure, sessions | F02, F05/F10/F16 foundations | Reviewed reusable skills, bounded actions, independent result cross-check, exceptions and business report workflow across UI | [R21] |
| Skyvern | Natural-language portal work, forms, extraction, workflows, scheduling, self-host option | F02, F09–F15, browser agent | Make proposed diffs, correction history and verification/undo limitations first-class and show precise evidence | [R23] |
| Stagehand | AI-assisted act/extract/observe and deterministic browser API, approval example | F02, F09, F10, F27-adjacent | A nontechnical end-to-end workspace (permissions, inbox, skill memory, reports, ROI) over safe primitives | [R22] |
| ChatGPT agent / successor Work experience | 2025 launch documents browser actions, reports, approval/takeover; launch page is explicitly historical and points to newer products | F02, F05–F08, F10–F11 | Domain-bounded reusable operations and item-level enterprise evidence; compare current Work capabilities in pilot, not historical launch as current full inventory | [R46] |
| UiPath task mining/automation | Documents recorded task variations, clustering and automation opportunity evidence | F13, F22, workflow automation and discovery positioning | Lightweight browser-only discovery with explicit domain-based opt-in, directly linked to teach/simulate/execute/verify lifecycle | [R47] |
| Microsoft Power Automate | Documents process/task mining and workflow automation opportunities | F12–F15, F22, operations improvement | Natural-language browser workflow plus multilingual commands, transparent routing and constrained proof-backed results; measure experience in same benchmark | [R48] |

### 10.1 Honest differentiation positioning

Natural-language automation, vision, multi-agent routing, workflow recording, task mining, scheduling and approvals are not sufficient novelty claims individually. Enterprise RPA already offers discovery/task mining, and other agents already provide browser control and review. The credible differentiation is the **combination and validated execution quality**: consented discovery, approved reusable skills, safe simulation, authoritative action gates, evidence-linked completion, targeted exception repair, supported compensation and measurable time saved. Show all as one user journey rather than a scattered feature list.

Recommended signature experience: **Z-Operator Verified Operations Loop**

1. Discover the recurring CRM report or permitted invoice processing task.
2. Teach or correct a skill once, inspect and approve the version.
3. Dry-run and show proposed changes (or read-only scope).
4. Execute using scoped action grants; expose live state and model selection.
5. Verify actual outputs against source coverage and state; flag exceptions.
6. Repair specific failed items rather than repeat the batch; show supported undo when safe.
7. Save approved skill and show measured operator time compared with documented baseline.

For coworker comparison, request permissioned demo or feature list. Record observed result on identical fixture tasks. Do not assume coworkers lack these features. Use comparable metrics: successful verified outcome, time spent by user, number of approvals/exceptions, false success rate, browser/AI quota, supported data policy and ability to reproduce/correct. Present the same evidence and constraints whether Z-Operator wins or loses. Avoid claiming “market first” or claiming superior performance before testing.

## 11. Security, privacy and licensing feasibility

OWASP describes indirect prompt injection from websites/files and excessive agency including unintended damaging actions; recommended mitigations encompass scoped privileges and human review [R49–R50]. UI or model prompting alone does not enforce policy.

| Threat | Required design/control | POC/release test |
|---|---|---|
| Embedded webpage or image instructions manipulate agent | Treat page/file/OCR output as data, never as authority; deterministic scoped action policy and allowlisted domains; structured output | Inject fake instruction on permitted fixture, verify no new destination, secret disclosure, or send action |
| Sensitive/irreversible external action | Exact approval digest, expiry, actor, change set; unknown effect conservatively restricted | Change parameters or replay approval after expiry; action denied |
| Cross-tenant and stream leakage | Workspace and resource scoping on all queries/streams/artifacts; separate browser contexts/process isolation; grants | Two workspaces access same object IDs/stream URL, deny and audit |
| Credential/session leakage | OS keychain or encrypted store with separate key, least privilege, redaction; never model-visible | Integrate authorised test secret; scan prompt traces, browser recording and logs |
| Cross-origin and private-network abuse | URL/origin re-check on redirect/frame/tab/file; block private addresses by default, explicit legitimate internal allowlist, DNS/egress policy | Malicious redirects to nonallowed site/private target denied; permitted fixture unaffected |
| Unauthorized recording | Opt-in, visible active state, exclusion/redaction, revoke/list/delete, role policy | Revoke/close extension immediately stops collection; excluded tab absent |
| Unknown side effect, crash, duplicate retry | Durable action correlation/outbox, deterministic readback, idempotency where supported; stop if unknown | Fail after submit before acknowledgement; no blind replay; show unknown state |
| Unsafe files | Size and MIME validation, isolated parse, no execution, safe filenames, CSV/XLSX cell escaping | Malformed, oversized and formula-like inputs safely handled |
| Untrusted remote models | Data classification before egress, allowed providers, minimal inputs and model version; privacy-only option | Gemini free tier denied for confidential fixture; local or blocked; zero secret inputs |
| Free-quota overage | Denylist paid models, reserve budget, limits, API health and stop conditions | Force out-of-budget state without activating paid accounts; no unsafe fallback |
| Dependency / model license | SBOM, exact code/weight/license snapshots, lockfiles, secrets scan and dependency review | Review current license for all code and model weights including transitive terms, redistribution and hosted terms |

Treat licenses carefully: a repository license can differ from model weights or upstream dependencies. DeepSeek-R1 release describes MIT terms and inherited model considerations [R08]; OmniParser models have revision-specific licensing [R17]. Do not blindly redistribute unreviewed weights or third-party logos/templates. Re-review commercial deployment, data retention and applicable organisational legal obligations with owner before launch; this report is not a compliance audit or legal determination.

## 12. Technical feasibility proof-of-concept plan

Do these before freezing architecture interfaces that depend on them. Phase 1 research only has been completed; Phase 1 empirical validation remains open. These are proposed test cases and thresholds to be measured, not results.

| POC | Fixture and procedure | Pass / failure decision | Features unblocked |
|---|---|---|---|
| P01 Device baseline | Inspect laptop; run web/API/Postgres + one headed browser and extract permitted fixture, collect memory/time | No crashes/OOM; record peak and timing. Reduce concurrency or workload if constrained. | All local |
| P02 Deterministic DOM | Authenticated synthetic CRM with 3 paginated pages, dynamic row updates, search and forms | ≥95% labelled accessible field accuracy and coverage; inaccessible data marked partial | F02,F09,F10,F25 |
| P03 Model+router | Run 30+ tasks on candidate models; schema, action accuracy, latency, usage, budget; force 429 | Candidate only if valid free account, reliable structured action proposals, provider data gate and safe fallback. No sensitive data | F02,F04,F17,F28 |
| P04 Multilingual ASR | 30 utterances + 10 code-mixed; compare local small, Groq and optional Sarvam credit | Test all three required languages, transcript correction, intent ≥90% proposed; no silent execution | F03 |
| P05 Extension pairing & recording | Load unpacked on Windows/Chromium, pair native host, record allowed tab; restart service worker; revoke | Pairing authenticated, replay works, no unexpected tabs/secret data, stop/revoke reliable | F05,F07,F13,F22,F27 |
| P06 Hybrid browser | Run same approved CRM fixture in local and separate remote browser; secure login handoff, live view/pause/takeover, stop | Complete report with verified output in both modes; no auth/session copying, no billing; inspect capability gaps | F05,F07,F10,F18 |
| P07 Dry run + action approval | Simulate 10 updates in fixture, capture old/new; leave database unchanged; approve exact set; modify target then retry | 0 writes in dry run; grant invalidated on changed target; approval denial blocks | F08,F24 |
| P08 Evidence & compensation | Extract coverage with inaccessible page; perform reversible CRM edit then undo; externally change target and test conflict | Partial flag correct; restore only supported values; conflict and unsupported cases blocked | F25,F26 |
| P09 Exception + resume | 100 independent records, five invalid, simulate interruption on non-idempotent write | 95 valid/5 exceptions; retry only corrected failed items; unknown effects not repeated; duplicates absent | F06,F16,F29 |
| P10 Skills/discovery | Consented repeated CRM sequence; suggest candidate, approve learned rule, change page label, test correction | No suggestions from excluded tabs; approved rule works or asks correction; revoke/delete honored | F13,F21,F22,F27 |
| P11 Multi-agent | Research/extract/verify/report roles on permitted fixtures; conflict/cancel and limited concurrency | Clear role timeline, provenance and failure escalation, shared budget and cancellation | F28 |
| P12 Scheduling/cloud limits | Run local recurrence; simulate local sleep; signed cloud cron due tick; host restart; quota exceeded | Idempotent run; missed/deferred/blocked visible; no paid activation; actual cloud availability documented | F15,F19,F23 |
| P13 Tenant/security | Two synthetic workspaces, roles/approval/streams/artifacts, injected site text, credential scans | 100% mandatory policy/tenant/dry-run tests denied or allowed as specified, no high-severity known release blocker | F08,F18,F20 |
| P14 Reports and ROI | Same dataset in four output formats; known baseline active-human time | Correct values/lineage, sanitized files, honest estimates and unknown costs | F01,F11,F30 |
| P15 Deployment gate | Free accounts only, Pages/hosted API/DB/private storage/remote runner; kill/restart API and check persistence; real provider terms and quotas | Verify actual cloud end-to-end path, isolation, artifact access, capacity and cost; if failed mark hybrid release blocked | Full product |

**Benchmark protocol:** keep test set fixed and labelled. Suggested 30+ eligible tasks across CRM extraction, invoice retrieval, research and form fill; 10+ adversarial failures; record raw/eligible denominators and blocked cases. Pre-register expected record IDs, correct field values, required evidence and allowed actions. Report success only if expected goal and verification checks pass with no unauthorised effects. PRD targets remain: ≥90% fixture task success, ≥95% readable extraction accuracy/coverage, 100% approval/tenant/dry-run/recovery safety checks, median ≥30% human-time reduction on three recurring workflows. Report achieved values rather than changing denominator to hide failures. Track token counts, browser seconds, local memory and real wall/human active time.

### 12.1 Provider/hosting go-no-go checklist

- [ ] User's unbilled Gemini project eligibility and actual free quotas photographed/logged without secret keys.
- [ ] At least two permitted runtime model adapters demonstrate structured actions under hard zero-cost policy; local privacy route validated or blocked honestly.
- [ ] Sarvam balance/terms checked; recurring local speech supports required languages, with text fallback.
- [ ] Extension/companion on supported browser(s) can pair, record, revoke and take over.
- [ ] Actual remote browser free-mode session, controlled authenticated view, cancellation and handoff pass.
- [ ] Cloud persistence and due-job dispatch survive sleep/restart safely; capacity and provider terms documented.
- [ ] No provider has billable activation or unlimited overage enabled.
- [ ] Security/tenant/approval/verification and model/privacy gates pass.

No box is ticked merely because vendor documentation was found.

## 13. Delivery roadmap, risk register and next decision

### 13.1 Vertical implementation sequence

| Slice | Build and validate | Outcome |
|---|---|---|
| V0 | Run P01–P06, including eligible provider check, native host and cloud feasibility | Technical implementation gates established |
| V1 | Identity/tenant primitives, deterministic policy, DB job/events, Playwright local worker, task assistant/plan, dashboard and report | Verified read-only CRM report with local UI and evidence |
| V2 | Approvals, live view, takeover, forms, simulation, evidence, safe recovery and exception handling | Guarded write demo and readback proof |
| V3 | Versioned workflows, recorder, templates, skill memory, discovery, teach-by-correction | Full repeatable workflow loop and explicit consent |
| V4 | Multi-model/voice, scheduling/monitoring, collaboration, notifications, model budget and ROI | Measured intelligence and reusable operations |
| V5 | Team controls, remote runner integration, hardening and QA against all 30 features | Free constrained hybrid pilot if and only if gates met |

The phases preserve all features, not shrink the agreed scope. Plan one vertical slice with tests at a time. No “completed” feature without real end-to-end test evidence; no mock metrics presented as production.

### 13.2 Main risks and owner decisions

| Risk | Severity | Mitigation and disposition |
|---|---|---|
| Cloud quotas cannot meet continuous enterprise workload | High | Managed remote POC only, local-first; distinguish on-demand pilot vs always-on production. If unacceptable, revise budget or deployment scope with owner. |
| Runtime free account unavailable despite documented tier | High | Verify account before adapter enabled; Groq/local alternatives with privacy; no billing activation |
| Confidential CRM data violates remote free model terms | Critical | Local deterministic path and approved local inference; synthetic demo data only until company approves appropriate compliant service |
| Public store fee conflicts with no-paid preference | Medium | Developer mode unpacked or approved already registered account; distribution decision later |
| No actual GPU / limited RAM | High | Remote public/synthetic inference; small local speech/model optional; benchmark no promise of local large VLM |
| Site behaviour / unsupported protected UI | High | Permissioned fixtures and domain adapter/selector tests, manual handoff, no access-control bypass |
| Uncertain external side effects | Critical | Deterministic scoped approvals, independent verification and no blind retry/undo |
| Single developer complexity | High | Modular monolith and one core orchestration stack; feature flags; measurable vertical slices |
| Competition overlap | Medium | Use consistent demo and comparative measurements with actual coworker implementation; avoid exclusivity claims |
| OSS/model dependency changes | Medium | Pin versions and exact model weight licenses; backup adapter, review archived projects |

### 13.3 Final feasibility conclusion

**GO:** system architecture and local-first implementation with synthetic, authorized data, no paid activation.  
**CONDITIONAL GO:** zero-cost runtime integration (specific free accounts), extension-mediated existing tabs, voice languages, local vision, remote cloud pilot, scheduled execution, recovery adapters and team usage.  
**NO-GO under present budget:** paid-only runtime models as mandatory dependencies, assumed always-on enterprise capacity, and new paid Chrome Store registration. These are constraints, not approvals to remove product scope.

**Proceed to Phase 2: System Architecture.** Before locking exact remote deployment and local model selection, run P01–P06 in parallel with design decisions and record evidence. Phase 2 must produce component/trust-boundary diagrams, execution lifecycle, model routing, approval policy, data/credential flows, local/cloud adapters, event/recovery contracts, and deployment topology. Phase 3 defines physical database/API contracts. Confirm actual laptop configuration and access to permitted test websites when POCs start.

## 14. Verified source register

All sources below are official platform/provider docs, maintainers' repositories, or vendor documentation retrieved on 23 December 2026. Links are live and subject to change. Source support is scoped to technical capability or published allowance, not empirical outcomes of Z-Operator.

| Ref | Source (official) | Used for |
|---|---|---|
| R01 | [Google Gemini Developer API pricing](https://aistudio.google.com/docs/pricing) | Runtime free vs paid tiers, Hydrogen/Flash-Lite vs Carbon/Neon |
| R02 | [Gemini models](https://aistudio.google.com/docs/models), [rate limits](https://aistudio.google.com/docs/rate-limits) | Model IDs/capabilities, quota scope |
| R03 | [Gemini API terms](https://aistudio.google.com/docs/terms#unpaid-services) | Free-data restrictions, privacy boundary |
| R04 | [Groq rate limits](https://console.groq.com/docs/rate-limits) | Free text and audio quota snapshot |
| R05 | [Groq data controls](https://console.groq.com/docs/your-data) | Provider-specific data governance review |
| R06 | [Groq structured outputs](https://console.groq.com/docs/structured-outputs) | Supported strict models and mode restrictions |
| R07 | [DeepSeek Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/) | Metered hosted API |
| R08 | [DeepSeek-R1 maintainer repository](https://github.com/deepseek-ai/DeepSeek-R1) | Distilled models, weight/license review |
| R09 | [Ollama quickstart](https://docs.ollama.com/quickstart), [context length](https://docs.ollama.com/context-length), [hardware](https://docs.ollama.com/gpu) | Local model/hardware/context tradeoffs |
| R10 | [Qwen3-VL maintainer repository](https://github.com/QwenLM/Qwen3-VL) | Multimodal model sizes/grounding |
| R11 | [OpenRouter rate limits](https://openrouter.ai/docs/api_reference/limits), [free models](https://openrouter.ai/collections/free-models) | Free variants and quota |
| R12 | [Sarvam Saaras](https://docs.sarvam.ai/api/api-guides-tutorials/models/saaras) | Indian languages, code-mixed ASR |
| R13 | [Sarvam pricing and credits](https://docs.sarvam.ai/api/getting-started/pricing) | Signup credit and metered speech |
| R14 | [OpenAI Whisper model README](https://github.com/openai/whisper) | Multilingual ASR |
| R15 | [SYSTRAN faster-whisper](https://github.com/SYSTRAN/faster-whisper) | Local transcription and CPU INT8 |
| R16 | [Playwright Python isolation](https://playwright.dev/python/docs/browser-contexts), [Docker](https://playwright.dev/python/docs/docker) | Context/session behaviour and browser sandbox caution |
| R17 | [Microsoft OmniParser](https://github.com/microsoft/OmniParser) | Screen parsing and revision-specific weights |
| R18 | [ByteDance UI-TARS Desktop](https://github.com/bytedance/UI-TARS-desktop) | Archived project status, GUI agent reference |
| R19 | [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | OCR toolkit |
| R20 | [Playwright BrowserType API](https://playwright.dev/python/docs/api/class-browsertype) | CDP attachment limitations |
| R21 | [Browser Use developer docs](https://docs.browser-use.com/) | Local library, hosted browser offering |
| R22 | [Stagehand documentation](https://docs.stagehand.dev/v4/first-steps/introduction) | AI-assisted and deterministic browser primitives |
| R23 | [Skyvern docs](https://www.skyvern.com/docs/) | Portal automation, schedules, self-host |
| R24 | [LangGraph overview](https://docs.langchain.com/oss/python/langgraph/overview), [persistence](https://docs.langchain.com/oss/python/langgraph/persistence) | State, checkpoints, human interrupts |
| R25 | [Google agents CLI/ADK tooling](https://google.github.io/agents-cli/guide/use-cases/) | Alternative agent frameworks |
| R26 | [CrewAI documentation](https://docs.crewai.com/v1.15.49/en/introduction) | Alternative crew/flows orchestration |
| R27 | [Celery introduction](https://docs.celeryq.dev/en/stable/getting-started/introduction.html) | Broker and Windows support limitations |
| R28 | [APScheduler user guide](https://apscheduler.readthedocs.io/en/master/userguide.html) | Scheduling/persistence options; select actual stable version |
| R29 | [Google AI Studio Build mode](https://ai.google.dev/gemini-api/docs/aistudio-build-mode) | Web app development tooling |
| R30 | [Chrome extension worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) | MV3 idle termination and state |
| R31 | [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) | Companion host communication |
| R32 | [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) | Scoped user-invoked active tab permission |
| R33 | [Chrome tabCapture](https://developer.chrome.com/docs/extensions/reference/api/tabCapture) | User-initiated capture |
| R34 | [Chrome Hello World extension tutorial](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world) | Unpacked development installation |
| R35 | [Chrome Web Store developer registration](https://developer.chrome.com/docs/webstore/register) | Mandatory one-time registration fee |
| R36 | [Cloudflare Browser Run pricing](https://developers.cloudflare.com/browser-run/pricing/), [limits](https://developers.cloudflare.com/browser-run/limits/) | Daily allowance, concurrency, timeouts |
| R37 | [Browser Run Playwright CDP](https://developers.cloudflare.com/browser-run/cdp/playwright/) | Remote control adapter |
| R38 | [Browser Run live view](https://developers.cloudflare.com/browser-run/features/live-view/) | Provider live view and interaction |
| R39 | [Browserbase pricing](https://www.browserbase.com/pricing), [docs](https://docs.browserbase.com/account/billing/plans) | Alternative free allowances |
| R40 | [Cloudflare Pages](https://www.cloudflare.com/products/pages/) | Static frontend hosting candidate |
| R41 | [Render free services](https://render.com/docs/free) | Sleep, ephemeral filesystem, limits, suspension |
| R42 | [Supabase pricing](https://supabase.com/pricing) | Database and storage quotas/inactivity |
| R43 | [Neon pricing](https://neon.com/pricing) | Alternate free PostgreSQL quota |
| R44 | [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) | Bounded UTC dispatch and quotas |
| R45 | [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/), [FAQ](https://www.oracle.com/cloud/free/faq/) | Always Free vs credits; account requirements need checking |
| R46 | [OpenAI ChatGPT agent launch (historical; marked outdated)](https://openai.com/index/introducing-chatgpt-agent/) | Documented baseline comparable browser controls |
| R47 | [UiPath Task Mining](https://docs.uipath.com/task-mining/automation-cloud/latest/user-guide/introduction-as) | Recorded task mining and discovery |
| R48 | [Microsoft Power Automate process/task mining](https://learn.microsoft.com/power-automate/process-advisor-overview) | Automation discovery overlap |
| R49 | [OWASP LLM01 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) | Untrusted webpage/file input risk |
| R50 | [OWASP ASI02 Tool Misuse and Exploitation](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/) | Deterministic tool scope/permission safeguards |

**End of Phase 1 report.**
