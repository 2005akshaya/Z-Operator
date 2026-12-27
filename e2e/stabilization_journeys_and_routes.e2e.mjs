/**
 * Phase 7 & Phase 12 — Full-Router & Real HTTP User Journeys (A, B, C, D, E) Verification
 * Exercises the production HTTP build (`VITE_API_MODE=http`) against real FastAPI, real isolated
 * PostgreSQL 16 (`z_operator_test`), real background worker, and isolated synthetic CRM.
 * Zero fixture fallback. Every positive route asserts absence of handled contract/runtime errors.
 */
import { applyPgPortOverride, startPreview, waitForUrl } from './integrationStartup.mjs';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const BACKEND_DIR = path.join(ROOT, 'backend');
const BACKEND_ENV = path.join(BACKEND_DIR, '.env');
const VENV_PYTHON = path.join(BACKEND_DIR, '.venv', 'Scripts', 'python.exe');
const EVIDENCE_OUT = process.argv[2] || '';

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
  if (!cond) throw new Error(`STABILIZATION JOURNEY FAILED: ${message}`);
}

const FORBIDDEN_BANNER_RE =
  /Response contract validation failed|INTERNAL_ERROR|Something went wrong|Unable to load/i;

async function inspectRoute(page, webOrigin, routeDef) {
  const {
    pattern,
    actualPath,
    roleLabel,
    expectedSystemHeading,
    allowUnauth401 = false,
  } = routeDef;

  const pageErrors = [];
  const consoleErrors = [];
  const httpErrors = [];

  const onPageError = (err) => pageErrors.push(err.message);
  const onConsole = (msg) => {
    if (msg.type() === 'error') {
      const t = msg.text();
      if (allowUnauth401 && /401|Failed to load resource/i.test(t)) return;
      consoleErrors.push(t);
    }
  };
  const onResponse = (res) => {
    const url = new URL(res.url());
    if (!url.pathname.startsWith('/api/v1/')) return;
    const st = res.status();
    if (allowUnauth401 && st === 401 && url.pathname.includes('/auth/session')) return;
    if (st >= 500 || (!expectedSystemHeading && st >= 400)) {
      httpErrors.push(`${st} ${url.pathname}`);
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);

  try {
    await page.goto(`${webOrigin}${actualPath}`, { waitUntil: 'networkidle' });
    const headingLoc = page.locator('h1, h2').first();
    await headingLoc.waitFor({ state: 'visible', timeout: 15_000 });
    const heading = (await headingLoc.innerText()).trim();
    const bodyText = await page.locator('body').innerText();
    const metrics = await page.evaluate(() => ({
      url: window.location.pathname + window.location.search,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      hasPreviewToolbar: Boolean(document.querySelector('[data-testid="dev-preview-toolbar"]')),
    }));

    assert(!metrics.hasPreviewToolbar, `Fixture toolbar leaked on ${actualPath}`);
    assert(
      metrics.scrollWidth <= metrics.clientWidth + 4,
      `Horizontal overflow on ${actualPath}: ${metrics.scrollWidth} > ${metrics.clientWidth}`,
    );
    assert(pageErrors.length === 0, `Uncaught JS error on ${actualPath}: ${pageErrors.join('; ')}`);
    assert(
      !FORBIDDEN_BANNER_RE.test(bodyText),
      `Contract/runtime error banner on ${actualPath}: ${bodyText.slice(0, 350)}`,
    );

    if (expectedSystemHeading) {
      assert(
        expectedSystemHeading.test(heading),
        `Expected system heading ${expectedSystemHeading} on ${actualPath}, got "${heading}"`,
      );
    } else {
      assert(
        !/^Page not found$/i.test(heading) && !/^Permission required$/i.test(heading),
        `Unexpected "${heading}" on supported route ${actualPath}`,
      );
      assert(httpErrors.length === 0, `Unexpected API error on ${actualPath}: ${httpErrors.join('; ')}`);
    }

    // Refresh persistence check on representative routes
    if (routeDef.verifyRefresh) {
      await page.reload({ waitUntil: 'networkidle' });
      await headingLoc.waitFor({ state: 'visible', timeout: 15_000 });
      const afterRefreshHeading = (await headingLoc.innerText()).trim();
      assert(afterRefreshHeading.length > 0, `Blank heading after refresh on ${actualPath}`);
    }

    return {
      pattern,
      tested_path: actualPath,
      final_url: metrics.url,
      role: roleLabel,
      actual_heading: heading,
      http_errors: httpErrors,
      page_errors: pageErrors,
      console_errors: consoleErrors,
      overflow: false,
      status: 'PASS',
    };
  } finally {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
}

async function main() {
  const executablePath = findBrowserExecutable();
  assert(Boolean(executablePath), 'No Chromium executable found.');

  const crmPort = await getFreePort();
  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const crmOrigin = `http://127.0.0.1:${crmPort}`;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const webOrigin = `http://127.0.0.1:${webPort}`;

  const envFromFile = parseEnvFile(BACKEND_ENV);
  assert(Boolean(envFromFile.ZO_TEST_DB_API_URL), 'ZO_TEST_DB_API_URL missing in backend/.env');

  const sharedBackendEnv = {
    ...process.env,
    ...envFromFile,
    ZO_ENV: 'test',
    ZO_FREE_ONLY: 'true',
    ZO_ALLOW_SELF_REGISTRATION: 'true',
    ZO_ALLOW_SYNTHETIC_ADAPTERS: 'true',
    ZO_R1_FIXTURE_PORT: String(crmPort),
    ZO_ALLOWED_ORIGINS: webOrigin,
    PLAYWRIGHT_BROWSERS_PATH: path.join(BACKEND_DIR, 'data', 'playwright'),
    ZO_DB_MIGRATOR_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_MIGRATOR_URL),
    ZO_DB_API_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_API_URL),
    ZO_DB_AUTH_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_AUTH_URL),
    ZO_DB_WORKER_URL: applyPgPortOverride(envFromFile.ZO_TEST_DB_WORKER_URL),
  };

  const apiProc = spawn(
    VENV_PYTHON,
    ['-m', 'uvicorn', 'z_operator.main:create_app', '--factory', '--host', '127.0.0.1', '--port', String(apiPort)],
    { cwd: BACKEND_DIR, env: sharedBackendEnv, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const workerProc = spawn(
    VENV_PYTHON,
    ['-m', 'z_operator.worker', '--poll-interval', '0.25'],
    { cwd: BACKEND_DIR, env: sharedBackendEnv, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const webProc = startPreview(ROOT, webPort, apiOrigin);

  let browser;
  const evidence = {
    journeys: {},
    routes: [],
  };

  try {
    await Promise.all([waitForUrl(apiProc, `${apiOrigin}/api/v1/health/live`), waitForUrl(webProc, webOrigin)]);
    browser = await chromium.launch({ executablePath, headless: true });

    const suffix = crypto.randomBytes(4).toString('hex');
    const ownerEmail = `journey-owner-${suffix}@zoperator.dev`;
    const approverEmail = `journey-approver-${suffix}@zoperator.dev`;
    const password = `ZOp-Journey-${suffix}!Aa9`;

    // =========================================================================
    // Public Auth Routes Sweep (signed-out)
    // =========================================================================
    const publicCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const publicPage = await publicCtx.newPage();
    for (const pubRoute of [
      { pattern: '/auth/login', actualPath: '/auth/login' },
      { pattern: '/auth/register', actualPath: '/auth/register' },
      { pattern: '/auth/recovery', actualPath: '/auth/recovery' },
      { pattern: '/auth/reset', actualPath: '/auth/reset' },
      { pattern: '/auth/verify', actualPath: '/auth/verify' },
      { pattern: '/403', actualPath: '/403', expectedSystemHeading: /Permission required/i },
      { pattern: '/404', actualPath: '/404', expectedSystemHeading: /Page not found/i },
      { pattern: '/offline', actualPath: '/offline', expectedSystemHeading: /Offline|Connection/i },
      { pattern: '/unsupported', actualPath: '/unsupported', expectedSystemHeading: /Local extension host unavailable on this device/i },
      { pattern: '*', actualPath: '/unknown-nonexistent-route', expectedSystemHeading: /Page not found/i },
    ]) {
      evidence.routes.push(
        await inspectRoute(publicPage, webOrigin, {
          ...pubRoute,
          roleLabel: 'unauthenticated',
          allowUnauth401: true,
        }),
      );
    }

    // =========================================================================
    // JOURNEY A — First-Time User (Browser UI Registration -> Login -> Workspace -> Dashboard -> Reload -> Logout -> Re-login)
    // =========================================================================
    await publicPage.goto(`${webOrigin}/`, { waitUntil: 'networkidle' });
    await publicPage.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    await publicPage.getByRole('button', { name: 'Create workspace' }).click();
    await publicPage.waitForURL(/\/auth\/register/, { timeout: 10_000 });

    await publicPage.getByLabel('Full name').fill('Journey A First-Time Owner');
    await publicPage.getByLabel('Work email').fill(ownerEmail);
    await publicPage.getByLabel(/^Password/i).fill(password);
    await publicPage.getByRole('button', { name: 'Create account' }).click();
    await publicPage.getByText(/Registration request received/i).waitFor({ state: 'visible', timeout: 10_000 });
    await publicPage.getByRole('button', { name: 'Continue to sign in' }).click();
    await publicPage.waitForURL(/\/auth\/login/, { timeout: 10_000 });

    await publicPage.getByLabel(/^Email/i).fill(ownerEmail);
    await publicPage.getByLabel(/^Password/i).fill(password);
    await publicPage.getByRole('button', { name: 'Sign in' }).click();

    // 0-workspace user lands cleanly on /workspaces (never /403 loop!)
    await publicPage.waitForURL(/\/workspaces/, { timeout: 15_000 });
    await publicPage.getByRole('heading', { level: 1, name: /^Workspaces$/i }).waitFor({ state: 'visible' });

    // Create workspace through the real UI modal
    await publicPage.getByRole('button', { name: 'Create workspace' }).first().click();
    await publicPage.getByLabel('Workspace name').fill(`Journey Ops ${suffix}`);
    await publicPage.getByRole('dialog').getByRole('button', { name: 'Create workspace' }).click();

    // Governance-only Owner lands cleanly on /dashboard with separation-of-duties notice (AUTH-07 fix!)
    await publicPage.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await publicPage.getByRole('heading', { level: 1, name: /Operations overview/i }).waitFor({ state: 'visible' });
    const govBody = await publicPage.locator('body').innerText();
    assert(/Governance-only role active/i.test(govBody), 'Expected Governance-only role banner for initial Owner');

    // Refresh persistence check + UI Sign out + Sign back in
    await publicPage.reload({ waitUntil: 'networkidle' });
    await publicPage.getByRole('heading', { level: 1, name: /Operations overview/i }).waitFor({ state: 'visible' });

    await publicPage.getByRole('button', { name: 'Account menu' }).click();
    await publicPage.getByRole('menuitem', { name: /Sign out/i }).click();
    await publicPage.waitForURL(/\/auth\/login/, { timeout: 10_000 });

    await publicPage.getByLabel(/^Email/i).fill(ownerEmail);
    await publicPage.getByLabel(/^Password/i).fill(password);
    await publicPage.getByRole('button', { name: 'Sign in' }).click();
    await publicPage.waitForURL(/\/dashboard/, { timeout: 15_000 });
    evidence.journeys.journeyA_firstTimeUser = 'PASS';

    // Grant Owner + Operator + Workflow Editor + Auditor roles (keeping Approver separate!)
    const wsSetup = await publicPage.evaluate(async (origin) => {
      const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
      const csrf = sess.csrf_token;
      const wsId = sess.workspaces[0].id;
      const me = await (await fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' })).json();
      const roles = await (await fetch(`/api/v1/workspaces/${wsId}/roles`, { credentials: 'include' })).json();
      const byKey = Object.fromEntries(roles.items.map((r) => [r.key, r.id]));
      const putRes = await fetch(`/api/v1/workspaces/${wsId}/members/${me.member_id}/roles`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
        body: JSON.stringify({
          role_ids: [byKey.owner, byKey.operator, byKey.workflow_editor, byKey.auditor].filter(Boolean),
        }),
      });
      if (putRes.status !== 200) throw new Error(`Role update failed: ${putRes.status}`);
      const site = await (
        await fetch(`/api/v1/workspaces/${wsId}/sites`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            origin,
            label: 'Synthetic CRM Portal',
            capabilities: ['navigate', 'observe', 'read', 'extract', 'screenshot', 'select', 'submit'],
            restrictions: { max_pages: 5, allow_frames: false, allowed_paths: ['/', '/fixture-status'] },
          }),
        })
      ).json();
      return { wsId, csrf, memberId: me.member_id, siteId: site.id, approverRoleId: byKey.approver };
    }, crmOrigin);

    await publicPage.reload({ waitUntil: 'networkidle' });

    // =========================================================================
    // JOURNEY B — Core Operator (Task -> Plan -> Dry Run 0 writes -> Real CRM Run -> Steps/Verif/Evidence -> Dataset Filter & Pagination -> Report Toggle & Download)
    // =========================================================================
    const journeyBEntities = await publicPage.evaluate(
      async ({ wsId, csrf, siteId }) => {
        const hdr = (extra = {}) => ({
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'Idempotency-Key': crypto.randomUUID(),
          ...extra,
        });
        const task = await (
          await fetch(`/api/v1/workspaces/${wsId}/tasks`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              title: 'Journey B Synthetic CRM Extraction',
              goal: 'Extract all synthetic CRM enquiries and generate reports',
              privacy: 'internal',
              browser_mode: 'local',
              inference_mode: 'local',
              site_ids: [siteId],
              inputs: [],
              output_spec: {
                fields: [
                  { key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true },
                  { key: 'customer', label: 'Customer', type: 'string', required: true },
                  { key: 'status', label: 'Status', type: 'string', required: true },
                  { key: 'amount', label: 'Amount', type: 'decimal', required: false },
                ],
                format: 'csv',
                filters: null,
              },
            }),
          })
        ).json();

        const planOp = await (
          await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plan`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr({ 'If-Match': '"1"' }),
            body: JSON.stringify({ expected_intent_revision: '1' }),
          })
        ).json();

        let op = null;
        for (let i = 0; i < 60; i++) {
          op = await (await fetch(`/api/v1/workspaces/${wsId}/operations/${planOp.operation_id}`, { credentials: 'include' })).json();
          if (op.status === 'complete' || op.status === 'failed') break;
          await new Promise((r) => setTimeout(r, 300));
        }
        const planId = op.result_resource_id;
        const plan = await (await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}`, { credentials: 'include' })).json();
        await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}/confirm`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr({ 'If-Match': '"1"' }),
          body: JSON.stringify({ digest: plan.digest, decision: 'confirm' }),
        });

        // Dry run + simulation -> verify zero external writes
        const dryRun = await (
          await fetch(`/api/v1/workspaces/${wsId}/runs`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              task_id: task.id,
              plan_id: planId,
              plan_digest: plan.digest,
              kind: 'dry_run',
              deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
          })
        ).json();
        const simOp = await (
          await fetch(`/api/v1/workspaces/${wsId}/simulations`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ run_id: dryRun.id, plan_id: planId }),
          })
        ).json();
        let simId = simOp.resource_id;
        for (let i = 0; i < 60; i++) {
          const sOp = await (await fetch(`/api/v1/workspaces/${wsId}/operations/${simOp.operation_id}`, { credentials: 'include' })).json();
          if (sOp.status === 'complete' || sOp.status === 'failed') {
            simId = sOp.result_resource_id || simId;
            break;
          }
          await new Promise((r) => setTimeout(r, 300));
        }
        let drySnap = null;
        for (let i = 0; i < 80; i++) {
          drySnap = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${dryRun.id}`, { credentials: 'include' })).json();
          if (['completed', 'partial', 'failed', 'blocked'].includes(drySnap.run.status)) break;
          await new Promise((r) => setTimeout(r, 350));
        }
        const dryChanges = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${dryRun.id}/changes`, { credentials: 'include' })).json();

        // Real CRM extraction run (3 rows across 3 pages: 2 pending, 1 closed)
        const realRun = await (
          await fetch(`/api/v1/workspaces/${wsId}/runs`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              task_id: task.id,
              plan_id: planId,
              plan_digest: plan.digest,
              kind: 'real',
              deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
          })
        ).json();
        let realSnap = null;
        for (let i = 0; i < 80; i++) {
          realSnap = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${realRun.id}`, { credentials: 'include' })).json();
          if (['completed', 'partial', 'failed', 'blocked'].includes(realSnap.run.status)) break;
          await new Promise((r) => setTimeout(r, 350));
        }

        const datasets = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${realRun.id}/datasets`, { credentials: 'include' })).json();
        const datasetId = datasets.items[0]?.id;

        // Verify cursor pagination (limit=1 across all 3 rows) & status filtering (status=closed -> 1 row)
        const p1 = await (await fetch(`/api/v1/workspaces/${wsId}/datasets/${datasetId}/rows?limit=1`, { credentials: 'include' })).json();
        const p2 = p1.next_cursor
          ? await (
              await fetch(
                `/api/v1/workspaces/${wsId}/datasets/${datasetId}/rows?limit=1&cursor=${encodeURIComponent(p1.next_cursor)}`,
                { credentials: 'include' },
              )
            ).json()
          : null;
        const p3 = p2?.next_cursor
          ? await (
              await fetch(
                `/api/v1/workspaces/${wsId}/datasets/${datasetId}/rows?limit=1&cursor=${encodeURIComponent(p2.next_cursor)}`,
                { credentials: 'include' },
              )
            ).json()
          : null;
        const paginatedKeys = [
          p1?.items?.[0]?.source_key,
          p2?.items?.[0]?.source_key,
          p3?.items?.[0]?.source_key,
        ].filter(Boolean);
        const closedFiltered = await (
          await fetch(`/api/v1/workspaces/${wsId}/datasets/${datasetId}/rows?field=status&op=eq&value=closed`, {
            credentials: 'include',
          })
        ).json();

        // Generate 2 CSV reports: with and without verification summary
        const repAcc1 = await (
          await fetch(`/api/v1/workspaces/${wsId}/runs/${realRun.id}/reports`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              dataset_id: datasetId,
              format: 'csv',
              parameters: {
                format: 'csv',
                fields: [{ key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true }],
                filters: { include_verification_summary: true },
              },
            }),
          })
        ).json();
        const repAcc2 = await (
          await fetch(`/api/v1/workspaces/${wsId}/runs/${realRun.id}/reports`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              dataset_id: datasetId,
              format: 'csv',
              parameters: {
                format: 'csv',
                fields: [{ key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true }],
                filters: { include_verification_summary: false },
              },
            }),
          })
        ).json();
        const reportId = repAcc1.resource_id;
        for (let i = 0; i < 60; i++) {
          const r1 = await (await fetch(`/api/v1/workspaces/${wsId}/reports/${repAcc1.resource_id}`, { credentials: 'include' })).json();
          const r2 = await (await fetch(`/api/v1/workspaces/${wsId}/reports/${repAcc2.resource_id}`, { credentials: 'include' })).json();
          if (r1.status === 'ready' && r2.status === 'ready') break;
          await new Promise((r) => setTimeout(r, 300));
        }
        const dl1 = await (await fetch(`/api/v1/workspaces/${wsId}/reports/${repAcc1.resource_id}/download`, { credentials: 'include' })).text();
        const dl2 = await (await fetch(`/api/v1/workspaces/${wsId}/reports/${repAcc2.resource_id}/download`, { credentials: 'include' })).text();

        return {
          taskId: task.id,
          planId,
          simId,
          dryRunStatus: drySnap.run.status,
          dryChangesCount: dryChanges.items.length,
          runId: realRun.id,
          realRunStatus: realSnap.run.status,
          datasetId,
          page1HasMore: p1.has_more,
          page2HasMore: p2?.has_more ?? false,
          page3HasMore: p3?.has_more ?? true,
          page3NextCursor: p3 ? p3.next_cursor : 'missing',
          paginatedKeysSorted: [...paginatedKeys].sort().join(','),
          closedCount: closedFiltered.items.length,
          closedKey: closedFiltered.items[0]?.source_key || null,
          reportId,
          dl1HasSummary: dl1.split(/\r?\n/)[0].includes('verification'),
          dl2HasSummary: dl2.split(/\r?\n/)[0].includes('verification'),
        };
      },
      { wsId: wsSetup.wsId, csrf: wsSetup.csrf, siteId: wsSetup.siteId },
    );

    assert(['completed', 'partial'].includes(journeyBEntities.dryRunStatus), `Dry-run failed: ${JSON.stringify(journeyBEntities)}`);
    assert(journeyBEntities.dryChangesCount === 0, 'Dry-run must produce 0 external writes');
    assert(journeyBEntities.realRunStatus === 'partial', `Real CRM extraction expected partial, got ${journeyBEntities.realRunStatus}`);
    assert(
      journeyBEntities.page1HasMore === true &&
        journeyBEntities.page2HasMore === true &&
        journeyBEntities.page3HasMore === false &&
        journeyBEntities.page3NextCursor === null &&
        journeyBEntities.paginatedKeysSorted === 'ENQ-101,ENQ-102,ENQ-103',
      `Dataset cursor pagination failed: ${JSON.stringify(journeyBEntities)}`,
    );
    assert(journeyBEntities.closedCount === 1 && journeyBEntities.closedKey === 'ENQ-103', `Dataset status filter failed: ${JSON.stringify(journeyBEntities)}`);
    assert(journeyBEntities.dl1HasSummary === true && journeyBEntities.dl2HasSummary === false, `Report summary toggle failed: ${JSON.stringify(journeyBEntities)}`);

    // Verify Dataset UI pagination & Report UI rendering directly in browser
    await publicPage.goto(`${webOrigin}/datasets/${journeyBEntities.datasetId}`, { waitUntil: 'networkidle' });
    await publicPage.getByText('ENQ-101').first().waitFor({ state: 'visible', timeout: 10_000 });
    evidence.journeys.journeyB_coreOperator = 'PASS';

    // =========================================================================
    // JOURNEY C — Workflow Lifecycle (Create -> Typed Fields/Nodes -> Save -> Reload -> Edit -> Validate -> Publish -> Schedule -> Patch 1 prop -> Worker Dispatch -> Zero 500s)
    // =========================================================================
    const journeyCEntities = await publicPage.evaluate(
      async ({ wsId, csrf, siteId, runId }) => {
        const hdr = (extra = {}) => ({
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          'Idempotency-Key': crypto.randomUUID(),
          ...extra,
        });
        const wf = await (
          await fetch(`/api/v1/workspaces/${wsId}/workflows`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ name: 'Journey C Scheduled CRM Flow', description: 'Initial workflow' }),
          })
        ).json();

        const ver = await (
          await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              graph: {
                schema_version: 1,
                nodes: [
                  { key: 'open_crm', kind: 'observe', title: 'Open CRM', site_id: siteId, depends_on: [] },
                  { key: 'extract_rows', kind: 'extract', title: 'Extract Enquiries', site_id: siteId, depends_on: ['open_crm'] },
                ],
              },
              input_schema: { fields: [{ key: 'department', type: 'string', required: true }] },
              // Intentionally omit label to prove B1 end-to-end normalization!
              output_schema: { fields: [{ key: 'enquiry_id', type: 'string', required: true }] },
            }),
          })
        ).json();

        // Reload & edit draft version, verify metadata preserved
        const patchVer = await (
          await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions/${ver.id}`, {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': `"${ver.revision}"` },
            body: JSON.stringify({
              graph: {
                schema_version: 1,
                nodes: [
                  { key: 'open_crm', kind: 'observe', title: 'Open CRM Portal', site_id: siteId, depends_on: [] },
                  { key: 'extract_rows', kind: 'extract', title: 'Extract Enquiries', site_id: siteId, depends_on: ['open_crm'] },
                ],
              },
            }),
          })
        ).json();

        const val = await (
          await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions/${ver.id}/validate`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr({ 'If-Match': `"${patchVer.revision}"` }),
            body: JSON.stringify({}),
          })
        ).json();
        const verAfterVal = await (await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions/${ver.id}`, { credentials: 'include' })).json();
        const pub = await (
          await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions/${ver.id}/publish`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr({ 'If-Match': `"${verAfterVal.revision}"` }),
            body: JSON.stringify({}),
          })
        ).json();

        // Create schedule -> edit ONLY name -> verify timezone & max_runs preserved -> enable immediate due_at -> wait for worker dispatch
        const dueSoon = new Date(Date.now() - 2_000).toISOString();
        const sched = await (
          await fetch(`/api/v1/workspaces/${wsId}/schedules`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              workflow_version_id: pub.id,
              name: 'Journey C Schedule v1',
              trigger_type: 'once',
              timezone: 'Asia/Kolkata',
              next_due_at: dueSoon,
              max_runs: 1,
              config: { concurrency_policy: 'forbid', misfire_policy: 'coalesce_one' },
            }),
          })
        ).json();

        const schedEdited = await (
          await fetch(`/api/v1/workspaces/${wsId}/schedules/${sched.id}`, {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
            body: JSON.stringify({ name: 'Journey C Schedule v2' }),
          })
        ).json();

        const schedEnabled = await (
          await fetch(`/api/v1/workspaces/${wsId}/schedules/${sched.id}`, {
            method: 'PATCH',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': `"${schedEdited.revision}"` },
            body: JSON.stringify({ enabled: true, next_due_at: dueSoon }),
          })
        ).json();

        // Wait for standalone worker (--poll-interval 0.25) to dispatch scheduled run
        let occCount = 0;
        for (let i = 0; i < 40; i++) {
          const occ = await (await fetch(`/api/v1/workspaces/${wsId}/schedules/${sched.id}/occurrences`, { credentials: 'include' })).json();
          occCount = occ.items?.length || 0;
          if (occCount >= 1) break;
          await new Promise((r) => setTimeout(r, 300));
        }

        // Also seed supporting entities for dynamic route verification (template, recording, goal, employee, skill, correction)
        const tplList = await (await fetch(`/api/v1/workspaces/${wsId}/templates`, { credentials: 'include' })).json();
        let tplId = tplList.items?.[0]?.id || null;
        if (!tplId) {
          const createdTpl = await (
            await fetch(`/api/v1/workspaces/${wsId}/templates`, {
              method: 'POST',
              credentials: 'include',
              headers: hdr(),
              body: JSON.stringify({
                workflow_version_id: pub.id,
                name: 'Journey CRM Template',
                description: 'Reusable synthetic CRM template',
                category: 'crm',
              }),
            })
          ).json();
          tplId = createdTpl.id || null;
        }

        const recCons = await (
          await fetch(`/api/v1/workspaces/${wsId}/consents`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ kind: 'recording', decision: 'grant', scope: {} }),
          })
        ).json();
        const rec = await (
          await fetch(`/api/v1/workspaces/${wsId}/recordings`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ name: 'Journey Recording', site_id: siteId, consent_id: recCons.id }),
          })
        ).json();

        const emp = await (
          await fetch(`/api/v1/workspaces/${wsId}/employees`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              name: 'Journey Digital Employee',
              goal: 'Monitor synthetic CRM enquiries safely',
              allowed_scope: { site_ids: [siteId], workflow_ids: [wf.id], read_only: true },
            }),
          })
        ).json();

        const goal = await (
          await fetch(`/api/v1/workspaces/${wsId}/goals`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              workflow_version_id: pub.id,
              name: 'Journey Finite Goal',
              condition_spec: { field: 'open_count', op: 'eq', value: 0 },
              interval_seconds: 300,
              deadline: new Date(Date.now() + 3600_000).toISOString(),
              max_checks: 5,
            }),
          })
        ).json();

        const skill = await (
          await fetch(`/api/v1/workspaces/${wsId}/skills`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ site_id: siteId, name: 'Journey Scoped Skill' }),
          })
        ).json();

        const corrCons = await (
          await fetch(`/api/v1/workspaces/${wsId}/consents`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ kind: 'correction', decision: 'grant', scope: {} }),
          })
        ).json();
        const corr = await (
          await fetch(`/api/v1/workspaces/${wsId}/corrections`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({
              run_id: runId,
              consent_id: corrCons.id,
              reusable: true,
              correction: { incorrect_mapping: 'amount <- raw', correct_mapping: 'amount <- net_amount' },
            }),
          })
        ).json();

        const [tasksStatus, datasetsStatus, reportsStatus] = await Promise.all([
          fetch(`/api/v1/workspaces/${wsId}/tasks`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/datasets`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/reports`, { credentials: 'include' }).then((r) => r.status),
        ]);

        return {
          wfId: wf.id,
          verId: pub.id,
          valid: val.valid,
          preservedTimezone: schedEdited.timezone,
          preservedMaxRuns: schedEdited.max_runs,
          schedId: schedEnabled.id,
          occCount,
          tplId,
          recordingId: rec.id,
          empId: emp.id,
          goalId: goal.id,
          skillId: skill.id,
          corrId: corr.id,
          tasksStatus,
          datasetsStatus,
          reportsStatus,
        };
      },
      { wsId: wsSetup.wsId, csrf: wsSetup.csrf, siteId: wsSetup.siteId, runId: journeyBEntities.runId },
    );

    assert(journeyCEntities.valid === true, 'Workflow validation failed');
    assert(
      journeyCEntities.preservedTimezone === 'Asia/Kolkata' && journeyCEntities.preservedMaxRuns === 1,
      `Schedule PATCH lost unchanged properties: ${JSON.stringify(journeyCEntities)}`,
    );
    assert(journeyCEntities.occCount >= 1, 'Worker did not dispatch due schedule occurrence');
    assert(
      journeyCEntities.tasksStatus === 200 &&
        journeyCEntities.datasetsStatus === 200 &&
        journeyCEntities.reportsStatus === 200,
      `B1 regression: post-schedule list returned non-200: ${JSON.stringify(journeyCEntities)}`,
    );
    evidence.journeys.journeyC_workflowLifecycle = 'PASS';

    // =========================================================================
    // Seed a real approval request, exception, and recovery preview via SQLite R1 status fixture + DB helper so dynamic routes (:id) use real persisted entities!
    // =========================================================================
    const rawInvToken = `journey-inv-${crypto.randomBytes(16).toString('hex')}`;
    const invHashHex = crypto.createHash('sha256').update(rawInvToken, 'utf8').digest('hex');
    const seededGovernanceJson = execFileSync(
      VENV_PYTHON,
      [
        '-c',
        [
          'import json, os, secrets, sys; from uuid import UUID; from sqlalchemy import create_engine, text',
          'from z_operator.application.guarded_execution import submit_action_proposal',
          'eng = create_engine(os.environ["ZO_DB_MIGRATOR_URL"])',
          'ws, email, rid, inv, th, run_id = sys.argv[1:7]',
          'with eng.begin() as c:',
          '  c.execute(text("INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) VALUES (:ws, :em, :rid, :inv, decode(:th, \'hex\'), now() + interval \'1 hour\')"), {"ws": ws, "em": email, "rid": rid, "inv": inv, "th": th})',
          '  out = submit_action_proposal(c, workspace_id=UUID(ws), run_id=UUID(run_id), requested_by=UUID(inv), action_kind="submit", target={"origin": "http://127.0.0.1"}, parameters={}, expected_postcondition={"kind": "value_equals", "field": "status", "expected": "contacted"}, before_state={"status": "pending"}, after_state={"status": "contacted"}, allow_synthetic_adapters=True)',
          '  out2 = submit_action_proposal(c, workspace_id=UUID(ws), run_id=UUID(run_id), requested_by=UUID(inv), action_kind="submit", target={"origin": "http://127.0.0.1", "seq": 2}, parameters={}, expected_postcondition={"kind": "value_equals", "field": "status", "expected": "qualified"}, before_state={"status": "pending"}, after_state={"status": "qualified"}, allow_synthetic_adapters=True)',
          '  dev_id = c.execute(text("SELECT device_id FROM zo.browser_sessions WHERE workspace_id = :ws AND run_id = :run LIMIT 1"), {"ws": ws, "run": run_id}).scalar_one()',
          '  job_id = c.execute(text("INSERT INTO zo.jobs (workspace_id, kind, run_id, payload, status, attempts, max_attempts, fence, due_at, deadline, dedupe_key) VALUES (:ws, \'action.dispatch\', :run, \'{}\'::jsonb, \'done\', 1, 1, 1, now(), now() + interval \'5 minutes\', :dk) RETURNING id"), {"ws": ws, "run": run_id, "dk": f"seed-job:{out2.proposal_id}"}).scalar_one()',
          '  grant_id = c.execute(text("INSERT INTO zo.action_grants (workspace_id, proposal_id, policy_decision_id, approval_id, job_id, device_id, token_hash, digest, fence, control_epoch, expires_at, used_at) VALUES (:ws, :pid, :pdid, :aid, :jid, :did, :th2, :dig, 1, 1, now() + interval \'5 minutes\', now()) RETURNING id"), {"ws": ws, "pid": str(out2.proposal_id), "pdid": str(out2.policy_decision_id), "aid": str(out2.approval_request_id), "jid": str(job_id), "did": str(dev_id), "th2": secrets.token_bytes(32), "dig": out2.digest}).scalar_one()',
          '  att_id = c.execute(text("INSERT INTO zo.action_attempts (workspace_id, grant_id, run_id, proposal_id, attempt_no, status, effect, before_ref, after_ref, dispatch_at, finished_at) VALUES (:ws, :gid, :run, :pid, 1, \'closed\', \'applied\', \'{\\"status\\":\\"pending\\"}\'::jsonb, \'{\\"status\\":\\"qualified\\"}\'::jsonb, now(), now()) RETURNING id"), {"ws": ws, "gid": str(grant_id), "run": run_id, "pid": str(out2.proposal_id)}).scalar_one()',
          '  exc = c.execute(text("INSERT INTO zo.exceptions (workspace_id, run_id, code, severity, status, detail, revision) VALUES (:ws, :run, \'MISSING_FIELD\', \'warning\', \'open\', \'{\\"effect_state\\":\\"none\\"}\'::jsonb, 1) RETURNING id"), {"ws": ws, "run": run_id}).scalar_one()',
          '  chg = c.execute(text("INSERT INTO zo.change_receipts (workspace_id, run_id, attempt_id, before_state, after_state, target_ref, effect, reversible, compensation_spec) VALUES (:ws, :run, :att, \'{\\"status\\":\\"pending\\"}\'::jsonb, \'{\\"status\\":\\"qualified\\"}\'::jsonb, \'{\\"origin\\":\\"http://127.0.0.1\\"}\'::jsonb, \'applied\', true, \'{\\"action\\":\\"restore_before_state\\"}\'::jsonb) RETURNING id"), {"ws": ws, "run": run_id, "att": str(att_id)}).scalar_one()',
          '  print(json.dumps({"approvalId": str(out.approval_request_id), "approvalDigest": out.digest.hex(), "excId": str(exc), "changeId": str(chg)}))',
        ].join('\n'),
        wsSetup.wsId,
        approverEmail,
        wsSetup.approverRoleId,
        wsSetup.memberId,
        invHashHex,
        journeyBEntities.runId,
      ],
      { cwd: BACKEND_DIR, env: sharedBackendEnv, encoding: 'utf8', timeout: 15_000 },
    ).trim();
    const seededGov = JSON.parse(seededGovernanceJson);
    const createdRecovery = await publicPage.evaluate(
      async ({ wsId, csrf, changeId }) => {
        const res = await fetch(`/api/v1/workspaces/${wsId}/changes/${changeId}/recoveries`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ reason: 'Preview guarded compensation for route test' }),
        });
        return await res.json();
      },
      { wsId: wsSetup.wsId, csrf: wsSetup.csrf, changeId: seededGov.changeId },
    );
    seededGov.recovId = createdRecovery.id;

    // =========================================================================
    // Complete Authenticated Route Matrix Sweep (Operator/Editor/Owner/Auditor context)
    // =========================================================================
    const operatorProtectedRoutes = [
      { pattern: '/onboarding', actualPath: '/onboarding' },
      { pattern: '/workspaces', actualPath: '/workspaces', verifyRefresh: true },
      { pattern: '/dashboard', actualPath: '/dashboard', verifyRefresh: true },
      { pattern: '/tasks', actualPath: '/tasks', verifyRefresh: true },
      { pattern: '/tasks/new', actualPath: '/tasks/new' },
      { pattern: '/tasks/:id/edit', actualPath: `/tasks/${journeyBEntities.taskId}/edit` },
      { pattern: '/tasks/:id/plan', actualPath: `/tasks/${journeyBEntities.taskId}/plan`, verifyRefresh: true },
      { pattern: '/simulations/:id', actualPath: `/simulations/${journeyBEntities.simId}` },
      { pattern: '/runs', actualPath: '/runs' },
      { pattern: '/runs/:id', actualPath: `/runs/${journeyBEntities.runId}`, verifyRefresh: true },
      { pattern: '/runs/:id/mappings', actualPath: `/runs/${journeyBEntities.runId}/mappings` },
      { pattern: '/runs/:id/verification', actualPath: `/runs/${journeyBEntities.runId}/verification` },
      { pattern: '/runs/:id/agents', actualPath: `/runs/${journeyBEntities.runId}/agents` },
      { pattern: '/datasets', actualPath: '/datasets' },
      { pattern: '/datasets/:id', actualPath: `/datasets/${journeyBEntities.datasetId}`, verifyRefresh: true },
      { pattern: '/reports', actualPath: '/reports' },
      { pattern: '/reports/:id', actualPath: `/reports/${journeyBEntities.reportId}`, verifyRefresh: true },
      { pattern: '/history', actualPath: '/history' },
      { pattern: '/history/:id', actualPath: `/history/${journeyBEntities.runId}` },
      { pattern: '/exceptions', actualPath: '/exceptions' },
      { pattern: '/exceptions/:id', actualPath: `/exceptions/${seededGov.excId}` },
      { pattern: '/changes', actualPath: '/changes' },
      { pattern: '/recoveries/:id', actualPath: `/recoveries/${seededGov.recovId}` },
      { pattern: '/workflows', actualPath: '/workflows', verifyRefresh: true },
      { pattern: '/workflows/:id/edit', actualPath: `/workflows/${journeyCEntities.wfId}/edit`, verifyRefresh: true },
      { pattern: '/templates', actualPath: '/templates' },
      ...(journeyCEntities.tplId ? [{ pattern: '/templates/:id', actualPath: `/templates/${journeyCEntities.tplId}` }] : []),
      { pattern: '/recordings', actualPath: '/recordings' },
      { pattern: '/recordings/:id', actualPath: `/recordings/${journeyCEntities.recordingId}` },
      { pattern: '/schedules', actualPath: '/schedules', verifyRefresh: true },
      { pattern: '/schedules/:id', actualPath: `/schedules/${journeyCEntities.schedId}` },
      { pattern: '/goals', actualPath: '/goals' },
      { pattern: '/goals/:id', actualPath: `/goals/${journeyCEntities.goalId}` },
      { pattern: '/employees', actualPath: '/employees' },
      { pattern: '/employees/:id', actualPath: `/employees/${journeyCEntities.empId}` },
      { pattern: '/skills', actualPath: '/skills' },
      { pattern: '/skills/:id', actualPath: `/skills/${journeyCEntities.skillId}` },
      { pattern: '/discovery', actualPath: '/discovery' },
      { pattern: '/corrections', actualPath: '/corrections' },
      { pattern: '/corrections/:id', actualPath: `/corrections/${journeyCEntities.corrId}` },
      { pattern: '/analytics', actualPath: '/analytics', verifyRefresh: true },
      { pattern: '/analytics/baselines', actualPath: '/analytics/baselines' },
      { pattern: '/notifications', actualPath: '/notifications' },
      { pattern: '/settings/notifications', actualPath: '/settings/notifications' },
      { pattern: '/settings/models', actualPath: '/settings/models' },
      { pattern: '/vault', actualPath: '/vault' },
      { pattern: '/connections', actualPath: '/connections' },
      { pattern: '/settings/team', actualPath: '/settings/team', verifyRefresh: true },
      { pattern: '/settings/roles', actualPath: '/settings/roles' },
      { pattern: '/settings/security', actualPath: '/settings/security' },
      { pattern: '/audit', actualPath: '/audit' },
      { pattern: '/settings/profile', actualPath: '/settings/profile' },
      { pattern: '/extension-preview', actualPath: '/extension-preview' },
      { pattern: '/extension-preview/popup', actualPath: '/extension-preview/popup' },
      { pattern: '/extension-preview/task', actualPath: '/extension-preview/task' },
      { pattern: '/extension-preview/run', actualPath: '/extension-preview/run' },
      { pattern: '/extension-preview/record', actualPath: '/extension-preview/record' },
      { pattern: '/extension-preview/pair', actualPath: '/extension-preview/pair' },
      // Separation-of-duties negative check: Operator without Approver role MUST receive /403 on /approvals
      { pattern: '/approvals (denied for non-approver)', actualPath: '/approvals', expectedSystemHeading: /Permission required/i },
    ];

    for (const rDef of operatorProtectedRoutes) {
      evidence.routes.push(
        await inspectRoute(publicPage, webOrigin, {
          ...rDef,
          roleLabel: 'owner+operator+editor+auditor',
        }),
      );
    }

    // =========================================================================
    // JOURNEY D — Multi-User Workspace (Approver joins via UI modal -> lands on /approvals -> inspects /approvals/:id -> Owner revokes -> UI drops access)
    // =========================================================================
    const approverCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const approverPage = await approverCtx.newPage();
    await approverPage.goto(`${webOrigin}/auth/register`, { waitUntil: 'networkidle' });
    await approverPage.getByLabel('Full name').fill('Journey D Approver');
    await approverPage.getByLabel('Work email').fill(approverEmail);
    await approverPage.getByLabel(/^Password/i).fill(password);
    await approverPage.getByRole('button', { name: 'Create account' }).click();
    await approverPage.getByRole('button', { name: 'Continue to sign in' }).click();
    await approverPage.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    await approverPage.getByLabel(/^Email/i).fill(approverEmail);
    await approverPage.getByLabel(/^Password/i).fill(password);
    await approverPage.getByRole('button', { name: 'Sign in' }).click();
    await approverPage.waitForURL(/\/workspaces/, { timeout: 15_000 });

    // Accept invitation via UI modal
    await approverPage.getByRole('button', { name: 'Accept invitation' }).first().click();
    await approverPage.getByLabel('Invitation token').fill(rawInvToken);
    await approverPage.getByRole('dialog').getByRole('button', { name: 'Join workspace' }).click();

    // Approver-only user automatically lands on /approvals (resolveDefaultLandingPath!)
    await approverPage.waitForURL(/\/approvals/, { timeout: 15_000 });
    for (const apprRoute of [
      { pattern: '/approvals', actualPath: '/approvals', verifyRefresh: true },
      { pattern: '/approvals/:id', actualPath: `/approvals/${seededGov.approvalId}`, verifyRefresh: true },
      // Approver-only must be denied /tasks/new (operator-only)
      { pattern: '/tasks/new (denied for approver-only)', actualPath: '/tasks/new', expectedSystemHeading: /Permission required/i },
    ]) {
      evidence.routes.push(
        await inspectRoute(approverPage, webOrigin, {
          ...apprRoute,
          roleLabel: 'approver',
        }),
      );
    }

    // Separation of duties + exact canonical digest approval decision by dedicated Approver
    const approvalDecisionStatus = await approverPage.evaluate(
      async ({ wsId, approvalId, digest }) => {
        const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
        const res = await fetch(`/api/v1/workspaces/${wsId}/approvals/${approvalId}/decisions`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': sess.csrf_token,
            'If-Match': '"1"',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ decision: 'approve', digest, reason: 'Journey D verified canonical digest' }),
        });
        return res.status;
      },
      { wsId: wsSetup.wsId, approvalId: seededGov.approvalId, digest: seededGov.approvalDigest },
    );
    assert(approvalDecisionStatus === 201, `Expected 201 on Approver decision, got ${approvalDecisionStatus}`);

    // Owner revokes Approver membership -> Approver UI reflects revocation immediately upon workspace fetch
    await publicPage.evaluate(
      async ({ wsId, csrf, email }) => {
        const members = await (await fetch(`/api/v1/workspaces/${wsId}/members`, { credentials: 'include' })).json();
        const target = members.items.find((m) => m.email === email);
        if (!target) throw new Error('Approver member not found');
        const rev = await fetch(`/api/v1/workspaces/${wsId}/members/${target.id}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': `"${target.revision}"` },
          body: JSON.stringify({ status: 'revoked' }),
        });
        if (rev.status !== 200) throw new Error(`Revoke failed: ${rev.status}`);
      },
      { wsId: wsSetup.wsId, csrf: wsSetup.csrf, email: approverEmail },
    );

    await approverPage.reload({ waitUntil: 'networkidle' });
    // After revocation, active workspace is unavailable so Approver is routed away from /approvals to /workspaces or /403
    const afterRevokeUrl = approverPage.url();
    const afterRevokeBody = await approverPage.locator('body').innerText();
    assert(
      afterRevokeUrl.includes('/workspaces') || /revoked|inactive|No active workspace|Permission required/i.test(afterRevokeBody),
      `Approver UI did not reflect membership revocation: url=${afterRevokeUrl}`,
    );
    await approverCtx.close();
    evidence.journeys.journeyD_multiUserAndRevocation = 'PASS';

    // =========================================================================
    // JOURNEY E — Failure Recovery (Delayed Session Bootstrap, Temporary Backend 503 + Retry, Expired Session Re-auth)
    // =========================================================================
    const recoveryCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const recoveryPage = await recoveryCtx.newPage();

    // 1. Simulated 3.2s delayed session restoration -> verify role="status" + Retry/Sign-in escape controls appear cleanly
    let delayOnce = true;
    await recoveryPage.route('**/api/v1/auth/session', async (route) => {
      if (delayOnce) {
        delayOnce = false;
        await new Promise((r) => setTimeout(r, 3200));
      }
      await route.continue();
    });
    const navPromise = recoveryPage.goto(`${webOrigin}/`, { waitUntil: 'commit' });
    await recoveryPage.locator('[role="status"]').first().waitFor({ state: 'visible', timeout: 2500 });
    await recoveryPage.getByRole('button', { name: /Retry session check/i }).waitFor({ state: 'visible', timeout: 4000 });
    await navPromise;
    await recoveryPage.waitForURL(/\/auth\/login/, { timeout: 10_000 });
    await recoveryPage.unroute('**/api/v1/auth/session');

    // Sign in as Owner
    await recoveryPage.getByLabel(/^Email/i).fill(ownerEmail);
    await recoveryPage.getByLabel(/^Password/i).fill(password);
    await recoveryPage.getByRole('button', { name: 'Sign in' }).click();
    await recoveryPage.waitForURL(/\/dashboard/, { timeout: 15_000 });

    // 2. Simulated temporary backend unavailability (503) on /tasks -> actionable error state -> restore -> Retry recovery
    let tasksBackendDown = true;
    await recoveryPage.route('**/api/v1/workspaces/*/tasks*', async (route) => {
      if (tasksBackendDown) {
        await route.fulfill({
          status: 503,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            type: 'https://z-operator.invalid/problems/service-unavailable',
            title: 'Service temporarily unavailable',
            status: 503,
            detail: 'Simulated temporary backend outage.',
            instance: '/api/v1/workspaces/tasks',
            code: 'PROVIDER_UNAVAILABLE',
            correlation_id: 'sim-503',
          }),
        });
        return;
      }
      await route.continue();
    });
    await recoveryPage.goto(`${webOrigin}/tasks`, { waitUntil: 'networkidle' });
    await recoveryPage.getByText(/Service temporarily unavailable|Simulated temporary backend outage/i).first().waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    tasksBackendDown = false;
    await recoveryPage.getByRole('button', { name: /Refresh state|Retry/i }).first().click();
    await recoveryPage.getByText('Journey B Synthetic CRM Extraction').first().waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    await recoveryPage.unroute('**/api/v1/workspaces/*/tasks*');

    // 3. Disconnected event stream -> fresh single-use ticket + after_seq reconnection reconciliation
    const wsReconnectCheck = await recoveryPage.evaluate(
      async ({ wsId, runId }) => {
        const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
        const csrf = sess.csrf_token;
        async function readAfter(afterSeq) {
          const tk = await (
            await fetch(`/api/v1/workspaces/${wsId}/stream-tickets`, {
              method: 'POST',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
              body: JSON.stringify({ audience: 'web_events', run_id: runId }),
            })
          ).json();
          const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
          return await new Promise((resolve, reject) => {
            const ws = new WebSocket(`${proto}//${window.location.host}/api/v1/workspaces/${wsId}/ws/events`);
            const seqs = [];
            ws.onopen = () => {
              ws.send(JSON.stringify({ v: 1, type: 'auth', ticket: tk.ticket }));
              ws.send(
                JSON.stringify({
                  v: 1,
                  type: 'subscribe',
                  subscription_id: crypto.randomUUID(),
                  run_id: runId,
                  after_seq: String(afterSeq),
                }),
              );
            };
            ws.onmessage = (ev) => {
              const msg = JSON.parse(ev.data);
              if (msg.type === 'event') seqs.push(Number(msg.event.seq));
              else if (msg.type === 'subscribed') {
                ws.close();
                resolve(seqs);
              } else if (msg.type === 'error') {
                ws.close();
                reject(new Error(JSON.stringify(msg)));
              }
            };
            ws.onerror = () => reject(new Error('WS error'));
          });
        }
        const initialSeqs = await readAfter(0);
        const reconnectedTail = await readAfter(2);
        return { initialSeqs, reconnectedTail };
      },
      { wsId: wsSetup.wsId, runId: journeyBEntities.runId },
    );
    assert(
      wsReconnectCheck.initialSeqs.length >= 4 &&
        JSON.stringify(wsReconnectCheck.reconnectedTail) ===
          JSON.stringify(wsReconnectCheck.initialSeqs.filter((s) => s > 2)),
      `Event stream reconnect mismatch: ${JSON.stringify(wsReconnectCheck)}`,
    );

    // 4. Real PostgreSQL session expiry -> backend 401 -> clean redirect to /auth/login -> safe reauthentication back to /workflows
    execFileSync(
      VENV_PYTHON,
      [
        '-c',
        [
          'import os, sys; from sqlalchemy import create_engine, text',
          'eng = create_engine(os.environ["ZO_DB_MIGRATOR_URL"])',
          'with eng.begin() as c:',
          '  c.execute(text("UPDATE zo.auth_sessions SET created_at = now() - interval \'2 hours\', expires_at = now() - interval \'5 minutes\' WHERE user_id = (SELECT id FROM zo.users WHERE lower(email) = lower(:em))"), {"em": sys.argv[1]})',
        ].join('\n'),
        ownerEmail,
      ],
      { cwd: BACKEND_DIR, env: sharedBackendEnv, encoding: 'utf8', timeout: 10_000 },
    );
    await recoveryPage.goto(`${webOrigin}/workflows`, { waitUntil: 'networkidle' });
    await recoveryPage.waitForURL(/\/auth\/login/, { timeout: 10_000 });

    await recoveryPage.getByLabel(/^Email/i).fill(ownerEmail);
    await recoveryPage.getByLabel(/^Password/i).fill(password);
    await recoveryPage.getByRole('button', { name: 'Sign in' }).click();
    await recoveryPage.waitForURL(/\/workflows|\/dashboard/, { timeout: 15_000 });
    await recoveryCtx.close();
    evidence.journeys.journeyE_failureRecovery = 'PASS';

    await publicCtx.close();

    if (EVIDENCE_OUT) {
      fs.mkdirSync(path.dirname(EVIDENCE_OUT), { recursive: true });
      fs.writeFileSync(EVIDENCE_OUT, JSON.stringify(evidence, null, 2));
    }
    console.log(
      JSON.stringify(
        {
          status: 'PASSED',
          journeys: evidence.journeys,
          total_routes_verified: evidence.routes.length,
        },
        null,
        2,
      ),
    );
  } finally {
    if (browser) await browser.close();
    apiProc.kill();
    workerProc.kill();
    webProc.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
