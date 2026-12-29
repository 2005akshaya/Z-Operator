# Pilot observations · 29 December 2026 UTC

[Public pilot](https://z-operator-pilot-c9bh.onrender.com) on the supplied origin. The first external readiness GET returned a Render 502 page, request a71a0acade5e17aa-MAA. The sandbox DNS failure before this was a local tooling issue.

|Time|GET|HTTP|rndr-id|
|---|---|---|---|
|16:04:55|/auth/login|502|620b090a-f202-4b10|
|16:04:56|/api/v1/health/ready|502|90132d92-2dff-4064|
|16:04:57|/api/v1/auth/session|502|c23e1011-7f2e-4a44|
|16:16:54|/auth/login|404|93874dc6-333f-46d6|
|16:16:56|/api/v1/health/ready|200|7303c684-cf1f-4b0a|
|16:16:58|/api/v1/auth/session|401|e9375aab-3f6b-482b|

All three 502s carried `x-render-routing: no-deploy`. Later responses reached Uvicorn. The raw curl login request lacked the text/html Accept header required by `backend/z_operator/api/web.py` for SPA fallback. Actual browser navigation returned 200. The interval between observations does not measure outage duration.

Chromium measured 1886 ms at 1366 px and 1816 ms at 390 px after readiness. Both sessions showed PostgreSQL and embedded worker ready, anonymous 401 with no-store, no prefilled email, no preview toolbar, no overflow or page errors. Registration rendered. Recovery redirected to /auth/reset and schedules redirected to /auth/login.

Render workspace confirmation succeeded. Deployment records matched the pilot to f06b5d2 and deployment dep-dcpsjetckfvc73cpcs00 as live. Event logs show shutdown at 15:32 UTC before the 502 observations, a 503 hibernate-pending-wake response at 16:53 UTC, and startup at 16:16 UTC in an earlier time window. The pending-wake response confirms a wake delay. No restart or deploy initiated. The authenticated two-account pilot run at 16:56 UTC stopped before registration because this runner could not resolve the pilot hostname. It created no hosted accounts. The local expanded account journey passed end to end twice. A ready embedded worker at two sample times cannot establish unattended operation. Worker trials and alternative hosting evaluation belong to Phase 4.
