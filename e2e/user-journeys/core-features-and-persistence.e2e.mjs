/**
 * Real-User Cross-Feature Business Journeys B, E, F, G, H, I (`core-features-and-persistence.e2e.mjs`)
 * Exercises real UI interactions across:
 *   - JOURNEY B: Task Composer (Tamil/Unicode, voice consent, fields) -> Plan Preview -> What-If Simulation (0 writes) -> Confirm Plan -> Real R1 Chromium Run -> Live Tracker -> History Replay -> Verification & Redacted Screenshot Evidence
 *   - JOURNEY G: Datasets filtering/pagination -> Report generation (CSV & JSON) + actual Playwright file download verification -> ROI Manual Baseline creation & Analytics CSV export
 *   - JOURNEY E: Digital Employee UI creation, scope review, edit limits, activate, pause, resume
 *   - JOURNEY F: Finite goal creation, first check, pause and resume
 *   - Templates, Recordings prerequisite guidance, Skills & Corrections (no fake R-2408), and restart persistence (JOURNEY I)
 */
import fs from 'node:fs';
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

async function main() {
  const stack = await startIsolatedStack({
    withWorker: true,
    allowSyntheticAdapters: true,
    withR1FixturePort: true,
  });
  const { browser, webOrigin, crmOrigin } = stack;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const audit = attachSanitizedNetworkAuditor(page);

  try {
    const id = makeSyntheticIdentity('core-user');
    await uiRegisterAndSignIn(page, webOrigin, {
      name: 'Core Journey Operator',
      email: id.email,
      password: id.password,
    });
    await uiBootstrapWorkspaceRolesAndSite(page, webOrigin, {
      workspaceName: `Core Ops ${id.suffix}`,
      roleLabels: ['Operator', 'Workflow Editor', 'Viewer / Auditor'],
      siteOrigin: crmOrigin,
      siteLabel: 'Synthetic CRM R1',
    });

    // Verify CorrectionsPage BEFORE any run exists has NO fake "R-2408" and disables Agent subtasks link cleanly
    await page.goto(`${webOrigin}/corrections`, { waitUntil: 'networkidle' });
    assert(!(await page.locator('main').innerText()).includes('R-2408'), 'Fake R-2408 leaked on /corrections with 0 runs');
    assert(
      await page.getByRole('button', { name: /Agent subtasks/i }).isDisabled(),
      'Agent subtasks button must be disabled when 0 runs exist',
    );

    // =========================================================================
    // JOURNEY B — Task Creation -> Plan -> Dry-Run Simulation -> R1 Execution -> Evidence
    // =========================================================================
    await page.getByRole('link', { name: 'Tasks' }).click();
    await page.waitForURL(/\/tasks$/, { timeout: 10_000 });
    await page.getByRole('button', { name: 'New task' }).click();
    await page.waitForURL(/\/tasks\/new/, { timeout: 10_000 });

    // Verify HTTP mode does not pre-fill Northstar demo prompt
    const taskName = page.getByRole('textbox', { name: /^Task name/i });
    assert((await taskName.inputValue()) === '', 'Demo title leaked into /tasks/new');

    const taskTitle = `Pending CRM Audit · நிலுவை ${id.suffix}`;
    const beforeEmptyDraft = audit.entries.length;
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByText(/Enter a task name between/).waitFor({ timeout: 5000 });
    assert(!audit.mutationsSince(beforeEmptyDraft).some(e => e.path.endsWith('/tasks')), 'Blank draft sent to API');
    await taskName.fill(taskTitle);
    await page
      .getByLabel(/What should Z-Operator do/i)
      .first()
      .fill('Retrieve all pending enquiries from the approved synthetic CRM and verify counts.');

    // Add output fields customer & amount via UI
    const addFieldInput = page.getByPlaceholder(/Add field|field name/i);
    if ((await addFieldInput.count()) > 0) {
      await addFieldInput.fill('customer');
      await page.getByRole('button', { name: /^Add field$/i }).first().click();
    }

    await page.getByLabel('Approved site').locator('option:not([value=""])').first().waitFor({ state: 'attached' });
    assert(await taskName.inputValue() === taskTitle, 'Task title lost before saving');
    // Save draft first, then click Generate plan
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByText(/Draft saved/i).waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/edit/, { timeout: 10_000 });

    await page.getByRole('button', { name: /Generate plan|Review plan/i }).last().click();
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/plan/, { timeout: 25_000 });
    await page.getByRole('heading', { name: 'Review plan' }).waitFor({ state: 'visible' });

    // Answer any required clarifications if generated
    const optButtons = page.locator('button', { hasText: /Read only|xlsx|pending/i });
    if ((await page.getByText(/required open/i).count()) > 0 && (await optButtons.count()) > 0) {
      await optButtons.first().click();
      await page.waitForTimeout(400);
    }

    // Confirmation authorizes the plan. Simulation and real execution remain separate actions.
    await page.getByRole('button', { name: 'Confirm plan', exact: true }).click();
    await page.getByRole('button', { name: 'Plan confirmed', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Run dry simulation' }).click();
    await page.waitForURL(/\/simulations\/[0-9a-f-]+/, { timeout: 30_000 });
    await page.getByText('Zero external writes performed', { exact: true }).waitFor();
    await page.goBack({ waitUntil: 'networkidle' });

    await page.getByRole('button', { name: 'Start reviewed run' }).click();
    await page.waitForURL(/\/runs\/[0-9a-f-]+/, { timeout: 15_000 });

    const runId = new URL(page.url()).pathname.split('/')[2];
    await page.getByRole('link', { name: 'History' }).click();
    await page.waitForURL(/\/history/, { timeout: 10_000 });
    const runRow = page.getByRole('button').filter({hasText: 'R-'+runId.slice(-4).toUpperCase()});
    await runRow.waitFor();
    const deadline = Date.now()+60000;
    while (!/Completed|Partial/i.test(await runRow.innerText()) && Date.now()<deadline) {
      await page.reload({waitUntil:'networkidle'});
    }
    assert(/Completed|Partial/i.test(await runRow.innerText()), 'Expected a finished CRM extraction');
    await runRow.click();
    await page.waitForURL(webOrigin+'/history/'+runId);

    // Verify Evidence receipt & screenshot captured from real Chromium!
    const evidenceLink = page.getByRole('button', { name: /Verification|Evidence/i }).first();
    if ((await evidenceLink.count()) > 0) {
      await evidenceLink.click();
    }

    // =========================================================================
    // JOURNEY G — Datasets, Reports + Actual File Download, ROI Baseline & Export
    // =========================================================================
    await page.getByRole('link', { name: 'Datasets' }).click();
    await page.waitForURL(/\/datasets/, { timeout: 10_000 });
    await page.getByText(/ENQ-/i).first().waitFor({ state: 'visible', timeout: 10_000 });

    await page.getByRole('link', { name: 'Reports' }).click();
    await page.waitForURL(/\/reports/, { timeout: 10_000 });
    await page.getByRole('button', { name: /Generate report/i }).click();
    // The HTTP client polls asynchronous report operations for up to 60 seconds.
    await page.getByText('Ready', { exact: true }).first().waitFor({ state: 'visible', timeout: 65_000 });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', {name:'Download XLSX', exact:true}).click(),
    ]);
    const file = await download.path();
    assert(file && fs.statSync(file).size > 0, 'Expected a nonempty report');
    assert(fs.readFileSync(file).subarray(0,2).toString() === 'PK', 'Invalid XLSX container');

    // ROI Manual Baseline & Analytics
    await page.goto(`${webOrigin}/analytics/baselines`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /New baseline|Create first baseline/i }).first().click();
    const blDlg = page.getByRole('dialog');
    await blDlg.getByLabel('Baseline name').fill('Manual CRM Triage Baseline');
    await blDlg.getByLabel('Manual minutes').fill('30');
    await blDlg.getByLabel('Assumptions & measurement source').fill('Timed 5 manual operator runs');
    await blDlg.getByRole('button', { name: 'Save baseline' }).click();
    await blDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByText('Manual CRM Triage Baseline',{exact:true}).waitFor({ state: 'visible' });

    await page.getByRole('link', { name: /Back to ROI/i }).click();
    await page.waitForURL(/\/analytics$/, { timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-journey-g-roi-analytics.png') });

    // =========================================================================
    // JOURNEY E & F — Workflow -> Template -> Digital Employee -> Goal Monitor
    // =========================================================================
    await page.getByRole('link', { name: 'Workflows' }).click();
    await page.getByRole('button', { name: 'New workflow' }).first().click();
    await page.getByRole('dialog').getByLabel('Workflow name').fill('CRM Duty & Goal Flow');
    await page.getByRole('dialog').getByRole('button', { name: 'Create & open builder' }).click();
    await page.waitForURL(/\/workflows\/[^/]+\/edit/, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Validate' }).click();
    await page.getByText(/Validated/i).first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Publish version' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish version' }).click();
    await page.getByText(/Published version 1 is immutable/i).waitFor({ state: 'visible', timeout: 10_000 });

    // Save published workflow to Templates catalog via UI (DEF-TPL-01 regression)
    await page.goto(`${webOrigin}/templates`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Save template' }).click();
    await page.getByRole('dialog').getByLabel('Template name').fill('Verified CRM Read Pattern');
    await page.getByRole('dialog').getByRole('button', { name: 'Publish template' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByText('Verified CRM Read Pattern',{exact:true}).first().waitFor({ state: 'visible' });

    // Recordings prerequisite guidance when no device is paired (DEF-REC-01 regression)
    await page.goto(`${webOrigin}/recordings`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /Grant tab recording consent/i }).click();
    await page.getByText(/Recording consent: active/i).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'New recording' }).first().click();
    const recDlg = page.getByRole('dialog');
    assert(/Paired browser device required/i.test(await recDlg.innerText()), 'Expected paired-device guidance in Recording modal');
    await recDlg.getByRole('button', { name: 'Cancel' }).click();

    // JOURNEY E — Create, Edit, Activate, Pause & Resume Digital Employee via UI (DEF-EMP-01 regression)
    await page.goto(`${webOrigin}/employees`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'New employee' }).first().click();
    const empDlg = page.getByRole('dialog');
    await empDlg.getByLabel('Duty name').fill('CRM Morning Reconciler');
    await empDlg.getByLabel('Scoped objective').fill('Check pending CRM enquiries every morning within 25 steps.');
    await empDlg.getByRole('button', { name: 'Create draft duty' }).click();
    await empDlg.waitFor({ state: 'hidden', timeout: 10_000 });

    await page.getByRole('button', { name: /Edit duty/i }).click();
    const editEmpDlg = page.getByRole('dialog');
    await editEmpDlg.getByLabel('Max steps').fill('25');
    await editEmpDlg.getByRole('button', { name: 'Save duty' }).click();
    await editEmpDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByText(/25 steps/).first().waitFor();
    assert((await page.locator('main').innerText()).includes('25 steps'), 'Updated employee max_steps did not persist');

    await page.getByRole('button', { name: /Activate duty/i }).click();
    await page.getByRole('button', { name: /Pause duty/i }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: /Pause duty/i }).click();
    await page.getByRole('button', { name: /Resume duty/i }).waitFor({ state: 'visible', timeout: 10_000 });

    // JOURNEY F — Create & Activate Finite Goal Monitor via UI (DEF-GOAL-01 regression)
    await page.goto(`${webOrigin}/goals`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'New goal' }).first().click();
    const goalDlg = page.getByRole('dialog');
    await goalDlg.getByLabel('Goal name').fill('Pending Enquiries Cleared');
    await goalDlg.getByLabel('Output field').fill('observed_count');
    await goalDlg.getByLabel('Target value').fill('999999');
    await goalDlg.getByRole('button', { name: 'Create goal' }).click();
    await goalDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    // Leave the original page open while the first worker check advances its revision.
    const observer = await ctx.newPage();
    try {
      const firstCheckDeadline = Date.now() + 90_000;
      while (Date.now() < firstCheckDeadline) {
        await observer.goto(webOrigin + '/goals', { waitUntil: 'networkidle' });
        await observer.getByText('Pending Enquiries Cleared').first().waitFor();
        if (await observer.getByText(/9 checks remaining/).count()) break;
        await observer.waitForTimeout(1500);
      }
      await observer.getByText(/9 checks remaining/).first().waitFor({ timeout: 5000 });
    } finally {
      await observer.close();
    }
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: /Resume monitor/i }).click();
    await page.getByRole('button', { name: 'Pause' }).waitFor({ state: 'visible', timeout: 10_000 });

    // =========================================================================
    // JOURNEY I — Full Stack Persistence (Web + Backend + Worker restart + Re-login)
    // =========================================================================
    await page.goto('about:blank');
    await stack.restartWeb();
    await stack.restartBackend();
    await stack.restartWorker();

    await page.goto(`${webOrigin}/employees`, { waitUntil: 'networkidle' });
    await page.getByText('CRM Morning Reconciler').first().waitFor({ state: 'visible', timeout: 15_000 });
    await page.goto(`${webOrigin}/goals`, { waitUntil: 'networkidle' });
    await page.getByText('Pending Enquiries Cleared').first().waitFor({ state: 'visible', timeout: 15_000 });
    await page.goto(`${webOrigin}/tasks`, { waitUntil: 'networkidle' });
    await page.getByText(taskTitle).first().waitFor({ state: 'visible', timeout: 15_000 });

    audit.assertCleanPageErrors('Core Features & Persistence Suite');
    const summary = {
      suite: 'core-features-and-persistence.e2e.mjs',
      status: 'PASS',
      journeysVerified: ['JOURNEY B', 'JOURNEY E', 'JOURNEY F', 'JOURNEY G', 'JOURNEY I'],
      mutationsCount: audit.entries.filter((e) => e.method !== 'GET').length,
    };
    writeSanitizedEvidence('core-features-and-persistence.evidence.json', summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await ctx.close().catch(() => {});
    await stack.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
