# D2 personal form tasks — local messaging amendment v2

Owner approved local background execution with reviewed submissions. This is an opt-in personal tool for an authorized public site. It cannot accept workspace jobs, share cookies, use workspace approvals or access user profiles. Existing HTTP, WebSocket and native pairing protocols are unchanged.

## Instructions and scope

Open the permitted HTTPS site and choose **Background form task** in the installed 0.3 extension. Use exact labels and root-relative paths, for example on a site with these routes and labels

```text
Open /
Follow /help
Follow /feedback
Fill Name = QA
Fill Topic = Design
Fill Comment = A & B
```

Enter the exact success heading separately, such as `Feedback received`. Select **Navigate and fill**. The popup may close. Keep the browser running. Reopen within 120 seconds of review and inspect the site, action, button, labels and actual encoded field names and values. Cancel or approve once. A heading confirms the response only. Check the destination independently for durable changes.

Support covers up to six explicit simple paths and twelve initially blank, visible form controls on one public HTTPS origin. Use text, number, email, telephone, search, textarea or a single-select with a blank default. All labels must be unique. One native POST form with one unnamed submit button is required. No hidden fields, logins, payments, private data, arbitrary clicks, JavaScript pages, redirects or attachments. GET paths must be safe to read. Do not supply secrets.

## Local protocol

Only the popup may ask the service worker to start, approve, cancel, check status or acknowledge an unknown outcome. The worker checks the active HTTPS origin at start and allows one native port per task. Existing local.plan and local.verify remain single-request calls. The extension ID stays bound to the per-user native registration.

- `task.start.v2` carries origin, instructions and confirmation. The native host parses a fixed grammar and opens a fresh headless browser. Only exact main-frame requests go through a validated, pinned public IPv4 destination with certificate verification. No ambient credentials or browser subresources are forwarded.
- State advances through navigating and filling to review. The proposal includes random run ID, origin, pages, fields, ordered payload pairs, POST path, button and confirmation. Its digest uses SHA-256 over sorted compact ASCII-escaped JSON.
- `task.approve.v2` carries the exact digest. Within 120 seconds of review it enables one matching POST for up to 15 seconds. The native process compares the browser request with the reviewed payload before sending. Cancellation closes the port before approval. No automatic retry.
- The popup uses `task.status.v2`, `task.cancel.v2` and `task.reconciled.v2` locally. Only a status marker persists. On uncertain dispatch the worker requires a manual check before another start. States include cancelled, blocked, interrupted, confirmed and unknown.

## Test results

The browser followed two links and populated three controls after closing the popup. A changed approval digest left the task waiting. Cancellation produced zero writes. A matching approval delivered one exact POST and the expected heading. A second scenario with a mismatched heading delivered one POST, stopped without retry and preserved unknown after browser restart. The fixture counted requests in memory. No public submission occurred.

The HTTP frontend build and 151 frontend tests passed. All 29 selected Python tests and four extension tests passed. The generated ZIP contains 19 entries.

## Reproduction

From the isolated worktree with Python 3.12, cryptography, pytest, Playwright 1.58 and Chromium installed, set PLAYWRIGHT_BROWSERS_PATH to the local browser cache. The Windows smoke harness assumes this worktree under test-results and refuses to replace an installed planner.

```powershell
python companion/build_reader.py
python e2e/form_smoke.py
python -m pytest tests/test_form_task.py backend/tests/test_device_planner.py --noconftest
node --test tests/extension/mv3_security.test.mjs
npm.cmd run build
npm.cmd test
```

Chromium uses a temporary profile, a temporary Chrome native registration, a test-only origin permission and a launcher wired to the test virtual environment. The disposable TLS fixture substitutes DNS and trust for its one loopback address. The shipped package has no host permissions or test transport. This exercise does not test a third-party public site, the install download, production DNS, real toolbar activation or hosted execution.
