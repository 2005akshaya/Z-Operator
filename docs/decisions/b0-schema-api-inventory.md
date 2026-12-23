# Z-Operator — B0 Verified 90-Table Migration Plan & 203-Endpoint Inventory

**Company:** z3Connect  
**Milestone:** B0 — Backend Readiness & Contract Baseline  
**Authoritative Sources:** `docs/specs/04_Z-Operator_Database_Schema_a75a48b0.md` (v1.1), `docs/specs/05_Z-Operator_API_Contracts_b77d164c.md` (v1.0), `docs/05_v1.1_API_Contract_Amendments.md` (v1.1)  
**Status:** Programmatically extracted and verified for B0; **0 tables migrated and 0 backend handlers implemented in B0**.

---

## 1. 90-Table PostgreSQL 16+ Topological Migration Plan (B1 Alembic Sequence)

All 90 tables are created in B1 migrations against isolated local PostgreSQL 16+ (`E:\pgdata\zoperator`). `G` = global protected (`PK = id`); `T` = mutable tenant (`PK = (workspace_id, id)`); `A` = append-only tenant (`PK = (workspace_id, id)`, `REVOKE UPDATE/DELETE`).

- **Phase 0:** `CREATE EXTENSION pgcrypto, citext; CREATE SCHEMA zo;` + 7 PostgreSQL enums (`privacy_class`, `browser_mode`, `inference_mode`, `run_state`, `verification_state`, `risk_class`, `effect_state`).
- **Phases 1–7:** Create tables `01`–`90` in strict FK dependency order below.
- **Phase 8 (Deferred Constraints & v1.1 Indexes):** Add self-referencing FKs (`auth_sessions.rotated_from`, `device_tokens.rotated_from`, `tasks.parent_task_id`, `runs.parent_run_id`, `agent_subtasks.parent_id`), same-run composite FKs `(workspace_id, child_id, run_id)`, global queue due/lease partial indexes `(due_at, id)` / `(lease_until, id)`, and Document 04 v1.1 workspace-list composite indexes (`datasets`, `reports`, `change_receipts`, `deletion_jobs`).
- **Phase 9 (RLS & Role Grants):** Create least-privilege roles (`zo_owner`, `zo_migrator`, `zo_api`, `zo_worker`, `zo_auth`, `zo_scheduler`, `zo_retention`), `ENABLE` + `FORCE ROW LEVEL SECURITY` on `workspaces` and all 84 `T`/`A` tables, attach restrictive tenant gates + permissive scoped read/write policies (including v1.1 `datasets`/`reports`/`change_receipts`/`deletion_jobs` strict read policies), and verify `NOBYPASSRLS` under two-tenant integration tests.

### Phase 1 — Global Identity & Catalog (Tables 01–06)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 01 | `zo.users` | `G` | Global PK (id) |
| 02 | `zo.auth_sessions` | `G` | Global PK (id) |
| 03 | `zo.account_tokens` | `G` | Global PK (id) |
| 04 | `zo.workspaces` | `G` | Global PK (id) |
| 05 | `zo.permissions` | `G` | Global PK (id) |
| 06 | `zo.model_catalog` | `G` | Global PK (id) |

