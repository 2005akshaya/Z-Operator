# Z-Operator — Deployment, Operations & Handoff
**Phase 10 | z3Connect | 23 December 2026 | v1.0 | Proposed deployment, not deployed**

## 1. Release decision

Local development and verified local pilot come first; hosted hybrid pilot is conditional. Keep all 30 features in product scope and clearly flag unverified or unavailable capabilities. True full product release requires document 13 Q4, all PRD acceptance tests and both local/cloud execution validated. Never describe a web deployment with simulated remote runner as a complete hybrid system. No paid resources, paid API failover, billing enablement, paid extension publisher account or always-on SLA commitment without a new user decision. User's actual hardware and provider accounts must be checked first. Local service only operates while machine and required runner are on; schedules and monitoring must report deferred/missed states.

~~~mermaid
flowchart TB
 subgraph Local[Local Windows developer or pilot machine]
  U[Web UI] --> A[FastAPI loopback / same-origin]
  A --> P[(PostgreSQL)]
  A --> W[Worker and scheduler]
  W --> R[Local Playwright companion]
  E[Unpacked MV3 extension] --> R
  R --> S[Approved browser session / synthetic site]
  A --> F[Private artifact store]
 end
 subgraph Hosted[Conditional hosted pilot]
  H[Same-origin HTTPS UI + API] --> HP[(Hosted Postgres)]
  H --> HA[Private artifact storage]
  H --> HW[Bounded worker / signed scheduler tick]
  HW --> CB[Eligible isolated cloud browser]
 end
 R -. Explicit authenticated device link only .-> H
 H -. No implicit credential or profile transfer .-> R
~~~

Local and hosted configurations must remain independent unless the user explicitly pairs the trusted local runner with hosted control plane. UI displays actual control, browser and model modes. No invisible changes of origin, data destination or browser session.

## 2. Deployment milestones

| Gate | Deliverable | Release gate |
|---|---|---|
| D0 — readiness | Q tracker, versions, hardware, available disk/RAM, account/permission review, dependency/license inventory, private repo access, secrets/keys and backup plan | no critical/high issue; local profile and selected release commit known; cloud optional not assumed |
| D1 — local release | repeatable Windows setup, pinned Python/Node/PG and browser, private storage, migrations, seed, services, extension and companion install/revoke; smoke tests | reproducible from clean checkout, one browser verified CRM report, guarded fixture write, recovery, extension and real HTTP mode |
| D2 — conditional cloud pilot | verified eligible free app/DB/private artifacts plus isolated remote adapter, trusted TLS, origin and auth, signed due tick, cap quotas | actual P06/P12/P15, two separate browser sessions, persistence/restart, permission and cost proof; no paid overage path |
| D3 — operations/handoff | maintenance/rollback, backup/restore, monitoring and incident runbooks, final traceability, demo package and owner signoff | no fake claims, documented blocked functions; full hybrid only with every required gate, otherwise approved restricted pilot or no release |

## 3. Local Windows setup and runbook

Commands below are proposed packaging targets, not claims scripts exist. Antigravity must supply verified commands against actual repository and operating system; don't run unknown scripts or install privileged software without review. Prefer Python 3.12 venv and pinned Node/package manager version; use existing compatible PostgreSQL or optional local Docker if available. P01 resource baseline: first run one browser and one worker, measure RAM/CPU/disk; reduce concurrency if needed. No GPU requirement for deterministic tasks, optional local inference only if model and hardware benchmark pass.

| Step | Requirements |
|---|---|
| 1. Clone/review | owner-approved restricted repo; verify branch/commit and lockfiles; no secrets or real state in git |
| 2. Tools | check Python, Node/npm, PostgreSQL/psql, Chrome/Edge, git, optional Docker. Document compatible versions and missing prerequisites |
| 3. Local env | create ignored .env from names-only .env.example; random session/key material, local DB non-owner app role, local artifact path, loopback API, optional eligible provider key in protected backend store |
| 4. Database | create development/test DBs and least-privilege roles; Alembic upgrade reviewed revision, check 90 tables/RLS/constraints, seed synthetic workspace only |
| 5. Backend | start API, worker and scheduler under ordinary user; protect readiness endpoint; run health and contract smoke |
| 6. Browser runtime | install pinned Playwright Chromium after approval, isolated profile path; install per-user native host and unpacked MV3; pair/revoke and confirm actual allowed origin |
| 7. Web | npm ci from lockfile, lint/test/build, HTTP mode via trusted same-origin dev proxy or compiled assets; fixture preview separate |
| 8. Demo | run local fixture CRM report, verify Excel values and counts, live events/history/approval/recovery; record evidence |
| 9. Shutdown | stop scheduler, drain leases, cancel/reconcile in-flight effects, close browser, unpair if needed; encrypted backup then stop DB |

