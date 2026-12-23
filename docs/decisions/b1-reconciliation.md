# Z-Operator — B1 Baseline Reconciliation & Clarification

**Company:** z3Connect  
**Baseline Commit:** `a6ae9aa` (`feature/backend-b1-foundation`)  
**Date:** 24 December 2026  
**Purpose:** Resolve the three pre-B2 documentation and safety clarifications before implementing B2.

---

## 1. Exact B1 OpenAPI Endpoint Reconciliation (40 Mounted REST Endpoints)

Verified programmatically directly from `z_operator.main.app.openapi()["paths"]` at commit `a6ae9aa`:

- **Total Mounted B1 REST Endpoints:** **40** (out of 203 in Document 05 v1.1)
  - **Global (§3.1 + v1.1): 15 endpoints**
    1. `GET /api/v1/health/live`
    2. `GET /api/v1/health/ready`
    3. `POST /api/v1/auth/register`
    4. `POST /api/v1/auth/login`
    5. `GET /api/v1/auth/session` *(v1.1 Amendment A)*
    6. `POST /api/v1/auth/renew`
    7. `POST /api/v1/auth/logout`
    8. `GET /api/v1/auth/me`
    9. `PATCH /api/v1/auth/me`
    10. `POST /api/v1/auth/recovery`
    11. `POST /api/v1/auth/reset`
    12. `POST /api/v1/auth/verify-email`
    13. `GET /api/v1/workspaces`
    14. `POST /api/v1/workspaces`
    15. `POST /api/v1/invitations/accept`
    - *Deferred from §3.1 (1 endpoint):* `GET /api/v1/models/catalog` → Milestone **B3**.
  - **Workspace (§3.2 + v1.1): 25 endpoints** (prefixed `/api/v1/workspaces/{workspace_id}`)
    1. `GET /`
    2. `PATCH /`
    3. `GET /me` *(v1.1 Amendment B)*
    4. `GET /settings`
    5. `PATCH /settings`
    6. `GET /policies`
    7. `POST /policies`
    8. `GET /members`
    9. `POST /invitations`
    10. `DELETE /invitations/{invitation_id}`
    11. `PATCH /members/{member_id}`
    12. `GET /roles`
    13. `POST /roles`
    14. `PATCH /roles/{role_id}`
    15. `PUT /members/{member_id}/roles`
    16. `GET /resource-grants`
    17. `POST /resource-grants`
    18. `DELETE /resource-grants/{grant_id}`
    19. `GET /sites`
    20. `POST /sites`
    21. `PATCH /sites/{site_id}`
    22. `GET /consents`
    23. `POST /consents`
    24. `GET /audit`
    25. `GET /operations/{operation_id}`
    - *Deferred from §3.2 (3 endpoints):* `POST /deletions`, `GET /deletions/{id}`, `GET /deletions` *(v1.1)* → Milestone **B7**.

---

## 2. Migration Rollback Verification & Disposable Test DB Guard

- **Disposable Test DB Only:** Destructive rollback verification (`alembic downgrade base` → verify `zo` schema removed → `alembic upgrade head`) is restricted strictly to disposable test databases whose database name ends with `_test` (specifically `z_operator_test`).
- **Enforced Test Guard:** `backend/tests/test_schema_and_rls.py::test_alembic_downgrade_and_reapply_roundtrip` now parses the target SQLAlchemy URL and explicitly asserts `db_name.endswith("_test")` and `db_name != "z_operator_dev"` before invoking `alembic downgrade base`.
- **Development Database Policy:** `z_operator_dev` runs forward migrations (`alembic upgrade head`) only during normal operation; destructive resets are never triggered by automated tests.

---

## 3. Secure Local Authentication Bootstrap & Conditional Email/Token Delivery

- **Controlled Local Owner Bootstrap (Zero Default Passwords):**
  1. Start local PostgreSQL 16.8 on `127.0.0.1:5432` (`E:\pgdata\zoperator`) and apply `alembic upgrade head`.
  2. Start FastAPI on `127.0.0.1:8000` with `ZO_ALLOW_SELF_REGISTRATION=true` for initial local owner creation.
  3. Register the local owner via `POST /api/v1/auth/register` (minimum 12-character password hashed with Argon2id via `argon2-cffi`; no default or hardcoded credentials exist anywhere in code or migrations).
  4. Sign in via `POST /api/v1/auth/login` to receive the `HttpOnly` SameSite session cookie and session-bound HMAC-SHA256 `csrf_token`.
  5. Create the initial workspace via `POST /api/v1/workspaces` (atomically seeds the 6 builtin roles with strict separation of duties, immutable policy v1, and `workspace_settings` with `free_only = true`).
  6. Optionally set `ZO_ALLOW_SELF_REGISTRATION=false` in `backend/.env` once local accounts are provisioned.
- **Conditional Email & Outbound Token Delivery Limitations (Free-Only Pilot):**
  - `POST /api/v1/auth/register`, `POST /api/v1/auth/recovery`, and `POST /api/v1/workspaces/{workspace_id}/invitations` generate cryptographically random tokens and persist **only** their 32-byte SHA-256 hashes in `zo.account_tokens` / `zo.invitations`.
  - Raw tokens are never returned in HTTP responses, logged, or cached in `zo.idempotency_records`.
  - Outbound SMTP/email delivery is intentionally **disabled** in the local zero-cost pilot until an approved free-tier delivery channel passes pilot verification; password reset, email verification, and invitation acceptance endpoints are fully functional and tested via database-backed single-use token verification.
