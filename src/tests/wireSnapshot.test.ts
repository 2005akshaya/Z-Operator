import { HttpApiClient } from '../shared/api/httpClient';
import { expect, it, vi, afterEach } from 'vitest';
import type { ZodType } from 'zod';
import snapshot from '../../docs/decisions/openapi-snapshot-i0.json?raw';
import * as wire from '../shared/api/wireResponses';

type Schema = {
  $ref?: string;
  required?: string[];
  items?: Schema;
  type?: string;
  format?: string;
  enum?: string[];
  default?: unknown;
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
};
const {
  components: { schemas },
}: { components: { schemas: Record<string, Schema> } } = JSON.parse(snapshot);
const id = '01234567-89ab-4def-8123-456789abcdef';

// Generate a populated DTO from the checked-in OpenAPI snapshot. Exercise nullable
// references and supply semantic values for fields described as opaque strings/objects.
function sample(schema: Schema, key = ''): unknown {
  if (schema.$ref) return sample(schemas[schema.$ref.split('/').pop()!], key);
  if (schema.anyOf) return sample(schema.anyOf.find((x) => x.type === 'null') ?? schema.anyOf[0], key);
  if (schema.type === 'null') return null;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  if (schema.format === 'uuid') return id;
  if (schema.format === 'date-time') return '2026-12-01T12:00:00Z';
  if (schema.properties)
    return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, sample(v, k)]));
  if (key === 'digest') return 'a'.repeat(64);
  if (key === 'condition_spec') return sample(schemas.GoalConditionDTO);
  if (key === 'allowed_scope') return sample(schemas.EmployeeScopeDTO);
  if (key === 'preview') return { original_run_id: id, reversible: true };
  if (schema.type === 'object') return {};
  if (schema.type === 'array') return [];
  if (schema.type === 'boolean') return false;
  if (schema.type === 'integer' || schema.type === 'number') return 1;
  return '1';
}
const projections: Record<string, ZodType> = {
  Device: wire.device,
  PairingChallenge: wire.pairing(id),
  BrowserSession: wire.session,
  Simulation: wire.simulation,
  RunStep: wire.step,
  ItemOutcome: wire.item,
  FormMapping: wire.mapping(id),
  AgentSubtask: wire.agent,
  ApprovalRequest: wire.approval,
  Dataset: wire.dataset,
  DatasetRow: wire.row,
  Report: wire.report,
  RunEvent: wire.replay,
  Evidence: wire.evidence,
  Exception: wire.exception,
  ExceptionResolution: wire.resolution,
  ChangeReceipt: wire.change,
  Recovery: wire.recovery,
  Workflow: wire.workflow,
  WorkflowVersion: wire.version,
  WorkflowValidation: wire.validation,
  Template: wire.template,
  Recording: wire.recording,
  RecordingEvent: wire.event,
  Schedule: wire.schedule,
  TriggerOccurrence: wire.occurrence,
  WebhookKey: wire.webhook,
  GoalMonitor: wire.goal,
  MonitorCheck: wire.monitor,
  Employee: wire.employee,
  Skill: wire.skill,
  SkillVersion: wire.skillVersion,
  DiscoveryCandidate: wire.candidate,
  Correction: wire.correction,
  Credential: wire.credential,
  CredentialGrant: wire.grant,
};
it.each(Object.keys(projections))('projects a nonempty %sDTO from OpenAPI', (name) => {
  const view = projections[name];
  const raw = sample(schemas[name + 'DTO']);
  const result = view.safeParse(raw);
  expect(result.success, result.error?.message).toBe(true);
});

