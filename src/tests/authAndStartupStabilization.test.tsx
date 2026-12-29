import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AppProvider } from '../app/AppProvider';
import {
  countUnicodeChars,
  validateAccountPassword,
  validateEmailAddress,
  validateSignInPassword,
} from '../features/auth/authValidation';
import { isApiError } from '../shared/api/client';
import { FixtureApiClient } from '../shared/api/fixtureClient';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { HttpApiClient } from '../shared/api/httpClient';
import { FixtureEventStream } from '../shared/events/eventStream';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
});

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json',
      ...(headers ?? {}),
    },
  });
}

function renderHttpApp(initialRoute: string, fetchImpl: typeof fetch, timeoutMs = 15_000) {
  globalThis.fetch = fetchImpl;
  const apiClient = new HttpApiClient('https://api.zoperator.local', timeoutMs);
  const bundle = {
    mode: 'http' as const,
    apiClient,
    eventStream: new FixtureEventStream(),
    apiBaseUrl: 'https://api.zoperator.local',
  };
  return {
    apiClient,
    ...render(
      <AppProvider initialMode="http" initialBundle={bundle}>
        <MemoryRouter initialEntries={[initialRoute]}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    ),
  };
}

describe('Phase 1 & 2 Stabilization — Auth Validation, Session Lifecycle & Startup Resilience', () => {
  it('AUTH-01: uses validator-compatible placeholders and empty defaults in HTTP mode while isolating .test to preview mode', async () => {
    expect(validateEmailAddress('operator@example.test', false)).toMatch(/reserved test domain/i);
    expect(validateEmailAddress('operator@example.test', true)).toBeUndefined();
    expect(validateEmailAddress('operator@z3connect.com', false)).toBeUndefined();

    const unauthFetch = vi.fn(async () =>
      jsonResponse(
        {
          type: 'about:blank',
          title: 'Authentication required',
          status: 401,
          detail: 'Missing session.',
          instance: '/api/v1/auth/session',
          code: 'SESSION_EXPIRED',
          correlation_id: 'corr-401',
        },
        401,
      ),
    );

    const loginView = renderHttpApp('/auth/login', unauthFetch as unknown as typeof fetch);
    const loginEmail = (await screen.findByLabelText(/Email address/i)) as HTMLInputElement;
    const loginPwd = screen.getByLabelText(/^Password/i) as HTMLInputElement;
    expect(loginEmail.value).toBe('');
    expect(loginPwd.value).toBe('');
    expect(loginEmail.placeholder).toBe('name@company.com');
    loginView.unmount();

    const regView = renderHttpApp('/auth/register', unauthFetch as unknown as typeof fetch);
    const regEmail = (await screen.findByLabelText(/Work email/i)) as HTMLInputElement;
    expect(regEmail.value).toBe('');
    expect(regEmail.placeholder).toBe('name@company.com');
    expect(screen.getByText('Use 12 to 128 characters.')).toBeInTheDocument();
    regView.unmount();

    const verifyView = renderHttpApp('/auth/verify', unauthFetch as unknown as typeof fetch);
    const verifyInput = (await screen.findByLabelText(/Verification token/i)) as HTMLInputElement;
    expect(verifyInput.placeholder).toBe('Paste email verification token');
    verifyView.unmount();
  });

  it('AUTH-02: enforces exact 12..128 Unicode code-point password bounds without trimming and keeps sign-in policy separate', async () => {
    const boundaryCases: Array<[number, boolean]> = [
      [0, false],
      [1, false],
      [9, false],
      [10, false],
      [11, false],
      [12, true],
      [13, true],
      [127, true],
      [128, true],
      [129, false],
    ];

    for (const [len, shouldPass] of boundaryCases) {
      const candidate = 'A'.repeat(len);
      const err = validateAccountPassword(candidate);
      if (shouldPass) {
        expect(err, `Expected length ${len} to pass`).toBeUndefined();
      } else {
        expect(err, `Expected length ${len} to fail`).toBeDefined();
      }
    }

    // Separate sign-in policy: 1..128 characters permitted (e.g. legacy 8 or 10 char password), 0 and 129 rejected
    expect(validateSignInPassword('')).toBeDefined();
    expect(validateSignInPassword('short-10ch')).toBeUndefined();
    expect(validateSignInPassword('X'.repeat(128))).toBeUndefined();
    expect(validateSignInPassword('X'.repeat(129))).toBeDefined();

    // Whitespace and multibyte Unicode code points are preserved without trimming
    const paddedTwelve = '  abc12345  ';
    expect(countUnicodeChars(paddedTwelve)).toBe(12);
    expect(validateAccountPassword(paddedTwelve)).toBeUndefined();

    const unicodeTwelve = 'தமிழ்🔑Pass12';
    expect(countUnicodeChars(unicodeTwelve)).toBe(12);
    expect(validateAccountPassword(unicodeTwelve)).toBeUndefined();

    // FixtureApiClient aligns with 12..128 bounds
    const fixture = new FixtureApiClient({ latencyMs: 0, initialAuthenticated: false });
    await expect(
      fixture.register({ email: 'user@z3connect.com', name: 'Test', password: '11-char-pwd' }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      fixture.register({ email: 'user@z3connect.com', name: 'Test', password: paddedTwelve }),
    ).resolves.toEqual({ accepted: true });
  });

  it('submits the visible email when autofill changes it without a React change event', async () => {
    const sent: string[] = [];
    renderHttpApp('/auth/register', async (input, init) => {
      if (String(input).endsWith('/api/v1/auth/register')) {
        sent.push(JSON.parse(String(init?.body)).email);
        return jsonResponse({ accepted: true }, 202);
      }
      return jsonResponse({
        type: 'about:blank', title: 'Authentication required', status: 401,
        detail: 'No session', instance: '/api/v1/auth/session',
        code: 'SESSION_EXPIRED', correlation_id: 'c-401',
      }, 401);
    });
    fireEvent.change(await screen.findByLabelText(/Full name/i), { target: { value: 'QA User' } });
    const email = screen.getByLabelText(/Work email/i) as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'old@example.com' } });
    fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'Example123456' } });
    email.value = 'new+account@example.org';
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByText('Registration request received');
    expect(sent).toEqual(['new+account@example.org']);
  });

  it('AUTH-03: clears edited field error while preserving unrelated errors and suppresses duplicate submit requests', async () => {
    let registerCalls = 0;
    const capturedBodies: Array<Record<string, unknown>> = [];
    let resolvePending!: (res: Response) => void;

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/auth/session')) {
        return Promise.resolve(
          jsonResponse(
            {
              type: 'about:blank',
              title: 'Authentication required',
              status: 401,
              detail: 'No session',
              instance: '/api/v1/auth/session',
              code: 'SESSION_EXPIRED',
              correlation_id: 'c-401',
            },
            401,
          ),
        );
      }
      if (url.endsWith('/api/v1/auth/register')) {
        registerCalls += 1;
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        if (registerCalls === 1) {
          return Promise.resolve(
            jsonResponse(
              {
                type: 'about:blank',
                title: 'Validation failed',
                status: 422,
                detail: 'Request validation failed.',
                instance: '/api/v1/auth/register',
                code: 'VALIDATION_FAILED',
                correlation_id: 'c-422',
                field_errors: [
                  { path: 'email', code: 'value_error', message: 'Backend rejected email domain.' },
                  { path: 'password', code: 'string_too_short', message: 'Backend rejected password.' },
                ],
              },
              422,
            ),
          );
        }
        return new Promise<Response>((resolve) => {
          resolvePending = resolve;
        });
      }
      return Promise.resolve(jsonResponse({}));
    });

    renderHttpApp('/auth/register', fetchMock as unknown as typeof fetch);
    const nameInput = await screen.findByLabelText(/Full name/i);
    const emailInput = screen.getByLabelText(/Work email/i);
    const pwdInput = screen.getByLabelText(/^Password/i);

    const untrimmedPassword = '  ValidPass-1234  ';
    fireEvent.change(nameInput, { target: { value: 'Meera Nair' } });
    fireEvent.change(emailInput, { target: { value: 'meera@z3connect.com' } });
    fireEvent.change(pwdInput, { target: { value: untrimmedPassword } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(screen.getAllByText('Backend rejected email domain.').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Backend rejected password.').length).toBeGreaterThan(0);
    });
    // Password is never echoed in UI problem output
    expect(screen.queryByText(/ValidPass-1234/)).not.toBeInTheDocument();

    // Correcting email clears ONLY email error while preserving password error
    fireEvent.change(emailInput, { target: { value: 'meera.nair@z3connect.com' } });
    expect(screen.queryByText('Backend rejected email domain.')).not.toBeInTheDocument();
    expect(screen.getAllByText('Backend rejected password.').length).toBeGreaterThan(0);

    // Correcting password clears remaining error; double-clicking submit fires only 1 HTTP request
    const updatedUntrimmedPassword = '  UpdatedPass-5678  ';
    fireEvent.change(pwdInput, { target: { value: updatedUntrimmedPassword } });
    expect(screen.queryByText('Backend rejected password.')).not.toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: 'Create account' });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);
    expect(registerCalls).toBe(2);
    expect(capturedBodies[1]?.password).toBe(updatedUntrimmedPassword);

    await act(async () => {
      resolvePending(jsonResponse({ accepted: true }, 202));
    });

    await waitFor(() => {
      expect(screen.getByText('Registration request received')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue to sign in' })).toBeInTheDocument();
    });
  });

  it('AUTH-04 & AUTH-05: routes zero-workspace user to /workspaces, governance-only Owner to /dashboard without /403 loop, and Approver-only to /approvals', async () => {
    const WS_ID = FIXTURE_IDS.workspaceNorthstar;

    // Case A: Newly registered user with 0 workspaces lands on /workspaces empty state
    const zeroWsView = renderHttpApp(
      '/',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/session')) {
          return jsonResponse({
            user: {
              id: FIXTURE_IDS.userOperator,
              email: 'newuser@z3connect.com',
              name: 'New Operator',
              locale: 'en',
              timezone: 'UTC',
              status: 'active',
              verified_at: null,
            },
            csrf_token: 'csrf-zero-ws',
            expires_at: '2026-12-26T20:00:00Z',
            workspaces: [],
          });
        }
        return jsonResponse({ items: [], next_cursor: null, has_more: false });
      }) as unknown as typeof fetch,
    );

    await waitFor(() => {
      expect(screen.getByText('No active workspaces yet')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create your first workspace' })).toBeInTheDocument();
    });
    zeroWsView.unmount();

    // Case B: Newly created workspace Owner (governance capabilities only) opens /dashboard cleanly
    const ownerView = renderHttpApp(
      '/dashboard',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/session')) {
          return jsonResponse({
            user: {
              id: FIXTURE_IDS.userOperator,
              email: 'owner@z3connect.com',
              name: 'Workspace Owner',
              locale: 'en',
              timezone: 'UTC',
              status: 'active',
              verified_at: null,
            },
            csrf_token: 'csrf-owner',
            expires_at: '2026-12-26T20:00:00Z',
            workspaces: [
              {
                id: WS_ID,
                name: 'Owner Workspace',
                slug: 'owner-ws',
                kind: 'organization',
                plane: 'local',
                status: 'active',
                revision: '1',
              },
            ],
          });
        }
        if (url.endsWith(`/api/v1/workspaces/${WS_ID}/me`)) {
          return jsonResponse({
            member_id: FIXTURE_IDS.userOperator,
            workspace_id: WS_ID,
            user_id: FIXTURE_IDS.userOperator,
            status: 'active',
            roles: [{ id: '00000000-0000-4000-8000-000000000291', key: 'owner', label: 'Owner', builtin: true }],
            capabilities: ['workspace.manage', 'members.manage', 'policy.manage', 'audit.read'],
            separate_approver_required: true,
            policy_id: FIXTURE_IDS.policyV4,
            revision: '1',
          });
        }
        if (url.includes(`/api/v1/workspaces/${WS_ID}/dashboard`)) {
          return jsonResponse({
            window_start: '2026-12-19T00:00:00Z',
            window_end: '2026-12-26T00:00:00Z',
            counts: {},
            pending_approvals: 0,
            open_exceptions: 0,
            unread_notifications: 0,
            active_runs: [],
            recent_runs: [],
            quota: [],
            roi: {
              window_start: '2026-12-19T00:00:00Z',
              window_end: '2026-12-26T00:00:00Z',
              completed: 0,
              partial: 0,
              failed: 0,
              eligible_items: 0,
              manual_baseline_minutes: null,
              human_intervention_minutes: null,
              elapsed_minutes: '0',
              time_saved_minutes: null,
              estimated_labor_value: null,
              currency: null,
            },
          });
        }
        return jsonResponse({ items: [], next_cursor: null, has_more: false });
      }) as unknown as typeof fetch,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Operations overview' })).toBeInTheDocument();
      expect(screen.getByText('Governance-only role active')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Continue workspace setup' })).toHaveAttribute('href', '/onboarding');
    });
    ownerView.unmount();

    // Case C: Approver-only user visiting /403 can escape to /approvals without looping back to /403
    const approverView = renderHttpApp(
      '/tasks',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/auth/session')) {
          return jsonResponse({
            user: {
              id: FIXTURE_IDS.userOperator,
              email: 'approver@z3connect.com',
              name: 'Dedicated Approver',
              locale: 'en',
              timezone: 'UTC',
              status: 'active',
              verified_at: '2026-12-26T00:00:00Z',
            },
            csrf_token: 'csrf-approver',
            expires_at: '2026-12-26T20:00:00Z',
            workspaces: [
              {
                id: WS_ID,
                name: 'Approver Workspace',
                slug: 'approver-ws',
                kind: 'organization',
                plane: 'local',
                status: 'active',
                revision: '1',
              },
            ],
          });
        }
        if (url.endsWith(`/api/v1/workspaces/${WS_ID}/me`)) {
          return jsonResponse({
            member_id: FIXTURE_IDS.userOperator,
            workspace_id: WS_ID,
            user_id: FIXTURE_IDS.userOperator,
            status: 'active',
            roles: [{ id: '00000000-0000-4000-8000-000000000292', key: 'approver', label: 'Approver', builtin: true }],
            capabilities: ['approval.read', 'approval.decide'],
            separate_approver_required: true,
            policy_id: FIXTURE_IDS.policyV4,
            revision: '1',
          });
        }
        return jsonResponse({ items: [], next_cursor: null, has_more: false });
      }) as unknown as typeof fetch,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Permission required' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Go to authorized view' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Human approvals' })).toBeInTheDocument();
    });
    approverView.unmount();
  });

  it('AUTH-05 & AUTH-06: rotates session via POST /api/v1/auth/renew on Profile page and communicates SMTP-optional recovery accurately', async () => {
    let renewPostCount = 0;
    const WS_ID = FIXTURE_IDS.workspaceNorthstar;

    const profileView = renderHttpApp(
      '/settings/profile',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (method === 'GET' && url.endsWith('/api/v1/auth/session')) {
          return jsonResponse({
            user: {
              id: FIXTURE_IDS.userOperator,
              email: 'admin@z3connect.com',
              name: 'Admin User',
              locale: 'en',
              timezone: 'Asia/Kolkata',
              status: 'active',
              verified_at: null,
            },
            csrf_token: 'initial-csrf-token',
            expires_at: '2026-12-26T20:00:00Z',
            workspaces: [
              {
                id: WS_ID,
                name: 'Northstar',
                slug: 'northstar',
                kind: 'organization',
                plane: 'local',
                status: 'active',
                revision: '1',
              },
            ],
          });
        }
        if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/me`)) {
          return jsonResponse({
            member_id: FIXTURE_IDS.userOperator,
            workspace_id: WS_ID,
            user_id: FIXTURE_IDS.userOperator,
            status: 'active',
            roles: [{ id: '00000000-0000-4000-8000-000000000291', key: 'owner', label: 'Owner', builtin: true }],
            capabilities: ['workspace.manage', 'members.manage', 'policy.manage', 'audit.read'],
            separate_approver_required: true,
            policy_id: FIXTURE_IDS.policyV4,
            revision: '1',
          });
        }
        if (method === 'POST' && url.endsWith('/api/v1/auth/renew')) {
          renewPostCount += 1;
          expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('initial-csrf-token');
          return jsonResponse({
            user: {
              id: FIXTURE_IDS.userOperator,
              email: 'admin@z3connect.com',
              name: 'Admin User',
              locale: 'en',
              timezone: 'Asia/Kolkata',
              status: 'active',
              verified_at: null,
            },
            csrf_token: 'rotated-csrf-token',
            expires_at: '2026-12-27T04:00:00Z',
            workspaces: [
              {
                id: WS_ID,
                name: 'Northstar',
                slug: 'northstar',
                kind: 'organization',
                plane: 'local',
                status: 'active',
                revision: '1',
              },
            ],
          });
        }
        return jsonResponse({ items: [], next_cursor: null, has_more: false });
      }) as unknown as typeof fetch,
    );

    await waitFor(() => {
      expect(screen.getByText('Active · Email unverified')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Renew session' }));
    await waitFor(() => {
      expect(renewPostCount).toBe(1);
    });
    profileView.unmount();

    // RecoveryPage communicates conditional SMTP behavior accurately
    const recView = renderHttpApp(
      '/auth/recovery',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/api/v1/auth/recovery')) {
          return jsonResponse({ accepted: true }, 202);
        }
        return jsonResponse({ code: 'SESSION_EXPIRED', title: 'No session', detail: '', status: 401, type: 'about:blank', instance: '', correlation_id: 'c1' }, 401);
      }) as unknown as typeof fetch,
    );
    const recEmail = await screen.findByLabelText(/Email address/i);
    fireEvent.change(recEmail, { target: { value: 'admin@z3connect.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send recovery instructions' }));
    await waitFor(() => {
      expect(screen.getByText('Recovery request processed')).toBeInTheDocument();
      expect(screen.getByText(/check your inbox and spam folder/i)).toBeInTheDocument();
    });
    recView.unmount();
  });

  it('PERF-01: renders accessible session-restore status, slow-bootstrap escape controls, and bounded HttpApiClient timeouts', async () => {
    // 1. Bounded request timeout on HttpApiClient
    const hangingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    globalThis.fetch = hangingFetch as unknown as typeof fetch;
    const fastTimeoutClient = new HttpApiClient('https://api.zoperator.local', 40);
    let timeoutErr: unknown;
    try {
      await fastTimeoutClient.getHealthLive();
    } catch (err) {
      timeoutErr = err;
    }
    expect(isApiError(timeoutErr)).toBe(true);
    if (isApiError(timeoutErr)) {
      expect(timeoutErr.status).toBe(504);
      expect(timeoutErr.problem.title).toBe('API request timed out');
    }

    // 2. ProtectedRoute accessible loading text + escape controls when session check hangs
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderHttpApp('/', hangingFetch as unknown as typeof fetch, 30_000);

    expect(screen.getByRole('status')).toHaveTextContent('Restoring workspace session…');

    await act(async () => {
      vi.advanceTimersByTime(2400);
    });

    expect(screen.getByRole('button', { name: 'Retry session check' })).toBeInTheDocument();
    const continueBtn = screen.getByRole('button', { name: 'Continue to sign in' });
    fireEvent.click(continueBtn);

    vi.useRealTimers();
    await waitFor(() => {
      expect(screen.getByText('Sign in to Z-Operator')).toBeInTheDocument();
    });
  });
});
