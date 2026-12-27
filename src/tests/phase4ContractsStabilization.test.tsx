import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpApiClient } from '../shared/api/httpClient';
import * as wire from '../shared/api/wireResponses';
import { TaskIntentWireSchema } from '../shared/types/contracts';

const wsId = '01234567-89ab-4def-8123-456789abcdef';
const runId = '11234567-89ab-4def-8123-456789abcdef';
const taskId = '21234567-89ab-4def-8123-456789abcdef';
const planId = '31234567-89ab-4def-8123-456789abcdef';
const datasetId = '41234567-89ab-4def-8123-456789abcdef';
const stepId = '51234567-89ab-4def-8123-456789abcdef';
const sessionId = '61234567-89ab-4def-8123-456789abcdef';
const now = '2026-12-26T08:00:00Z';

const base = {
  id: wsId,
  workspace_id: wsId,
  created_at: now,
  updated_at: now,
  revision: '1',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phase 4 stabilization contract regressions (B2..B8)', () => {
  it('B2: parses TaskIntentWireSchema and HttpApiClient.listTasks with null output_spec.filters, null format, and null input refs', async () => {
    const nullTaskPayload = {
      ...base,
      id: taskId,
      owner_id: wsId,
      title: 'Scheduled CRM extraction',
      goal: 'Extract open CRM enquiries cleanly.',
      locale: 'en-US',
      privacy: 'internal',
      browser_mode: 'local',
      inference_mode: 'local',
      status: 'planned',
      site_ids: [wsId],
      inputs: [
        {
          name: 'region',
          kind: 'value',
          privacy: 'internal',
          value: 'APAC',
          artifact_id: null,
          credential_id: null,
        },
      ],
      output_spec: {
        format: null,
        fields: [{ key: 'enquiry_id', label: 'Enquiry Id', type: 'string', required: true }],
        filters: null,
      },
      limits: {
        max_steps: 20,
        max_pages: 5,
        max_items: 100,
        timeout_seconds: 120,
        max_model_calls: 10,
        max_browser_seconds: 90,
      },
      parent_task_id: null,
    };

    const parsedWire = TaskIntentWireSchema.parse(nullTaskPayload);
    expect(parsedWire.output_spec.filters).toBeNull();
    expect(parsedWire.output_spec.format).toBeNull();
    expect(parsedWire.inputs[0].artifact_id).toBeNull();

    const populatedTaskPayload = {
      ...nullTaskPayload,
      id: '71234567-89ab-4def-8123-456789abcdef',
      title: 'Manual CRM extraction',
      status: 'draft',
      output_spec: {
        format: 'csv',
        fields: [{ key: 'status', label: 'Status', type: 'string', required: true }],
        filters: { status: 'qualified' },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          items: [nullTaskPayload, populatedTaskPayload],
          next_cursor: null,
          has_more: false,
        }),
      ),
    );
    const api = new HttpApiClient();
    const page = await api.listTasks(wsId);
    expect(page.items).toHaveLength(2);
    expect(page.items[0].output_filter).toBe('');
    expect(page.items[0].output_format).toBe('xlsx');
    expect(page.items[1].output_filter).toBe('status = qualified');
    expect(page.items[1].output_format).toBe('csv');
  });

  it('B3: converts embedded SnapshotDTO steps and session through HttpApiClient.getRun and getRunSnapshot', async () => {
    const backendSnapshot = {
      run: {
        ...base,
        id: runId,
        task_id: taskId,
        plan_id: planId,
        owner_id: wsId,
        policy_id: wsId,
        parent_run_id: null,
        kind: 'real',
        status: 'completed',
        verification: 'pass',
        browser_mode: 'local',
        inference_mode: 'local',
        last_seq: '8',
        control_epoch: '2',
        cancel_requested_at: null,
        started_at: now,
        ended_at: now,
        deadline: now,
        summary: {
          expected_count: 2,
          observed_count: 2,
          verified_count: 2,
          failed_count: 0,
          unknown_count: 0,
          missing_fields: [],
          limitations: [],
        },
      },
      steps: [
        {
          id: stepId,
          workspace_id: wsId,
          created_at: now,
          updated_at: now,
          run_id: runId,
          ordinal: 1,
          node_key: 'extract_enquiries',
          status: 'completed',
          attempt_count: 1,
          started_at: now,
          ended_at: now,
        },
      ],
      session: {
        id: sessionId,
        workspace_id: wsId,
        created_at: now,
        updated_at: now,
        run_id: runId,
        device_id: wsId,
        site_id: wsId,
        credential_id: null,
        mode: 'local',
        status: 'closed',
        control_epoch: '2',
        owner_kind: 'agent',
        session_ref: 'local:playwright',
        current_origin: 'http://127.0.0.1:8123',
        last_seen_at: now,
        expires_at: now,
      },
      counts: {
        expected_count: 2,
        observed_count: 2,
        verified_count: 2,
        failed_count: 0,
        unknown_count: 0,
        missing_fields: [],
        limitations: [],
      },
      last_seq: '8',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(backendSnapshot)),
    );
    const api = new HttpApiClient();

    const run = await api.getRun(wsId, runId);
    expect(run.id).toBe(runId);
    expect(run.status).toBe('completed');

    const snapshot = await api.getRunSnapshot(wsId, runId);
    expect(snapshot.run.id).toBe(runId);
    expect(snapshot.steps).toHaveLength(1);
    expect(snapshot.steps[0]).toMatchObject({
      index: 1,
      title: 'extract_enquiries',
      detail: 'Attempts · 1',
      status: 'completed',
      risk: 'unknown',
    });
    expect(snapshot.session?.id).toBe(sessionId);
    expect(snapshot.session?.authorized_origin).toBe('http://127.0.0.1:8123');
    expect(snapshot.session?.status).toBe('released');

    // Malformed responses must still fail clearly
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ run: { id: 'not-a-uuid' } })),
    );
    await expect(api.getRunSnapshot(wsId, runId)).rejects.toMatchObject({
      problem: { title: 'Response contract validation failed' },
    });
  });

  it('B4 & B5: forwards cursor and status field filter query parameters for dataset rows', async () => {
    const calledUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      calledUrls.push(String(input));
      return Response.json({
        items: [
          {
            id: wsId,
            workspace_id: wsId,
            created_at: now,
            updated_at: now,
            dataset_id: datasetId,
            item_id: null,
            row_index: 0,
            source_key: 'ENQ-101',
            values: { enquiry_id: 'ENQ-101', status: 'qualified' },
            missing_fields: [],
            verification: 'pass',
            source_ref: {
              origin: 'http://127.0.0.1:8123',
              page_ref: '/enquiries',
              observed_at: now,
            },
          },
        ],
        next_cursor: 'cursor-tok-page-2',
        has_more: true,
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new HttpApiClient();

    const page1 = await api.listDatasetRows(wsId, datasetId, {
      cursor: 'cursor-tok-page-1',
      limit: 1,
      status: 'qualified',
      verification: 'pass',
    });

    expect(page1.has_more).toBe(true);
    expect(page1.next_cursor).toBe('cursor-tok-page-2');
    expect(page1.items).toHaveLength(1);

    const calledUrl = new URL(calledUrls[0], window.location.origin);
    expect(calledUrl.searchParams.get('cursor')).toBe('cursor-tok-page-1');
    expect(calledUrl.searchParams.get('limit')).toBe('1');
    expect(calledUrl.searchParams.get('verification')).toBe('pass');
    expect(calledUrl.searchParams.get('field')).toBe('status');
    expect(calledUrl.searchParams.get('op')).toBe('eq');
    expect(calledUrl.searchParams.get('value')).toBe('qualified');
  });

  it('B6: preserves include_verification_summary=false and true in wire.report projection', () => {
    const coverageUnknownExpected = {
      expected_count: null,
      observed_count: 3,
      verified_count: 3,
      failed_count: 0,
      unknown_count: 0,
      missing_fields: [],
      limitations: [],
    };
    const reportFalse = wire.report.parse({
      ...base,
      run_id: runId,
      dataset_id: datasetId,
      artifact_id: wsId,
      format: 'csv',
      status: 'ready',
      verification: 'pass',
      coverage: coverageUnknownExpected,
      parameters: {
        format: 'csv',
        fields: [{ key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true }],
        filters: { include_verification_summary: false },
      },
    });
    expect(reportFalse.include_verification_summary).toBe(false);
    expect(reportFalse.inaccessible_count).toBeNull();

    const reportTrue = wire.report.parse({
      ...base,
      run_id: runId,
      dataset_id: datasetId,
      artifact_id: wsId,
      format: 'pdf',
      status: 'ready',
      verification: 'pass',
      coverage: { ...coverageUnknownExpected, expected_count: 4 },
      parameters: {
        format: 'pdf',
        fields: [{ key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true }],
        filters: { include_verification_summary: true },
      },
    });
    expect(reportTrue.include_verification_summary).toBe(true);
    expect(reportTrue.inaccessible_count).toBe(1);
  });

  it('B8: preserves null instead of fabricating 0 for unmeasured goal, employee, schedule, recording, dataset, and exception metrics', () => {
    const goal = wire.goal.parse({
      ...base,
      owner_id: wsId,
      employee_id: null,
      workflow_version_id: wsId,
      name: 'SLA breach monitor',
      condition_spec: { field: 'open_breaches', op: 'gt', value: 5 },
      interval_seconds: 300,
      deadline: now,
      max_checks: 12,
      checks_done: 3,
      next_check_at: now,
      status: 'active',
    });
    expect(goal.current_metric_value).toBeNull();

    const employee = wire.employee.parse({
      ...base,
      owner_id: wsId,
      name: 'Enquiry Triage Assistant',
      goal: 'Monitor synthetic CRM enquiries.',
      allowed_scope: { site_ids: [], workflow_ids: [] },
      limits: { max_steps: 25, max_pages: 5, max_items: 50, timeout_seconds: 180 },
      status: 'active',
    });
    expect(employee.remaining_checks).toBeNull();

    const schedule = wire.schedule.parse({
      ...base,
      owner_id: wsId,
      workflow_version_id: wsId,
      employee_id: null,
      name: 'Morning sweep',
      trigger_type: 'cron',
      expression: '0 9 * * *',
      timezone: 'UTC',
      next_due_at: now,
      end_at: null,
      max_runs: 10,
      config: { concurrency_policy: 'forbid', misfire_policy: 'coalesce_one' },
      enabled: true,
    });
    expect(schedule.runs_completed).toBeNull();

    const recording = wire.recording.parse({
      ...base,
      owner_id: wsId,
      device_id: wsId,
      site_id: wsId,
      name: 'CRM search capture',
      consent_at: now,
      status: 'stopped',
      workflow_id: null,
      started_at: now,
      stopped_at: now,
    });
    expect(recording.event_count).toBeNull();

    const dataset = wire.dataset.parse({
      ...base,
      run_id: runId,
      name: 'Extracted CRM Rows',
      schema_version: 1,
      field_schema: [{ key: 'enquiry_id', label: 'Enquiry ID', type: 'string', required: true }],
      row_count: 5,
      status: 'ready',
      coverage: {
        expected_count: null,
        observed_count: 5,
        verified_count: 5,
        failed_count: 0,
        unknown_count: 0,
        missing_fields: [],
        limitations: [],
      },
      verification: 'pass',
    });
    expect(dataset.inaccessible_count).toBeNull();

    const exception = wire.exception.parse({
      ...base,
      run_id: runId,
      item_id: null,
      attempt_id: null,
      assigned_to: null,
      code: 'SELECTOR_TIMEOUT',
      severity: 'error',
      status: 'open',
      effect_state: 'none',
      allowed_operations: ['retry', 'skip'],
      detail: {},
      resolved_at: null,
    });
    expect(exception.preserved_success_count).toBeNull();
  });
});
