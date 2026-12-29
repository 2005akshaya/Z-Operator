import { z } from 'zod';
import * as C from '../types/contracts';

// Parse the transport fields used for projection, then validate the complete view model.
// Unknown transport fields are stripped by the output schema.
const str = z.string(),
  num = z.number(),
  dict = z.record(str, z.unknown()),
  strings = z.array(str);
const text = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const stringList = (v: unknown) => (Array.isArray(v) ? v.map(text) : []);
const record = (v: unknown) => dict.safeParse(v).data ?? {};
function adapt<T extends z.ZodType, S extends z.ZodRawShape>(
  view: T,
  fields: S,
  project: (raw: z.output<z.ZodObject<S, z.core.$loose>>) => Record<string, unknown>,
) {
  return z.union([
    view,
    z
      .looseObject(fields)
      .transform((raw): unknown => ({ ...raw, ...project(raw) }))
      .pipe(view),
  ]);
}
export const device = adapt(C.DeviceSchema, { protocol_version: str }, () => ({ fingerprint: 'Unavailable' }));
export const pairing = (workspace_id: string) =>
  adapt(C.PairingSchema, { pairing_id: str, approved_at: str.nullish() }, (r) => ({
    id: r.pairing_id,
    workspace_id,
    created_at: null,
    status: r.approved_at ? 'approved' : 'pending',
  }));
export const session = adapt(
  C.BrowserSessionSchema,
  { current_origin: str.nullish(), device_id: str.nullish(), owner_kind: str, status: str },
  (r) => ({
    device_name: r.device_id ?? r.mode,
    authorized_origin: r.current_origin ?? '',
    current_url: r.current_origin ?? '',
    control_owner: r.owner_kind === 'human' ? 'human' : 'agent',
    status:
      (
        {
          manual: 'auth_handoff',
          closed: 'released',
          expired: 'released',
          reserved: 'disconnected',
          reconciling: 'disconnected',
        } as Record<string, string>
      )[r.status] ?? r.status,
    last_frame_at: r.last_seen_at ?? r.updated_at,
    redacted_rows: [],
  }),
);
export const simulation = adapt(
  C.SimulationSchema,
  { external_writes: z.literal(0), predicted_changes: z.array(dict) },
  (r) => ({
    task_id: null,
    plan_version: null,
    status: r.status === 'ready' ? 'ready' : 'blocked',
    external_writes_performed: r.external_writes,
    predicted_item_count: null,
    predicted_writes: r.predicted_changes.filter(
      (d) =>
        d.would_require_approval === true ||
        ['write', 'sensitive_write', 'reversible_write'].includes(text(d.risk_hint ?? d.risk)) ||
        'after' in d,
    ).length,
    diffs: r.predicted_changes.map((d) => ({
      record_id: text(d.record_id ?? d.step_key ?? d.target),
      field: text(d.field ?? d.action_kind),
      before: text(d.before),
      after: text(d.after ?? d.title),
      risk: C.RiskClassSchema.catch('unknown').parse(d.risk ?? d.risk_hint),
    })),
  }),
);
export const step = adapt(C.RunStepSchema, { ordinal: num, node_key: str, attempt_count: num }, (r) => ({
  index: Math.max(1, r.ordinal),
  title: r.node_key,
  detail: `Attempts · ${r.attempt_count}`,
  status: r.status === 'pending' ? 'queued' : r.status === 'waiting' ? 'paused' : r.status,
  risk: 'unknown',
}));
export const snapshot = z.union([
  C.RunSnapshotSchema,
  z
    .object({
      run: C.RunSchema,
      steps: z.array(step),
      session: session.nullish().transform((s) => s ?? null),
      counts: C.CoverageSchema,
      last_seq: C.UnsignedIntStringSchema,
    })
    .pipe(C.RunSnapshotSchema),
]);
const source = z.object({ origin: str, page_ref: str, observed_at: str });
export const item = adapt(C.RunItemSchema, { item_key: str, state: str, source_ref: source }, (r) => ({
  record_key: r.item_key,
  source_ref: r.source_ref.page_ref,
  status: ['failed', 'unknown'].includes(r.state) ? 'exception' : r.verification === 'pass' ? 'verified' : 'observed',
  effect_state: 'unknown',
  note: r.state,
}));
export const mapping = (runId?: string) =>
  adapt(
    C.FormMappingSchema,
    { field_key: str, target: dict, value_ref: dict.nullish(), confidence: z.coerce.number().nullish() },
    (r) => ({
      run_id: runId ?? null,
      field_name: r.field_key,
      field_label: r.target.label ?? r.field_key,
      required: r.target.required === true,
      input_reference: r.value_ref ? text(r.value_ref.key ?? r.value_ref.ref ?? r.value_ref) : null,
      preview_value: null,
      confidence: r.confidence == null ? null : r.confidence <= 1 ? r.confidence * 100 : r.confidence,
      status: r.status === 'applied' ? 'confirmed' : r.status,
    }),
  );
