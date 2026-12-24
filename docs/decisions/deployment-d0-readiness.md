# D0 Windows local pilot readiness

**Decision.** The source candidate is ready for D1 local packaging and rehearsal with synthetic data. The candidate is `083da0dab749876e1ad9bced109f19445601809b` from `codex/qa-phase9-security-audit`. Its I4 base `20391d6` is in Git ancestry, and the checkout was clean at review. Keep all pilot services on loopback. Use one worker, one isolated Chromium context, and no live provider, paid feature, cloud resource or company data. The review did not install or deploy services.

## Release evidence

| Check | D0 observation |
|---|---|
| Q0–Q4 | The committed Q4 register contains 13 passing entries, zero failures, zero reported critical/high findings and three external blocks. The audit signs off on a conditional local pilot. [Q4 report](qa-phase9-release-audit.md) · [Evidence register](qa-evidence-register-q4.json) |
| Application | QA evidence records 203 REST operations, 90 tables, 85 FORCE RLS tables and 7 least-privilege roles. Git contains migrations `0001`–`0007`. D1 must apply them to a fresh isolated pilot database and check readiness and privileges there. |
| Existing services | `pg_isready` reported loopback PostgreSQL accepting connections on 5432. Read-only probes returned HTTP 200 for API readiness on 8001 and web on 4173, and HTTP 404 on API readiness at 8000. These probes confirm reachability of existing listeners. They do not establish which revision they serve. |
| Source custody | Git had 243 tracked files. A filename scan found no tracked `.env`, key, dump, database, `auth-state` or `dist` artifacts. `git check-ignore` confirmed the local env, Playwright browser cache and generated frontend assets are ignored. `git remote` returned no entries. Keep the pilot source local. Review access before publishing a source archive or adding a remote. |
| Companion | The tracked MV3 manifest requests `activeTab`, `scripting`, `nativeMessaging` and `storage`. Optional host permissions are loopback-only. The native installer supports per-user Chrome and Edge registration. D1 needs a working launcher, the actual extension ID, and a pair/revoke/uninstall rehearsal on an isolated browser profile. |

## Host and dependency inventory

| Item | Recorded version or capacity |
|---|---|
| Windows | `10.0.26300`, 7.73 GiB visible RAM and about 688 MiB free at sample time |
| Disk | E: 66.5 GiB free. C: 7.7 GiB free. Place the clean checkout, Playwright cache and pilot data on E:. |
| Toolchain | Git `2.56.1.windows.2`, Node `24.18.0`, npm `11.16.0`, Python `3.12.16`, uv `0.13.7`, PostgreSQL tools `16.8`, with `pg_dump` and `pg_restore` present |
| Browsers | Chrome `159.0.8154.113`, Edge `159.0.4402.72`, pinned Playwright Chromium `145.0.7632.6` present in the workspace cache |
| npm lock | 340 package records with declared licenses. Direct runtime dependencies are React Query `5.108.9`, React and React DOM `19.3.1`, React Router DOM `7.18.8` and Zod `4.6.7` under MIT, plus Lucide React `0.546.0` under ISC. |
| Python lock | 78 records. Installed direct runtime metadata reviewed below. Build and dev dependencies are resolved from the lockfile. |

| Python license metadata | Direct runtime packages inspected |
|---|---|
| MIT | FastAPI `0.116.2`, Pydantic `2.11.10`, pydantic-settings `2.8.1`, SQLAlchemy `2.0.59`, Alembic `1.15.2`, argon2-cffi `23.1.0`, openpyxl `3.1.5`, LangGraph `0.4.10` |
| BSD-3-Clause | Uvicorn `0.34.3` |
| LGPL-3.0-only | psycopg `3.2.13` |
| Apache-2.0 OR BSD-3-Clause | cryptography `44.0.3` |
| Apache-2.0 | python-multipart `0.0.37`, optional Playwright `1.58.0` |

This is a package metadata inventory. Review transitive notices and bundled browser distribution terms before shipping binaries outside the local pilot.

## Checks rerun during D0

- `npm run typecheck` exited 0. `npm test` passed 63 tests across six files.
- From `backend`, `.\.venv\Scripts\alembic.exe heads` returned the single source head `0007_b7_artifacts_rls_returning`. No database migration was run during D0.
- `python -m companion.installer dry-run` returned a single exact `chrome-extension://` origin with the synthetic ID `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`. This rendered a manifest only. The example Python executable is a placeholder for the D1 launcher, and no registry entry was changed.
- The backend, runner and security test outcomes above are retained Q4 evidence. D0 did not rerun those suites.

## D1 rehearsal scope

1. Create a clean checkout from the recorded candidate on E:. Keep the current checkout and running listeners intact and use validated free ports. Use `npm ci`, `uv sync --frozen --extra runner` and the locked Chromium revision. Measure host memory before starting the combined workload.
2. Create an isolated pilot PostgreSQL database and separate per-role connection configuration. Keep environment values and session keys in ignored local storage. Use the migrator only for Alembic, and verify API and worker roles have neither `SUPERUSER` nor `BYPASSRLS`. Start one API, one worker and a same-origin frontend configuration. Verify default-disabled live providers and `free_only=true` using the pilot profile.
3. Seed only a synthetic demo workspace. Rehearse sign-in, Chromium extraction and XLSX download, guarded fixture update and recovery. Verify export values and quiet restart. Capture exact checkout, revision, commands and observed results.
4. Generate the companion launcher and manifest in the clean checkout. Review the exact extension ID and per-user paths. Rehearse installation, pairing, revocation and uninstall using an isolated Chrome or Edge profile. Keep the native host registration scoped to that profile's extension ID and the local Windows user.

## Backup and operations plan

Use a private, verified encrypted backup destination with restricted Windows access. Drain the worker and reconcile pending or unknown effects before taking a coordinated PostgreSQL custom-format `pg_dump`, private-artifact snapshot and manifest of checksums, candidate commit and Alembic head. Keep connection credentials and key recovery material separately in approved storage. Do not place dumps, local env files, browser cookies, key stores or private artifacts in Git. Stage and check restore in a new loopback database with the pinned PostgreSQL major, its least-privilege roles and an isolated artifact root. Verify schema heads, RLS, sample synthetic runs and artifact downloads before release signoff. Keep restored schedulers and workers stopped until old leases and dispatch state are reviewed. Actual encrypted destination verification, restore rehearsal, and rollback signoff are later deployment evidence.

## Hosted decision

D2 requires verified, owner-authorized zero-cost hosting, PostgreSQL, private artifacts and isolated browser availability, with TLS, restart and quota evidence. Q4 supplied no verified hosted accounts or cost evidence. Treat D2 as blocked until those prerequisites are met. D3 can document a restricted local pilot after the local release proof and the applicable gate decision. There is no hosted URL or uptime claim.
