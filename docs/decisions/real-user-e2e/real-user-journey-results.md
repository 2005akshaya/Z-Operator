# User journeys on the HTTP build

Chromium ran against disposable local web, API and worker processes with PostgreSQL. The test site and accounts are synthetic. The scripts use HTML controls for the interactions below. This is a scoped functional check, with no production traffic.

| Journey | Observed | Evidence |
|---|---|---|
| A | Invalid input preserved, Unicode registration, failed and successful login, onboarding, explicit role, renewal, profile edit, logout and login | [Auth](evidence/auth-and-onboarding.evidence.json) |
| B | Saved task, current revision used to generate plan, reviewed run and matching history entry, XLSX download | [Core](evidence/core-features-and-persistence.evidence.json) |
| C | Nine schedule scenarios, including a published workflow behind a newer draft, one-time dispatch to the controlled CRM and CSV with an enquiry | [Schedule](evidence/schedule-lifecycle.evidence.json) and [steps](schedule-root-cause.md) |
| D | Invitation delivered to loopback SMTP, accepted by a second user, custom role and membership changes, tenant switch and revocation | [Team](evidence/workspace-management.evidence.json) |
| E | Create, edit, activate and pause a duty, then verify after restart | [Core](evidence/core-features-and-persistence.evidence.json) |
| F | Create a goal, observe the first check in another tab, pause and resume, verify after restart | [Core](evidence/core-features-and-persistence.evidence.json) |
| G | Save baseline and revisit ROI. Validate XLSX signature in core and CSV contents in schedule | Core and schedule |
| H | Incomplete. The separate stabilization suite covers outages and expired sessions. No new end-to-end proof of a guarded recovery with external effects | [Release gaps](remaining-product-gaps.md) |
| I | Verify schedule across re-login and API restart. Verify duty and goal after restarting web, API and worker | Core and schedule |

Core allows synthetic execution adapters. Plan simulation and evidence links are conditional there. The script accepts completed or partial runs. Checking a ZIP signature cannot establish workbook contents. The schedule test requires Partial on the linked run because ENQ-102 has no amount. It checks ENQ-101 and ENQ-102 in the CSV with synthetic execution adapters disabled and uses the local browser against a controlled CRM. The webhook test checks key presentation and browser storage. External webhook delivery is separate.

[Feature coverage](feature-functional-matrix.md) / [Interaction inventory](interactive-control-matrix.md) / [Run locally](verified-local-run-guide.md)
