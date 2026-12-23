import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  compareRevision,
  formatQuotedEtag,
  nextSeq,
  parseBigIntString,
  WorkspaceSchema,
} from '../shared/types/contracts';
import { ALL_FEATURE_IDS, SCREEN_REGISTRY } from '../shared/types/screens';
import { hasCapability, hasRoleAccess, PREVIEW_PERSONAS } from '../shared/security/rbac';
import { FixtureApiClient } from '../shared/api/fixtureClient';
import { HttpApiClient } from '../shared/api/httpClient';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { isApiError } from '../shared/api/client';
import { FixtureEventStream, SequenceGuard } from '../shared/events/eventStream';
import { AppProvider } from '../app/AppProvider';
import { AppRoutes } from '../App';

describe('Z-Operator Milestone 1 Foundation — Contracts, Registry & Security', () => {
  it('preserves all 49 screen groups, 30 features (F01–F30), and 23 mockup frames (M01–M23)', () => {
    expect(SCREEN_REGISTRY).toHaveLength(49);

    const coveredFeatures = new Set(SCREEN_REGISTRY.flatMap((s) => s.featureIds));
    for (const fid of ALL_FEATURE_IDS) {
      expect(coveredFeatures.has(fid)).toBe(true);
    }

    const coveredMockups = new Set(SCREEN_REGISTRY.flatMap((s) => s.mockupFrames));
    for (let i = 1; i <= 23; i++) {
      const frame = `M${String(i).padStart(2, '0')}`;
      expect(coveredMockups.has(frame)).toBe(true);
    }
  });

  it('handles 64-bit decimal revision/sequence strings accurately with BigInt', () => {
    const bigA = '9007199254740993'; // Number.MAX_SAFE_INTEGER + 2
    const bigB = '9007199254740994';
    expect(parseBigIntString(bigA)).toBe(9007199254740993n);
    expect(compareRevision(bigA, bigB)).toBe(-1);
    expect(compareRevision(bigB, bigA)).toBe(1);
    expect(compareRevision(bigA, bigA)).toBe(0);
    expect(nextSeq(bigA)).toBe(bigB);
    expect(formatQuotedEtag('14')).toBe('"14"');

    const parsed = WorkspaceSchema.parse({
      id: FIXTURE_IDS.workspaceNorthstar,
      name: 'Northstar workspace',
      slug: 'northstar-workspace',
      kind: 'organization',
      plane: 'local',
      status: 'active',
      revision: bigB,
    });
    expect(parsed.revision).toBe(bigB);
  });

  it('enforces RBAC separation: admin_only does NOT grant operator execution or approver decisions', () => {
    const admin = PREVIEW_PERSONAS.admin_only;
    expect(hasCapability(admin.capabilities, 'members.manage')).toBe(true);
    expect(hasCapability(admin.capabilities, 'run.start')).toBe(false);
    expect(hasCapability(admin.capabilities, 'approval.decide')).toBe(false);
    expect(hasRoleAccess(admin.roles, ['approver'])).toBe(false);
    expect(hasRoleAccess(admin.roles, ['operator'])).toBe(false);

    const approver = PREVIEW_PERSONAS.approver;
    expect(hasCapability(approver.capabilities, 'approval.decide')).toBe(true);
    expect(hasCapability(approver.capabilities, 'task.write')).toBe(false);
  });

  it('SequenceGuard deduplicates event_id and lower seq and detects sequence gaps', () => {
    const guard = new SequenceGuard('16');
    const makeEvent = (id: string, seq: string) => ({
      v: 1 as const,
      event_id: id,
      run_id: FIXTURE_IDS.runR2408,
      workspace_id: FIXTURE_IDS.workspaceNorthstar,
      seq,
      revision: seq,
      type: 'step.updated',
      occurred_at: '2026-12-23T12:04:01Z',
      correlation_id: '00000000-0000-4000-8000-000000009999',
      actor_id: FIXTURE_IDS.userOperator,
      payload: { summary: 'Step updated' },
    });

    expect(guard.evaluate(makeEvent('e-17', '17'))).toBe('accept');
    expect(guard.evaluate(makeEvent('e-17', '17'))).toBe('duplicate');
    expect(guard.evaluate(makeEvent('e-16', '16'))).toBe('duplicate');
    expect(guard.evaluate(makeEvent('e-19', '19'))).toBe('gap');
    expect(guard.getLastSeq()).toBe('17');
  });
});

