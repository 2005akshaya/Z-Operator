# Hosting, Unattended Execution & HTTP 502 Assessment (30 December 2026)

## 1. Current Production Architecture & HTTP 502 `no-deploy` Investigation

- **Deployed Service:** `https://z-operator-pilot-c9bh.onrender.com` runs on **Render Free Web Service** (`z-operator-pilot`, Singapore, Docker single container running Uvicorn + `EmbeddedWorkerSupervisor` thread with `ZO_EMBEDDED_WORKER_ENABLED=true`), backed by **Supabase Free** PostgreSQL + private Supabase Storage (`z-operator-artifacts`).
- **Observed Incident Pattern (`54fb103` & 29 Dec 2026 probes):**
  - Render Free **automatically spins down** a web service after **15 minutes of zero inbound HTTP/WebSocket traffic** (verified against official Render documentation).
  - When spun down, incoming requests trigger a cold-boot spin-up (~40–120+ seconds for Docker + Python 3.12 + FastAPI + Playwright + Supabase connection initialization). During container startup or routing transition, Render's Cloudflare edge intermittently returns `HTTP 502` (`x-render-routing: no-deploy`) or `503 hibernate-pending-wake` until Uvicorn binds `:10000` and `/api/v1/health/ready` returns `200 OK`.
  - **Code Fix Applied (`main.py` & `db.py`):** Previously `create_app()` created a separate `DatabaseRegistry` inside `EmbeddedWorkerSupervisor`, doubling connection-pool setup on cold start. Sharing `get_db_registry()` and setting `connect_timeout=10`, `pool_timeout=15` reduces cold-start DB handshake overhead.
- **Unattended Execution Behavior on Render Free:**
  - While Render Free is spun down, `EmbeddedWorkerSupervisor` is **not running**.
  - Existing mitigation uses Supabase Free `pg_cron` (1-minute interval) + `pg_net` (`zo-pilot-due-wake`) to call `GET /api/v1/health/live` only when `zo.worker_list_due_schedule_workspaces` or `zo.worker_list_due_goal_monitors` reports due work.
  - **Limitation:** Cold-start wake latency (measured up to 123–195s in prior pilot tests) means schedules on Render Free cannot guarantee exact-minute execution, and Render Free does **not** include Always-On Background Workers.

## 2. Zero-Cost Alternatives Evaluation (Official Documentation Verified 2026)

| Platform / Option | Free Tier Compute & Worker Support | Idle / Spin-Down Behavior | Verdict for Z-Operator (`free_only = true`) |
|---|---|---|---|
| **Render Free Web + Supabase `pg_cron`/`pg_net` (Current)** | 512 MB RAM, 0.1 CPU; **No free Background Workers**; ephemeral disk | Spins down after **15 min** inactivity; ~1 min+ cold start (`502 no-deploy` / `503` during wake) | **Viable for pilot/demo**, NOT reliable for tight unattended schedule SLAs; **keep as current pilot** |
| **Supabase Free (`pg_cron` + Edge Functions)** | 500 MB DB, 2 active projects; `pg_cron` + `pg_net` included; Edge Functions: 500k invocations/mo, 256 MB RAM, 2s CPU / 150s wall limit | Free DB **pauses after 7 days** of zero DB requests | Good for DB, private storage, and wake triggers; Edge Functions (Deno, 256 MB) cannot run Python FastAPI + Playwright Chromium |
| **Cloudflare Workers Free + Browser Rendering Free** | 100k req/day, 10 ms CPU, 128 MB RAM; **3 Cron Triggers/worker** (min 1 min); Browser Rendering Free: **10 min/day**, max 3 concurrent | Always-ready edge isolates (zero cold spin-down for Cron) | **Promising zero-cost cron pinger** to wake Render cleanly; Browser Rendering Free (10 min/day, 60s timeout) too small for full SaaS runner |
| **GitHub Actions Scheduled Workflows** | Unlimited on public repos / 2,000 min/mo on private repos | Min 5-min cron; **queue delays & dropped jobs under load**; default branch only; 60-day inactivity disable | **Not suitable** for reliable production scheduling or worker execution (ToS prohibits continuous compute abuse) |
| **Fly.io Free** | Up to 3 micro-VMs; **No credit card = one-time $1 / 7-day trial only** ($5/mo free allowance requires credit card & auto-upgrades to PAYG) | Machines can stay running or auto-stop | **Rejected** — violates no-card/zero-billing-risk requirement |
| **Koyeb Free** | 1 Eco service (512 MB RAM, 0.1 vCPU); **Credit card required** (anti-fraud pre-auth hold) | Scales to zero after **1 hour** inactivity | **Rejected** — requires credit card & still scales to zero |

## 3. Recommendation (No Unapproved Migration Performed)

- **Do not migrate production or enable billing.** Render Free + Supabase Free remains the only zero-card, zero-spend stack that runs the full Python 3.12 + FastAPI + Playwright Docker container.
- **Recommended zero-cost reliability improvement (owner approval required):** Deploy `fix/production-readiness-completion` to Render, keep Supabase `pg_cron` + `pg_net` wake-up active (with `cron.job_run_details` pruning to stay well under Supabase's 500 MB cap), and optionally add a lightweight **Cloudflare Workers Free Cron Trigger** (`*/5 * * * *`) as a redundant health/wake caller if sub-5-minute wake responsiveness is desired for pilot demos.
- **For strict 24/7 unattended SLAs:** An always-on worker requires either a self-hosted always-on machine running `python -m z_operator.worker` against Supabase PostgreSQL, or an owner-approved paid compute tier (outside `free_only = true`).
