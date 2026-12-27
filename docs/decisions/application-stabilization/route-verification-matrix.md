# Z-Operator — Complete Browser Route Verification Matrix

**Branch:** `fix/full-application-stabilization`
**Execution Mode:** Production HTTP Build (`VITE_API_MODE=http`, zero fixture fallback)
**Backend Stack:** Live FastAPI + Isolated PostgreSQL 16.8 (`z_operator_test`) + Standalone Worker + Headless Chromium
**Verification Script:** `e2e/stabilization_journeys_and_routes.e2e.mjs`

---

## 1. Summary

| Metric | Result |
|---|---|
| **Mounted `<Route>` Definitions in `src/App.tsx`** | **69** explicit route patterns (`/` redirect + 5 public auth + 4 system states + 58 protected workspace/settings/extension routes + `*` catch-all) |
| **Total Live Browser Route Verifications Executed** | **72** (all mounted routes with real persisted dynamic UUIDs + negative separation-of-duties RBAC denial checks) |
| **Unexpected HTTP `>= 400` API Responses** | **0** |
| **Frontend Contract Validation Error Banners** | **0** |
| **Uncaught JavaScript `pageerror` Exceptions** | **0** |
| **Horizontal Overflow (`scrollWidth > clientWidth + 4`)** | **0** |
| **Obsolete E2E Routes Corrected (`TEST-03`)** | Replaced invalid `/settings/vault`, `/settings/devices`, `/settings/workspace` in `e2e/i3_extended_features.e2e.mjs` with canonical `/vault`, `/connections`, `/settings/security`, `/workspaces` |

> **Console Note:** In the offline loopback test sandbox (external internet disabled), Chromium logs `net::ERR_NAME_NOT_RESOLVED` solely for external Google Fonts stylesheet requests in `index.html`; all `/api/v1/*` HTTP and `/ws/events` WebSocket requests returned `0` errors.

---

## 2. Verified Route Table

