# D2 personal task messaging v3 and signed-out cloud monitoring

The owner approved the extension and local companion change for free-form Qwen drafting, interactive sign-in, dynamic fields and reviewed submission. Only the public Z-Operator login page is authorized for the hosted monitor. No HTTP or database schema changes.

## Local execution

Extract the entire companion 0.4 ZIP to a permanent directory on Windows. If migrating to another directory, run remove.cmd from the old directory first. Install Python 3.12 with the py launcher, run install-browser.cmd to install both Chromium variants and load the extension folder through Chrome or Edge developer mode. Run setup.cmd with the extension ID. Reload the extension after updates. Start Ollama with qwen2.5:1.5b for AI drafting.

Open an authorized HTTPS site, then Background form task. An example for a site with those exact paths and fields follows.

> Start at / and follow /help then /feedback. Set Name to QA and Topic to Design and Comment to Excellent. Expect Feedback received.

Choose Draft steps with AI and keep the popup open. The goal goes only to local Ollama. Check every proposed value, field label, path and success heading. Correct mistakes before choosing Navigate and fill. No model request can start a task.

- The new one-shot native message task.plan.v3 takes a goal and returns editable instructions and a confirmation heading. The planner rejects unsupported fields, absent paths and invented values. Model interpretation can still be wrong.
- The popup sends task.start.v3 with origin, instructions, confirmation and login path (empty for signed-out). The same explicit signed-out static execution remains available via v2. The optional dynamic mode supports simple inline and same-origin JS and delayed HTML controls. Use only trusted sites. Page scripts can see data entered. Cross-site resources, background API calls and service workers are blocked.
- For an optional manual sign-in, enter the login path separately. Use an isolated Chromium window and a plain same-path POST login page with a direct response. The local companion forwards the form over pinned HTTPS without parsing the body. Cookies stay in process memory for the run. No credential or session is sent to the planner or Z-Operator cloud. Inspect login success yourself and return to the popup within three minutes. The handoff state waits for task.resume.v3. No password automation, OAuth, CAPTCHA, MFA or redirect chains.
- Review and one-use approval use the existing v2 digest and expiry. A response heading only confirms what the site displayed. Check uncertain results manually. No retry of an unknown effect. This is a personal tool, separate from workspace jobs.

## Cloud monitor

Create an empty workflow on the hosted pilot. Choose Add site and draft cloud sign-in page check. Use the unchanged three-step graph, validate, publish, and create and enable a schedule. The workflow must have access to the enabled first-party site. Only the signed-out login page and the app's static JS and CSS assets may load. The worker checks pinned scope, schedule occurrence, permissions and lease. It persists one dataset row for title, headings and links. It does not require a paired device or run any user scripts. This adapter cannot run signed-in or arbitrary cloud tasks. Free service startup may delay a run.

## Evidence

- Windows Playwright smoke from the ZIP with a disposable Chrome registration, test-only TLS destination and temporary origin permission. The synthetic user completed the login handoff. A secure session cookie was required for delayed JavaScript fields. The reviewed form reached the test server once.
- Live Qwen-generated instructions via popup followed two links, filled three controls and sent one exact approved request to the isolated test server. Cancellation made zero submissions. A mismatched digest stayed pending. Missing confirmation left an unknown outcome across a browser restart.
- Hosted QA via authenticated API created a one-time scheduled workflow then logged out. The worker completed in cloud mode with pass verification. Dataset held the public title, three headings and the recovery link. Temporary workspace and account cleanup verified.
- Run python companion/build_reader.py, then python e2e/form_smoke.py --ollama with the Windows test prerequisites in the v2 report. The fixture launcher uses the existing test Python environment. Fresh installer downloads and normal toolbar activation were not exercised. No real external account was used.
