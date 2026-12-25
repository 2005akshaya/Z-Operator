import { ApiError } from './client';
import { generateIdempotencyKey } from '../types/contracts';
import type { CreateCredentialGrantPayload, UpdateGoalPayload, UpdateSchedulePayload, UpdateWorkflowVersionPayload } from './client';

// Surface client-side validation through the same visible problem UI as HTTP errors.
export function inputProblem(detail: string) {
  return new ApiError({
    type: 'about:blank',
    title: 'Check the request',
    status: 422,
    detail,
    instance: window.location.pathname,
    code: 'VALIDATION_FAILED',
    correlation_id: generateIdempotencyKey(),
  });
}

export const fields = (keys: string[]) => keys.map((key) => ({ key, label: key, type: 'string', required: true }));

export function grantBody(p: CreateCredentialGrantPayload) {
  const seconds = p.expires_at == null ? undefined : Math.floor((Date.parse(p.expires_at) - Date.now()) / 1000);
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 300 || seconds > 2592000))
    throw inputProblem('Grants must expire in 5 minutes to 30 days.');
  return { member_id: p.member_id, allowed_ops: p.allowed_ops, expires_in_seconds: seconds };
}

function deadline(label: string) {
  const date = label.split(' / ')[0].trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(date)) return new Date(date).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw inputProblem('Enter a date in YYYY-MM-DD format.');
  return new Date(date + 'T23:59:59Z').toISOString();
}
export function goalBody(p: UpdateGoalPayload) {
  const create = 'workflow_version_id' in p;
  return {
    name: p.name,
    interval_seconds: p.interval_minutes === undefined ? undefined : p.interval_minutes * 60,
    deadline: p.deadline_label ? deadline(p.deadline_label) : undefined,
    max_checks: p.max_checks,
    ...(create
      ? {
          workflow_version_id: p.workflow_version_id,
          employee_id: p.employee_id,
          condition_spec: { field: p.condition_field, op: p.condition_op, value: p.condition_value },
        }
      : { status: p.status }),
  };
}

// Resolve the chosen wall clock in the schedule timezone, including non-hour offsets.
function dueAt(day: string, time: string, zone: string) {
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
  });
  const wall = day + ' ' + time;
  const utc = Date.parse(day + 'T' + time + ':00Z');
  let instant = utc;
  for (let i = 0; i < 3; i++) {
    const shown = clock.format(instant);
    if (shown === wall) return new Date(instant).toISOString();
    instant += utc - Date.parse(shown.replace(' ', 'T') + ':00Z');
  }
  throw inputProblem('Choose a valid local time for this timezone.');
}
// Send only the fields the user edited. The API replaces config as a whole.
export function scheduleBody(p: UpdateSchedulePayload) {
  const original = p.source;
  const changedTime = !original || (p.time_of_day !== undefined && p.time_of_day !== original.time_of_day);
  const changedZone = p.timezone !== original?.timezone;
  const changedEnd = p.end_date_label !== original?.end_date_label;
  const rescheduleOnce = p.trigger_type === 'once' && (changedTime || changedZone || changedEnd);
  const end = (changedEnd || rescheduleOnce) && p.end_date_label ? deadline(p.end_date_label) : undefined;
  const time = changedTime || rescheduleOnce ? p.time_of_day : undefined;
  const parts = time?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (p.trigger_type !== 'webhook' && time && !parts) throw inputProblem('Enter a time in HH:mm format.');
  return {
    name: p.name,
    timezone: changedZone ? p.timezone : undefined,
    end_at: changedEnd ? end : undefined,
    max_runs: p.max_runs,
    ...(p.workflow_version_id
      ? { workflow_version_id: p.workflow_version_id, employee_id: p.employee_id, trigger_type: p.trigger_type }
      : { enabled: p.enabled }),
    expression: p.trigger_type === 'cron' && parts ? Number(parts[2]) + ' ' + Number(parts[1]) + ' * * *' : undefined,
    next_due_at:
      p.trigger_type === 'once' && end && time ? dueAt(end.slice(0, 10), time, p.timezone ?? 'UTC') : undefined,
    config: p.misfire_policy && p.misfire_policy !== original?.misfire_policy
      ? { ...original?.config, misfire_policy: p.misfire_policy === 'coalesce' ? 'coalesce_one' : 'skip' }
      : undefined,
  };
}

// A graph PATCH replaces the full graph. Apply only visible edits to the
// original nodes so UI defaults never overwrite transport-only properties.
export function workflowBody(p: UpdateWorkflowVersionPayload) {
  const source = p.source;
  const originals = new Map(source?.graph?.nodes?.map(node => [node.key, node]));
  const visible = new Map(source?.nodes.map(node => [node.key, node]));
  const nodes = p.nodes.map(node => {
    const raw = originals.get(node.key);
    const before = visible.get(node.key);
    if (!raw || !before) return node;
    const edited = { ...raw };
    for (const key of Object.keys(node) as Array<keyof typeof node>) {
      if (JSON.stringify(node[key]) !== JSON.stringify(before[key])) edited[key] = node[key];
    }
    return edited;
  });

  function schema(keys: string[] | undefined, original?: Record<string, unknown>) {
    if (!keys) return undefined;
    const definitions = Array.isArray(original?.fields) ? original.fields : [];
    return {
      ...original,
      fields: fields(keys).map(field => definitions.find(def => def?.key === field.key) ?? field),
    };
  }

  return {
    graph: { ...(source?.graph ?? { schema_version: 1 }), nodes },
    input_schema: schema(p.input_fields, source?.input_schema),
    output_schema: schema(p.output_fields, source?.output_schema),
  };
}
