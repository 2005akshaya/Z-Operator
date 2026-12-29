# Phase 1 deployment checks

This branch has not been pushed or deployed.

1. Confirm the Render workspace and match the exact pilot URL. Record current live deploy ID, commit, configuration names and last healthy rollback target. Correlate the [502 request IDs](05-hosting-assessment.md) with deploy, startup and service events before any restart.
2. Verify the reviewed commit and free plan. Confirm origin, secure cookies, registration and recovery settings against the build. Keep credentials in the host. This patch needs no database migration.
3. After release approval, deploy the reviewed commit through the existing service. Verify terminal live state and commit ID, then check readiness and run `node e2e/d2_hosted_anonymous.e2e.mjs`. Use a browser or an explicit text/html Accept header for SPA checks.
4. With disposable pilot identities and a verified cleanup path, repeat signup, reset, revocation, dashboard counts and isolation. Compare source records to dashboard totals. Confirm subsequent cold starts and scheduled evidence before expanding traffic.
5. On routing failures, record timestamps and routing IDs. On isolation failure, halt rollout immediately. With operational approval restore the recorded healthy application deployment, recheck commit and repeat the probes. Preserve database contents. This procedure has not been rehearsed on the host.
