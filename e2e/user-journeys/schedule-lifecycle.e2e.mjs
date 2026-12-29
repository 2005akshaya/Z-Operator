import fs from 'node:fs';
/**
 * Real-User Schedule Creation, Workflow Publishing & Worker Execution E2E (`schedule-lifecycle.e2e.mjs`)
 * Covers SCHEDULE-01 through SCHEDULE-09 + JOURNEY C using 100% rendered UI controls:
 *   SCHEDULE-01: Fresh workspace with no workflows -> actionable modal guidance & 0 silent POSTs
 *   SCHEDULE-02: Create, edit, save, reload, validate, and publish a workflow purely via UI
 *   SCHEDULE-03: Published workflow dropdown (including newer draft v2 not hiding published v1)
 *   SCHEDULE-04: Actual recurring schedule creation (QA Daily CRM Check, Asia/Kolkata, 09:00, max 7) + refresh, re-login, and backend restart persistence
 *   SCHEDULE-05: One-time schedule creation + past-time rejection + local wall-clock display
 *   SCHEDULE-06: Signed webhook schedule creation + one-time HMAC secret modal + zero Web Storage persistence
 *   SCHEDULE-07: Edit single properties, Cancel edits, Enable, Pause, Resume, Dry-run test trigger, Disable
 *   SCHEDULE-08: Near-future one-time UI schedule -> UI Enable -> Real Worker + R1 Chromium execution -> Occurrence link -> Run history -> Dataset -> Report download -> No duplicate execution
 *   SCHEDULE-09: Inline accessible form/modal error handling with preserved user input
 */
import path from 'node:path';
import {
  SHOT_DIR,
  assert,
  attachSanitizedNetworkAuditor,
  makeSyntheticIdentity,
  startIsolatedStack,
  uiBootstrapWorkspaceRolesAndSite,
  uiRegisterAndSignIn,
  writeSanitizedEvidence,
} from './_harness.mjs';

function futureWallClockInZone(offsetMs, zone = 'Asia/Kolkata') {
  const shown = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(Date.now() + offsetMs);
  const [date, time] = shown.split(' ');
  return { date, time };
}

