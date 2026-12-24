# R1 local Chromium fixture

This branch adds an opt-in Playwright worker path for the repository's synthetic CRM. It uses Playwright 1.58.0 and its Chromium 145.0.7632.6 build. The normal standalone worker still claims and fences the run. It authorizes the pinned site, closes the authorization transaction before browser work, then revalidates the lease and scope before persisting the results.

The worker binds the fixture site itself on `127.0.0.1`. Each run uses a fresh synthetic HttpOnly cookie and isolated browser context. The browser route permits only GET for the three packaged pages. Other origins, requests outside the permitted path, and WebSockets are denied. JavaScript, service workers, and downloads are disabled. The adapter applies the configured page, item, time and field bounds and reports coverage as partial when a page or value is unavailable.

The existing API exposes datasets, source evidence and report export. An explicitly screenshot-enabled fixture site can produce a private PNG of the first table. The screenshot expires after one hour. The test uses a temporary private artifact store for both the API and worker.

## Run in a local synthetic workspace

From `backend` in PowerShell:

```powershell
uv sync --frozen --extra runner
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD 'data/playwright'
.\.venv\Scripts\python.exe -m playwright install chromium
$env:ZO_R1_FIXTURE_PORT = '8765'
.\.venv\Scripts\python.exe -m z_operator.worker
```

Use one worker with its normal 45-second lease. Register `http://127.0.0.1:8765` as an approved local fixture site with `navigate`, `observe`, `read`, `extract`, and `/` in allowed paths. Only add `screenshot` if the synthetic table capture is wanted. The port must be free until the worker claims a run. Plan and review a local read-only CRM extraction. `enquiry_id`, `customer`, `status` and `amount` are the fixture fields. An optional `status: pending` filter returns two rows with one missing amount. The worker refuses unrelated sites while fixture mode is enabled. Unset `ZO_R1_FIXTURE_PORT` to return to the existing baseline.

## Measurement and remaining acceptance

- One headed Chromium fixture run completed with the existing frontend and API/PostgreSQL ready. It read three rows in 10.93 seconds. Sampled total system memory was 7,107 MiB before launch and peaked at 7,561 MiB. This is a system-wide snapshot, so run a single browser at a time.
- P02 evidence is for the three authenticated static fixture pages. The labelled test checks 11 readable cells and one intentionally blank amount. Dynamic fixture interactions are outside this implementation.
- With `PLAYWRIGHT_BROWSERS_PATH` set as above, `.\.venv\Scripts\pytest.exe -q -o addopts='' --tb=short tests/test_r1_local_browser.py` passed 3/3. The API worker test exercised a synthetic dry run, PostgreSQL dataset and browser evidence, zero change receipts, and opening the downloaded XLSX. Ruff, mypy, and `uv lock --check --offline --python '.\.venv\Scripts\python.exe'` passed.
- The browser connector now handles **both** read-only real/dry runs (`test_r1_local_browser.py`, 3/3) **and** controlled single-target Chromium writes (`test_r1_fixture_write.py`, 2/2) gated by exact B4 approval digest, separate approver enforcement, worker-claimed `action.dispatch` jobs, current-target preflight (`pending` check), single-use `action_grants` consumption, stale-target rejection (zero writes, `used_at IS NULL`), dry-run zero writes, and independent Chromium post-submit verification into `zo.change_receipts`.
- Authenticated `/ws/runner` WebSocket connection transport (`POST /stream-tickets` with `audience="runner"` device bearer token, single-use ticket consumption, query-param ticket rejection, `hello -> welcome`, `heartbeat -> heartbeat_ack`, duplicate sequence handling, device revocation, and `GET /runner/messages` outbound replay) is implemented and verified on real PostgreSQL (`test_b4_guarded_execution.py` + `test_r1_ws_runner.py`).
- Remaining Phase 7 gates: MV3 extension & native messaging host (**R2**), live run control/takeover/crash recovery (**R3**), and optional isolated cloud runner (**R4**). No external live websites are ever contacted.