Illustrative PowerShell checks (no side effects beyond reading installed versions):
~~~powershell
git --version
python --version
node --version
npm --version
psql --version
git status --short
~~~

Implementation must supply actual repository start/stop, migrate, seed, check and extension install/uninstall commands. Do not invent paths or direct user to execute nonexistent scripts. Record clean-machine smoke results. Keep .env, credentials, DB and browser auth state, private artifacts and native journals outside version control; use .gitignore and secret scan. Back up keys separately; lost key can make encryption-protected data unrecoverable.

## 4. Conditional free cloud design

The feasibility document is a point-in-time research snapshot. Free tiers can change, require eligibility or have unavailable region/account, idle sleep and execution restrictions; verify before activation. No signup, billing, deploy or cloud upload is authorized by this document. Avoid paid plans and services that cannot hard-cap charges. Cloud paths process synthetic/public data until approved by company.

| Component | Proposed candidate / fallback | Gate |
|---|---|---|
| Web + API | same-origin static assets from FastAPI on eligible free HTTPS web host (Render candidate); Cloudflare Pages optional only if trusted auth/origins supported | exact origin, TLS, secure cookie/CSRF, WS reconnect, no reliance on long-running in-process work |
| DB | eligible Supabase free Postgres project, protected least-privilege DB role + TLS | actual schema/RLS migration, backups, connection limits, retention, persistence; pause handled |
| Private artifacts | eligible private object store with bounded authorized signed downloads or limited DB-backed fixture artifacts if tested | no local ephemeral filesystem persistence; enforce size, access, retention, no public buckets |
| Browser cloud | Cloudflare Browser Run eligible free account as limited managed browser experiment; alternative user-controlled remote runner only if actually available at no cost | test exact adapter/API capability; no assumption of raw CDP, persistent login, takeover or unrestricted egress; hard runtime budgets |
| Scheduler/worker | durable PG job queue + bounded signed hosted tick or eligible isolated worker; local runner when specifically authorized, not equivalent to cloud browser | actual due-dispatch/restart/deferred semantics; no assumption of always-on free process |
| Model/voice | eligible Gemini/Groq/optional Sarvam/local model adapters from B3 | actual free account, privacy scope, per-route reserve and deny paid overage, text fallback |
| Extension | unpacked Chromium for verified pilot; separately approved distribution | native host, extension ID allowlist, revocation and update handling |

Documented limits checked in research: free-host sleep and ephemeral filesystem (Render), possible inactive project pausing (Supabase), finite browser time/concurrency in free browser service (Cloudflare). Do not promise exact current quotas from a written snapshot; reverify official terms and actual account limits before enabling and save redacted screenshots. A hosted HTTP API alone does not create cloud execution. Local+web hosted control plane with paired local runner is a distinct mode. If host cannot provide trustworthy same-origin TLS and protected storage, keep local-only. If actual free remote provider cannot implement required gated browser actions/view/takeover, mark R4/P06/P15 blocked and present decision rather than secretly downgrade scope.

References for activating only after verification:
- Render free instances: https://render.com/docs/free
- Supabase platform going into production: https://supabase.com/docs/guides/platform/going-into-prod
- Cloudflare Browser Run limits: https://developers.cloudflare.com/browser-rendering/limits/
- Cloudflare Browser Run pricing: https://developers.cloudflare.com/browser-rendering/pricing/
- Playwright protected auth state: https://playwright.dev/docs/auth
- Antigravity product documentation: https://antigravity.google/docs
- Document 02 model/voice/provider source register and 03 deployment architecture. Verify current URLs, plan eligibility and terms at actual deployment.

