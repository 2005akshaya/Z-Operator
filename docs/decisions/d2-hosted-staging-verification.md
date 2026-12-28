# D2 hosted staging verification

Release decision on 28 December 2026 - hold. This run checked the existing service and a separate local candidate. No deployment, hosted schema change, provider signup, paid resource, outbound message or tenant data write was performed.

## What is live

The Render dashboard showed two Free web services in Singapore. The original z-operator-pilot address pointed at a failed deployment of 5be4a12. The [active service](https://z-operator-pilot-c9bh.onrender.com/auth/login) showed 8b0293d, 13 commits behind the local repair baseline 7390835. GitHub main was 4f05409. This explains why a hosted visit cannot verify the local fixes. The ignored local hosted origin was pointed at the active service.

The active pilot initially returned a 502 and then a 503 with hibernate-pending-wake. The next readiness probe succeeded after 18.89 seconds. PostgreSQL reported ready, with no embedded worker entry. An HTTPS liveness request returned 200. A separate first request against the failed service timed out on login after 85 seconds.

Two disposable Chromium sessions visited the active service at widths 1366 and 390. After warm-up the sign-in form appeared in 1.93 and 1.81 seconds. Both showed blank email fields and no preview toolbar. Anonymous session requests returned 401 with no-store. Registration and recovery pages rendered and Schedules redirected to login. No forms were submitted. See [anonymous observations](d2-hosted-anonymous.json). Recheck from the repository root with `node e2e/d2_hosted_anonymous.e2e.mjs`.

## Preparation only

The owner selected z-operator-pilot-c9bh and requested no push or deployment. Read-only Render API checks confirmed the live commit, Free plan, main branch, automatic deployment off and the current health path /api/v1/health/live. The candidate blueprint uses /api/v1/health/ready. Liveness alone cannot validate the queue. The workspace listed only two web services and no separate Render worker or cron service.

Before any release, coordinate replacement of the exposed storage and operator credentials in secure configuration, invalidate old sessions and verify the new credentials in isolation. The recipient inbox is known. The sender account and SMTP credentials are separate and still required. Keep secrets and recipient addresses out of tracked files. Recheck the exact service, backup, migration rehearsal, rollback plan and free-tier limits before requesting deployment approval.

## Hosted capabilities

| Check | Observed | Remaining verification |
|---|---|---|
| Database | Full hostname and certificate verification with the [dashboard CA](https://supabase.com/docs/guides/platform/ssl-enforcement). All four configured roles connected in read-only transactions without superuser or BYPASSRLS. 90 tables in zo, 85 with forced RLS. Hosted revision 0007. | Review and rehearse 0008 in an isolated copy. Back up and confirm rollback before changing the hosted schema. The configured URLs use sslmode=require. Only this probe explicitly used verify-full. |
| Private storage | Healthy Supabase Free project. Auth health and Storage status returned 200 with the publishable key. Anonymous bucket metadata returned 400. Supabase confirmed public=false and a 20 MiB limit. All four authenticated object policies include a bucket condition and an identity check. No anonymous or public object policy was listed. | Rotate the exposed storage password. Check private access, upload a synthetic artifact with the app, verify a second user is denied, restore after a restart and remove only the test object. The prior preflight's storage result is historical. |
| Email | No SMTP variables appeared on the active service. [Render Free](https://render.com/docs/free) blocks ports 25, 465 and 587. The local template now uses [Brevo port 2525](https://help.brevo.com/hc/en-us/articles/10905415650322-Which-SMTP-port-should-I-use-Port-587-465-or-2525). A direct local STARTTLS handshake negotiated TLS 1.3 with certificate verification. | Confirm free sender eligibility, verified sender, secrets and authorized inbox. Test verification, reset and invitation receipt from Render. No mail delivery has been demonstrated. |
| Unattended scheduling | No embedded-worker setting on the live service. The candidate checks queue progress before reporting ready. Supabase lists pg_cron and pg_net as available, neither installed. | A sleeping free web service cannot provide timely execution on its own. Verify an approved independent worker or signed scheduler with the developer PC offline, observe exactly one due occurrence after idle and restart, and measure delay. |
| Remote browser | Cloud runner disabled in the deployment template. The Cloudflare path in runner_hybrid.py explicitly reports CLOUDFLARE_ADAPTER_NOT_IMPLEMENTED. Desktop and mobile page checks used local Chromium. | An eligible remote executor with isolated sessions, hard free-only quotas, and a controlled test site is required. No provider session started. |

## Local candidate

Docker built z-operator:d2-staging. With networking disabled, the non-root container served liveness and both HTML deep links (/auth/login and /schedules) with 200. Readiness returned 503 and embedded_worker unavailable as expected. The Docker warning concerned the numeric rate limit variable name. No authentication secret was passed to the build.

Ruff passed, mypy passed for 67 files and 13 focused pytest tests passed. The tests cover simulated mail and storage, the compiled web application, hosted configuration and a queue outage followed by recovery. They do not establish external delivery. Run from backend with the isolated PostgreSQL test environment using the following command.

```powershell
.\.venv\Scripts\python.exe -m pytest -o addopts= -q --tb=short tests/test_auth_email_delivery.py tests/test_d2_artifact_storage.py tests/test_d2_hosted_web.py tests/test_hosted_saas_and_worker_readiness.py
```

A deployment needs a reviewed source revision, a verified zero-spend path and rotated secrets. Test on a separate staging target before changing the existing pilot. Do not use the old service's empty deployment as evidence of a working staging environment. Do not open public registration until verification, account recovery and abuse controls have been checked.

## Storage retest

The opt-in test was collected with its external switch disabled and skipped. After credential rotation, explicitly run the following from backend on the approved pilot. It uploads one randomly named synthetic object, reads it through a fresh storage client, checks that public and anonymous downloads are denied, removes only its new object and confirms absence. This is independent of cross-tenant authorization in the web app.

```powershell
$env:ZO_D2_STORAGE_SMOKE = 'true'
try {
    .\.venv\Scripts\python.exe -m pytest -o addopts= -q --tb=short tests/test_d2_private_pilot.py
} finally {
    Remove-Item Env:ZO_D2_STORAGE_SMOKE -ErrorAction SilentlyContinue
}
```
