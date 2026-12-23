# Z-Operator — PostgreSQL Database Schema
## Phase 3A | Physical data specification

**Company:** z3Connect  
**Version:** 1.0 — design for review  
**Date:** 23 December 2026  
**Companion:** [05_Z-Operator_API_Contracts.md](05_Z-Operator_API_Contracts.md)  
**Status:** Design only; no application code, migration or deployment performed.

## 1. Basis and decisions

This specification uses [01_Z-Operator_PRD.md](01_Z-Operator_PRD.md) v1.0 (F01–F30 and SYS01–12), [02_Z-Operator_Technical_Feasibility.md](02_Z-Operator_Technical_Feasibility.md) v1.0 (recommended stack, P01–P15), and [03_Z-Operator_System_Architecture.md](03_Z-Operator_System_Architecture.md) v1.0 (sections 5–10, ADR01–12). PostgreSQL 16+ is the proposed minimum; actual host version and extensions must be confirmed. FastAPI, SQLAlchemy, Alembic, LangGraph, Playwright/local companion and MV3 remain the baseline. Same schema on independent local/private and hosted control planes; no implicit synchronization or data/credential migration. Browser and inference modes independent. Private blob storage off-database; Postgres queue/outbox avoids paid dependencies.

**Convention:** schema zo. G = protected global; T = mutable tenant; A = append-only tenant. Every tenant row uses primary key (workspace_id,id), workspace_id references workspaces(id). G PK=id. Defaults annotated; text/enum defaults quoted in SQL; all NULL=No fields NOT NULL. All dates UTC timestamptz; display timezone IANA. UUID defaults gen_random_uuid(); checks ensure every SHA-256 hash is exactly 32 bytes. FK references are tenant-composite except marked global. ON DELETE RESTRICT except explicit retention purge; mutable updated_at maintained on update. All counters nonnegative; revisions/versions/sequence positive unless explicitly initial zero. JSONB fields require versioned typed validation, size/depth limits, no secret material/arbitrary script/path, no user-controlled authorization truth. Unique and index columns listed below implicitly prefix workspace_id for tenant objects unless already present; global keys unprefixed. Partial unique indexes where indicated; NULLS NOT DISTINCT for nullable unique owner/member scope. All FK referencing columns indexed, except where covered by existing leading index; btree by default. For partial predicates quote enum/text literals. Row-local checks expressed as CHECK; cross-row invariants §4 enforced via compound FK/constraint trigger or locked transaction. Schema isn't a migration script; no live DB validation asserted.

| PostgreSQL enum | Values |
|---|---|
| privacy_class | public, internal, confidential, restricted |
| browser_mode | local, cloud |
| inference_mode | local, cloud, auto |
| run_state | queued, running, awaiting_approval, paused, manual_takeover, retrying, reconciling, verifying, completed, partial, failed, blocked, cancelled, expired |
| verification_state | pass, fail, unknown |
| risk_class | read, reversible_write, sensitive_write, unknown |
| effect_state | not_started, no_effect, applied, unknown, compensated |

## 2. Entity relationships