## 5. Operations

| Event | Operator action |
|---|---|
| Health failure | readiness reports dependencies safely; allow only valid new jobs; block if policy/DB unavailable; do not expose private config |
| Quota/capacity | atomic cost reservation and settlement; bounded retries, mark blocked/deferred, notify; no billing or unapproved model/plane swap |
| Crash/restart | re-establish lease/fence/epoch; replay durable event/outbox; reconcile unknown browser attempts before resuming. Never blindly replay submission |
| Local device offline | show offline, expire leases, defer/mark missed schedules by policy, revoke grants. Re-pair if necessary, no automatic cloud upload |
| Credential compromise | stop run, revoke device and sessions/tokens/grants, rotate key in approved vault, close associated browser sessions, review redacted audit and notify authorized owner |
| Unauthorized site or injection | deny action, stop affected workflow and preserve minimal safe evidence; review policy/security finding |
| Artifact storage full | reject new item safely, visible capacity/partial state; apply approved retention only, don't delete audit evidence blindly |
| DB backup/restore | encrypted backup and restore rehearsal on isolated DB, least-privilege operator, version match, checksum and test; rotate any exposed key, ensure restored leases cannot duplicate external effects |
| Release rollback | stop intake, drain/stop and reconcile sessions, record commit and migration revision; roll back compatible app, forward-fix schema or authorized restore with tested procedure; no automatic down migration that destroys data |
| Extension update | validate manifest, native host protocol version and pairing; block incompatible version; revoke/update safely; retain only minimal protected data |

Monitor redacted correlation IDs, API readiness/error rate, queue age, leases, event lag, run/verification statuses, quotas, browser caps and disk. No secrets, raw DOM, recording or sensitive user prompts in telemetry. Alert via in-app; external delivery only if actually configured and validated. Backups private/encrypted, retention and deletion explicit, restoration tested; never restore production into public test environment. No final uptime claim until measured. Keep manual start/stop and incident instructions beginner-readable.

## 6. Release and handoff package

Deliver:
- Repository source/commit(s), pinned lockfiles, repeatable local setup and actual install/run/stop/uninstall commands; docs 01–14 and reviewed change log.
- Alembic migrations, real OpenAPI snapshot/TS contracts, 90-table and 203-route (197 v1.0 + 6 v1.1) reconciliation, API and protocol test evidence.
- 49-screen / 30-feature / 23-mockup reference status, browser compatibility and real rendered images; frontend and actual backend completion separately.
- Q4 report, F01–F30 and SYS-01–12, P01–P15 evidence, actual test counts and failed/blocked cases; model/voice benchmark and account eligibility report.
- Synthetic fixture dataset and demo script: account/workspace, ask CRM report, clarify, preview, run, live view, verify, export, history, safe write with approval and recovery, reusable workflow, selected differentiators, team access. Demonstrate only working operations.
- User manual, admin guide, extension pairing/revoke, model/cloud settings, security/privacy, backup/restore, rollback and incident runbook; company review before real business data.
- Actual cloud endpoint if deployment authorized and verified, or clearly state local-only; actual supported capabilities/limitations, costs 0 verified for tested period only. Never invent deployed URL or uptime.
- Owner approves release, partial pilot or further remediation explicitly.

## 7. Copy-ready Antigravity prompt — deployment phase

> Read documents 01–14 and actual repository/QA evidence. Plan only the next approved D0–D3 stage of document 14. Begin by checking actual Windows environment and release commit, local scripts and dependencies, Q gate results, permission scope, provider eligibility, strict free budget and blocked features. Submit exact plan and ask before installs, hosting activation, cloud upload or external network exposure. Implement local-first reproducible packaging, secure environment and migration, run clean setup and synthetic E2E smoke. Cloud is a separate conditional stage; no billing activation, paid fallback, public secrets, fake endpoints or assumptions of always-on scheduling. Prove persistence, independent local/cloud browser sessions, authentication, quotas and recovery. If infeasible, stop and report why; don't call full product finished. Deliver actual commands, test logs, backup/restore and operations runbooks, exact feature status and known limitations, then request owner release review.

**Status:** design and implementation instructions, not a running hosted or local system. No deployment, account creation, payment, script execution or installation was performed.
