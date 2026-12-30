import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FixtureApiClient } from '../shared/api/fixtureClient';
import { HttpApiClient } from '../shared/api/httpClient';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { M3_FIXTURE_IDS } from '../shared/api/milestone3Fixtures';
import { FixtureEventStream } from '../shared/events/eventStream';
import type { PreviewPersonaId } from '../shared/security/rbac';
import type { PreviewScenarioId } from '../shared/api/client';
import { AppProvider } from '../app/AppProvider';
import { AppRoutes } from '../App';

function renderMilestone3App(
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

describe('Z-Operator Milestone 3 — Outputs, Evidence & Recovery (DA01–DA02, H01–H03, E01–E02)', () => {
  it('DA01 (M08): renders dataset KPIs, partial coverage banner, synthetic label, verification filter, and cursor pagination', async () => {
    renderMilestone3App('/datasets');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Pending enquiries dataset' })).toBeInTheDocument();
      expect(screen.getByText('50')).toBeInTheDocument();
      expect(screen.getByText('48')).toBeInTheDocument();
      expect(screen.getByText('46')).toBeInTheDocument();
      expect(screen.getByText('92%')).toBeInTheDocument();
    });

    expect(screen.getByText('Partial coverage')).toBeInTheDocument();
    expect(screen.getByText(/Values are not fabricated/i)).toBeInTheDocument();
    expect(screen.getByTestId('synthetic-data-label')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('ENQ-019')).toBeInTheDocument();
      expect(screen.getByText('ENQ-023')).toBeInTheDocument();
    });

    // Advance cursor page to see next page of extracted rows
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(screen.getByText('ENQ-024')).toBeInTheDocument();
    });

    // Return to page 1 via Previous
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => {
      expect(screen.getByText('ENQ-019')).toBeInTheDocument();
    });

    // Filter verification -> pass -> unknown
    fireEvent.click(screen.getByRole('button', { name: /Verification: all/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Verification: pass/i })).toBeInTheDocument();
      expect(screen.queryByText('ENQ-021')).not.toBeInTheDocument();
    });
  });

  it('DA02 (M09): generates a sanitized CSV report, verifies download preview, and deletes with confirmation', async () => {
    renderMilestone3App('/reports');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Report generation' })).toBeInTheDocument();
      expect(screen.getAllByText('pending_enquiries.xlsx').length).toBeGreaterThan(0);
    });

    // Switch format to CSV and generate
    fireEvent.click(screen.getByRole('button', { name: /^CSV\b/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Generate CSV' }));

    await waitFor(() => {
      expect(screen.getAllByText('pending_enquiries_dataset.csv').length).toBeGreaterThan(0);
    });

    // Trigger sanitized download verification
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => {
      expect(screen.getByText(/Download ready · SHA-256/i)).toBeInTheDocument();
    });

    // Delete newly created report via confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Delete pending_enquiries_dataset.csv' }));
    await waitFor(() => {
      expect(screen.getByText('Delete report artifact?')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete report' }));
    await waitFor(() => {
      expect(screen.queryByText('pending_enquiries_dataset.csv')).not.toBeInTheDocument();
    });
  });

  it('DA02 RBAC: auditor can inspect and download reports but cannot generate new reports', async () => {
    renderMilestone3App('/reports', { persona: 'auditor' });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Report generation' })).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Generate report' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Generate XLSX' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Download XLSX' })).not.toBeDisabled();
  });

  it('H01–H02 (M13): filters run history, scrubs read-only replay frames, and launches a reviewed rerun', async () => {
    renderMilestone3App('/history');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Execution history' })).toBeInTheDocument();
      expect(screen.getByText('Verification: Partial coverage')).toBeInTheDocument();
      expect(screen.getByText('Accessible count')).toBeInTheDocument();
    });

    // Scrub replay frames backward and forward
    const frameCard = screen.getByTestId('replay-frame-card');
    const initialText = frameCard.textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => {
      expect(screen.getByTestId('replay-frame-card').textContent).not.toBe(initialText);
    });

    // Filter by status -> failed
    fireEvent.change(screen.getByLabelText('Filter run state'), { target: { value: 'failed' } });
    await waitFor(() => {
      expect(screen.getAllByText(/Invoice check/i).length).toBeGreaterThan(0);
    });

    // Launch a fresh reviewed rerun and navigate to live run screen
    fireEvent.click(screen.getByRole('button', { name: 'Rerun reviewed plan' }));
    await waitFor(() => {
      expect(screen.getByText(/Live browser view/i)).toBeInTheDocument();
    });
  });

  it('H03: inspects independent verification checks, loads redacted evidence receipt, and runs read-only recheck', async () => {
    renderMilestone3App(`/runs/${FIXTURE_IDS.runR2408}/verification`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Evidence & verification/i })).toBeInTheDocument();
      expect(screen.getByText('Redacted CRM enquiries snapshot (Pages 1–2)')).toBeInTheDocument();
    });

    const inspectBtns = screen.getAllByRole('button', { name: 'Inspect receipt' });
    fireEvent.click(inspectBtns[0]);
    await waitFor(() => {
      expect(screen.getByText('Redacted JSON receipt')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Run read-only recheck' }));
    await waitFor(() => {
      expect(screen.getByText('Read-only verification recheck complete')).toBeInTheDocument();
    });
  });

  it('E01 (M19): locks retry for unknown effect (ENQ-021) until reconciled, and resolves missing supplier ID (Invoice row 018) with known input', async () => {
    renderMilestone3App('/exceptions');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Exceptions & recovery' })).toBeInTheDocument();
      expect(screen.getByText('Unknown effect')).toBeInTheDocument();
    });

    // Retry must be disabled while effect_state === 'unknown'
    expect(screen.getByRole('button', { name: 'Retry item' })).toBeDisabled();

    // Request reconciliation -> unlocks retry
    const reconcileBtns = screen.getAllByRole('button', { name: 'Request reconciliation' });
    fireEvent.click(reconcileBtns[0]);
    await waitFor(() => {
      expect(screen.getByText(/Reconciliation complete/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry item' })).not.toBeDisabled();
    });

    // Select Invoice row 018 and supply known supplier_id
    fireEvent.click(screen.getByText('Invoice row 018'));
    await waitFor(() => {
      expect(screen.getByLabelText(/Or enter verified supplier_id/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Or enter verified supplier_id/i), {
      target: { value: 'SUP-0412' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply known input' }));

    await waitFor(() => {
      expect(
        screen.getAllByText(/Corrected input applied without re-running verified rows/i).length,
      ).toBeGreaterThan(0);
    });
  });

  it('shows conflicts returned only by the preview for an otherwise eligible receipt', async () => {
    const original = FixtureApiClient.prototype.getRecovery;
    const preview = vi.spyOn(FixtureApiClient.prototype, 'getRecovery').mockImplementation(async function (
      this: FixtureApiClient, ...args
    ) {
      const result = await original.apply(this, args);
      return { ...result, status: 'blocked_conflict' as const, conflict_detected: true,
        conflict_reason: 'External update found during preview' };
    });
    try {
      renderMilestone3App('/changes');
      fireEvent.click(await screen.findByText('Invoice tag update'));
      expect(await screen.findByText('External update found during preview')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Execute compensation' })).toBeDisabled();
    } finally {
      preview.mockRestore();
    }
  });

  it('E02 (M19): blocks compensation on external conflict (CH-032), marks CH-029 unsupported, and executes guarded compensation for CH-031 into a new run', async () => {
    renderMilestone3App('/changes');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Changes & recovery' })).toBeInTheDocument();
      expect(screen.getByText('Automatic recovery blocked')).toBeInTheDocument();
      expect(screen.getByText('Changed externally')).toBeInTheDocument();
    });

    // CH-032 has external conflict -> Execute compensation MUST be disabled
    expect(screen.getByRole('button', { name: 'Execute compensation' })).toBeDisabled();

    // CH-029 is irreversible -> Execute compensation disabled and unsupported banner shown
    fireEvent.click(screen.getByText('External enquiry email dispatch'));
    await waitFor(() => {
      expect(screen.getByText('Compensating recovery unsupported')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Execute compensation' })).toBeDisabled();

    // CH-031 is eligible and conflict-free -> Execute compensation via confirmation dialog
    fireEvent.click(screen.getByText('Invoice tag update'));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Execute compensation' })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Execute compensation' }));
    await waitFor(() => {
      expect(screen.getByText(/Execute compensating recovery for CH-031/i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Launch compensating run' }));

    await waitFor(() => {
      expect(screen.getByText('Compensating run authorized')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Open compensating run' })).toBeInTheDocument();
    });
  });

  it('Failure & conflict guards: FixtureApiClient rejects unknown-effect retry (409), conflict recovery execute (409), stale revision (409), and offline (503)', async () => {
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });

    // Unknown effect retry rejected
    await expect(
      client.resolveException(FIXTURE_IDS.workspaceNorthstar, M3_FIXTURE_IDS.exceptionEnq021, {
        action: 'retry',
        note: 'Attempt premature retry',
      }),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'UNKNOWN_EFFECT_LOCKED' } });

    // Conflict recovery execute rejected
    await expect(
      client.executeRecovery(FIXTURE_IDS.workspaceNorthstar, M3_FIXTURE_IDS.recoveryCh032),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'RECOVERY_CONFLICT' } });

    // Stale revision scenario rejected on mutation
    client.setPreviewScenario('stale_revision');
    await expect(
      client.resolveException(FIXTURE_IDS.workspaceNorthstar, M3_FIXTURE_IDS.exceptionEnq023, {
        action: 'skip',
        note: 'Stale test',
      }),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'STALE_REVISION' } });

    // Offline scenario rejected with 503
    client.setPreviewScenario('offline');
    await expect(client.listDatasets(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
      status: 503,
      problem: { code: 'RUNNER_UNAVAILABLE' },
    });
  });

  it('Strict HTTP mode isolation: HttpApiClient Milestone 3 endpoints never fall back to fixtures on network failure', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;

    try {
      const httpClient = new HttpApiClient('http://127.0.0.1:1');
      await expect(httpClient.listDatasets(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
        status: 503,
        problem: { code: 'RUNNER_UNAVAILABLE' },
      });
      await expect(httpClient.listExceptions(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
        status: 503,
        problem: { code: 'RUNNER_UNAVAILABLE' },
      });
      await expect(httpClient.listChanges(FIXTURE_IDS.workspaceNorthstar)).rejects.toMatchObject({
        status: 503,
        problem: { code: 'RUNNER_UNAVAILABLE' },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
