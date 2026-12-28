# Priority 2 hosted verification

28 December 2026 UTC. Existing Render Free service z-operator-pilot-c9bh at f046d8c. No paid resources added. This check covers controlled read-only browser execution, scheduling, sleep recovery and private storage.

## Results

The hosted API registered temporary QA identities in two isolated organizations. Each created and published a three-step workflow, scheduled one-time runs, enabled them and logged out. Only the current QA workspace was temporarily allowed to run the packaged Chromium exercise. No existing workspace received permission.

| Scheduled UTC | Worker dispatch UTC | Completed UTC | Delay to completion | Result |
| --- | --- | --- | --- | --- |
| 17:42:00 | 17:42:01 | 17:42:16 | 16 s | Awake, passed |
| 18:02:00 | 18:02:01 | 18:02:12 | 12 s | Awake, passed. Intervening traffic prevented classification as a cold start. |
| 18:25:00 | 18:25:58 | 18:26:12 | 72 s | After shutdown, passed |

Each schedule disabled after a single occurrence. Each run recorded cloud mode, completed status, passing verification, one job attempt, three completed steps, three observed rows and three evidence records. Chromium loaded packaged synthetic CRM documents through intercepted requests at the reserved pilot origin. No third-party sites or personal credentials were used. The three operations were navigate, extract and verify.

Render logs showed the process finished at 18:22:16.807 and startup completed at 18:25:56.382. The QA client stayed logged out. The monitor used database reads and Render logs during the idle window. The service resumed without a manual wake request and the run completed once. The database role cannot read cron.job, so the specific wake request and HTTP response were not independently traced. The observation demonstrates recovery in one trial. It provides no exact-time guarantee or uptime commitment.

## Storage and background work

The opt-in test used the application's SupabaseArtifactStore with a generated private object. Upload, byte count, digest, authenticated download in a second client, public and anonymous access denial, deletion and absence checks all passed. This is a direct storage integration test. The hosted report export UI was outside this check.

Local pytest covered scheduling, misfires, competing workers, signed webhooks, standalone worker restart, storage, hosted readiness and hybrid controls. The first run passed 15 with one opt-in storage skip. That skipped test passed in a separate live run. Four additional tests passed for lease fencing and reconnect, standalone worker operation, unknown-effect retry prevention and browser result persistence. Ruff passed on the adjusted opt-in storage test. ZO_D2_STORAGE_ENV now optionally selects the private settings file in a separate worktree. No credentials were copied into this report.

## Remaining limits

The single-workspace QA allowance was cleared and both temporary workspaces were removed. Independent database checks found zero QA accounts, workspaces and schedules and one remaining organization. No personal workspace was changed. The active deployment still limits cloud execution to the explicitly allowed packaged workflow. Arbitrary website execution is unavailable. Cloudflare adapter support is absent. Live Gemini planning was not activated or tested. Google requires API users to be 18 or older. No model request was sent.

[Render Free service behavior](https://render.com/docs/free) and [Google Gemini API terms](https://ai.google.dev/gemini-api/terms).
