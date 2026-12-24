# D2 hosted pilot preflight

**Decision.** Hosted deployment is blocked. D1 commit `6d471a6` remains the verified local-pilot baseline. This preflight reviewed official provider limits, inspected how the app would run on a hosted stack, and corrected a false-ready cloud-browser state. No cloud account was activated, source or data uploaded, service provisioned, provider browser called or billing enabled. [D1 local pilot](deployment-d1-local-pilot.md)

## Candidate findings

| Component | What was verified | Remaining acceptance evidence |
|---|---|---|
| Render web hosting | Free web services can sleep and have ephemeral files. Free Render Postgres expires after 30 days. Render documents bandwidth charges if a payment method is present and suspension when it is absent. [Render Free services](https://render.com/docs/free) | Verify an owner-approved Free workspace, no payment method or charge path, HTTPS and same-origin auth, and a private source delivery method. The repository has no configured Git remote or hosted release package. |
| Supabase database and private storage | Free projects can pause. Private buckets support scoped access and expiring signed URLs. [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing) · [Private storage](https://supabase.com/docs/guides/storage/buckets/fundamentals) | Verify the actual plan, role and TLS connectivity, caps and restart behavior. The API and worker currently use filesystem-only `LocalArtifactStore`. An object-store integration must be implemented and validated for private artifacts before using an ephemeral web host. |
| Cloudflare Browser Run | Workers Free documents 10 browser minutes per day and three concurrent Browser Sessions. These are provider plan limits, and the actual account is unverified. [Cloudflare pricing](https://developers.cloudflare.com/browser-run/pricing/) | Implement and verify a real provider execution adapter, then demonstrate isolated local and hosted sessions, permitted egress and exhausted-budget behavior with synthetic data. Credentials alone now keep application availability blocked. |
| Hosted worker and scheduler | D1 exercised the local PostgreSQL worker. The repository has no verified hosted worker or signed scheduler deployment. | Prove durable dispatch, bounded signed ticks or an eligible worker, restart recovery, and explicit handling of idle sleep and missed work. |

Tool discovery found Render and Supabase plugins in the directory. They are not installed in this session. The local workspace exposed no Render, Supabase or Cloudflare CLI, provider environment variable names or Git remote. These checks establish the limits of the examined setup. Account eligibility and ownership remain unverified.

## Application safeguard

`discover_cloud_capabilities` returns `CLOUDFLARE_ADAPTER_NOT_IMPLEMENTED` for configured Cloudflare credentials. Explicit cloud selection is denied and automatic selection stays local. The previous readiness branch reported Cloudflare as supported based on the presence of an account identifier and token, even though the application has no corresponding provider execution path. The existing unconfigured result and local parity behavior are separate states.

Ruff and mypy passed. From `backend`, `python -m pytest -q -o addopts='' --tb=short tests/test_r4_hybrid_pilot.py -k 'cloudflare_configuration_alone or capability_discovery_routing_privacy'` passed two selected tests. This verifies the configured-but-unavailable behavior and the existing local parity, privacy and quota paths on the isolated test setup. No hosted acceptance checks were executed.

## Evidence required to reopen D2

1. Identify the owner-authorized Free projects and share redacted plan, quota and billing evidence or provide scoped account access. Keep API tokens and database credentials in the approved secret store.
2. Choose a private source delivery method and implement same-origin serving, durable artifact persistence, a bounded worker or scheduler path, and the selected cloud-browser adapter. Keep live credentials and public exposure gated until review.
3. Verify P06 and P12 with synthetic runs and independently observed local and hosted browser sessions. Verify P15 with restart, database and artifact persistence, and zero-charge evidence. Until these checks pass, the supported release profile is the restricted Windows local pilot.
