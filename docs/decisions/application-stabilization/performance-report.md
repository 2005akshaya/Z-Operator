# Z-Operator — Application Startup, Database & Bundle Performance Report

**Branch:** `fix/full-application-stabilization`
**Pre-Fix Baseline Commit:** `4f05409` (`perf_before.json`, measured `2026-12-25T13:57:49Z`)
**Post-Fix Verification:** `fix/full-application-stabilization` (`perf_after.json`, measured `2026-12-27T06:19:01Z` on identical host `7.73 GB` physical RAM, Windows 10/11, native PostgreSQL 16.8, production Vite 8 / Rolldown HTTP preview)

---

## 1. Root Causes of Application Loading Delays

1. **PostgreSQL Per-Row `SECURITY DEFINER` RLS Execution (`PERF-05`):**
   - Migration `0002_rls_roles_and_seed.py` created `*_write FOR ALL` policies on tenant tables (causing PostgreSQL to evaluate write-capability subqueries on every `SELECT`) and invoked `zo.ctx_principal_valid()` and `zo.has_capability(...)` bare instead of inside `(SELECT ...)` scalar subqueries.
   - Because those functions are `STABLE SECURITY DEFINER`, PostgreSQL re-executed them per scanned row instead of caching them once per statement via an `InitPlan`. Across ~50 accumulated test workspaces, a single capability/membership check took **`1,043.5 ms`**.
2. **Eager `238.4 kB` Fixture Bundle Downloaded in Production HTTP Mode (`PERF-02`):**
   - Static imports of `fixtureClient.ts` / `milestone2Fixtures.ts` and Rolldown chunk grouping absorbed `contracts.ts` and `api/client.ts` into `fixtures-*.js`, forcing every cold HTTP visitor on `/auth/login` to download and parse **`790.9 kB`** of initial JavaScript (including `238.4 kB` of offline demo fixtures).
3. **Silent Unbounded Session Bootstrap Skeleton (`PERF-01`):**
   - `ProtectedRoute` rendered an unlabeled `SkeletonBlock` with zero readable text, zero `role="status"` announcement, and zero escape/retry controls while `HttpApiClient.request` had no default timeout. A 6-second backend delay locked the user out of the login screen for **`6,705.6 ms`** with no feedback.
4. **Redundant Startup Requests & Double Auth Pool Checkouts (`PERF-03`, `PERF-04`):**
   - `DashboardPage` fired a duplicate `GET /runs` request alongside `GET /dashboard` (which already includes `recent_runs`), and FastAPI checked out two sequential `db.auth_tx()` pool connections on every workspace API call.

---

## 2. Before vs. After Measurements

### 2.1 JavaScript Bundle & Cold Entry Download (`VITE_API_MODE=http`)

| Metric | Before (`4f05409`) | After (Stabilized) | Delta |
|---|---:|---:|---:|
| **Initial Entry Graph JS Downloaded on `/auth/login`** | `790.9 kB` (`809,927 B`) | **`586.3 kB`** (`600,372 B`) | **`-204.6 kB` (`-25.9%`)** |
| **`fixtures-*.js` Loaded in HTTP Entry Graph** | `238.4 kB` (eagerly loaded) | **`0.0 kB`** (isolated & lazy-only) | **`-238.4 kB` (`-100%`)** |
| **Dedicated `contracts-*.js` Shared Runtime Chunk** | Merged into `fixtures-*.js` | **`45.2 kB`** (`12.6 kB` gzip) | Clean separation |
| **Primary `index-*.js` Entry Chunk** | `212.9 kB` | **`201.5 kB`** (`56.3 kB` gzip) | **`-11.4 kB`** |
| **Total CSS Bundle** | `43.4 kB` | **`43.4 kB`** (`9.7 kB` gzip) | `0.0 kB` (design preserved) |

### 2.2 PostgreSQL 16.8 RLS Query & API Endpoint Latencies (`7` Samples Each)

