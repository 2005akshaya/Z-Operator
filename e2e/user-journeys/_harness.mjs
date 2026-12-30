/**
 * Shared Real-User Playwright E2E Harness (VITE_API_MODE=http -> FastAPI -> PostgreSQL 16 -> Worker -> R1 Chromium).
 * - Never stores credentials, cookies, CSRF tokens, or reset tokens in captured evidence.
 * - Never uses fetch() or DB inserts as substitutes for UI interactions under test.
 */
import { applyPgPortOverride, startPreview, waitForUrl } from '../integrationStartup.mjs';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

export const ROOT = process.cwd();
export const BACKEND_DIR = path.join(ROOT, 'backend');
export const BACKEND_ENV = path.join(BACKEND_DIR, '.env');
export const VENV_PYTHON = path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe');
export const SHOT_DIR = path.join(ROOT, 'docs', 'decisions', 'real-user-e2e', 'screenshots');
export const EVIDENCE_DIR = path.join(ROOT, 'docs', 'decisions', 'real-user-e2e', 'evidence');

const SENSITIVE_KEYS = new Set([
  'password',
  'new_password',
  'current_password',
  'recovery_codes',
  'invitation_token',
  'token',
  'csrf_token',
  'signing_secret',
  'secret',
  'ticket',
]);

export function assert(cond, message) {
  if (!cond) {
    throw new Error(`REAL-USER E2E ASSERTION FAILED: ${message}`);
  }
}

export function parseEnvFile(filePath) {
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

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

export function findBrowserExecutable() {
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

function sanitizeJsonObject(obj) {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) return obj.slice(0, 10).map(sanitizeJsonObject);
  if (typeof obj !== 'object') return obj;
  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = sanitizeJsonObject(v);
    }
  }
  return clean;
}

export function ensureHttpDistBuilt() {
  const distIndex = path.join(ROOT, 'dist', 'index.html');
  const needsBuild = !fs.existsSync(distIndex) || process.env.ZO_SKIP_E2E_BUILD !== 'true';
  if (needsBuild) {
    const viteJs = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    execFileSync(process.execPath, [viteJs, 'build'], {
      cwd: ROOT,
      env: { ...process.env, VITE_API_MODE: 'http' },
      stdio: 'inherit',
    });
    process.env.ZO_SKIP_E2E_BUILD = 'true';
  }
}

