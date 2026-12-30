import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HttpApiClient } from '../shared/api/httpClient';
import { ClarificationRequired, isApiError } from '../shared/api/client';
import { HttpWebSocketEventStream } from '../shared/events/eventStream';
import { FIXTURE_IDS } from '../shared/api/fixtureData';
import { AppProvider } from '../app/AppProvider';
import { AppRoutes } from '../App';

const WS_ID = FIXTURE_IDS.workspaceNorthstar;
const TASK_ID = '00000000-0000-4000-8000-000000000101';
const PLAN_ID = '00000000-0000-4000-8000-000000000201';
const OP_ID = '00000000-0000-4000-8000-000000000301';
const RUN_ID = FIXTURE_IDS.runR2408;
const CMD_ID = '00000000-0000-4000-8000-000000000401';
const ARTIFACT_ID = '00000000-0000-4000-8000-000000000501';
const CONSENT_ID = '00000000-0000-4000-8000-000000000601';
const VOICE_ID = '00000000-0000-4000-8000-000000000701';
const REPORT_ID = '00000000-0000-4000-8000-000000000801';
const DIGEST = 'a'.repeat(64);

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Request-Id': '00000000-0000-4000-8000-000000009999',
      ...extraHeaders,
    },
  });
}

describe('Z-Operator HTTP Contract Alignment — Document 05 Successful Paths', () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it('handles login, CSRF capture, session renewal, and 401 unauthorized lifecycle callback', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/api/v1/auth/login')) {
        expect(init?.credentials).toBe('include');
        return jsonResponse({
          user: {
            id: FIXTURE_IDS.userOperator,
            email: 'operator@example.test',
            name: 'Asha Rao',
            locale: 'en-IN',
            timezone: 'Asia/Kolkata',
            status: 'active',
            verified_at: '2026-12-23T10:00:00Z',
          },
          csrf_token: 'csrf-live-token-1',
          expires_at: '2026-12-23T18:00:00Z',
          workspaces: [
            {
              id: WS_ID,
              name: 'Northstar workspace',
              slug: 'northstar',
              kind: 'organization',
              plane: 'local',
              status: 'active',
              revision: '4',
            },
          ],
        });
      }
      if (url.endsWith('/api/v1/auth/renew')) {
        expect(headers.get('X-CSRF-Token')).toBe('csrf-live-token-1');
        return jsonResponse({
          user: {
            id: FIXTURE_IDS.userOperator,
            email: 'operator@example.test',
            name: 'Asha Rao',
            locale: 'en-IN',
            timezone: 'Asia/Kolkata',
            status: 'active',
            verified_at: '2026-12-23T10:00:00Z',
          },
          csrf_token: 'csrf-rotated-token-2',
          expires_at: '2026-12-23T19:00:00Z',
          workspaces: [],
        });
      }
      if (url.endsWith(`/api/v1/workspaces/${WS_ID}/`)) {
        return jsonResponse(
          {
            type: 'https://z-operator.invalid/problems/session-expired',
            title: 'Session expired',
            status: 401,
            detail: 'Reauthenticate to continue.',
            instance: `/api/v1/workspaces/${WS_ID}/`,
            code: 'SESSION_EXPIRED',
            correlation_id: '00000000-0000-4000-8000-000000000401',
          },
          401,
        );
      }
      return jsonResponse({ ok: true });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    const onUnauthorized = vi.fn();
    client.setOnUnauthorized(onUnauthorized);

    expect(client.hasCsrfToken()).toBe(false);
    await client.login({ email: 'operator@example.test', password: 'secret-password' });
    expect(client.hasCsrfToken()).toBe(true);

    const renewed = await client.renewSession();
    expect(renewed.csrf_token).toBe('csrf-rotated-token-2');

    await expect(client.getWorkspace(WS_ID)).rejects.toMatchObject({
      status: 401,
      problem: { code: 'SESSION_EXPIRED' },
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(client.hasCsrfToken()).toBe(false);
  });

  it('opens pending questions without fetching a task ID as a plan or selecting an old plan', async () => {
    const requests: string[] = [];
    globalThis.fetch = async input => {
      const route = new URL(String(input)).pathname;
      requests.push(route);
      if (route.endsWith('/plan')) return jsonResponse({
        operation_id: OP_ID, state: 'queued', resource_id: TASK_ID,
        status_url: `/api/v1/workspaces/${WS_ID}/operations/${OP_ID}`,
      }, 202);
      if (route.endsWith('/' + OP_ID)) return jsonResponse({
        id: OP_ID, kind: 'plan_generation', status: 'complete', result_resource_id: null, error: null,
      });
      if (route.endsWith('/clarifications')) return jsonResponse([{
        id: PLAN_ID, task_id: TASK_ID, question: 'Which rows?', required: true, answer: null, answered_at: null,
      }]);
      throw new Error('Unexpected route ' + route);
    };
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-1');
    await expect(client.generatePlan(WS_ID, TASK_ID)).rejects.toBeInstanceOf(ClarificationRequired);
    expect(requests).toHaveLength(3);
  });

  it('aligns TaskCreate wire body, 202 async plan generation + operation polling, and PlanConfirmation', async () => {
    let opPollCount = 0;
    const capturedBodies: Record<string, unknown> = {};

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);

      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/tasks`)) {
        expect(headers.get('Idempotency-Key')).toBeTruthy();
        expect(headers.get('X-CSRF-Token')).toBe('csrf-1');
        capturedBodies.taskCreate = JSON.parse(String(init?.body));
        return jsonResponse(
          {
            id: TASK_ID,
            workspace_id: WS_ID,
            created_at: '2026-12-23T12:00:00Z',
            updated_at: '2026-12-23T12:00:00Z',
            revision: '1',
            owner_id: FIXTURE_IDS.userOperator,
            title: 'Pending CRM enquiries',
            goal: 'Retrieve all pending enquiries',
            locale: 'en',
            privacy: 'internal',
            browser_mode: 'local',
            inference_mode: 'local',
            status: 'draft',
            site_ids: [FIXTURE_IDS.siteCrm],
            inputs: [
              {
                name: 'batch.csv',
                kind: 'artifact',
                privacy: 'internal',
                artifact_id: ARTIFACT_ID,
              },
            ],
            output_spec: {
              fields: [{ key: 'enquiry_id', label: 'enquiry_id', type: 'string', required: true }],
              format: 'xlsx',
              filters: { status: 'pending' },
            },
            limits: {
              max_steps: 40,
              max_pages: 10,
              max_items: 500,
              timeout_seconds: 600,
              max_model_calls: 20,
              max_browser_seconds: 480,
            },
            parent_task_id: null,
          },
          201,
        );
      }

      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}/plan`)) {
        capturedBodies.planReq = JSON.parse(String(init?.body));
        return jsonResponse(
          {
            operation_id: OP_ID,
            state: 'queued',
            resource_id: PLAN_ID,
            status_url: `/api/v1/workspaces/${WS_ID}/operations/${OP_ID}`,
          },
          202,
        );
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/operations/${OP_ID}`)) {
        opPollCount += 1;
        return jsonResponse({
          id: OP_ID,
          kind: 'plan_generation',
          status: opPollCount >= 2 ? 'complete' : 'running',
          result_resource_id: opPollCount >= 2 ? PLAN_ID : null,
          error: null,
        });
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}/plans/${PLAN_ID}`)) {
        return jsonResponse({
          id: PLAN_ID,
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:01:00Z',
          task_id: TASK_ID,
          version: 1,
          intent_revision: '1',
          policy_id: FIXTURE_IDS.policyV4,
          workflow_version_id: null,
          graph: {
            schema_version: 1,
            nodes: [
              {
                key: 'step_1',
                kind: 'navigate',
                depends_on: [],
                title: 'Open approved CRM',
                site_id: FIXTURE_IDS.siteCrm,
                arguments: {},
                expected: { kind: 'url_matches', expected: 'crm.example.test', timeout_ms: 5000 },
                risk_hint: 'read',
              },
            ],
          },
          expected_output: {
            fields: [{ key: 'enquiry_id', label: 'enquiry_id', type: 'string', required: true }],
            format: 'xlsx',
          },
          digest: DIGEST,
          confirmation: 'pending',
        });
      }

      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/tasks/${TASK_ID}/plans/${PLAN_ID}/confirm`)) {
        expect(headers.get('If-Match')).toBe('"1"');
        capturedBodies.confirmReq = JSON.parse(String(init?.body));
        return jsonResponse(
          {
            id: '00000000-0000-4000-8000-000000000999',
            workspace_id: WS_ID,
            created_at: '2026-12-23T12:02:00Z',
            plan_id: PLAN_ID,
            member_id: FIXTURE_IDS.userOperator,
            digest: DIGEST,
            decision: 'confirm',
            expires_at: null,
          },
          201,
        );
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-1');

    const created = await client.createTask(WS_ID, {
      title: 'Pending CRM enquiries',
      prompt: 'Retrieve all pending enquiries',
      language: 'en',
      site_id: FIXTURE_IDS.siteCrm,
      browser_mode: 'local',
      inference_mode: 'local',
      privacy_class: 'internal',
      output_format: 'xlsx',
      output_filter: 'status = pending',
      output_fields: [{ name: 'enquiry_id', type: 'text', required: true }],
      artifact_refs: [{ id: ARTIFACT_ID, name: 'batch.csv' }],
    });
    expect(created.id).toBe(TASK_ID);
    expect(capturedBodies.taskCreate).toMatchObject({
      title: 'Pending CRM enquiries',
      goal: 'Retrieve all pending enquiries',
      locale: 'en',
      privacy: 'internal',
      site_ids: [FIXTURE_IDS.siteCrm],
    });

    const plan = await client.generatePlan(WS_ID, TASK_ID, { ifMatch: '1' });
    expect(opPollCount).toBe(2);
    expect(plan.id).toBe(PLAN_ID);
    expect(plan.steps).toHaveLength(1);
    expect(capturedBodies.planReq).toEqual({ expected_intent_revision: '1' });

    const confirmed = await client.confirmPlan(
      WS_ID,
      TASK_ID,
      PLAN_ID,
      { digest: DIGEST },
      { ifMatch: '1' },
    );
    expect(capturedBodies.confirmReq).toEqual({ digest: DIGEST, decision: 'confirm' });
    expect(confirmed.status).toBe('confirmed');
  });

  it('parses RunSnapshot, EventPage, and 202 CommandReceipt with expected_epoch', async () => {
    const runDto = {
      id: RUN_ID,
      workspace_id: WS_ID,
      created_at: '2026-12-23T12:00:00Z',
      updated_at: '2026-12-23T12:04:00Z',
      revision: '12',
      task_id: TASK_ID,
      plan_id: PLAN_ID,
      owner_id: FIXTURE_IDS.userOperator,
      policy_id: FIXTURE_IDS.policyV4,
      parent_run_id: null,
      kind: 'real',
      status: 'running',
      verification: 'unknown',
      browser_mode: 'local',
      inference_mode: 'local',
      last_seq: '17',
      control_epoch: '3',
      cancel_requested_at: null,
      started_at: '2026-12-23T12:00:05Z',
      ended_at: null,
      deadline: '2026-12-23T13:00:00Z',
      summary: null,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/runs/${RUN_ID}`)) {
        return jsonResponse({
          run: runDto,
          steps: [],
          session: null,
          counts: {
            expected_count: 50,
            observed_count: 48,
            verified_count: 46,
            failed_count: 0,
            unknown_count: 2,
            missing_fields: [],
            limitations: [],
          },
          last_seq: '17',
        });
      }
      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/runs/${RUN_ID}/commands`)) {
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({ command: 'pause', expected_epoch: '3' });
        return jsonResponse(
          {
            id: CMD_ID,
            workspace_id: WS_ID,
            created_at: '2026-12-23T12:05:00Z',
            run_id: RUN_ID,
            command: 'pause',
            status: 'pending',
            expected_revision: '12',
            expected_epoch: '3',
            applied_at: null,
            result_code: null,
          },
          202,
        );
      }
      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/runs/${RUN_ID}/commands/${CMD_ID}`)) {
        return jsonResponse({
          id: CMD_ID,
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:05:00Z',
          run_id: RUN_ID,
          command: 'pause',
          status: 'applied',
          expected_revision: '12',
          expected_epoch: '3',
          applied_at: '2026-12-23T12:05:01Z',
          result_code: 'OK',
        });
      }
      if (method === 'GET' && url.includes(`/api/v1/workspaces/${WS_ID}/runs/${RUN_ID}/events`)) {
        return jsonResponse({
          items: [
            {
              v: 1,
              event_id: '00000000-0000-4000-8000-000000000018',
              workspace_id: WS_ID,
              run_id: RUN_ID,
              seq: '18',
              revision: '13',
              type: 'run.state_changed',
              occurred_at: '2026-12-23T12:05:01Z',
              correlation_id: '00000000-0000-4000-8000-000000009999',
              actor_id: null,
              payload: { status: 'paused', previous: 'running', verification: 'unknown' },
            },
          ],
          next_seq: '18',
          last_seq: '18',
          has_more: false,
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-1');

    const snapshot = await client.getRunSnapshot(WS_ID, RUN_ID);
    expect(snapshot.run.id).toBe(RUN_ID);
    expect(snapshot.last_seq).toBe('17');

    const afterCmd = await client.sendRunCommand(WS_ID, RUN_ID, 'pause', {
      ifMatch: '12',
      expectedEpoch: '3',
    });
    expect(afterCmd.id).toBe(RUN_ID);

    const eventsPage = await client.getRunEventsPage(WS_ID, RUN_ID, { after_seq: '17' });
    expect(eventsPage.items).toHaveLength(1);
    expect(eventsPage.last_seq).toBe('18');
  });

  it('supports multipart POST /artifacts upload and binary report/artifact downloads with ObjectURL cleanup', async () => {
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-download');
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);

      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/artifacts`)) {
        // Must NOT set application/json Content-Type on multipart FormData
        expect(headers.get('Content-Type')).toBeNull();
        expect(init?.body).toBeInstanceOf(FormData);
        const fd = init?.body as FormData;
        expect(fd.get('kind')).toBe('task_input');
        expect(fd.get('privacy')).toBe('internal');
        return jsonResponse(
          {
            id: ARTIFACT_ID,
            workspace_id: WS_ID,
            created_at: '2026-12-23T12:00:00Z',
            kind: 'task_input',
            media_type: 'text/csv',
            bytes: '24',
            digest: DIGEST,
            privacy: 'internal',
            status: 'ready',
            expires_at: null,
          },
          201,
        );
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/reports/${REPORT_ID}/download`)) {
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': 'attachment; filename="../pending_enquiries.xlsx"',
          },
        });
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/artifacts/${ARTIFACT_ID}/download`)) {
        return new Response('enquiry_id,status\nENQ-1,pending\n', {
          status: 200,
          headers: {
            'Content-Type': 'text/csv',
            'Content-Disposition': 'attachment; filename="evidence.csv"',
          },
        });
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-1');

    const file = new File(['enquiry_id,status\nENQ-1,pending'], 'intake.csv', { type: 'text/csv' });
    const uploaded = await client.uploadArtifact(WS_ID, {
      file,
      kind: 'task_input',
      privacy: 'internal',
    });
    expect(uploaded.id).toBe(ARTIFACT_ID);
    expect(uploaded.status).toBe('ready');

    const reportDl = await client.downloadReport(WS_ID, REPORT_ID);
    expect(reportDl.filename).toBe('._pending_enquiries.xlsx');
    expect(reportDl.mime_type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-download');

    const artifactDl = await client.downloadArtifact(WS_ID, ARTIFACT_ID);
    expect(artifactDl.filename).toBe('evidence.csv');
    expect(artifactDl.content).toContain('ENQ-1,pending');
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(2);
  });

  it('aligns async voice transcription (202 -> poll -> GET -> PATCH confirm) and rejects missing audio/consent', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/voice/transcriptions`)) {
        expect(JSON.parse(String(init?.body))).toEqual({
          audio_artifact_id: ARTIFACT_ID,
          locale: 'ta',
          consent_id: CONSENT_ID,
        });
        return jsonResponse(
          { operation_id: OP_ID, state: 'queued', resource_id: VOICE_ID, status_url: null },
          202,
        );
      }
      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/operations/${OP_ID}`)) {
        return jsonResponse({
          id: OP_ID,
          kind: 'voice_transcription',
          status: 'complete',
          result_resource_id: VOICE_ID,
          error: null,
        });
      }
      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/voice/transcriptions/${VOICE_ID}`)) {
        return jsonResponse({
          id: VOICE_ID,
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:00:02Z',
          revision: '1',
          task_id: null,
          locale: 'ta',
          transcript: 'நிலுவையில் உள்ள விசாரணைகளை எடுக்கவும்',
          status: 'ready',
          model_id: null,
          confirmed_at: null,
        });
      }
      if (method === 'PATCH' && url.endsWith(`/api/v1/workspaces/${WS_ID}/voice/transcriptions/${VOICE_ID}`)) {
        expect(JSON.parse(String(init?.body))).toEqual({
          transcript: 'Collect pending enquiries',
          confirm: true,
        });
        return jsonResponse({
          id: VOICE_ID,
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:00:10Z',
          revision: '2',
          task_id: null,
          locale: 'ta',
          transcript: 'Collect pending enquiries',
          status: 'confirmed',
          model_id: null,
          confirmed_at: '2026-12-23T12:00:10Z',
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-1');

    // Without audio_artifact_id / consent_id -> rejected locally in HTTP mode
    await expect(client.createVoiceTranscription(WS_ID, { language: 'ta' })).rejects.toMatchObject({
      status: 422,
      problem: { code: 'VALIDATION_FAILED' },
    });

    const created = await client.createVoiceTranscription(WS_ID, {
      language: 'ta',
      audio_artifact_id: ARTIFACT_ID,
      consent_id: CONSENT_ID,
    });
    expect(created.id).toBe(VOICE_ID);
    expect(created.confirmed).toBe(false);

    const confirmed = await client.updateVoiceTranscription(
      WS_ID,
      VOICE_ID,
      { transcript: 'Collect pending enquiries', confirmed: true },
      { ifMatch: '1' },
    );
    expect(confirmed.confirmed).toBe(true);
  });

  it('blocks mock pairing keys and mock signatures from reaching production HTTP endpoints', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');

    let caughtKey: unknown;
    try {
      await client.createDevicePairing(WS_ID, {
        kind: 'extension',
        name: 'Chrome extension',
        public_key: 'ed25519-extension-pub',
        protocol_version: '1.0',
        capabilities: ['active_tab'],
      });
    } catch (err) {
      caughtKey = err;
    }
    expect(isApiError(caughtKey)).toBe(true);
    expect((caughtKey as { status: number }).status).toBe(400);

    let caughtSig: unknown;
    try {
      await client.exchangeDevicePairing(WS_ID, '00000000-0000-4000-8000-000000000111', {
        challenge: 'ch-1',
        public_key: 'real-key-base64',
        signature: 'sig-verified-local',
        client_nonce: 'n1',
      });
    } catch (err) {
      caughtSig = err;
    }
    expect(isApiError(caughtSig)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HttpWebSocketEventStream authenticates via ticket frame, recovers gaps, and activates REST fallback on close', async () => {
    const sentFrames: Record<string, unknown>[] = [];
    const sockets: MockWebSocket[] = [];

    class MockWebSocket {
      public static readonly CONNECTING = 0;
      public static readonly OPEN = 1;
      public static readonly CLOSING = 2;
      public static readonly CLOSED = 3;
      public readyState = MockWebSocket.CONNECTING;
      public url: string;
      public onopen: (() => void) | null = null;
      public onmessage: ((ev: { data: string }) => void) | null = null;
      public onclose: (() => void) | null = null;
      public onerror: (() => void) | null = null;

      constructor(url: string) {
        this.url = url;
        // Ticket must NEVER appear in WebSocket URL
        expect(url).not.toContain('ticket');
        sockets.push(this);
        setTimeout(() => {
          this.readyState = MockWebSocket.OPEN;
          this.onopen?.();
        }, 0);
      }

      send(data: string) {
        sentFrames.push(JSON.parse(data) as Record<string, unknown>);
      }

      close() {
        this.readyState = MockWebSocket.CLOSED;
      }
    }

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/api/v1/workspaces/${WS_ID}/stream-tickets`)) {
        return jsonResponse({ ticket: 'one-use-ticket-xyz', expires_at: '2026-12-23T12:05:30Z' }, 201);
      }
      if (url.includes(`/api/v1/workspaces/${WS_ID}/runs/${RUN_ID}/events`)) {
        return jsonResponse({
          items: [
            {
              v: 1,
              event_id: '00000000-0000-4000-8000-000000000018',
              workspace_id: WS_ID,
              run_id: RUN_ID,
              seq: '18',
              revision: '13',
              type: 'step.changed',
              occurred_at: '2026-12-23T12:05:01Z',
              correlation_id: '00000000-0000-4000-8000-000000009999',
              actor_id: null,
              payload: { step_id: TASK_ID, status: 'completed', ordinal: 2 },
            },
          ],
          next_seq: '18',
          last_seq: '18',
          has_more: false,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = new HttpApiClient('https://api.example.test');
    const stream = new HttpWebSocketEventStream(client, {
      wsBaseUrl: 'wss://api.example.test',
      restFallbackIntervalMs: 5000,
      baseReconnectDelayMs: 5000,
    });

    const receivedSeqs: string[] = [];
    const states: string[] = [];
    const gaps: string[] = [];
    const fallbackChanges: boolean[] = [];

    const close = stream.subscribeRun(WS_ID, RUN_ID, '17', {
      onEvent: (ev) => receivedSeqs.push(ev.seq),
      onStateChange: (s) => states.push(s),
      onGapDetected: (exp, rec) => gaps.push(`${exp}->${rec}`),
      onRestFallbackChange: (active) => fallbackChanges.push(active),
    });

    await waitFor(() => {
      expect(sentFrames.length).toBeGreaterThanOrEqual(2);
    });

    expect(sentFrames[0]).toEqual({ v: 1, type: 'auth', ticket: 'one-use-ticket-xyz' });
    expect(sentFrames[1]).toMatchObject({ v: 1, type: 'subscribe', run_id: RUN_ID, after_seq: '17' });

    // Deliver seq 19 (skipping 18) -> triggers gap recovery via REST GET /events
    sockets[0]?.onmessage?.({
      data: JSON.stringify({
        v: 1,
        type: 'event',
        subscription_id: sentFrames[1].subscription_id,
        event: {
          v: 1,
          event_id: '00000000-0000-4000-8000-000000000019',
          workspace_id: WS_ID,
          run_id: RUN_ID,
          seq: '19',
          revision: '14',
          type: 'event.redacted',
          occurred_at: '2026-12-23T12:05:02Z',
          correlation_id: '00000000-0000-4000-8000-000000009999',
          actor_id: null,
          payload: {},
        },
      }),
    });

    await waitFor(() => {
      expect(receivedSeqs).toEqual(['18', '19']);
    });
    expect(gaps).toEqual(['18->19']);

    // Simulate WS drop -> REST fallback activates
    sockets[0]?.onclose?.();
    await waitFor(() => {
      expect(fallbackChanges).toContain(true);
      expect(states).toContain('stale');
    });

    close();
  });

  it('AppProvider restores CSRF token via GET /api/v1/auth/session and loads authoritative GET /workspaces/{id}/me roles', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.endsWith('/api/v1/auth/session')) {
        return jsonResponse({
          user: {
            id: FIXTURE_IDS.userOperator,
            email: 'admin@example.test',
            name: 'Priya Admin',
            locale: 'en-IN',
            timezone: 'Asia/Kolkata',
            status: 'active',
            verified_at: '2026-12-23T10:00:00Z',
          },
          csrf_token: 'restored-csrf-via-get-session',
          expires_at: '2026-12-23T19:00:00Z',
          workspaces: [
            {
              id: WS_ID,
              name: 'Northstar workspace',
              slug: 'northstar',
              kind: 'organization',
              plane: 'local',
              status: 'active',
              revision: '4',
            },
          ],
        });
      }
      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/me`)) {
        // Admin-only role: has workspace.manage/members.manage, NO operator or approver capabilities
        return jsonResponse({
          member_id: FIXTURE_IDS.userOperator,
          workspace_id: WS_ID,
          user_id: FIXTURE_IDS.userOperator,
          status: 'active',
          roles: [
            {
              id: '00000000-0000-4000-8000-000000000299',
              key: 'admin',
              label: 'Workspace Admin',
              builtin: true,
            },
          ],
          capabilities: ['workspace.manage', 'members.manage', 'policy.manage', 'audit.read'],
          separate_approver_required: true,
          policy_id: FIXTURE_IDS.policyV4,
          revision: '2',
        });
      }
      // Must NOT call POST /auth/renew without CSRF during bootstrap
      if (method === 'POST' && url.endsWith('/api/v1/auth/renew')) {
        throw new Error('POST /auth/renew should not be invoked during GET /auth/session bootstrap');
      }
      return jsonResponse({ items: [], next_cursor: null, has_more: false });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const httpClient = new HttpApiClient('https://api.example.test');
    const bundle = {
      mode: 'http' as const,
      apiClient: httpClient,
      eventStream: new HttpWebSocketEventStream(httpClient, 'wss://api.example.test'),
      apiBaseUrl: 'https://api.example.test',
    };

    render(
      <AppProvider initialMode="http" initialBundle={bundle}>
        <MemoryRouter initialEntries={['/approvals']}>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );

    // Admin-only projection restores CSRF token cleanly AND blocks /approvals (redirects to /403)
    await waitFor(() => {
      expect(httpClient.hasCsrfToken()).toBe(true);
      expect(screen.getByRole('heading', { name: 'Permission required' })).toBeInTheDocument();
    });
  });

  it.each(['gemini', 'groq', 'ollama'])('preserves the %s verification error during polling', async (provider) => {
    const problem = {
      type: 'about:blank', title: 'Provider unavailable', status: 503,
      detail: provider + ' verification unavailable', instance: '/operations/' + OP_ID,
      code: 'PROVIDER_UNAVAILABLE', correlation_id: OP_ID,
    };
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ operation_id: OP_ID, state: 'queued', resource_id: null, status_url: null }, 202))
      .mockResolvedValueOnce(jsonResponse({ id: OP_ID, kind: 'provider.verify', status: 'failed',
        result_resource_id: null, error: problem })) as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-b3');
    await expect(client.verifyProvider(WS_ID, provider)).rejects.toMatchObject({ status: 503, problem });
  });

  it('validates actual backend-serialized B3 ModelPreferenceDTO, ProviderDTO, RouteRecordDTO, and async 202 verifyProvider', async () => {
    const MODEL_ID = '00000000-0000-4000-8000-000000001101';
    const PROV_ID = '00000000-0000-4000-8000-000000001201';
    const ROUTE_ID = '00000000-0000-4000-8000-000000001301';
    let verifyPollCount = 0;
    let capturedPrefPut: Record<string, unknown> | null = null;
    let providerVerified = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'GET' && url.includes(`/api/v1/workspaces/${WS_ID}/models/preferences`)) {
        // Exact backend ModelPreferenceDTO serialization
        return jsonResponse({
          id: '00000000-0000-4000-8000-000000001001',
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:00:00Z',
          revision: '1',
          member_id: null,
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

      if (method === 'PUT' && url.endsWith(`/api/v1/workspaces/${WS_ID}/models/preferences`)) {
        capturedPrefPut = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          id: '00000000-0000-4000-8000-000000001001',
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:01:00Z',
          revision: '2',
          member_id: null,
          preference: 'explicit',
          model_id: MODEL_ID,
          inference_mode: 'auto',
          allowed_providers: ['ollama', 'gemini'],
          limits: capturedPrefPut.limits,
        });
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/providers`)) {
        // Exact backend PageResponse[ProviderDTO] serialization
        return jsonResponse({
          items: [
            {
              id: PROV_ID,
              workspace_id: WS_ID,
              created_at: '2026-12-23T12:00:00Z',
              updated_at: '2026-12-23T12:02:00Z',
              revision: providerVerified ? '2' : '1',
              provider: 'gemini',
              status: providerVerified ? 'ready' : 'disabled',
              allowed_classes: ['public'],
              verified_at: providerVerified ? '2026-12-23T12:02:00Z' : null,
              quota_config: { daily_requests: '50.000000' },
            },
          ],
          next_cursor: null,
          has_more: false,
        });
      }

      if (method === 'POST' && url.endsWith(`/api/v1/workspaces/${WS_ID}/providers/gemini/verify`)) {
        // Exact backend 202 AcceptedOperationDTO
        return jsonResponse(
          {
            operation_id: OP_ID,
            state: 'queued',
            resource_id: PROV_ID,
            status_url: `/api/v1/workspaces/${WS_ID}/operations/${OP_ID}`,
          },
          202,
        );
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/operations/${OP_ID}`)) {
        verifyPollCount += 1;
        if (verifyPollCount >= 2) {
          providerVerified = true;
        }
        return jsonResponse({
          id: OP_ID,
          kind: 'provider.verify',
          status: verifyPollCount >= 2 ? 'complete' : 'running',
          result_resource_id: verifyPollCount >= 2 ? PROV_ID : null,
          error: null,
        });
      }

      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/runs/${RUN_ID}/model-routes`)) {
        // Exact backend PageResponse[RouteRecordDTO] serialization
        return jsonResponse({
          items: [
            {
              id: ROUTE_ID,
              workspace_id: WS_ID,
              created_at: '2026-12-23T12:03:00Z',
              run_id: RUN_ID,
              task_id: TASK_ID,
              agent_id: null,
              model_id: MODEL_ID,
              modality: 'plan',
              privacy: 'internal',
              route_reason: 'privacy_local_first:synthetic_ollama_local_v1',
              input_tokens: '120',
              output_tokens: '85',
              latency_ms: 42,
              status: 'ok',
            },
          ],
          next_cursor: null,
          has_more: false,
        });
      }

      throw new Error(`Unexpected B3 request: ${method} ${url}`);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-b3');

    // 1. ModelPreferenceDTO -> ModelPreferenceSchema normalization
    const pref = await client.getModelPreferences(WS_ID, { scope: 'workspace' });
    expect(pref.preference).toBe('intelligent_auto');
    expect(pref.inference_mode).toBe('local');
    expect(pref.free_only).toBe(true);
    expect(pref.allowed_providers).toEqual(['ollama']);

    // 2. PUT /models/preferences sends Document 05 wire enums & required limits
    const updatedPref = await client.updateModelPreferences(
      WS_ID,
      {
        preference: 'explicit_model',
        model_id: MODEL_ID,
        inference_mode: 'auto',
        allowed_providers: ['local-ollama', 'gemini'],
        scope: 'workspace',
      },
      { ifMatch: '1' },
    );
    expect(capturedPrefPut).toMatchObject({
      preference: 'explicit',
      model_id: MODEL_ID,
      inference_mode: 'auto',
      allowed_providers: ['ollama', 'gemini'],
      scope: 'workspace',
      limits: { max_steps: 40, max_model_calls: 20 },
    });
    expect(updatedPref.preference).toBe('explicit_model');
    expect(updatedPref.revision).toBe('2');

    // 3. ProviderDTO -> ProviderConnectionSchema normalization
    const provs = await client.listProviders(WS_ID);
    expect(provs.items).toHaveLength(1);
    expect(provs.items[0].provider).toBe('gemini');
    expect(provs.items[0].verification_status).toBe('unverified');

    // 4. Async 202 verifyProvider polls operation & refreshes provider state
    const verifiedProv = await client.verifyProvider(WS_ID, 'gemini');
    expect(verifyPollCount).toBe(2);
    expect(verifiedProv.verification_status).toBe('ready');
    expect(verifiedProv.enabled).toBe(true);
    expect(verifiedProv.last_verified_at).toBe('2026-12-23T12:02:00Z');

    // 5. RouteRecordDTO -> ModelRouteRecordSchema normalization
    const routes = await client.listRunModelRoutes(WS_ID, RUN_ID);
    expect(routes).toHaveLength(1);
    expect(routes[0].step_title).toBe('plan');
    expect(routes[0].model_key).toBe(MODEL_ID);
    expect(routes[0].location).toBe('local');
    expect(routes[0].reason).toContain('privacy_local_first');
  });

  it('preserves non-default model preference limits and provider quota_config when editing unrelated settings', async () => {
    let capturedPrefBody: Record<string, unknown> | null = null;
    let capturedProvBody: Record<string, unknown> | null = null;
    const customLimits = {
      max_steps: 17,
      max_pages: 4,
      max_items: 123,
      timeout_seconds: 180,
      max_model_calls: 9,
      max_browser_seconds: 90,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes(`/api/v1/workspaces/${WS_ID}/models/preferences`)) {
        return jsonResponse({
          id: '00000000-0000-4000-8000-000000001001',
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:00:00Z',
          revision: '3',
          member_id: null,
          preference: 'auto',
          model_id: null,
          inference_mode: 'local',
          allowed_providers: ['ollama'],
          limits: customLimits,
        });
      }
      if (method === 'PUT' && url.endsWith(`/api/v1/workspaces/${WS_ID}/models/preferences`)) {
        capturedPrefBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          id: '00000000-0000-4000-8000-000000001001',
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:01:00Z',
          revision: '4',
          member_id: null,
          preference: 'local',
          model_id: null,
          inference_mode: 'local',
          allowed_providers: ['ollama'],
          limits: capturedPrefBody.limits ?? customLimits,
        });
      }
      if (method === 'GET' && url.endsWith(`/api/v1/workspaces/${WS_ID}/providers`)) {
        return jsonResponse({
          items: [
            {
              id: '00000000-0000-4000-8000-000000001201',
              workspace_id: WS_ID,
              created_at: '2026-12-23T12:00:00Z',
              updated_at: '2026-12-23T12:00:00Z',
              revision: '2',
              provider: 'gemini',
              status: 'ready',
              allowed_classes: ['public'],
              verified_at: null,
              quota_config: { daily_requests: '19' },
            },
          ],
          next_cursor: null,
          has_more: false,
        });
      }
      if (method === 'PUT' && url.endsWith(`/api/v1/workspaces/${WS_ID}/providers/gemini`)) {
        capturedProvBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          id: '00000000-0000-4000-8000-000000001201',
          workspace_id: WS_ID,
          created_at: '2026-12-23T12:00:00Z',
          updated_at: '2026-12-23T12:02:00Z',
          revision: '3',
          provider: 'gemini',
          status: 'ready',
          allowed_classes: ['public', 'internal'],
          verified_at: null,
          quota_config: (capturedProvBody.quota_config as Record<string, string>) ?? { daily_requests: '19' },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const client = new HttpApiClient('https://api.example.test');
    client.setCsrfToken('csrf-pf');

    await client.getModelPreferences(WS_ID, { scope: 'workspace' });
    await client.updateModelPreferences(
      WS_ID,
      { preference: 'local_inference', inference_mode: 'local', allowed_providers: ['ollama'], scope: 'workspace' },
      { ifMatch: '3' },
    );
    expect(capturedPrefBody).toMatchObject({ limits: customLimits });

    await client.listProviders(WS_ID);
    await client.updateProvider(
      WS_ID,
      'gemini',
      { enabled: true, allowed_classes: ['public', 'internal'] },
      { ifMatch: '2' },
    );
    expect(capturedProvBody).toMatchObject({ quota_config: { daily_requests: '19' } });
  });
});
