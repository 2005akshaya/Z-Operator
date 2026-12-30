// Anonymous D2 checks. Only the documented pilot receives browser traffic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { findBrowserExecutable } from './user-journeys/_harness.mjs';

const origin = 'https://z-operator-pilot-c9bh.onrender.com';
const browser = await chromium.launch({ executablePath: findBrowserExecutable(), headless: true });
try {
  const result = { origin, at: new Date().toISOString(), sessions: [] };
  for (const width of [1366, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 840 }, serviceWorkers: 'block' });
    await ctx.route('**/*', (route) => {
      const req = route.request();
      return new URL(req.url()).origin === origin && req.method() === 'GET' ? route.continue() : route.abort();
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.name));
    const wakeStarted = Date.now();
    const wakeStatuses = [];
    let ready = await ctx.request.get(origin + '/api/v1/health/ready', { timeout: 60000, maxRedirects: 0 });
    wakeStatuses.push(ready.status());
    while ((ready.status() === 502 || ready.status() === 503) && Date.now() - wakeStarted < 120000) {
      await new Promise((r) => setTimeout(r, 4000));
      ready = await ctx.request.get(origin + '/api/v1/health/ready', { timeout: 60000, maxRedirects: 0 });
      wakeStatuses.push(ready.status());
    }
    const wakeMs = Date.now() - wakeStarted;
    assert.equal(ready.status(), 200);
    const {ok, dependencies} = await ready.json();
    assert.equal(ok, true);
    assert.equal(dependencies.postgres, 'ready');
    const started = Date.now();
    const response = await page.goto(origin + '/auth/login');
    assert.equal(response.status(), 200);
    await page.getByRole('button', {name: 'Sign in', exact: true}).waitFor();
    const loginMs = Date.now() - started;
    const session = await page.evaluate(async () => {
      const r = await fetch('/api/v1/auth/session', {credentials: 'include'});
      return { status: r.status, cache: r.headers.get('cache-control') };
    });
    assert.equal(session.status, 401);
    assert.match(session.cache || '', /no-store/i);
    const report = {
      width, wakeMs, wakeStatuses, loginMs, session, postgres: dependencies.postgres,
      embeddedWorker: dependencies.embedded_worker ?? 'unreported',
      emailPrefilled: Boolean(await page.locator('input[type=email]').first().inputValue()),
      previewToolbar: await page.locator('[data-testid=dev-preview-toolbar]').count(),
      overflow: await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      pages: [],
    };
    for (const path of ['/auth/register', '/auth/recovery', '/schedules']) {
      const nav = await page.goto(origin + path);
      assert.equal(nav.status(), 200);
      if (path === '/auth/recovery') {
        await page.getByLabel(/^Recovery code/i).waitFor();
      } else {
        await page.locator('input[type=email]').first().waitFor();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      const dest = new URL(page.url()).pathname;
      report.pages.push([path, dest]);
      assert.equal(dest, path === '/schedules' ? '/auth/login' : path === '/auth/recovery' ? '/auth/reset' : path);
    }
    report.pageErrors = errors;
    result.sessions.push(report);
    console.log(JSON.stringify(report));
    await ctx.close();
  }
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n', {flag:'wx'});
  assert(result.sessions.every(r => !r.overflow && !r.previewToolbar && !r.emailPrefilled && !r.pageErrors.length));
} finally {
  await browser.close();
}