const client = new HttpApiClient();
const digest = 'b'.repeat(64);
const version = { nodes: [], input_fields: ['name'], output_fields: ['total'] };
const submissions: Record<string, () => Promise<unknown>> = {
  releaseSession: () => client.releaseSession(id, id, { reason: 'Done', expected_epoch: '1' }),
  updateFormMapping: () =>
    client.updateFormMapping(id, id, { input_reference: 'company', preview_value: 'omitted', status: 'confirmed' }),
  decideApproval: () =>
    client.decideApproval(id, id, { plan_digest: digest, nonce: 'local', decision: 'reject', reason: 'Incorrect' }),
  createReport: () =>
    client.createReport(id, id, {
      dataset_id: id,
      format: 'csv',
      output_fields: ['total'],
      include_verification_summary: true,
    }),
  resolveException: () =>
    client.resolveException(id, id, {
      action: 'correct',
      note: 'Incorrect value',
      corrected_fields: { owner: 'team' },
    }),
  createWorkflow: () =>
    client.createWorkflow(id, { name: 'Review', description: 'Review totals', site_origin: 'https://example.test' }),
  createWorkflowVersion: () => client.createWorkflowVersion(id, id, version),
  updateWorkflowVersion: () => client.updateWorkflowVersion(id, id, id, version),
  convertRecording: () => client.convertRecording(id, id, { name: 'Review', parameter_fields: ['label'] }),
  createSchedule: () =>
    client.createSchedule(id, {
      name: 'Daily',
      workflow_version_id: id,
      trigger_type: 'cron',
      time_of_day: '12:30',
      trigger_label: 'Daily',
      timezone: 'UTC',
      max_runs: 2,
      misfire_policy: 'coalesce',
      end_date_label: '2028-01-01',
    }),
  createGoal: () =>
    client.createGoal(id, {
      name: 'Completed',
      workflow_version_id: id,
      interval_minutes: 5,
      max_checks: 10,
      condition_field: 'pending',
      condition_op: 'eq',
      condition_value: '0',
      deadline_label: '2028-01-01',
    }),
  createEmployee: () =>
    client.createEmployee(id, {
      name: 'Team',
      goal: 'Read totals',
      workflow_version_id: id,
      site_origin: 'https://example.test',
      remaining_checks: 2,
      max_items: 4,
      max_steps: 10,
    }),
  createSkill: () => client.createSkill(id, { name: 'Review', subtitle: 'Label', site_id: id }),
  createSkillVersion: () =>
    client.createSkillVersion(id, id, { task_kind: 'extract', field_keys: ['total'], rule_summary: 'Read total' }),
  createCorrection: () =>
    client.createCorrection(id, {
      run_id: id,
      scope_label: 'Team',
      incorrect_mapping: 'a',
      correct_mapping: 'b',
      persistence: 'one_time_fix',
    }),
  createCredential: () =>
    client.createCredential(id, { alias: 'keyring-label', device_id: id, site_id: id, storage_mode: 'local_keyring' }),
  createCredentialGrant: () =>
    client.createCredentialGrant(id, id, {
      member_id: id,
      allowed_ops: ['use'],
      expires_at: new Date(Date.now() + 3600000).toISOString(),
    }),
  createRole: () =>
    client.createRole(id, {
      key: 'custom',
      label: 'Custom',
      description: 'Local description',
      permissions: ['run.read'],
    }),
  updateRole: () =>
    client.updateRole(id, id, { label: 'Custom', description: 'Local description', permissions: ['run.read'] }),
  executeRecovery: () => client.executeRecovery(id, id, { reviewedDigest: digest }),
  triggerAuthHandoff: () => client.triggerAuthHandoff(id, id),
};

type Route = { requestBody: { content: { 'application/json': { schema: Schema } } } };
const paths: Record<string, Record<string, Route>> = JSON.parse(snapshot).paths;
function checkKeys(schema: Schema, payload: unknown): void {
  if (schema.$ref) return checkKeys(schemas[schema.$ref.split('/').pop()!], payload);
  if (schema.anyOf) return checkKeys(schema.anyOf.find((s) => s.type !== 'null')!, payload);
  if (schema.items && Array.isArray(payload)) for (const value of payload) checkKeys(schema.items, value);
  if (!schema.properties) return;
  expect(payload).toBeTypeOf('object');
  const data = payload as Record<string, unknown>;
  for (const key of schema.required ?? []) expect(data).toHaveProperty(key);
  for (const key of Object.keys(data)) {
    expect(schema.properties).toHaveProperty(key);
    checkKeys(schema.properties[key], data[key]);
  }
}
afterEach(() => vi.restoreAllMocks());
it.each(Object.keys(submissions))('%s sends only the declared OpenAPI request keys', async (name) => {
  vi.spyOn(client, 'listConsents').mockResolvedValue([
    {
      id,
      workspace_id: id,
      kind: 'correction_learning',
      granted: true,
      scope_label: 'Team',
      updated_at: '2026-12-20T12:00:00Z',
    },
  ]);
  vi.spyOn(client, 'getWorkflowVersion').mockResolvedValue(wire.version.parse(sample(schemas.WorkflowVersionDTO)));
  const workflow = wire.workflow.parse(sample(schemas.WorkflowDTO));
  vi.spyOn(client, 'listWorkflows').mockResolvedValue({
    items: [{ ...workflow, latest_version_id: id }],
    has_more: false,
    next_cursor: null,
  });
  vi.spyOn(client, 'listSites').mockResolvedValue({
    items: [
      {
        id,
        workspace_id: id,
        revision: '1',
        label: 'Site',
        enabled: true,
        created_at: '2026-12-20T12:00:00Z',
        updated_at: '2026-12-20T12:00:00Z',
        origin: 'https://example.test',
        capabilities: [],
        restrictions: { max_pages: 1, allow_frames: false, allowed_paths: [] },
      },
    ],
    has_more: false,
    next_cursor: null,
  });
  // Stop at the transport boundary. No live mutations or follow-up polling.
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}, { status: 400 }));
  await expect(submissions[name]()).rejects.toMatchObject({ status: 400 });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = fetch.mock.calls[0];
  const path = Object.keys(paths).find((p) => p.replace(/\{[^}]+\}/g, id) === String(url));
  expect(path).toBeDefined();
  const route = paths[path!][init!.method!.toLowerCase()];
  checkKeys(route.requestBody.content['application/json'].schema, JSON.parse(String(init!.body)));
});
