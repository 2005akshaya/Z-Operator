/**
 * Sequential Real-User Playwright E2E Runner (~8 GB RAM Safe).
 * Builds the production HTTP bundle once, then executes each isolated real-user UI suite sequentially.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT, ensureHttpDistBuilt, writeSanitizedEvidence } from './_harness.mjs';

const SUITES = [
  'auth-and-onboarding.e2e.mjs',
  'schedule-lifecycle.e2e.mjs',
  'workspace-management.e2e.mjs',
  'core-features-and-persistence.e2e.mjs',
  'extended-business-and-governance.e2e.mjs',
];

function main() {
  ensureHttpDistBuilt();
  const results = [];
  for (const scriptName of SUITES) {
    const scriptPath = path.join(ROOT, 'e2e', 'user-journeys', scriptName);
    const started = Date.now();
    console.log(`\n=== [REAL-USER E2E] Running ${scriptName} ===`);
    const child = spawnSync(process.execPath, [scriptPath], {
      cwd: ROOT,
      env: { ...process.env, ZO_SKIP_E2E_BUILD: 'true' },
      stdio: 'inherit',
    });
    results.push({
      suite: scriptName,
      status: child.status === 0 ? 'PASS' : 'FAIL',
      exitCode: child.status,
      durationMs: Date.now() - started,
    });
  }
  const failed = results.filter((result) => result.status === 'FAIL');
  writeSanitizedEvidence('all-user-journeys.summary.json', {
    executedAtUtc: new Date().toISOString(),
    totalSuites: results.length,
    passedSuites: results.length - failed.length,
    failedSuites: failed.length,
    results,
  });
  if (failed.length) {
    process.exitCode = 1;
    console.error('Failed user journeys', failed);
    return;
  }
  console.log('\n=== ALL REAL-USER PLAYWRIGHT E2E SUITES PASSED ===');
  console.log(JSON.stringify(results, null, 2));
}

main();
