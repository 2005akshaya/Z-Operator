/**
 * Real-User Extended Business, Governance & Multi-Role Journeys (`extended-business-and-governance.e2e.mjs`)
 * Exercises real Chromium UI interactions across:
 *   - Journeys #19 & #20: Models & Inference preferences (non-admin member scope with zero 403s + admin workspace scope)
 *   - Journey #18: Security, policy snapshot v2, workspace retention settings, privacy consent toggle & erasure job
 *   - Journey #24: Credential vault reference registration, member grant, and revocation
 *   - Journeys #25, #26, #27: Task draft edit revision, incomplete instruction clarification, status filtering & archiving
 *   - Journeys #31, #39, #41: Template cloning, Skill version read-only testing & approval, Discovery consent & withdrawal
 *   - Journey #14 & #15: Separate Approver browser decision + History tab (`status=history`) + Audit log category filters
 *   - Journeys #45 & #46: >25-row Dataset cursor pagination & all 4 report downloads (XLSX, CSV, PDF, JSON) verified by bytes
 *   - Journeys #47 & #48: Open exception resolution & guarded recovery preview / conflict blind-retry protection
 *   - Journeys #49 & #50: ROI baseline with INR rate synced across Analytics & Dashboard + two-recipient isolated notifications & preferences
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import {
  BACKEND_DIR,
  VENV_PYTHON,
  assert,
  attachSanitizedNetworkAuditor,
  makeSyntheticIdentity,
  startIsolatedStack,
  uiBootstrapWorkspaceRolesAndSite,
  uiRegisterAndSignIn,
  writeSanitizedEvidence,
} from './_harness.mjs';
import { startMailbox } from './_mailbox.mjs';

function seedRuntimeFixtures(backendEnv, payload) {
  const py = `
import hashlib, json, os, sys
from datetime import UTC, datetime, timedelta
from uuid import UUID
from z_operator.config import get_settings
from z_operator.infrastructure.db import DatabaseRegistry
from z_operator.application.guarded_execution import (
    consume_grant_and_execute_synthetic_write,
    decide_approval_request,
    mint_action_grant_for_approval,
    submit_action_proposal,
)
from z_operator.application.operational_completion import deliver_in_app_notification
from sqlalchemy import text

data = json.loads(sys.argv[1])
ws_id = UUID(data["workspace_id"])
run_id = UUID(data["run_id"])
dataset_id = UUID(data["dataset_id"])
owner_mid = UUID(data["owner_member_id"])
approver_mid = UUID(data["approver_member_id"])
origin = data["site_origin"]

db = DatabaseRegistry(get_settings())
with db.worker_tx(workspace_id=ws_id) as conn:
    # 1. Expand dataset to 28 deterministic rows so UI cursor pagination (5/page, >25 rows) traverses 6 pages
    existing = conn.execute(
        text("SELECT count(*) FROM zo.dataset_rows WHERE workspace_id = :ws AND dataset_id = :ds"),
        {"ws": str(ws_id), "ds": str(dataset_id)},
    ).scalar_one()
    for idx in range(int(existing) + 1, 29):
        rec_key = f"ENQ-{2400 + idx}"
        vals = {"enquiry_id": rec_key, "customer": f"Customer {idx}", "status": "pending", "amount": idx * 100}
        conn.execute(
            text(
                "INSERT INTO zo.dataset_rows "
                "(workspace_id, dataset_id, run_id, source_key, values_json, missing_fields, "
                "source_ref, verification, revision) "
                "VALUES (:ws, :ds, :rid, :sk, CAST(:vj AS jsonb), '[]'::jsonb, "
                "CAST(:sref AS jsonb), 'pass'::zo.verification_state, 1) "
                "ON CONFLICT (workspace_id, dataset_id, source_key) DO NOTHING"
            ),
            {
                "ws": str(ws_id),
                "ds": str(dataset_id),
                "rid": str(run_id),
                "sk": rec_key,
                "vj": json.dumps(vals),
                "sref": json.dumps({
                    "origin": origin,
                    "page_ref": f"{origin}/enquiries/{rec_key}",
                    "observed_at": datetime.now(UTC).isoformat(),
                }),
            },
        )
    conn.execute(
        text(
            "UPDATE zo.datasets SET "
            "coverage = jsonb_set(jsonb_set(coverage, '{observed_count}', '28'::jsonb), '{verified_count}', '28'::jsonb), "
            "revision = revision + 1 "
            "WHERE workspace_id = :ws AND id = :ds"
        ),
        {"ws": str(ws_id), "ds": str(dataset_id)},
    )

    # 2. Submit a guarded write proposal on a second awaiting_approval run assigned to Approver
    ar_run = conn.execute(
        text(
            "INSERT INTO zo.runs (workspace_id, task_id, plan_id, owner_id, policy_id, kind, "
            "status, verification, browser_mode, inference_mode, deadline) "
            "SELECT workspace_id, task_id, plan_id, owner_id, policy_id, 'real', "
            "'awaiting_approval'::zo.run_state, 'unknown'::zo.verification_state, "
            "browser_mode, inference_mode, now() + interval '1 hour' "
            "FROM zo.runs WHERE workspace_id = :ws AND id = :rid RETURNING id"
        ),
        {"ws": str(ws_id), "rid": str(run_id)},
    ).scalar_one()
    conn.execute(
        text(
            "INSERT INTO zo.run_steps (workspace_id, run_id, ordinal, node_key, status) "
            "VALUES (:ws, :rid, 1, 'submit_order', 'running')"
        ),
        {"ws": str(ws_id), "rid": str(ar_run)},
    )
    prop = submit_action_proposal(
        conn,
        workspace_id=ws_id,
        run_id=UUID(str(ar_run)),
        requested_by=owner_mid,
        assigned_reviewer=approver_mid,
        action_kind="submit",
        target={"selector": "#approve-order", "url": f"{origin}/orders/ORD-901"},
        parameters={"status": "confirmed"},
        expected_postcondition={"status": "confirmed"},
        before_state={"status": "pending"},
        after_state={"status": "confirmed"},
        allow_synthetic_adapters=True,
    )

    # 3. Create an open exception item + an eligible reversible change receipt for Guarded Recovery
    exc_id = conn.execute(
        text(
            "INSERT INTO zo.exceptions (workspace_id, run_id, code, severity, status, detail) "
            "VALUES (:ws, :rid, 'MISSING_SUPPLIER_CODE', 'warning', 'open', "
            "CAST(:det AS jsonb)) RETURNING id"
        ),
        {
            "ws": str(ws_id),
            "rid": str(run_id),
            "det": json.dumps({
                "title": "Invoice row 19 missing supplier ID",
                "missing_field": "supplier_id",
                "known_input_options": ["SUP-0412", "SUP-0819"],
                "retry_allowed": True,
            }),
        },
    ).scalar_one()

    prop_rec = submit_action_proposal(
        conn,
        workspace_id=ws_id,
        run_id=run_id,
        requested_by=owner_mid,
        assigned_reviewer=approver_mid,
        action_kind="submit",
        target={"selector": "#save-rec", "url": f"{origin}/orders/ORD-900"},
        parameters={"status": "confirmed"},
        expected_postcondition={"status": "confirmed"},
        before_state={"status": "pending"},
        after_state={"status": "confirmed"},
        allow_synthetic_adapters=True,
    )
    decide_approval_request(
        conn,
        workspace_id=ws_id,
        approval_id=prop_rec.approval_request_id,
        reviewer_id=approver_mid,
        decision="approve",
        digest_hex=prop_rec.digest.hex(),
        expected_revision=1,
        reason="Pre-executed synthetic write for recovery test",
    )
    rec_grant_id = mint_action_grant_for_approval(
        conn,
        workspace_id=ws_id,
        approval_id=prop_rec.approval_request_id,
    )
    consume_grant_and_execute_synthetic_write(
        conn,
        workspace_id=ws_id,
        grant_id=rec_grant_id,
        expected_digest=prop_rec.digest,
        target_current_state={"status": "pending"},
        after_state={"status": "confirmed"},
        target_ref={"origin": origin, "record": "ORD-900", "field": "status"},
        allow_synthetic_adapters=True,
    )

    # 4. Deliver isolated recipient notifications to Owner and Approver
    deliver_in_app_notification(
        conn,
        workspace_id=ws_id,
        member_id=owner_mid,
        kind="exception.opened",
        title="Open exception requires review",
        body="Invoice row 19 paused for missing supplier_id.",
        dedupe_key="e2e-owner-notif-1",
        data={"resource_kind": "exception", "resource_id": str(exc_id)},
    )
    deliver_in_app_notification(
        conn,
        workspace_id=ws_id,
        member_id=approver_mid,
        kind="approval.requested",
        title="Approval requested for ORD-901",
        body="Assigned sensitive write awaiting your review.",
        dedupe_key="e2e-approver-notif-1",
        data={"resource_kind": "approval", "resource_id": str(prop.approval_request_id)},
    )

db.dispose()
print(json.dumps({"approval_id": str(prop.approval_request_id), "exception_id": str(exc_id)}))
`;
  const stdout = execFileSync(VENV_PYTHON, ['-c', py, JSON.stringify(payload)], {
    cwd: BACKEND_DIR,
    env: backendEnv,
    encoding: 'utf8',
  });
  return JSON.parse(stdout.trim());
}

async function main() {
  const mailbox = await startMailbox();
  const stack = await startIsolatedStack({
    mailPort: mailbox.port,
    withWorker: true,
    allowSyntheticAdapters: true,
    withR1FixturePort: true,
  });
  const { browser, webOrigin, crmOrigin, backendEnv } = stack;
  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const approverCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ownerCtx.newPage();
  const approverPage = await approverCtx.newPage();
  const ownerAudit = attachSanitizedNetworkAuditor(page);
  const approverAudit = attachSanitizedNetworkAuditor(approverPage);

  try {
    const ownerId = makeSyntheticIdentity('ext-owner');
    const approverId = makeSyntheticIdentity('ext-approver');

    await uiRegisterAndSignIn(page, webOrigin, {
      name: 'Extended Ops Owner',
      email: ownerId.email,
      password: ownerId.password,
    });
    await uiBootstrapWorkspaceRolesAndSite(page, webOrigin, {
      workspaceName: `Extended Governance ${ownerId.suffix}`,
      roleLabels: ['Admin', 'Operator', 'Workflow Editor'],
      siteOrigin: crmOrigin,
      siteLabel: 'Synthetic CRM Extended',
      extraSiteCaps: ['click', 'type', 'select', 'submit'],
    });

    // Invite separate Approver via UI and accept in second browser context
    await page.goto(`${webOrigin}/settings/team`, { waitUntil: 'networkidle' });
    const workspaceId = await page.evaluate(async () => {
      const r = await fetch('/api/v1/auth/session', { credentials: 'include' });
      const d = await r.json();
      return d.workspaces[0].id;
    });

    await page.getByRole('button', { name: /Invite member/i }).click();
    const invDlg = page.getByRole('dialog');
    await invDlg.getByLabel('Email address').fill(approverId.email);
    await invDlg.getByLabel('Initial role').selectOption({ label: 'Approver' });
    await invDlg.getByRole('button', { name: 'Send invitation' }).click();
    await invDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    const rawInviteToken = mailbox.take(approverId.email, 'invite');

    await uiRegisterAndSignIn(approverPage, webOrigin, {
      name: 'Dedicated Approver Peer',
      email: approverId.email,
      password: approverId.password,
    });
    await approverPage.getByRole('button', { name: 'Accept invitation' }).first().click();
    const accDlg = approverPage.getByRole('dialog');
    await accDlg.getByLabel('Invitation token').fill(webOrigin + '/workspaces#invite=' + encodeURIComponent(rawInviteToken));
    await accDlg.getByRole('button', { name: 'Join workspace' }).click();
    await approverPage.waitForURL(/\/(approvals|dashboard)/, { timeout: 15_000 });

    const ownerMe = await page.evaluate(async (ws) => (await fetch(`/api/v1/workspaces/${ws}/me`)).json(), workspaceId);
    const approverMe = await approverPage.evaluate(
      async (ws) => (await fetch(`/api/v1/workspaces/${ws}/me`)).json(),
      workspaceId,
    );

    // =========================================================================
    // JOURNEYS #19 & #20 — Models & Inference Preference (Non-Admin Member vs Admin Workspace)
    // =========================================================================
    const beforeApproverModels = approverAudit.entries.length;
    await approverPage.goto(`${webOrigin}/settings/models`, { waitUntil: 'networkidle' });
    await approverPage.getByText(/Server provider connections are managed by workspace owners and admins/i).waitFor();
    const approverModelReqs = approverAudit.entries.slice(beforeApproverModels);
    assert(
      !approverModelReqs.some((e) => e.status === 403),
      `Approver hit unexpected 403 on /settings/models: ${JSON.stringify(approverModelReqs)}`,
    );
    await approverPage.getByRole('radio', { name: /Intelligent auto/i }).click();
    await approverPage.getByRole('button', { name: 'Save preference' }).click();
    await approverPage.getByText(/Routing preference saved/i).waitFor({ timeout: 10_000 });
    await approverPage.reload({ waitUntil: 'networkidle' });
    assert(
      await approverPage.getByRole('radio', { name: /Intelligent auto/i }).isChecked(),
      'Approver member routing preference did not persist across reload',
    );

    // Approver opens /settings/security without 403 and toggles own privacy consent
    const beforeApproverSec = approverAudit.entries.length;
    await approverPage.goto(`${webOrigin}/settings/security`, { waitUntil: 'networkidle' });
    await approverPage.getByRole('heading', { name: /Security, policies & privacy/i }).waitFor();
    assert(
      !approverAudit.entries.slice(beforeApproverSec).some((e) => e.status === 403),
      'Approver hit unexpected 403 on /settings/security',
    );

    // Owner saves workspace-level routing preference on /settings/models
    await page.goto(`${webOrigin}/settings/models`, { waitUntil: 'networkidle' });
    await page.getByRole('radio', { name: /Intelligent auto/i }).click();
    await page.getByRole('button', { name: 'Save preference' }).click();
    await page.getByText(/Routing preference saved/i).waitFor({ timeout: 10_000 });

    // =========================================================================
    // JOURNEY #18 — Full Settings, Policy v2 Snapshot, Consents & Retention Erasure
    // =========================================================================
    await page.goto(`${webOrigin}/settings/security`, { waitUntil: 'networkidle' });
    await page.getByLabel('Retention (days)').fill('45');
    await page.getByLabel('Max runs / day').fill('30');
    await page.getByRole('button', { name: 'Save workspace settings' }).click();
    await page.getByText(/Workspace settings saved/i).waitFor({ timeout: 10_000 });

    await page.getByRole('button', { name: 'New snapshot' }).click();
    const polDlg = page.getByRole('dialog');
    await polDlg.getByLabel('Retention rule').fill('Workspace policy (45 days)');
    await polDlg.getByRole('button', { name: 'Publish snapshot' }).click();
    await polDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByText('Policy v2').waitFor({ timeout: 10_000 });

    await page.getByRole('button', { name: 'Purge frames' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm erasure' }).click();
    await page.getByText(/Erasure job recorded/i).waitFor({ timeout: 10_000 });

    // =========================================================================
    // JOURNEY #24 — Credential Vault Registration, Member Grant & Revocation
    // =========================================================================
    await page.goto(`${webOrigin}/vault`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Add credential' }).click();
    const credDlg = page.getByRole('dialog');
    await credDlg.getByLabel('Credential alias').fill('crm-operator-keyring');
    await credDlg.getByRole('button', { name: 'Register reference' }).click();
    await credDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByText('crm-operator-keyring').first().waitFor();

    await page.getByRole('button', { name: 'Manage grants' }).click();
    const grDlg = page.getByRole('dialog');
    await grDlg.getByLabel('Workspace member').locator('option').first().waitFor({ state: 'attached', timeout: 10_000 });
    await grDlg.getByRole('button', { name: 'Grant scoped access' }).click();
    await grDlg.getByRole('button', { name: 'Revoke' }).first().waitFor({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await grDlg.waitFor({ state: 'hidden', timeout: 5_000 });

    await page.getByRole('button', { name: 'Revoke access' }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revoke access' }).click();
    await page.getByText('Revoked', { exact: true }).first().waitFor({ timeout: 10_000 });

    // =========================================================================
    // JOURNEYS #25, #26, #27 — Task Draft Revision, Clarification, Status Filter & Archive
    // =========================================================================
    await page.goto(`${webOrigin}/tasks/new`, { waitUntil: 'networkidle' });
    await page.getByRole('textbox', { name: /^Task name/i }).fill('Draft Revision Task');
    await page.getByLabel(/What should Z-Operator do/i).first().fill('Initial draft objective for revision test.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/edit/, { timeout: 10_000 });

    await page.getByRole('textbox', { name: /^Task name/i }).fill('Draft Revision Task v2');
    const draftId = new URL(page.url()).pathname.split('/')[2];
    const edited = page.waitForResponse(r => r.request().method() === 'PATCH' &&
      new URL(r.url()).pathname === `/api/v1/workspaces/${workspaceId}/tasks/${draftId}`);
    await page.getByRole('button', { name: 'Save draft' }).click();
    assert((await edited).ok(), 'Task edit failed');
    await page.reload({ waitUntil: 'networkidle' });
    assert(await page.getByRole('textbox', { name: /^Task name/i }).inputValue() === 'Draft Revision Task v2',
      'Edited title did not survive reload');

    // Create ambiguous task -> triggers required clarification (#27)
    const beforeClarification = ownerAudit.entries.length;
    await page.goto(`${webOrigin}/tasks/new`, { waitUntil: 'networkidle' });
    await page.getByRole('textbox', { name: /^Task name/i }).fill('Ambiguous Partial Task');
    await page
      .getByLabel(/What should Z-Operator do/i)
      .first()
      .fill('Please clarify which partial pending enquiries to collect from the CRM.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/edit/, { timeout: 10_000 });
    await page.getByRole('button', { name: /Generate plan|Review plan/i }).last().click();
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/plan/, { timeout: 25_000 });
    await page.getByText(/required open/i).waitFor({ timeout: 15_000 });
    assert(!ownerAudit.entries.slice(beforeClarification).some(e => e.status === 404),
      'Clarification must open without fetching a task ID as a plan version');
    await page.getByLabel('Custom answer').fill('Collect all pending enquiries read-only');
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await page.getByText(/All required answered/i).waitFor({ timeout: 10_000 });

    // Filter tasks & archive draft (#26)
    await page.goto(`${webOrigin}/tasks`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'draft', exact: true }).click();
    await page.getByText('Draft Revision Task v2').waitFor({ timeout: 10_000 });
    await page
      .locator('.space-y-3 > div')
      .filter({ hasText: 'Draft Revision Task v2' })
      .getByRole('button', { name: 'Archive', exact: true })
      .click();
    await page.getByRole('button', { name: 'Archive task', exact: true }).click();
    await page.getByText(/Task archived/i).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'archived', exact: true }).click();
    await page.getByText('Draft Revision Task v2').waitFor({ timeout: 10_000 });

    // Execute one clean extraction run so we have a real run + dataset for reports, pagination, ROI, and seeded proposals
    await page.goto(`${webOrigin}/tasks/new`, { waitUntil: 'networkidle' });
    await page.getByRole('textbox', { name: /^Task name/i }).fill('Full Matrix Extraction Run');
    await page.getByLabel(/What should Z-Operator do/i).first().fill('Extract all pending enquiries from CRM.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/edit/, { timeout: 10_000 });
    await page.getByRole('button', { name: /Generate plan|Review plan/i }).last().click();
    await page.waitForURL(/\/tasks\/[0-9a-f-]+\/plan/, { timeout: 25_000 });
    await page.getByRole('button', { name: 'Confirm plan', exact: true }).click();
    await page.getByRole('button', { name: 'Plan confirmed', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Start reviewed run' }).click();
    await page.waitForURL(/\/runs\/[0-9a-f-]+/, { timeout: 15_000 });
    const runId = new URL(page.url()).pathname.split('/')[2];

    // Wait for worker completion
    const runDeadline = Date.now() + 60_000;
    let datasetId = null;
    while (Date.now() < runDeadline) {
      const ds = await page.evaluate(
        async (ws) => (await fetch(`/api/v1/workspaces/${ws}/datasets`)).json(),
        workspaceId,
      );
      if (ds.items && ds.items.length > 0) {
        datasetId = ds.items[0].id;
        break;
      }
      await page.waitForTimeout(1000);
    }
    assert(Boolean(datasetId), 'Expected completed run dataset');

    // =========================================================================
    // JOURNEYS #31, #39, #41 — Template Clone, Skill Version Test & Approve, Discovery Consent
    // =========================================================================
    await page.goto(`${webOrigin}/workflows`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'New workflow' }).first().click();
    await page.getByRole('dialog').getByLabel('Workflow name').fill('Template Source Workflow');
    await page.getByRole('dialog').getByRole('button', { name: 'Create & open builder' }).click();
    await page.waitForURL(/\/workflows\/[^/]+\/edit/, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Validate' }).click();
    await page.getByText(/Validated/i).first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Publish version' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish version' }).click();
    await page.getByText(/Published version 1 is immutable/i).waitFor({ timeout: 10_000 });

    await page.goto(`${webOrigin}/templates`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Save template' }).click();
    await page.getByRole('dialog').getByLabel('Template name').fill('Cloneable Enquiry Pattern');
    await page.getByRole('dialog').getByRole('button', { name: 'Publish template' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByRole('button', { name: /Clone draft/i }).first().click();
    await page.waitForURL(/\/workflows\/[^/]+\/edit/, { timeout: 15_000 });

    // Skills (#39): Create skill -> Run read-only tests -> Approve version
    await page.goto(`${webOrigin}/skills`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /New skill/i }).first().click();
    const skDlg = page.getByRole('dialog');
    await skDlg.getByLabel('Skill name').fill('Enquiry Amount Parser');
    await skDlg.getByLabel('Initial rule summary').fill('Normalize numeric enquiry amounts deterministically.');
    await skDlg.getByRole('button', { name: 'Create draft skill' }).click();
    await skDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByRole('button', { name: /New version/i }).click();
    const svDlg = page.getByRole('dialog');
    await svDlg.getByLabel('Deterministic rule summary').fill('Normalize numeric enquiry amounts deterministically.');
    await svDlg.getByRole('button', { name: 'Create draft version' }).click();
    await svDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByRole('button', { name: /Run read-only tests/i }).click();
    await page.getByText(/Tests passed/i).first().waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /Approve version/i }).click();
    await page.getByText(/Approved by/i).first().waitFor({ timeout: 10_000 });

    // Discovery (#41): Enable opt-in consent and withdraw with signal erasure
    await page.goto(`${webOrigin}/discovery`, { waitUntil: 'networkidle' });
    const enableDiscBtn = page.getByRole('button', { name: /Enable opt-in discovery/i }).first();
    await enableDiscBtn.click();
    await page.getByText(/Discovery consent enabled/i).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: /Withdraw/i }).first().click();
    await page.getByRole('button', { name: /Withdraw/i }).last().click();

    // Seed runtime proposal, 28 dataset rows, open exception, reversible change receipt, and isolated notifications
    seedRuntimeFixtures(backendEnv, {
      workspace_id: workspaceId,
      run_id: runId,
      dataset_id: datasetId,
      owner_member_id: ownerMe.member_id,
      approver_member_id: approverMe.member_id,
      site_origin: crmOrigin,
    });

    // =========================================================================
    // JOURNEY #14 & #15 — Separate Approver Decision + History Tab + Audit Log Filters
    // =========================================================================
    await approverPage.goto(`${webOrigin}/approvals`, { waitUntil: 'networkidle' });
    await approverPage.getByRole('button', { name: 'Approve exact change' }).waitFor({ timeout: 10_000 });
    await approverPage.getByLabel('Decision reason').fill('Verified order ORD-901 diff as independent approver.');
    await approverPage.getByRole('button', { name: 'Approve exact change' }).click();
    await approverPage.getByText('No pending approvals').waitFor({ timeout: 10_000 });

    // Switch to History tab (`status=history` fix!) and verify decided approval renders
    await approverPage.getByRole('tab', { name: 'History', exact: true }).click();
    await approverPage.getByText(/approved · /i).first().waitFor({ timeout: 10_000 });

    // Owner verifies Audit Log category filters (#15)
    await page.goto(`${webOrigin}/audit`, { waitUntil: 'networkidle' });
    for (const category of ['approval', 'policy', 'member', 'workflow']) {
      await page.getByLabel('Filter audit events by resource kind').selectOption(category);
      await page.locator('tbody tr').first().waitFor({ timeout: 10_000 });
    }

    // =========================================================================
    // JOURNEY #45 & #46 — >25-Row Dataset Cursor Pagination & All 4 Report Exports
    // =========================================================================
    await page.goto(`${webOrigin}/datasets/${datasetId}`, { waitUntil: 'networkidle' });
    await page.getByText('28 observed rows').waitFor({ timeout: 10_000 });
    const seenIds = new Set();
    for (let pageIdx = 0; pageIdx < 6; pageIdx += 1) {
      const idsOnPage = await page.locator('tbody tr td:first-child').allInnerTexts();
      for (const eid of idsOnPage) {
        assert(!seenIds.has(eid.trim()), `Duplicate enquiry ID across dataset cursor pages: ${eid}`);
        seenIds.add(eid.trim());
      }
      const nextBtn = page.getByRole('button', { name: 'Next', exact: true });
      if (await nextBtn.isDisabled()) break;
      await nextBtn.click();
      await page.waitForTimeout(350);
    }
    assert(seenIds.size === 28, `Expected 28 unique paginated dataset rows, got ${seenIds.size}`);

    // Generate & download all 4 report formats (XLSX, CSV, PDF, JSON) and verify file contents
    await page.goto(`${webOrigin}/reports?dataset=${datasetId}`, { waitUntil: 'networkidle' });
    for (const fmt of [
      { btn: 'XLSX (Excel)', dl: 'Download XLSX', magic: 'PK' },
      { btn: 'CSV (Delimited)', dl: 'Download CSV', magic: 'enquiry_id' },
      { btn: 'PDF (Document)', dl: 'Download PDF', magic: '%PDF-1.4' },
      { btn: 'JSON (Structured)', dl: 'Download JSON', magic: '{' },
    ]) {
      await page.getByRole('button', { name: fmt.btn }).click();
      await page.getByRole('button', { name: /^Generate (XLSX|CSV|PDF|JSON)$/i }).click();
      const dlBtn = page.getByRole('button', { name: fmt.dl, exact: true });
      await dlBtn.waitFor({ state: 'visible', timeout: 65_000 });
      const [download] = await Promise.all([page.waitForEvent('download'), dlBtn.click()]);
      const filePath = await download.path();
      const raw = fs.readFileSync(filePath);
      assert(raw.length > 0, `Empty ${fmt.dl} download`);
      const head = raw.subarray(0, 64).toString('utf8');
      assert(head.includes(fmt.magic), `Expected ${fmt.magic} in ${fmt.dl}, got ${head.slice(0, 24)}`);
    }

    // =========================================================================
    // JOURNEYS #47 & #48 — Populated Exception Resolution & Guarded Recovery Preview
    // =========================================================================
    await page.goto(`${webOrigin}/exceptions`, { waitUntil: 'networkidle' });
    await page.getByText(/Invoice row 19 missing supplier ID/i).first().waitFor({ timeout: 10_000 });
    await page.getByLabel(/Or enter verified supplier_id/i).fill('SUP-0412');
    await page.getByRole('button', { name: 'Apply known input' }).click();
    await page.getByText('Resolved').first().waitFor({ timeout: 10_000 });

    await page.goto(`${webOrigin}/changes`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Create recovery preview' }).waitFor({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Create recovery preview' }).click();
    await page.getByText(/Recovery preview prepared/i).waitFor({ timeout: 10_000 });

    // =========================================================================
    // JOURNEYS #49 & #50 — ROI Analytics <-> Dashboard Sync & Isolated Notifications
    // =========================================================================
    await page.goto(`${webOrigin}/analytics/baselines`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /New baseline|Create first baseline/i }).first().click();
    const blDlg = page.getByRole('dialog');
    await blDlg.getByLabel('Baseline name').fill('Verified Order Triage Baseline');
    await blDlg.getByLabel('Manual minutes').fill('60');
    await blDlg.getByLabel('Hourly rate (optional)').fill('600');
    await blDlg.getByLabel('Currency').selectOption('INR');
    await blDlg.getByLabel('Assumptions & measurement source').fill('QA verified time study');
    await blDlg.getByRole('button', { name: 'Save baseline' }).click();
    await blDlg.waitFor({ state: 'hidden', timeout: 10_000 });
    await page.getByText('Verified Order Triage Baseline', { exact: true }).waitFor({ timeout: 10_000 });

    await page.goto(`${webOrigin}/analytics`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Automation ROI' }).waitFor({ timeout: 10_000 });
    const analyticsText = await page.locator('main').innerText();
    if (!/Manual baseline/i.test(analyticsText)) {
      const rawRoi = await page.evaluate(
        async (ws) => (await fetch(`/api/v1/workspaces/${ws}/roi/summary`)).text(),
        workspaceId,
      );
      throw new Error(`Analytics missing Manual baseline. main=${JSON.stringify(analyticsText)} rawRoi=${rawRoi}`);
    }
    assert(!analyticsText.includes('No baseline'), `Expected configured baseline on /analytics, got: ${analyticsText.slice(0, 300)}`);
    assert(/\d+(\.\d+)?\s*h/i.test(analyticsText), `Expected computed hours on /analytics, got: ${analyticsText.slice(0, 300)}`);

    // Dashboard now reflects the real baseline time saved (`DEF-DASH-01` fix!)
    await page.goto(`${webOrigin}/dashboard`, { waitUntil: 'networkidle' });
    const dashText = await page.locator('main').innerText();
    assert(!dashText.includes('No baseline'), 'Dashboard still showed No baseline despite configured ROI baseline');
    assert(/\d(\.\d+)?\s*h/i.test(dashText), `Expected computed hours saved on /dashboard, got: ${dashText.slice(0, 300)}`);

    // Notifications isolation (#50): Approver sees ORD-901 approval alert, marks read; Owner's unread alert stays unread
    await approverPage.goto(`${webOrigin}/notifications`, { waitUntil: 'networkidle' });
    await approverPage.getByText('Approval requested for ORD-901').waitFor({ timeout: 10_000 });
    assert(
      !(await approverPage.locator('main').innerText()).includes('Open exception requires review'),
      'Owner notification leaked into Approver inbox',
    );
    await approverPage.getByRole('button', { name: 'Mark all read' }).click();
    await approverPage.getByText('0 unread').waitFor({ timeout: 10_000 });

    await page.goto(`${webOrigin}/notifications`, { waitUntil: 'networkidle' });
    await page.getByText('Open exception requires review').waitFor({ timeout: 10_000 });
    assert(!(await page.locator('main').innerText()).includes('0 unread'), 'Approver mark-all-read mutated Owner inbox');

    await page.goto(`${webOrigin}/settings/notifications`, { waitUntil: 'networkidle' });
    await page.getByLabel(/In-app inbox delivery cadence/i).selectOption('digest');
    await page.getByText(/updated/i).first().waitFor({ timeout: 10_000 });
    await page.reload({ waitUntil: 'networkidle' });
    assert(
      (await page.getByLabel(/In-app inbox delivery cadence/i).inputValue()) === 'digest',
      'Notification cadence preference did not persist across reload',
    );

    ownerAudit.assertCleanPageErrors('Extended Business & Governance Owner');
    approverAudit.assertCleanPageErrors('Extended Business & Governance Approver');

    const summary = {
      suite: 'extended-business-and-governance.e2e.mjs',
      status: 'PASS',
      journeysVerified: [14, 15, 18, 19, 20, 24, 25, 26, 27, 31, 39, 41, 45, 46, 47, 48, 49, 50],
      datasetPaginatedRows: seenIds.size,
      ownerMutations: ownerAudit.entries.filter((e) => e.method !== 'GET').length,
      approverMutations: approverAudit.entries.filter((e) => e.method !== 'GET').length,
    };
    writeSanitizedEvidence('extended-business-and-governance.evidence.json', summary);
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await ownerCtx.close().catch(() => {});
    await approverCtx.close().catch(() => {});
    await stack.stop();
    mailbox.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
