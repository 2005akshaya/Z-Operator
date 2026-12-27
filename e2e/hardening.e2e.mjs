import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const AXE_PATH = path.join(ROOT, 'node_modules', 'axe-core', 'axe.min.js');

function findBrowserExecutable() {
  const candidates = [];
  const localPw = path.join(ROOT, 'backend', 'data', 'playwright');
  if (fs.existsSync(localPw)) {
    for (const entry of fs.readdirSync(localPw)) {
      if (entry.startsWith('chromium-')) {
        candidates.push(path.join(localPw, entry, 'chrome-win', 'chrome.exe'));
        candidates.push(path.join(localPw, entry, 'chrome-win64', 'chrome.exe'));
      }
      if (entry.startsWith('chromium_headless_shell-')) {
        candidates.push(path.join(localPw, entry, 'chrome-win', 'headless_shell.exe'));
      }
    }
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const pwDir = path.join(localAppData, 'ms-playwright');
    if (fs.existsSync(pwDir)) {
      for (const entry of fs.readdirSync(pwDir)) {
        if (entry.startsWith('chromium-')) {
          candidates.push(path.join(pwDir, entry, 'chrome-win', 'chrome.exe'));
          candidates.push(path.join(pwDir, entry, 'chrome-win64', 'chrome.exe'));
        }
        if (entry.startsWith('chromium_headless_shell-')) {
          candidates.push(path.join(pwDir, entry, 'chrome-win', 'headless_shell.exe'));
        }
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

async function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 404) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server at ${url} did not become ready within ${timeoutMs}ms`);
}

function startViteServer(args, envOverrides = {}) {
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin, ...args], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DISABLE_HMR: 'true', ...envOverrides },
  });
  return child;
}

async function runAxe(page, axeSource) {
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    // @ts-ignore
    const results = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    return {
      violations: results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
      })),
      passes: results.passes.length,
    };
  });
}

async function main() {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error('No Chromium/Chrome/Edge executable found on this machine.');
  }
  const axeSource = fs.readFileSync(AXE_PATH, 'utf8');
  console.log(`Using browser executable: ${executablePath}`);

  const devPort = 4177;
  const prodPort = 4178;
  const devUrl = `http://127.0.0.1:${devPort}`;
  const prodUrl = `http://127.0.0.1:${prodPort}`;

  const devServer = startViteServer(
    ['--port', String(devPort), '--host', '127.0.0.1', '--strictPort'],
    { VITE_API_MODE: 'fixture' },
  );
  const prodServer = startViteServer(
    ['preview', '--port', String(prodPort), '--host', '127.0.0.1', '--strictPort'],
    { VITE_API_MODE: 'http' },
  );

  let browser;
  const summary = {
    viewports: {},
    workflows: {},
    accessibility: {},
    productionChecks: {},
    failures: [],
  };

  try {
    await Promise.all([waitForServer(devUrl), waitForServer(prodUrl)]);
    browser = await chromium.launch({ executablePath, headless: true });

    const viewports = [
      { name: 'desktop-1920', width: 1920, height: 1080 },
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'laptop-1366', width: 1366, height: 768 },
      { name: 'tablet-landscape-1024', width: 1024, height: 768 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 390, height: 844 },
      { name: 'mobile-360', width: 360, height: 800 },
    ];
    const routes = ['/dashboard', '/tasks/new', '/runs', '/approvals', '/analytics', '/settings/models'];

    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      summary.viewports[vp.name] = {};
      for (const route of routes) {
        await page.goto(`${devUrl}${route}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('h1', { timeout: 10_000 });
        const metrics = await page.evaluate(() => ({
          title: document.querySelector('h1')?.textContent?.trim() ?? '',
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          hasOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 4,
          hasMobileNav: Boolean(document.querySelector('nav[aria-label="Mobile navigation"]')),
          hasSidebarNav: Boolean(document.querySelector('aside')),
        }));
        summary.viewports[vp.name][route] = metrics;
        if (metrics.hasOverflow) {
          summary.failures.push(`overflow on ${vp.name} ${route}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`);
        }

        if (vp.name === 'desktop') {
          const axeRes = await runAxe(page, axeSource);
          summary.accessibility[route] = axeRes;
          const severe = axeRes.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
          if (severe.length > 0) {
            summary.failures.push(`a11y severe violations on ${route}: ${JSON.stringify(severe)}`);
          }
        }
      }
      if (pageErrors.length > 0) {
        summary.failures.push(`pageerror in ${vp.name}: ${pageErrors.join('; ')}`);
      }
      await context.close();
    }

    // E2E Workflow 1: Task Composer -> Plan Preview -> Confirm -> Start Reviewed Run -> Live Run Controls
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(`${devUrl}/tasks/new`, { waitUntil: 'networkidle' });
      await page.waitForSelector('h1');
      await page.getByRole('button', { name: 'Generate plan' }).click();
      await page.waitForURL(/\/tasks\/[^/]+\/plan/, { timeout: 10_000 });
      await page.getByRole('button', { name: 'Confirm plan' }).click();
      await page.getByRole('button', { name: 'Start reviewed run' }).click();
      await page.waitForURL(/\/runs\/[^/]+/, { timeout: 10_000 });
      await page.waitForSelector('text=Stream live', { timeout: 10_000 });
      summary.workflows.taskToLiveRun = 'PASS';
      await context.close();
    }

    // E2E Workflow 2: Separation of duties (Owner/Operator blocked on /approvals -> switch to Approver -> inspect Approvals Inbox)
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.goto(`${devUrl}/approvals`, { waitUntil: 'networkidle' });
      const forbiddenHeading = page.getByRole('heading', { level: 1, name: /Permission required/i });
      await forbiddenHeading.waitFor({ state: 'visible', timeout: 10_000 });
      const blockedAsOperator = await forbiddenHeading.isVisible();

      await page.goto(`${devUrl}/workspaces`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { level: 1, name: /^Workspaces$/i }).waitFor({ state: 'visible', timeout: 10_000 });
      const personaSelect = page.getByLabel('Preview role persona');
      await personaSelect.selectOption('approver');
      await page.waitForFunction(
        () => {
          const sel = document.querySelector('select[aria-label="Preview role persona"]');
          return sel instanceof HTMLSelectElement && sel.value === 'approver';
        },
        null,
        { timeout: 5_000 },
      );
      await page.getByRole('link', { name: /Approvals/i }).first().click();
      await page.waitForURL(/\/approvals(?:\?|$|\/)/, { timeout: 10_000 });
      const approvalsHeading = page.getByRole('heading', { level: 1, name: /Human approvals/i });
      await approvalsHeading.waitFor({ state: 'visible', timeout: 10_000 });
      await page.getByText(/Exact-digest human authorization|Pending|Approval/i).first().waitFor({
        state: 'visible',
        timeout: 10_000,
      });
      const allowedAsApprover = await approvalsHeading.isVisible();
      summary.workflows.approvalsSeparationAndInbox =
        blockedAsOperator && allowedAsApprover ? 'PASS' : `FAIL (blocked=${blockedAsOperator}, allowed=${allowedAsApprover})`;
      if (!blockedAsOperator || !allowedAsApprover) {
        summary.failures.push(`approvals workflow failed: ${summary.workflows.approvalsSeparationAndInbox}`);
      }
      await context.close();
    }

    // E2E Workflow 3: Production build checks (HTTP default calls /api/v1/auth/session or /me, no dev preview toolbar, specs not served)
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      let calledHttpAuthEndpoint = false;
      page.on('request', (req) => {
        if (req.url().includes('/api/v1/auth/session') || req.url().includes('/api/v1/auth/me')) {
          calledHttpAuthEndpoint = true;
        }
      });
      await page.goto(`${prodUrl}/auth/login`, { waitUntil: 'networkidle' });
      await page.waitForSelector('text=Sign in to Z-Operator', { timeout: 10_000 });
      const hasDevToolbar = (await page.locator('[data-testid="dev-preview-toolbar"]').count()) > 0;
      const specRes = await fetch(`${prodUrl}/assets/aistudio/01_Z-Operator_PRD_03d9602c.md`);
      const specText = await specRes.text();
      const specServed = specText.includes('# Z-Operator') && specText.includes('Product Requirements Document');
      summary.productionChecks = {
        devPreviewToolbarAbsent: !hasDevToolbar,
        httpAdapterActiveByDefault: calledHttpAuthEndpoint,
        internalSpecsNotServed: !specServed,
      };
      if (hasDevToolbar || !calledHttpAuthEndpoint || specServed) {
        summary.failures.push(`production checks failed: ${JSON.stringify(summary.productionChecks)}`);
      }
      await context.close();
    }

    console.log(JSON.stringify(summary, null, 2));
    if (summary.failures.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    devServer.kill();
    prodServer.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
