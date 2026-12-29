# Phase 2 checkpoint · Core execution

**Local synthetic core suite PASS.** Branch `feat/phase2-core-execution`, based on Phase 1 commits through `7c02d6c`. Phase 1 hosted checks remain outstanding. No live provider, external website, pilot service or real user was involved.

## Evidence

|Check|Command|Outcome|
|---|---|---|
|Core Chromium journeys| `$env:ZO_PG_PORT_OVERRIDE='45432'; node e2e/user-journeys/core-features-and-persistence.e2e.mjs` | PASS. Five journeys B, E, F, G and I. 27 sanitized mutation records. Real React UI, FastAPI, local PostgreSQL worker and Chromium fixture.|
|Full B2 PostgreSQL module| `.venv\Scripts\pytest.exe -q --tb=short tests/test_b2_core_operator.py -rA` from backend | 4 PASS. Extraction and all report formats, cancellation and tenant denial, worker lease fencing and WebSocket replay, B2 OpenAPI inventory.|
|Earlier focused replay|Three named B2 tests|3 PASS. Repeated in full module.|

Worker job processing, one synthetic due dispatch and authenticated WebSocket activity appear in `test-results/phase2-core.log`. The browser suite modified [sanitized evidence](../decisions/real-user-e2e/evidence/core-features-and-persistence.evidence.json) from 25 to 27 mutations.

## Scope and gaps

Task persistence, plans, a fixture browser run, evidence, history replay, cancellation, data and exports, employee and goal lifecycle, and restart persistence are covered by this suite. It does not prove live planning availability or arbitrary-site execution. Real provider use, actual user's desktop being offline, repeated hosted schedules, or production data were not tested.

No new production defect was isolated in Phase 2, so this checkpoint has no product code fix. The focus was reproducible acceptance evidence from the existing implementation. Remaining broader feature acceptance is tracked in the 50-journey matrix. This local milestone stops here for owner review.
