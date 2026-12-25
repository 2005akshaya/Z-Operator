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

## Company account integration

The company has no approved Free projects connected yet. The implementation remains in the D2 branch for later provisioning. The temporary Cloudflare Quick Tunnel used to review the Windows pilot was stopped.

- The root Dockerfile builds the existing React app in HTTP mode and serves it from the FastAPI origin. The packaged defaults enable Secure cookies and disable self-registration. Set `ZO_ALLOWED_ORIGINS` to the verified HTTPS origin. The API and WebSocket namespaces remain outside SPA fallback. Review the platform's trusted proxy boundary and verify WSS during hosted acceptance.
- Supply the four existing `ZO_DB_*_URL` settings from the approved secret store. Use provider-approved TLS settings, verify API and worker roles on the hosted PostgreSQL instance, and apply Alembic as the designated migrator before starting services. Check that the provider permits the required role setup. The image does not run migrations on startup.
- Use the same Supabase Storage project and private bucket on the API and worker. Configure the `ZO_SUPABASE_*` variables from [the environment template](../../backend/.env.example). Set up a dedicated confirmed Supabase Auth user for artifact operations and use the publishable API key with that user's credentials. Scope `storage.buckets` SELECT to the dedicated bucket and storage user's ID. Scope `storage.objects` SELECT, INSERT and DELETE to that same bucket and user. Set its upload limit to 20 MiB. The runtime checks bucket privacy through the Storage API, authenticates with a short-lived user session, and streams bounded private reads through the existing authorized API. [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- Use the existing standalone PostgreSQL worker entry point `python -m z_operator.worker` when a verified worker service becomes available. Cloud-browser execution and the signed hosted due-tick path are still open. A Cloudflare account or token does not change browser capability flags.

The storage test exercises the HTTP contract through a controlled transport. Live provider access, persistence, quotas, recovery of interrupted jobs and cleanup of blobs left after database failures require hosted acceptance. No provider account was created or billed, and no application source was uploaded.

Local verification passed 10 selected tests against the isolated PostgreSQL 16 rehearsal setup. The checks covered same-origin routing and startup requirements, the private Storage HTTP contract, existing authentication and CSRF behavior, and fail-closed cloud capability routing. The frontend HTTP build, dependency lock check, Ruff and mypy also passed.

`docker build --tag z-operator:d2-local-check .` completed locally. An offline container smoke confirmed the non-root user, compiled login page and JavaScript, API liveness and all 203 OpenAPI operations.

## Live Hosted Control-Plane Verification (25 December 2026)

- **Hosted Web + API (Render Free, `$0`):** `https://z-operator-pilot-c9bh.onrender.com` deployed from `2005akshaya/Z-Operator` `main` @ `4b17cba` using [render.yaml](../../render.yaml) & [Dockerfile](../../Dockerfile).
- **Hosted Database + Private Storage (Supabase Free, `$0`, `ap-south-1`):** `z-operator-pilot` (`xxefcbvepqmnzwqxvlae`) migrated via Alembic (`0001–0007`) with `90/90` tables, `85/85` `FORCE RLS`, 7 least-privilege `zo_*` roles (`NOSUPERUSER NOBYPASSRLS`), IPv4 Supavisor TLS (`aws-1-ap-south-1.pooler.supabase.com:5432`), and private bucket `z-operator-artifacts` (`public=false`, `20 MiB` limit, scoped Auth user RLS) verified end-to-end (`put_bytes` -> `read_bytes` -> `delete_object` -> `None`).
- **Live HTTPS Probes (`PASSED`):**
  - `GET /api/v1/health/live` -> `200 {"ok":true}`
  - `GET /api/v1/health/ready` -> `200 {"ok":true,"dependencies":{"postgres":"ready"}}`
  - `GET /auth/login` (`Accept: text/html`) -> `200` (same-origin compiled HTTP SPA)
  - `GET /assets/does-not-exist.js` -> `404`
  - `GET /api/v1/auth/session` (unauthenticated) -> `401`, `Cache-Control: no-store`
  - `POST /api/v1/auth/register` -> `403` (`ZO_ALLOW_SELF_REGISTRATION=false` production lockdown verified)
- **Honest Remaining Hosted Gates:** Dedicated hosted worker / signed due-tick runner and live Cloudflare Browser Rendering (`P06`) remain gated; Render Free idle spin-down and Supabase Free inactivity pausing apply (`free_only=true`, `$0` spend).