export const agent = adapt(C.AgentSubtaskSchema, { agent_kind: str, scope: dict }, (r) => ({
  role: r.agent_kind,
  label: r.agent_kind,
  scope_note: text(r.scope),
  status: r.status === 'pending' ? 'waiting' : r.status,
}));
export const approval = adapt(
  C.ApprovalRequestSchema,
  { digest: C.Sha256HexSchema, diff: dict, target: dict.optional() },
  (r) => {
    const rows = Array.isArray(r.diff.rows) ? r.diff.rows.map(record) : [r.diff];
    return {
      code: r.id,
      plan_version: null,
      title: r.action_kind ?? 'Action review',
      summary: text(r.diff),
      origin: text(r.target?.origin ?? r.target),
      risk: 'unknown',
      nonce: '',
      plan_digest: r.digest,
      digest_matches: null,
      affected_count: rows.length,
      assigned_to: r.assigned_reviewer ?? 'Unassigned',
      evidence_snapshot_at: r.created_at,
      decision_reason: null,
      decided_at: null,
      diffs: rows.map((d) => ({
        record: text(d.record ?? d.record_id ?? r.target),
        field: text(d.field ?? r.action_kind),
        before: text(d.before),
        after: text(d.after),
      })),
    };
  },
);
export const dataset = adapt(
  C.DatasetSchema,
  { coverage: C.CoverageSchema, field_schema: z.array(z.object({ key: str })), schema_version: num },
  (r) => {
    const v = r.coverage;
    return {
      ...v,
      run_code: r.run_id,
      schema_version: String(r.schema_version),
      fields: r.field_schema.map((f) => f.key),
      inaccessible_count:
        v.expected_count != null ? Math.max(0, v.expected_count - v.observed_count) : null,
      coverage_percent: v.expected_count ? Math.min(100, (100 * v.observed_count) / v.expected_count) : null,
      partial_coverage: r.status === 'partial' || v.expected_count !== v.observed_count,
    };
  },
);
export const row = adapt(C.DatasetRowSchema, { source_key: str, source_ref: source, values: dict }, (r) => ({
  enquiry_id: r.source_key,
  status: text(r.values.status),
  source_ref: r.source_ref.page_ref,
  observed_at: r.source_ref.observed_at,
  fields: Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, v == null ? null : text(v)])),
}));
export const report = adapt(C.ReportSchema, { parameters: dict, coverage: C.CoverageSchema.nullish() }, (r) => {
  const paramFilters = record(r.parameters.filters);
  const rawIncludeSummary =
    typeof r.parameters.include_verification_summary === 'boolean'
      ? r.parameters.include_verification_summary
      : typeof paramFilters.include_verification_summary === 'boolean'
        ? paramFilters.include_verification_summary
        : true;
  return {
    run_code: r.run_id,
    plan_version: null,
    dataset_name: r.dataset_id ?? '—',
    filename: `${r.id}.${r.format}`,
    partially_verified: r.verification !== 'pass',
    observed_rows: r.coverage?.observed_count ?? 0,
    verified_rows: r.coverage?.verified_count ?? 0,
    expected_count: r.coverage?.expected_count ?? null,
    inaccessible_count:
      r.coverage?.expected_count != null
        ? Math.max(0, r.coverage.expected_count - r.coverage.observed_count)
        : null,
    output_fields: Array.isArray(r.parameters.fields) ? r.parameters.fields.map((f) => text(record(f).key)) : [],
    include_verification_summary: rawIncludeSummary,
    formula_sanitized: true,
    revision: null,
    preview_rows: [],
  };
});
export const replay = adapt(C.ReplayFrameSchema, { occurred_at: str, type: str, payload: dict }, (r) => ({
  timestamp: r.occurred_at,
  time_label: r.occurred_at,
  step_title: text(r.payload.node_key ?? r.type),
  event_type: r.type,
  summary: text(r.payload.summary ?? r.type),
  origin: text(r.payload.origin),
  redacted: r.payload.redacted === true,
  verification: r.payload.verification ?? 'unknown',
}));
export const evidence = adapt(C.EvidenceItemSchema, { source_ref: source, digest: str }, (r) => ({
  title: r.kind,
  source_origin: r.source_ref.origin,
  sha256: r.digest,
  redacted: r.kind === 'redacted_dom',
  size_bytes: null,
  summary: r.source_ref.page_ref,
}));
const check = z.object({
  id: str,
  method: str,
  expected: z.unknown(),
  observed: z.unknown(),
  outcome: C.VerificationStateSchema,
  coverage: C.CoverageSchema,
  verifier: str,
  checked_at: str,
});
export const verification = (runId: string) =>
  z.union([
    C.VerificationReportSchema,
    C.createPageSchema(check)
      .transform((page): unknown => {
        const latest = [...page.items].sort((a, b) => b.checked_at.localeCompare(a.checked_at))[0];
        const checks = page.items.map((r) => ({
          id: r.id,
          name: r.method,
          expected: text(r.expected),
          observed: text(r.observed),
          result: r.outcome,
          detail: r.verifier,
          checked_at: r.checked_at,
        }));
        return {
          run_id: runId,
          run_code: runId,
          overall: checks.some((c) => c.result === 'fail')
            ? 'fail'
            : !page.has_more && checks.length && checks.every((c) => c.result === 'pass')
              ? 'pass'
              : 'unknown',
          summary_title: 'Verification checks',
          summary_detail: page.has_more ? 'Partial results' : `${checks.length} checks`,
          ...(latest?.coverage ?? { expected_count: null, observed_count: 0, verified_count: 0, unknown_count: 0 }),
          checked_at: latest?.checked_at ?? null,
          checks,
        };
      })
      .pipe(C.VerificationReportSchema),
  ]);
