/**
 * Phase 8 I2 — Core Operator Live Full-Stack Integration
 * Real React UI (VITE_API_MODE=http) -> Vite same-origin /api & WS proxy -> FastAPI + Standalone Worker + Playwright R1 -> PostgreSQL 16.8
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
  if (!cond) throw new Error(`I2 ASSERTION FAILED: ${message}`);
}

async function main() {
  const executablePath = findBrowserExecutable();
  assert(Boolean(executablePath), 'No Chromium/Chrome/Edge executable found.');

  const crmPort = await getFreePort();
  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const crmOrigin = `http://127.0.0.1:${crmPort}`;
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;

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
  const results = {};

  try {
    await Promise.all([waitForUrl(apiProc, `${apiOrigin}/api/v1/health/live`), waitForUrl(webProc, webOrigin)]);
    browser = await chromium.launch({ executablePath, headless: true });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const suffix = crypto.randomBytes(4).toString('hex');
    const email = `i2-op-${suffix}@zoperator.dev`;
    const password = `ZOp-I2-${suffix}!Aa9`;

    // 1. Register + live React sign-in + workspace + operator role + CRM site allowlist
    await page.goto(`${webOrigin}/auth/login`, { waitUntil: 'networkidle' });
    const reg = await page.evaluate(
      async ({ e, p }) => {
        const res = await fetch('/api/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: e, password: p, name: 'I2 Core Operator' }),
        });
        return res.status;
      },
      { e: email, p: password },
    );
    assert(reg === 202, `Expected 202 on register, got ${reg}`);

    await page.getByLabel(/^email/i).fill(email);
    await page.getByLabel(/^password/i).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15_000 });

    const setup = await page.evaluate(async (origin) => {
      const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
      const csrf = sess.csrf_token;
      const ws = await (
        await fetch('/api/v1/workspaces', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ name: 'I2 Core Ops Workspace', kind: 'organization' }),
        })
      ).json();
      const wsId = ws.id;
      const me = await (await fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' })).json();
      const roles = await (await fetch(`/api/v1/workspaces/${wsId}/roles`, { credentials: 'include' })).json();
      const byKey = Object.fromEntries(roles.items.map((r) => [r.key, r.id]));
      await fetch(`/api/v1/workspaces/${wsId}/members/${me.member_id}/roles`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
        body: JSON.stringify({ role_ids: [byKey.owner, byKey.operator] }),
      });
      const siteRes = await fetch(`/api/v1/workspaces/${wsId}/sites`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          origin,
          label: 'I2 Synthetic CRM',
          capabilities: ['navigate', 'observe', 'read', 'extract', 'screenshot'],
          restrictions: { max_pages: 5, allow_frames: false, allowed_paths: ['/'] },
        }),
      });
      const site = await siteRes.json();
      const [modelsRes, quotasRes] = await Promise.all([
        fetch(`/api/v1/workspaces/${wsId}/models/availability`, { credentials: 'include' }),
        fetch(`/api/v1/workspaces/${wsId}/quota`, { credentials: 'include' }),
      ]);
      return { wsId, csrf, siteId: site.id, modelsStatus: modelsRes.status, quotasStatus: quotasRes.status };
    }, crmOrigin);

    assert(Boolean(setup.wsId && setup.siteId), 'Workspace/site setup failed');
    assert(setup.modelsStatus === 200 && setup.quotasStatus === 200, 'Models/quotas endpoints failed');
    results.workspaceModelsAndQuotas = 'passed';

    // 2. Create task -> async plan generation -> poll operation -> digest mismatch 409 -> exact confirm 201 -> start run
    const core = await page.evaluate(
      async ({ wsId, csrf, siteId }) => {
        const tRes = await fetch(`/api/v1/workspaces/${wsId}/tasks`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            title: 'I2 Pending CRM Enquiries',
            goal: 'Collect pending synthetic CRM enquiries and generate XLSX/CSV reports',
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
                { key: 'amount', label: 'Amount', type: 'integer', required: true },
              ],
              format: 'xlsx',
              filters: { status: 'pending' },
            },
          }),
        });
        const task = await tRes.json();
        const pReq = await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plan`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'If-Match': '"1"',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ expected_intent_revision: '1' }),
        });
        const pAccepted = await pReq.json();
        let op = null;
        for (let i = 0; i < 60; i++) {
          op = await (await fetch(`/api/v1/workspaces/${wsId}/operations/${pAccepted.operation_id}`, { credentials: 'include' })).json();
          if (op.status === 'complete' || op.status === 'failed') break;
          await new Promise((r) => setTimeout(r, 300));
        }
        const planId = op.result_resource_id;
        const plan = await (await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}`, { credentials: 'include' })).json();

        const badConf = await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}/confirm`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'If-Match': '"1"',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ digest: '0'.repeat(64), decision: 'confirm' }),
        });

        const okConf = await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}/confirm`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
            'If-Match': '"1"',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ digest: plan.digest, decision: 'confirm' }),
        });

        const deadline = new Date(Date.now() + 15 * 60_000).toISOString();
        const runRes = await fetch(`/api/v1/workspaces/${wsId}/runs`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            task_id: task.id,
            plan_id: planId,
            plan_digest: plan.digest,
            kind: 'real',
            deadline,
          }),
        });
        const run = await runRes.json();

        let snap = null;
        for (let i = 0; i < 90; i++) {
          snap = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${run.id}`, { credentials: 'include' })).json();
          if (['completed', 'partial', 'failed', 'cancelled', 'blocked'].includes(snap.run.status)) break;
          await new Promise((r) => setTimeout(r, 400));
        }

        const [dsList, verList, evList, replay] = await Promise.all([
          fetch(`/api/v1/workspaces/${wsId}/datasets`, { credentials: 'include' }).then((r) => r.json()),
          fetch(`/api/v1/workspaces/${wsId}/runs/${run.id}/verification`, { credentials: 'include' }).then((r) => r.json()),
          fetch(`/api/v1/workspaces/${wsId}/runs/${run.id}/evidence`, { credentials: 'include' }).then((r) => r.json()),
          fetch(`/api/v1/workspaces/${wsId}/runs/${run.id}/replay`, { credentials: 'include' }).then((r) => r.json()),
        ]);
        const dsId = dsList.items[0]?.id;
        const rows = dsId
          ? await fetch(`/api/v1/workspaces/${wsId}/datasets/${dsId}/rows`, { credentials: 'include' }).then((r) => r.json())
          : { items: [] };

        return {
          taskStatus: tRes.status,
          planOpStatus: op.status,
          badConfStatus: badConf.status,
          okConfStatus: okConf.status,
          runId: run.id,
          runStatus: snap.run.status,
          verification: snap.run.verification,
          datasetId: dsId,
          rowCount: rows.items.length,
          rowKeys: rows.items.map((row) => row.source_key),
          verOutcome: verList.items[0]?.outcome,
          evidenceCount: evList.items.length,
          replayCount: replay.items.length,
        };
      },
      { wsId: setup.wsId, csrf: setup.csrf, siteId: setup.siteId },
    );

    assert(core.taskStatus === 201 && core.planOpStatus === 'complete', `Task/plan failed: ${JSON.stringify(core)}`);
    assert(core.badConfStatus === 409 && core.okConfStatus === 201, `Plan digest confirmation failed: ${JSON.stringify(core)}`);
    // Real R1 Playwright extraction on synthetic-crm with status=pending yields 2 rows (1 with blank amount -> honest 'partial') + 3 evidence items (2 DOM + 1 screenshot)
    assert(core.runStatus === 'partial' && core.datasetId, `Run execution failed: ${JSON.stringify(core)}`);
    assert(core.rowCount === 2 && core.evidenceCount === 3 && core.replayCount >= 10, `Extraction/evidence failed: ${JSON.stringify(core)}`);
    results.taskPlanWorkerRunAndExtraction = 'passed';

    // 3. Authenticated WebSocket /ws/events streaming + gapless reconnect replay through Vite same-origin proxy
    const wsCheck = await page.evaluate(
      async ({ wsId, csrf, runId }) => {
        async function readStream(afterSeq) {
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
        const fullSeqs = await readStream(0);
        const tailSeqs = await readStream(3);
        return { fullSeqs, tailSeqs };
      },
      { wsId: setup.wsId, csrf: setup.csrf, runId: core.runId },
    );
    assert(wsCheck.fullSeqs.length >= 6, `Expected >=6 WS events, got ${wsCheck.fullSeqs.length}`);
    const expectedTail = wsCheck.fullSeqs.filter((s) => s > 3);
    assert(JSON.stringify(wsCheck.tailSeqs) === JSON.stringify(expectedTail), `WS reconnect tail mismatch: ${JSON.stringify(wsCheck)}`);
    results.wsStreamAndReconnectReplay = 'passed';

    // 4. Report generation & binary download (XLSX PK\x03\x04 magic + CSV text)
    const reportCheck = await page.evaluate(
      async ({ wsId, csrf, runId, datasetId }) => {
        const out = {};
        for (const fmt of ['xlsx', 'csv']) {
          const req = await fetch(`/api/v1/workspaces/${wsId}/runs/${runId}/reports`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({ dataset_id: datasetId, format: fmt, parameters: { format: fmt, fields: [] } }),
          });
          const acc = await req.json();
          const repId = acc.resource_id;
          let meta = null;
          for (let i = 0; i < 60; i++) {
            meta = await (await fetch(`/api/v1/workspaces/${wsId}/reports/${repId}`, { credentials: 'include' })).json();
            if (meta.status === 'ready' || meta.status === 'failed') break;
            await new Promise((r) => setTimeout(r, 300));
          }
          const dl = await fetch(`/api/v1/workspaces/${wsId}/reports/${repId}/download`, { credentials: 'include' });
          const buf = new Uint8Array(await dl.arrayBuffer());
          out[fmt] = {
            status: meta.status,
            dlStatus: dl.status,
            bytes: buf.length,
            magic: fmt === 'xlsx' ? [buf[0], buf[1], buf[2], buf[3]] : new TextDecoder().decode(buf).slice(0, 60),
          };
        }
        return out;
      },
      { wsId: setup.wsId, csrf: setup.csrf, runId: core.runId, datasetId: core.datasetId },
    );
    assert(
      reportCheck.xlsx.status === 'ready' &&
        reportCheck.xlsx.dlStatus === 200 &&
        reportCheck.xlsx.magic[0] === 0x50 &&
        reportCheck.xlsx.magic[1] === 0x4b,
      `XLSX report invalid: ${JSON.stringify(reportCheck.xlsx)}`,
    );
    assert(
      reportCheck.csv.status === 'ready' && reportCheck.csv.dlStatus === 200 && reportCheck.csv.bytes > 20,
      `CSV report invalid: ${JSON.stringify(reportCheck.csv)}`,
    );
    results.xlsxAndCsvBinaryDownloads = 'passed';

    // 5. Render live React operator views against real backend with zero pageerror, zero contract failures, and zero fixture toolbar
    const serverErrors = [];
    page.on('response', (res) => {
      const { pathname } = new URL(res.url());
      if (pathname.startsWith('/api/v1/') && res.status() >= 400) {
        serverErrors.push(`${res.status()} ${pathname}`);
      }
    });
    const coreRouteChecks = [
      { route: '/dashboard', heading: /Operations overview/i },
      { route: '/tasks', heading: /Tasks/i },
      { route: `/runs/${core.runId}`, heading: /Live run|Run/i },
      { route: `/runs/${core.runId}/verification`, heading: /Verification/i },
      { route: `/runs/${core.runId}/mappings`, heading: /Form|mapping/i },
      { route: '/datasets', heading: /I2 Pending CRM Enquiries|Datasets|Extracted/i },
      { route: `/datasets/${core.datasetId}`, heading: /I2 Pending CRM Enquiries|Datasets|Extracted/i },
      { route: '/reports', heading: /Report generation|Reports/i },
      { route: `/history/${core.runId}`, heading: /Execution history|History|Replay/i },
    ];
    for (const { route, heading } of coreRouteChecks) {
      await page.goto(`${webOrigin}${route}`, { waitUntil: 'networkidle' });
      await page.getByRole('heading', { level: 1, name: heading }).first().waitFor({
        state: 'visible',
        timeout: 15_000,
      });
      const visibleText = await page.locator('body').innerText();
      assert(
        !/Response contract validation failed|INTERNAL_ERROR|Page not found|Permission required|Something went wrong/i.test(
          visibleText,
        ),
        `Visible error/contract failure on ${route}: ${visibleText.slice(0, 400)}`,
      );
      if (route === '/datasets') {
        for (const key of core.rowKeys) {
          await page.getByRole('cell', { name: key, exact: true }).first().waitFor({ state: 'visible' });
        }
        results.datasetRowsRendered = 'passed';
      }
      assert((await page.getByTestId('dev-preview-toolbar').count()) === 0, `Fixture toolbar leaked on ${route}`);
    }
    assert(serverErrors.length === 0, `API errors on core views: ${serverErrors.join('; ')}`);
    assert(pageErrors.length === 0, `Uncaught UI page errors: ${pageErrors.join('; ')}`);
    results.liveUiCoreRoutesRendered = 'passed';

    await ctx.close();
    console.log(JSON.stringify({ status: 'PASSED', checks: results, rows: core.rowCount, wsEvents: wsCheck.fullSeqs.length }, null, 2));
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
