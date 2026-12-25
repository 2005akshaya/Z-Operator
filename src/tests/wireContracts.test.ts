import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpApiClient } from '../shared/api/httpClient';
import * as wire from '../shared/api/wireResponses';
import { goalBody, grantBody, scheduleBody } from '../shared/api/wireRequests';

const id = '01234567-89ab-4def-8123-456789abcdef';
const now = '2026-12-20T12:00:00Z';
const base = { id, workspace_id: id, created_at: now, updated_at: now, revision: '1' };
const page = (...items: unknown[]) => ({ items, next_cursor: null, has_more: false });
const accepted = { operation_id: id, state: 'queued', resource_id: null, status_url: null };
const complete = { id, kind: 'report', status: 'complete', result_resource_id: id, error: null };
const api = new HttpApiClient();
function respond(...responses: unknown[]) {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(responses.shift()));
  vi.stubGlobal('fetch', fetch);
  return (i = 0) => JSON.parse(String(fetch.mock.calls[i][1].body));
}
afterEach(() => vi.unstubAllGlobals());
describe('HTTP projections for populated responses', () => {
  it('omits unfiltered dataset selectors and preserves explicit verification filters', async () => {
    respond(page(), page());
    await api.listDatasetRows(id, id, { status: 'all', verification: 'all', limit: 5 });
    await api.listDatasetRows(id, id, { verification: 'unknown' });
    const queries = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url), window.location.origin).search);
    expect(queries).toEqual(['?limit=5', '?verification=unknown']);
  });

  it('unwraps resolutions, recording events and tested skill versions', async () => {
    respond(
      page({ ...base, exception_id: id, member_id: id, reason: 'Reviewed', operation: 'skip' }),
      page({
        ...base,
        recording_id: id,
        seq: 1,
        target: { label: 'Field' },
        action_kind: 'click',
        occurred_at: now,
        value_placeholder: null,
      }),
      page({
        ...base,
        skill_id: id,
        version: 1,
        correction_id: null,
        matcher: { field_keys: ['a'] },
        rules: { summary: 'match' },
        tests: { passed: true, cases: [{ matched: true }] },
        digest: 'a'.repeat(64),
        status: 'draft',
        approved_by: null,
        approved_at: null,
      }),
    );
    expect(await api.listExceptionResolutions(id, id)).toMatchObject([{ action: 'skip' }]);
    expect(await api.listRecordingEvents(id, id)).toMatchObject([{ seq: '1' }]);
    expect(await api.listSkillVersions(id, id)).toMatchObject([{ test_cases_passed: 1 }]);
  });
  it('polls an accepted report and loads the resulting resource', async () => {
    const body = respond(accepted, complete, {
      ...base,
      run_id: id,
      dataset_id: id,
      parameters: { fields: [{ key: 'total' }] },
      format: 'csv',
      status: 'ready',
      verification: 'pass',
      coverage: null,
    });
    const report = await api.createReport(id, id, {
      dataset_id: id,
      format: 'csv',
      output_fields: ['total'],
      include_verification_summary: true,
    });
    expect(report.output_fields).toEqual(['total']);
    expect(body()).toEqual({
      dataset_id: id,
      format: 'csv',
      parameters: { format: 'csv', fields: [{ key: 'total', label: 'total', type: 'string', required: true }] },
    });
  });
  it('rechecks verification without treating an empty check page as success', async () => {
    respond(accepted, complete, page());
    expect(await api.recheckRunVerification(id, id)).toMatchObject({
      checks: [],
      overall: 'unknown',
      checked_at: null,
    });
  });
  it('sends only the reviewed approval digest and reloads the request', async () => {
    const digest = 'a'.repeat(64);
    const body = respond(
      { request_id: id, digest, decision: 'reject' },
      { ...base, run_id: id, digest, diff: { field: 'label' }, status: 'rejected', expires_at: now },
    );
    expect(
      await api.decideApproval(id, id, { nonce: 'ui', plan_digest: digest, decision: 'reject', reason: 'No' }),
    ).toMatchObject({ status: 'rejected' });
    expect(body()).toEqual({ decision: 'reject', digest, reason: 'No' });
  });
  it('does not authorize a recovery without its reviewed digest', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(api.executeRecovery(id, id)).rejects.toThrow(/preview/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps unknown effects blocked and rejects nonzero dry-run writes', () => {
    expect(
      wire.exception.parse({
        ...base,
        code: 'ERROR',
        detail: {},
        status: 'open',
        effect_state: 'unknown',
        allowed_operations: ['retry'],
        run_id: id,
      }),
    ).toMatchObject({ retry_allowed: false });
    expect(
      wire.simulation.safeParse({
        ...base,
        plan_id: id,
        status: 'ready',
        external_writes: 1,
        predicted_changes: [],
        assumptions: [],
        limitations: [],
      }).success,
    ).toBe(false);
  });
  it('maps schedule and goal inputs with explicit deadlines', () => {
    expect(
      scheduleBody({
        trigger_type: 'once',
        time_of_day: '09:00',
        timezone: 'Asia/Kolkata',
        end_date_label: '2027-01-10 / 1 runs',
      }).next_due_at,
    ).toBe('2027-01-10T03:30:00.000Z');
    expect(
      goalBody({
        workflow_version_id: id,
        condition_field: 'count',
        condition_op: 'gte',
        condition_value: '3',
        interval_minutes: 3,
        deadline_label: '2027-01-10',
      }),
    ).toMatchObject({
      condition_spec: { field: 'count', op: 'gte', value: '3' },
      interval_seconds: 180,
      deadline: '2027-01-10T23:59:59.000Z',
    });
    expect(() => grantBody({ member_id: id, allowed_ops: ['read'], expires_at: '2000-01-01' })).toThrow();
  });
  it('keeps malformed records invalid', () => {
    expect(wire.device.safeParse({ id }).success).toBe(false);
    expect(wire.schedule.safeParse({ enabled: true }).success).toBe(false);
  });
});
