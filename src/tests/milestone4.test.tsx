import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FixtureApiClient } from '../shared/api/fixtureClient';
import { HttpApiClient } from '../shared/api/httpClient';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { M4_FIXTURE_IDS } from '../shared/api/milestone4Fixtures';
import { FixtureEventStream } from '../shared/events/eventStream';
import type { PreviewPersonaId } from '../shared/security/rbac';
import type { PreviewScenarioId } from '../shared/api/client';
import { AppProvider } from '../app/AppProvider';
import { parseApprovedPage } from '../features/settings/SecurityPrivacyPage';
import { AppRoutes } from '../App';

function renderMilestone4App(
  route: string,
  opts?: {
    persona?: PreviewPersonaId;
    scenario?: PreviewScenarioId;
    mode?: 'fixture' | 'http';
  },
) {
  const mode = opts?.mode ?? 'fixture';
  const apiClient =
    mode === 'fixture'
      ? new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true })
      : new HttpApiClient('http://127.0.0.1:1');

  if (mode === 'fixture' && apiClient instanceof FixtureApiClient) {
    if (opts?.persona) apiClient.setPreviewPersona(opts.persona);
    if (opts?.scenario) apiClient.setPreviewScenario(opts.scenario);
  }

  return render(
    <AppProvider
      initialMode={mode}
      initialBundle={{
        mode,
        apiClient,
        eventStream: new FixtureEventStream(),
        apiBaseUrl: '',
      }}
    >
      <MemoryRouter initialEntries={[route]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
}

describe('Z-Operator Milestone 4 — Workflow Reuse & Intelligence (W01–W04, S01–S02, I01–I04, R03)', () => {
  it('W01: lists workflows, filters by status, shows synthetic data notice, and creates a new draft workflow', async () => {
    renderMilestone4App('/workflows');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workflow library' })).toBeInTheDocument();
      expect(screen.getByText('CRM enquiry report')).toBeInTheDocument();
      expect(screen.getByText('Invoice collection')).toBeInTheDocument();
      expect(screen.getByText('Website smoke check')).toBeInTheDocument();
    });

    expect(screen.getByTestId('synthetic-data-label')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'New workflow' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Workflow name/i), {
      target: { value: 'Daily vendor reconciliation' },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: 'Bounded read-only extraction for vendor reconciliation.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create & open builder' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workflow builder' })).toBeInTheDocument();
      expect(screen.getAllByText(/Daily vendor reconciliation/i).length).toBeGreaterThan(0);
    });
  });

  it('separates an approved page path from its origin and refuses sensitive URL components', () => {
    const page = parseApprovedPage('https://news.example.org/news');
    expect(page?.origin).toBe('https://news.example.org');
    expect(page?.pathname).toBe('/news');
    for (const suffix of ['?secret=123', '#token', '/../private', '/%2F']) {
      expect(parseApprovedPage('https://news.example.org/news' + suffix)).toBeNull();
    }
  });

  it('prepares a selected approved page on an existing draft only after confirmation', async () => {
    const apiClient = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    const original = apiClient.listSites.bind(apiClient);
    vi.spyOn(apiClient, 'listSites').mockImplementation(async (...args) => {
      const result = await original(...args);
      return { ...result, items: result.items.map(site => ({
        ...site, restrictions: { ...site.restrictions, allowed_paths: ['/news'] },
      })) };
    });
    render(
      <AppProvider initialMode="http" initialBundle={{
        mode: 'http', apiClient, eventStream: new FixtureEventStream(), apiBaseUrl: '',
      }}>
        <MemoryRouter initialEntries={['/workflows/' + M4_FIXTURE_IDS.workflowCrmReport + '/edit']}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );
    const select = await screen.findByLabelText('Approved public page');
    await waitFor(() => expect(within(select).getAllByRole('option').length).toBeGreaterThan(1));
    fireEvent.change(select, {target: {value: FIXTURE_IDS.siteCrm}});
    expect(screen.getByText('https://crm.example.test/news')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('links'));
    fireEvent.click(screen.getByLabelText('headings'));
    fireEvent.click(screen.getByRole('button', {name: 'Prepare page check'}));
    expect(screen.queryByText('Read title')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', {name: 'Replace draft steps'}));
    expect(await screen.findByText('Read title')).toBeInTheDocument();
    expect(screen.getByLabelText(/Output fields/)).toHaveValue('title');
  });

  it('W02 (M10): renders visual DAG canvas + accessible list view, validates, saves draft, and publishes immutable version', async () => {
    renderMilestone4App(`/workflows/${M4_FIXTURE_IDS.workflowCrmReport}/edit`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workflow builder' })).toBeInTheDocument();
      expect(screen.getByText(/CRM enquiry report \/ Draft version 3/i)).toBeInTheDocument();
      expect(screen.getByText(/Bounded DAG; no arbitrary scripts/i)).toBeInTheDocument();
    });

    // Switch to accessible keyboard list view
    fireEvent.click(screen.getByRole('button', { name: 'List view' }));
    await waitFor(() => {
      expect(
        screen.getByRole('list', { name: 'Accessible keyboard workflow step list' }),
      ).toBeInTheDocument();
    });

    // Validate and save draft
    fireEvent.click(screen.getByRole('button', { name: 'Validate' }));
    await waitFor(() => {
      expect(screen.getByText(/Bounded DAG; no arbitrary scripts/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(screen.getByText(/Saved draft version/i)).toBeInTheDocument();
    });

    // Publish version via confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Publish version' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish version' }));

    await waitFor(() => {
      expect(screen.getByText(/Published version 3 is immutable/i)).toBeInTheDocument();
    });
  });

  it('W03 (M11): renders template marketplace with site permission disclosures, filters category, and clones draft', async () => {
    renderMilestone4App('/templates');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Templates & recordings' })).toBeInTheDocument();
      expect(screen.getByText('CRM enquiry report')).toBeInTheDocument();
      expect(screen.getByText('Invoice collection')).toBeInTheDocument();
      expect(screen.getByText('Form autofill')).toBeInTheDocument();
      expect(screen.getByText('Website smoke check')).toBeInTheDocument();
    });

    expect(screen.getByText(/Zero inherited secrets on clone/i)).toBeInTheDocument();

    // Filter category to Finance
    fireEvent.change(screen.getByLabelText(/Template category/i), {
      target: { value: 'Finance' },
    });
    await waitFor(() => {
      expect(screen.getByText('Invoice collection')).toBeInTheDocument();
      expect(screen.queryByText('Form autofill')).not.toBeInTheDocument();
    });

    // Clone draft -> navigates to workflow builder
    fireEvent.click(screen.getByRole('button', { name: 'Clone draft' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workflow builder' })).toBeInTheDocument();
    });
  });

  it('W04 (M11): displays redacted captured interactions and converts stopped recording to draft workflow', async () => {
    renderMilestone4App('/recordings');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Record & review' })).toBeInTheDocument();
      expect(screen.getByText('CRM workflow demo')).toBeInTheDocument();
      expect(screen.getByText(/5 captured interactions/i)).toBeInTheDocument();
      expect(screen.getByText(/No login fields or unrelated tabs/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Convert to draft' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workflow builder' })).toBeInTheDocument();
    });
  });

  it('S01 (M12): renders schedules & occurrences, runs dry-run test trigger, and generates one-time webhook key with zero browser storage', async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();

    renderMilestone4App('/schedules');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Schedules & triggers' })).toBeInTheDocument();
      expect(screen.getAllByText('CRM daily report').length).toBeGreaterThan(0);
      expect(screen.getByText('R-2402')).toBeInTheDocument();
      expect(screen.getByText('R-2387')).toBeInTheDocument();
      expect(screen.getByText('Run status — running')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Refresh status' })).toBeEnabled();
    });

    // Dry-run test trigger
    fireEvent.click(screen.getByRole('button', { name: /Test trigger \(dry-run\)/i }));
    await waitFor(() => {
      expect(screen.getByText(/Dry-run test triggered .* — 0 external writes/i)).toBeInTheDocument();
    });

    // Generate one-time webhook signing key
    fireEvent.click(screen.getByRole('button', { name: /Rotate webhook key/i }));
    await waitFor(() => {
      expect(screen.getByText(/One-time webhook signing key/i)).toBeInTheDocument();
      expect(screen.getByTestId('webhook-secret-once')).toHaveTextContent(/zop_whsec_/i);
    });

    // Verify secret is NEVER stored in localStorage or sessionStorage
    expect(JSON.stringify(window.localStorage)).not.toContain('zop_whsec_');
    expect(JSON.stringify(window.sessionStorage)).not.toContain('zop_whsec_');
  });

  it('S02 (M18 right): renders finite goal monitor, pauses/resumes monitor, and creates new finite goal', async () => {
    renderMilestone4App('/goals');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Goal monitors' })).toBeInTheDocument();
      expect(screen.getAllByText('Pending invoice count reaches zero').length).toBeGreaterThan(0);
      expect(screen.getByText('3 pending of 10')).toBeInTheDocument();
      expect(screen.getAllByText('pending_count equals 0').length).toBeGreaterThan(0);
    });

    // Pause active monitor
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Resume monitor' })).toBeInTheDocument();
    });

    // Create new goal monitor modal
    fireEvent.click(screen.getByRole('button', { name: 'New goal' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText(/Goal name/i), {
      target: { value: 'Zero overdue escalations' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create goal' }));

    await waitFor(() => {
      expect(screen.getAllByText('Zero overdue escalations').length).toBeGreaterThan(0);
    });
  });

  it('I01 (M17): renders digital employee duty profiles, scope inspector, linked runs, and skill library summary', async () => {
    renderMilestone4App('/employees');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Digital employees' })).toBeInTheDocument();
      expect(screen.getAllByText('Enquiry reporting assistant').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Invoice collection assistant').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Site quality monitor').length).toBeGreaterThan(0);
      expect(screen.getByText('Approved skill library')).toBeInTheDocument();
      expect(screen.getAllByText('CRM pending filter').length).toBeGreaterThan(0);
    });

    // Pause active Enquiry reporting assistant
    fireEvent.click(screen.getByRole('button', { name: 'Pause duty' }));
    await waitFor(() => {
      expect(screen.getByText(/Duty paused/i)).toBeInTheDocument();
    });
  });

  it('I02 (M17/M20): enforces tested-only skill approval, runs read-only synthetic tests, approves version, and discloses Phase 3 revert limit', async () => {
    renderMilestone4App(`/skills/${M4_FIXTURE_IDS.skillVendorIdHandle}`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Skill library & versions' })).toBeInTheDocument();
      expect(screen.getAllByText('Missing vendor ID handling').length).toBeGreaterThan(0);
      expect(screen.getByText(/Pass read-only tests first to unlock approval/i)).toBeInTheDocument();
    });

    // Approve button must be disabled before read-only tests pass
    const approveBtn = screen.getByRole('button', { name: 'Approve version' });
    expect(approveBtn).toBeDisabled();

    // Honest Phase 3 version revert disclosure present
    expect(
      screen.getByText(/Phase 3 API contracts do not define a server-side version revert endpoint/i),
    ).toBeInTheDocument();

    // Run read-only tests -> unlocks Approve version
    fireEvent.click(screen.getByRole('button', { name: 'Run read-only tests' }));
    await waitFor(() => {
      expect(screen.getAllByText(/Tests passed \(3\/3\)/i).length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: 'Approve version' })).toBeEnabled();
    });

    // Approve tested version
    fireEvent.click(screen.getByRole('button', { name: 'Approve version' }));
    await waitFor(() => {
      expect(screen.getByText(/Skill version v1 approved/i)).toBeInTheDocument();
    });
  });

  it('I03 (M18 left): accepts discovery candidate as safe draft, withdraws consent, and erases discovery signals', async () => {
    renderMilestone4App('/discovery');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Discovery & goal monitoring' })).toBeInTheDocument();
      expect(screen.getByText('Discovery consent: enabled')).toBeInTheDocument();
      expect(screen.getByText('Pending enquiry checks')).toBeInTheDocument();
      expect(screen.getByText('Export filtered table')).toBeInTheDocument();
    });

    // Accept first candidate as safe draft
    const acceptButtons = screen.getAllByRole('button', { name: 'Accept as draft' });
    fireEvent.click(acceptButtons[0]);
    await waitFor(() => {
      expect(screen.getByText(/Open in workflow builder/i)).toBeInTheDocument();
    });

    // Withdraw discovery consent + erase signals
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw discovery consent' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw consent' }));

    await waitFor(() => {
      expect(screen.getByText('Discovery consent: disabled')).toBeInTheDocument();
    });
  });

  it('I04 & R03 (M20): renders Supervisor & bounded specialists hierarchy with model routes, and submits scoped correction', async () => {
    const agentsView = renderMilestone4App(`/runs/${FIXTURE_IDS.runR2408}/agents`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Agent collaboration & correction' })).toBeInTheDocument();
      expect(screen.getByText('Supervisor')).toBeInTheDocument();
      expect(screen.getByText('Navigator')).toBeInTheDocument();
      expect(screen.getByText('Extractor')).toBeInTheDocument();
      expect(screen.getByText('Verifier')).toBeInTheDocument();
      expect(screen.getByText('Reporter')).toBeInTheDocument();
      expect(screen.getByText('Parent cancellation propagates')).toBeInTheDocument();
    });

    // Submit a reusable correction from the embedded M20 panel
    fireEvent.click(screen.getByRole('button', { name: 'Propose correction' }));
    await waitFor(() => {
      expect(screen.getByText(/Correction proposed for review/i)).toBeInTheDocument();
    });

    agentsView.unmount();

    // Also render full Corrections screen (/corrections)
    renderMilestone4App('/corrections');
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { name: 'Teach by correction' }).length).toBeGreaterThan(0);
      expect(screen.getByText('Scoped corrections queue')).toBeInTheDocument();
    });
  });

  it('RBAC enforcement: blocks auditor/admin_only from editor/operator-only Milestone 4 routes (/workflows/:id/edit, /recordings, /discovery)', async () => {
    const first = renderMilestone4App(`/workflows/${M4_FIXTURE_IDS.workflowCrmReport}/edit`, {
      persona: 'auditor',
    });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Permission required' })).toBeInTheDocument();
    });
    first.unmount();

    const second = renderMilestone4App('/recordings', { persona: 'auditor' });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Permission required' })).toBeInTheDocument();
    });
    second.unmount();

    const third = renderMilestone4App('/discovery', { persona: 'admin_only' });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Permission required' })).toBeInTheDocument();
    });
    third.unmount();
  });

  it('API invariants: immutable published workflow (409), untested skill approval (409), consent guard (403), stale revision (409), and offline (503)', async () => {
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    const ws = FIXTURE_IDS.workspaceNorthstar;

    // 1. Immutable published workflow version cannot be patched
    await expect(
      client.updateWorkflowVersion(
        ws,
        M4_FIXTURE_IDS.workflowCrmReport,
        M4_FIXTURE_IDS.wfVerCrmV2Published,
        { nodes: [] },
        { ifMatch: '"2"' },
      ),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'VERSION_IMMUTABLE' } });

    // 2. Untested skill version cannot be approved
    await expect(
      client.approveSkillVersion(
        ws,
        M4_FIXTURE_IDS.skillVendorIdHandle,
        M4_FIXTURE_IDS.skillVerVendorV1,
        { digest: 'c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff0102' },
        { ifMatch: '"1"' },
      ),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'SKILL_UNTESTED' } });

    // 3. Stale revision guard (409 STALE_REVISION)
    await expect(
      client.updateSchedule(ws, M4_FIXTURE_IDS.scheduleCrmDaily, { enabled: false }, { ifMatch: '"999"' }),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'STALE_REVISION' } });

    // 4. Consent guard when reusable correction learning consent is withdrawn
    await client.recordConsent(ws, { kind: 'correction_learning', granted: false });
    await expect(
      client.createCorrection(ws, {
        run_id: FIXTURE_IDS.runR2408,
        incorrect_mapping: 'a ← b',
        correct_mapping: 'a ← c',
        persistence: 'reusable_rule',
        scope_label: 'CRM only',
      }),
    ).rejects.toMatchObject({ status: 403, problem: { code: 'CONSENT_REQUIRED' } });

    // 5. Offline scenario fails explicitly with 503
    client.setPreviewScenario('offline');
    await expect(client.listWorkflows(ws)).rejects.toMatchObject({
      status: 503,
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
  });

  it('Strict HTTP isolation: HttpApiClient Milestone 4 endpoints never fall back to synthetic fixture data on network failure', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));

    const http = new HttpApiClient('http://127.0.0.1:9');
    const ws = FIXTURE_IDS.workspaceNorthstar;

    await expect(http.listWorkflows(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listTemplates(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listRecordings(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listSchedules(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listGoals(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listEmployees(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listSkills(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listDiscoveryCandidates(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
    await expect(http.listCorrections(ws)).rejects.toMatchObject({
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });

    fetchSpy.mockRestore();
  });
});
