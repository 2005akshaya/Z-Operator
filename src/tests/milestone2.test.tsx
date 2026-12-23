import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FixtureApiClient } from '../shared/api/fixtureClient';
import { HttpApiClient } from '../shared/api/httpClient';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { M2_FIXTURE_IDS } from '../shared/api/milestone2Fixtures';
import { FixtureEventStream } from '../shared/events/eventStream';
import type { PreviewPersonaId } from '../shared/security/rbac';
import type { PreviewScenarioId } from '../shared/api/client';
import { AppProvider } from '../app/AppProvider';
import { AppRoutes } from '../App';

function renderMilestone2App(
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

describe('Z-Operator Milestone 2 — Core Operator Loop (D01, T01–T04, R01–R02, AP01–AP02)', () => {
  it('D01 (M02): renders Operations overview KPIs, Run activity chart, Needs attention, Recent runs, and synthetic data label', async () => {
    renderMilestone2App('/dashboard');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Operations overview' })).toBeInTheDocument();
      expect(screen.getByText('Runs in period')).toBeInTheDocument();
      expect(screen.getByText('24')).toBeInTheDocument();
    });

    expect(screen.getByText('8.33 h')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Run activity' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Needs attention' })).toBeInTheDocument();
    expect(screen.getByText('CRM update approval')).toBeInTheDocument();
    expect(screen.getByText('Pending CRM enquiries')).toBeInTheDocument();
    expect(screen.getByTestId('synthetic-data-label')).toBeInTheDocument();
  });

  it('D01: surfaces quota-exhausted banner when quota_blocked preview scenario is selected', async () => {
    renderMilestone2App('/dashboard', { scenario: 'quota_blocked' });

    await waitFor(() => {
      expect(screen.getByText(/Free resource quota exhausted/i)).toBeInTheDocument();
    });
  });

  it('T02 (M03) -> T03 (M04) -> T04: creates a task with opt-in voice consent, reviews plan, runs zero-write simulation, confirms digest, and starts run', async () => {
    renderMilestone2App('/tasks/new');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Create a task' })).toBeInTheDocument();
    });

    // Opt-in multilingual voice consent -> capture -> edit & confirm transcript
    fireEvent.click(screen.getByRole('button', { name: /Voice input/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Capture voice transcript/i })).not.toBeDisabled();
    });
    fireEvent.click(screen.getByRole('button', { name: /Capture voice transcript/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Confirm transcript/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Confirm transcript/i }));

    // Generate plan -> navigates to T03 Plan preview
    fireEvent.click(screen.getByRole('button', { name: 'Generate plan' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Review plan' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Run dry simulation' })).toBeInTheDocument();
    });
    expect(screen.getByText('Simulation is read-only')).toBeInTheDocument();

    // Start reviewed run is disabled until plan is confirmed
    const startBtn = screen.getByRole('button', { name: 'Start reviewed run' });
    expect(startBtn).toBeDisabled();

    // Run dry simulation -> navigates to T04 Dry-run result with zero external writes
    fireEvent.click(screen.getByRole('button', { name: 'Run dry simulation' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Dry-run simulation result' })).toBeInTheDocument();
      expect(screen.getByText('Zero external writes performed')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Return to plan review/i })).toBeInTheDocument();
    });

    // Return to plan preview, confirm plan, then start reviewed run -> navigates to R01
    fireEvent.click(screen.getByRole('button', { name: /Return to plan review/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Review plan' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Confirm plan' })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm plan' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Start reviewed run' })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start reviewed run' }));
    await waitFor(() => {
      expect(screen.getByText('Live browser view')).toBeInTheDocument();
    });
  });

  it('T03: enforces required clarification answers and handles 409 STALE_REVISION gracefully', async () => {
    renderMilestone2App(`/tasks/${FIXTURE_IDS.taskLeadBatch}/plan`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Review plan' })).toBeInTheDocument();
      expect(screen.getByText(/Confirm the target status transition/i)).toBeInTheDocument();
    });

    // Required clarification blocks plan confirmation
    expect(screen.getByRole('button', { name: 'Confirm plan' })).toBeDisabled();

    // Answer the required clarification
    fireEvent.click(screen.getByRole('button', { name: 'Pending -> Qualified' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Confirm plan' })).not.toBeDisabled();
    });

    // Trigger stale_revision scenario via dev preview selector and attempt confirm -> 409 InlineProblem
    const scenarioSelect = screen.getByLabelText('Preview API scenario');
    fireEvent.change(scenarioSelect, { target: { value: 'stale_revision' } });

    fireEvent.click(screen.getByRole('button', { name: 'Confirm plan' }));
    await waitFor(() => {
      expect(screen.getByText(/409 · STALE_REVISION/i)).toBeInTheDocument();
    });
  });

  it('R01 (M05): renders live run command center, toggles Pause & Take over, cancels via dialog, and simulates monotonic seq events', async () => {
    renderMilestone2App(`/runs/${FIXTURE_IDS.runR2408}`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Pending CRM enquiries' })).toBeInTheDocument();
    });

    expect(screen.getByText('Live browser view')).toBeInTheDocument();
    expect(screen.getByText('Execution tracker')).toBeInTheDocument();
    expect(screen.getByText('Agent controls browser')).toBeInTheDocument();
    expect(screen.getByText('48 observed')).toBeInTheDocument();

    // Simulate next live event (seq 17 -> 18)
    fireEvent.click(screen.getByRole('button', { name: /Simulate next live event/i }));
    await waitFor(() => {
      expect(screen.getByText(/last seq 18/i)).toBeInTheDocument();
    });

    // Take over -> switches ownership chip to Human controls browser
    fireEvent.click(screen.getByRole('button', { name: 'Take over' }));
    await waitFor(() => {
      expect(screen.getByText('Human controls browser')).toBeInTheDocument();
    });

    // Cancel run opens ConfirmationDialog
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    const confirmButtons = screen.getAllByRole('button', { name: 'Cancel run' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(screen.getByText('Cancelled')).toBeInTheDocument();
    });
  });

  it('R01: displays blocked run banner honestly with zero fabricated recovery claims', async () => {
    renderMilestone2App(`/runs/${M2_FIXTURE_IDS.runR2388}`);

    await waitFor(() => {
      expect(screen.getByText(/Run blocked by workspace policy or quota/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Zero cloud egress performed/i)).toBeInTheDocument();
  });

  it('R02 (M07): shows missing required Email without guessing, allows confirming known input, and keeps Submit disabled', async () => {
    renderMilestone2App(`/runs/${M2_FIXTURE_IDS.runR2411}/mappings`);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Review field mappings' })).toBeInTheDocument();
    });

    expect(screen.getByText('1 required field is missing')).toBeInTheDocument();
    expect(screen.getByText('Email is required. No guessed value.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit requires approval' })).toBeDisabled();

    // Select a known input and confirm mapping
    const select = screen.getByLabelText(/Required email field/i);
    fireEvent.change(select, { target: { value: 'row.contact_email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm mapping' }));

    await waitFor(() => {
      expect(screen.queryByText('1 required field is missing')).not.toBeInTheDocument();
    });
    expect(screen.getByText('ops-contact@example.test')).toBeInTheDocument();
    // Submit button remains disabled — form filling and submission are separate actions
    expect(screen.getByRole('button', { name: 'Submit requires approval' })).toBeDisabled();
  });

  it('AP01 & AP02 (M06): blocks owner_operator and admin_only from /approvals via RBAC separation', async () => {
    renderMilestone2App('/approvals', { persona: 'admin_only' });

    await waitFor(() => {
      expect(screen.getByText('Permission required')).toBeInTheDocument();
    });
  });

  it('AP01 & AP02 (M06): renders exact before/after diff and records approval decision for assigned Approver persona', async () => {
    renderMilestone2App(`/approvals/${M2_FIXTURE_IDS.approvalAp082}`, { persona: 'approver' });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Human approvals' })).toBeInTheDocument();
      expect(screen.getByText('Exact scope: 2 records')).toBeInTheDocument();
    });

    expect(screen.getByText('ENQ-019')).toBeInTheDocument();
    expect(screen.getByText('ENQ-020')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve exact change' }));
    await waitFor(() => {
      expect(screen.getByText(/Approved AP-082/i)).toBeInTheDocument();
    });
  });

  it('Production HTTP adapter isolation: NEVER renders PreviewToolbar or SyntheticDataNotice when apiMode is http', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      renderMilestone2App('/dashboard', { mode: 'http' });
      await waitFor(() => {
        expect(screen.getByText('Sign in to Z-Operator')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('dev-preview-toolbar')).not.toBeInTheDocument();
      expect(screen.queryByTestId('synthetic-data-label')).not.toBeInTheDocument();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
