import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FixtureApiClient } from '../shared/api/fixtureClient';
import { HttpApiClient } from '../shared/api/httpClient';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { M5_FIXTURE_IDS } from '../shared/api/milestone5Fixtures';
import { FixtureEventStream } from '../shared/events/eventStream';
import type { PreviewPersonaId } from '../shared/security/rbac';
import type { PreviewScenarioId } from '../shared/api/client';
import { AppProvider } from '../app/AppProvider';
import { AppRoutes } from '../App';
import { ToastProvider } from '../shared/ui/Surfaces';
import { useToast } from '../shared/ui/toastContext';

it('cancels notification timers on dismissal and unmount', () => {
  function Trigger() {
    const { pushToast } = useToast();
    return <button onClick={() => pushToast({ tone: 'info', title: 'Saved' })}>Notify</button>;
  }
  vi.useFakeTimers();
  try {
    const view = render(<ToastProvider><Trigger /></ToastProvider>);
    const notify = screen.getByText('Notify');
    const baseline = vi.getTimerCount();
    fireEvent.click(notify);
    expect(vi.getTimerCount()).toBe(baseline + 1);
    fireEvent.click(screen.getByLabelText('Dismiss notification'));
    expect(vi.getTimerCount()).toBe(baseline);
    fireEvent.click(notify);
    view.unmount();
    expect(vi.getTimerCount()).toBe(baseline);
  } finally {
    vi.useRealTimers();
  }
});

