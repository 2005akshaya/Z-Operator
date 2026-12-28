# Z-Operator regression report

Tested on Windows on the real-user repair branch. Local PostgreSQL on port 55432, Python 3.12, Node 24, Playwright Chromium, production HTTP bundle. The repeatable test commands assume the isolated database and environment in the [local run guide](verified-local-run-guide.md). Run the browser suites sequentially.

## Results

| Command or script | Result | What was checked |
|---|---|---|
| VITE_API_MODE=http with npm run build | Passed | Production bundle built locally |
| npm test -- --maxWorkers=1 | 145 passed across 10 files | Component and wire tests including one-time run date conversion |
| npm run test:e2e | Passed | Fixture workflows and accessibility checks on selected pages, production HTTP default, no preview toolbar or served internal specs |
| e2e/i1_live_foundation.e2e.mjs | Passed | Registration, session restoration, CSRF rotation, cross-tenant denial and cache clearing |
| e2e/i2_core_operator.e2e.mjs | Passed | Worker, extraction, 2 rows, 13 WebSocket events, reconnect and binary exports |
| e2e/i3_extended_features.e2e.mjs | Passed | Dry run, replay, agents, approver revocation, extended API checks and rendering 26 routes |
| e2e/i4_release_audit.e2e.mjs | Passed | 7 viewport sizes, reduced motion, keyboard focus and zero page errors |
| e2e/stabilization_journeys_and_routes.e2e.mjs | Passed | 72 routes and 5 journeys using a mix of API setup and browser interactions, including temporary outage and session recovery |
| npm run test:e2e:user | 4 of 4 suites passed sequentially | [User interactions](real-user-journey-results.md) |
| backend pytest with PostgreSQL | 85 passed, 1 skipped | Includes the employee dispatch regression and hosted configuration checks |
| npm run lint | Passed | ESLint and TypeScript |
| Ruff and mypy | Passed, 67 files checked by mypy | Python static checks |
| node --test tests/extension/*.mjs | 4 passed | Extension unit checks |
| scripts/local/check-env.ps1 | Passed | Tracked-file hygiene and prerequisites |

The first backend run had 84 passes, one failure and one skip. Its employee test assumed the API accepted a backdated one-time schedule. The updated test verifies rejection, creates a future schedule and advances the claim clock. It still requires a blocked occurrence for the paused employee. A second run identified a similar backdated fixture in the historical-records test. After correcting the fixture, the complete suite passed in 249.83 seconds with one opt-in skip. The opt-in Windows HKCU native pilot was excluded from this run. Its earlier manual result is separate.

A combined UI run exposed an intermittent goal revision conflict after the first worker check. The page now checks the current state and the regression test observes the first worker check in another tab before pressing Pause. Earlier runs also exposed a premature history status match, an auth confirmation timeout and one interrupted localhost connection during system suspension. The final run reused the current production HTTP build. See the [final runner summary](evidence/all-user-journeys.summary.json).

## Release assessment

The test CRM and mailbox are local. These tests establish neither remote availability nor compatibility with arbitrary real sites. Hold public release until [hosted checks and credential rotation](remaining-product-gaps.md) are complete. [Runtime limits](runtime-capability-audit.md) / [Demo boundaries](demo-vs-real-functionality.md) / [Defects](defect-register.md) / [Feature matrix](feature-functional-matrix.md) / [Schedule diagnosis](schedule-root-cause.md) / [Control inventory](interactive-control-matrix.md).