export const exception = adapt(
  C.ExceptionItemSchema,
  { code: str, detail: dict, allowed_operations: strings.optional() },
  (r) => {
    const ops = r.allowed_operations ?? [];
    return {
      run_code: r.run_id,
      record_label: r.item_id ?? r.code,
      summary: r.code,
      detail: text(r.detail),
      category: r.effect_state === 'unknown' ? 'reconcile' : ops.includes('correct') ? 'correct' : 'blocked',
      effect_state: r.effect_state === 'none' ? 'no_effect' : r.effect_state === 'failed' ? 'unknown' : r.effect_state,
      retry_allowed: r.effect_state === 'none' && ops.includes('retry'),
      missing_field: r.detail.missing_field ?? null,
      known_input_options: stringList(r.detail.known_input_options),
      preserved_success_count:
        typeof r.detail.preserved_success_count === 'number' ? r.detail.preserved_success_count : null,
    };
  },
);
export const resolution = adapt(C.ExceptionResolutionSchema, { operation: str, member_id: str, reason: str }, (r) => ({
  action: r.operation,
  actor_name: r.member_id,
  note: r.reason,
  resulting_effect_state: record(r.result).effect_state === 'applied' ? 'applied' : 'unknown',
}));
function changes(before: unknown, after: unknown, target: unknown, conflict = false) {
  const a = record(before),
    b = record(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((field) => ({
    field,
    record: text(target),
    earlier_value: text(a[field]),
    expected_after_value: text(b[field]),
    current_value: 'Unknown',
    conflict,
  }));
}
export const change = adapt(C.ChangeReceiptSchema, { target_ref: dict, reversible: z.boolean() }, (r) => ({
  code: r.id,
  run_code: r.run_id,
  title: text(r.target_ref),
  origin: text(r.target_ref.origin),
  action_summary: text(r.effect),
  conflict_detected: false,
  status: r.reversible ? 'eligible' : 'unsupported',
  verified_at: r.created_at,
  proposed_inverse: text(r.compensation_spec),
  conflict_reason: null,
  recovery_id: null,
  recovery_run_id: null,
  revision: null,
  rows: changes(r.before_state, r.after_state, r.target_ref),
}));
export const recovery = adapt(
  C.RecoveryPreviewSchema,
  { preview: dict, digest: C.Sha256HexSchema, status: str },
  (r) => {
    const p = r.preview,
      conflict = r.status === 'conflict' || p.external_conflict === true;
    return {
      change_code: r.change_id,
      original_run_id: p.original_run_id,
      original_run_code: p.original_run_id,
      conflict_detected: conflict,
      status: conflict
        ? 'blocked_conflict'
        : r.status === 'verified'
          ? 'executed'
          : r.status === 'proposed' && p.reversible === true
            ? 'preview'
            : r.status === 'rejected'
              ? 'rejected'
              : 'unsupported',
      conflict_reason: p.conflict_reason ?? null,
      proposed_inverse: text(p.restore_to),
      rows: changes(p.restore_to, p.from_state, p.target_ref, conflict),
      executed_run_id: r.recovery_run_id ?? null,
      decision_reason: p.reason ?? null,
    };
  },
);

export const workflow = adapt(C.WorkflowSchema, { name: str, description: str, status: str }, () => ({
  site_origin: '',
  latest_version_id: null,
  latest_version_number: 0,
  published_version_number: null,
  risk: 'unknown',
  step_count: 0,
}));
function issues(errors: unknown) {
  return stringList(errors).map((message, i) => ({ path: 'graph', code: 'VALIDATION_' + (i + 1), message }));
}
export const validation = adapt(C.WorkflowValidationSchema, { errors: strings, valid: z.boolean() }, (r) => ({
  issues: issues(r.errors),
  checked_at: null,
}));
export const version = adapt(
  C.WorkflowVersionSchema,
  {
    graph: z.looseObject({ nodes: z.array(dict).optional() }),
    input_schema: dict,
    output_schema: dict,
    validation: dict,
  },
  (r) => {
    const fields = (schema: Record<string, unknown>) =>
      Array.isArray(schema.fields) ? schema.fields.map((f) => text(record(f).key ?? f)) : [];
    return {
      nodes: (r.graph.nodes ?? []).map((n) => ({
        ...n,
        title: n.title ?? n.key,
        subtitle: n.subtitle ?? '',
        depends_on: n.depends_on ?? [],
        site_id: typeof n.site_id === 'string' ? n.site_id : null,
        site_origin: n.site_origin ?? null,
        max_items: n.max_items ?? null,
        fields: n.fields ?? [],
        condition_expr: n.condition_expr ?? null,
        branches: Array.isArray(n.branches) ? n.branches : undefined,
        wait_seconds: n.wait_seconds ?? null,
        output_format: n.output_format ?? null,
        risk: n.risk ?? 'unknown',
      })),
      input_fields: fields(r.input_schema),
      output_fields: fields(r.output_schema),
      validation: {
        valid: r.validation.valid === true,
        issues: issues(r.validation.errors),
        warnings: stringList(r.validation.warnings),
        checked_at: r.updated_at,
      },
    };
  },
);
export const template = adapt(C.WorkflowTemplateSchema, { name: str, category: str }, (r) => ({
  code_letter: r.name.slice(0, 1),
  risk_label: 'Review',
  version_label: r.workflow_version_id,
  required_site_origin: '',
}));
export const recording = adapt(C.RecordingSchema, { consent_at: str }, (r) => ({
  site_origin: r.site_id,
  event_count: null,
  redacted_notice: 'Input values are omitted.',
}));
export const event = adapt(C.RecordingEventSchema, { target: dict, seq: num }, (r) => ({
  seq: String(r.seq),
  title: r.action_kind,
  target_summary: text(r.target),
  redacted: true,
}));
function formatWallInZone(iso: string | null | undefined, zone: string): { date: string; time: string } | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  try {
    const shown = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      dateStyle: 'short',
      timeStyle: 'short',
      hourCycle: 'h23',
    }).format(ts);
    const [date, time] = shown.split(' ');
    if (date && time) return { date, time };
  } catch {
    // Fallback to UTC slice if timezone string is unrecognized
  }
  const utcIso = new Date(ts).toISOString();
  return { date: utcIso.slice(0, 10), time: utcIso.slice(11, 16) };
}

