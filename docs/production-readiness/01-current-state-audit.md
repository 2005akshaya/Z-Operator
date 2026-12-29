# Account and workspace audit · 29 December 2026

**Hold general release.** This checkpoint covers Phase 1. The owner gate in AGENTS.md §4 applies before Phase 2. The original 50 IDs are retained in [the matrix](04-user-journey-matrix.md). No historical pass was promoted to current evidence.

- `git status --short --branch`, `git log -3 --oneline` and `git rev-parse HEAD` showed clean main at `f06b5d2f3dd49715b7bee5c3b6ec602fe3aa0271` matching the local origin/main reference. Remote HEAD was not independently fetched.
- `git switch -c fix/phase1-account-workspace` isolated the changes. Implementation commit `dd956bba853ceb9e29344764593bdf0b8a7758a4` remains local.
- The prior report links deploy `dep-dcpsjetckfvc73cpcs00` to f06b5d2. Current deploy identity remains **BLOCKED** pending Render workspace confirmation. Public HTTPS showed a routing outage and later recovery. See [hosting](05-hosting-assessment.md).

## Executed checks

|Check|Outcome|
|---|---|
|Selected PostgreSQL and account tests|18 PASS. Three of these passed again with extra assertions. Initial new dashboard assertion failed before the fix.|
|Local Chromium|3 suites PASS. Team test first timed out with unintended read permissions in its setup. Corrected and reran.|
|Hosted Chromium|One signed-out suite PASS at two widths. No hosted authenticated journeys or remote mutations.|
|Vitest|179 PASS across 14 files in 114.32 s. Two jsdom navigation warnings.|
|Static checks|TypeScript, scoped Ruff and git diff --check passed. ESLint reported zero errors and ignored three E2E scripts by configuration. All three passed node --check.|

The owner explicitly authorized Phase 2 in a later session message. Phase 1 hosted authentication remains unverified. The Phase 2 local synthetic results follow. See [commands](06-environment-guide.md).
