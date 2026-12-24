# Z-Operator — P01–P15 Empirical Feasibility Readiness Matrix & Fixture Plan

**Company:** z3Connect  
**Milestone:** B0 — Backend Readiness & Contract Baseline  
**Source Authority:** Document 02 §12 (`P01–P15`), Document 09 §3, Document 13 §4  
**Date:** 24 December 2026  
**Status:** All 15 POCs are **planned / unexecuted** in B0. Zero empirical pass results are claimed.

---

## 1. P01–P15 Readiness Matrix

| POC | Scope & Target Gate | Current Readiness | Prerequisites / Blockers | Earliest Execution Stage |
|---|---|---|---|---|
| **P01** | Device baseline (4-core / 7.73 GB RAM / `E:\` storage; web + FastAPI + PG + 1 headed Chromium) | **Partially inventoried** (hardware specs captured in `preflight.md`; workload benchmark not run) | Native PostgreSQL 16+ on `E:\`, B1/B2 local API, R1 Playwright | **B1 / R0–R1** |
| **P02** | Deterministic DOM extraction on 3-page authenticated synthetic CRM (≥95% accuracy & coverage) | **Not run** | Synthetic CRM fixture (`fixtures/synthetic-crm`), B2 kernel, R1 Playwright | **B2 + R1** |
| **P03** | Multi-model router & structured outputs (30+ tasks, 429 fallback, zero-cost & privacy gate) | **Deterministic synthetic planner & router verified (36/36); live LLM understanding gate blocked** | B3 LangGraph planner + router + effective preferences + policy privacy precedence + atomic crash-safe quotas verified `36/36` across diverse task shapes using explicitly enabled synthetic test adapters (`ZO_ALLOW_SYNTHETIC_ADAPTERS=true`, `usage_events.measured=false`). **Distinct from real LLM understanding:** normal HTTP mode (`ZO_ALLOW_SYNTHETIC_ADAPTERS=false`) blocks synthetic responses and live Gemini/Groq/Ollama weights remain gated until separately approved. | **B3 (deterministic harness done) / Live LLM gate blocked** |
| **P04** | Multilingual ASR (30 utterances + 10 code-mixed Tamil/Hindi/English; ≥90% intent after review) | **Live speech quality evaluation BLOCKED; backend pipeline & non-fabrication verified on explicit text fixtures only** | B3 voice pipeline (consent/expiry revalidation, audio artifact kind/`audio/*`/SHA-256/ownership validation, zero fabricated fallback on invalid/empty audio, confirmed/deleted protection, audio blob erasure) is verified on explicitly marked synthetic fixtures (`synthetic_fixture: true`) only. **Zero real multilingual speech accuracy is claimed**; live ASR evaluation remains blocked until eligible local Whisper weights or approved free ASR is enabled. | **Blocked (live ASR required)** |
| **P05** | MV3 unpacked Chromium extension pairing, active-tab recording, SW restart & revoke | **Not run** (Chrome `159.0` & Edge `159.0` installed locally) | B4 device pairing endpoints + R2 MV3 extension & native companion host | **R2** |
| **P06** | Hybrid browser parity (local vs isolated remote session, live view, pause, takeover, stop) | **Blocked (external gate)** | R1 local + R4 remote browser adapter + verified zero-cost Cloudflare Browser Run / alternative account | **R4** |
| **P07** | Dry-run zero writes (10 updates) + exact approval digest / stale-target invalidation | **Backend synthetic-fixture verified (10/10); live R1 browser runner gated** | B4 `POST /simulations` (`external_writes=0`), deterministic policy engine, separate approver enforcement (`403 SEPARATE_APPROVER_REQUIRED`), exact canonical digest (`409 APPROVAL_DIGEST_MISMATCH`), single-use `action_grants` consumption (`409 GRANT_ALREADY_USED`), and revoked approver check (`403 AUTHORIZATION_REVOKED`) verified on real PostgreSQL 16.8. Actual live Playwright browser dispatch remains gated to **R1**. | **B4 (backend done) / R1 (browser)** |
| **P08** | Evidence coverage with inaccessible page + reversible edit undo + external conflict block | **Backend synthetic-fixture verified; live R3 browser runner gated** | B4 append-only `change_receipts` (`GET /changes` v1.1 + `GET /runs/{id}/changes`), recovery preview + new compensation run (`parent_run_id` preserving immutable history), external conflict block (`409 EXTERNAL_CONFLICT`), and non-reversible block (`409 RECOVERY_UNSUPPORTED`) verified on real PostgreSQL 16.8. Live browser recovery execution remains gated to **R3**. | **B4 (backend done) / R3 (browser)** |
| **P09** | 100-item batch (95 valid / 5 invalid) + interrupted non-idempotent write (no duplicates / no unknown-effect retry) | **Backend synthetic-fixture verified (100 items); live R3 browser runner gated** | B4 100-item batch (`95` valid, `5` invalid) + interrupted `effect='unknown'` attempt verified on real PostgreSQL 16.8: blind retry blocked (`409 UNKNOWN_EFFECT_BLOCKED`), `retry` omitted from `allowed_operations` until reconciled, safe reconciliation closes without duplicate writes, and 5 invalid items triaged (`correct`/`skip`). Live browser batch execution remains gated to **R3**. | **B4 (backend done) / R3 (browser)** |
| **P10** | Opt-in discovery sequence, approved skill version, changed-label teach-by-correction & revoke/delete | **Backend synthetic-fixture verified; native R2 MV3 capture gated** | B5 consented discovery (3 deterministic signals -> candidate -> draft-only accept/dismiss, withdrawal blocks intake `403`), teach-by-correction (one-time vs reusable separation, withdrawal `409`), tested-only skill approval (exact digest, immutable once approved, `run_skill_uses` pinning, disable blocks use `409`), and sanitized recording conversion/exclusion verified on real PostgreSQL 16.8. Native MV3 event capture remains gated to **R2**. | **B5 (backend done) / R2 (MV3 capture)** |
| **P11** | Multi-agent specialist roles (research/extract/verify/report), conflict escalation & parent cancellation | **Not run** | B6 supervisor/subtasks + shared quota reservation | **B6** |
| **P12** | Schedules/goals recurrence, local sleep/restart, DST, duplicate trigger & quota block | **Not run** | B6 durable scheduler + optional signed cloud cron tick (conditional) | **B6** |
| **P13** | Two-tenant isolation (DB RLS, API, WS streams, artifacts), role separation, prompt-injection & secret scan | **Not run** | B1 real PostgreSQL RLS (`zo_api` non-superuser) + B4/B7 full route coverage | **B1 (foundation) → B7 / Q3 (full)** |
| **P14** | 4-format report export (XLSX/CSV/PDF/JSON) parser validation + formula escaping + ROI golden test (8.33 h / ₹2,500) | **Not run** | B2 report generator + B7 ROI baseline/snapshot aggregation | **B2 / B7** |
| **P15** | Free cloud pilot gate (hosted API + Postgres + private artifacts + remote browser + restart/restore, zero billing) | **Blocked (external gate)** | Owner-verified free accounts (Render/Supabase/Cloudflare) with no billing activation + R4 + Q4 | **D2 (conditional)** |

---

## 2. Planned Local Synthetic Fixture Suite (`fixtures/`, Created in B2–B5)

All backend and runner tests will run strictly against isolated local synthetic fixtures — **never** against real customer CRMs, employer portals, or personal browser profiles:

| Fixture Directory | Purpose | Target Milestones & POCs |
|---|---|---|
| `fixtures/synthetic-crm/` | Authenticated 3-page paginated "Northstar CRM" (`crm.example.test` / local loopback test server) with pending enquiries, 1 inaccessible page scenario, reversible lead status edits, external-edit conflict trigger, and non-reversible action stub | B2, B4, R1, R3 (`P02`, `P07`, `P08`) |
| `fixtures/invoice-portal/` | 100-item controlled batch (95 valid / 5 invalid inputs), dynamic invoice status transitions (10 pending → 0 paid) for finite goal monitoring, and changed field labels for teach-by-correction | B4, B5, B6 (`P09`, `P10`, `P12`) |
| `fixtures/test-forms/` | Multi-widget intake form with mandatory/optional fields, validation rules, and separate submit action requiring human approval | B4, R1 (`P02`, `P07`) |
| `fixtures/pagination/` | Dynamic pagination, duplicate row keys, missing fields, and rate-limit (`429`) simulation | B2, R1 (`P02`, `P14`) |
| `fixtures/adversarial-pages/` | Prompt-injection DOM text/hidden elements, cross-origin redirects, private-network/metadata SSRF redirect traps, formula-injection cells (`=CMD(...)`, `+1+1`), and synthetic secret canaries | B4, R1, Q3 (`P13`) |
