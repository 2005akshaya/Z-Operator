import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AppProvider } from '../app/AppProvider';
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


vi.mock('../features/auth/authValidation', async (original) => ({
  ...(await original<typeof import('../features/auth/authValidation')>()),
  recoveryCodeMode: true,
}));

it('registers an email address, shows codes once and routes to offline recovery', async () => {
  const code = 'sample-code-for-render-test';
  const requests: string[] = [];
  renderHttpApp('/auth/register', async (input, init) => {
    const path = String(input);
    if (path.endsWith('/auth/register')) {
      requests.push(JSON.parse(String(init?.body)).email);
      return jsonResponse({ accepted: true, recovery_codes: [code] }, 202);
    }
    return jsonResponse({
      type: 'about:blank', title: 'Sign in', status: 401, detail: 'No session',
      instance: '/api/v1/auth/session', code: 'SESSION_EXPIRED', correlation_id: 'test',
    }, 401);
  });
  fireEvent.change(await screen.findByLabelText(/Full name/i), { target: { value: 'Test Person' } });
  const username = screen.getByLabelText(/Email address/i);
  fireEvent.change(username, { target: { value: 'bad_name' } });
  fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'Example-password-321' } });
  const submit = screen.getByRole('button', { name: 'Create account' });
  fireEvent.click(submit);
  expect(requests).toEqual([]);
  fireEvent.change(username, { target: { value: 'river_42@example.com' } });
  fireEvent.click(submit);
  expect(screen.getByText('Passwords must match.')).toBeInTheDocument();
  expect(requests).toEqual([]);
  fireEvent.change(screen.getByLabelText(/Confirm password/i), {target: {value:'Example-password-321'}});
  fireEvent.click(submit);
  expect(await screen.findByText(code)).toBeInTheDocument();
  expect(requests).toEqual(['river_42@example.com']);
  expect(screen.queryByText('Verify email token')).toBeNull();
  fireEvent.click(screen.getByText('Continue to sign in'));
  fireEvent.click(await screen.findByText('Forgot password?'));
  expect(await screen.findByLabelText(/^Recovery code/i)).toBeInTheDocument();
  expect(screen.queryByText(code)).toBeNull();
});
