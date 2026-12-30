# Fixes Implemented · Branch `fix/production-readiness-completion`

All changes below were implemented inside `E:\Zoperator` on branch `fix/production-readiness-completion` (preserving all existing 90-table / 203-endpoint contracts, `zo_api`/`zo_worker` `NOBYPASSRLS` isolation, `free_only = true`, and strict RBAC separation of duties).

## Backend Fixes

- `backend/z_operator/api/routes/tasks.py`: Updated `GET /dashboard` to query `active_runs` independently from `recent_runs` (`LIMIT 10`), query `zo.quota_windows`, and compute real `roi` metrics via `compute_roi_summary(..., persist_snapshot=False)` when the caller holds `roi.read`, `roi.write`, or `audit.read`.
- `backend/z_operator/api/routes/approvals.py`: Updated `GET /approvals` to map `status=history` to decided terminal statuses `('approved', 'rejected', 'expired', 'revoked', 'consumed')`.
- `backend/z_operator/api/routes/workspace.py`: Added `_AUDIT_RESOURCE_ALIASES` in `GET /audit` so UI category filters (`approval`, `credential`, `device`, `member`, `policy`, `provider`, `run`, `task`, `workflow`, `schedule`) return all matching `resource_kind` records while preserving exact `resource_kind` lookups.
- `backend/z_operator/api/routes/roi_usage.py`: Replaced hardcoded `'local_fs'` in `POST /roi/export` with `Depends(get_artifact_store)` and `getattr(store, "backend_name", "local_fs")` so `SupabaseArtifactStore` exports record `'supabase_storage'`.
- `backend/z_operator/application/scheduling_monitoring.py`: Enforced Digital Employee `limits.max_steps` in `_enqueue_pinned_workflow_run` (`EMPLOYEE_STEP_LIMIT_EXCEEDED`).
- `backend/z_operator/infrastructure/db.py`: Tuned `DatabaseRegistry` pool settings (`pool_size=2`, `max_overflow=2`, `pool_timeout=15`, `connect_timeout=10`) for Supabase Session Pooler and Render Free memory constraints.
- `backend/z_operator/main.py` & `backend/z_operator/api/errors.py`: Shared `get_db_registry()` with `EmbeddedWorkerSupervisor` in production lifespan to halve DB connections, and added structured correlation-ID HTTP request & unhandled exception logging without exposing secrets/PII.
- `backend/pyproject.toml`, `companion/pairing.py`, `backend/z_operator/application/public_page.py`, and 7 backend test modules: Added `mypy_path = ".."` and strict Python 3.12 type annotations (`mypy z_operator tests`: `0` errors across `101` files).

## Frontend & Tooling Fixes

- `src/shared/api/httpClient.ts`: Fixed `roiSummaryResponseSchema` fallback `coverage` object to include `missing_fields: []` so `GET /roi/summary` parses cleanly on `/analytics`.
- `src/features/tasks/TaskComposerPage.tsx` & `src/features/tasks/PlanPreviewPage.tsx`: Handled `404` clarification-ID responses from `generatePlan()`, invalidated `['task', activeWorkspaceId, taskId]` after plan compilation, and passed `ifMatch: task?.revision` to `answerClarification()`.
- `src/features/settings/ModelsSettingsPage.tsx`: Capability-gated `providersQuery` and `runsQuery`, aligned non-admin preference reads/writes on `scope=member`, and fixed fallback provider `'local-ollama'` → `'ollama'`.
- `src/features/settings/SecurityPrivacyPage.tsx`: Capability-gated `settingsQuery` and `policiesQuery` to eliminate `403` banners for non-admin members while preserving consent/erasure controls and preview-mode RBAC persona tests.
- `src/features/settings/TeamSettingsPage.tsx`: Gated `workflowsQuery` on `grantOpen && grantKind === 'workflow' && canReadWorkflows`.
- `src/features/settings/VaultPage.tsx`: Disabled `Grant scoped access` until a target member is loaded/selected.
- `src/features/settings/AuditLogPage.tsx`: Added `task`, `workflow`, and `schedule` filter options.
- `eslint.config.js`: Excluded `test-results/**` and `playwright-report/**` from ESLint scanning.
- `.github/workflows/ci.yml`: Added full CI workflow for frontend (`typecheck`, `eslint`, `vitest`, HTTP `vite build`, MV3 tests, companion packaging) and backend (`ruff`, `mypy`, PostgreSQL 16 `alembic upgrade head`, `pytest`).

## New Regression Tests & E2E Suites Added

- `backend/tests/test_production_readiness_regressions.py` (`3` PostgreSQL/storage/companion-upgrade tests)
- `src/tests/productionReadinessRbac.test.tsx` (`2` capability-gated settings RBAC tests)
- `e2e/user-journeys/extended-business-and-governance.e2e.mjs` (18-journey real-browser Playwright suite added to `e2e/user-journeys/run-all.e2e.mjs`)
- `e2e/user-journeys/_harness.mjs`, `e2e/reader_smoke.py`, `e2e/d2_hosted_anonymous.e2e.mjs`: Added `45432`/`55432` port auto-detection, 70s MV3 service-worker startup timeout, and Render cold-start wake telemetry.
