# Z-Operator — Shared Repository Rules (`AGENTS.md`)

**Company:** z3Connect  
**Product:** Z-Operator — Autonomous browser automation platform  
**Current Verified Baseline:** Frontend Milestones 1–5 + Hardening committed on `main` @ `dfe6338` (49 screen groups, 71 mounted routes, 30 feature mappings, 61/61 passing Vitest tests, Playwright responsive/a11y/E2E passing).

---

## 1. Authoritative Specifications

Read and follow these specifications in priority order before proposing or writing code:

1. `docs/specs/01_Z-Operator_PRD_03d9602c.md` — Product scope (F01–F30, SYS01–SYS12), acceptance criteria, free-only policy.
2. `docs/specs/02_Z-Operator_Technical_Feasibility_1e47ccb7.md` — Approved stack, hardware constraints, P01–P15 feasibility gates.
3. `docs/specs/03_Z-Operator_System_Architecture_a6437c85.md` — Trust boundaries, run state machine, ADRs 01–12.
4. `docs/specs/04_Z-Operator_Database_Schema_a75a48b0.md` — 90 PostgreSQL tables, composite FKs, v1.1 indexes, RBAC & FORCE RLS.
5. `docs/specs/05_Z-Operator_API_Contracts_b77d164c.md` + `docs/05_v1.1_API_Contract_Amendments.md` — Normative 203 REST endpoints (197 v1.0 + 6 v1.1), WebSocket `/ws/events` & `/ws/runner`, RunnerEnvelope protocol, RFC 9457 Problem errors.
6. `docs/specs/06_Z-Operator_UI_UX_Specification_dea30e14.md` & `07_Z-Operator_Frontend_Development_Prompt_145ecdfb.md` & `08_Z-Operator_High_Fidelity_Mockups_f65dab13.pdf` — UI design system and 49 screen groups.
7. `docs/specs/09`–`14` — Backend Roadmap (B0–B7), Master Prompt, Browser Runtime/Extension (R0–R4), Integration (I0–I4), QA/Security (Q0–Q4), Deployment (D0–D3).
8. `docs/decisions/` — B0 preflight, contract gap register, 90-table/203-endpoint inventory, and P01–P15 readiness matrix.

Never silently invent endpoints, tables, or contract changes. Any contract modification requires a versioned amendment and explicit owner approval.

---

## 2. Repository Ownership & Layout

- **Frontend (root: `src/`, `index.html`, `package.json`, `e2e/`):** Accepted baseline at `dfe6338`. Do **not** redesign, regenerate, or break existing routes, screens, or the 61 passing tests. Keep frontend changes scoped strictly to approved integration/hardening fixes.
- **Backend (`backend/`):** Python 3.12 + FastAPI + Pydantic + SQLAlchemy 2.x + psycopg + Alembic + PostgreSQL 16+ + LangGraph. Never replace FastAPI with a Node domain backend.
- **Fixtures (`fixtures/`):** Isolated synthetic test sites and deterministic datasets only. Never use real customer data, employer CRMs, or personal browser profiles.
- **Docs (`docs/specs/`, `docs/decisions/`):** Never place internal specifications under `public/`.

---

## 3. Non-Negotiable Security, Privacy & Cost Rules

1. **Tenant Isolation & RLS:** Every tenant table uses composite PK `(workspace_id, id)` with `ENABLE` + `FORCE ROW LEVEL SECURITY`. Runtime DB roles (`zo_api`, `zo_worker`) must never hold `SUPERUSER` or `BYPASSRLS`.
2. **RBAC Separation:** Backend authorization is final. `owner`/`admin` alone never implies operator execution or approver decisions. Creation/recovery capabilities (`report.create`, `recovery.request`) never implicitly grant unrelated read access.
3. **CSRF & Session Safety:** `HttpOnly` SameSite cookies; read-only `GET /api/v1/auth/session` with `Cache-Control: no-store` and strict `Origin`/`Sec-Fetch-Site` validation; mandatory `X-CSRF-Token` on `POST /api/v1/auth/renew` and all state-mutating endpoints. Never store bearer tokens or secrets in `localStorage` or `VITE_*` variables.
4. **Action Safety:** Untrusted page/DOM/file/model text never grants authority. Dry-run performs zero external writes; replay is read-only; unknown external effects block blind retry; sensitive writes require exact canonical-digest human approval.
5. **Zero Paid Spend:** `free_only = true` is immutable. Never enable paid APIs, paid fallback models, billing accounts, or unapproved cloud deployments.
6. **Secret Hygiene:** Never commit `.env`, credentials, API keys, browser auth state, DB dumps, or generated `dist/` artifacts.

---

## 4. Gated Milestone Workflow

- Implement **only** the explicitly approved milestone (`B0`, `B1`, …, `B7`, `R0`–`R4`, `I0`–`I4`, `Q0`–`Q4`, `D0`–`D3`) on a dedicated feature branch.
- Report only real executed commands, actual pass/fail/blocked counts, changed files, commit hashes, and honest limitations. Never claim fixture or mocked results as live integration.
- Stop after each milestone and wait for explicit owner approval before starting the next gate.
