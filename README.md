# Z-Operator — Web Frontend & MV3 Extension UI Scaffold

**Company:** z3Connect  
**Product:** Autonomous browser automation platform with policy-governed execution, scoped human approvals, evidence-based verification, and guarded recovery.

> **Status:** Frontend milestones 1–5 and the Frontend Hardening & API Contract Alignment phase are complete. Backend services, database migrations, and live runner/extension execution are separate phases and are not claimed as live-integrated here.

---

## Architecture & Authoritative Specifications

Internal specification documents (Documents 01–08) are stored outside `public/` under [`docs/specs/`](./docs/specs/) so they are never bundled or served as public production assets:

- `docs/specs/01_Z-Operator_PRD_03d9602c.md` — Product Requirements (F01–F30, SYS01–SYS12)
- `docs/specs/02_Z-Operator_Technical_Feasibility_1e47ccb7.md` — Technical Feasibility & Free-Only Gates
- `docs/specs/03_Z-Operator_System_Architecture_a6437c85.md` — System Architecture & Trust Boundaries
- `docs/specs/04_Z-Operator_Database_Schema_a75a48b0.md` — PostgreSQL Schema, RBAC & RLS
- `docs/specs/05_Z-Operator_API_Contracts_b77d164c.md` — Normative REST, WebSocket & Runner Contracts
- `docs/specs/06_Z-Operator_UI_UX_Specification_dea30e14.md` — UI/UX & 49 Screen Groups
- `docs/specs/07_Z-Operator_Frontend_Development_Prompt_145ecdfb.md` — Frontend Handoff & Checklist
- `docs/specs/08_Z-Operator_High_Fidelity_Mockups_f65dab13.pdf` — 23 Static Design Frames (M01–M23)
- `docs/specs/09_Z-Operator_Backend_Implementation_Roadmap.md` through `14_Z-Operator_Deployment_Operations_Handoff.md` — Backend, Runner/Extension, Integration, QA & Deployment Plans (reconciled against frontend completion & v1.1 amendments)
- [`docs/05_v1.1_API_Contract_Amendments.md`](./docs/05_v1.1_API_Contract_Amendments.md) — Endpoint Reconciliation (203 REST endpoints: 197 v1.0 + 6 v1.1) & Finalized v1.1 Amendments

---

## Prerequisites

- **Node.js:** v20+ (verified with Node v24.18.0 and npm v11.16.0)
- **Package Manager:** `npm` with committed `package-lock.json`

---

## Setup & Installation

Install dependencies reproducibly from the committed lockfile:

```bash
npm ci
```

For fresh dependency resolution during development:

```bash
npm install
```

Copy `.env.example` to `.env.local` and configure as needed:

```bash
cp .env.example .env.local
```

---

## Environment Configuration

| Variable | Default (Dev) | Default (Prod Build) | Description |
|---|---|---|---|
| `VITE_API_MODE` | `fixture` | `http` | Explicit adapter mode (`http` or `fixture`). Production builds (`npm run build`) lock to `http` by default and never silently fall back to synthetic fixtures. |
| `VITE_API_BASE_URL` | `""` (same-origin) | `""` (same-origin) | Optional FastAPI control-plane origin (e.g. `http://127.0.0.1:8000`). WebSocket base URL (`ws://`/`wss://`) is derived automatically. |

**Security Rules:**
- Never store API keys, provider secrets, or credentials in `VITE_*` variables or `localStorage`.
- Web authentication uses `HttpOnly` SameSite cookies (`credentials: 'include'`) and an in-memory `X-CSRF-Token` restored via `POST /api/v1/auth/renew`.
- Synthetic attachments, mock pairing keys, mock signatures, and extension-preview actions are strictly restricted to fixture preview mode and blocked from production HTTP endpoints.

---

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start local Vite dev server on port 3000 (`fixture` mode unless `VITE_API_MODE=http`). |
| `npm run build` | Build production static bundle (`dist/`; defaults to strict `http` mode). |
| `npm run preview` | Preview the production build locally. |
| `npm run typecheck` | Run strict TypeScript checking (`tsc --noEmit`). |
| `npm run eslint` | Run ESLint across the repository. |
| `npm run lint` | Run ESLint + TypeScript typecheck. |
| `npm test` | Run Vitest unit, integration, and HTTP contract test suites. |
| `npm run clean` | Remove `dist/` build output. |
