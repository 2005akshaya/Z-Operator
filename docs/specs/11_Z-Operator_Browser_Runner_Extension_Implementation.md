# Z-Operator — Browser Runtime & Extension Implementation
**Phase 7 | z3Connect | 23 December 2026 | v1.0 | Planned, not implemented**

## 1. Scope and non-negotiable boundaries

Implement the actual engine behind F05–F10, F13, F16, F18, F22, F24–F29 and supporting workflows. Documents 01–05, `docs/05_v1.1_API_Contract_Amendments.md`, and 09–10 are normative; 06–08 define UI, not the browser trust boundary. The web MV3 extension UI scaffold (`X01–X05` in `src/features/extension/ExtensionPreviewPage.tsx`) is completed and strictly gated to fixture preview mode; integrate reviewed assets into `apps/extension` during R2. Do not build a second web app. Every milestone requires a reproducible test report and approval to continue. Local-first, zero mandatory paid services. Cloud optional and independently enabled after P06/P15. Never default to attaching a personal browser's default profile; no stealth, CAPTCHA bypass, unauthorized login, credential scraping or unrestricted browser proxy.

| Plane | Implementation | Isolation/identity |
|---|---|---|
| Local browser engine | Python async Playwright, dedicated profile/context for each authorized workspace/session | localhost/native companion, protected per-session storage; no profile export |
| Existing tab | Chromium MV3 service worker + content script limited to explicitly authorized tab/origin/frame | activeTab or incremental optional host permission; current user consent; permission revoked on tab/origin change |
| Native companion | Local process, registered native messaging host, OS keyring, scoped authenticated runner client | extension ID allowlist + device proof + workspace-scoped token; no shell bridge |
| Cloud runner | Isolated eligible browser provider adapter or user-operated worker on approved infrastructure | separate identity, separate browser authentication, ephemeral context, allowlisted egress, encrypted private artifacts |
| Control plane | FastAPI + PostgreSQL queue/leases/outbox | deterministic action grant and authorization only; AI cannot control browser directly |

~~~mermaid
flowchart LR
  UI[Web UI / Extension UI] --> API[FastAPI auth / policy gateway]
  API --> PG[(PostgreSQL queue and event ledger)]
  PG --> W[Orchestrator / worker]
  W --> G[Typed authorization and preflight]
  G --> L[Local companion]
  L --> B[Dedicated Playwright context]
  L --> SW[MV3 service worker]
  SW --> CS[Scoped content script]
  CS --> T[Consented active tab]
  G --> C[Optional isolated cloud runner]
  B --> V[Independent effect verification]
  T --> V
  C --> V
  V --> PG
  PG --> UI
~~~

No private page content crosses execution planes by default. Remote login uses an explicitly supported interactive session; otherwise mark authentication-required and stop. Never transfer user cookies, bearer tokens, login autofill data or local session state to cloud. Screenshots are time-limited, redacted and access-controlled; disable capture wherever sensitive inputs cannot be masked. Live-view streaming and takeover require a tested adapter capability, not a UI placeholder.

## 2. Project components and interfaces

| Proposed module | Responsibility |
|---|---|
| backend/z_operator/runner/ | action grant service, session state, device exchange, transport, protocol data, reconciliation |
| companion/ | local runner entry, native JSON framing, device signing, secure key store, protected durable attempt journal, install/uninstall helpers |
| companion/adapters/playwright/ | browser context management, accessibility/DOM scan, selectors, bounded typed actions, verification, redaction |
| apps/extension/ | manifest.json, background service worker, isolated content script, popup/side panel, permissions, secure native bridge |
| packages/shared-contracts/ | versioned generated envelope schemas, ActionKind/ActionProposal/ActionGrant/BrowserObservation/RunnerResult |
| fixtures/browser_sites/ | local synthetic CRM, paginated enquiries, forms, changed selectors, deceptive DOM, fake sensitive inputs and failure modes |
| tests/runner/, tests/extension/ | unit, protocol, local-browser, manifest and restart tests |

Pin dependencies and browser binaries; no privileged/global installer without approval. Reject schema drift against document 05 section 6. Retrieve exact wire types from document 05, not names used in frontend fixtures.

## 3. Protocol and effect safety

Document 05 §6.3 RunnerEnvelope: v, message_id, seq, workspace_id, device_id, session_id, run_id, job_id, fence, control_epoch, correlation_id, sent_at, type, payload. Wire sequence/revision/fence/epoch decimal strings; UTC timestamps; closed typed payloads. Envelope identity is checked against authenticated channel and current DB relation, not trusted. Monotonic device/direction sequences persisted across reconnect; same ID/seq/digest dedupe; differing digest reject; gap replay from durable sequence; exhausted retention requires reconcile and re-pair. ACK is durable receipt, not website effect. Native framing and remote transport have independent size/origin/auth constraints.

| Family | Exact message types (document 05) | Required proof |
|---|---|---|
| Connection | hello, welcome, heartbeat, heartbeat_ack | pair challenge proof, version negotiation, heartbeat validity |
| Lease | lease.assigned, lease.renew, lease.revoke | owned fence, expiry, current grant |
| Session | session.open, session.ready, tab.attach, session.close | allowed sites, origin, active tab/frame permission, cleanup |
| Observation | observe.request, observe.result | sanitized bounded read with revision |
| Action | action.dispatch, action.preflight, action.result | canonical digest, exact authorization, consumed grant, attempt receipt |
| Control | control.stop, control.stopped, control.resume | monotonic control epoch, no concurrent human/agent actions |
| Capture | capture.frame | scoped artifact, expiry, masking |
| Learning | recording.event, discovery.signal | separate current consent, typed events, no keylogging |
| Vault | vault.enrolled | metadata only; scoped key reference |
| Transport | ack, error | generic safe codes, no recursive ACK |

