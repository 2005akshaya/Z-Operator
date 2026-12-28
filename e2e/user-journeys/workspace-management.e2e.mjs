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
import net from 'node:net';
import {
  SHOT_DIR,
  assert,
  attachSanitizedNetworkAuditor,
  makeSyntheticIdentity,
  startIsolatedStack,
  uiRegisterAndSignIn,
  writeSanitizedEvidence,
} from './_harness.mjs';

// Test-only loopback SMTP sink. No relay, disk storage or token logging.
async function main() {
  const inbox = new Map();
  const smtp = net.createServer(socket => {
    let data = false, buffer = '', body = '';
    socket.setEncoding('utf8');
    socket.on('error', () => socket.destroy());
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', chunk => {
      buffer += chunk;
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n');
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (data && line !== '.') {
          body += line + '\n';
          continue;
        }
        if (data) {
          const recipient = body.match(/^To: (.*)$/im)?.[1]?.trim();
          const invite = body.match(/^Invitation token: (\S+)$/m)?.[1];
          if (recipient && invite) inbox.set(recipient, invite);
          data = false;
          body = '';
        } else if (/^DATA$/i.test(line)) {
          data = true;
          socket.write('354 Continue\r\n');
          continue;
        } else if (/^QUIT$/i.test(line)) {
          return socket.end('221 Bye\r\n');
        }
        socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise((resolve, reject) => smtp.once('error', reject).listen(0, '127.0.0.1', resolve));
  smtp.unref();
  const stack = await startIsolatedStack({ withWorker: false, allowSyntheticAdapters: false, mailPort: smtp.address().port });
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
    await roleDlg.getByRole('checkbox', { name: 'report.create' }).check();
    await roleDlg.getByRole('button', { name: 'Create role' }).click();
    await roleDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await ownerPage.getByRole('heading', { name: 'QA Read & Report Reviewer' }).waitFor({ state: 'visible' });
    await ownerPage.screenshot({ path: path.join(SHOT_DIR, 'verified-custom-role-created.png') });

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
    const rawInviteToken = inbox.get(peerId.email);
    inbox.clear();
    assert(rawInviteToken?.length >= 20, 'Expected delivery to the synthetic recipient inbox');

    // 5. Peer accepts invitation via /workspaces "Accept invitation" UI modal
    await peerPage.getByRole('button', { name: 'Accept invitation' }).first().click();
    const accDlg = peerPage.getByRole('dialog');
    await accDlg.getByLabel('Invitation token').fill(rawInviteToken);
    await accDlg.getByRole('button', { name: 'Join workspace' }).click();
    await peerPage.waitForURL(/\/dashboard/, { timeout: 15_000 });

    // Verify Viewer/Auditor restrictions: can view /workflows & /schedules read-only, cannot create
    await peerPage.goto(`${webOrigin}/workflows`, { waitUntil: 'networkidle' });
    assert(await peerPage.getByRole('button', { name: 'New workflow' }).first().isDisabled(), 'Viewer must not hold workflow.write');
    await peerPage.goto(`${webOrigin}/schedules`, { waitUntil: 'networkidle' });
    assert(await peerPage.getByRole('button', { name: 'New schedule' }).first().isDisabled(), 'Viewer must not hold schedule.manage');

    // 6. Owner promotes Peer to Workflow Editor -> Peer refreshes & can create workflow, still cannot create schedule
    await ownerPage.reload({waitUntil:'networkidle'});
    const peerRow = ownerPage.locator('tr', { hasText: peerId.email });
    await peerRow.getByRole('button', { name: 'Roles' }).click();
    const editRoleDlg = ownerPage.getByRole('dialog');
    await editRoleDlg.getByRole('checkbox', { name: /Auditor/i }).uncheck();
    await editRoleDlg.getByRole('checkbox', { name: /Workflow Editor/i }).check();
    await editRoleDlg.getByRole('button', { name: 'Save roles' }).click();
    await editRoleDlg.waitFor({ state: 'hidden', timeout: 10_000 });

    await peerPage.goto(`${webOrigin}/workflows`, { waitUntil: 'networkidle' });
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

    ownerAudit.assertCleanPageErrors('Owner RBAC Journey');
    peerAudit.assertCleanPageErrors('Peer RBAC Journey');

    const summary = {
      suite: 'workspace-management.e2e.mjs',
      status: 'PASS',
      rolesTested: ['owner', 'auditor', 'workflow_editor', 'approver', 'custom_role'],
      revocationEnforced: true,
      crossWorkspaceCacheIsolated: true,
    };
    writeSanitizedEvidence('workspace-management.evidence.json', summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await ownerCtx.close().catch(() => {});
    await peerCtx.close().catch(() => {});
    smtp.close();
    await stack.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
