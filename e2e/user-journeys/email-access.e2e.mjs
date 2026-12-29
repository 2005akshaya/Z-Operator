import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import { checkWorkspace } from './_accountChecks.mjs';
import { findBrowserExecutable, startIsolatedStack } from './_harness.mjs';

const hosted = process.argv.includes('--approved-pilot');
const origin = 'https://z-operator-pilot-c9bh.onrender.com';
process.env.VITE_RECOVERY_CODE_MODE = 'true';
const stack = hosted ? null : await startIsolatedStack({ recoveryCodeMode: true, withWorker: false });
const browser = stack?.browser ?? await chromium.launch({ executablePath: findBrowserExecutable(), headless: true });
const base = stack?.webOrigin ?? origin;
const secret = () => randomBytes(24).toString('hex') + 'Q!';
let stage = 'startup';
const pages = [];
async function page() {
  const p = await (await browser.newContext()).newPage();
  p.setDefaultTimeout(25000);
  p.setDefaultNavigationTimeout(120000);
  pages.push(p);
  p.on('response', r => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/api/v1/auth/') || path === '/api/v1/workspaces')
      console.log(path, r.status());
  });
  return p;
}
async function login(p, user, password) {
  await p.getByLabel(/Email address/i).fill(user);
  await p.getByLabel(/^Password/i).fill(password);
  await p.getByRole('button', {name:'Sign in', exact:true}).click();
  await p.waitForURL(/\/(workspaces|dashboard|onboarding)/);
}
async function create(previousUser) {
  const p = await page();
  const user = 'qa_' + randomBytes(7).toString('hex') + (previousUser ? '+new@example.org' : '@example.com');
  const password = secret();
  stage = 'email registration';
  await p.goto(base + '/auth/register');
  await p.getByLabel(/Full name/i).fill('QA Workspace Tester');
  const email = p.getByLabel(/^Email address/i);
  await email.fill(previousUser ? previousUser.toUpperCase() : user);
  await p.getByLabel(/^Password/i).fill(password);
  await p.getByLabel(/^Confirm password/i).fill(password);
  const submit = p.getByRole('button', {name:'Create account'});
  if (previousUser) {
    await submit.click();
    const conflict = p.getByText(/This email is already registered/);
    await conflict.waitFor();
    assert.equal(await p.getByRole('link', {name:'Sign in instead'}).getAttribute('href'), '/auth/login');
    assert.equal(await p.locator('code').count(), 0);
    await email.fill(user);
    await conflict.waitFor({state:'hidden'});
  }
  await submit.click();
  await p.getByText('Account created', {exact:true}).waitFor();
  const codes = await p.locator('code').allTextContents();
  assert.equal(new Set(codes).size, 3);
  await p.getByText('Continue to sign in').click();
  stage = 'login';
  await login(p,user,password);
  stage = 'create workspace';
  await p.getByRole('button', {name:/Create your first workspace/i}).click();
  const dialog = p.getByRole('dialog');
  await dialog.getByLabel('Workspace name').fill('QA ' + user.slice(3,17));
  await dialog.getByRole('button',{name:'Create workspace'}).click();
  await p.waitForURL(/\/dashboard/);
  await p.reload();
  await p.getByText('Governance-only role active',{exact:true}).waitFor();
  const ids = await p.evaluate(async () => (await (await fetch('/api/v1/workspaces')).json()).items.map(w => w.id));
  assert.equal(ids.length,1);
  console.log('PASS signup, login, workspace, reload');
  return { p,user,id:ids[0],code:codes[0],password };
}
try {
  const a = await create(), b = await create(a.user);
  stage = 'workspace separation';
  assert.notEqual(a.id,b.id);
  for (const [own,other] of [[a,b],[b,a]]) {
    const status = await own.p.evaluate(async id => (await fetch('/api/v1/workspaces/' + id + '/me')).status, other.id);
    assert.equal(status,404);
  }
  console.log('PASS separate memberships, both cross-workspace reads denied');
  stage = 'recovery';
  const r = await page();
  await r.goto(base + '/auth/login');
  await r.getByText('Forgot password?').click();
  const password = secret();
  await r.getByLabel(/^Recovery code/i).fill(a.code);
  await r.getByLabel(/^New password/i).fill(password);
  await r.getByLabel(/^Confirm new password/i).fill(password);
  await r.getByRole('button',{name:'Update password'}).click();
  await r.getByText('Password updated',{exact:true}).waitFor();
  stage = 'session revocation';
  for (const [entry,expected] of [[a,401],[b,200]]) {
    assert.equal(await entry.p.evaluate(async () => (await fetch('/api/v1/auth/session')).status),expected);
  }
  stage = 'login after reset';
  await r.getByText('Continue to sign in').click();
  await login(r,a.user,password);
  assert.equal(await r.evaluate(async id => (await fetch('/api/v1/workspaces/' + id + '/me')).status, a.id),200);
  console.log('PASS reset, old session revoked, second user unaffected, new login');
  stage = 'independent browser sessions';
  for (const attempt of [1, 2]) {
    const fresh = await chromium.launch({ executablePath: findBrowserExecutable(), headless: true });
    try {
      const other = await fresh.newPage();
      await other.goto(base + '/dashboard');
      await other.waitForURL(/auth\/login/);
      await login(other, a.user, password);
      await other.getByText('Governance-only role active', {exact:true}).waitFor();
      for (const active of [other, r]) {
        assert.equal(await active.evaluate(async id =>
          (await fetch('/api/v1/workspaces/' + id + '/me')).status, a.id), 200);
      }
      console.log('PASS independent login and retained workspace', attempt);
    } finally {
      await fresh.close();
    }
  }
  await checkWorkspace({base, owner:{...a,p:r}, peer:b, login, password, mark: step => { stage = step; }});
} catch (err) {
  console.error('FAIL',stage,err.name,err.code ?? '',err.stack?.match(/(?:_accountChecks|email-access.e2e).mjs:\d+/)?.[0]);
  for (const p of pages) console.error(new URL(p.url()).pathname);
  process.exitCode = 1;
} finally {
  if (stack) await stack.stop(); else await browser.close();
}
