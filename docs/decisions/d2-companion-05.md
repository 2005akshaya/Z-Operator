# Companion 0.5 — page discovery and field matching

This release uses the existing v3 protocol. Install the updated extension and companion from the same ZIP. If updating in place, extract over the existing files, reload the extension and keep its registered ID. Setup for a new installation is in the included README.

Open an authorized HTTPS page with a Feedback link. In Background form task, try

> Open Feedback. Set Name to QA and Topic to Design and Comment to Excellent. Expect Feedback received.

The active tab supplies the starting path. The popup resolves a named, visible same-origin link locally. No page text goes to Qwen. When already on the form, omit the Open sentence. A complex route still needs explicit paths. Duplicate links, queries, fragments and unsupported destinations require manual review. Check that each displayed path is safe to read before starting.

Qwen extracts fields and the expected heading. It cannot add navigation. The runner requires a one-to-one match for every input and its visible label. It accepts a small vocabulary of name, comment, topic, email and phone variants. Unsupported or ambiguous forms stop. Review actual labels, values, button and POST path before approval. The v3 login, dynamic page and cloud restrictions continue to apply.

The test uses a disposable Chromium profile, a test-only permission for the fixture origin and a TLS test server. No live third-party submission or personal browser profile is involved. Run python companion/build_reader.py and python e2e/form_smoke.py --ollama with the Windows setup from the v3 report.
