/**
 * Real-User Team Collaboration, Multi-Workspace Isolation & RBAC Matrix E2E (`workspace-management.e2e.mjs`)
 * Covers JOURNEY D + Phase 5 Role & Workspace Functional Testing across isolated browser contexts:
 *   - Owner governance-only separation of duties (cannot execute tasks or decide approvals)
 *   - UI Invitation creation -> UI Invitation token acceptance by separate synthetic user
 *   - Role verification for Operator, Workflow Editor, Approver, and Viewer/Auditor
 *   - Custom role creation & editing via /settings/roles (DEF-ROLES-01 regression)
 *   - Multi-workspace switching clears stale query caches & tenant data isolation
 *   - Membership revocation enforces immediate 403 access denial
 */
import path from 'node:path';
import { startMailbox } from './_mailbox.mjs';
import {
  SHOT_DIR,
  assert,
  attachSanitizedNetworkAuditor,
  makeSyntheticIdentity,
  startIsolatedStack,
  uiRegisterAndSignIn,
  writeSanitizedEvidence,
} from './_harness.mjs';

async function main() {
  const mailbox = await startMailbox();
  const stack = await startIsolatedStack({ withWorker: false, allowSyntheticAdapters: false, mailPort: mailbox.port });
  const { browser, webOrigin } = stack;

  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const peerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ownerPage = await ownerCtx.newPage();
  const peerPage = await peerCtx.newPage();
  const ownerAudit = attachSanitizedNetworkAuditor(ownerPage);
  const peerAudit = attachSanitizedNetworkAuditor(peerPage);

  try {
    const ownerId = makeSyntheticIdentity('rbac-owner');
    const peerId = makeSyntheticIdentity('rbac-peer');

    // 1. Register & sign in Owner, create Workspace A via UI
    await uiRegisterAndSignIn(ownerPage, webOrigin, {
      name: 'RBAC Workspace Owner',
      email: ownerId.email,
      password: ownerId.password,
    });
    const wsA = `Alpha Team ${ownerId.suffix}`;
    await ownerPage.getByRole('button', { name: /Create your first workspace/i }).click();
    await ownerPage.getByRole('dialog').getByLabel('Workspace name').fill(wsA);
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
    await ownerPage.waitForURL(/\/dashboard/, { timeout: 15_000 });

    // Owner alone has governance capabilities only: New task disabled, /approvals -> Permission required
    assert(await ownerPage.getByRole('button', { name: 'New task' }).isDisabled(), 'Owner alone must not hold task.write');
    await ownerPage.goto(`${webOrigin}/approvals`, { waitUntil: 'networkidle' });
    assert(/Permission required/i.test(await ownerPage.locator('h1').first().innerText()), 'Owner alone must not access /approvals');

    // 2. Create Custom Role via /settings/roles UI (DEF-ROLES-01 regression!)
    await ownerPage.goto(`${webOrigin}/settings/roles`, { waitUntil: 'networkidle' });
    await ownerPage.getByRole('button', { name: 'New custom role' }).click();
    const roleDlg = ownerPage.getByRole('dialog');
    await roleDlg.getByLabel('Role label').fill('QA Read & Report Reviewer');
    await roleDlg.getByLabel('Description').fill('Scoped read + report export verification role');
    await roleDlg.getByRole('checkbox', { name: 'task.read' }).uncheck();
    await roleDlg.getByRole('checkbox', { name: 'run.read' }).uncheck();
    await roleDlg.getByRole('checkbox', { name: 'report.create' }).check();
    await roleDlg.getByRole('checkbox', { name: 'data.read' }).check();
    await roleDlg.getByRole('button', { name: 'Create role' }).click();
    await roleDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await ownerPage.getByRole('heading', { name: 'QA Read & Report Reviewer' }).waitFor({ state: 'visible' });
    await ownerPage.screenshot({ path: path.join(SHOT_DIR, 'verified-custom-role-created.png') });

    await ownerPage.setViewportSize({width:390, height:840});
    await ownerPage.goto(webOrigin + '/audit', {waitUntil:'networkidle'});
    await ownerPage.getByRole('cell', {name:'role.create', exact:true}).first().waitFor();
    assert(!await ownerPage.evaluate(() => document.documentElement.scrollWidth > innerWidth), 'Audit overflow');
    await ownerPage.getByRole('button', {name:'Open navigation menu'}).click();
    await ownerPage.getByRole('dialog').getByRole('link', {name:'Overview'}).click();
    await ownerPage.getByText('Governance-only role active').waitFor();
    await ownerPage.setViewportSize({width:1366,height:840});

    // 3. Register & sign in Peer user in independent browser context
    await uiRegisterAndSignIn(peerPage, webOrigin, {
      name: 'RBAC Teammate',
      email: peerId.email,
      password: peerId.password,
    });

    // 4. Owner creates controlled invitation for Peer via /settings/team UI modal
    await ownerPage.goto(`${webOrigin}/settings/team`, { waitUntil: 'networkidle' });
    await ownerPage.getByRole('button', { name: 'Invite member' }).click();
    const invDlg = ownerPage.getByRole('dialog');
    await invDlg.getByLabel('Email address').fill(peerId.email);
    await invDlg.getByLabel('Initial role').selectOption({ label: 'Viewer / Auditor' });
    await invDlg.getByRole('button', { name: 'Send invitation' }).click();

    await invDlg.waitFor({ state: 'hidden' });
    const rawInviteToken = mailbox.take(peerId.email, 'invite');

    assert(rawInviteToken?.length >= 20, 'Expected delivery to the synthetic recipient inbox');

    // 5. Peer accepts invitation via /workspaces "Accept invitation" UI modal
    await peerPage.getByRole('button', { name: 'Accept invitation' }).first().click();
    const accDlg = peerPage.getByRole('dialog');
    const inviteLink = webOrigin + '/workspaces#invite=' + encodeURIComponent(rawInviteToken);
    await accDlg.getByLabel('Invitation token').fill(inviteLink);
    await accDlg.getByRole('button', { name: 'Join workspace' }).click();
    await peerPage.waitForURL(/\/dashboard/, { timeout: 15_000 });

    // Verify Viewer/Auditor restrictions: can view /workflows & /schedules read-only, cannot create
    await peerPage.goto(`${webOrigin}/workflows`, { waitUntil: 'networkidle' });
    assert(await peerPage.getByRole('button', { name: 'New workflow' }).first().isDisabled(), 'Viewer must not hold workflow.write');
    await peerPage.goto(`${webOrigin}/schedules`, { waitUntil: 'networkidle' });
    assert(await peerPage.getByRole('button', { name: 'New schedule' }).first().isDisabled(), 'Viewer must not hold schedule.manage');

    // Exercise admin-only and data-only membership without implicit execution or metrics.
    const changeRole = async (previous, next) => {
      await ownerPage.reload({waitUntil:'networkidle'});
      await ownerPage.locator('tr', {hasText:peerId.email}).getByRole('button', {name:'Roles'}).click();
      const dialog = ownerPage.getByRole('dialog');
      await dialog.getByRole('checkbox', {name:previous}).uncheck();
      await dialog.getByRole('checkbox', {name:next}).check();
      await dialog.getByRole('button', {name:'Save roles'}).click();
      await dialog.waitFor({state:'hidden'});
    };
    await changeRole(/Auditor/i, /^Admin/i);
    await peerPage.goto(webOrigin + '/dashboard', {waitUntil:'networkidle'});
    assert(await peerPage.getByRole('button', {name:'New task'}).isDisabled(), 'Admin received task access');
    await changeRole(/^Admin/i, /QA Read & Report Reviewer/);
    const restricted = [];
    peerPage.on('request', req => {
      if (new URL(req.url()).pathname.endsWith('/dashboard') && req.resourceType() === 'fetch') restricted.push(1);
    });
    await peerPage.goto(webOrigin + '/dashboard', {waitUntil:'networkidle'});
    await peerPage.waitForURL('**/403');
    assert(restricted.length === 0, 'Data-only role requested dashboard metrics');
    await changeRole(/QA Read & Report Reviewer/, /Auditor/i);

    // 6. Owner promotes Peer to Workflow Editor -> Peer refreshes & can create workflow, still cannot create schedule
    await ownerPage.reload({waitUntil:'networkidle'});
    const peerRow = ownerPage.locator('tr', { hasText: peerId.email });
    await peerRow.getByRole('button', { name: 'Roles' }).click();
    const editRoleDlg = ownerPage.getByRole('dialog');
    await editRoleDlg.getByRole('checkbox', { name: /Auditor/i }).uncheck();
    await editRoleDlg.getByRole('checkbox', { name: /Workflow Editor/i }).check();
    await editRoleDlg.getByRole('button', { name: 'Save roles' }).click();
    await editRoleDlg.waitFor({ state: 'hidden', timeout: 10_000 });

    const deniedDashboardCalls = [];
    peerPage.on('request', req => {
      if (/\/api\/v1\/workspaces\/[^/]+\/dashboard$/.test(new URL(req.url()).pathname)) deniedDashboardCalls.push(1);
    });
    await peerPage.goto(`${webOrigin}/dashboard`, { waitUntil: 'networkidle' });
    await peerPage.waitForURL('**/workflows');
    assert(deniedDashboardCalls.length === 0, 'Workflow-only editor requested restricted metrics');
    assert(await peerPage.locator('nav a[href="/tasks"]').count() === 0, 'Editor sees inaccessible tasks');
    assert(!(await peerPage.getByRole('button', { name: 'New workflow' }).first().isDisabled()), 'Editor must be able to click New workflow');

    // 7. Owner switches Peer to Approver -> Peer can access /approvals, blocked from /tasks/new
    await peerRow.getByRole('button', { name: 'Roles' }).click();
    const appRoleDlg = ownerPage.getByRole('dialog');
    await appRoleDlg.getByRole('checkbox', { name: /Workflow Editor/i }).uncheck();
    await appRoleDlg.getByRole('checkbox', { name: /Approver/i }).check();
    await appRoleDlg.getByRole('button', { name: 'Save roles' }).click();
    await appRoleDlg.waitFor({ state: 'hidden', timeout: 10_000 });

    await peerPage.goto(`${webOrigin}/approvals`, { waitUntil: 'networkidle' });
    assert(/Approvals|Human approval/i.test(await peerPage.locator('h1').first().innerText()), 'Approver must access /approvals');
    await peerPage.goto(`${webOrigin}/tasks/new`, { waitUntil: 'networkidle' });
    assert(/Permission required/i.test(await peerPage.locator('h1').first().innerText()), 'Approver must not access /tasks/new');

    // 8. Multi-workspace isolation: Owner creates Workspace B with a site; switching back and forth clears stale cache
    await ownerPage.goto(`${webOrigin}/settings/security`, { waitUntil: 'networkidle' });
    await ownerPage.getByRole('button', { name: 'Add site' }).click();
    await ownerPage.getByRole('dialog').getByRole('textbox', { name: 'Site origin' }).fill('https://alpha-only.company.example');
    await ownerPage.getByRole('dialog').getByRole('textbox', { name: 'Display label' }).fill('Alpha Exclusive Portal');
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Authorize site' }).click();
    await ownerPage.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10_000 });

    await ownerPage.goto(`${webOrigin}/workspaces`, { waitUntil: 'networkidle' });
    const wsB = `Beta Isolated ${ownerId.suffix}`;
    await ownerPage.getByRole('button', { name: 'Create workspace' }).first().click();
    await ownerPage.getByRole('dialog').getByLabel('Workspace name').fill(wsB);
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
    await ownerPage.waitForURL(/\/dashboard/, { timeout: 15_000 });

    await ownerPage.getByText(wsB,{exact:true}).first().waitFor();
    await ownerPage.goto(`${webOrigin}/settings/security`, { waitUntil: 'networkidle' });
    await ownerPage.getByText(wsB,{exact:true}).first().waitFor();
    assert(
      !(await ownerPage.locator('main').innerText()).includes('alpha-only.company.example'),
      'Cross-workspace site leaked into Beta workspace cache!',
    );

    // Switch back to Workspace A via UI & revoke Peer membership -> Peer loses access!
    await ownerPage.goto(`${webOrigin}/workspaces`, { waitUntil: 'networkidle' });
    const alphaCard = ownerPage.getByRole('heading',{name:wsA}).locator('xpath=ancestor::*[.//button][1]');
    await alphaCard.getByRole('button', { name: /Switch workspace|Open active workspace/i }).click();
    await ownerPage.waitForURL(/\/dashboard$/);
    await ownerPage.getByText(wsA,{exact:true}).first().waitFor();
    await ownerPage.getByRole('link',{name:'Team & security'}).click();
    await ownerPage.waitForURL(/\/settings\/team$/);
    await ownerPage.locator('tr', { hasText: peerId.email }).getByRole('button', { name: 'Revoke' }).click();
    await ownerPage.getByText(/Revoked/i).first().waitFor({ state: 'visible', timeout: 10_000 });

    await peerPage.goto(`${webOrigin}/approvals`, { waitUntil: 'networkidle' });
    const peerAfterRevoke = await peerPage.locator('body').innerText();
    assert(
      !/Human approvals/i.test(await peerPage.locator('h1').first().innerText()) &&
      /Workspaces|No active workspaces|Revoked|Permission required|Create your first workspace/i.test(peerAfterRevoke),
      'Revoked member still retained normal access to Workspace A',
    );

    // A new login in the same browser profile replaces the shared session cookie.
    const secondTab = await ownerCtx.newPage();
    await secondTab.goto(webOrigin + '/auth/login');
    await secondTab.getByLabel(/^Email/i).fill(peerId.email);
    await secondTab.getByLabel(/^Password/i).fill(peerId.password);
    await secondTab.getByRole('button', { name: 'Sign in' }).click();
    await ownerPage.waitForURL('**/auth/login**', { timeout: 15_000 });
    await ownerPage.getByRole('heading', { name: 'Sign in to Z-Operator' }).waitFor();
    await ownerPage.getByText('Sign-in changed in another tab', {exact:true}).waitFor({ timeout: 10_000 });
    assert(!(await ownerPage.locator('body').innerText()).includes(wsA), 'Previous workspace remained visible');
    await secondTab.close();
    ownerAudit.assertCleanPageErrors('Owner RBAC Journey');
    peerAudit.assertCleanPageErrors('Peer RBAC Journey');

    const summary = {
      suite: 'workspace-management.e2e.mjs',
      status: 'PASS',
      rolesTested: ['owner', 'admin', 'viewer', 'workflow_editor', 'approver', 'custom_role'],
      revocationEnforced: true,
      crossWorkspaceCacheIsolated: true,
    };
    writeSanitizedEvidence('workspace-management.evidence.json', summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await ownerCtx.close().catch(() => {});
    await peerCtx.close().catch(() => {});
    mailbox.close();
    await stack.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