| # | Router Pattern | Actual Tested URL | Tested Role Context | Final URL | Settled Heading (`h1`/`h2`) | `/api/v1/*` Errors | JS `pageerror` | Overflow | Status |
|---:|---|---|---|---|---|---:|---:|---|---|
| 1 | `/auth/login` | `/auth/login` | `unauthenticated` | `/auth/login` | Your browser work, with oversight. | 0 | 0 | No | **PASS** |
| 2 | `/auth/register` | `/auth/register` | `unauthenticated` | `/auth/register` | Your browser work, with oversight. | 0 | 0 | No | **PASS** |
| 3 | `/auth/recovery` | `/auth/recovery` | `unauthenticated` | `/auth/recovery` | Your browser work, with oversight. | 0 | 0 | No | **PASS** |
| 4 | `/auth/reset` | `/auth/reset` | `unauthenticated` | `/auth/reset` | Your browser work, with oversight. | 0 | 0 | No | **PASS** |
| 5 | `/auth/verify` | `/auth/verify` | `unauthenticated` | `/auth/verify` | Your browser work, with oversight. | 0 | 0 | No | **PASS** |
| 6 | `/403` | `/403` | `unauthenticated` | `/403` | Permission required | 0 | 0 | No | **PASS** |
| 7 | `/404` | `/404` | `unauthenticated` | `/404` | Page not found | 0 | 0 | No | **PASS** |
| 8 | `/offline` | `/offline` | `unauthenticated` | `/offline` | Connection lost | 0 | 0 | No | **PASS** |
| 9 | `/unsupported` | `/unsupported` | `unauthenticated` | `/unsupported` | Local extension host unavailable on this device | 0 | 0 | No | **PASS** |
| 10 | `*` | `/unknown-nonexistent-route` | `unauthenticated` | `/unknown-nonexistent-route` | Page not found | 0 | 0 | No | **PASS** |
| 11 | `/onboarding` | `/onboarding` | `owner+operator+editor+auditor` | `/onboarding` | Workspace setup & device pairing | 0 | 0 | No | **PASS** |
| 12 | `/workspaces` | `/workspaces` | `owner+operator+editor+auditor` | `/workspaces` | Workspaces | 0 | 0 | No | **PASS** |
| 13 | `/dashboard` | `/dashboard` | `owner+operator+editor+auditor` | `/dashboard` | Operations overview | 0 | 0 | No | **PASS** |
| 14 | `/tasks` | `/tasks` | `owner+operator+editor+auditor` | `/tasks` | Tasks | 0 | 0 | No | **PASS** |
| 15 | `/tasks/new` | `/tasks/new` | `owner+operator+editor+auditor` | `/tasks/new` | Create a task | 0 | 0 | No | **PASS** |
| 16 | `/tasks/:id/edit` | `/tasks/f1a251ba-fbab-46ad-8fc8-95c8b57ee8a1/edit` | `owner+operator+editor+auditor` | `/tasks/f1a251ba-fbab-46ad-8fc8-95c8b57ee8a1/edit` | Edit task draft | 0 | 0 | No | **PASS** |
| 17 | `/tasks/:id/plan` | `/tasks/f1a251ba-fbab-46ad-8fc8-95c8b57ee8a1/plan` | `owner+operator+editor+auditor` | `/tasks/f1a251ba-fbab-46ad-8fc8-95c8b57ee8a1/plan` | Review plan | 0 | 0 | No | **PASS** |
| 18 | `/simulations/:id` | `/simulations/b4d61d93-8086-4b20-a9f1-339556fbaf21` | `owner+operator+editor+auditor` | `/simulations/b4d61d93-8086-4b20-a9f1-339556fbaf21` | Dry-run simulation result | 0 | 0 | No | **PASS** |
| 19 | `/runs` | `/runs` | `owner+operator+editor+auditor` | `/runs` | Browser run | 0 | 0 | No | **PASS** |
| 20 | `/runs/:id` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83` | `owner+operator+editor+auditor` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83` | Browser run | 0 | 0 | No | **PASS** |
| 21 | `/runs/:id/mappings` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83/mappings` | `owner+operator+editor+auditor` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83/mappings` | Review field mappings | 0 | 0 | No | **PASS** |
| 22 | `/runs/:id/verification` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83/verification` | `owner+operator+editor+auditor` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83/verification` | Evidence & verification · e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83 | 0 | 0 | No | **PASS** |
| 23 | `/runs/:id/agents` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83/agents` | `owner+operator+editor+auditor` | `/runs/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83/agents` | Agent collaboration & correction | 0 | 0 | No | **PASS** |
| 24 | `/datasets` | `/datasets` | `owner+operator+editor+auditor` | `/datasets` | Goal check #1: Journey Finite Goal Dataset | 0 | 0 | No | **PASS** |
| 25 | `/datasets/:id` | `/datasets/97709db6-9758-4447-89a0-d1492f4f144d` | `owner+operator+editor+auditor` | `/datasets/97709db6-9758-4447-89a0-d1492f4f144d` | Journey B Synthetic CRM Extraction Dataset | 0 | 0 | No | **PASS** |
| 26 | `/reports` | `/reports` | `owner+operator+editor+auditor` | `/reports` | Report generation | 0 | 0 | No | **PASS** |
| 27 | `/reports/:id` | `/reports/f65f62de-41bd-47db-ba1d-8c76da64e917` | `owner+operator+editor+auditor` | `/reports/f65f62de-41bd-47db-ba1d-8c76da64e917` | Report generation | 0 | 0 | No | **PASS** |
| 28 | `/history` | `/history` | `owner+operator+editor+auditor` | `/history` | Execution history | 0 | 0 | No | **PASS** |
| 29 | `/history/:id` | `/history/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83` | `owner+operator+editor+auditor` | `/history/e3f7eef1-b3ce-4b0a-975a-0f0c8069fa83` | Execution history | 0 | 0 | No | **PASS** |
| 30 | `/exceptions` | `/exceptions` | `owner+operator+editor+auditor` | `/exceptions` | Exceptions & recovery | 0 | 0 | No | **PASS** |
| 31 | `/exceptions/:id` | `/exceptions/e9970ae5-a489-4d7d-a5a5-37d9527a5b05` | `owner+operator+editor+auditor` | `/exceptions/e9970ae5-a489-4d7d-a5a5-37d9527a5b05` | Exceptions & recovery | 0 | 0 | No | **PASS** |
| 32 | `/changes` | `/changes` | `owner+operator+editor+auditor` | `/changes` | Changes & recovery | 0 | 0 | No | **PASS** |
| 33 | `/recoveries/:id` | `/recoveries/7f5e9c05-0dec-4131-ab8b-29f1a87b5a8a` | `owner+operator+editor+auditor` | `/recoveries/7f5e9c05-0dec-4131-ab8b-29f1a87b5a8a` | Changes & recovery | 0 | 0 | No | **PASS** |
| 34 | `/workflows` | `/workflows` | `owner+operator+editor+auditor` | `/workflows` | Workflow library | 0 | 0 | No | **PASS** |
| 35 | `/workflows/:id/edit` | `/workflows/9ad71d77-9d1e-463e-8802-ec45583a4d30/edit` | `owner+operator+editor+auditor` | `/workflows/9ad71d77-9d1e-463e-8802-ec45583a4d30/edit` | Workflow builder | 0 | 0 | No | **PASS** |
| 36 | `/templates` | `/templates` | `owner+operator+editor+auditor` | `/templates` | Templates & recordings | 0 | 0 | No | **PASS** |
| 37 | `/templates/:id` | `/templates/98bd2e0b-8116-4835-8813-2f57df6f902e` | `owner+operator+editor+auditor` | `/templates/98bd2e0b-8116-4835-8813-2f57df6f902e` | Templates & recordings | 0 | 0 | No | **PASS** |
| 38 | `/recordings` | `/recordings` | `owner+operator+editor+auditor` | `/recordings` | Record & review | 0 | 0 | No | **PASS** |
| 39 | `/recordings/:id` | `/recordings/95a83ba6-9ade-4bc4-8f0d-fd0459020f6e` | `owner+operator+editor+auditor` | `/recordings/95a83ba6-9ade-4bc4-8f0d-fd0459020f6e` | Record & review | 0 | 0 | No | **PASS** |
| 40 | `/schedules` | `/schedules` | `owner+operator+editor+auditor` | `/schedules` | Schedules & triggers | 0 | 0 | No | **PASS** |
| 41 | `/schedules/:id` | `/schedules/1ab4f03d-ec5b-4c39-b6aa-d1afee7f37fd` | `owner+operator+editor+auditor` | `/schedules/1ab4f03d-ec5b-4c39-b6aa-d1afee7f37fd` | Schedules & triggers | 0 | 0 | No | **PASS** |
| 42 | `/goals` | `/goals` | `owner+operator+editor+auditor` | `/goals` | Goal monitors | 0 | 0 | No | **PASS** |
| 43 | `/goals/:id` | `/goals/1c0787af-813f-4aa9-8ae8-cc1e99832619` | `owner+operator+editor+auditor` | `/goals/1c0787af-813f-4aa9-8ae8-cc1e99832619` | Goal monitors | 0 | 0 | No | **PASS** |
| 44 | `/employees` | `/employees` | `owner+operator+editor+auditor` | `/employees` | Digital employees | 0 | 0 | No | **PASS** |
| 45 | `/employees/:id` | `/employees/1657f5ca-300c-4a05-b801-5e59f9628eba` | `owner+operator+editor+auditor` | `/employees/1657f5ca-300c-4a05-b801-5e59f9628eba` | Digital employees | 0 | 0 | No | **PASS** |
| 46 | `/skills` | `/skills` | `owner+operator+editor+auditor` | `/skills` | Skill library & versions | 0 | 0 | No | **PASS** |
| 47 | `/skills/:id` | `/skills/2b0e206f-c747-4cf2-b2bf-63c7b80886fc` | `owner+operator+editor+auditor` | `/skills/2b0e206f-c747-4cf2-b2bf-63c7b80886fc` | Skill library & versions | 0 | 0 | No | **PASS** |
| 48 | `/discovery` | `/discovery` | `owner+operator+editor+auditor` | `/discovery` | Discovery & goal monitoring | 0 | 0 | No | **PASS** |
| 49 | `/corrections` | `/corrections` | `owner+operator+editor+auditor` | `/corrections` | Teach by correction | 0 | 0 | No | **PASS** |
| 50 | `/corrections/:id` | `/corrections/2d9d80e0-1995-4992-967e-421f097cb548` | `owner+operator+editor+auditor` | `/corrections/2d9d80e0-1995-4992-967e-421f097cb548` | Teach by correction | 0 | 0 | No | **PASS** |
| 51 | `/analytics` | `/analytics` | `owner+operator+editor+auditor` | `/analytics` | Automation ROI | 0 | 0 | No | **PASS** |
| 52 | `/analytics/baselines` | `/analytics/baselines` | `owner+operator+editor+auditor` | `/analytics/baselines` | ROI manual baselines | 0 | 0 | No | **PASS** |
| 53 | `/notifications` | `/notifications` | `owner+operator+editor+auditor` | `/notifications` | Notifications | 0 | 0 | No | **PASS** |
| 54 | `/settings/notifications` | `/settings/notifications` | `owner+operator+editor+auditor` | `/settings/notifications` | Notification preferences | 0 | 0 | No | **PASS** |
| 55 | `/settings/models` | `/settings/models` | `owner+operator+editor+auditor` | `/settings/models` | Models & inference | 0 | 0 | No | **PASS** |
| 56 | `/vault` | `/vault` | `owner+operator+editor+auditor` | `/vault` | Credential vault | 0 | 0 | No | **PASS** |
| 57 | `/connections` | `/connections` | `owner+operator+editor+auditor` | `/connections` | Connections & paired devices | 0 | 0 | No | **PASS** |
| 58 | `/settings/team` | `/settings/team` | `owner+operator+editor+auditor` | `/settings/team` | Team & permissions | 0 | 0 | No | **PASS** |
| 59 | `/settings/roles` | `/settings/roles` | `owner+operator+editor+auditor` | `/settings/roles` | Roles & permissions | 0 | 0 | No | **PASS** |
| 60 | `/settings/security` | `/settings/security` | `owner+operator+editor+auditor` | `/settings/security` | Security, policies & privacy | 0 | 0 | No | **PASS** |
| 61 | `/audit` | `/audit` | `owner+operator+editor+auditor` | `/audit` | Audit log | 0 | 0 | No | **PASS** |
| 62 | `/settings/profile` | `/settings/profile` | `owner+operator+editor+auditor` | `/settings/profile` | Profile & active session | 0 | 0 | No | **PASS** |
| 63 | `/extension-preview` | `/extension-preview` | `owner+operator+editor+auditor` | `/extension-preview` | Browser extension · side panel | 0 | 0 | No | **PASS** |
| 64 | `/extension-preview/popup` | `/extension-preview/popup` | `owner+operator+editor+auditor` | `/extension-preview/popup` | Browser extension · side panel | 0 | 0 | No | **PASS** |
| 65 | `/extension-preview/task` | `/extension-preview/task` | `owner+operator+editor+auditor` | `/extension-preview/task` | Browser extension · side panel | 0 | 0 | No | **PASS** |
| 66 | `/extension-preview/run` | `/extension-preview/run` | `owner+operator+editor+auditor` | `/extension-preview/run` | Browser extension · side panel | 0 | 0 | No | **PASS** |
| 67 | `/extension-preview/record` | `/extension-preview/record` | `owner+operator+editor+auditor` | `/extension-preview/record` | Browser extension · side panel | 0 | 0 | No | **PASS** |
| 68 | `/extension-preview/pair` | `/extension-preview/pair` | `owner+operator+editor+auditor` | `/extension-preview/pair` | Browser extension · side panel | 0 | 0 | No | **PASS** |
| 69 | `/approvals (denied for non-approver)` | `/approvals` | `owner+operator+editor+auditor` | `/403` | Permission required | 0 | 0 | No | **PASS** |
| 70 | `/approvals` | `/approvals` | `approver` | `/approvals` | Human approvals | 0 | 0 | No | **PASS** |
| 71 | `/approvals/:id` | `/approvals/49ae6417-2e29-4a10-9f02-1a2df5512383` | `approver` | `/approvals/49ae6417-2e29-4a10-9f02-1a2df5512383` | Human approvals | 0 | 0 | No | **PASS** |
| 72 | `/tasks/new (denied for approver-only)` | `/tasks/new` | `approver` | `/403` | Permission required | 0 | 0 | No | **PASS** |