async function main() {
  const stack = await startIsolatedStack({
    withWorker: true,
    allowSyntheticAdapters: false,
    withR1FixturePort: true,
  });
  const { browser, webOrigin, crmOrigin } = stack;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const audit = attachSanitizedNetworkAuditor(page);

  try {
    const id = makeSyntheticIdentity('sched-user');
    await uiRegisterAndSignIn(page, webOrigin, {
      name: 'Schedule QA Operator',
      email: id.email,
      password: id.password,
    });
    await uiBootstrapWorkspaceRolesAndSite(page, webOrigin, {
      workspaceName: `Schedule QA WS ${id.suffix}`,
      roleLabels: ['Operator', 'Workflow Editor'],
      siteOrigin: crmOrigin,
      siteLabel: 'Synthetic CRM R1',
    });

    // =========================================================================
    // SCHEDULE-01 — Fresh workspace with no workflows
    // =========================================================================
    await page.getByRole('link', { name: 'Schedules' }).click();
    await page.waitForURL(/\/schedules/, { timeout: 10_000 });
    await page.getByText('Published workflow version required', { exact: true }).waitFor();
    assert(
      /Published workflow version required/i.test(await page.locator('main').innerText()),
      'Expected prerequisite banner on Schedules page when no published workflows exist',
    );

    await page.getByRole('button', { name: 'New schedule' }).first().click();
    const modal01 = page.getByRole('dialog');
    await modal01.waitFor({ state: 'visible' });
    assert(
      /No published workflow versions found/i.test(await modal01.innerText()),
      'Expected missing-workflow guidance inside New schedule modal',
    );

    await modal01.getByLabel('Schedule name').fill('Premature Schedule Attempt');
    const beforeS01Idx = audit.entries.length;
    await modal01.getByRole('button', { name: 'Create schedule' }).click();
    await page.waitForTimeout(300);
    assert(
      audit.mutationsSince(beforeS01Idx).length === 0,
      'Must not send POST /schedules when no published workflow version exists',
    );
    assert(
      /published workflow version is required/i.test(await modal01.innerText()),
      'Expected explicit inline validation message inside modal (no silent return)',
    );
    assert(
      (await modal01.getByLabel('Schedule name').inputValue()) === 'Premature Schedule Attempt',
      'User input must be preserved after recoverable validation failure',
    );
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-schedule-01-prerequisite-guidance.png') });

    // Click actionable "Create workflow" button inside the modal!
    await modal01.getByRole('button', { name: 'Create workflow' }).click();
    await page.waitForURL(/\/workflows$/, { timeout: 10_000 });

    // =========================================================================
    // SCHEDULE-02 — Create, configure, save, reload, validate & publish workflow via UI
    // =========================================================================
    await page.getByRole('button', { name: 'New workflow' }).first().click();
    const wfModal = page.getByRole('dialog');
    await wfModal.getByLabel('Workflow name').fill('Synthetic CRM Daily Enquiries');
    await wfModal.getByLabel('Description').fill('Read and verify synthetic CRM enquiries table');
    await wfModal.getByRole('button', { name: 'Create & open builder' }).click();
    await page.waitForURL(/\/workflows\/[^/]+\/edit/, { timeout: 15_000 });

    // Verify v1 draft initialized with steps bound to approved site; add a Wait step, configure schema & save draft
    await page.getByRole('heading', { name: 'Workflow builder' }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /Wait/i }).click();
    await page.getByLabel('Bounded delay (seconds)').fill('5');
    await page.getByLabel('Input parameters (comma-separated)').fill('region');
    await page.getByLabel('Output fields (comma-separated)').fill('enquiry_id, customer, status, amount');

    // Switch to List view & move Wait step up before Verify
    await page.getByRole('button', { name: 'List view' }).click();
    await page.getByRole('button', { name: /Move Wait for table up/i }).click();

    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByText(/Saved draft version 1/i).waitFor({ state: 'visible', timeout: 10_000 });

    // Refresh browser & verify saved configuration persisted
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Workflow builder' }).waitFor({ state: 'visible' });
    assert(
      (await page.getByLabel('Input parameters (comma-separated)').inputValue()).includes('region'),
      'Saved input parameters did not persist across reload',
    );
    assert(
      (await page.getByLabel('Output fields (comma-separated)').inputValue()).includes('customer'),
      'Saved output fields did not persist across reload',
    );

    // Validate & Publish v1 via UI
    await page.getByRole('button', { name: 'Validate' }).click();
    await page.getByText(/Validated/i).first().waitFor({ state: 'visible', timeout: 10_000 });

    await page.getByRole('button', { name: 'Publish version' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish version' }).click();
    await page.getByText(/Published version 1 is immutable/i).waitFor({ state: 'visible', timeout: 10_000 });

    // SCHEDULE-03 edge case: create newer Draft v2 and verify v1 published STILL shows in Schedules dropdown!
    await page.getByRole('button', { name: 'New draft version' }).click();
    await page.getByText(/Created editable Draft version 2/i).waitFor({ state: 'visible', timeout: 10_000 });

    // Verify /workflows library lists the workflow under default "All states" filter!
    await page.getByRole('button', { name: /Workflow library/i }).click();
    await page.waitForURL(/\/workflows$/, { timeout: 10_000 });
    await page.getByText('Synthetic CRM Daily Enquiries').waitFor({ state: 'visible', timeout: 10_000 });

    // =========================================================================
    // SCHEDULE-03 & SCHEDULE-04 — Published dropdown & Actual recurring schedule creation
    // =========================================================================
    await page.getByRole('link', { name: 'Schedules' }).click();
    await page.waitForURL(/\/schedules/, { timeout: 10_000 });
    await page.getByRole('button', { name: 'New schedule' }).first().click();

    const schedModal = page.getByRole('dialog');
    await schedModal.waitFor({ state: 'visible' });
    await schedModal.getByLabel('Published workflow version').locator('option', {hasText: /Synthetic CRM Daily Enquiries/}).waitFor({state:'attached'});
    const wfOptions = await schedModal.getByLabel('Published workflow version').locator('option').allInnerTexts();
    assert(
      wfOptions.some((t) => /Synthetic CRM Daily Enquiries · v1/i.test(t)),
      `Published v1 missing from dropdown despite newer v2 draft; got: ${JSON.stringify(wfOptions)}`,
    );
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-schedule-03-published-dropdown.png') });

    const futureEnd = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    await schedModal.getByLabel('Schedule name').fill('QA Daily CRM Check');
    await schedModal.getByLabel('Trigger type').selectOption('cron');
    await schedModal.getByLabel('Time (HH:MM)').fill('09:00');
    await schedModal.getByLabel('Timezone').fill('Asia/Kolkata');
    await schedModal.getByLabel('End date').fill(futureEnd);
    await schedModal.getByLabel('Max runs (finite)').fill('7');
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-schedule-04-form-completed.png') });

    const beforeCreateSchedIdx = audit.entries.length;
    await schedModal.getByRole('button', { name: 'Create schedule' }).click();
    await schedModal.waitFor({ state: 'hidden', timeout: 10_000 });

    const createSchedMuts = audit
      .mutationsSince(beforeCreateSchedIdx)
      .filter((e) => e.method === 'POST' && e.path.endsWith('/schedules'));
    assert(createSchedMuts.length === 1, `Expected exactly 1 POST /schedules, got ${createSchedMuts.length}`);
    const createdReq = createSchedMuts[0];
    assert(createdReq.status === 201, `Expected HTTP 201 on POST /schedules, got ${createdReq.status}`);
    assert(createdReq.hasCsrfHeader && createdReq.hasIdempotencyHeader, 'Missing CSRF or Idempotency header on POST /schedules');
    assert(createdReq.requestBody.trigger_type === 'cron', 'Wrong trigger_type');
    assert(createdReq.requestBody.expression === '0 9 * * *', `Expected cron '0 9 * * *', got ${createdReq.requestBody.expression}`);
    assert(createdReq.requestBody.timezone === 'Asia/Kolkata', 'Wrong timezone');
    assert(createdReq.requestBody.max_runs === 7, 'Wrong max_runs');
    assert(createdReq.responseBody.enabled === false, 'New schedule must start disabled by default');

    await page.getByRole('cell', { name: 'QA Daily CRM Check' }).waitFor({ state: 'visible' });
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-schedule-04-created-in-list.png') });

    // Persistence across browser refresh, logout/re-login, and backend restart!
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('cell', { name: 'QA Daily CRM Check' }).waitFor({ state: 'visible' });

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: /Sign out/i }).click();
    await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    await page.getByLabel(/^Email/i).fill(id.email);
    await page.getByLabel(/^Password/i).fill(id.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/schedules$/, { timeout: 15_000 });

    await page.getByRole('cell', { name: 'QA Daily CRM Check' }).waitFor();
    await page.goto('about:blank');
    await stack.restartBackend();
    await page.goto(webOrigin+'/schedules', { waitUntil: 'networkidle' });
    await page.getByRole('cell', { name: 'QA Daily CRM Check' }).waitFor({ state: 'visible', timeout: 15_000 });

    // =========================================================================
    // SCHEDULE-05 & SCHEDULE-09 — One-time schedule + past-time & invalid-timezone error handling
    // =========================================================================
    await page.getByRole('button', { name: 'New schedule' }).first().click();
    const onceModal = page.getByRole('dialog');
    await onceModal.getByLabel('Schedule name').fill('One-Time Past Probe');
    await onceModal.getByLabel('Trigger type').selectOption('once');
    assert((await onceModal.getByLabel('Max runs (single)').inputValue()) === '1', 'One-time max runs must be locked to 1');

    // Past date rejection inside modal
    await onceModal.getByLabel('Run date').fill('2024-01-10');
    await onceModal.getByLabel('Time (HH:MM)').fill('09:00');
    await onceModal.getByRole('button', { name: 'Create schedule' }).click();
    await onceModal.getByText(/future run date and time/i).waitFor({ state: 'visible', timeout: 5_000 });

    // Invalid timezone rejection inside modal
    const tomorrow = futureWallClockInZone(2 * 86400000, 'Asia/Kolkata');
    await onceModal.getByLabel('Run date').fill(tomorrow.date);
    await onceModal.getByLabel('Timezone').fill('Invalid/Zone');
    await onceModal.getByRole('button', { name: 'Create schedule' }).click();
    await onceModal.getByText(/valid IANA timezone/i).waitFor({ state: 'visible', timeout: 5_000 });
    assert((await onceModal.getByLabel('Schedule name').inputValue()) === 'One-Time Past Probe', 'Input lost after error');

    // Valid future one-time schedule in Asia/Kolkata at 09:00 -> verify local display remains 09:00 (not 03:30 UTC)
    await onceModal.getByLabel('Schedule name').fill('QA One-Time Tomorrow');
    await onceModal.getByLabel('Timezone').fill('Asia/Kolkata');
    await onceModal.getByRole('button', { name: 'Create schedule' }).click();
    await onceModal.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByRole('cell', { name: 'QA One-Time Tomorrow' }).click();
    assert((await page.getByLabel('Time', {exact:true}).inputValue()) === '09:00', 'Expected 09:00 in Asia/Kolkata, not UTC slice');

    // =========================================================================
    // SCHEDULE-06 — Signed webhook schedule + one-time HMAC signing key
    // =========================================================================
    await page.getByRole('button', { name: 'New schedule' }).first().click();
    const whModal = page.getByRole('dialog');
    await whModal.getByLabel('Schedule name').fill('QA Signed Webhook Intake');
    await whModal.getByLabel('Trigger type').selectOption('webhook');
    await whModal.getByRole('button', { name: 'Create schedule' }).click();
    await whModal.waitFor({ state: 'hidden', timeout: 10_000 });

    await page.getByRole('cell', { name: 'QA Signed Webhook Intake' }).click();
    await page.getByRole('button', { name: 'Rotate webhook key' }).click();
    const keySecret = await page.getByTestId('webhook-secret-once').innerText();
    assert(keySecret.length >= 24, 'Expected non-empty one-time HMAC webhook secret');
    const storageCheck = await page.evaluate(
      (sec) => JSON.stringify(window.localStorage).includes(sec) || JSON.stringify(window.sessionStorage).includes(sec),
      keySecret,
    );
    assert(!storageCheck, 'Webhook secret leaked into browser storage');
    await page.getByRole('button', { name: 'I have copied this key' }).click();

    // =========================================================================
    // SCHEDULE-07 — Schedule management (edit 1 field, Cancel edits, Enable, Pause, Resume, Test trigger, Disable)
    // =========================================================================
    await page.getByRole('cell', { name: 'QA Daily CRM Check' }).click();
    assert(await page.getByLabel('End date').inputValue() === futureEnd, 'End date changed after reload in Asia/Kolkata');
    // Edit Time then Cancel edits -> reverts cleanly
    await page.getByLabel('Time', {exact:true}).fill('11:30');
    await page.getByRole('button', { name: 'Cancel edits' }).click();
    assert((await page.getByLabel('Time', {exact:true}).inputValue()) === '09:00', 'Cancel edits did not revert Time');

    // Edit 1 property (Missed run policy -> skip) and Save -> verify Time (09:00) and Max runs (7) stay intact!
    await page.getByLabel('Missed run policy').selectOption('skip');
    await page.getByRole('button', { name: 'Save schedule' }).click();
    await page.getByText(/Saved schedule "QA Daily CRM Check"/i).waitFor({ state: 'visible', timeout: 10_000 });
    assert((await page.getByLabel('Time', {exact:true}).inputValue()) === '09:00', 'Unrelated Time changed when updating policy');
    assert((await page.getByLabel('Max runs').inputValue()) === '7', 'Unrelated Max runs changed when updating policy');

    // Enable -> Pause -> Resume -> Dry-run test trigger
    await page.getByRole('button', { name: /^(Enable|Resume)$/ }).click();
    await page.getByRole('button', { name: 'Pause' }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();

    await page.getByRole('button', { name: /Test trigger \(dry-run\)/i }).click();
    await page.getByText(/Dry-run test triggered/i).waitFor({ state: 'visible', timeout: 10_000 });

    // Disable the synthetic "QA One-Time Tomorrow" schedule via ConfirmDialog
    await page.getByRole('cell', { name: 'QA One-Time Tomorrow' }).click();
    await page.getByRole('button', { name: 'Disable QA One-Time Tomorrow' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Disable schedule' }).click();
    await page.getByText(/Disabled schedule "QA One-Time Tomorrow"/i).waitFor({ state: 'visible', timeout: 10_000 });

    // =========================================================================
    // SCHEDULE-08 — Real worker + R1 Chromium execution of near-future UI schedule
    // =========================================================================
    const nearFuture = futureWallClockInZone(65_000, 'Asia/Kolkata');
    await page.getByRole('button', { name: 'New schedule' }).first().click();
    const execModal = page.getByRole('dialog');
    await execModal.getByLabel('Schedule name').fill('Live Worker R1 Schedule');
    await execModal.getByLabel('Trigger type').selectOption('once');
    await execModal.getByLabel('Run date').fill(nearFuture.date);
    await execModal.getByLabel('Time (HH:MM)').fill(nearFuture.time);
    await execModal.getByLabel('Timezone').fill('Asia/Kolkata');
    await execModal.getByRole('button', { name: 'Create schedule' }).click();
    await execModal.waitFor({ state: 'hidden', timeout: 10_000 });

    await page.getByRole('cell', { name: 'Live Worker R1 Schedule' }).click();
    await page.getByRole('button', { name: /^(Enable|Resume)$/ }).click();
    await page.getByRole('button', { name: 'Pause' }).waitFor({ state: 'visible', timeout: 10_000 });

    // Wait up to 85s for wall-clock due time + real worker & R1 Chromium extraction
    const deadline = Date.now() + 85_000;
    let runButtonFound = false;
    while (Date.now() < deadline) {
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByRole('cell', { name: 'Live Worker R1 Schedule' }).click();
      const occRunBtn = page.locator('table button', { hasText: /^R-[0-9A-F]{4}$/ }).first();
      if ((await occRunBtn.count()) > 0) {
        runButtonFound = true;
        break;
      }
      await page.waitForTimeout(2_000);
    }
    assert(runButtonFound, 'Worker did not dispatch due UI schedule into an occurrence with a linked run ID');
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-schedule-08-worker-dispatched-occurrence.png') });

    // Verify single execution (no duplicate occurrence) after another 2s worker poll
    await page.waitForTimeout(2_000);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('cell', { name: 'Live Worker R1 Schedule' }).click();
    const dispatchedCount = await page.locator('table button', { hasText: /^R-[0-9A-F]{4}$/ }).count();
    assert(dispatchedCount === 1, `One-time schedule must execute once; observed ${dispatchedCount} run links`);

    // Click the occurrence's R-XXXX link -> navigates to /history/:runId!
    await page.locator('table button', { hasText: /^R-[0-9A-F]{4}$/ }).first().click();
    await page.waitForURL(/\/history\/[0-9a-f-]+/, { timeout: 10_000 });

    // ENQ-102 deliberately has a missing amount. Partial is the expected terminal state.
    // The history status filter always includes an option named Completed.
    // Only the row for the linked occurrence can prove that extraction finished.
    const runId = new URL(page.url()).pathname.split('/')[2];
    const runRow = page.getByRole('button').filter({ hasText: 'R-' + runId.slice(-4).toUpperCase() });
    const runDoneDeadline = Date.now() + 60_000;
    while (Date.now() < runDoneDeadline) {
      await runRow.waitFor();
      if (/Partial|Completed|Failed|Blocked/i.test(await runRow.innerText())) break;
      await page.waitForTimeout(1_500);
      await page.reload({ waitUntil: 'networkidle' });
    }
    const runText = await runRow.innerText();
    assert(/Partial/i.test(runText), 'Expected Partial for the incomplete CRM fixture, saw ' + runText);
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-schedule-08-resulting-run-history.png') });

    // Verify extracted dataset rows from real R1 Chromium visit!
    await page.getByRole('link', { name: 'Datasets' }).click();
    await page.waitForURL(/\/datasets/, { timeout: 10_000 });
    await page.getByText(/ENQ-/i).first().waitFor({ state: 'visible', timeout: 10_000 });

    // Generate & download CSV report from the scheduled run via UI!
    await page.getByRole('link', { name: 'Reports' }).click();
    await page.waitForURL(/\/reports/, { timeout: 10_000 });
    await page.getByRole('button', {name: /^CSV/}).click();
    await page.getByRole('button', {name:'Generate CSV', exact:true}).click();
    const downloadButton = page.getByRole('button', {name:'Download CSV', exact:true});
    await downloadButton.waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
    const csv = fs.readFileSync(await download.path(), 'utf8');
    assert(csv.includes('ENQ-101') && csv.includes('ENQ-102'), 'CSV must include both complete and incomplete CRM enquiries');

    audit.assertCleanPageErrors('Schedule Lifecycle Suite');
    const summary = {
      suite: 'schedule-lifecycle.e2e.mjs',
      status: 'PASS',
      scheduledRunStatus: 'partial',
      verifiedCsvEnquiries: ['ENQ-101', 'ENQ-102'],
      scenariosVerified: [
        'SCHEDULE-01',
        'SCHEDULE-02',
        'SCHEDULE-03',
        'SCHEDULE-04',
        'SCHEDULE-05',
        'SCHEDULE-06',
        'SCHEDULE-07',
        'SCHEDULE-08',
        'SCHEDULE-09',
      ],
      createScheduleNetworkEvidence: createSchedMuts[0],
    };
    writeSanitizedEvidence('schedule-lifecycle.evidence.json', summary);
    console.log(JSON.stringify({ suite: summary.suite, status: 'PASS', scenarios: summary.scenariosVerified.length }, null, 2));
  } finally {
    await ctx.close().catch(() => {});
    await stack.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
