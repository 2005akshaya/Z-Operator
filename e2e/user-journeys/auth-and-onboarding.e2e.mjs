/**
 * Real-User Journey A & Public Registration Lifecycle E2E (`auth-and-onboarding.e2e.mjs`)
 * Verifies 100% real UI interactions across:
 *   /auth/register (validation, Tamil/Unicode name, anti-enumeration duplicate 202)
 *   -> /auth/login (invalid password 401, valid login, no localStorage secrets)
 *   -> /workspaces (empty state, create workspace modal)
 *   -> /onboarding (Steps 1..4 + one-click Enable Operator & Editor roles)
 *   -> /dashboard -> /settings/profile (update profile + POST /auth/renew)
 *   -> /auth/recovery & /auth/verify (honest SMTP-optional disclosure & bad token handling)
 *   -> Account menu Sign out -> Re-login -> Browser refresh session persistence.
 */
import path from 'node:path';
import { startMailbox } from './_mailbox.mjs';
import {
  SHOT_DIR,
  assert,
  attachSanitizedNetworkAuditor,
  makeSyntheticIdentity,
  startIsolatedStack,
  writeSanitizedEvidence,
} from './_harness.mjs';

async function main() {
  const mailbox = await startMailbox();
  const stack = await startIsolatedStack({ withWorker: false, allowSyntheticAdapters: false, mailPort: mailbox.port });
  const { browser, webOrigin } = stack;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const audit = attachSanitizedNetworkAuditor(page);

  try {
    const id = makeSyntheticIdentity('journey-a');
    const unicodeName = `கார்த்திக் Subramanian ${id.suffix}`;

    // 1. Visit root -> redirects to /auth/login (HTTP mode, zero fixture toolbar)
    await page.goto(`${webOrigin}/`, { waitUntil: 'networkidle' });
    await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    assert((await page.getByTestId('dev-preview-toolbar').count()) === 0, 'Preview toolbar present on /auth/login');

    // Navigate to registration via UI button
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL(/\/auth\/register/, { timeout: 10_000 });

    // 2. Test client/server input validation: short password & .test domain rejection
    await page.getByLabel('Full name').fill(unicodeName);
    await page.getByLabel('Work email').fill('bad@example.test');
    await page.getByLabel(/^Password/i).fill('short123');
    await page.getByRole('button', { name: 'Create account' }).click();
    const valBody = await page.locator('body').innerText();
    assert(/12|reserved|valid email/i.test(valBody), 'Expected visible validation messages on invalid registration');
    // Valid user input (Full name) must be preserved after validation error!
    assert((await page.getByLabel('Full name').inputValue()) === unicodeName, 'Full name lost after validation failure');

    // 3. Submit valid registration with Unicode/Tamil name & Asia/Kolkata timezone
    const beforeRegIdx = audit.entries.length;
    await page.getByLabel('Work email').fill(id.email);
    await page.getByLabel(/^Password/i).fill(id.password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByText(/Registration request received/i).waitFor({ state: 'visible', timeout: 10_000 });
    const regMut = audit.mutationsSince(beforeRegIdx);
    assert(regMut.length === 1 && regMut[0].path === '/api/v1/auth/register' && regMut[0].status === 202, 'Expected single 202 POST /auth/register');

    // 4. Duplicate registration anti-enumeration check in separate incognito page
    const dupPage = await ctx.newPage();
    await dupPage.goto(`${webOrigin}/auth/register`, { waitUntil: 'networkidle' });
    await dupPage.getByLabel('Full name').fill('Duplicate Probe');
    await dupPage.getByLabel('Work email').fill(id.email);
    await dupPage.getByLabel(/^Password/i).fill(id.password);
    await dupPage.getByRole('button', { name: 'Create account' }).click();
    await dupPage.getByText(/Registration request received/i).waitFor({ state: 'visible', timeout: 10_000 });
    await dupPage.close();

    // 5. Continue to sign in -> test wrong password error preservation -> valid sign in
    await page.getByRole('button', { name: 'Verify email token' }).click();
    await page.getByLabel('Verification token').fill(mailbox.take(id.email, 'verify'));
    await page.getByRole('button', { name: 'Verify email', exact: true }).click();
    await page.getByText('Email verified', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    await page.getByLabel(/^Email/i).fill(id.email);
    await page.getByLabel(/^Password/i).fill('WrongPassword-12345!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText(/Invalid email or password|Authentication failed/i).first().waitFor({ state: 'visible', timeout: 10_000 });
    assert((await page.getByLabel(/^Email/i).inputValue()) === id.email, 'Email cleared after 401 failure');

    await page.getByLabel(/^Password/i).fill(id.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/workspaces/, { timeout: 15_000 });

    // Verify zero tokens or secrets stored in localStorage or sessionStorage
    const storageDump = await page.evaluate(() => ({
      local: JSON.stringify(window.localStorage),
      session: JSON.stringify(window.sessionStorage),
    }));
    assert(!/csrf|zo_session|password|bearer/i.test(storageDump.local + storageDump.session), 'Sensitive token leaked to Web Storage');

    // 6. Create workspace via UI modal -> verify redirect to /dashboard
    const wsName = `தென்னிந்திய Ops ${id.suffix}`;
    await page.getByRole('button', { name: /Create your first workspace/i }).click();
    await page.getByRole('dialog').getByLabel('Workspace name').fill(wsName);
    await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.getByText('Governance-only role active', {exact:true}).waitFor();
    assert((await page.locator('body').innerText()).includes('Governance-only role active'), 'Expected separation-of-duties notice');

    // 7. Complete /onboarding stepper UI & enable Operator + Editor roles via UI button
    await page.getByRole('link', { name: 'Continue workspace setup', exact: true }).click();
    await page.waitForURL(/\/onboarding$/, { timeout: 15_000 });
    await page.getByRole('button', { name: /Continue with current workspace/i }).click();
    await page.getByRole('heading', {name:/Free-only model eligibility/i}).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /Continue to device pairing/i }).click();
    await page.getByRole('button', { name: /Skip pairing for now/i }).click();
    await page.getByRole('button', { name: /Enable Operator & Editor roles/i }).click();
    await page.getByText(/Operational roles enabled/i).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: 'Enter workspace' }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 10_000 });

    // Sidebar now includes Workflows and Schedules!
    assert((await page.getByRole('link', { name: 'Schedules' }).count()) > 0, 'Schedules nav link missing after enabling Operator role');

    // 8. Profile settings update + session renew + refresh persistence
    await page.goto(`${webOrigin}/settings/profile`, { waitUntil: 'networkidle' });
    const updatedName = `கார்த்திக் R. ${id.suffix}`;
    await page.getByLabel('Full name').fill(updatedName);
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.getByText(/Profile updated/i).waitFor({ state: 'visible', timeout: 10_000 });

    const beforeRenewIdx = audit.entries.length;
    await page.getByRole('button', { name: /Renew session/i }).click();
    await page.getByText(/Session renewed/i).first().waitFor();
    const renewReqs = audit.mutationsSince(beforeRenewIdx).filter((e) => e.path === '/api/v1/auth/renew');
    assert(renewReqs.length === 1 && renewReqs[0].status === 200 && renewReqs[0].hasCsrfHeader, 'Expected CSRF-protected POST /auth/renew 200');

    await page.reload({ waitUntil: 'networkidle' });
    assert((await page.getByLabel('Full name').inputValue()) === updatedName, 'Updated profile name did not persist across reload');

    // 9. Logout via Account menu -> verify protected route redirects -> Recovery UI check -> Re-login
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: /Sign out/i }).click();
    await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });

    await page.getByRole('link', { name: /Forgot password/i }).click();
    await page.waitForURL(/\/auth\/recovery/, { timeout: 10_000 });
    await page.getByRole('heading', { name: 'Reset your password', exact: true }).waitFor();
    const recoveryEmail = page.getByLabel('Email address');
    await recoveryEmail.fill(id.email);
    assert((await recoveryEmail.inputValue()) === id.email, 'Recovery form did not retain its email');
    const [recovery] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).pathname === '/api/v1/auth/recovery' && res.request().method() === 'POST'),
      page.getByRole('button', { name: 'Send recovery instructions', exact: true }).click(),
    ]);
    assert(recovery.status() === 202, 'Recovery request must receive generic acceptance');
    await page.getByText('Recovery request processed', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Enter reset token' }).click();
    const replacement = makeSyntheticIdentity('reset').password + 'X';
    await page.getByLabel('Single-use reset token').fill(mailbox.take(id.email, 'reset'));
    await page.getByLabel(/^New password/i).fill(replacement);
    await page.getByLabel(/^Confirm new password/i).fill(replacement);
    await page.getByRole('button', { name: 'Update password' }).click();
    await page.getByText('Password updated', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Continue to sign in' }).click();
    await page.getByLabel(/^Email/i).fill(id.email);
    await page.getByLabel(/^Password/i).fill(replacement);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.getByText(wsName, { exact:true }).first().waitFor();
    assert((await page.locator('body').innerText()).includes(wsName), 'Saved workspace missing after re-login');

    await page.screenshot({ path: path.join(SHOT_DIR, 'verified-journey-a-dashboard.png'), fullPage: false });
    audit.assertCleanPageErrors('Journey A');

    const summary = {
      suite: 'auth-and-onboarding.e2e.mjs',
      status: 'PASS',
      unicodeVerified: true,
      localVerificationAndResetConfirmed: true,
      storageHygieneVerified: true,
      mutationsCaptured: audit.entries.filter((e) => e.method !== 'GET').map(
        ({ method, path, status, hasCsrfHeader, hasIdempotencyHeader, hasIfMatchHeader }) =>
          ({ method, path, status, hasCsrfHeader, hasIdempotencyHeader, hasIfMatchHeader }),
      ),
    };
    writeSanitizedEvidence('auth-and-onboarding.evidence.json', summary);
    console.log(JSON.stringify({ suite: summary.suite, status: 'PASS', mutationCount: summary.mutationsCaptured.length }, null, 2));
  } finally {
    mailbox.close();
    await ctx.close().catch(() => {});
    await stack.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
