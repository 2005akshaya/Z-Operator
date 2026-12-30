import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AppProvider } from '../app/AppProvider';
import { HttpApiClient } from '../shared/api/httpClient';
import { FixtureEventStream } from '../shared/events/eventStream';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const WS_ID = '00000000-0000-4000-8000-000000000101';
const USER_ID = '00000000-0000-4000-8000-000000000201';
const MEMBER_ID = '00000000-0000-4000-8000-000000000301';
const POLICY_ID = '00000000-0000-4000-8000-000000000401';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json' },
  });
}

function buildRoleFetch(roleKey: string, capabilities: string[], recordedUrls: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    recordedUrls.push(url);
    if (url.endsWith('/api/v1/auth/session')) {
      return jsonResponse({
        user: {
          id: USER_ID,
          email: 'member@z3connect.com',
          name: 'Workspace Member',
          locale: 'en',
          timezone: 'UTC',
          status: 'active',
          verified_at: '2026-12-26T00:00:00Z',
        },
        csrf_token: 'csrf-token-123456',
        expires_at: '2027-01-01T00:00:00Z',
        workspaces: [
          {
            id: WS_ID,
            name: 'z3Connect Pilot',
            slug: 'z3connect-pilot',
            kind: 'organization',
            plane: 'cloud',
            status: 'active',
            revision: '1',
          },
        ],
      });
    }
    if (url.endsWith(`/api/v1/workspaces/${WS_ID}/me`)) {
      return jsonResponse({
        member_id: MEMBER_ID,
        workspace_id: WS_ID,
        user_id: USER_ID,
        status: 'active',
        roles: [
          {
            id: '00000000-0000-4000-8000-000000000501',
            key: roleKey,
            label: roleKey,
            builtin: true,
          },
        ],
        capabilities,
        separate_approver_required: true,
        policy_id: POLICY_ID,
        revision: '1',
      });
    }
    if (url.includes(`/api/v1/workspaces/${WS_ID}/notifications`)) {
      return jsonResponse({ items: [], next_cursor: null, has_more: false });
    }
    if (url.includes(`/api/v1/workspaces/${WS_ID}/models/preferences`)) {
      return jsonResponse({
        id: '00000000-0000-4000-8000-000000000601',
        workspace_id: WS_ID,
        created_at: '2026-12-29T10:00:00Z',
        updated_at: '2026-12-29T10:00:00Z',
        revision: '1',
        member_id: MEMBER_ID,
        preference: 'auto',
        model_id: null,
        inference_mode: 'local',
        allowed_providers: ['ollama'],
        limits: {
          max_steps: 40,
          max_pages: 10,
          max_items: 500,
          timeout_seconds: 600,
          max_model_calls: 20,
          max_browser_seconds: 480,
        },
      });
    }
    if (url.includes(`/api/v1/workspaces/${WS_ID}/models/availability`)) {
      return jsonResponse({ items: [], next_cursor: null, has_more: false });
    }
    if (url.endsWith(`/api/v1/workspaces/${WS_ID}/quota`)) {
      return jsonResponse([]);
    }
    if (url.includes(`/api/v1/workspaces/${WS_ID}/sites`)) {
      return jsonResponse({ items: [], next_cursor: null, has_more: false });
    }
    if (url.includes(`/api/v1/workspaces/${WS_ID}/consents`)) {
      return jsonResponse({ items: [], next_cursor: null, has_more: false });
    }
    if (url.includes(`/api/v1/workspaces/${WS_ID}/deletions`)) {
      return jsonResponse({ items: [], next_cursor: null, has_more: false });
    }
    return jsonResponse(
      {
        type: 'https://z-operator.invalid/problems/scope-denied',
        title: 'Forbidden',
        status: 403,
        detail: `Unexpected unauthorized fetch to ${url}`,
        instance: url,
        code: 'SCOPE_DENIED',
        correlation_id: 'corr-unexpected-403',
      },
      403,
    );
  }) as typeof fetch;
}

describe('Production Readiness — Capability-Gated Requests Across Shared Settings Pages', () => {
  it('RBAC-MODELS-01: workflow_editor opens /settings/models with member scope and zero /providers or /runs 403 calls', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(buildRoleFetch('workflow_editor', ['workflow.read', 'workflow.write'], urls));
    const bundle = {
      mode: 'http' as const,
      apiClient: new HttpApiClient('https://api.zoperator.local', 10_000),
      eventStream: new FixtureEventStream(),
      apiBaseUrl: 'https://api.zoperator.local',
    };

    const view = render(
      <AppProvider initialMode="http" initialBundle={bundle}>
        <MemoryRouter initialEntries={['/settings/models']}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );

    await screen.findByText(/Server provider connections are managed by workspace owners and admins/i);
    expect(urls.some((u) => u.includes('/models/preferences?scope=member'))).toBe(true);
    expect(urls.some((u) => u.includes('/providers'))).toBe(false);
    expect(urls.some((u) => u.includes('/runs'))).toBe(false);
    view.unmount();
  });

  it('RBAC-SECURITY-01: operator opens /settings/security without triggering /settings or /policies 403 calls', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(
      buildRoleFetch('operator', ['task.read', 'task.write', 'run.read', 'run.start'], urls),
    );
    const bundle = {
      mode: 'http' as const,
      apiClient: new HttpApiClient('https://api.zoperator.local', 10_000),
      eventStream: new FixtureEventStream(),
      apiBaseUrl: 'https://api.zoperator.local',
    };

    const view = render(
      <AppProvider initialMode="http" initialBundle={bundle}>
        <MemoryRouter initialEntries={['/settings/security']}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );

    await screen.findByText(/Policy snapshots are visible to members with policy, approval, or audit read access/i);
    await waitFor(() => {
      expect(urls.some((u) => u.includes('/consents'))).toBe(true);
    });
    expect(urls.some((u) => u.endsWith(`/workspaces/${WS_ID}/settings`))).toBe(false);
    expect(urls.some((u) => u.includes(`/workspaces/${WS_ID}/policies`))).toBe(false);
    view.unmount();
  });
});
