# Defect register

Severity reflects user impact in the tested flows. The original account and browser session were not reused.

| ID | Impact | Symptom and cause | Change and verification |
|---|---|---|---|
| S1 | High | Submit could return silently on missing inputs or a missing eligible workflow | Explicit feedback and a workflow creation path. Covered by C |
| S2 | High | Latest draft hid the last published workflow | Load the published versions for selection. C publishes v1 then saves a draft |
| S3 | High | Wall-clock time, run date and expiry could be confused | Separate date, timezone conversion, preserve unchanged fields. C checks 09:00 Asia/Kolkata |
| S4 | High | Naive timestamps could reach timezone-aware comparisons. A changed due time could exceed an existing deadline | Reject invalid timestamps and check effective deadline. Regression cases in test_b6_scheduling_monitoring.py |
| T1 | High | New plan could reference revision 1 after editing a saved task | Pass the revision returned by persistence. B starts a reviewed run |
| W1 | High | Invite was hashed and stored without sending the raw token to the recipient | Send through the mail transport after commit. D accepts via local inbox. Delivery outage remains a risk |
| W2 | High | Workspace selection was lost on reload and membership could look stale | Validate a session-scoped workspace ID and refresh membership. D checks switching and revocation |
| A1 | Medium | The supplied .test address was rejected by the email validator on both forms | Keep validation. Use a valid address and register first. A verifies registration and sign-in on an accepted domain |
| Q1 | Medium | The API-only schedule test missed the dead dialog | C uses the form and validates request count, stored result and download |
| Q2 | Medium | Existing tests backdated new schedules to force dispatch | Test past-time rejection independently, move the claim clock forward, and use future schedules in live worker tests |
| Q3 | Medium | Startup lock failure could strand local processes and one failed suite could obscure later results | Clean up after startup errors and aggregate child exit codes |
| R1 | Release blocker | Hosted credentials were exposed in the handoff image | Rotate affected credentials and revoke old sessions before hosted use. No remote changes performed |
| R2 | Release blocker | Local results cannot establish deployed availability, worker uptime or external email | [Hosting audit](runtime-capability-audit.md) and [outstanding checks](remaining-product-gaps.md) |
| G1 | High | Worker progress could invalidate a goal revision before Pause, returning 409. Creation also said paused even when active | Read current settings and status before changing state, use the current revision only if settings match, refresh on conflict and show the server status. The browser check observes worker progress in a second tab |
| Q4 | Medium | A page-wide completion check could match the history filter before data was ready | Require the expected Partial status on the linked run row for the incomplete CRM before checking extracted rows and downloading the CSV |
| Q5 | Medium | Recovery smoke check intermittently timed out waiting for generic text | Wait for the recovery heading, check email input, require HTTP 202 and the exact acceptance banner. The original timeout cause is unconfirmed |
