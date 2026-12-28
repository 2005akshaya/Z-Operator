# Runtime capability audit

The Vite HTTP build uses the FastAPI adapter with the same-origin API and events proxy. Development without an explicit HTTP setting still supports a fixture preview. The browser tests use disposable profiles and the dedicated PostgreSQL test database. The CRM is synthetic. The schedule test disables synthetic adapters and uses the local Chromium fixture route.

The hosted image serves the compiled UI and API together. The Render template uses production mode, a secure cookie, Supabase storage, and an embedded worker. Readiness checks PostgreSQL and the heartbeat of the embedded worker when enabled. A heartbeat cannot certify successful dispatch or storage access. Run one application process per planned worker and monitor actual queue latency. Cloud mode rejects loopback database URLs and local disk for artifacts.

## Capacity and release decision

[Render free services](https://render.com/docs/free) can sleep after 15 minutes without inbound requests. A sleeping process cannot dispatch jobs at their scheduled instant. [Supabase free projects](https://supabase.com/pricing) have limits including 500 MB of database storage and 1 GB of file storage, and can pause after a week without activity. [Cloudflare browser limits](https://developers.cloudflare.com/browser-rendering/limits/) list 10 browser minutes per day on Workers Free. These are planning constraints. No provider account, billing status or deployed capacity was verified.

Public release remains on hold. Use an owner-approved free staging project to test HTTPS, the deployed cookie origin, SMTP, registration and verification, storage isolation, resumption after sleep, and worker recovery from a restart with the development computer offline. The embedded process is suitable for evaluating dispatch while awake. Reliable unattended execution needs a separately verified scheduling service or continuously available worker.