describe('Z-Operator Milestone 1 Foundation — Strict Adapter Separation', () => {
  it('FixtureApiClient enforces generic 401 on wrong password, Idempotency-Key conflict, and revoked 403', async () => {
    const client = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: false });

    await expect(
      client.login({ email: 'operator@example.test', password: 'wrongpass' }),
    ).rejects.toMatchObject({ status: 401, problem: { code: 'TOKEN_INVALID' } });

    const session = await client.login({
      email: 'operator@example.test',
      password: 'valid-pilot-password',
    });
    expect(session.user.email).toBe('operator@example.test');

    // Idempotency-Key dedupe and 409 conflict
    const first = await client.createWorkspace(
      { name: 'Ops Sandbox', kind: 'organization' },
      { idempotencyKey: 'idem-ws-1' },
    );
    const replay = await client.createWorkspace(
      { name: 'Ops Sandbox', kind: 'organization' },
      { idempotencyKey: 'idem-ws-1' },
    );
    expect(replay.id).toBe(first.id);

    await expect(
      client.createWorkspace(
        { name: 'Different Payload', kind: 'organization' },
        { idempotencyKey: 'idem-ws-1' },
      ),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'IDEMPOTENCY_CONFLICT' } });

    // Revoked workspace returns 403 SCOPE_DENIED
    await expect(
      client.getWorkspace(FIXTURE_IDS.workspaceRevoked),
    ).rejects.toMatchObject({ status: 403, problem: { code: 'SCOPE_DENIED' } });
  });

  it('HttpApiClient fails cleanly with RFC 9457 ApiError and ZERO silent fallback to fixtures', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const httpClient = new HttpApiClient('http://localhost:9999');
      let caught: unknown;
      try {
        await httpClient.getHealthLive();
      } catch (err) {
        caught = err;
      }
      expect(isApiError(caught)).toBe(true);
      if (isApiError(caught)) {
        expect(caught.status).toBe(503);
        expect(caught.problem.code).toBe('RUNNER_UNAVAILABLE');
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Z-Operator Milestone 1 Foundation — UI Screens & Dev Preview Isolation', () => {
  function renderAppAt(route: string, mode: 'fixture' | 'http' = 'fixture', authenticated = true) {
    const apiClient =
      mode === 'fixture'
        ? new FixtureApiClient({ latencyMs: 0, initialAuthenticated: authenticated })
        : new HttpApiClient('http://127.0.0.1:1');

    const bundle = {
      mode,
      apiClient,
      eventStream: new FixtureEventStream(),
      apiBaseUrl: '',
    };

    return render(
      <AppProvider initialMode={mode} initialBundle={bundle}>
        <MemoryRouter initialEntries={[route]}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );
  }

  it('renders Sign in (A01 / Frame M01) with dev preview toolbar in fixture mode and validates bad credentials', async () => {
    renderAppAt('/auth/login', 'fixture', false);

    expect(screen.getByText('Your browser work, with oversight.')).toBeInTheDocument();
    expect(screen.getByText('Sign in to Z-Operator')).toBeInTheDocument();
    expect(screen.getByTestId('dev-preview-toolbar')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/^Password/i);
    fireEvent.change(passwordInput, { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(screen.getByText(/Invalid credentials/i)).toBeInTheDocument();
    });
  });

  it('NEVER renders development preview controls when apiMode is http', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Network unreachable'));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      renderAppAt('/auth/login', 'http', false);
      await waitFor(() => {
        expect(screen.getByText('Sign in to Z-Operator')).toBeInTheDocument();
        expect(screen.getByText(/HTTP API adapter active/i)).toBeInTheDocument();
      });
      expect(screen.queryByTestId('dev-preview-toolbar')).not.toBeInTheDocument();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renders Offline stale state (SYS / Frame M23) with blocked mutation notice and Reconnect action', async () => {
    renderAppAt('/offline', 'fixture', true);

    await waitFor(() => {
      expect(screen.getByText('Connection lost')).toBeInTheDocument();
      expect(screen.getByText(/Stale view · 12s ago/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/No new action is authorized while offline/i)).toBeInTheDocument();
    expect(screen.getByText('Last-known run state')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reconnect/i })).toBeInTheDocument();
  });

  it('enforces RBAC route guard on /approvals for owner_operator (redirects to /403)', async () => {
    renderAppAt('/approvals', 'fixture', true);

    await waitFor(() => {
      expect(screen.getByText('Permission required')).toBeInTheDocument();
    });
  });

  it('renders Workspaces switcher (A04), purges active stream on switch, and blocks revoked workspace with 403', async () => {
    const apiClient = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: true });
    const eventStream = new FixtureEventStream();
    const closeSpy = vi.spyOn(eventStream, 'closeAll');

    render(
      <AppProvider
        initialMode="fixture"
        initialBundle={{ mode: 'fixture', apiClient, eventStream, apiBaseUrl: '' }}
      >
        <MemoryRouter initialEntries={['/workspaces']}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Northstar workspace' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Archive tenant (revoked access)' })).toBeInTheDocument();
    });

    // Verify responsive shell landmarks exist (skip link, desktop rail, mobile bottom nav)
    expect(screen.getByText('Skip to main content')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Workspace navigation' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Mobile navigation' })).toBeInTheDocument();

    // Attempt access to revoked workspace -> 403 SCOPE_DENIED
    fireEvent.click(screen.getByRole('button', { name: /Attempt access \(403 check\)/i }));
    await waitFor(() => {
      expect(screen.getByText(/Workspace access revoked/i)).toBeInTheDocument();
    });

    // Switch to Personal sandbox -> verifies tenant access & purges streams/cache
    fireEvent.click(screen.getByRole('button', { name: 'Switch workspace' }));
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalled();
    });
  });
});
