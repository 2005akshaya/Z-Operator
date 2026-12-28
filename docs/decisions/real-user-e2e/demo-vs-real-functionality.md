# Local, fixture and hosted operation

| Surface | Actual boundary |
|---|---|
| Development preview | Synthetic records and role controls are for design tests. |
| HTTP browser tests | React submits requests to local FastAPI and PostgreSQL. The test CRM is controlled. |
| Hosted image | Configuration is present. Deployment and hosted acceptance remain unverified. |
| Account mail | Registration, recovery and invitation delivery require a working mail transport. A successful HTTP response alone cannot prove delivery. |
| Local runner | Chromium can read approved synthetic CRM data. The Windows companion and a user's paired device are separate from the hosted API. |
| Remote execution | Live AI, remote browser execution, and synthetic adapters remain off in the hosted template. Cloud browser jobs must report blocked when unavailable. |
| Scheduling | A persisted schedule and a completed run are separate outcomes. A paired-device action requires the authorized device online. |
| Storage | Synthetic tests use local artifacts. Private Supabase storage and restart persistence need a staging check. |

See [runtime limits](runtime-capability-audit.md). A public website alone does not make user-device operations available when that device is offline.