### Phase 2 — Tenancy, RBAC, Policy, Devices & Vault (Tables 07–22)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 07 | `zo.memberships` | `T` | Tenant composite PK + FORCE RLS |
| 08 | `zo.roles` | `T` | Tenant composite PK + FORCE RLS |
| 09 | `zo.role_permissions` | `T` | Tenant composite PK + FORCE RLS |
| 10 | `zo.member_roles` | `T` | Tenant composite PK + FORCE RLS |
| 11 | `zo.resource_grants` | `T` | Tenant composite PK + FORCE RLS |
| 12 | `zo.invitations` | `T` | Tenant composite PK + FORCE RLS |
| 13 | `zo.policy_versions` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 14 | `zo.workspace_settings` | `T` | Tenant composite PK + FORCE RLS |
| 15 | `zo.site_scopes` | `T` | Tenant composite PK + FORCE RLS |
| 16 | `zo.devices` | `T` | Tenant composite PK + FORCE RLS |
| 17 | `zo.pairing_requests` | `T` | Tenant composite PK + FORCE RLS |
| 18 | `zo.device_tokens` | `T` | Tenant composite PK + FORCE RLS |
| 19 | `zo.credential_refs` | `T` | Tenant composite PK + FORCE RLS |
| 20 | `zo.credential_grants` | `T` | Tenant composite PK + FORCE RLS |
| 21 | `zo.model_preferences` | `T` | Tenant composite PK + FORCE RLS |
| 22 | `zo.provider_connections` | `T` | Tenant composite PK + FORCE RLS |

### Phase 3 — Artifacts, Tasks, Workflows & Plans (Tables 23–33)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 23 | `zo.artifacts` | `T` | Tenant composite PK + FORCE RLS |
| 24 | `zo.tasks` | `T` | Tenant composite PK + FORCE RLS |
| 25 | `zo.task_sites` | `T` | Tenant composite PK + FORCE RLS |
| 26 | `zo.task_inputs` | `T` | Tenant composite PK + FORCE RLS |
| 27 | `zo.voice_transcripts` | `T` | Tenant composite PK + FORCE RLS |
| 28 | `zo.clarifications` | `T` | Tenant composite PK + FORCE RLS |
| 29 | `zo.workflows` | `T` | Tenant composite PK + FORCE RLS |
| 30 | `zo.workflow_versions` | `T` | Tenant composite PK + FORCE RLS |
| 31 | `zo.templates` | `T` | Tenant composite PK + FORCE RLS |
| 32 | `zo.plan_versions` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 33 | `zo.plan_confirmations` | `A` | Tenant composite PK + FORCE RLS + append-only |

### Phase 4 — Employees, Schedules, Goals & Runs (Tables 34–38)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 34 | `zo.employees` | `T` | Tenant composite PK + FORCE RLS |
| 35 | `zo.schedules` | `T` | Tenant composite PK + FORCE RLS |
| 36 | `zo.trigger_occurrences` | `T` | Tenant composite PK + FORCE RLS |
| 37 | `zo.goal_monitors` | `T` | Tenant composite PK + FORCE RLS |
| 38 | `zo.runs` | `T` | Tenant composite PK + FORCE RLS |

### Phase 5 — Sessions, Steps, Queue, Approvals, Events & Commands (Tables 39–54)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 39 | `zo.browser_sessions` | `T` | Tenant composite PK + FORCE RLS |
| 40 | `zo.browser_observations` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 41 | `zo.run_steps` | `T` | Tenant composite PK + FORCE RLS |
| 42 | `zo.run_items` | `T` | Tenant composite PK + FORCE RLS |
| 43 | `zo.agent_subtasks` | `T` | Tenant composite PK + FORCE RLS |
| 44 | `zo.jobs` | `T` | Tenant composite PK + FORCE RLS |
| 45 | `zo.action_proposals` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 46 | `zo.policy_decisions` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 47 | `zo.approval_requests` | `T` | Tenant composite PK + FORCE RLS |
| 48 | `zo.approval_decisions` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 49 | `zo.action_grants` | `T` | Tenant composite PK + FORCE RLS |
| 50 | `zo.action_attempts` | `T` | Tenant composite PK + FORCE RLS |
| 51 | `zo.run_checkpoints` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 52 | `zo.run_events` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 53 | `zo.outbox` | `T` | Tenant composite PK + FORCE RLS |
| 54 | `zo.control_commands` | `T` | Tenant composite PK + FORCE RLS |

