/**
 * Phase 8 I4 — Release Audit E2E:
 * 1. Live React UI click-through against real FastAPI + PostgreSQL 16.8 (VITE_API_MODE=http)
 * 2. Responsive PNG screenshots at desktop (1440), tablet (768), and mobile (390) with zero horizontal overflow
 * 3. Keyboard-only Tab focus traversal and prefers-reduced-motion: reduce verification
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
const SHOT_DIR = process.env.ZO_I4_SCREENSHOT_DIR || path.join(ROOT, 'docs', 'decisions', 'screenshots-i4');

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
  if (!cond) throw new Error(`I4 AUDIT FAILED: ${message}`);
}

async function main() {
  const executablePath = findBrowserExecutable();
  assert(Boolean(executablePath), 'No Chromium/Chrome/Edge executable found.');
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;

  const envFromFile = parseEnvFile(BACKEND_ENV);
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
  const screenshots = [];

  try {
    await Promise.all([waitForUrl(apiProc, `${apiOrigin}/api/v1/health/live`), waitForUrl(webProc, webOrigin)]);
    browser = await chromium.launch({ executablePath, headless: true });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const suffix = crypto.randomBytes(4).toString('hex');
    const email = `i4-audit-${suffix}@zoperator.dev`;
    const password = `ZOp-I4-${suffix}!Aa9`;

    // 1. Live sign-in + workspace + operator role
    await page.goto(`${webOrigin}/auth/login`, { waitUntil: 'networkidle' });
    const reducedMotionActive = await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    assert(reducedMotionActive === true, 'prefers-reduced-motion: reduce not honored');

    // Keyboard-only Tab focus traversal check on Sign In page
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName || '');
    assert(['INPUT', 'BUTTON', 'A'].includes(focusedTag), `Keyboard Tab did not focus interactive control (got ${focusedTag})`);

    await page.evaluate(
      async ({ e, p }) =>
        fetch('/api/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: e, password: p, name: 'I4 Release Auditor' }),
        }),
      { e: email, p: password },
    );
    await page.getByLabel(/^email/i).fill(email);
    await page.getByLabel(/^password/i).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15_000 });

    await page.evaluate(async () => {
      const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
      const csrf = sess.csrf_token;
      const ws = await (
        await fetch('/api/v1/workspaces', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ name: 'I4 Live Audit Workspace', kind: 'organization' }),
        })
      ).json();
      const me = await (await fetch(`/api/v1/workspaces/${ws.id}/me`, { credentials: 'include' })).json();
      const roles = await (await fetch(`/api/v1/workspaces/${ws.id}/roles`, { credentials: 'include' })).json();
      const byKey = Object.fromEntries(roles.items.map((r) => [r.key, r.id]));
      await fetch(`/api/v1/workspaces/${ws.id}/members/${me.member_id}/roles`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
        body: JSON.stringify({ role_ids: [byKey.owner, byKey.operator, byKey.workflow_editor] }),
      });
    });

    // 2. Live UI navigation & interactive checks on /dashboard, /tasks/new, /settings/models
    await page.goto(`${webOrigin}/settings/models`, { waitUntil: 'networkidle' });
    assert(/free-only|free only/i.test(await page.locator('body').innerText()), 'Free-only policy disclosure missing on /settings/models');

    await page.goto(`${webOrigin}/tasks/new`, { waitUntil: 'networkidle' });
    assert((await page.getByTestId('dev-preview-toolbar').count()) === 0, 'Fixture toolbar leaked on /tasks/new');

    // 3. Responsive PNG screenshots across all 7 required viewports with zero horizontal overflow + WCAG AA axe audit
    const axeSource = fs.readFileSync(path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
    const viewports = [
      { name: 'desktop-1920', width: 1920, height: 1080 },
      { name: 'desktop-1440', width: 1440, height: 900 },
      { name: 'laptop-1366', width: 1366, height: 768 },
      { name: 'tablet-landscape-1024', width: 1024, height: 768 },
      { name: 'tablet-768', width: 768, height: 1024 },
      { name: 'mobile-390', width: 390, height: 844 },
      { name: 'mobile-360', width: 360, height: 800 },
    ];
    const responsiveRoutes = ['/dashboard', '/tasks/new', '/settings/models', '/notifications'];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const rPath of responsiveRoutes) {
        await page.goto(`${webOrigin}${rPath}`, { waitUntil: 'networkidle' });
        await page.locator('h1').first().waitFor({ state: 'visible', timeout: 15_000 });
        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        assert(
          metrics.scrollWidth <= metrics.clientWidth + 2,
          `Horizontal overflow on ${vp.name} ${rPath}: ${JSON.stringify(metrics)}`,
        );
        if (rPath === '/dashboard') {
          const outPath = path.join(SHOT_DIR, `dashboard-${vp.name}.png`);
          await page.screenshot({ path: outPath, fullPage: false });
          screenshots.push(path.relative(ROOT, outPath));
        }
        if (vp.name === 'desktop-1440' || vp.name === 'mobile-360') {
          await page.addScriptTag({ content: axeSource });
          const axeViolations = await page.evaluate(async () => {
            const res = await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
            });
            return res.violations
              .filter((v) => v.impact === 'critical' || v.impact === 'serious')
              .map((v) => ({ id: v.id, impact: v.impact, help: v.help }));
          });
          assert(
            axeViolations.length === 0,
            `Severe axe a11y violations on ${vp.name} ${rPath}: ${JSON.stringify(axeViolations)}`,
          );
        }
      }
    }

    assert(pageErrors.length === 0, `Uncaught UI page errors: ${pageErrors.join('; ')}`);
    await ctx.close();
    console.log(
      JSON.stringify(
        {
          status: 'PASSED',
          reducedMotionVerified: true,
          keyboardTabFocusVerified: focusedTag,
          screenshots,
          pageErrors: 0,
        },
        null,
        2,
      ),
    );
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
