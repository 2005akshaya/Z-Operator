# Phase 1 changes and evidence keys

Commit `dd956bb` on `fix/phase1-account-workspace`. Paths are repository relative. No role grants, route additions, schema changes or deployment changes.

|Key|Files and checks|
|---|---|
|A|Existing `e2e/user-journeys/auth-and-onboarding.e2e.mjs` captured 12 mutations in [updated evidence](../decisions/real-user-e2e/evidence/auth-and-onboarding.evidence.json).|
|B|`backend/tests/test_b1_api.py` now checks site.create and member.update, absence of the invitation token and both CSRF values in audit output, and denial after revocation. Existing schema and email suites cover RLS and identity.|
|C|`e2e/user-journeys/email-access.e2e.mjs` now launches two independent browser processes in succession. Each started signed out. Both membership reads returned 200 on each iteration. Reset returned 204. Prior session returned 401 while the second user's session stayed at 200.|
|T|`e2e/user-journeys/workspace-management.e2e.mjs` adds admin and custom data access checks, mobile audit and menu navigation. [Updated team evidence](../decisions/real-user-e2e/evidence/workspace-management.evidence.json).|
|D|`backend/z_operator/api/routes/tasks.py` and `backend/z_operator/api/routes/notifications_retention.py` repair counts and unread filtering. `src/features/dashboard/DashboardPage.tsx` guards requests, distinguishes unavailable data, counts active states and labels the rolling 24-hour window. `src/app/AppShell.tsx` identifies partial badge counts. Regressions in `backend/tests/test_b2_core_operator.py` and `backend/tests/test_b7_operational_completion.py` verify window exclusion, 10 recent records, one open exception and unread counts of 2 and 0 for different members, then 0 after read-all.|
|H|`e2e/d2_hosted_anonymous.e2e.mjs` checks code-based recovery and horizontal overflow. [Hosted observations](05-hosting-assessment.md).|

Phase 2 on branch feat/phase2-core-execution passed local synthetic journeys B, E, F, G and I with 27 recorded mutations. The full test_b2_core_operator.py module passed four tests. See [Phase 2 evidence](09-phase2-core-execution.md).