### Phase 6 — Datasets, Reports, Recordings, Consents, Discovery, Evidence, Recovery, Skills & Exceptions (Tables 55–75)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 55 | `zo.datasets` | `T` | Tenant composite PK + FORCE RLS + v1.1 workspace-list composite indexes & strict read RLS |
| 56 | `zo.dataset_rows` | `T` | Tenant composite PK + FORCE RLS |
| 57 | `zo.form_mappings` | `T` | Tenant composite PK + FORCE RLS |
| 58 | `zo.reports` | `T` | Tenant composite PK + FORCE RLS + v1.1 workspace-list composite indexes & strict read RLS |
| 59 | `zo.recordings` | `T` | Tenant composite PK + FORCE RLS |
| 60 | `zo.recording_events` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 61 | `zo.consents` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 62 | `zo.discovery_signals` | `T` | Tenant composite PK + FORCE RLS |
| 63 | `zo.discovery_candidates` | `T` | Tenant composite PK + FORCE RLS |
| 64 | `zo.monitor_checks` | `T` | Tenant composite PK + FORCE RLS |
| 65 | `zo.simulations` | `T` | Tenant composite PK + FORCE RLS |
| 66 | `zo.evidence` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 67 | `zo.verification_checks` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 68 | `zo.change_receipts` | `A` | Tenant composite PK + FORCE RLS + append-only + v1.1 workspace-list composite indexes & strict read RLS |
| 69 | `zo.recovery_requests` | `T` | Tenant composite PK + FORCE RLS |
| 70 | `zo.corrections` | `T` | Tenant composite PK + FORCE RLS |
| 71 | `zo.skills` | `T` | Tenant composite PK + FORCE RLS |
| 72 | `zo.skill_versions` | `T` | Tenant composite PK + FORCE RLS |
| 73 | `zo.run_skill_uses` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 74 | `zo.exceptions` | `T` | Tenant composite PK + FORCE RLS |
| 75 | `zo.exception_resolutions` | `A` | Tenant composite PK + FORCE RLS + append-only |

### Phase 7 — Notifications, Quotas, Usage, ROI, Audit, Retention & Runner Protocol (Tables 76–90)

| # | Table | Scope | Migration Notes |
|---|---|---|---|
| 76 | `zo.notifications` | `T` | Tenant composite PK + FORCE RLS |
| 77 | `zo.notification_preferences` | `T` | Tenant composite PK + FORCE RLS |
| 78 | `zo.notification_deliveries` | `T` | Tenant composite PK + FORCE RLS |
| 79 | `zo.model_calls` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 80 | `zo.quota_windows` | `T` | Tenant composite PK + FORCE RLS |
| 81 | `zo.resource_reservations` | `T` | Tenant composite PK + FORCE RLS |
| 82 | `zo.usage_events` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 83 | `zo.roi_baselines` | `T` | Tenant composite PK + FORCE RLS |
| 84 | `zo.roi_snapshots` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 85 | `zo.audit_events` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 86 | `zo.idempotency_records` | `T` | Tenant composite PK + FORCE RLS |
| 87 | `zo.deletion_jobs` | `T` | Tenant composite PK + FORCE RLS + v1.1 workspace-list composite indexes & strict read RLS |
| 88 | `zo.runner_messages` | `A` | Tenant composite PK + FORCE RLS + append-only |
| 89 | `zo.webhook_secrets` | `T` | Tenant composite PK + FORCE RLS |
| 90 | `zo.stream_tickets` | `T` | Tenant composite PK + FORCE RLS |

**Verified Table Total:** **90 / 90** tables (6 Global `G`, 63 Mutable Tenant `T`, 21 Append-Only Tenant `A`).

---

## 2. Complete 203-Endpoint REST Contract Inventory (197 v1.0 + 6 v1.1 Additive)

Paths beginning with `/api/v1/` are global; all other paths are relative to `/api/v1/workspaces/{workspace_id}`. `C` = requires `Idempotency-Key`; `R` = requires quoted `If-Match` revision (`428` missing, `409` mismatch).

