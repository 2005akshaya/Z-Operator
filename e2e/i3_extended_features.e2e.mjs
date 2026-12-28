/**
 * Phase 8 I3 — Extended Features Live Integration (B4–B7 + M3–M5 + R2/R3)
 * Real React UI (VITE_API_MODE=http) -> Vite same-origin /api proxy -> Live FastAPI + Standalone Worker -> Real PostgreSQL 16.8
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
  if (!cond) throw new Error(`I3 ASSERTION FAILED: ${message}`);
}

async function main() {
  const executablePath = findBrowserExecutable();
  assert(Boolean(executablePath), 'No Chromium/Chrome/Edge executable found.');

  const apiPort = await getFreePort();
  const webPort = await getFreePort();
  const crmPort = await getFreePort();
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const apiOrigin = `http://127.0.0.1:${apiPort}`;
  const crmOrigin = `http://127.0.0.1:${crmPort}`;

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

    const suffix = crypto.randomBytes(4).toString('hex');
    const emailA = `i3-owner-${suffix}@zoperator.dev`;
    const emailB = `i3-approver-${suffix}@zoperator.dev`;
    const password = `ZOp-I3-${suffix}!Aa9`;

    // --- Context A: Owner + Operator + Workflow Editor ---
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageA = await ctxA.newPage();
    const pageErrors = [];
    pageA.on('pageerror', (err) => pageErrors.push(err.message));

    await pageA.goto(`${webOrigin}/auth/login`, { waitUntil: 'networkidle' });
    const regA = await pageA.evaluate(
      async ({ e, p }) => (await fetch('/api/v1/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: e, password: p, name: 'I3 Owner A' }) })).status,
      { e: emailA, p: password },
    );
    assert(regA === 202, `Register A failed: ${regA}`);
    await pageA.getByLabel(/^email/i).fill(emailA);
    await pageA.getByLabel(/^password/i).fill(password);
    await pageA.getByRole('button', { name: 'Sign in' }).click();
    await pageA.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15_000 });

    // Setup workspace, roles (owner + operator + auditor; NOT approver), site, and invite Approver B
    const setup = await pageA.evaluate(
      async ({ origin, approverEmail }) => {
        const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
        const csrf = sess.csrf_token;
        const ws = await (
          await fetch('/api/v1/workspaces', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({ name: 'I3 Extended Ops', kind: 'organization' }),
          })
        ).json();
        const wsId = ws.id;
        const me = await (await fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' })).json();
        const roles = await (await fetch(`/api/v1/workspaces/${wsId}/roles`, { credentials: 'include' })).json();
        const byKey = Object.fromEntries(roles.items.map((r) => [r.key, r.id]));
        // Grant owner + operator + workflow_editor + auditor (deliberately exclude approver for separation of duties)
        const roleIds = [byKey.owner, byKey.operator, byKey.workflow_editor, byKey.auditor].filter(Boolean);
        const putRoles = await fetch(`/api/v1/workspaces/${wsId}/members/${me.member_id}/roles`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
          body: JSON.stringify({ role_ids: roleIds }),
        });
        if (putRoles.status !== 200) throw new Error(`PUT roles failed: ${putRoles.status} ${await putRoles.text()}`);
        const site = await (
          await fetch(`/api/v1/workspaces/${wsId}/sites`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              origin,
              label: 'I3 Synthetic CRM',
              capabilities: ['navigate', 'observe', 'read', 'extract', 'screenshot'],
              restrictions: { max_pages: 5, allow_frames: false, allowed_paths: ['/'] },
            }),
          })
        ).json();

        // Invite Approver B
        const invRes = await fetch(`/api/v1/workspaces/${wsId}/invitations`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ email: approverEmail, role_id: byKey.approver }),
        });
        const inv = await invRes.json();
        return {
          wsId,
          csrf,
          siteId: site.id,
          ownerMemberId: me.member_id,
          approverRoleId: byKey.approver,
          invStatus: invRes.status,
          invId: inv.id,
        };
      },
      { origin: crmOrigin, approverEmail: emailB },
    );
    assert(Boolean(setup.wsId && setup.siteId) && setup.invStatus === 201, `Workspace/invite setup failed: ${JSON.stringify(setup)}`);
    results.workspaceSeparationAndInvite = 'passed';

    // 1. Dry-run simulation (F24) + zero external writes + read-only replay (F16) + agents view (F28)
    const dryRun = await pageA.evaluate(
      async ({ wsId, csrf, siteId }) => {
        const task = await (
          await fetch(`/api/v1/workspaces/${wsId}/tasks`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              title: 'I3 Dry-Run CRM Check',
              goal: 'Dry-run pending enquiries check with zero external writes',
              privacy: 'internal',
              browser_mode: 'local',
              inference_mode: 'local',
              site_ids: [siteId],
              inputs: [],
              output_spec: {
                format: 'xlsx',
                filters: { status: 'pending' },
                fields: [{ key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true }],
              },
            }),
          })
        ).json();
        if (!task.id) throw new Error(`Task create failed: ${JSON.stringify(task)}`);
        const pAcc = await (
          await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plan`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({ expected_intent_revision: '1' }),
          })
        ).json();
        let op = null;
        for (let i = 0; i < 60; i++) {
          op = await (await fetch(`/api/v1/workspaces/${wsId}/operations/${pAcc.operation_id}`, { credentials: 'include' })).json();
          if (op.status === 'complete' || op.status === 'failed') break;
          await new Promise((r) => setTimeout(r, 300));
        }
        const planId = op.result_resource_id;
        const plan = await (await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}`, { credentials: 'include' })).json();
        await fetch(`/api/v1/workspaces/${wsId}/tasks/${task.id}/plans/${planId}/confirm`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({ digest: plan.digest, decision: 'confirm' }),
        });
        const run = await (
          await fetch(`/api/v1/workspaces/${wsId}/runs`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              task_id: task.id,
              plan_id: planId,
              plan_digest: plan.digest,
              kind: 'dry_run',
              deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
          })
        ).json();
        let snap = null;
        for (let i = 0; i < 60; i++) {
          snap = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${run.id}`, { credentials: 'include' })).json();
          if (['completed', 'partial', 'failed', 'blocked'].includes(snap.run.status)) break;
          await new Promise((r) => setTimeout(r, 350));
        }
        if (!['completed', 'partial'].includes(snap.run.status)) throw Error('Dry run did not finish');
        const dryChanges = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${run.id}/changes`)).json();
        if (dryChanges.items.length) throw Error('Dry run produced changes');

        // Verify agents and replay on a separate extraction in the isolated loopback CRM.
        const extraction = await (
          await fetch(`/api/v1/workspaces/${wsId}/runs`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              task_id: task.id,
              plan_id: planId,
              plan_digest: plan.digest,
              kind: 'real',
              deadline: new Date(Date.now() + 10 * 60_000).toISOString(),
            }),
          })
        ).json();
        snap = null;
        for (let i = 0; i < 180; i++) {
          snap = await (await fetch(`/api/v1/workspaces/${wsId}/runs/${extraction.id}`, { credentials: 'include' })).json();
          if (['completed', 'partial', 'failed', 'blocked'].includes(snap.run.status)) break;
          await new Promise((r) => setTimeout(r, 350));
        }
        const [changes, agents, replay] = await Promise.all([
          fetch(`/api/v1/workspaces/${wsId}/changes`, { credentials: 'include' }).then((r) => r.json()),
          fetch(`/api/v1/workspaces/${wsId}/runs/${extraction.id}/agents`, { credentials: 'include' }).then((r) => r.json()),
          fetch(`/api/v1/workspaces/${wsId}/runs/${extraction.id}/replay`, { credentials: 'include' }).then((r) => r.json()),
        ]);
        return {
          runId: extraction.id,
          runStatus: snap.run.status,
          changeCount: changes.items.length,
          agentCount: agents.items.length,
          replayCount: replay.items.length,
        };
      },
      { wsId: setup.wsId, csrf: setup.csrf, siteId: setup.siteId },
    );
    assert(['completed', 'partial'].includes(dryRun.runStatus), `Loopback extraction failed: ${JSON.stringify(dryRun)}`);
    assert(dryRun.changeCount === 0, `Dry-run MUST produce 0 change_receipts, got ${dryRun.changeCount}`);
    assert(dryRun.agentCount >= 1 && dryRun.replayCount >= 6, `Agents/replay check failed: ${JSON.stringify(dryRun)}`);
    results.dryRunZeroWritesAgentsAndReplay = 'passed';

    // 2. B5/B6/B7 Extended APIs: Workflows, Templates, Consents (voice/recording/discovery), Recordings, Schedules, Goals, Vault, Pairing, Notifications, ROI/Usage, Audit/Deletions
    const ext = await pageA.evaluate(
      async ({ wsId, csrf, siteId, runId }) => {
        const hdr = (idem = true) => ({
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
          ...(idem ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
        });
        // Workflow draft version -> validate -> publish
        const wf = await (
          await fetch(`/api/v1/workspaces/${wsId}/workflows`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ name: 'I3 Reusable CRM Flow', description: 'Live I3 test workflow' }),
          })
        ).json();
        const verRes = await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            graph: {
              schema_version: 1,
              nodes: [{ key: 'n1', kind: 'extract', site_id: siteId, depends_on: [] }],
            },
            input_schema: {},
            output_schema: { fields: [{ key: 'enquiry_id', type: 'string', required: true }] },
          }),
        });
        const ver = await verRes.json();
        const valRes = await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions/${ver.id}/validate`, {
          method: 'POST',
          credentials: 'include',
          headers: { ...hdr(true), 'If-Match': '"1"' },
          body: JSON.stringify({}),
        });
        const pubRes = await fetch(`/api/v1/workspaces/${wsId}/workflows/${wf.id}/versions/${ver.id}/publish`, {
          method: 'POST',
          credentials: 'include',
          headers: { ...hdr(), 'If-Match': '"2"' },
          body: JSON.stringify({}),
        });
        const pub = await pubRes.json();

        // Consents: voice + recording
        const voiceCons = await fetch(`/api/v1/workspaces/${wsId}/consents`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ kind: 'voice', decision: 'grant', scope: { site_ids: [siteId] } }),
        });
        const recConsRes = await fetch(`/api/v1/workspaces/${wsId}/consents`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ kind: 'recording', decision: 'grant', scope: {} }),
        });
        const recCons = await recConsRes.json();
        const recRes = await fetch(`/api/v1/workspaces/${wsId}/recordings`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ name: 'I3 Synthetic Capture', site_id: siteId, consent_id: recCons.id }),
        });

        // Schedule (disabled by default) + dry-run test-trigger + Digital Employee + Goal Monitor + Notification read-all + Correction
        const schedRes = await fetch(`/api/v1/workspaces/${wsId}/schedules`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            workflow_version_id: pub.id,
            name: 'I3 Daily Check',
            trigger_type: 'cron',
            expression: '0 9 * * 1-5',
            timezone: 'Asia/Kolkata',
            max_runs: 10,
          }),
        });
        const sched = await schedRes.json();
        const trigRes = await fetch(`/api/v1/workspaces/${wsId}/schedules/${sched.id}/test-trigger`, {
          method: 'POST',
          credentials: 'include',
          headers: { ...hdr(), 'If-Match': '"1"' },
          body: JSON.stringify({}),
        });
        const empRes = await fetch(`/api/v1/workspaces/${wsId}/employees`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            name: 'I3 Enquiry Assistant',
            goal: 'Monitor synthetic CRM pending enquiries within bounded limits',
            allowed_scope: { site_ids: [siteId], workflow_ids: [wf.id], read_only: true },
          }),
        });
        const goalRes = await fetch(`/api/v1/workspaces/${wsId}/goals`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            workflow_version_id: pub.id,
            name: 'I3 Zero Pending Goal',
            condition_spec: { field: 'pending_count', op: 'eq', value: 0 },
            interval_seconds: 300,
            deadline: new Date(Date.now() + 3600_000).toISOString(),
            max_checks: 5,
          }),
        });
        const notifReadAll = await fetch(`/api/v1/workspaces/${wsId}/notifications/read-all`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(true),
          body: JSON.stringify({}),
        });
        const corrCons = await (
          await fetch(`/api/v1/workspaces/${wsId}/consents`, {
            method: 'POST',
            credentials: 'include',
            headers: hdr(),
            body: JSON.stringify({ kind: 'correction', decision: 'grant', scope: {} }),
          })
        ).json();
        const corrRes = await fetch(`/api/v1/workspaces/${wsId}/corrections`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({
            run_id: runId,
            consent_id: corrCons.id,
            reusable: false,
            correction: { field: 'amount', note: 'Use numeric cell selector' },
          }),
        });

        // Vault cloud blocked (403), local_keyring allowed (201)
        const cloudVault = await fetch(`/api/v1/workspaces/${wsId}/credentials`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ site_id: siteId, label: 'Cloud Forbidden', opaque_ref: 'vault://cloud/x', storage_mode: 'encrypted_cloud' }),
        });
        const localVault = await fetch(`/api/v1/workspaces/${wsId}/credentials`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ site_id: siteId, label: 'Local Keyring Ref', opaque_ref: 'keyring://local/crm', storage_mode: 'local_keyring' }),
        });

        // Device pairing challenge (201)
        const pairRes = await fetch(`/api/v1/workspaces/${wsId}/devices/pairings`, {
          method: 'POST',
          credentials: 'include',
          headers: hdr(),
          body: JSON.stringify({ kind: 'companion', name: 'I3 Companion', public_key: `ed25519:${'a'.repeat(64)}` }),
        });

        // Read extended collections: templates, discovery, skills, notifications, notification-preferences, roi/summary, usage, exceptions, audit, deletions
        const checks = await Promise.all([
          fetch(`/api/v1/workspaces/${wsId}/templates`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/discovery/candidates`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/skills`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/notifications`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/notification-preferences`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/roi/summary`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/usage`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/exceptions`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/audit`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/deletions`, { credentials: 'include' }).then((r) => r.status),
          fetch(`/api/v1/workspaces/${wsId}/employees`, { credentials: 'include' }).then((r) => r.status),
        ]);

        return {
          valStatus: valRes.status,
          pubStatus: pubRes.status,
          pubDigestLen: pub.digest?.length || 0,
          voiceConsStatus: voiceCons.status,
          recStatus: recRes.status,
          schedStatus: schedRes.status,
          schedEnabled: sched.enabled,
          trigStatus: trigRes.status,
          empStatus: empRes.status,
          goalStatus: goalRes.status,
          notifReadAllStatus: notifReadAll.status,
          corrStatus: corrRes.status,
          cloudVaultStatus: cloudVault.status,
          localVaultStatus: localVault.status,
          pairStatus: pairRes.status,
          collectionsOk: checks.every((s) => s === 200),
          collectionStatuses: checks,
        };
      },
      { wsId: setup.wsId, csrf: setup.csrf, siteId: setup.siteId, runId: dryRun.runId },
    );
    assert(ext.valStatus === 200 && ext.pubStatus === 200 && ext.pubDigestLen === 64, `Workflow publish failed: ${JSON.stringify(ext)}`);
    assert(ext.voiceConsStatus === 201 && ext.recStatus === 201, `Voice/recording consent failed: ${JSON.stringify(ext)}`);
    assert(
      ext.schedStatus === 201 &&
        ext.schedEnabled === false &&
        [200, 201, 202].includes(ext.trigStatus) &&
        ext.empStatus === 201 &&
        ext.goalStatus === 201 &&
        ext.notifReadAllStatus === 200 &&
        ext.corrStatus === 201,
      `Schedule/employee/goal/notif/correction failed: ${JSON.stringify(ext)}`,
    );
    assert(ext.cloudVaultStatus === 403 && ext.localVaultStatus === 201, `Vault boundary failed: ${JSON.stringify(ext)}`);
    assert(ext.pairStatus === 201 && ext.collectionsOk, `Pairing or extended collections failed: ${JSON.stringify(ext)}`);
    results.b5b6b7ExtendedApisAndGuards = 'passed';

    // 2b. Live two-user Approver B invite acceptance + mid-session revocation (Doc 12 §2, §4)
    const rawInvToken = `i3-inv-${crypto.randomBytes(16).toString('hex')}`;
    const tokenHashHex = crypto.createHash('sha256').update(rawInvToken, 'utf8').digest('hex');
    execFileSync(
      VENV_PYTHON,
      [
        '-c',
        [
          'import os, sys; from sqlalchemy import create_engine, text',
          'eng = create_engine(os.environ["ZO_DB_MIGRATOR_URL"])',
          'ws, email, rid, inv, th = sys.argv[1:6]',
          'with eng.begin() as c:',
          '  c.execute(text("INSERT INTO zo.invitations (workspace_id, email, role_id, inviter_id, token_hash, expires_at) VALUES (:ws, :em, :rid, :inv, decode(:th, \'hex\'), now() + interval \'1 hour\')"), {"ws": ws, "em": email, "rid": rid, "inv": inv, "th": th})',
        ].join('\n'),
        setup.wsId,
        emailB,
        setup.approverRoleId,
        setup.ownerMemberId,
        tokenHashHex,
      ],
      { cwd: BACKEND_DIR, env: sharedBackendEnv, stdio: 'pipe', timeout: 15_000 },
    );

    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageB = await ctxB.newPage();
    await pageB.goto(`${webOrigin}/auth/login`, { waitUntil: 'domcontentloaded' });
    const approverJoin = await pageB.evaluate(
      async ({ email, pwd, wsId, token }) => {
        await fetch('/api/v1/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd, name: 'I3 Approver B' }),
        });
        await fetch('/api/v1/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pwd }),
        });
        const sess = await (await fetch('/api/v1/auth/session', { credentials: 'include' })).json();
        const acc = await fetch('/api/v1/invitations/accept', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': sess.csrf_token },
          body: JSON.stringify({ token }),
        });
        const me = await (await fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' })).json();
        return { accStatus: acc.status, memberId: me.member_id, caps: me.capabilities || [] };
      },
      { email: emailB, pwd: password, wsId: setup.wsId, token: rawInvToken },
    );
    assert(approverJoin.accStatus === 200 && approverJoin.caps.includes('approval.decide'), `Approver B join failed: ${JSON.stringify(approverJoin)}`);

    // Owner A revokes Approver B while Approver B's browser session is open
    const revokeStatus = await pageA.evaluate(
      async ({ wsId, csrf, midB }) => {
        const res = await fetch(`/api/v1/workspaces/${wsId}/members/${midB}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'If-Match': '"1"' },
          body: JSON.stringify({ status: 'revoked' }),
        });
        return res.status;
      },
      { wsId: setup.wsId, csrf: setup.csrf, midB: approverJoin.memberId },
    );
    assert(revokeStatus === 200, `Expected 200 revoking Approver B, got ${revokeStatus}`);

    // Approver B's immediate next requests MUST be blocked with 403
    const afterRevoke = await pageB.evaluate(async (wsId) => {
      const [meRes, appRes] = await Promise.all([
        fetch(`/api/v1/workspaces/${wsId}/me`, { credentials: 'include' }),
        fetch(`/api/v1/workspaces/${wsId}/approvals`, { credentials: 'include' }),
      ]);
      return { meStatus: meRes.status, appStatus: appRes.status };
    }, setup.wsId);
    assert(afterRevoke.meStatus === 403 && afterRevoke.appStatus === 403, `Revoked Approver B was not blocked: ${JSON.stringify(afterRevoke)}`);
    await ctxB.close();
    results.twoUserApproverJoinAndLiveRevocation = 'passed';

    // 3. Render extended M3–M5 React screens in live HTTP mode with 0 pageerror, 0 contract errors, 0 unexpected 404/403, and 0 fixture toolbar
    const routeHttpFailures = [];
    const onRouteResponse = (res) => {
      const { pathname } = new URL(res.url());
      if (pathname.startsWith('/api/v1/') && res.status() >= 500) {
        routeHttpFailures.push(`${res.status()} ${pathname}`);
      }
    };
    pageA.on('response', onRouteResponse);
    const extendedRoutes = [
      '/exceptions',
      '/changes',
      '/history',
      '/workflows',
      '/templates',
      '/recordings',
      '/schedules',
      '/goals',
      '/employees',
      '/discovery',
      '/skills',
      '/corrections',
      `/runs/${dryRun.runId}/agents`,
      '/notifications',
      '/settings/notifications',
      '/analytics',
      '/analytics/baselines',
      '/settings/models',
      '/vault',
      '/connections',
      '/settings/team',
      '/settings/roles',
      '/settings/security',
      '/settings/profile',
      '/audit',
      '/workspaces',
    ];
    for (const route of extendedRoutes) {
      await pageA.goto(`${webOrigin}${route}`, { waitUntil: 'networkidle' });
      await pageA.locator('h1').first().waitFor({ state: 'visible', timeout: 15_000 });
      const h1Text = (await pageA.locator('h1').first().innerText()).trim();
      const bodyText = await pageA.locator('body').innerText();
      assert(
        !/^Page not found$/i.test(h1Text) && !/^Permission required$/i.test(h1Text),
        `Unexpected ${h1Text} on supported route ${route}`,
      );
      assert(
        !/Response contract validation failed|INTERNAL_ERROR|Something went wrong/i.test(bodyText),
        `Visible contract/runtime error on ${route}: ${bodyText.slice(0, 400)}`,
      );
      assert((await pageA.getByTestId('dev-preview-toolbar').count()) === 0, `Fixture toolbar leaked on ${route}`);
    }
    await pageA.goto(webOrigin + '/vault', { waitUntil: 'networkidle' });
    await pageA.getByRole('button', { name: 'Add credential' }).click();
    const modal = pageA.getByRole('dialog');
    const register = modal.getByRole('button', { name: 'Register reference' });
    assert(await register.isDisabled(), 'An empty credential alias must be rejected locally');
    await modal.getByLabel('Credential alias').fill('QA disposable reference');
    await register.click();
    await pageA.getByText('Selected: QA disposable reference').waitFor();
    await pageA.getByRole('button', { name: 'Confirm local enrollment' }).click();
    await pageA.getByRole('button', { name: 'Reconnect', exact: true }).waitFor();
    await pageA.getByRole('button', { name: 'Revoke access', exact: true }).click();
    const removed = pageA.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes('/credentials/'));
    await pageA.getByRole('button', { name: 'Revoke access', exact: true }).last().click();
    assert((await removed).status() === 204, 'Expected successful reference revocation');
    results.vaultReferenceLifecycle = 'passed';

    for (const [panel, destination] of [
      ['pair', '/connections'],
      ['task', '/tasks/new'],
      ['run', '/runs/'],
      ['record', '/recordings'],
    ]) {
      await pageA.goto(`${webOrigin}/extension-preview/${panel}`, { waitUntil: 'networkidle' });
      const main = pageA.locator('main');
      const body = await main.innerText();
      assert(!/crm\.example\.test|scaffold|mock key|Could not load/i.test(body), 'Preview data or failed load in companion ' + panel);
      const action = main.locator(`a[href^="${destination}"]`);
      const href = await action.getAttribute('href');
      if (panel === 'run') assert(/^\/runs\/[0-9a-f-]{36}$/.test(href), 'Expected latest workspace run');
      await action.click();
      await pageA.waitForURL(webOrigin + href);
      await pageA.locator('main h1').first().waitFor();
      assert(!/Permission required|Page not found|Response contract validation failed/.test(await main.innerText()), 'Invalid companion link ' + panel);
    }
    results.liveCompanionLinks = 'passed (4 actions)';
    pageA.off('response', onRouteResponse);
    assert(routeHttpFailures.length === 0, `5xx API errors on extended routes: ${routeHttpFailures.join('; ')}`);
    assert(pageErrors.length === 0, `Uncaught UI errors on extended routes: ${pageErrors.join('; ')}`);
    results.liveExtendedUiRoutesRendered = `passed (${extendedRoutes.length} routes)`;

    await ctxA.close();
    console.log(JSON.stringify({ status: 'PASSED', checks: results }, null, 2));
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