export async function startIsolatedStack({
  recoveryCodeMode = false,
  mailPort = null,
  withWorker = true,
  allowSyntheticAdapters = false,
  embeddedWorker = false,
  withR1FixturePort = true,
} = {}) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

  if (!process.env.ZO_PG_PORT_OVERRIDE) {
    // Probe dedicated local PostgreSQL ports (55432 or 45432) before falling back to 5432
    for (const candidatePort of [55432, 45432]) {
      const listening = await new Promise((resolve) => {
        const sock = net.connect(candidatePort, '127.0.0.1');
        sock.once('connect', () => {
          sock.destroy();
          resolve(true);
        });
        sock.once('error', () => resolve(false));
      });
      if (listening) {
        process.env.ZO_PG_PORT_OVERRIDE = String(candidatePort);
        break;
      }
    }
  }

  ensureHttpDistBuilt();

  const executablePath = findBrowserExecutable();
  assert(Boolean(executablePath), 'No Chromium executable found for Playwright.');

  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const crmPort = withR1FixturePort ? await getFreePort() : null;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const crmOrigin = crmPort ? `http://127.0.0.1:${crmPort}` : null;

  const envFromFile = parseEnvFile(BACKEND_ENV);
  for (const role of ['MIGRATOR', 'API', 'AUTH', 'WORKER']) {
    const key = 'ZO_TEST_DB_' + role + '_URL';
    const value = envFromFile[key];
    assert(value && URL.canParse(value), 'Missing or invalid ' + key + ' in backend/.env');
    const db = new URL(value);
    assert(
      ['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) &&
        db.pathname === '/z_operator_test' &&
        !['host', 'hostaddr', 'service', 'dbname'].some((name) => db.searchParams.has(name)),
      key + ' must point to the isolated local z_operator_test database',
    );
  }

  const backendEnv = {
    ...process.env,
    ...envFromFile,
    ZO_ENV: 'test',
    ZO_PLANE: 'local',
    ...(recoveryCodeMode ? { ZO_RECOVERY_CODE_MODE: 'true' } : {}),
    ZO_SMTP_HOST: mailPort ? '127.0.0.1' : '',
    ZO_SMTP_FROM: 'qa@example.com',
    ZO_SMTP_USERNAME: '',
    ZO_SMTP_PASSWORD: '',
    ZO_SMTP_PORT: String(mailPort || 587),
    ZO_SMTP_USE_TLS: 'false',
    ZO_ALLOW_LIVE_PROVIDERS: 'false',
    ZO_ALLOW_CLOUD_RUNNER: 'false',
    ZO_ARTIFACT_BACKEND: 'local',
    ZO_FREE_ONLY: 'true',
    ZO_ALLOW_SELF_REGISTRATION: 'true',
    ZO_AUTH_RATE_LIMIT_PER_MINUTE: '200',
    ZO_ALLOW_SYNTHETIC_ADAPTERS: allowSyntheticAdapters ? 'true' : 'false',
    ZO_EMBEDDED_WORKER_ENABLED: embeddedWorker ? 'true' : 'false',
    ...(crmPort ? { ZO_R1_FIXTURE_PORT: String(crmPort) } : {}),
    ZO_ALLOWED_ORIGINS: webOrigin,
    PLAYWRIGHT_BROWSERS_PATH: path.join(BACKEND_DIR, 'data', 'playwright'),
    ZO_DB_MIGRATOR_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_MIGRATOR_URL),
    ZO_DB_API_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_API_URL),
    ZO_DB_AUTH_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_AUTH_URL),
    ZO_DB_WORKER_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_WORKER_URL),
  };

  const spawnApi = () =>
    spawn(
      VENV_PYTHON,
      ['-m', 'uvicorn', 'z_operator.main:create_app', '--factory', '--host', '127.0.0.1', '--port', String(apiPort)],
      { cwd: BACKEND_DIR, env: backendEnv, stdio: ['ignore', 'ignore', 'inherit'] },
    );
  const spawnWorker = () =>
    spawn(
      VENV_PYTHON,
      ['-m', 'z_operator.worker', '--poll-interval', '0.2', '--schedule-poll-interval', '0.3'],
      { cwd: BACKEND_DIR, env: backendEnv, stdio: ['ignore', 'ignore', 'inherit'] },
    );

  let apiProc = spawnApi();
  let workerProc = withWorker && !embeddedWorker ? spawnWorker() : null;
  let webProc = startPreview(ROOT, webPort, apiOrigin);

  const stopServers = async () => {
    await Promise.all([apiProc, workerProc, webProc].map(child => {
      if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
      return new Promise(resolve => {
        child.once('exit', resolve);
        if (!child.kill()) resolve();
      });
    }));
  };
  let browser;
  try {
    await Promise.all([waitForUrl(apiProc, `${apiOrigin}/api/v1/health/ready`), waitForUrl(webProc, webOrigin)]);
    browser = await chromium.launch({ executablePath, headless: true });
  } catch (error) {
    await stopServers();
    throw error;
  }

  return {
    browser,
    apiPort,
    webPort,
    crmPort,
    apiOrigin,
    webOrigin,
    crmOrigin,
    backendEnv,
    async restartBackend() {
      apiProc.kill();
      await new Promise((r) => setTimeout(r, 600));
      apiProc = spawnApi();
      await waitForUrl(apiProc, `${apiOrigin}/api/v1/health/ready`);
    },
    async restartWorker() {
      if (workerProc) {
        workerProc.kill();
        await new Promise((r) => setTimeout(r, 600));
      }
      if (!embeddedWorker) {
        workerProc = spawnWorker();
      }
    },
    async restartWeb() {
      webProc.kill();
      await new Promise((r) => setTimeout(r, 600));
      webProc = startPreview(ROOT, webPort, apiOrigin);
      await waitForUrl(webProc, webOrigin);
    },
    async stop() {
      await browser.close().catch(() => {});
      await stopServers();
    },
  };
}