| # | Section | Method & Path | Flags | Actor | Target Milestone |
|---:|---|---|---|---|---|
| 1 | 3.1 | `GET /api/v1/health/live` | — | public | B1 |
| 2 | 3.1 | `GET /api/v1/health/ready` | — | internal | B1 |
| 3 | 3.1 | `POST /api/v1/auth/register` | — | public | B1 |
| 4 | 3.1 | `POST /api/v1/auth/login` | — | public | B1 |
| 5 | 3.1 | `POST /api/v1/auth/renew` | — | U | B1 |
| 6 | 3.1 | `POST /api/v1/auth/logout` | — | U | B1 |
| 7 | 3.1 | `GET /api/v1/auth/me` | — | U | B1 |
| 8 | 3.1 | `PATCH /api/v1/auth/me` | — | U | B1 |
| 9 | 3.1 | `POST /api/v1/auth/recovery` | — | public | B1 |
| 10 | 3.1 | `POST /api/v1/auth/reset` | — | public | B1 |
| 11 | 3.1 | `POST /api/v1/auth/verify-email` | — | public | B1 |
| 12 | 3.1 | `GET /api/v1/workspaces` | — | U | B1 |
| 13 | 3.1 | `POST /api/v1/workspaces` | C | U | B1 |
| 14 | 3.1 | `POST /api/v1/invitations/accept` | — | U | B1 |
| 15 | 3.1 | `GET /api/v1/models/catalog` | — | U | B3 |
| 16 | 3.2 | `GET /` | — | U | B1 |
| 17 | 3.2 | `PATCH /` | R | AD | B1 |
| 18 | 3.2 | `GET /settings` | — | AD | B1 |
| 19 | 3.2 | `PATCH /settings` | R | AD | B1 |
| 20 | 3.2 | `GET /policies` | — | AD/AP scoped | B1 |
| 21 | 3.2 | `POST /policies` | C | AD | B1 |
| 22 | 3.2 | `GET /members` | — | AD | B1 |
| 23 | 3.2 | `POST /invitations` | C | AD | B1 |
| 24 | 3.2 | `DELETE /invitations/{id}` | C | AD | B1 |
| 25 | 3.2 | `PATCH /members/{id}` | R | AD | B1 |
| 26 | 3.2 | `GET /roles` | — | AD | B1 |
| 27 | 3.2 | `POST /roles` | C | AD | B1 |
| 28 | 3.2 | `PATCH /roles/{id}` | R | AD | B1 |
| 29 | 3.2 | `PUT /members/{id}/roles` | R | AD | B1 |
| 30 | 3.2 | `GET /resource-grants` | — | AD | B1 |
| 31 | 3.2 | `POST /resource-grants` | C | AD | B1 |
| 32 | 3.2 | `DELETE /resource-grants/{id}` | C | AD | B1 |
| 33 | 3.2 | `GET /sites` | — | RD | B1 |
| 34 | 3.2 | `POST /sites` | C | AD | B1 |
| 35 | 3.2 | `PATCH /sites/{id}` | R | AD | B1 |
| 36 | 3.2 | `GET /consents` | — | U | B1 |
| 37 | 3.2 | `POST /consents` | C | U | B1 |
| 38 | 3.2 | `GET /audit` | — | AD/VW audit.read | B1 |
| 39 | 3.2 | `POST /deletions` | C | AD or resource owner | B7 |
| 40 | 3.2 | `GET /deletions/{id}` | — | AD or requester | B7 |
| 41 | 3.2 | `GET /operations/{id}` | — | resource-scoped RD/requester | B1 |
| 42 | 3.3 | `GET /dashboard` | — | RD | B2 |
| 43 | 3.3 | `GET /tasks` | — | RD | B2 |
| 44 | 3.3 | `POST /tasks` | C | OP | B2 |
| 45 | 3.3 | `GET /tasks/{id}` | — | RD | B2 |
| 46 | 3.3 | `PATCH /tasks/{id}` | R | OP | B2 |
| 47 | 3.3 | `DELETE /tasks/{id}` | R | OP | B2 |
| 48 | 3.3 | `GET /tasks/{id}/clarifications` | — | RD | B2 |
| 49 | 3.3 | `POST /tasks/{id}/clarifications/{qid}/answer` | C,R | OP | B2 |
| 50 | 3.3 | `POST /tasks/{id}/plan` | C,R | OP | B2 |
| 51 | 3.3 | `GET /tasks/{id}/plans` | — | RD | B2 |
| 52 | 3.3 | `GET /tasks/{id}/plans/{pid}` | — | RD | B2 |
| 53 | 3.3 | `POST /tasks/{id}/plans/{pid}/confirm` | C,R | OP | B2 |
| 54 | 3.3 | `POST /voice/transcriptions` | C | OP | B3 |
| 55 | 3.3 | `GET /voice/transcriptions/{id}` | — | OP own | B3 |
| 56 | 3.3 | `PATCH /voice/transcriptions/{id}` | R | OP own | B3 |
| 57 | 3.3 | `DELETE /voice/transcriptions/{id}` | R | OP own | B3 |
| 58 | 3.4 | `POST /runs` | C | OP | B2 |
| 59 | 3.4 | `GET /runs` | — | RD | B2 |
| 60 | 3.4 | `GET /runs/{id}` | — | RD | B2 |
| 61 | 3.4 | `GET /runs/{id}/steps` | — | RD | B2 |
| 62 | 3.4 | `GET /runs/{id}/items` | — | RD | B2 |
| 63 | 3.4 | `GET /runs/{id}/events` | — | RD | B2 |
| 64 | 3.4 | `POST /runs/{id}/commands` | C,R | OP | B4 / R1 |
| 65 | 3.4 | `GET /runs/{id}/commands/{cid}` | — | RD | B4 / R1 |
| 66 | 3.4 | `POST /runs/{id}/rerun` | C | OP | B2 |
| 67 | 3.4 | `GET /runs/{id}/sessions` | — | RD | B4 / R1 |
| 68 | 3.4 | `POST /runs/{id}/sessions` | C,R | OP | B4 / R1 |
| 69 | 3.4 | `GET /sessions/{id}` | — | RD | B4 / R1 |
| 70 | 3.4 | `GET /sessions/{id}/frame` | — | RD live permission | B4 / R1 |
| 71 | 3.4 | `POST /sessions/{id}/capture` | C | OP | B4 / R1 |
| 72 | 3.4 | `POST /sessions/{id}/auth-handoff` | C | OP | B4 / R1 |
| 73 | 3.4 | `POST /sessions/{id}/release` | C | OP | B4 / R1 |
| 74 | 3.4 | `GET /runs/{id}/form-mappings` | — | RD | B4 / R1 |
| 75 | 3.4 | `PATCH /form-mappings/{id}` | R | OP | B4 / R1 |
| 76 | 3.4 | `GET /runs/{id}/agents` | — | RD | B6 |
| 77 | 3.4 | `GET /runs/{id}/replay` | — | RD | B2 |
| 78 | 3.4 | `GET /approvals` | — | AP | B4 / R1 |
| 79 | 3.4 | `GET /approvals/{id}` | — | AP | B4 / R1 |
| 80 | 3.4 | `POST /approvals/{id}/decisions` | C,R | AP | B4 / R1 |
| 81 | 3.5 | `GET /runs/{id}/datasets` | — | RD | B2 |
| 82 | 3.5 | `GET /datasets/{id}` | — | RD data.read | B2 |
| 83 | 3.5 | `GET /datasets/{id}/rows` | — | RD data.read | B2 |
| 84 | 3.5 | `POST /artifacts` | C | OP/ED | B2 |
| 85 | 3.5 | `GET /artifacts/{id}` | — | RD owner/parent | B2 |
| 86 | 3.5 | `GET /artifacts/{id}/download` | — | RD parent | B2 |
| 87 | 3.5 | `DELETE /artifacts/{id}` | C | authorized owner | B2 |
| 88 | 3.5 | `POST /runs/{id}/reports` | C | OP | B2 |
| 89 | 3.5 | `GET /runs/{id}/reports` | — | RD | B2 |
| 90 | 3.5 | `GET /reports/{id}` | — | RD | B2 |
| 91 | 3.5 | `GET /reports/{id}/download` | — | RD | B2 |
| 92 | 3.5 | `DELETE /reports/{id}` | C | authorized owner | B2 |
| 93 | 3.5 | `GET /runs/{id}/evidence` | — | RD scoped | B2 |
| 94 | 3.5 | `GET /runs/{id}/verification` | — | RD | B2 |
| 95 | 3.5 | `POST /runs/{id}/verification` | C | OP | B2 |
| 96 | 3.6 | `GET /workflows` | — | RD | B5 |
| 97 | 3.6 | `POST /workflows` | C | ED | B5 |
| 98 | 3.6 | `GET /workflows/{id}` | — | RD | B5 |
| 99 | 3.6 | `PATCH /workflows/{id}` | R | ED | B5 |
| 100 | 3.6 | `GET /workflows/{id}/versions` | — | RD | B5 |
| 101 | 3.6 | `POST /workflows/{id}/versions` | C | ED | B5 |
| 102 | 3.6 | `GET /workflows/{id}/versions/{vid}` | — | RD | B5 |
| 103 | 3.6 | `PATCH /workflows/{id}/versions/{vid}` | R | ED | B5 |
| 104 | 3.6 | `POST /workflows/{id}/versions/{vid}/validate` | C,R | ED | B5 |
| 105 | 3.6 | `POST /workflows/{id}/versions/{vid}/publish` | C,R | ED | B5 |
| 106 | 3.6 | `POST /workflows/{id}/clone` | C | ED | B5 |
| 107 | 3.6 | `GET /templates` | — | RD | B5 |
| 108 | 3.6 | `POST /templates` | C | ED | B5 |
| 109 | 3.6 | `PATCH /templates/{id}` | R | ED | B5 |
| 110 | 3.6 | `POST /templates/{id}/instantiate` | C | ED | B5 |
| 111 | 3.6 | `GET /recordings` | — | ED | B5 / R2 |
| 112 | 3.6 | `POST /recordings` | C | ED | B5 / R2 |
| 113 | 3.6 | `GET /recordings/{id}/events` | — | ED own/assigned | B5 / R2 |
| 114 | 3.6 | `POST /recordings/{id}/stop` | C,R | ED | B5 / R2 |
| 115 | 3.6 | `POST /recordings/{id}/convert` | C,R | ED | B5 / R2 |
| 116 | 3.6 | `DELETE /recordings/{id}` | R | ED | B5 / R2 |
| 117 | 3.7 | `GET /schedules` | — | OP/RD | B6 |
| 118 | 3.7 | `POST /schedules` | C | OP | B6 |
| 119 | 3.7 | `GET /schedules/{id}` | — | RD | B6 |
| 120 | 3.7 | `PATCH /schedules/{id}` | R | OP | B6 |
| 121 | 3.7 | `DELETE /schedules/{id}` | R | OP | B6 |
| 122 | 3.7 | `GET /schedules/{id}/occurrences` | — | RD | B6 |
| 123 | 3.7 | `POST /schedules/{id}/test-trigger` | C,R | OP | B6 |
| 124 | 3.7 | `POST /schedules/{id}/webhook-key` | C,R | OP owner | B6 |
| 125 | 3.7 | `POST /triggers/{schedule_id}/webhook` | — | signed machine | B6 |
| 126 | 3.7 | `GET /employees` | — | RD | B6 |
| 127 | 3.7 | `POST /employees` | C | OP | B6 |
| 128 | 3.7 | `GET /employees/{id}` | — | RD | B6 |
| 129 | 3.7 | `PATCH /employees/{id}` | R | OP | B6 |
| 130 | 3.7 | `GET /employees/{id}/runs` | — | RD | B6 |
| 131 | 3.7 | `GET /discovery/candidates` | — | OP own | B5 / R2 |
| 132 | 3.7 | `POST /discovery/candidates/{id}/decision` | C,R | OP | B5 / R2 |
| 133 | 3.7 | `GET /goals` | — | RD | B6 |
| 134 | 3.7 | `POST /goals` | C | OP | B6 |
| 135 | 3.7 | `GET /goals/{id}` | — | RD | B6 |
| 136 | 3.7 | `PATCH /goals/{id}` | R | OP | B6 |
| 137 | 3.7 | `GET /goals/{id}/checks` | — | RD | B6 |
| 138 | 3.8 | `GET /models/availability` | — | U | B3 |
| 139 | 3.8 | `GET /models/preferences` | — | U | B3 |
| 140 | 3.8 | `PUT /models/preferences` | R | U own/AD workspace | B3 |
| 141 | 3.8 | `GET /providers` | — | AD | B3 |
| 142 | 3.8 | `PUT /providers/{provider}` | R | AD | B3 |
| 143 | 3.8 | `POST /providers/{provider}/verify` | C | AD | B3 |
| 144 | 3.8 | `POST /providers/{provider}/secret` | R | AD + reauth | B3 |
| 145 | 3.8 | `GET /runs/{id}/model-routes` | — | RD | B3 |
| 146 | 3.8 | `GET /quota` | — | U | B3 |
| 147 | 3.8 | `GET /credentials` | — | OP/AD scoped | B4 / R1 |
| 148 | 3.8 | `POST /credentials` | C | OP/AD | B4 / R1 |
| 149 | 3.8 | `PATCH /credentials/{id}` | R | OP owner/AD | B4 / R1 |
| 150 | 3.8 | `POST /credentials/{id}/enroll` | C,R | OP owner/AD | B4 / R1 |
| 151 | 3.8 | `POST /credentials/{id}/secret` | R | OP owner/AD + reauth | B4 / R1 |
| 152 | 3.8 | `DELETE /credentials/{id}` | R | OP owner/AD | B4 / R1 |
| 153 | 3.8 | `GET /credentials/{id}/grants` | — | OP owner/AD | B4 / R1 |
| 154 | 3.8 | `POST /credentials/{id}/grants` | C | OP owner/AD with delegation permission | B4 / R1 |
| 155 | 3.8 | `DELETE /credentials/{id}/grants/{gid}` | C | OP owner/AD | B4 / R1 |
| 156 | 3.8 | `GET /notifications` | — | U | B7 |
| 157 | 3.8 | `POST /notifications/{id}/read` | C | U own | B7 |
| 158 | 3.8 | `POST /notifications/read-all` | C | U | B7 |
| 159 | 3.8 | `GET /notification-preferences` | — | U | B7 |
| 160 | 3.8 | `PUT /notification-preferences/{channel}` | R | U | B7 |
| 161 | 3.9 | `POST /simulations` | C | OP | B4 |
| 162 | 3.9 | `GET /simulations/{id}` | — | RD | B4 |
| 163 | 3.9 | `GET /runs/{id}/changes` | — | RD | B4 |
| 164 | 3.9 | `POST /changes/{id}/recoveries` | C | OP | B4 |
| 165 | 3.9 | `GET /recoveries/{id}` | — | RD | B4 |
| 166 | 3.9 | `POST /recoveries/{id}/execute` | C,R | OP | B4 |
| 167 | 3.9 | `POST /recoveries/{id}/reject` | C,R | OP | B4 |
| 168 | 3.9 | `GET /corrections` | — | ED/OP scope | B5 |
| 169 | 3.9 | `POST /corrections` | C | OP | B5 |
| 170 | 3.9 | `PATCH /corrections/{id}` | R | ED/OP proper scope | B5 |
| 171 | 3.9 | `GET /skills` | — | RD | B5 |
| 172 | 3.9 | `POST /skills` | C | ED | B5 |
| 173 | 3.9 | `PATCH /skills/{id}` | R | ED | B5 |
| 174 | 3.9 | `GET /skills/{id}/versions` | — | RD | B5 |
| 175 | 3.9 | `POST /skills/{id}/versions` | C | ED | B5 |
| 176 | 3.9 | `POST /skills/{id}/versions/{vid}/test` | C,R | ED | B5 |
| 177 | 3.9 | `POST /skills/{id}/versions/{vid}/approve` | C,R | ED with approval capability | B5 |
| 178 | 3.9 | `GET /exceptions` | — | OP/RD | B4 |
| 179 | 3.9 | `GET /exceptions/{id}` | — | RD | B4 |
| 180 | 3.9 | `POST /exceptions/{id}/resolutions` | C,R | OP | B4 |
| 181 | 3.9 | `GET /exceptions/{id}/resolutions` | — | RD | B4 |
| 182 | 3.9 | `GET /roi/baselines` | — | OP/RD | B7 |
| 183 | 3.9 | `POST /roi/baselines` | C | OP roi.write | B7 |
| 184 | 3.9 | `PATCH /roi/baselines/{id}` | R | OP roi.write | B7 |
| 185 | 3.9 | `GET /roi/summary` | — | RD roi.read | B7 |
| 186 | 3.9 | `GET /usage` | — | RD | B7 |
| 187 | 3.9 | `POST /roi/export` | C | OP roi.read | B7 |
| 188 | 3.10 | `GET /devices` | — | U/AD | R1 / B4 |
| 189 | 3.10 | `POST /devices/pairings` | C | U | R1 / B4 |
| 190 | 3.10 | `POST /devices/pairings/{id}/approve` | C | U requester + reauth | R1 / B4 |
| 191 | 3.10 | `POST /devices/pairings/{id}/exchange` | — | pending device proof | R1 / B4 |
| 192 | 3.10 | `POST /devices/token/renew` | — | SV | R1 / B4 |
| 193 | 3.10 | `DELETE /devices/{id}` | C | U owner/AD | R1 / B4 |
| 194 | 3.10 | `POST /stream-tickets` | — | U/SV | B2 / R1 |
| 195 | 3.10 | `POST /runner/messages` | — | SV | R1 / B4 |
| 196 | 3.10 | `GET /runner/messages` | — | SV | R1 / B4 |
| 197 | 3.10 | `POST /runner/artifacts` | — | SV | R1 / B4 |
| 198 | 3.1 (v1.1) | `GET /api/v1/auth/session` | — | U (HttpOnly cookie) | B1 |
| 199 | 3.2 (v1.1) | `GET /me` | — | U (active member) | B1 |
| 200 | 3.2 (v1.1) | `GET /deletions` | — | AD (retention.manage) or requester own | B7 |
| 201 | 3.5 (v1.1) | `GET /datasets` | — | RD (data.read + can_read_run) | B2 |
| 202 | 3.5 (v1.1) | `GET /reports` | — | RD (data.read/report.read + can_read_run) | B2 |
| 203 | 3.9 (v1.1) | `GET /changes` | — | RD (run.read + can_read_run) | B4 |

**Verified REST Endpoint Total:** **203 / 203** (197 Document 05 v1.0 + 6 Document 05 v1.1 additive). WebSocket channels: `/api/v1/workspaces/{workspace_id}/ws/events` (Web UI, B2) and `/api/v1/workspaces/{workspace_id}/ws/runner` (Device/Runner, B4/R1).
