/**
 * Live full-sweep UI audit across ALL 30 user-facing Z-Operator features in strict HTTP mode.
 * Records EVERY HTTP >= 400 response, Zod parse failure, console error, and visible red error banner!
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const WEB = 'http://127.0.0.1:4180';

function findBrowser() {
  const pw = 'E:\\Zoperator\\backend\\data\\playwright';
  if (fs.existsSync(pw)) {
    for (const d of fs.readdirSync(pw)) {
      if (d.startsWith('chromium-')) {
        for (const sub of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
          const p = path.join(pw, d, sub);
          if (fs.existsSync(p)) return p;
        }
      }
    }
  }
  return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
}

async function main() {
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  const httpErrors = [];
  const consoleErrors = [];
  const pageErrors = [];
  let currentRoute = '/auth/login';

  page.on('pageerror', (e) => pageErrors.push({ route: currentRoute, msg: e.message }));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push({ route: currentRoute, text: m.text().slice(0, 300) });
  });
  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/v1/')) return;
    if (res.status() >= 400 && !(currentRoute === '/auth/login' && url.endsWith('/auth/session') && res.status() === 401)) {
      let body = '';
      try {
        body = (await res.text()).slice(0, 260);
      } catch {
        // ignore
      }
      httpErrors.push({
        route: currentRoute,
        method: res.request().method(),
        url: url.replace(WEB, ''),
        status: res.status(),
        body,
      });
    }
  });

  try {
    const suffix = crypto.randomBytes(4).toString('hex');
    const email = `audit30-${suffix}@zoperator.dev`;
    const pwd = `Audit30!${suffix}Aa9`;

    await page.goto(`${WEB}/auth/login`, { waitUntil: 'networkidle' });
    await page.evaluate(
      async ({ e, p }) =>
        fetch('/api/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: e, password: p, name: 'Full Audit Operator' }),
        }),
      { e: email, p: pwd },
    );
    await page.getByLabel(/^email/i).fill(email);
    await page.getByLabel(/^password/i).fill(pwd);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15_000 });

    // Seed workspace with ALL roles (owner + operator + workflow_editor + approver + auditor) + site + task + workflow
    const ids = await page.evaluate(async () => {
      const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
      const csrf = sess.csrf_token;
      const hdr = (extra = {}) => ({
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
        'Idempotency-Key': crypto.randomUUID(),
        ...extra,
      });
      const ws = await (await fetch('/api/v1/workspaces', { method: 'POST', credentials: 'include', headers: hdr(), body: JSON.stringify({ name: 'Audit 30 WS', kind: 'organization' }) })).json();
      const wsId = ws.id;
      const me = await (await fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' })).json();
      const roles = await (await fetch(`/api/v1/workspaces/${wsId}/roles`, { credentials: 'include' })).json();
      const allRoleIds = roles.items.map((r) => r.id);
      await fetch(`/api/v1/workspaces/${wsId}/members/${me.member_id}/roles`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
        body: JSON.stringify({ role_ids: allRoleIds }),
      });
      const site = await (
        await fetch(`/api/v1/workspaces/${wsId}/sites`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            origin: 'https://crm.example.com',
            label: 'Audit CRM',
            capabilities: ['navigate', 'observe', 'read', 'extract', 'screenshot'],
            restrictions: { max_pages: 5, allow_frames: false, allowed_paths: ['/'] },
          }),
        })
      ).json();
      const task = await (
        await fetch(`/api/v1/workspaces/${wsId}/tasks`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            title: 'Audit Pending Enquiries',
            goal: 'Extract pending enquiries to XLSX',
            privacy: 'internal',
            browser_mode: 'local',
            inference_mode: 'local',
            site_ids: [site.id],
            inputs: [],
            output_spec: { fields: [{ key: 'enquiry_id', label: 'ID', type: 'string', required: true }], format: 'xlsx', filters: { status: 'pending' } },
          }),
        })
      ).json();
      const wf = await (
        await fetch(`/api/v1/workspaces/${wsId}/workflows`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ name: 'Audit Workflow', description: 'Test' }),
        })
      ).json();
      return { wsId, siteId: site.id, taskId: task.id, wfId: wf.id };
    });

    const routes = [
      '/onboarding',
      '/workspaces',
      '/dashboard',
      '/tasks',
      '/tasks/new',
      `/tasks/${ids.taskId}/edit`,
      `/tasks/${ids.taskId}/plan`,
      '/runs',
      '/approvals',
      '/datasets',
      '/reports',
      '/history',
      '/exceptions',
      '/changes',
      '/workflows',
      `/workflows/${ids.wfId}/edit`,
      '/templates',
      '/recordings',
      '/schedules',
      '/goals',
      '/employees',
      '/skills',
      '/discovery',
      '/corrections',
      '/analytics',
      '/analytics/baselines',
      '/notifications',
      '/settings/notifications',
      '/settings/models',
      '/vault',
      '/connections',
      '/settings/team',
      '/settings/roles',
      '/settings/security',
      '/audit',
      '/settings/profile',
      '/extension-preview',
    ];

    const uiAlerts = [];
    for (const r of routes) {
      currentRoute = r;
      await page.goto(`${WEB}${r}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      const txt = await page.locator('body').innerText();
      const m = txt.match(/(Response contract validation failed|Validation failed \(|Precondition required \(|Invalid response|Contract mismatch|ZodError|INTERNAL_ERROR|BAD_REQUEST|FORBIDDEN|422\s*·|428\s*·|500\s*·|502\s*·|400\s*·|403\s*·|404\s*·)[^\n]*/i);
      if (m) {
        const idx = txt.indexOf(m[0]);
        uiAlerts.push({ route: r, snippet: txt.slice(idx, idx + 240).replace(/\n+/g, ' | ') });
      }
    }

    console.log(JSON.stringify({ totalRoutes: routes.length, httpErrors, uiAlerts, pageErrors, consoleErrors }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
