import { ApiError } from './client';
import { generateIdempotencyKey } from '../types/contracts';
import type { CreateCredentialGrantPayload, UpdateGoalPayload, UpdateSchedulePayload } from './client';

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
export function scheduleBody(p: UpdateSchedulePayload) {
  const end = p.end_date_label ? deadline(p.end_date_label) : undefined;
  const time = p.time_of_day;
  const parts = time?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (p.trigger_type !== 'webhook' && time && !parts) throw inputProblem('Enter a time in HH:mm format.');
  return {
    name: p.name,
    timezone: p.timezone,
    end_at: end,
    max_runs: p.max_runs,
    ...(p.workflow_version_id
      ? { workflow_version_id: p.workflow_version_id, employee_id: p.employee_id, trigger_type: p.trigger_type }
      : { enabled: p.enabled }),
    expression: p.trigger_type === 'cron' && parts ? Number(parts[2]) + ' ' + Number(parts[1]) + ' * * *' : undefined,
    next_due_at:
      p.trigger_type === 'once' && end && time ? dueAt(end.slice(0, 10), time, p.timezone ?? 'UTC') : undefined,
    config: p.misfire_policy
      ? { misfire_policy: p.misfire_policy === 'coalesce' ? 'coalesce_one' : 'skip' }
      : undefined,
  };
}
