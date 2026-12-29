// Called only for the two workspaces created in this run. Keep invitation links in memory.
import assert from 'node:assert/strict';

export async function checkWorkspace({base, owner, peer, login, password, mark}) {
  const p = owner.p, q = peer.p;
  const ws = '/api/v1/workspaces/' + owner.id;
  const get = async (page, suffix) => {
    const response = await page.request.get(base + ws + suffix, {maxRedirects:0});
    assert.equal(response.status(), 200);
    return response.json();
  };
  const go = (page, path) => page.goto(base + path, {waitUntil:'networkidle'});
  const noOverflow = async page => assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const checkRights = async (page, role, expected, denied) => {
    const me = await get(page, '/me');
    assert.equal(me.workspace_id, owner.id);
    assert.ok(me.roles.some(r => r.key === role), role);
    for (const code of expected) assert.ok(me.capabilities.includes(code), code);
    for (const code of denied) assert.ok(!me.capabilities.includes(code), code);
  };
  const restricted = ['run.start', 'approval.decide'];
  mark('owner and dashboard');
  assert.equal((await get(p, '/')).kind, 'organization');
  await checkRights(p, 'owner', ['members.manage'], restricted);
  await go(p, '/dashboard');
  assert.ok(await p.getByRole('button',{name:'New task'}).isDisabled());
  for (const period of ['1d','30d']) {
    const loaded = p.waitForResponse(res => new URL(res.url()).pathname === ws + '/dashboard');
    await p.getByLabel('Reporting period').selectOption(period);
    const res = await loaded;
    assert.equal(res.status(), 200);
    const data = await res.json();
    assert.deepEqual(data.counts, {});
    assert.equal(data.pending_approvals + data.open_exceptions, 0);
    assert.equal((await get(p,'/runs')).items.length, 0);
  }
  console.log('PASS owner separation, organization and empty dashboard in two periods');

  mark('profile and renewal');
  await p.setViewportSize({width:390,height:844});
  await go(p,'/settings/profile');
  await p.getByLabel('Full name').fill('QA Team Lead');
  await p.getByRole('button',{name:'Save profile'}).click();
  await p.getByText(/Profile updated/i).first().waitFor();
  const renewed = p.waitForResponse(res => new URL(res.url()).pathname === '/api/v1/auth/renew');
  await p.getByRole('button',{name:/Renew session/i}).click();
  const response = await renewed;
  assert.equal(response.status(), 200);
  assert.ok(await response.request().headerValue('x-csrf-token'));
  await p.reload({waitUntil:'networkidle'});
  assert.equal(await p.getByLabel('Full name').inputValue(), 'QA Team Lead');
  await noOverflow(p);
  await p.getByRole('button',{name:'Open navigation menu'}).click();
  await p.getByRole('dialog').getByRole('link',{name:'Overview'}).click();
  await p.getByText('Governance-only role active',{exact:true}).waitFor();
  await noOverflow(p);
  await p.setViewportSize({width:1366,height:840});
  console.log('PASS mobile profile persistence, CSRF renewal, mobile navigation');

  mark('onboarding');
  await p.getByRole('link',{name:'Continue workspace setup',exact:true}).click();
  for (const name of [/Continue with current workspace/i,/Continue to device pairing/i,
    /Skip pairing for now/i,/Enable Operator & Editor roles/i]) {
    await p.getByRole('button',{name}).click();
  }
  await p.getByText(/Operational roles enabled/i).first().waitFor();
  await p.getByRole('button',{name:'Enter workspace'}).click();
  await p.waitForURL('**/dashboard');
  await checkRights(p,'owner',['run.start','workflow.write'],['approval.decide']);
  console.log('PASS explicit onboarding grants, no approval authority');

  mark('private invitation');
  await go(p, '/settings/team');
  const dialog = p.getByRole('dialog');
  await p.getByRole('button',{name:'Invite member'}).click();
  await dialog.getByLabel('Email address').fill(peer.user);
  await dialog.getByLabel('Initial role').selectOption({label:'Viewer / Auditor'});
  await dialog.getByRole('button',{name:'Send invitation'}).click();
  const link = await p.getByLabel('Private invitation link').inputValue();
  assert.ok(link.startsWith(base + '/workspaces#invite='));
  await go(q,'/workspaces');
  await q.getByRole('button',{name:'Accept invitation'}).first().click();
  await q.getByRole('dialog').getByLabel(/Invitation token/).fill(link);
  await q.getByRole('dialog').getByRole('button',{name:'Join workspace'}).click();
  await q.waitForURL('**/dashboard');
  await checkRights(q, 'viewer', ['run.read'], [...restricted,'workflow.write']);
  console.log('PASS private invitation accepted with viewer restrictions');

  const switchTo = async account => {
    await go(q, '/workspaces');
    const card = q.getByRole('heading',{name:'QA ' + account.user.slice(3,17), exact:true})
      .locator('xpath=ancestor::*[.//button][1]');
    await card.getByRole('button',{name:/Switch workspace|Open active workspace/i}).click();
  };
  mark('workspace switching');
  await switchTo(peer);
  await q.getByText('Governance-only role active',{exact:true}).waitFor();
  await switchTo(owner);
  await q.getByText('QA ' + owner.user.slice(3,17),{exact:true}).first().waitFor();
  console.log('PASS selected both workspaces');

  const peerRow = p.locator('tr', {hasText:peer.user});
  const calls = [];
  q.on('request', req => {
    if (new URL(req.url()).pathname === ws + '/dashboard') calls.push(1);
  });
  let previous = /Auditor/i;
  for (const [label, key, allowed, denied, landing] of [
    [/^Admin/i,'admin',['members.manage'],restricted,'dashboard'],
    [/Workflow Editor/i,'workflow_editor',['workflow.write'],restricted,'workflows'],
    [/Approver/i,'approver',['approval.decide'],['run.start','task.write'],'approvals'],
    [/Operator/i,'operator',['run.start'],['members.manage','approval.decide'],'dashboard'],
  ]) {
    mark('role ' + key);
    await p.reload({waitUntil:'networkidle'});
    await peerRow.getByRole('button',{name:'Roles'}).click();
    await dialog.getByRole('checkbox',{name:previous}).uncheck();
    await dialog.getByRole('checkbox',{name:label}).check();
    await dialog.getByRole('button',{name:'Save roles'}).click();
    await dialog.waitFor({state:'hidden'});
    await checkRights(q,key,allowed,denied);
    calls.length = 0;
    await switchTo(owner);
    await q.waitForURL('**/' + landing);
    if (landing === 'dashboard') {
      await q.getByText('0 completed · 0 partial',{exact:true}).first().waitFor();
      assert.ok(calls.length > 0);
    } else {
      await q.getByRole('heading',{level:1,name:landing === 'workflows' ? /workflow/i : /approval/i}).waitFor();
      assert.equal(calls.length,0);
    }
    console.log('PASS role',key,'landing',landing,'dashboard requests',calls.length);
    previous = label;
  }
  mark('revoke and audit');
  await p.reload({waitUntil:'networkidle'});
  await peerRow.getByRole('button',{name:'Revoke'}).click();
  await p.getByText(/Revoked/i).first().waitFor();
  for (const path of ['/me','/audit','/dashboard']) {
    const denied = await q.request.get(base + ws + path);
    assert.ok([403,404].includes(denied.status()));
  }
  const audit = await get(p, '/audit');
  for (const op of ['invitation.create','member.roles.replace','member.update']) {
    assert.ok(audit.items.some(e => e.operation === op && e.outcome === 'success'), op);
  }
  assert.ok(audit.items.every(e => e.workspace_id === owner.id && e.correlation_id));
  const serialized = JSON.stringify(audit);
  for (const value of [password, owner.code,peer.code,decodeURIComponent(link.split('#invite=')[1])]) {
    assert.ok(!serialized.includes(value));
  }
  await go(p,'/audit');
  await p.getByRole('cell',{name:'member.update',exact:true}).first().waitFor();
  console.log('PASS revoked access, audit operation and redaction samples', audit.items.length);
  mark('logout and login');
  await p.getByRole('button',{name:'Account menu'}).click();
  await p.getByRole('menuitem',{name:/Sign out/i}).click();
  await p.waitForURL(/auth\/login/);
  assert.equal(await p.evaluate(async () => (await fetch('/api/v1/auth/session')).status), 401);
  await go(p, '/auth/login');
  await login(p,owner.user,password);
  await go(p,'/settings/profile');
  assert.equal(await p.getByLabel('Full name').inputValue(),'QA Team Lead');
  console.log('PASS logout invalidation and profile after login');
  mark('second tab identity replacement');
  const tab = await p.context().newPage();
  await go(tab,'/auth/login');
  await login(tab,peer.user,peer.password);
  await p.waitForURL(/auth\/login/, {timeout:15000});
  await p.getByText('Sign-in changed in another tab',{exact:true}).waitFor();
  assert.ok(!(await p.locator('body').innerText()).includes('QA Team Lead'));
  console.log('PASS original tab cleared after account switch');
}