function renderMilestone5App(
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

describe('Z-Operator Milestone 5 — Governance, Analytics, Settings & Companion (AN01–X05)', () => {
  it('AN01 (M21): renders Automation ROI KPIs, gross labour estimate, Net savings unavailable disclosure, usage ledger, and export', async () => {
    renderMilestone5App('/analytics');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Automation ROI' })).toBeInTheDocument();
      expect(screen.getAllByText('10.0 h').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('1.67 h').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('8.33 h').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/₹\s*2,500/)).toBeInTheDocument();
      expect(screen.getByText('Net savings unavailable')).toBeInTheDocument();
    });

    expect(screen.getByTestId('synthetic-data-label')).toBeInTheDocument();
    expect(screen.getByText(/no income or net profit claim/i)).toBeInTheDocument();
    expect(screen.getByText('local_model_calls')).toBeInTheDocument();

    // Export ROI summary
    fireEvent.click(screen.getByRole('button', { name: 'Export summary' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate export' }));

    await waitFor(() => {
      expect(within(dialog).getByText('z-operator-roi-summary.csv')).toBeInTheDocument();
      expect(within(dialog).getByText(/SHA-256:/i)).toBeInTheDocument();
    });
  });

  it('AN01 & AN02: returns null ROI values honestly when workspace has no manual baselines, and allows creating a baseline', async () => {
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    const stagingRoi = await client.getRoiSummary(FIXTURE_IDS.workspaceStaging);
    expect(stagingRoi.manual_baseline_minutes).toBeNull();
    expect(stagingRoi.time_saved_minutes).toBeNull();
    expect(stagingRoi.estimated_labor_value).toBeNull();

    renderMilestone5App('/analytics/baselines');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'ROI manual baselines' })).toBeInTheDocument();
      expect(screen.getByText('CRM pending enquiry export baseline')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'New baseline' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Baseline name/i), {
      target: { value: 'Quarterly audit prep' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Manual minutes/i), {
      target: { value: '45' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Assumptions & measurement source/i), {
      target: { value: 'Measured stopwatch sample Q4' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save baseline' }));

    await waitFor(() => {
      expect(screen.getByText('Quarterly audit prep')).toBeInTheDocument();
    });
  });

  it('N01 & N02: marks notifications read/all-read and blocks enabling unavailable external channels (403 CHANNEL_UNAVAILABLE)', async () => {
    renderMilestone5App('/notifications');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
      expect(screen.getByText('Approval required')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    await waitFor(() => {
      expect(screen.getByText('0 unread')).toBeInTheDocument();
    });

    // N02 Preferences UI & API enforcement
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    await expect(
      client.updateNotificationPreference(FIXTURE_IDS.workspaceNorthstar, 'email', {
        enabled: true,
        config: { frequency: 'digest' },
      }),
    ).rejects.toMatchObject({ status: 403, problem: { code: 'CHANNEL_UNAVAILABLE' } });

    renderMilestone5App('/settings/notifications');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Notification preferences' })).toBeInTheDocument();
      expect(screen.getAllByText(/Conditional · Unverified/i).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('SET01 (M14): displays Free-only banner, saves routing preference, verifies provider, and shows resource windows', async () => {
    renderMilestone5App('/settings/models');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Models & inference' })).toBeInTheDocument();
      expect(screen.getByText('Free-only mode is active')).toBeInTheDocument();
      expect(screen.getByText('Local model calls')).toBeInTheDocument();
      expect(screen.getByText('Cloud free quota')).toBeInTheDocument();
      expect(screen.getByText('Browser seconds')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByLabelText(/Intelligent auto/i));
    fireEvent.click(screen.getByRole('button', { name: 'Save preference' }));

    await waitFor(() => {
      expect(screen.getByText(/Routing preference saved/i)).toBeInTheDocument();
    });

    const verifyButtons = screen.getAllByRole('button', { name: 'Verify' });
    fireEvent.click(verifyButtons[0]);
    await waitFor(() => {
      expect(screen.getByText(/Verified Local model/i)).toBeInTheDocument();
    });
  });

  it('SET02 (M15): manages opaque credential references, enrolls missing local keyring ref, manages grants, and never renders password/secret inputs', async () => {
    renderMilestone5App('/vault');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Credential vault' })).toBeInTheDocument();
      expect(screen.getByText('Local keyring is selected')).toBeInTheDocument();
      expect(screen.getByText('CRM session')).toBeInTheDocument();
      expect(screen.getByText('Invoice portal')).toBeInTheDocument();
    });

    // Zero secret/password input fields in vault UI
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(0);

    // Select Invoice portal (status: missing) and enroll out-of-band
    fireEvent.click(screen.getByText('Invoice portal'));
    await waitFor(() => {
      expect(screen.getByText('Selected: Invoice portal')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Enroll in local keyring' }));
    await waitFor(() => {
      expect(screen.getByText(/Local keyring enrolled/i)).toBeInTheDocument();
    });

    // Open Add credential modal and verify still zero password fields
    fireEvent.click(screen.getByRole('button', { name: 'Add credential' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelectorAll('input[type="password"]')).toHaveLength(0);
  });

  it('blocks pairing when the server supplies no fingerprint', async () => {
    const pairing = vi.spyOn(FixtureApiClient.prototype, 'createDevicePairing').mockResolvedValueOnce({
      id: crypto.randomUUID(),
      workspace_id: FIXTURE_IDS.workspaceNorthstar,
      device_id: null,
      challenge: 'incomplete-challenge',
      created_at: null,
      expires_at: new Date(Date.now() + 60000).toISOString(),
      status: 'pending',
    });
    try {
      renderMilestone5App('/connections');
      fireEvent.click(await screen.findByRole('button', { name: 'Pair new device' }));
      const dialog = within(await screen.findByRole('dialog'));
      fireEvent.click(dialog.getByRole('button', { name: 'Create pairing challenge' }));
      expect(await dialog.findByText(/Fingerprint unavailable/)).toBeInTheDocument();
      fireEvent.click(dialog.getByRole('checkbox'));
      expect(dialog.getByRole('button', { name: 'Approve pairing' })).toBeDisabled();
    } finally {
      pairing.mockRestore();
    }
  });

  it('SET03: renders paired devices and completes pairing challenge, local fingerprint approval, and key exchange', async () => {
    renderMilestone5App('/connections');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Connections & paired devices' })).toBeInTheDocument();
      expect(screen.getByText('Desktop companion')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Pair new device' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create pairing challenge' }));

    await waitFor(() => {
      expect(within(dialog).getByText(/Local device fingerprint/i)).toBeInTheDocument();
    });

    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve pairing' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Complete signed key exchange' })).toBeInTheDocument();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Complete signed key exchange' }));
    await waitFor(() => {
      expect(within(dialog).getByText(/Device paired and bound/i)).toBeInTheDocument();
    });
  });

  it('SET04 & SET05 (M16): invites member, enforces 409 LAST_OWNER_PROTECTED and 403 BUILTIN_ROLE_IMMUTABLE, and creates custom role', async () => {
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    // Last-owner protection
    await expect(
      client.updateMember(FIXTURE_IDS.workspaceNorthstar, M5_FIXTURE_IDS.memberOwner, { status: 'suspended' }),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'LAST_OWNER_PROTECTED' } });

    // Built-in role immutability
    await expect(
      client.updateRole(FIXTURE_IDS.workspaceNorthstar, M5_FIXTURE_IDS.roleApprover, { label: 'Modified' }),
    ).rejects.toMatchObject({ status: 403, problem: { code: 'BUILTIN_ROLE_IMMUTABLE' } });

    renderMilestone5App('/settings/team');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Team & permissions' })).toBeInTheDocument();
      expect(screen.getByText('Review lead')).toBeInTheDocument();
      expect(screen.getByText('Separate reviewer required')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Invite member' }));
    const inviteDialog = await screen.findByRole('dialog');
    fireEvent.change(within(inviteDialog).getByLabelText(/Email address/i), {
      target: { value: 'qa-auditor@example.test' },
    });
    fireEvent.click(within(inviteDialog).getByRole('button', { name: 'Send invitation' }));

    await waitFor(() => {
      expect(screen.getByText('qa-auditor@example.test')).toBeInTheDocument();
    });

    // SET05 Custom Role Creation
    renderMilestone5App('/settings/roles');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Roles & permissions' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'New custom role' }));
    const roleDialog = await screen.findByRole('dialog');
    fireEvent.change(within(roleDialog).getByLabelText(/Role label/i), {
      target: { value: 'Finance analyst' },
    });
    fireEvent.click(within(roleDialog).getByRole('button', { name: 'Create role' }));

    await waitFor(() => {
      expect(screen.getByText('Finance analyst')).toBeInTheDocument();
    });
  });

  it('SET06, SET07 & SET08: enforces immutable free_only (403), manages sites/policies/erasure, views audit log, and updates profile', async () => {
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    await expect(
      client.updateWorkspaceSettings(FIXTURE_IDS.workspaceNorthstar, { free_only: false }),
    ).rejects.toMatchObject({ status: 403, problem: { code: 'FREE_ONLY_IMMUTABLE' } });

    // SET06 Security & Privacy
    renderMilestone5App('/settings/security');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Security, policies & privacy' })).toBeInTheDocument();
      expect(screen.getByText('Free-only mode is locked on')).toBeInTheDocument();
      expect(screen.getByText('Policy v2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save workspace settings' }));
    await waitFor(() => {
      expect(screen.getByText(/Workspace settings saved/i)).toBeInTheDocument();
    });

    // SET07 Audit Log (accessible to auditor persona too)
    renderMilestone5App('/audit', { persona: 'auditor' });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Audit log' })).toBeInTheDocument();
      expect(screen.getByText('run.started')).toBeInTheDocument();
      expect(screen.getByText('credential.revoked')).toBeInTheDocument();
    });

    // SET08 Profile
    renderMilestone5App('/settings/profile');
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Profile & active session' })).toBeInTheDocument();
    });
    const nameInput = screen.getByLabelText(/Full name/i);
    fireEvent.change(nameInput, { target: { value: 'Aarav R. Updated' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => {
      expect(screen.getByText(/Profile updated/i)).toBeInTheDocument();
    });
  });

  it('X01–X05 (M22): renders MV3 Extension UI scaffold with explicit no-native-host disclosure and interactive pairing/task flows', async () => {
    renderMilestone5App('/extension-preview');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Browser extension · side panel' })).toBeInTheDocument();
      expect(
        screen.getByText(/The native host is not implemented in this design phase/i),
      ).toBeInTheDocument();
      expect(screen.getByText('Connect your device')).toBeInTheDocument();
      expect(screen.getByText('Pending CRM enquiries')).toBeInTheDocument();
      expect(screen.getByText('CRM workflow demo')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Pair companion' }));
    await waitFor(() => {
      expect(screen.getByText(/Paired session bound/i)).toBeInTheDocument();
    });

    renderMilestone5App('/extension-preview/task');
    await waitFor(() => {
      expect(screen.getByText('Create scoped task')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft task' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Review plan in web console/i })).toBeInTheDocument();
    });
  });

  it('RBAC, offline 503, and strict HttpApiClient zero-fallback isolation hold across Milestone 5 routes', async () => {
    // Viewer/auditor blocked from /settings/team (admin only -> /403)
    renderMilestone5App('/settings/team', { persona: 'auditor' });
    await waitFor(() => {
      expect(screen.getByText('Permission required')).toBeInTheDocument();
    });

    // Document 06 SET06 (AD/U own consent): non-admin user can open /settings/security for own consents,
    // while workspace policy/site/settings mutations remain disabled
    renderMilestone5App('/settings/security', { persona: 'auditor' });
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Security, policies & privacy' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Add site/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Save workspace settings/i })).toBeDisabled();

    // Offline 503 surfaces cleanly on /analytics
    renderMilestone5App('/analytics', { scenario: 'offline' });
    await waitFor(() => {
      expect(screen.getByText(/503 · RUNNER_UNAVAILABLE/i)).toBeInTheDocument();
    });

    // Strict HttpApiClient zero-fallback check on Milestone 5 endpoints
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const httpClient = new HttpApiClient('http://127.0.0.1:9999');
      await expect(httpClient.listRoiBaselines(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
        status: 503,
        problem: { code: 'RUNNER_UNAVAILABLE' },
      });
      await expect(httpClient.listAuditEvents(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
        status: 503,
        problem: { code: 'RUNNER_UNAVAILABLE' },
      });
      await expect(httpClient.listCredentials(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
        status: 503,
        problem: { code: 'RUNNER_UNAVAILABLE' },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