~~~mermaid
erDiagram
  USERS ||--o{ MEMBERSHIPS : joins
  WORKSPACES ||--o{ MEMBERSHIPS : contains
  MEMBERSHIPS ||--o{ MEMBER_ROLES : assigned
  ROLES ||--o{ MEMBER_ROLES : grants
  ROLES ||--o{ ROLE_PERMISSIONS : includes
  WORKSPACES ||--o{ TASKS : owns
  TASKS ||--o{ PLAN_VERSIONS : compiles
  PLAN_VERSIONS ||--o{ RUNS : pinned
  RUNS ||--o{ RUN_STEPS : executes
  RUNS ||--o{ RUN_ITEMS : tracks
  RUNS ||--o{ JOBS : queues
  RUNS ||--o{ RUN_EVENTS : emits
  RUNS ||--o{ BROWSER_SESSIONS : reserves
  BROWSER_SESSIONS ||--o{ BROWSER_OBSERVATIONS : observes
  RUN_STEPS ||--o{ ACTION_PROPOSALS : proposes
  ACTION_PROPOSALS ||--o{ POLICY_DECISIONS : evaluates
  ACTION_PROPOSALS ||--o{ APPROVAL_REQUESTS : requests
  APPROVAL_REQUESTS ||--o| APPROVAL_DECISIONS : reviewed
  ACTION_PROPOSALS ||--o{ ACTION_GRANTS : authorizes
  ACTION_GRANTS ||--o| ACTION_ATTEMPTS : dispatches
  RUNS ||--o{ DATASETS : extracts
  DATASETS ||--o{ DATASET_ROWS : contains
  RUNS ||--o{ REPORTS : generates
  ARTIFACTS ||--o{ REPORTS : stores
  RUNS ||--o{ EVIDENCE : captures
  RUNS ||--o{ VERIFICATION_CHECKS : checks
  RUNS ||--o{ EXCEPTIONS : surfaces
  WORKFLOWS ||--o{ WORKFLOW_VERSIONS : versions
  WORKFLOW_VERSIONS ||--o{ SCHEDULES : triggers
  SCHEDULES ||--o{ TRIGGER_OCCURRENCES : fires
  EMPLOYEES ||--o{ GOAL_MONITORS : delegates
  GOAL_MONITORS ||--o{ MONITOR_CHECKS : monitors
  SKILLS ||--o{ SKILL_VERSIONS : versions
  CHANGE_RECEIPTS ||--o{ RECOVERY_REQUESTS : compensates
  QUOTA_WINDOWS ||--o{ RESOURCE_RESERVATIONS : reserves
~~~

## 3. Normative table catalogue

All fields, types, nullability, defaults, relationship keys, additional uniqueness, checks and indexes follow. A table rows cannot be updated by ordinary runtime; immutable payload in published workflow/approved skill versions, decision and action receipt must not be edited. 
### 01. users (G)

Identity. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| email | citext | No | — | — |
| name | text | No | — | — |
| password_hash | text | Yes | — | — |
| status | text | No | active | — |
| locale | text | No | en | — |
| timezone | text | No | UTC | — |
| verified_at | timestamptz | Yes | — | — |

- **PK:** (id)
- **Additional unique keys:** email
- **Additional indexes:** status
- **Checks/invariants:** active / disabled / deleted

### 02. auth_sessions (G)

Hashed web session. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| user_id | uuid | No | — | FK users(id) (global) |
| token_hash | bytea (32 bytes) | No | — | — |
| csrf_hash | bytea (32 bytes) | No | — | — |
| expires_at | timestamptz | No | — | — |
| revoked_at | timestamptz | Yes | — | — |
| rotated_from | uuid | Yes | — | FK auth_sessions(id) (global) |

- **PK:** (id)
- **Additional unique keys:** token_hash
- **Additional indexes:** user_id,expires_at
- **Checks/invariants:** expires_at>created_at

### 03. account_tokens (G)

Single-use account recovery/verification. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| user_id | uuid | No | — | FK users(id) (global) |
| token_hash | bytea (32 bytes) | No | — | — |
| purpose | text | No | — | — |
| expires_at | timestamptz | No | — | — |
| used_at | timestamptz | Yes | — | — |

- **PK:** (id)
- **Additional unique keys:** token_hash
- **Additional indexes:** user_id,purpose,expires_at
- **Checks/invariants:** purpose: verify_email / reset_password

### 04. workspaces (G)

Tenant root. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| name | text | No | — | — |
| slug | citext | No | — | — |
| kind | text | No | — | — |
| plane | text | No | — | — |
| status | text | No | active | — |
| revision | bigint | No | 1 | — |

- **PK:** (id)
- **Additional unique keys:** slug
- **Additional indexes:** status
- **Checks/invariants:** kind: individual / organization; plane: local / cloud

### 05. permissions (G)

Seeded capabilities. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| code | text | No | — | — |
| description | text | No | — | — |

- **PK:** (id)
- **Additional unique keys:** code
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** Common constraints apply

### 06. model_catalog (G)

Provider capabilities, no keys. **Features:** F17

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| provider | text | No | — | — |
| model_key | text | No | — | — |
| capabilities | jsonb | No | — | — |
| enabled | boolean | No | true | — |
| free_eligible | boolean | No | false | — |
| checked_at | timestamptz | No | — | — |

- **PK:** (id)
- **Additional unique keys:** provider,model_key
- **Additional indexes:** provider,enabled
- **Checks/invariants:** Common constraints apply

### 07. memberships (T)

Workspace identity. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| user_id | uuid | No | — | FK users(id) (global) |
| status | text | No | active | — |
| joined_at | timestamptz | Yes | — | — |
| revoked_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** user_id
- **Additional indexes:** status
- **Checks/invariants:** status: invited / active / suspended / revoked

### 08. roles (T)

Workspace role. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| key | text | No | — | — |
| label | text | No | — | — |
| builtin | boolean | No | false | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** key
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** Common constraints apply

### 09. role_permissions (T)

Capabilities for role. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| role_id | uuid | No | — | FK (workspace_id,role_id) → roles(workspace_id,id) |
| permission_id | uuid | No | — | FK permissions(id) (global) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** role_id,permission_id
- **Additional indexes:** permission_id
- **Checks/invariants:** Common constraints apply

### 10. member_roles (T)

Role assignment. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| role_id | uuid | No | — | FK (workspace_id,role_id) → roles(workspace_id,id) |
| assigned_by | uuid | No | — | FK (workspace_id,assigned_by) → memberships(workspace_id,id) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** member_id,role_id
- **Additional indexes:** role_id
- **Checks/invariants:** Common constraints apply

### 11. resource_grants (T)

Explicit resource assignment, never a role bypass. **Features:** F20, F08

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| resource_kind | text | No | — | — |
| resource_id | uuid | No | — | — |
| capability | text | No | — | — |
| expires_at | timestamptz | Yes | — | — |
| revoked_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** member_id,resource_kind,resource_id,capability
- **Additional indexes:** resource_kind,resource_id
- **Checks/invariants:** resource_kind: task / run / workflow / site / credential / goal / employee; validate target by kind

### 12. invitations (T)

Hashed single-use team invite. **Features:** F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| email | citext | No | — | — |
| role_id | uuid | No | — | FK (workspace_id,role_id) → roles(workspace_id,id) |
| inviter_id | uuid | No | — | FK (workspace_id,inviter_id) → memberships(workspace_id,id) |
| token_hash | bytea (32 bytes) | No | — | — |
| expires_at | timestamptz | No | — | — |
| accepted_at | timestamptz | Yes | — | — |
| revoked_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** token_hash
- **Additional indexes:** email,expires_at
- **Checks/invariants:** Common constraints apply

### 13. policy_versions (A)

Immutable policy snapshot. **Features:** F08, F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| version | integer | No | — | — |
| author_id | uuid | No | — | FK (workspace_id,author_id) → memberships(workspace_id,id) |
| rules | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** version
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** Common constraints apply

### 14. workspace_settings (T)

Current policy, budget and retention. **Features:** F17, F20, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| policy_id | uuid | No | — | FK (workspace_id,policy_id) → policy_versions(workspace_id,id) |
| privacy_default | privacy_class | No | — | — |
| retention | jsonb | No | — | — |
| timezone | text | No | UTC | — |
| max_runs | integer | No | 1 | — |
| free_only | boolean | No | true | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** workspace_id
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** free_only=true; max_runs>0

### 15. site_scopes (T)

Approved origin and capabilities. **Features:** F02, F04, F07, F08, F18

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| origin | text | No | — | — |
| label | text | No | — | — |
| capabilities | jsonb | No | — | — |
| restrictions | jsonb | No | — | — |
| enabled | boolean | No | true | — |
| revision | bigint | No | 1 | — |
| created_by | uuid | No | — | FK (workspace_id,created_by) → memberships(workspace_id,id) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** origin
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** canonical HTTPS origin or explicit local test fixture

### 16. devices (T)

Paired device or remote runner. **Features:** F05, F07, F13

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | Yes | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| kind | text | No | — | — |
| name | text | No | — | — |
| public_key | bytea | No | — | — |
| capabilities | jsonb | No | — | — |
| protocol_version | text | No | — | — |
| status | text | No | pending | — |
| last_seen_at | timestamptz | Yes | — | — |
| revoked_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** public_key
- **Additional indexes:** status,last_seen_at
- **Checks/invariants:** kind: extension / companion / cloud_runner; status: pending / active / offline / revoked

### 17. pairing_requests (T)

One-use challenges. **Features:** F05, F07

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| requester_id | uuid | No | — | FK (workspace_id,requester_id) → memberships(workspace_id,id) |
| device_id | uuid | Yes | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| challenge_hash | bytea (32 bytes) | No | — | — |
| public_key | bytea | Yes | — | — |
| expires_at | timestamptz | No | — | — |
| approved_at | timestamptz | Yes | — | — |
| consumed_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** challenge_hash
- **Additional indexes:** expires_at
- **Checks/invariants:** Common constraints apply

### 18. device_tokens (T)

Scoped hashed device credentials. **Features:** F05, F07

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| device_id | uuid | No | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| token_hash | bytea (32 bytes) | No | — | — |
| audience | text | No | — | — |
| scopes | jsonb | No | — | — |
| expires_at | timestamptz | No | — | — |
| revoked_at | timestamptz | Yes | — | — |
| rotated_from | uuid | Yes | — | FK (workspace_id,rotated_from) → device_tokens(workspace_id,id) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** token_hash
- **Additional indexes:** device_id,expires_at
- **Checks/invariants:** Common constraints apply

### 19. credential_refs (T)

Vault reference only. **Features:** F18

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| site_id | uuid | No | — | FK (workspace_id,site_id) → site_scopes(workspace_id,id) |
| label | text | No | — | — |
| storage_mode | text | No | — | — |
| opaque_ref | text | No | — | — |
| key_version | text | Yes | — | — |
| status | text | No | active | — |
| revision | bigint | No | 1 | — |
| last_used_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** owner_id,site_id,label
- **Additional indexes:** site_id,status
- **Checks/invariants:** storage_mode: local_keyring / encrypted_cloud; status: active / revoked / missing

### 20. credential_grants (T)

Scoped credential grant. **Features:** F18

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| credential_id | uuid | No | — | FK (workspace_id,credential_id) → credential_refs(workspace_id,id) |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| granted_by | uuid | No | — | FK (workspace_id,granted_by) → memberships(workspace_id,id) |
| allowed_ops | jsonb | No | — | — |
| expires_at | timestamptz | Yes | — | — |
| revoked_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** credential_id,member_id
- **Additional indexes:** member_id
- **Checks/invariants:** Common constraints apply

### 21. model_preferences (T)

Workspace/member routing preference. **Features:** F17

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | Yes | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| preference | text | No | — | — |
| model_id | uuid | Yes | — | FK model_catalog(id) (global) |
| inference_mode | inference_mode | No | — | — |
| allowed_providers | jsonb | No | — | — |
| limits | jsonb | No | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** member_id NULLS NOT DISTINCT
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** preference: auto / local / explicit

### 22. provider_connections (T)

Provider key reference and privacy eligibility. **Features:** F17, F18

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| provider | text | No | — | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| key_ref | text | Yes | — | — |
| status | text | No | disabled | — |
| allowed_classes | jsonb | No | — | — |
| quota_config | jsonb | No | — | — |
| verified_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** provider
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** status: disabled / ready / blocked / expired

### 23. artifacts (T)

Private staged blob metadata. **Features:** F03, F05, F10, F11, F13, F16, F25

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | Yes | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| kind | text | No | — | — |
| storage_backend | text | No | — | — |
| object_key | text | No | — | — |
| media_type | text | No | — | — |
| bytes | bigint | No | — | — |
| digest | bytea (32 bytes) | Yes | — | — |
| privacy | privacy_class | No | — | — |
| status | text | No | staged | — |
| expires_at | timestamptz | Yes | — | — |
| deleted_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** object_key
- **Additional indexes:** kind,created_at DESC; expires_at WHERE deleted_at IS NULL
- **Checks/invariants:** bytes>=0; ready requires digest; status: staged / ready / quarantined / deleted

### 24. tasks (T)

Natural language intent. **Features:** F01, F02, F03, F04, F09, F10

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| title | text | No | — | — |
| goal | text | No | — | — |
| locale | text | No | en | — |
| privacy | privacy_class | No | — | — |
| browser_mode | browser_mode | No | — | — |
| inference_mode | inference_mode | No | — | — |
| status | text | No | draft | — |
| output_spec | jsonb | No | — | — |
| limits | jsonb | No | — | — |
| revision | bigint | No | 1 | — |
| parent_task_id | uuid | Yes | — | FK (workspace_id,parent_task_id) → tasks(workspace_id,id) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** owner_id,created_at DESC; status
- **Checks/invariants:** status: draft / clarifying / planning / planned / archived

### 25. task_sites (T)

Allowed task origins. **Features:** F02, F04

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| task_id | uuid | No | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| site_id | uuid | No | — | FK (workspace_id,site_id) → site_scopes(workspace_id,id) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** task_id,site_id
- **Additional indexes:** site_id
- **Checks/invariants:** Common constraints apply

### 26. task_inputs (T)

Typed input, no secret values. **Features:** F02, F03, F09

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| task_id | uuid | No | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| name | text | No | — | — |
| kind | text | No | — | — |
| value | jsonb | Yes | — | — |
| artifact_id | uuid | Yes | — | FK (workspace_id,artifact_id) → artifacts(workspace_id,id) |
| credential_id | uuid | Yes | — | FK (workspace_id,credential_id) → credential_refs(workspace_id,id) |
| privacy | privacy_class | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** task_id,name
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** exactly one of value,artifact_id,credential_id

### 27. voice_transcripts (T)

Opt-in voice transcription. **Features:** F03

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| task_id | uuid | Yes | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| audio_id | uuid | Yes | — | FK (workspace_id,audio_id) → artifacts(workspace_id,id) |
| locale | text | No | — | — |
| transcript | text | Yes | — | — |
| status | text | No | pending | — |
| model_id | uuid | Yes | — | FK model_catalog(id) (global) |
| consent_at | timestamptz | No | — | — |
| confirmed_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** owner_id,created_at DESC
- **Checks/invariants:** status: pending / ready / failed / confirmed / deleted

### 28. clarifications (T)

Question and user answer. **Features:** F02, F04

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| task_id | uuid | No | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| question | text | No | — | — |
| answer | jsonb | Yes | — | — |
| required | boolean | No | true | — |
| answered_by | uuid | Yes | — | FK (workspace_id,answered_by) → memberships(workspace_id,id) |
| answered_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** task_id,created_at
- **Checks/invariants:** answer and answered_at both present or both absent

### 29. workflows (T)

Workflow root. **Features:** F12, F13, F14

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| name | text | No | — | — |
| description | text | No | — | — |
| status | text | No | draft | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** owner_id,updated_at DESC
- **Checks/invariants:** status: draft / published / archived

### 30. workflow_versions (T)

Typed graph, immutable once published. **Features:** F12, F13, F14, F15

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| workflow_id | uuid | No | — | FK (workspace_id,workflow_id) → workflows(workspace_id,id) |
| version | integer | No | — | — |
| author_id | uuid | No | — | FK (workspace_id,author_id) → memberships(workspace_id,id) |
| graph | jsonb | No | — | — |
| input_schema | jsonb | No | — | — |
| output_schema | jsonb | No | — | — |
| validation | jsonb | No | — | — |
| status | text | No | draft | — |
| digest | bytea (32 bytes) | Yes | — | — |
| published_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** workflow_id,version
- **Additional indexes:** workflow_id,status
- **Checks/invariants:** version>0; status: draft / published / retired; published requires digest

### 31. templates (T)

Curated published workflow version. **Features:** F14

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| workflow_version_id | uuid | No | — | FK (workspace_id,workflow_version_id) → workflow_versions(workspace_id,id) |
| name | text | No | — | — |
| category | text | No | — | — |
| description | text | No | — | — |
| tags | jsonb | No | — | — |
| visibility | text | No | — | — |
| status | text | No | active | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** name
- **Additional indexes:** category,status
- **Checks/invariants:** visibility: private / workspace; status: active / retired

### 32. plan_versions (A)

Immutable compiled plan. **Features:** F04, F12, F24

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| task_id | uuid | No | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| version | integer | No | — | — |
| intent_revision | bigint | No | — | — |
| policy_id | uuid | No | — | FK (workspace_id,policy_id) → policy_versions(workspace_id,id) |
| workflow_version_id | uuid | Yes | — | FK (workspace_id,workflow_version_id) → workflow_versions(workspace_id,id) |
| graph | jsonb | No | — | — |
| expected_output | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |
| authored_by | uuid | Yes | — | FK (workspace_id,authored_by) → memberships(workspace_id,id) |
| model_id | uuid | Yes | — | FK model_catalog(id) (global) |

- **PK:** (workspace_id,id)
- **Additional unique keys:** task_id,version; task_id,id
- **Additional indexes:** task_id,created_at DESC
- **Checks/invariants:** version>0

### 33. plan_confirmations (A)

Exact digest review. **Features:** F04

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| plan_id | uuid | No | — | FK (workspace_id,plan_id) → plan_versions(workspace_id,id) |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| digest | bytea (32 bytes) | No | — | — |
| decision | text | No | — | — |
| expires_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** plan_id,created_at DESC
- **Checks/invariants:** decision: confirm / reject / revoke

### 34. employees (T)

Finite digital employee duties. **Features:** F21

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| name | text | No | — | — |
| goal | text | No | — | — |
| allowed_scope | jsonb | No | — | — |
| limits | jsonb | No | — | — |
| status | text | No | draft | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** status
- **Checks/invariants:** status: draft / active / paused / stopped

### 35. schedules (T)

Scheduled or webhook trigger. **Features:** F15, F21

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| workflow_version_id | uuid | No | — | FK (workspace_id,workflow_version_id) → workflow_versions(workspace_id,id) |
| employee_id | uuid | Yes | — | FK (workspace_id,employee_id) → employees(workspace_id,id) |
| name | text | No | — | — |
| trigger_type | text | No | — | — |
| expression | text | Yes | — | — |
| timezone | text | No | UTC | — |
| next_due_at | timestamptz | Yes | — | — |
| end_at | timestamptz | Yes | — | — |
| max_runs | integer | Yes | — | — |
| config | jsonb | No | — | — |
| enabled | boolean | No | false | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** next_due_at WHERE enabled; owner_id
- **Checks/invariants:** trigger_type: once / cron / webhook; max_runs>0 if set

### 36. trigger_occurrences (T)

Deduplicated trigger fire. **Features:** F15, F21

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| schedule_id | uuid | No | — | FK (workspace_id,schedule_id) → schedules(workspace_id,id) |
| occurrence_key | text | No | — | — |
| due_at | timestamptz | No | — | — |
| payload | jsonb | Yes | — | — |
| status | text | No | pending | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** schedule_id,occurrence_key
- **Additional indexes:** schedule_id,due_at
- **Checks/invariants:** status: pending / dispatched / blocked / skipped

### 37. goal_monitors (T)

Finite condition polling. **Features:** F23, F21

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| employee_id | uuid | Yes | — | FK (workspace_id,employee_id) → employees(workspace_id,id) |
| workflow_version_id | uuid | No | — | FK (workspace_id,workflow_version_id) → workflow_versions(workspace_id,id) |
| name | text | No | — | — |
| condition_spec | jsonb | No | — | — |
| interval_seconds | integer | No | — | — |
| deadline | timestamptz | No | — | — |
| max_checks | integer | No | — | — |
| checks_done | integer | No | 0 | — |
| next_check_at | timestamptz | Yes | — | — |
| status | text | No | paused | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** next_check_at WHERE status=active
- **Checks/invariants:** interval_seconds>0; max_checks>0; checks_done<=max_checks; status: active / paused / met / expired / stopped / blocked

### 38. runs (T)

Pinned immutable plan execution. **Features:** F01, F06, F07, F16, F21, F23, F24, F25, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| task_id | uuid | No | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| plan_id | uuid | No | — | FK (workspace_id,plan_id) → plan_versions(workspace_id,id) |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| policy_id | uuid | No | — | FK (workspace_id,policy_id) → policy_versions(workspace_id,id) |
| parent_run_id | uuid | Yes | — | FK (workspace_id,parent_run_id) → runs(workspace_id,id) |
| occurrence_id | uuid | Yes | — | FK (workspace_id,occurrence_id) → trigger_occurrences(workspace_id,id) |
| goal_id | uuid | Yes | — | FK (workspace_id,goal_id) → goal_monitors(workspace_id,id) |
| employee_id | uuid | Yes | — | FK (workspace_id,employee_id) → employees(workspace_id,id) |
| kind | text | No | — | — |
| status | run_state | No | — | — |
| verification | verification_state | No | unknown | — |
| browser_mode | browser_mode | No | — | — |
| inference_mode | inference_mode | No | — | — |
| revision | bigint | No | 1 | — |
| last_seq | bigint | No | 0 | — |
| control_epoch | bigint | No | 1 | — |
| cancel_requested_at | timestamptz | Yes | — | — |
| started_at | timestamptz | Yes | — | — |
| ended_at | timestamptz | Yes | — | — |
| deadline | timestamptz | No | — | — |
| result_summary | jsonb | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** occurrence_id WHERE occurrence_id IS NOT NULL
- **Additional indexes:** status,created_at DESC; owner_id,created_at DESC; task_id,created_at DESC
- **Checks/invariants:** kind: real / dry_run; composite FK (workspace_id,task_id,plan_id)→plan_versions(workspace_id,task_id,id)

### 39. browser_sessions (T)

Exclusive execution session. **Features:** F05, F07, F09

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| device_id | uuid | No | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| site_id | uuid | Yes | — | FK (workspace_id,site_id) → site_scopes(workspace_id,id) |
| credential_id | uuid | Yes | — | FK (workspace_id,credential_id) → credential_refs(workspace_id,id) |
| mode | browser_mode | No | — | — |
| status | text | No | reserved | — |
| control_epoch | bigint | No | — | — |
| owner_kind | text | No | agent | — |
| session_ref | text | No | — | — |
| current_origin | text | Yes | — | — |
| last_seen_at | timestamptz | Yes | — | — |
| expires_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id WHERE status IN (reserved,active,manual,reconciling); id,run_id
- **Additional indexes:** device_id,status
- **Checks/invariants:** status: reserved / active / manual / reconciling / closed / expired; owner_kind: agent / human / none

### 40. browser_observations (A)

Redacted DOM and screenshot references. **Features:** F05, F09, F10, F25

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| session_id | uuid | No | — | FK (workspace_id,session_id) → browser_sessions(workspace_id,id) |
| revision | bigint | No | — | — |
| page_ref | text | No | — | — |
| origin | text | No | — | — |
| frame_ref | text | No | — | — |
| dom | jsonb | Yes | — | — |
| screenshot_id | uuid | Yes | — | FK (workspace_id,screenshot_id) → artifacts(workspace_id,id) |
| observed_at | timestamptz | No | — | — |
| expires_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** session_id,revision; id,session_id
- **Additional indexes:** session_id,observed_at DESC
- **Checks/invariants:** Common constraints apply

### 41. run_steps (T)

Runtime node state. **Features:** F06, F09, F10, F28

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| node_key | text | No | — | — |
| status | text | No | pending | — |
| ordinal | integer | No | — | — |
| attempt_count | integer | No | 0 | — |
| input | jsonb | Yes | — | — |
| output | jsonb | Yes | — | — |
| started_at | timestamptz | Yes | — | — |
| ended_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id,node_key; id,run_id
- **Additional indexes:** run_id,ordinal
- **Checks/invariants:** status: pending / running / waiting / completed / failed / skipped / blocked

### 42. run_items (T)

Stable per-record outcome. **Features:** F09, F10, F25, F29

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| step_id | uuid | Yes | — | FK (workspace_id,step_id) → run_steps(workspace_id,id) |
| item_key | text | No | — | — |
| source_ref | jsonb | No | — | — |
| state | text | No | pending | — |
| verification | verification_state | No | unknown | — |
| attempt_count | integer | No | 0 | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id,item_key; id,run_id
- **Additional indexes:** run_id,state
- **Checks/invariants:** state: pending / processing / done / failed / skipped / unknown; same-run step

### 43. agent_subtasks (T)

Scoped specialist delegation. **Features:** F28

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| step_id | uuid | Yes | — | FK (workspace_id,step_id) → run_steps(workspace_id,id) |
| parent_id | uuid | Yes | — | FK (workspace_id,parent_id) → agent_subtasks(workspace_id,id) |
| agent_kind | text | No | — | — |
| scope | jsonb | No | — | — |
| status | text | No | pending | — |
| attempt | integer | No | 0 | — |
| result | jsonb | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** id,run_id
- **Additional indexes:** run_id,status
- **Checks/invariants:** agent_kind: planner / navigator / extractor / verifier / recovery / reporter; status: pending / running / completed / failed / cancelled; same-run parent/step

### 44. jobs (T)

Persistent due job and lease fence. **Features:** F06, F15, F21, F23, F28

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | Yes | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| kind | text | No | — | — |
| dedupe_key | text | No | — | — |
| payload | jsonb | No | — | — |
| due_at | timestamptz | No | — | — |
| deadline | timestamptz | No | — | — |
| status | text | No | queued | — |
| worker_id | uuid | Yes | — | FK (workspace_id,worker_id) → devices(workspace_id,id) |
| lease_until | timestamptz | Yes | — | — |
| fence | bigint | No | 0 | — |
| attempts | integer | No | 0 | — |
| max_attempts | integer | No | — | — |
| last_error | text | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** dedupe_key
- **Additional indexes:** due_at,id WHERE status=queued; lease_until,id WHERE status=leased; run_id
- **Checks/invariants:** status: queued / leased / done / dead / cancelled; attempts<=max_attempts; item requires run and same-run item

### 45. action_proposals (A)

Normalized typed action intent. **Features:** F07, F08, F09, F24

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| step_id | uuid | No | — | FK (workspace_id,step_id) → run_steps(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| session_id | uuid | No | — | FK (workspace_id,session_id) → browser_sessions(workspace_id,id) |
| observation_id | uuid | No | — | FK (workspace_id,observation_id) → browser_observations(workspace_id,id) |
| action_kind | text | No | — | — |
| target | jsonb | No | — | — |
| parameters | jsonb | No | — | — |
| expected_postcondition | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** id,run_id
- **Additional indexes:** run_id,created_at
- **Checks/invariants:** same-run step/item/session; observation belongs to session

### 46. policy_decisions (A)

Deterministic policy result. **Features:** F08, F09, F24

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| proposal_id | uuid | No | — | FK (workspace_id,proposal_id) → action_proposals(workspace_id,id) |
| policy_id | uuid | No | — | FK (workspace_id,policy_id) → policy_versions(workspace_id,id) |
| effect | risk_class | No | — | — |
| decision | text | No | — | — |
| reason_code | text | No | — | — |
| constraints | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** id,proposal_id
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** decision: allow / deny / require_approval

### 47. approval_requests (T)

Exact review and one-use state. **Features:** F08

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| proposal_id | uuid | No | — | FK (workspace_id,proposal_id) → action_proposals(workspace_id,id) |
| decision_id | uuid | No | — | FK (workspace_id,decision_id) → policy_decisions(workspace_id,id) |
| requested_by | uuid | Yes | — | FK (workspace_id,requested_by) → memberships(workspace_id,id) |
| assigned_reviewer | uuid | Yes | — | FK (workspace_id,assigned_reviewer) → memberships(workspace_id,id) |
| digest | bytea (32 bytes) | No | — | — |
| diff | jsonb | No | — | — |
| nonce_hash | bytea (32 bytes) | No | — | — |
| status | text | No | pending | — |
| expires_at | timestamptz | No | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** nonce_hash
- **Additional indexes:** status,expires_at; assigned_reviewer,status
- **Checks/invariants:** status: pending / approved / rejected / expired / revoked / consumed; decision matches proposal

### 48. approval_decisions (A)

Human decision. **Features:** F08

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| request_id | uuid | No | — | FK (workspace_id,request_id) → approval_requests(workspace_id,id) |
| reviewer_id | uuid | No | — | FK (workspace_id,reviewer_id) → memberships(workspace_id,id) |
| decision | text | No | — | — |
| digest | bytea (32 bytes) | No | — | — |
| reason | text | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** request_id
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** decision: approve / reject / request_revision

### 49. action_grants (T)

One-use short-lived scoped grant. **Features:** F07, F08, F09

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| proposal_id | uuid | No | — | FK (workspace_id,proposal_id) → action_proposals(workspace_id,id) |
| policy_decision_id | uuid | No | — | FK (workspace_id,policy_decision_id) → policy_decisions(workspace_id,id) |
| approval_id | uuid | Yes | — | FK (workspace_id,approval_id) → approval_requests(workspace_id,id) |
| job_id | uuid | No | — | FK (workspace_id,job_id) → jobs(workspace_id,id) |
| device_id | uuid | No | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| token_hash | bytea (32 bytes) | No | — | — |
| digest | bytea (32 bytes) | No | — | — |
| fence | bigint | No | — | — |
| control_epoch | bigint | No | — | — |
| expires_at | timestamptz | No | — | — |
| used_at | timestamptz | Yes | — | — |
| revoked_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** token_hash
- **Additional indexes:** proposal_id; expires_at
- **Checks/invariants:** fence>0; control_epoch>0; policy decision matches proposal

### 50. action_attempts (T)

Write-ahead external dispatch and observed effect. **Features:** F06, F09, F25, F26, F29

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| grant_id | uuid | No | — | FK (workspace_id,grant_id) → action_grants(workspace_id,id) |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| proposal_id | uuid | No | — | FK (workspace_id,proposal_id) → action_proposals(workspace_id,id) |
| attempt_no | integer | No | — | — |
| status | text | No | prepared | — |
| effect | effect_state | No | not_started | — |
| runner_message_id | uuid | Yes | — | — |
| before_ref | jsonb | Yes | — | — |
| after_ref | jsonb | Yes | — | — |
| dispatch_at | timestamptz | Yes | — | — |
| finished_at | timestamptz | Yes | — | — |
| safe_error | jsonb | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** grant_id; proposal_id,attempt_no; runner_message_id WHERE runner_message_id IS NOT NULL
- **Additional indexes:** run_id,status
- **Checks/invariants:** status: prepared / dispatched / reported / reconciling / closed; attempt_no>0; same-run proposal

### 51. run_checkpoints (A)

Durable orchestration checkpoint. **Features:** F06, F16, F26

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| action_attempt_id | uuid | Yes | — | FK (workspace_id,action_attempt_id) → action_attempts(workspace_id,id) |
| seq | bigint | No | — | — |
| state | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id,seq
- **Additional indexes:** run_id,seq DESC
- **Checks/invariants:** Common constraints apply

### 52. run_events (A)

Monotonic redacted run stream. **Features:** F05, F06, F16, F28, F29

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| seq | bigint | No | — | — |
| revision | bigint | No | — | — |
| event_type | text | No | — | — |
| payload | jsonb | No | — | — |
| actor_id | uuid | Yes | — | FK (workspace_id,actor_id) → memberships(workspace_id,id) |
| correlation_id | uuid | No | — | — |
| occurred_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id,seq
- **Additional indexes:** run_id,seq DESC
- **Checks/invariants:** seq>0; revision>0

### 53. outbox (T)

Transactional delivery ledger. **Features:** F06, F19

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| event_id | uuid | Yes | — | FK (workspace_id,event_id) → run_events(workspace_id,id) |
| kind | text | No | — | — |
| aggregate_id | uuid | No | — | — |
| payload | jsonb | No | — | — |
| dedupe_key | text | No | — | — |
| destination | text | No | — | — |
| status | text | No | pending | — |
| available_at | timestamptz | No | — | — |
| attempts | integer | No | 0 | — |
| delivered_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** dedupe_key
- **Additional indexes:** available_at,id WHERE status=pending
- **Checks/invariants:** status: pending / leased / delivered / dead

### 54. control_commands (T)

Idempotent safe-boundary control. **Features:** F07

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| requested_by | uuid | No | — | FK (workspace_id,requested_by) → memberships(workspace_id,id) |
| command | text | No | — | — |
| expected_revision | bigint | No | — | — |
| expected_epoch | bigint | No | — | — |
| payload | jsonb | No | — | — |
| status | text | No | pending | — |
| result | jsonb | Yes | — | — |
| applied_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** run_id,status,created_at
- **Checks/invariants:** command: pause / resume / cancel / takeover / handback; status: pending / applied / rejected / expired

### 55. datasets (T)

Typed dataset schema and coverage. **Features:** F10, F11, F25

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| name | text | No | — | — |
| schema_version | integer | No | — | — |
| field_schema | jsonb | No | — | — |
| coverage | jsonb | No | — | — |
| verification | verification_state | No | unknown | — |
| status | text | No | building | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** id,run_id
- **Additional indexes:** run_id; created_at DESC,id DESC; status,created_at DESC (v1.1 workspace list)
- **Checks/invariants:** status: building / ready / partial / deleted

### 56. dataset_rows (T)

Typed record and source lineage. **Features:** F10, F11, F25

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| dataset_id | uuid | No | — | FK (workspace_id,dataset_id) → datasets(workspace_id,id) |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| source_key | text | No | — | — |
| values_json | jsonb | No | — | — |
| missing_fields | jsonb | No | — | — |
| source_ref | jsonb | No | — | — |
| verification | verification_state | No | unknown | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** dataset_id,source_key
- **Additional indexes:** dataset_id,created_at,id
- **Checks/invariants:** same-run dataset/item

### 57. form_mappings (T)

Confirmed field mappings. **Features:** F09

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| step_id | uuid | No | — | FK (workspace_id,step_id) → run_steps(workspace_id,id) |
| field_key | text | No | — | — |
| target | jsonb | No | — | — |
| value_ref | jsonb | No | — | — |
| confidence | numeric(20,6) | No | — | — |
| status | text | No | proposed | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** step_id,field_key
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** 0<=confidence<=1; status: proposed / confirmed / rejected / applied

### 58. reports (T)

Validated report metadata. **Features:** F11, F16, F25, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| dataset_id | uuid | Yes | — | FK (workspace_id,dataset_id) → datasets(workspace_id,id) |
| artifact_id | uuid | Yes | — | FK (workspace_id,artifact_id) → artifacts(workspace_id,id) |
| format | text | No | — | — |
| schema_version | integer | No | — | — |
| parameters | jsonb | No | — | — |
| status | text | No | pending | — |
| verification | verification_state | No | unknown | — |
| coverage | jsonb | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** run_id,created_at DESC; created_at DESC,id DESC; format,status,created_at DESC (v1.1 workspace list)
- **Checks/invariants:** format: xlsx / csv / pdf / json; status: pending / ready / failed / deleted; ready requires artifact; same-run dataset

### 59. recordings (T)

Opt-in authorized tab recording. **Features:** F13

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| device_id | uuid | No | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| site_id | uuid | No | — | FK (workspace_id,site_id) → site_scopes(workspace_id,id) |
| name | text | No | — | — |
| consent_at | timestamptz | No | — | — |
| status | text | No | recording | — |
| workflow_id | uuid | Yes | — | FK (workspace_id,workflow_id) → workflows(workspace_id,id) |
| started_at | timestamptz | No | — | — |
| stopped_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** owner_id,created_at DESC
- **Checks/invariants:** status: recording / stopped / converted / discarded

### 60. recording_events (A)

Sanitized user action. **Features:** F13

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| recording_id | uuid | No | — | FK (workspace_id,recording_id) → recordings(workspace_id,id) |
| seq | bigint | No | — | — |
| action_kind | text | No | — | — |
| target | jsonb | No | — | — |
| value_placeholder | text | Yes | — | — |
| occurred_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** recording_id,seq
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** seq>0

### 61. consents (A)

Immutable consent/withdrawal. **Features:** F03, F05, F13, F22, F27

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| kind | text | No | — | — |
| scope | jsonb | No | — | — |
| decision | text | No | — | — |
| expires_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** member_id,kind,created_at DESC
- **Checks/invariants:** decision: grant / withdraw; kind: voice / recording / discovery / correction / cloud_egress / live_capture

### 62. discovery_signals (T)

Opt-in minimized pattern. **Features:** F22

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| site_id | uuid | No | — | FK (workspace_id,site_id) → site_scopes(workspace_id,id) |
| consent_id | uuid | No | — | FK (workspace_id,consent_id) → consents(workspace_id,id) |
| signal | jsonb | No | — | — |
| observed_at | timestamptz | No | — | — |
| expires_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** member_id,observed_at DESC; expires_at
- **Checks/invariants:** Common constraints apply

### 63. discovery_candidates (T)

Suggestion only, no execution. **Features:** F22

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| signal_id | uuid | Yes | — | FK (workspace_id,signal_id) → discovery_signals(workspace_id,id) |
| title | text | No | — | — |
| rationale | text | No | — | — |
| proposal | jsonb | No | — | — |
| status | text | No | new | — |
| workflow_id | uuid | Yes | — | FK (workspace_id,workflow_id) → workflows(workspace_id,id) |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** member_id,status
- **Checks/invariants:** status: new / accepted / dismissed / expired

### 64. monitor_checks (T)

Finite check occurrence. **Features:** F23

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| goal_id | uuid | No | — | FK (workspace_id,goal_id) → goal_monitors(workspace_id,id) |
| run_id | uuid | Yes | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| check_no | integer | No | — | — |
| due_at | timestamptz | No | — | — |
| result | verification_state | No | unknown | — |
| condition_result | jsonb | Yes | — | — |
| status | text | No | pending | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** goal_id,check_no
- **Additional indexes:** goal_id,due_at DESC
- **Checks/invariants:** check_no>0; status: pending / complete / blocked / failed

### 65. simulations (T)

Dry-run predictions only. **Features:** F24

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| plan_id | uuid | No | — | FK (workspace_id,plan_id) → plan_versions(workspace_id,id) |
| predicted_changes | jsonb | No | — | — |
| assumptions | jsonb | No | — | — |
| limitations | jsonb | No | — | — |
| status | text | No | pending | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** status: pending / ready / failed; run.kind=dry_run

### 66. evidence (A)

Sanitized evidence and source receipt. **Features:** F16, F25, F26

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| attempt_id | uuid | Yes | — | FK (workspace_id,attempt_id) → action_attempts(workspace_id,id) |
| observation_id | uuid | Yes | — | FK (workspace_id,observation_id) → browser_observations(workspace_id,id) |
| artifact_id | uuid | Yes | — | FK (workspace_id,artifact_id) → artifacts(workspace_id,id) |
| kind | text | No | — | — |
| source_ref | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |
| captured_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** run_id,captured_at
- **Checks/invariants:** same-run item/attempt/observation

### 67. verification_checks (A)

Independent check and coverage. **Features:** F25

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| evidence_id | uuid | Yes | — | FK (workspace_id,evidence_id) → evidence(workspace_id,id) |
| method | text | No | — | — |
| expected | jsonb | No | — | — |
| observed | jsonb | Yes | — | — |
| outcome | verification_state | No | — | — |
| coverage | jsonb | No | — | — |
| verifier | text | No | — | — |
| checked_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** run_id,outcome
- **Checks/invariants:** same-run item/evidence

### 68. change_receipts (A)

Verified external effect and inverse. **Features:** F26

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| attempt_id | uuid | No | — | FK (workspace_id,attempt_id) → action_attempts(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| before_state | jsonb | Yes | — | — |
| after_state | jsonb | Yes | — | — |
| target_ref | jsonb | No | — | — |
| effect | effect_state | No | — | — |
| reversible | boolean | No | false | — |
| compensation_spec | jsonb | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** attempt_id
- **Additional indexes:** created_at DESC,id DESC; reversible,created_at DESC (v1.1 workspace list)
- **Checks/invariants:** reversible requires compensation and before/after; same-run item/attempt

### 69. recovery_requests (T)

Compensation preview, never overwrite original. **Features:** F26

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| change_id | uuid | No | — | FK (workspace_id,change_id) → change_receipts(workspace_id,id) |
| requested_by | uuid | No | — | FK (workspace_id,requested_by) → memberships(workspace_id,id) |
| preview | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |
| recovery_run_id | uuid | Yes | — | FK (workspace_id,recovery_run_id) → runs(workspace_id,id) |
| status | text | No | proposed | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** status,created_at DESC
- **Checks/invariants:** status: proposed / approved / executing / verified / conflict / failed / rejected

### 70. corrections (T)

User feedback candidate. **Features:** F27

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| step_id | uuid | Yes | — | FK (workspace_id,step_id) → run_steps(workspace_id,id) |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| consent_id | uuid | No | — | FK (workspace_id,consent_id) → consents(workspace_id,id) |
| correction | jsonb | No | — | — |
| status | text | No | proposed | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** status,created_at DESC
- **Checks/invariants:** status: proposed / accepted / rejected / withdrawn; same-run step

### 71. skills (T)

Reusable rule family. **Features:** F27

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| site_id | uuid | No | — | FK (workspace_id,site_id) → site_scopes(workspace_id,id) |
| name | text | No | — | — |
| status | text | No | draft | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** site_id,status
- **Checks/invariants:** status: draft / active / disabled / archived

### 72. skill_versions (T)

Reviewed matcher and rules. **Features:** F27

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| skill_id | uuid | No | — | FK (workspace_id,skill_id) → skills(workspace_id,id) |
| correction_id | uuid | Yes | — | FK (workspace_id,correction_id) → corrections(workspace_id,id) |
| version | integer | No | — | — |
| matcher | jsonb | No | — | — |
| rules | jsonb | No | — | — |
| tests | jsonb | No | — | — |
| digest | bytea (32 bytes) | No | — | — |
| status | text | No | draft | — |
| approved_by | uuid | Yes | — | FK (workspace_id,approved_by) → memberships(workspace_id,id) |
| approved_at | timestamptz | Yes | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** skill_id,version
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** version>0; status: draft / approved / retired; approved requires reviewer/time

### 73. run_skill_uses (A)

Pinned skill use. **Features:** F27

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| skill_version_id | uuid | No | — | FK (workspace_id,skill_version_id) → skill_versions(workspace_id,id) |
| step_id | uuid | Yes | — | FK (workspace_id,step_id) → run_steps(workspace_id,id) |
| reason | text | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** run_id,skill_version_id,step_id NULLS NOT DISTINCT
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** same-run step

### 74. exceptions (T)

Per-item exception queue. **Features:** F29

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| run_id | uuid | No | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| item_id | uuid | Yes | — | FK (workspace_id,item_id) → run_items(workspace_id,id) |
| attempt_id | uuid | Yes | — | FK (workspace_id,attempt_id) → action_attempts(workspace_id,id) |
| assigned_to | uuid | Yes | — | FK (workspace_id,assigned_to) → memberships(workspace_id,id) |
| code | text | No | — | — |
| severity | text | No | — | — |
| status | text | No | open | — |
| detail | jsonb | No | — | — |
| revision | bigint | No | 1 | — |
| resolved_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** status,severity,created_at DESC; assigned_to,status
- **Checks/invariants:** severity: info / warning / error / critical; status: open / assigned / resolving / resolved / skipped; same-run item/attempt

### 75. exception_resolutions (A)

Human correction- or retry-decision receipt. **Features:** F29

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| exception_id | uuid | No | — | FK (workspace_id,exception_id) → exceptions(workspace_id,id) |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| operation | text | No | — | — |
| reason | text | No | — | — |
| patch | jsonb | Yes | — | — |
| result | jsonb | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** exception_id,created_at
- **Checks/invariants:** operation: assign / correct / skip / retry / reconcile / escalate

### 76. notifications (T)

Recipient inbox. **Features:** F19

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| run_id | uuid | Yes | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| exception_id | uuid | Yes | — | FK (workspace_id,exception_id) → exceptions(workspace_id,id) |
| kind | text | No | — | — |
| title | text | No | — | — |
| body | text | No | — | — |
| data | jsonb | No | — | — |
| read_at | timestamptz | Yes | — | — |
| dedupe_key | text | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** member_id,dedupe_key
- **Additional indexes:** member_id,created_at DESC; member_id,created_at DESC WHERE read_at IS NULL
- **Checks/invariants:** Common constraints apply

### 77. notification_preferences (T)

Opt-in channel. **Features:** F19

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | No | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| channel | text | No | — | — |
| enabled | boolean | No | true | — |
| config | jsonb | No | — | — |
| revision | bigint | No | 1 | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** member_id,channel
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** channel: in_app / email / webhook

### 78. notification_deliveries (T)

Channel delivery status. **Features:** F19

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| notification_id | uuid | No | — | FK (workspace_id,notification_id) → notifications(workspace_id,id) |
| channel | text | No | — | — |
| status | text | No | pending | — |
| attempts | integer | No | 0 | — |
| next_attempt_at | timestamptz | Yes | — | — |
| sent_at | timestamptz | Yes | — | — |
| safe_error | text | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** notification_id,channel
- **Additional indexes:** next_attempt_at,id WHERE status=pending
- **Checks/invariants:** status: pending / sent / failed / blocked

### 79. model_calls (A)

Actual model, latency and provenance. **Features:** F17, F28, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | Yes | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| task_id | uuid | Yes | — | FK (workspace_id,task_id) → tasks(workspace_id,id) |
| agent_id | uuid | Yes | — | FK (workspace_id,agent_id) → agent_subtasks(workspace_id,id) |
| model_id | uuid | No | — | FK model_catalog(id) (global) |
| modality | text | No | — | — |
| privacy | privacy_class | No | — | — |
| route_reason | text | No | — | — |
| input_tokens | bigint | No | 0 | — |
| output_tokens | bigint | No | 0 | — |
| latency_ms | integer | No | — | — |
| status | text | No | — | — |
| correlation_id | uuid | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** run_id,created_at; model_id,created_at
- **Checks/invariants:** same-run agent and task; counts nonnegative

### 80. quota_windows (T)

Free-resource allowance. **Features:** F17, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| provider | text | No | — | — |
| resource | text | No | — | — |
| unit | text | No | — | — |
| window_start | timestamptz | No | — | — |
| window_end | timestamptz | No | — | — |
| hard_limit | numeric(20,6) | No | — | — |
| reserved | numeric(20,6) | No | 0 | — |
| consumed | numeric(20,6) | No | 0 | — |
| source | text | No | — | — |
| checked_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** provider,resource,window_start
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** reserved+consumed<=hard_limit; all nonnegative; window_end>window_start

### 81. resource_reservations (T)

Quota hold and actual usage. **Features:** F17, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| window_id | uuid | No | — | FK (workspace_id,window_id) → quota_windows(workspace_id,id) |
| run_id | uuid | Yes | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| amount | numeric(20,6) | No | — | — |
| consumed | numeric(20,6) | No | 0 | — |
| status | text | No | held | — |
| expires_at | timestamptz | No | — | — |
| dedupe_key | text | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** dedupe_key
- **Additional indexes:** window_id,status; expires_at WHERE status=held
- **Checks/invariants:** amount>0; 0<=consumed<=amount; status: held / settled / released / expired

### 82. usage_events (A)

Measured/estimated resource events. **Features:** F01, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| run_id | uuid | Yes | — | FK (workspace_id,run_id) → runs(workspace_id,id) |
| reservation_id | uuid | Yes | — | FK (workspace_id,reservation_id) → resource_reservations(workspace_id,id) |
| metric | text | No | — | — |
| units | numeric(20,6) | No | — | — |
| unit | text | No | — | — |
| measured | boolean | No | true | — |
| occurred_at | timestamptz | No | — | — |
| source | text | No | — | — |
| dedupe_key | text | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** dedupe_key
- **Additional indexes:** metric,occurred_at; run_id
- **Checks/invariants:** units>=0

### 83. roi_baselines (T)

User-provided manual time baseline. **Features:** F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| owner_id | uuid | No | — | FK (workspace_id,owner_id) → memberships(workspace_id,id) |
| workflow_id | uuid | Yes | — | FK (workspace_id,workflow_id) → workflows(workspace_id,id) |
| name | text | No | — | — |
| manual_minutes | numeric(20,6) | No | — | — |
| hourly_rate | numeric(20,6) | Yes | — | — |
| currency | text | Yes | — | — |
| source | text | No | — | — |
| revision | bigint | No | 1 | — |
| effective_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** workflow_id,effective_at DESC
- **Checks/invariants:** manual_minutes>=0; hourly_rate>=0 if present; currency iff rate

### 84. roi_snapshots (A)

Derived metrics and methodology. **Features:** F01, F30

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| baseline_id | uuid | Yes | — | FK (workspace_id,baseline_id) → roi_baselines(workspace_id,id) |
| window_start | timestamptz | No | — | — |
| window_end | timestamptz | No | — | — |
| metrics | jsonb | No | — | — |
| methodology_version | text | No | — | — |
| input_digest | bytea (32 bytes) | No | — | — |
| estimated | boolean | No | true | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** window_start,window_end
- **Checks/invariants:** window_end>window_start

### 85. audit_events (A)

Redacted security audit. **Features:** F08, F16, F18, F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| actor_id | uuid | Yes | — | FK (workspace_id,actor_id) → memberships(workspace_id,id) |
| device_id | uuid | Yes | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| operation | text | No | — | — |
| resource_kind | text | No | — | — |
| resource_id | uuid | Yes | — | — |
| outcome | text | No | — | — |
| correlation_id | uuid | No | — | — |
| details | jsonb | No | — | — |
| occurred_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** occurred_at DESC; resource_kind,resource_id
- **Checks/invariants:** Common constraints apply

### 86. idempotency_records (T)

Principal/route/key response cache. **Features:** F02, F07, F08, F15

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| principal_key | text | No | — | — |
| route | text | No | — | — |
| idem_key | text | No | — | — |
| request_digest | bytea (32 bytes) | No | — | — |
| response_status | integer | Yes | — | — |
| response_body | jsonb | Yes | — | — |
| expires_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** principal_key,route,idem_key
- **Additional indexes:** expires_at
- **Checks/invariants:** Common constraints apply

### 87. deletion_jobs (T)

Retention and erasure state. **Features:** F16, F18, F20

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| requester_id | uuid | Yes | — | FK (workspace_id,requester_id) → memberships(workspace_id,id) |
| resource_kind | text | No | — | — |
| resource_id | uuid | Yes | — | — |
| reason | text | No | — | — |
| state | text | No | pending | — |
| progress | jsonb | No | — | — |
| expires_at | timestamptz | Yes | — | — |
| completed_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** None
- **Additional indexes:** state,created_at; created_at DESC,id DESC; requester_id,created_at DESC,id DESC (v1.1 workspace list)
- **Checks/invariants:** state: pending / running / blocked / completed / failed

### 88. runner_messages (A)

Deduplicated protocol receipt. **Features:** F05, F06, F07

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| device_id | uuid | No | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| session_id | uuid | Yes | — | FK (workspace_id,session_id) → browser_sessions(workspace_id,id) |
| message_id | uuid | No | — | — |
| direction | text | No | — | — |
| seq | bigint | No | — | — |
| kind | text | No | — | — |
| payload_digest | bytea (32 bytes) | No | — | — |
| correlation_id | uuid | No | — | — |
| result_code | text | Yes | — | — |
| received_at | timestamptz | No | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** device_id,message_id; device_id,direction,seq
- **Additional indexes:** device_id,received_at
- **Checks/invariants:** seq>0; direction: inbound / outbound

### 89. webhook_secrets (T)

Signed trigger key reference. **Features:** F15

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| schedule_id | uuid | No | — | FK (workspace_id,schedule_id) → schedules(workspace_id,id) |
| secret_ref | text | No | — | — |
| key_version | integer | No | — | — |
| status | text | No | active | — |
| rotated_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** schedule_id,key_version
- **Additional indexes:** PK/unique/FK only
- **Checks/invariants:** status: active / revoked

### 90. stream_tickets (T)

One-use hashed stream ticket. **Features:** F05, F06

| Field | PostgreSQL type | NULL | Default | Key/reference |
|---|---|---|---|---|
| workspace_id | uuid | No | — | PK part; FK workspaces(id) |
| id | uuid | No | gen_random_uuid() | PK |
| created_at | timestamptz | No | now() | — |
| updated_at | timestamptz | No | now() | — |
| member_id | uuid | Yes | — | FK (workspace_id,member_id) → memberships(workspace_id,id) |
| device_id | uuid | Yes | — | FK (workspace_id,device_id) → devices(workspace_id,id) |
| audience | text | No | — | — |
| token_hash | bytea (32 bytes) | No | — | — |
| expires_at | timestamptz | No | — | — |
| consumed_at | timestamptz | Yes | — | — |

- **PK:** (workspace_id,id)
- **Additional unique keys:** token_hash
- **Additional indexes:** expires_at
- **Checks/invariants:** exactly one of member_id/device_id


## 4. Cross-table integrity and transactional behavior

For all same-run child references, add the composite FK (workspace_id, child_id, run_id) to parent (workspace_id,id,run_id), creating the latter unique key if required. Apply to steps, items, agents, browser sessions, proposals, action attempts, evidence, datasets; nullable refs use MATCH SIMPLE but required run ID must be present. Observations use (workspace_id,observation_id,session_id)→browser_observations(workspace_id,id,session_id). Approval decision linkage uses (workspace_id,decision_id,proposal_id)→policy_decisions(workspace_id,id,proposal_id), and same for action grant policy_decision_id. Plan linkage uses the compound FK declared in runs. For indirect references (evidence observation via session, action grant job/device/approval/proposal, recovery parent run, notification exception, artifact origin), check matching scope via constraint trigger/locked service transaction. Resource grants with polymorphic IDs validate existing target and workspace by kind; revoke with target. Credential grants require current membership, approved site and operation. Voice/correction/discovery/recording/capture require current matching member consent. Published workflow graph and approved skill rules immutable; graph acyclic, unique nodes, bounded steps and typed action primitives. Run holds exact plan version and policy; re-evaluate latest policy on action, invalidating stale grant if changed.

| Operation | Atomicity and invariant |
|---|---|
| Submit run | Check current intent revision, plan digest/confirmation, site and policy; insert idempotency record, run, job, initial event/outbox atomically. |
| Claim job | Select due row FOR UPDATE SKIP LOCKED, increment fence and attempts, assign worker and lease expiry. Short transaction; no lock across browser or model operations. Expired dispatched write goes to reconciliation, never generic retry. |
| Dispatch | Lock current run/session/job/approval; verify actor, policy revision, device, observation, origin/frame, exact grant digest, deadline, lease/fence/control epoch. Write attempt before dispatch, consume grant/approval once atomically. Runner validates current fence/epoch before action; external effect may remain unknown after crash. |
| Approve | Lock pending request; verify human reviewer assignment, digest/nonce/expiry, plan and current policy; insert decision and transition. Revision request creates new proposal. Service cannot approve. |
| Takeover | Persist command; increment epoch, revoke prior unused grants, request runner safe stop; enter manual only after ack/reconciliation. Handback re-observes page, rechecks scope. |
| Events | Lock run; increment last_seq and revision when state changes; append event and outbox atomic. Deliver at-least-once, dedupe by event id and sequence; consistent snapshot+cursor. |
| Schedule/goal | Unique occurrence key UTC scheduled time or signed webhook event ID; check current owner/permissions, deadlines and max occurrences; create run atomically. DST ambiguity handled by policy stored with schedule (skip nonexistent, first occurrence by default). |
| Artifact/report | Stage privately, validate bytes/hash/MIME/content and spreadsheet formula escape, atomically mark ready after storage commit; clean abandoned staged blobs. |
| Quota | Lock quota window; reserve eligible free units before dispatch; settle/release on result, unknown remains held until reconciled. Provider-wide quota is also checked across tenants; no paid fallback. |
| Recovery | Validate supported inverse and current external state equals before-compensation expectation; new run, new approval and fresh verification. Original history stays unchanged. |
| Erasure | Revoke access first, stage deletion, remove private blobs/derived data and FK children in order, preserve minimum lawful redacted tombstones; never restore secrets to different identity. |

Run state machine: queued→running/blocked/cancelled/expired; running→awaiting_approval/paused/manual_takeover/retrying/reconciling/verifying/failed/blocked; awaiting_approval→running/paused/blocked/cancelled/expired; paused→queued/manual_takeover/cancelled/expired; manual_takeover→paused/reconciling/queued/cancelled; retrying→queued/reconciling/failed; reconciling→running/verifying/blocked/partial/failed/cancelled; verifying→completed/partial/failed/blocked/reconciling. Any nonterminal may request cancellation, actual terminal only at safe boundary with effects reconciled or explicitly unknown. Terminal completed/partial/failed/blocked/cancelled/expired cannot reopen; rerun creates new ID and parent_run_id. Verification pass/fail/unknown separate, item coverage explicit.

## 5. RBAC, RLS and credentials

| Role | Capabilities (scope rules also apply) |
|---|---|
| Owner/admin | workspace.manage, members.manage, policy.manage, provider.manage, vault.manage, retention.manage, audit.read; no implicit external action or approval |
| Operator | task.read/write, plan.confirm, run.start/read/control, data.read, report.create, workflow.read, schedule.manage, employee.manage, goal.manage, discovery.manage, simulation.create, recovery.request, correction.create, exception.resolve, roi.read/write, device.manage (own/assigned) |
| Workflow editor | workflow.read/write/publish, template.manage, recording.manage, skill.manage, correction.read; no implicit execute |
| Approver | approval.read/decide (assigned or expressly scoped); no self-approval for sensitive organization actions by default |
| Viewer/auditor | scoped task/run/workflow/data/report/roi and redacted audit.read as authorized |
| Service/device | job-specific capabilities, device/session/site/grant scope; never role grant or self-approval |

Base membership: own profile, notification preferences, permitted pair/ revoke device, explicit consent. Active membership required, explicit deny and privacy/site policy wins, role union does not grant all resources. Last owner cannot be removed (workspace lock). Approver may not see credentials or unrelated data. Individual owner may explicitly approve if policy permits. Assignment via resource_grants is additional restriction, never privilege escalation. Parent-scope authorization applies to all child rows, files, streams.

| PostgreSQL role | Access |
|---|---|
| zo_owner NOLOGIN | owns objects, not runtime |
| zo_migrator | restricted deployment identity; can assume owner |
| zo_api | restricted CRUD and function grants; no BYPASSRLS; no direct token/secret material |
| zo_worker | lease-specific tenant work; no admin |
| zo_auth | narrow session/identity lookup functions |
| zo_scheduler | narrow claim_due functions; no arbitrary cross-tenant data |
| zo_retention | audited controlled purge only |

Enable and FORCE RLS on every T/A plus workspaces; root policy compares id. Derive tenant/actor from verified session, active membership and service lease; transaction-local context using parameterized set_config only, never client-supplied actor and no direct SQL channel. Absent context => deny; reset at transaction end, test pool reuse. Restricted security-definer bootstrap/membership/claim functions use fixed search_path, fully qualified objects, no PUBLIC execute, narrow return; avoid recursive membership RLS, explicit policy for definer scope. Global catalogs sanitized, no public user/token enumeration. Example policy skeleton (helper functions specified, not implemented):

~~~sql
ALTER TABLE zo.runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE zo.runs FORCE ROW LEVEL SECURITY;
CREATE POLICY run_tenant ON zo.runs AS RESTRICTIVE
 FOR ALL TO zo_api,zo_worker
 USING (workspace_id=zo.ctx_workspace() AND zo.ctx_principal_valid())
 WITH CHECK (workspace_id=zo.ctx_workspace() AND zo.ctx_principal_valid());
CREATE POLICY run_read ON zo.runs FOR SELECT TO zo_api,zo_worker
 USING (zo.can_read_run(workspace_id,id));
CREATE POLICY run_insert ON zo.runs FOR INSERT TO zo_api
 WITH CHECK (zo.can_create_run(workspace_id,task_id,owner_id));
CREATE POLICY run_update ON zo.runs FOR UPDATE TO zo_api,zo_worker
 USING (zo.can_control_run(workspace_id,id))
 WITH CHECK (zo.can_control_run(workspace_id,id));
~~~

Use analogous tenant gate + permissive scoped policies for each table; A SELECT via authorized parent and INSERT via relevant service/human decision function only; REVOKE UPDATE/DELETE.

**Document 05 v1.1 Workspace-Level List RLS Requirements:**
- `zo.datasets` (`GET /datasets`): Restrictive tenant gate + permissive `SELECT` policy requiring `zo.has_capability('data.read') AND zo.can_read_run(workspace_id, run_id)`. Creation/approval capabilities do not grant dataset read access.
- `zo.reports` (`GET /reports`): Restrictive tenant gate + permissive `SELECT` policy requiring `(zo.has_capability('data.read') OR zo.has_capability('report.read')) AND zo.can_read_run(workspace_id, run_id)` and excluding `status = 'deleted'` unless caller holds `audit.read` or `retention.manage`. `report.create` does not implicitly grant read access.
- `zo.change_receipts` (`GET /changes`): Restrictive tenant gate + permissive `SELECT` policy requiring `zo.has_capability('run.read') AND zo.can_read_run(workspace_id, run_id)`. `recovery.request` does not implicitly grant read access.
- `zo.deletion_jobs` (`GET /deletions`): Restrictive tenant gate + permissive `SELECT` policy requiring `zo.has_capability('retention.manage') OR requester_id = zo.ctx_member_id()`. Non-admin members only see their own deletion jobs.

Tables containing token hashes/key refs restricted to dedicated functions; credential material in OS keyring or approved encrypted vault (external key), only opaque references in DB. Password hash Argon2id; access/session/nonce hashes, rotation, expiry. API hides foreign tenant existence incl. FK/unique failures, uses safe logs, no direct blob URLs. RLS is defense in depth, does not cover network or storage permissions. File/stream access reauthorized on each request and revocation.

## 6. Query, retention and deployment design

Use keyset pagination (created_at,id), stream sequence, max 100 page, 500 events batch. Queue due/lease partial indexes shown; cross-workspace claims use dedicated global (due_at,id) and (lease_until,id) predicates in addition to tenant indexes. Keep no broad GIN on sensitive JSON; optional measured index only. Dashboard scoped aggregates; ROI from usage events/baselines, snapshot provenance, measured vs estimated. Formula: saved minutes = baseline per comparable completed item × eligible item count − observed human intervention minutes; total elapsed separately; optional saved labor value = saved minutes/60 × rate, currency required; no invented revenue or provider cost. Track incomplete/failed runs separately.

Suggested pilot retention (not approved policy): frames in memory seconds; staged blobs 1 day; redacted observations/recordings 7 days; task/report/history 30 days; audit 90 days. Policy sets limits by class, consent withdrawal disables future collection and removes eligible derivatives; backups encrypted, restore verified; no raw passwords, OTP, cookie or token content. Soft-delete resource immediately denies access; purger child-first with minimal tombstones. Local-first zero-cost pilot; hosted quotas and availability unverified, pause instead of charging.

Migration sequence: extension/schema/enums → global identity/catalog → RBAC, policy, devices/vault → artifacts/tasks/workflows/plans → schedules/goals/runs → orchestration/events/actions → datasets/reports/evidence/learning/exceptions → quotas/audit/retention/protocol → deferred FK/constraint/index validation → RLS/grants/seed → synthetic fixtures. Self FK after table create; compound unique before dependent FK. Test clean migration and rollback/backup restore; two-tenant isolation of every read/write/stream/artifact, pooled context and revoke, stale fence/epoch/duplicate dispatch, simultaneous claims, approval replay/expiry, dry-run blocks writes, quota concurrency, retention erasure, DST, report lineage and P01–P15 and F01–F30 acceptance. No migration/tests run in this phase.

## 7. Feature traceability

| ID / feature | Primary physical tables |
|---|---|
| F01 — Smart Dashboard | tasks, runs, usage_events, roi_snapshots |
| F02 — Natural Language Task Assistant | site_scopes, tasks, task_sites, task_inputs, clarifications, idempotency_records |
| F03 — Multilingual Voice Commands | artifacts, tasks, task_inputs, voice_transcripts, consents |
| F04 — Task Plan Preview | site_scopes, tasks, task_sites, clarifications, plan_versions, plan_confirmations |
| F05 — Live Browser View | devices, pairing_requests, device_tokens, artifacts, browser_sessions, browser_observations, run_events, consents, runner_messages, stream_tickets |
| F06 — Real-Time Execution Tracker | runs, run_steps, jobs, action_attempts, run_checkpoints, run_events, outbox, runner_messages, stream_tickets |
| F07 — Manual Takeover and Task Controls | site_scopes, devices, pairing_requests, device_tokens, runs, browser_sessions, action_proposals, action_grants, control_commands, idempotency_records, runner_messages |
| F08 — Human Approval Centre | resource_grants, policy_versions, site_scopes, action_proposals, policy_decisions, approval_requests, approval_decisions, action_grants, audit_events, idempotency_records |
| F09 — Intelligent Form Filling | tasks, task_inputs, browser_sessions, browser_observations, run_steps, run_items, action_proposals, policy_decisions, action_grants, action_attempts, form_mappings |
| F10 — Smart Data Extraction | artifacts, tasks, browser_observations, run_steps, run_items, datasets, dataset_rows |
| F11 — Automated Report Generation | artifacts, datasets, dataset_rows, reports |
| F12 — No-Code Workflow Builder | workflows, workflow_versions, plan_versions |
| F13 — Record & Automate | devices, artifacts, workflows, workflow_versions, recordings, recording_events, consents |
| F14 — Workflow Template Library | workflows, workflow_versions, templates |
| F15 — Task Scheduling & Triggers | workflow_versions, schedules, trigger_occurrences, jobs, idempotency_records, webhook_secrets |
| F16 — Task History & Execution Replay | artifacts, runs, run_checkpoints, run_events, reports, evidence, audit_events, deletion_jobs |
| F17 — AI Model Selection | model_catalog, workspace_settings, model_preferences, provider_connections, model_calls, quota_windows, resource_reservations |
| F18 — Secure Credential Vault | site_scopes, credential_refs, credential_grants, provider_connections, audit_events, deletion_jobs |
| F19 — Smart Notifications | outbox, notifications, notification_preferences, notification_deliveries |
| F20 — Team Workspace & Permissions | users, auth_sessions, account_tokens, workspaces, permissions, memberships, roles, role_permissions, member_roles, resource_grants, invitations, policy_versions, workspace_settings, audit_events, deletion_jobs |
| F21 — Digital Employee Mode | employees, schedules, trigger_occurrences, goal_monitors, runs, jobs |
| F22 — Proactive Task Discovery | consents, discovery_signals, discovery_candidates |
| F23 — Goal-Based Continuous Monitoring | goal_monitors, runs, jobs, monitor_checks |
| F24 — What-If Simulation & Dry Run | plan_versions, runs, action_proposals, policy_decisions, simulations |
| F25 — Evidence-Based Task Verification | artifacts, runs, browser_observations, run_items, action_attempts, datasets, dataset_rows, reports, evidence, verification_checks |
| F26 — Intelligent Undo & Recovery | action_attempts, run_checkpoints, evidence, change_receipts, recovery_requests |
| F27 — Teach-by-Correction | consents, corrections, skills, skill_versions, run_skill_uses |
| F28 — Multi-Agent Collaboration | run_steps, agent_subtasks, jobs, run_events, model_calls |
| F29 — Smart Exception Inbox | run_items, action_attempts, run_events, exceptions, exception_resolutions |
| F30 — Automation ROI Intelligence | workspace_settings, runs, reports, model_calls, quota_windows, resource_reservations, usage_events, roi_baselines, roi_snapshots |

**Design inventory:** 90 tables; 1038 specified fields including common columns; 30/30 feature IDs mapped. Generator checked unique field/table names, scalar types and relationship target/scope; not SQL execution or migration verification.

## 8. References and review gates

- [PostgreSQL Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), [CREATE POLICY](https://www.postgresql.org/docs/current/sql-createpolicy.html), [SELECT locking](https://www.postgresql.org/docs/current/sql-select.html) — reviewed 23 Dec 2026; verify chosen PostgreSQL version.
- Phase 1/2 source registers; PRD acceptance requirements.
- Pending decisions: actual hardware, free provider/privacy eligibility, browser/site permission, secure identity recovery, approved retention and organization role separation, hosted database version and worker limits. No claimed production readiness.

**Phase 3A exit:** Database design ready for review alongside 3B. Implementation not started.