export const schedule = adapt(
  C.ScheduleSchema,
  {
    config: dict,
    enabled: z.boolean(),
    trigger_type: str,
    timezone: str.nullish(),
    expression: str.nullish(),
    next_due_at: str.nullish(),
    end_at: str.nullish(),
    revision: str.optional(),
  },
  (r) => {
    const tz = r.timezone ?? 'UTC';
    const [minute, hour] = r.expression?.split(' ') ?? [];
    const dueWall = formatWallInZone(r.next_due_at, tz);
    const endWall = formatWallInZone(r.end_at, tz);
    const isInitialOrStopped =
      !r.enabled &&
      (String(r.revision ?? '1') === '1' || (r.next_due_at == null && r.trigger_type !== 'webhook'));
    return {
      workflow_version_label: r.workflow_version_id,
      trigger_label:
        r.trigger_type === 'webhook'
          ? 'Signed webhook trigger'
          : r.trigger_type === 'once'
            ? 'One-time bounded run'
            : (r.expression ?? 'Recurring · daily'),
      expression: r.expression ?? null,
      time_of_day:
        hour && minute
          ? hour.padStart(2, '0') + ':' + minute.padStart(2, '0')
          : r.trigger_type === 'webhook'
            ? 'On event'
            : (dueWall?.time ?? '09:00'),
      timezone: tz,
      run_date_iso: dueWall?.date ?? null,
      next_due_at: r.next_due_at ?? null,
      end_at: r.end_at ?? null,
      next_due_label: dueWall
        ? `${dueWall.date} ${dueWall.time} (${tz})`
        : r.trigger_type === 'webhook'
          ? (r.enabled ? 'On signed event' : 'Webhook disabled')
          : '—',
      end_date_label: endWall?.date ?? (typeof r.end_at === 'string' ? r.end_at : ''),
      max_runs: r.max_runs ?? null,
      runs_completed: typeof r.config.runs_completed === 'number' ? r.config.runs_completed : null,
      misfire_policy: r.config.misfire_policy === 'skip' ? 'skip' : 'coalesce',
      dst_policy: 'skip_nonexistent_first',
      status: r.enabled ? 'enabled' : isInitialOrStopped ? 'disabled' : 'paused',
      webhook_key_version: 0,
    };
  },
);
export const occurrence = adapt(
  C.ScheduleOccurrenceSchema,
  { occurrence_key: str, due_at: str, payload: dict.nullish() },
  (r) => {
    const runId = typeof r.payload?.run_id === 'string' ? r.payload.run_id : null;
    const reason = typeof r.payload?.reason === 'string' ? r.payload.reason : null;
    return {
      scheduled_at_label: r.due_at,
      run_id: runId,
      run_code: runId ? `R-${runId.slice(-4).toUpperCase()}` : r.occurrence_key,
      outcome: r.payload?.test_trigger === true || r.payload?.dry_run === true ? 'dry_run' : r.status,
      reason,
    };
  },
);
export const webhook = adapt(C.ScheduleWebhookKeySchema, { signing_secret: str }, (r) => ({
  secret: r.signing_secret,
  signature_header: 'X-ZOperator-Signature',
  created_at: r.rotated_at ?? null,
}));
export const goal = adapt(
  C.GoalMonitorSchema,
  { condition_spec: z.object({ field: str, op: str, value: z.unknown() }), interval_seconds: num, deadline: str },
  (r) => {
    const { field, op, value } = r.condition_spec;
    return {
      workflow_version_label: r.workflow_version_id,
      condition_field: field,
      condition_op: op,
      condition_value: text(value),
      condition_summary: [field, op, text(value)].join(' '),
      current_metric_value: null,
      target_baseline_value: Math.max(1, Math.floor(Number(value) || 1)),
      metric_unit_label: field,
      interval_minutes: r.interval_seconds / 60,
      next_check_label: r.next_check_at ?? '—',
      deadline_label: r.deadline,
    };
  },
);
export const monitor = adapt(C.MonitorCheckSchema, { due_at: str, condition_result: dict.nullish() }, (r) => ({
  time_label: r.due_at,
  observed_value:
    typeof r.condition_result?.observed_value === 'number' ? r.condition_result.observed_value : null,
  observed_fields: record(r.condition_result?.observed),
  verification: r.condition_result?.verification ?? 'unknown',
  condition_met: r.condition_result?.met ?? null,
  result_label: r.result ?? r.status,
}));
export const employee = adapt(
  C.DigitalEmployeeSchema,
  {
    name: str,
    allowed_scope: z.object({ workflow_ids: strings.default([]), site_ids: strings.default([]) }),
    limits: dict,
  },
  (r) => ({
    initials: r.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0])
      .join(''),
    summary_line: r.goal,
    workflow_version_id: null,
    workflow_version_label: r.allowed_scope.workflow_ids.join(', '),
    site_origin: r.allowed_scope.site_ids.join(', '),
    browser_mode: null,
    remaining_checks:
      typeof r.limits.remaining_checks === 'number'
        ? r.limits.remaining_checks
        : typeof r.limits.max_daily_runs === 'number'
          ? r.limits.max_daily_runs
          : null,
    max_steps: r.limits.max_steps,
    max_items: r.limits.max_items,
    skill_ids: [],
  }),
);
export const skill = adapt(C.SkillSchema, { site_id: str }, (r) => ({
  site_origin: r.site_id,
  subtitle: '',
  latest_version_number: 0,
  status: r.status === 'active' ? 'approved' : r.status,
}));
export const skillVersion = adapt(C.SkillVersionSchema, { matcher: dict, rules: dict, tests: dict }, (r) => {
  const cases = Array.isArray(r.tests.cases) ? r.tests.cases : [];
  return {
    site_origin: text(r.matcher.site_origin),
    task_kind: text(r.matcher.task_kind),
    field_keys: stringList(r.matcher.field_keys),
    rule_summary: text(r.rules.summary ?? r.rules),
    test_status: r.tests.passed === true ? 'passed' : cases.length ? 'failed' : 'untested',
    test_cases_passed: cases.filter((c) => record(c).matched).length,
    test_cases_total: cases.length,
  };
});
export const candidate = adapt(C.DiscoveryCandidateSchema, { proposal: dict }, (r) => ({
  site_origin: text(r.proposal.site_origin),
  repeat_count: r.proposal.repeat_count ?? 0,
  estimated_minutes_saved: r.proposal.estimated_minutes_saved ?? 0,
  proposed_steps: stringList(r.proposal.steps),
}));
export const correction = adapt(C.CorrectionRecordSchema, { correction: dict }, (r) => ({
  run_code: r.run_id,
  incorrect_mapping: text(r.correction.incorrect_mapping),
  correct_mapping: text(r.correction.correct_mapping),
  persistence: r.correction.persistence ?? 'one_time_fix',
  scope_label: text(r.correction.scope_label),
  site_origin: text(r.correction.site_origin),
  linked_skill_id: null,
}));
export const credential = adapt(
  C.CredentialRefSchema,
  { label: str, storage_mode: z.enum(['local_keyring', 'encrypted_cloud']) },
  (r) => ({
    site_origin: r.site_id,
    alias: r.label,
    storage_mode: r.storage_mode === 'encrypted_cloud' ? 'cloud_vault' : r.storage_mode,
    storage_label: r.storage_mode,
    grants_summary: '',
    device_id: null,
  }),
);
export const grant = adapt(C.CredentialGrantSchema, { member_id: str }, (r) => ({
  member_name: r.member_id,
  member_role: '',
}));