export function attachSanitizedNetworkAuditor(page) {
  const entries = [];
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', async (res) => {
    const url = new URL(res.url());
    if (!url.pathname.startsWith('/api/v1/')) return;
    const req = res.request();
    if (res.status() >= 400) console.log('HTTP', req.method(), url.pathname.replace(/[a-f0-9-]{36}/g, ':id'), res.status());
    let reqBody = null;
    try {
      // Capture payloads only for the recurring schedule under test.
      const post = req.method() === 'POST' && /^\/api\/v1\/workspaces\/[^/]+\/schedules$/.test(url.pathname)
        ? req.postData()
        : null;
      if (post && (req.headers()['content-type'] || '').includes('application/json')) {
        const data = JSON.parse(post);
        if (data.trigger_type === 'cron') reqBody = sanitizeJsonObject(data);
      }
    } catch {
      reqBody = '[NON_JSON]';
    }
    let resBody = null;
    if (reqBody?.trigger_type === 'cron' && res.status() === 201) {
      try {
        const ct = res.headers()['content-type'] || '';
        if (ct.includes('json')) {
          resBody = sanitizeJsonObject(await res.json());
        }
      } catch {
        resBody = null;
      }
    }
    entries.push({
      method: req.method(),
      path: url.pathname,
      status: res.status(),
      hasCsrfHeader: Boolean(req.headers()['x-csrf-token']),
      hasIdempotencyHeader: Boolean(req.headers()['idempotency-key']),
      hasIfMatchHeader: Boolean(req.headers()['if-match']),
      requestBody: reqBody,
      responseBody: resBody,
    });
  });

  return {
    entries,
    pageErrors,
    assertCleanPageErrors(contextLabel) {
      assert(pageErrors.length === 0, `Uncaught JS error during ${contextLabel}: ${pageErrors.join('; ')}`);
    },
    mutationsSince(index) {
      return entries.slice(index).filter((e) => e.method !== 'GET');
    },
  };
}

export function makeSyntheticIdentity(prefix = 'user') {
  const suffix = crypto.randomBytes(4).toString('hex');
  return {
    suffix,
    email: `${prefix}-${suffix}@zoperator.dev`,
    password: `ZOp-Safe-${suffix}!Aa9`,
  };
}

/**
 * Pure UI helper: registers a synthetic user on /auth/register and signs in on /auth/login.
 */
export async function uiRegisterAndSignIn(page, webOrigin, { name, email, password }) {
  await page.goto(`${webOrigin}/auth/login`, { waitUntil: 'networkidle' });
  assert((await page.getByTestId('dev-preview-toolbar').count()) === 0, 'Preview toolbar leaked in HTTP mode');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.waitForURL(/\/auth\/register/, { timeout: 10_000 });

  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel(/^Password/i).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();

  await page.getByText(/Registration request received/i).waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  await page.waitForURL(/\/auth\/login/, { timeout: 10_000 });

  await page.getByLabel(/^Email/i).fill(email);
  await page.getByLabel(/^Password/i).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15_000 });
}

/**
 * Pure UI helper: creates a workspace from /workspaces modal, enables operational roles via UI (/settings/team),
 * and optionally adds an approved site origin via UI (/settings/security).
 */
export async function uiBootstrapWorkspaceRolesAndSite(
  page,
  webOrigin,
  { workspaceName, roleLabels = ['Operator', 'Workflow Editor'], siteOrigin = null, siteLabel = 'Synthetic CRM', extraSiteCaps = [] },
) {
  if (!page.url().includes('/workspaces')) {
    await page.goto(`${webOrigin}/workspaces`, { waitUntil: 'networkidle' });
  }
  await page.getByRole('button', { name: /Create (your first )?workspace/i }).first().click();
  await page.getByRole('dialog').getByLabel('Workspace name').fill(workspaceName);
  await page.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

  if (roleLabels.length > 0) {
    await page.getByRole('link', { name: 'Assign operational roles' }).click();
    await page.waitForURL(/\/settings\/team/, { timeout: 10_000 });
    await page.getByRole('button', { name: 'Roles' }).first().click();
    const dlg = page.getByRole('dialog');
    for (const rLabel of roleLabels) {
      const cb = dlg.getByRole('checkbox', { name: new RegExp(rLabel, 'i') });
      if (!(await cb.isChecked())) {
        await cb.check();
      }
    }
    await dlg.getByRole('button', { name: 'Save roles' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 10_000 });
  }

  if (siteOrigin) {
    await page.goto(`${webOrigin}/settings/security`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Add site' }).click();
    const siteDlg = page.getByRole('dialog');
    await siteDlg.getByRole('textbox', { name: 'Site origin' }).fill(siteOrigin);
    await siteDlg.getByRole('textbox', { name: 'Display label' }).fill(siteLabel);
    for (const cap of extraSiteCaps) {
      const capBox = siteDlg.getByRole('checkbox', { name: new RegExp(`^${cap}$`, 'i') });
      if (!(await capBox.isChecked())) {
        await capBox.check();
      }
    }
    await siteDlg.getByRole('button', { name: 'Authorize site' }).click();
    await siteDlg.waitFor({ state: 'hidden', timeout: 10_000 });
  }
}

export function writeSanitizedEvidence(filename, payload) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE_DIR, filename), JSON.stringify(payload, null, 2), 'utf8');
}
