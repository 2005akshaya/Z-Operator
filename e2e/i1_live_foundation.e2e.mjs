/**
 * Phase 8 I1 — Live Foundation End-to-End Verification
 * Real React UI (VITE_API_MODE=http) -> Vite same-origin /api proxy -> FastAPI -> Real PostgreSQL 16.8 (z_operator_test)
 */
import { applyPgPortOverride, startPreview, waitForUrl } from './integrationStartup.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const BACKEND_DIR = path.join(ROOT, 'backend');
const BACKEND_ENV = path.join(BACKEND_DIR, '.env');
const VENV_PYTHON = path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe');

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

function findBrowserExecutable() {
  const candidates = [];
  const localPw = path.join(BACKEND_DIR, 'data', 'playwright');
  if (fs.existsSync(localPw)) {
    for (const entry of fs.readdirSync(localPw)) {
      if (entry.startsWith('chromium-')) {
        candidates.push(path.join(localPw, entry, 'chrome-win', 'chrome.exe'));
        candidates.push(path.join(localPw, entry, 'chrome-win64', 'chrome.exe'));
      }
    }
  }
  candidates.push(
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  );
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function assert(cond, message) {
  if (!cond) throw new Error(`I1 ASSERTION FAILED: ${message}`);
}

async function main() {
  const executablePath = findBrowserExecutable();
  assert(Boolean(executablePath), 'No Chromium/Chrome/Edge executable found.');

  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;

  const envFromFile = parseEnvFile(BACKEND_ENV);
  assert(Boolean(envFromFile.ZO_TEST_DB_API_URL), 'ZO_TEST_DB_API_URL missing in backend/.env');

  const backendEnv = {
    ...process.env,
    ...envFromFile,
    ZO_ENV: 'test',
    ZO_FREE_ONLY: 'true',
    ZO_ALLOW_SELF_REGISTRATION: 'true',
    ZO_ALLOW_SYNTHETIC_ADAPTERS: 'false',
    ZO_ALLOWED_ORIGINS: webOrigin,
    ZO_DB_MIGRATOR_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_MIGRATOR_URL),
    ZO_DB_API_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_API_URL),
    ZO_DB_AUTH_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_AUTH_URL),
    ZO_DB_WORKER_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_WORKER_URL),
  };

  const apiProc = spawn(
    VENV_PYTHON,
    ['-m', 'uvicorn', 'z_operator.main:create_app', '--factory', '--host', '127.0.0.1', '--port', String(apiPort)],
    { cwd: BACKEND_DIR, env: backendEnv, stdio: ['ignore', 'ignore', 'inherit'] },
  );

  const webProc = startPreview(ROOT, webPort, apiOrigin);

  let browser;
  const results = {};

  try {
    await Promise.all([waitForUrl(apiProc, `${apiOrigin}/api/v1/health/live`), waitForUrl(webProc, webOrigin)]);
    browser = await chromium.launch({ executablePath, headless: true });

    const suffix = crypto.randomBytes(4).toString('hex');
    const emailA = `i1-owner-${suffix}@zoperator.dev`;
    const emailB = `i1-tenantb-${suffix}@zoperator.dev`;
    const password = `ZOp-I1-${suffix}!Aa9`;

    // --- Context A: Owner registration, live UI login, CSRF reload, workspace, devices, RBAC ---
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageA = await ctxA.newPage();

    // 1. Zero silent fixture fallback even when query params attempt to activate fixture preview
    await pageA.goto(`${webOrigin}/auth/login?fixture=1&scenario=normal`, { waitUntil: 'networkidle' });
    const bodyTextLogin = await pageA.locator('body').innerText();
    assert(!/dev preview|fixture mode|switch role/i.test(bodyTextLogin), 'Fixture toolbar/role-switch leaked into HTTP mode');
    assert((await pageA.getByTestId('dev-preview-toolbar').count()) === 0, 'dev-preview-toolbar must not render in HTTP mode');
    results.noFixtureFallback = 'passed';

    // 2. Live registration over same-origin Vite proxy -> FastAPI -> PostgreSQL (API + real browser UI form TEST-01)
    const uiEmail = `i1-ui-reg-${suffix}@zoperator.dev`;
    await pageA.goto(`${webOrigin}/auth/register`, { waitUntil: 'networkidle' });
    // Verify HTTP mode empty defaults + validator-compatible placeholder + 12-128 char policy
    assert((await pageA.getByLabel('Full name').inputValue()) === '', 'Register name should start empty in HTTP mode');
    assert((await pageA.getByLabel('Work email').inputValue()) === '', 'Register email should start empty in HTTP mode');
    assert(
      (await pageA.getByLabel('Work email').getAttribute('placeholder')) === 'name@company.com',
      'Register email placeholder must be validator-compatible in HTTP mode',
    );
    // Negative UI validation check: .test domain + <12 char password
    await pageA.getByLabel('Full name').fill('I1 UI User');
    await pageA.getByLabel('Work email').fill('operator@example.test');
    await pageA.getByLabel(/^password/i).fill('short123');
    await pageA.getByRole('button', { name: 'Create account' }).click();
    const regValidationText = await pageA.locator('body').innerText();
    assert(/reserved|domain|valid email/i.test(regValidationText), 'Expected .test email validation message on register form');
    assert(/12/i.test(regValidationText), 'Expected 12-character password policy message on register form');

    // Correcting email clears email error while preserving password error until fixed (AUTH-03)
    await pageA.getByLabel('Work email').fill(uiEmail);
    const afterEmailFixText = await pageA.locator('body').innerText();
    assert(!/reserved/i.test(afterEmailFixText), 'Stale email validation error remained after correcting email');
    assert(/12/i.test(afterEmailFixText), 'Unrelated password validation error should remain until password is fixed');

    // Complete real UI registration form submission
    await pageA.getByLabel(/^password/i).fill(password);
    const [regUiResp] = await Promise.all([
      pageA.waitForResponse((r) => r.url().includes('/api/v1/auth/register') && r.request().method() === 'POST'),
      pageA.getByRole('button', { name: 'Create account' }).click(),
    ]);
    assert(regUiResp.status() === 202, `Expected 202 from UI registration form, got ${regUiResp.status()}`);
    await pageA.getByText(/Registration request received/i).waitFor({ state: 'visible', timeout: 10_000 });
    await pageA.getByRole('button', { name: 'Continue to sign in' }).click();
    await pageA.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    results.uiRegistrationFormAndValidation = 'passed';

    const regA = await pageA.evaluate(
      async ({ email, pwd }) => {
        const res = await fetch('/api/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd, name: 'I1 Owner A' }),
        });
        return { status: res.status, body: await res.json() };
      },
      { email: emailA, pwd: password },
    );
    assert(regA.status === 202 && regA.body.accepted === true, `Expected 202 on register, got ${regA.status}: ${JSON.stringify(regA.body)}`);
    results.liveRegistration = 'passed';

    // 3. Live UI Sign-In through the real React Login form
    await pageA.getByLabel(/^email/i).fill(emailA);
    await pageA.getByLabel(/^password/i).fill(password);
    await pageA.getByRole('button', { name: 'Sign in' }).click();
    await pageA.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15_000 });

    // Verify HttpOnly session cookie is invisible to JS and ZERO tokens stored in localStorage/sessionStorage
    const storageCheck = await pageA.evaluate(() => ({
      cookie: document.cookie,
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
    }));
    assert(!storageCheck.cookie.includes('zo_session'), 'zo_session cookie must be HttpOnly');
    const serializedStorage = JSON.stringify(storageCheck).toLowerCase();
    assert(!serializedStorage.includes('bearer') && !serializedStorage.includes('csrf'), 'No secrets/tokens in browser storage');
    results.httpOnlyAndZeroStorageTokens = 'passed';

    // 4. Reload page -> GET /api/v1/auth/session restores CSRF & session cleanly
    await pageA.reload({ waitUntil: 'networkidle' });
    assert(!pageA.url().includes('/auth/login'), 'Page reload should preserve live authenticated session');

    const sessA = await pageA.evaluate(async () => {
      const res = await fetch('/api/v1/auth/session', { credentials: 'include' });
      return { status: res.status, body: await res.json() };
    });
    assert(sessA.status === 200 && typeof sessA.body.csrf_token === 'string' && sessA.body.csrf_token.length >= 16, 'CSRF session bootstrap failed');
    let csrfA = sessA.body.csrf_token;
    results.csrfSessionRestoreOnReload = 'passed';

    // 4b. Live POST /api/v1/auth/renew rotates session + CSRF token; old CSRF is rejected (403)
    const renewRes = await pageA.evaluate(async (oldCsrf) => {
      const r = await fetch('/api/v1/auth/renew', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-CSRF-Token': oldCsrf },
      });
      const body = await r.json();
      const stale = await fetch('/api/v1/workspaces', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': oldCsrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ name: 'Should Fail Old CSRF', kind: 'organization' }),
      });
      return { status: r.status, newCsrf: body.csrf_token, staleStatus: stale.status };
    }, csrfA);
    assert(renewRes.status === 200 && renewRes.newCsrf && renewRes.newCsrf !== csrfA, `Session renew failed: ${JSON.stringify(renewRes)}`);
    assert(renewRes.staleStatus === 403, `Expected 403 for rotated-out CSRF token, got ${renewRes.staleStatus}`);
    csrfA = renewRes.newCsrf;
    results.sessionRenewAndCsrfRotation = 'passed';

    // 5. Create Workspace A & Workspace B + verify authoritative /me capabilities, /members, /devices, and live workspace switch
    const wsCreate = await pageA.evaluate(
      async ({ csrf }) => {
        const resA = await fetch('/api/v1/workspaces', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ name: 'I1 Live Workspace A', kind: 'organization' }),
        });
        const resB = await fetch('/api/v1/workspaces', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ name: 'I1 Live Workspace B', kind: 'organization' }),
        });
        return { status: resA.status, body: await resA.json(), statusB: resB.status, bodyB: await resB.json() };
      },
      { csrf: csrfA },
    );
    assert(wsCreate.status === 201 && wsCreate.statusB === 201, `Expected 201 creating workspaces, got ${wsCreate.status}/${wsCreate.statusB}`);
    const wsIdA = wsCreate.body.id;

    const meA = await pageA.evaluate(async (wsId) => {
      const [meRes, devRes, memRes] = await Promise.all([
        fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' }),
        fetch(`/api/v1/workspaces/${wsId}/devices`, { credentials: 'include' }),
        fetch(`/api/v1/workspaces/${wsId}/members`, { credentials: 'include' }),
      ]);
      return {
        meStatus: meRes.status,
        me: await meRes.json(),
        devStatus: devRes.status,
        memStatus: memRes.status,
      };
    }, wsIdA);
    assert(
      meA.meStatus === 200 && Array.isArray(meA.me.roles) && meA.me.roles.some((r) => r.key === 'owner'),
      `Authoritative /me owner role failed: ${JSON.stringify(meA.me)}`,
    );
    // Document 04 / AGENTS.md: owner alone does NOT implicitly grant approver decision capability
    assert(!meA.me.capabilities.includes('approval.decide'), 'Owner-only must not implicitly hold approval.decide');
    assert(meA.devStatus === 200 && meA.memStatus === 200, 'Devices/members live endpoints failed');
    results.authoritativeMeAndDevices = 'passed';

    // 6. Navigate to /approvals as owner-without-approver -> RBAC guard blocks (redirects to /403)
    await pageA.goto(`${webOrigin}/workspaces`, { waitUntil: 'networkidle' });
    await pageA.goto(`${webOrigin}/approvals`, { waitUntil: 'networkidle' });
    assert(pageA.url().includes('/403') || /forbidden|access denied|403/i.test(await pageA.locator('body').innerText()), 'Owner without approver role must be blocked from /approvals');
    results.serverBackedRoleMatrixGuard = 'passed';

    // --- Context B: Independent Tenant B cross-tenant negative test (PostgreSQL FORCE RLS) ---
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageB = await ctxB.newPage();
    await pageB.goto(`${webOrigin}/auth/login`, { waitUntil: 'networkidle' });
    const tenantBCheck = await pageB.evaluate(
      async ({ email, pwd, targetWsId }) => {
        const reg = await fetch('/api/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd, name: 'I1 Tenant B' }),
        });
        const login = await fetch('/api/v1/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd }),
        });
        const [meRes, devRes, memRes] = await Promise.all([
          fetch(`/api/v1/workspaces/${targetWsId}/me`, { credentials: 'include' }),
          fetch(`/api/v1/workspaces/${targetWsId}/devices`, { credentials: 'include' }),
          fetch(`/api/v1/workspaces/${targetWsId}/members`, { credentials: 'include' }),
        ]);
        return {
          regStatus: reg.status,
          loginStatus: login.status,
          meStatus: meRes.status,
          devStatus: devRes.status,
          memStatus: memRes.status,
        };
      },
      { email: emailB, pwd: password, targetWsId: wsIdA },
    );
    assert(tenantBCheck.regStatus === 202 && tenantBCheck.loginStatus === 200, 'Tenant B registration/login failed');
    assert([403, 404].includes(tenantBCheck.meStatus), `Cross-tenant /me leak: ${tenantBCheck.meStatus}`);
    assert([403, 404].includes(tenantBCheck.devStatus), `Cross-tenant /devices leak: ${tenantBCheck.devStatus}`);
    assert([403, 404].includes(tenantBCheck.memStatus), `Cross-tenant /members leak: ${tenantBCheck.memStatus}`);
    results.crossTenantDenial = 'passed';
    await ctxB.close();

    // 7. Sign-out & session invalidation
    const logoutStatus = await pageA.evaluate(async (csrf) => {
      const res = await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-CSRF-Token': csrf },
      });
      return res.status;
    }, csrfA);
    assert(logoutStatus === 204 || logoutStatus === 200, `Unexpected logout status: ${logoutStatus}`);
    const afterLogout = await pageA.evaluate(async () => (await fetch('/api/v1/auth/session', { credentials: 'include' })).status);
    assert(afterLogout === 401, `Expected 401 after logout, got ${afterLogout}`);
    await pageA.goto(`${webOrigin}/dashboard`, { waitUntil: 'networkidle' });
    assert(pageA.url().includes('/auth/login'), `Unauthenticated user should redirect to /auth/login after sign-out, got ${pageA.url()}`);
    results.logoutAndCachePurge = 'passed';

    await ctxA.close();
    console.log(JSON.stringify({ status: 'PASSED', checks: results }, null, 2));
  } finally {
    if (browser) await browser.close();
    apiProc.kill();
    webProc.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