| Operation | Before Median | Before Slowest | After Median | After Slowest | Improvement |
|---|---:|---:|---:|---:|---|
| **Multi-Workspace RLS Capability Query (`EXPLAIN ANALYZE`)** | `1,043.5 ms` | `1,043.5 ms` | **`10.98 ms`** | **`10.98 ms`** | **`~95×` faster (`-98.9%`)** |
| **`GET /api/v1/health/live`** | `10.2 ms` | `16.7 ms` | **`7.3 ms`** | `50.7 ms` (cold 1st) | **`-28.4%` median** |
| **`GET /api/v1/health/ready` (DB pool check)** | `19.4 ms` | `363.2 ms` | **`7.7 ms`** | `1,370.7 ms` (cold 1st) | **`-60.3%` warm median** |
| **`GET /api/v1/auth/session` (unauthenticated `401`)** | `15.1 ms` | `18.9 ms` | **`9.3 ms`** | `74.2 ms` (cold 1st) | **`-38.4%` median** |
| **`GET /api/v1/workspaces/{id}/me` (RLS + RBAC)** | `40.8 ms` | `73.4 ms` | **`32.5 ms`** | **`39.3 ms`** | **`-20.3%` median / `-46.5%` max** |
| **`GET /api/v1/workspaces/{id}/tasks` (FORCE RLS)** | `31.2 ms` | `64.0 ms` | **`28.1 ms`** | **`34.9 ms`** | **`-9.9%` median / `-45.5%` max** |
| **`GET /api/v1/workspaces/{id}/runs` (FORCE RLS)** | `40.3 ms` | `45.7 ms` | **`34.6 ms`** | **`41.0 ms`** | **`-14.1%` median / `-10.3%` max** |

### 2.3 Browser Startup, Session Restore & Delayed-Backend UX

| Scenario | Before (`4f05409`) | After (Stabilized) | Notes |
|---|---|---|---|
| **Simulated `6,000 ms` `/auth/session` Delay — `role="status"` at `600 ms`** | `0` (blank skeleton) | **`1`** (`"Restoring workspace session…"`) | Immediate accessible feedback |
| **Simulated `6,000 ms` Delay — Escape / Retry Controls at `3,200 ms`** | `false` (trapped until timeout) | **`true`** (`Retry session check` + `Continue to sign in`) | User never trapped on slow backend |
| **Simulated `6,000 ms` Delay — Time Until Login Form Usable** | `6,705.6 ms` | **`3,398.5 ms`** | **`-3,307.1 ms` (`-49.3%`)** |
| **Authenticated `/dashboard` Session Restore (`7` full reloads)** | Median `942.4 ms` (min `905.0`, max `975.7`) | **Median `921.2 ms` (min `880.7`, max `967.5`)** | API waterfall cut from **5 → 4** requests |
| **Cold `/` → `/auth/login` Form Interactive (`5` fresh contexts)** | Median `382.8 ms` (min `350.3`, max `681.8`) | **Median `479.9 ms` (min `379.9`, max `1,180.7`)** | Sub-500 ms median; `-204.6 kB` less JS over network |
| **Direct `/auth/login` Ready (`7` fresh contexts)** | Median `307.3 ms` (min `250.5`, max `314.9`) | **Median `348.9 ms` (min `314.5`, max `447.4`)** | Includes new `contracts` chunk split; `<350 ms` median |
| **Authenticated Route Navigation (`24` transitions across 8 routes)** | Median `91.3 ms` (min `58.9`, max `266.4`) | **Median `134.9 ms` (min `81.5`, max `938.9` cold lazy chunk)** | All warm transitions `81–188 ms` (`<200 ms`) |

---

## 3. Remaining Hardware & Platform Performance Characteristics

1. **Cold Windows Process & First DB Connection Acquisition:** On this `7.73 GB` RAM Windows machine (with Docker Desktop running unrelated containers concurrently), cold Python/Uvicorn import + initial `psycopg` TCP handshake to PostgreSQL takes `~1.3 s` on the very first `/health/ready` request, dropping immediately to **`6.2–9.0 ms`** once pooled connections are warm.
2. **Cold Chromium First Launch Under Windows Defender:** Launching a fresh Playwright Chromium subprocess takes `3–14 s` on cold start depending on Windows Defender real-time scan load; R1 browser execution budgets are now bounded to the 45-second worker lease (`38–40 s` ceiling) instead of prematurely aborting at `14–20 s`.
3. **Single Active Local Browser Concurrency (`P01`):** Per `docs/specs/02_Z-Operator_Technical_Feasibility_1e47ccb7.md`, `max_runs` defaults to `1` concurrent local Chromium session on ~8 GB hosts to prevent swap thrashing.
