# Z-Operator — Phase 7 R3: Control, Takeover, Crash Reconciliation & Local Browser Recovery

**Milestone:** R3 (`codex/runner-r3-control-recovery`, base R2 commit `627da2d`)  
**Authority:** Document 11 §3–§4, Document 05 §6.3, Document 04  
**Date:** 24 December 2026  
**REST Contract Impact:** `0` new REST routes (`203/203` preserved; `control.stopped` wired through existing `POST /runner/messages` & `/ws/runner`)

---

## 1. Implemented Components

1. **Runner Control Receipt & Epoch/Fence Validation (`backend/z_operator/application/runner_control.py`, wired into `backend/z_operator/api/routes/devices_runner.py`):**
   - `apply_runner_control_stopped(...)` processes `control.stopped` envelopes over `POST /api/v1/workspaces/{workspace_id}/runner/messages` and `/ws/runner`.
   - Enforces monotonic `control_epoch` (`409 STALE_CONTROL_EPOCH`), active `fence` (`409 STALE_FENCE`), and owning `device_id`.
   - Marks the queued `zo.control_commands` row `'applied'`, transitions `zo.browser_sessions.owner_kind` (`'human'` on takeover, `'none'` on cancel), updates `zo.runs.status` (`'paused'` or `'cancelled'`), and emits `command.changed`, `session.changed`, and `run.state_changed` into `zo.run_events`.
   - Marks any in-flight `unknown_attempt_ids` as `status='reconciling'`, `effect='unknown'` and opens `UNKNOWN_EXTERNAL_EFFECT` exceptions so blind retry is blocked (`409 UNKNOWN_EFFECT_BLOCKED`).

2. **Lost-ACK / Crash Reconciliation (`reconcile_crashed_runner_attempt`):**
   - Uses local SQLite `RunnerAttemptJournal` (`backend/z_operator/application/runner_journal.py`) so duplicate reservations of an interrupted attempt always return `False` (never blindly retries).
   - Performs an independent read-only Playwright Chromium observation (`browser_fixture_status(..., submit=False)`): if the observed state matches `expected_after`, marks the journal `'verified'` and closes the attempt as `'applied'`; otherwise preserves `effect='unknown'` and opens `UNKNOWN_EXTERNAL_EFFECT`.

3. **P08 Real Chromium Guarded Compensation & Conflict Detection (`backend/z_operator/application/fixture_write_browser.py`, `execute_chromium_guarded_compensation`):**
   - Added `'archived'` state and `FixtureConflictError` to the loopback fixture harness and parameterized `_serve_status_fixture(...)`.
   - `browser_fixture_compensate(...)` verifies the pre-compensation state is `'contacted'` before reverting to `'pending'` in Chromium; if an external change (e.g., `'archived'`) is observed, raises `FixtureConflictError` with zero writes (`409 EXTERNAL_CONFLICT`).
   - Records the compensation as an append-only `'compensated'` receipt on a dedicated `recovery_run_id` and single-use compensation grant/attempt, leaving the original `change_receipts` history untouched.

---

## 2. Executed Verification Results

All checks executed against real PostgreSQL 16.8 (`z_operator_test`, `FORCE RLS`, least-privilege `zo_api`/`zo_worker`), Playwright Chromium `145.0.7632.6` (`backend/data/playwright`), and local loopback fixtures (`free_only=true`, zero external site actions):

| Check | Command | Result |
|---|---|---|
| Python lint | `.\.venv\Scripts\ruff.exe check z_operator tests ..\companion` | **Passed** (`0` errors) |
| Python static types | `.\.venv\Scripts\mypy.exe z_operator tests ..\companion` | **Passed** (`84` source files, `0` errors) |
| R0–R3 + B4 real-PG & Chromium suite | `.\.venv\Scripts\pytest.exe -v tests\test_r0_runner_protocol.py tests\test_r1_local_browser.py tests\test_r1_fixture_write.py tests\test_r1_ws_runner.py tests\test_r2_mv3_native.py tests\test_r3_control_recovery.py tests\test_b4_guarded_execution.py` | **18/18 passed** (incl. `2/2` new R3 tests) |
| MV3 extension security tests | `node --test tests\extension\mv3_security.test.mjs` | **4/4 passed** |

### Specific R3 Assertions Verified (`tests/test_r3_control_recovery.py`)
- Stale `control_epoch` rejected with `409 STALE_CONTROL_EPOCH`; stale `fence` rejected with `409 STALE_FENCE`.
- Valid `control.stopped` transitions run to `paused`, transfers session ownership to `human`, opens `UNKNOWN_EXTERNAL_EFFECT`, and blocks blind retry (`409`).
- Real UI `/ws/events` subscriber authenticates via one-use `/stream-tickets` and receives `command.changed`, `session.changed`, and `run.state_changed`.
- Lost-ACK / crash journal prevents duplicate reservation (`reserve()` returns `False`), preserves `unknown` when fixture is unconfirmed (`pending`), and verifies `applied` via independent read-only Chromium observation once `'contacted'` is present.
- P08 real Chromium guarded compensation reverts `contacted -> pending` on a dedicated recovery run with its own single-use approval grant while preserving original history; external conflict (`archived`) blocks with `409 EXTERNAL_CONFLICT` and zero writes.

---

## 3. Scope Boundary & Remaining Gates

- **R4 (Isolated Cloud Browser Runner / `P06` parity)** remains gated and requires explicit owner approval and verified zero-cost remote browser account configuration.
- **I0–I4, Q0–Q4, D0–D3** remain separate gated milestones.