~~~mermaid
sequenceDiagram
 participant A as Authorizer
 participant J as Local journal
 participant R as Runner
 participant S as Synthetic site
 A->>R: action.dispatch (grant, attempt)
 R->>A: action.preflight (digest + fresh revision)
 A->>A: consume grant + commit dispatched state atomically
 A-->>R: accepted ACK
 R->>J: fsync attempt receipt before effect
 R->>S: execute one typed allowed action
 R->>S: observe independently
 R->>J: persist effect evidence or unknown
 R->>A: action.result
 A-->>R: durable receipt ACK
 Note over A,S: Loss after dispatch => unknown until reconciliation; no blind retry
~~~

Use proposed heartbeat 15 seconds, expiry 45 seconds, grant at most 15 seconds or shorter than lease/approval/deadline; measured/tunable within policy. A local attempt journal cannot guarantee exactly-once external site effects; an incomplete receipt is never a safe automatic retry. Re-observe and verify outside the previous action. No write during dry-run, including form submit or unknown-effect navigation. Do not pass raw model-supplied JavaScript, requests, arbitrary selectors that bypass visibility/origin limits, or shell commands. Handle redirects, DNS rebinding, frames, downloads, private network and metadata destinations by refusing unauthorized access. An explicit loopback fixture allowlist is test-only. Form mapping uses user-defined placeholders and secret references; secret resolution and fill only inside trusted authorized runner, never through the model or content logs.

## 4. Milestones

| Stage | Deliverables | Acceptance / release gate |
|---|---|---|
| R0 — Protocol/preflight | OS/browser/CPU/RAM inventory; typed schemas, transport mocks, fixture site, state journal; local device pairing and expiration design | P01 recorded; wire golden vectors and auth/sequence/fence tests; explicit permission review; no real browser operations |
| R1 — Local engine | Install pinned browser on approval; isolated Playwright session, actions/observations, DOM and extraction adapter, bounded scrolling, screenshots; read-only then controlled synthetic writes | P02 ≥95% readable field extraction; unauthorized navigation blocked; dry-run 0 writes; P07 test; protected storage, cleanup, no external live writes |
| R2 — MV3/native | Manifest, service worker, native host install/uninstall, popup status/pair, visible attach instruction, thin UI connector, consent-based recording and discovery | P05 local unpacked Chromium pairing, revocation, worker restart; permission limited; P10 opt-in, no secret capture; negative hostile content-message test |
| R3 — Control/recovery | stop, pause, cancel, takeover, reobserve/handback, lost ACK/result or crash handling, independent verification, effect reconciliation and local recovery | P08 partial/conflict, P09 batch items, stale fence/epoch and unknown effect never retry; P05 recovery; real UI WS event capture |
| R4 — Hybrid pilot | gated provider adapter, authenticated ephemeral remote session, capability discovery, quotas, local-vs-cloud routing and auth handoff | P06 two independent sessions and tested capabilities; P15 no-cost persistence/restart; do not mark cloud or takeover supported if provider/account cannot supply them |

Local installation checklist: check Chrome/Edge and Python; inspect extension manifest, choose unpacked directory via browser developer extension panel; confirm extension ID and register exact per-user native host manifest with OS-specific path/registry; pair with short-lived one-use challenge; verify displayed workspace/device/origin; run synthetic read-only task; verify revoke and uninstall. Document actual commands only once implemented for the user's Windows environment and each additionally supported OS. Never instruct broad browser data permission purely for convenience. Service worker can be suspended; restore minimal state via protected companion/server, not in-memory assumptions. Browser may refuse restricted pages; report unsupported instead of bypass.

## 5. Review evidence

For every stage deliver changed files, exact environment/dependency versions, test commands/output, redacted screenshots or trace references, protocol compatibility, positive/negative cases, resource usage, actual supported capabilities and blocked items. Record no live credential contents or real company data. Update traceability and docs 09, 12, 13 without modifying baseline contracts silently. Any broader site permissions, cloud account usage or live external write requires explicit user review.

## 6. Copy-ready Antigravity prompt — Phase 7

> Read documents 01–05 and 09–14, and existing source. Implement only the next explicitly approved runner milestone R0–R4 from this document. First inspect repository status, host OS, browser and resource availability, dependencies and B-stage prerequisites. Submit an implementation plan with exact files, fixture scenarios, capability/permission scope, test commands, and unresolved issues. Do not implement before approval. Preserve exact document 05 wire contracts and tenant isolation; no raw browser/OS execution via AI, no global permissions, no protected data in model/logs, no browser profile transfer, dry-run zero writes. Use authorized isolated synthetic fixtures first. Implement one stage, run real tests, expose failures and blocked providers honestly, update traceability and stop for approval. Do not rewrite AI Studio web frontend or push/deploy without approval.

## 7. Reference register

- Chrome native messaging: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
- Chrome activeTab: https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- Chrome MV3 lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle/
- Playwright authentication/state security: https://playwright.dev/docs/auth
- Cloudflare Browser Run limits (conditional, recheck account): https://developers.cloudflare.com/browser-rendering/limits/
- Source baseline: documents 02, 03, 04 and 05. Provider and browser versions, limits and permitted usage checked during implementation before enabling. No runtime code, native host or extension installed by this document.
