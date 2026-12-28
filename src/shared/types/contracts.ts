import { z } from 'zod';

// --- Primitives & Wire Validation (Document 05 §1 & §2) ---

export const UuidSchema = z.string().uuid();
export const TimestampSchema = z.string().min(1);
export const DecimalStringSchema = z.string().regex(/^-?\d+(\.\d{1,6})?$/, 'Invalid decimal string');
export const UnsignedIntStringSchema = z.string().regex(/^\d+$/, 'Must be a nonnegative decimal integer string');
export const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Invalid SHA-256 hex digest');

export const PrivacyClassSchema = z.enum(['public', 'internal', 'confidential', 'restricted']);
export type PrivacyClass = z.infer<typeof PrivacyClassSchema>;

export const BrowserModeSchema = z.enum(['local', 'cloud']);
export type BrowserMode = z.infer<typeof BrowserModeSchema>;

export const InferenceModeSchema = z.enum(['local', 'cloud', 'auto']);
export type InferenceMode = z.infer<typeof InferenceModeSchema>;

export const RunStateSchema = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'paused',
  'manual_takeover',
  'retrying',
  'reconciling',
  'verifying',
  'completed',
  'partial',
  'failed',
  'blocked',
  'cancelled',
  'expired',
]);
export type RunState = z.infer<typeof RunStateSchema>;

export const TERMINAL_RUN_STATES: ReadonlySet<RunState> = new Set([
  'completed',
  'partial',
  'failed',
  'blocked',
  'cancelled',
  'expired',
]);

export const VerificationStateSchema = z.enum(['pass', 'fail', 'unknown']);
export type VerificationState = z.infer<typeof VerificationStateSchema>;

export const RiskClassSchema = z.enum(['read', 'reversible_write', 'sensitive_write', 'unknown']);
export type RiskClass = z.infer<typeof RiskClassSchema>;

export const EffectStateSchema = z.enum(['not_started', 'no_effect', 'applied', 'unknown', 'compensated']);
export type EffectState = z.infer<typeof EffectStateSchema>;

export const ActionKindSchema = z.enum([
  'navigate',
  'observe',
  'scroll',
  'click',
  'type',
  'select',
  'read',
  'extract',
  'wait',
  'screenshot',
  'download',
  'auth_handoff',
  'submit',
  'checkpoint',
]);
export type ActionKind = z.infer<typeof ActionKindSchema>;

// --- RFC 9457 Problem Details (Document 05 §4) ---

export const FieldErrorSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldErrorSchema>;

export const ProblemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string(),
  code: z.string(),
  correlation_id: z.string(),
  retry_after: z.number().int().optional(),
  field_errors: z.array(FieldErrorSchema).optional(),
  current_revision: UnsignedIntStringSchema.optional(),
  current_status: z.string().optional(),
});
export type Problem = z.infer<typeof ProblemSchema>;

export function createPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
  });
}

export interface Page<T> {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
}

// --- Identity, Workspaces & RBAC DTOs ---

export const UserSchema = z.object({
  id: UuidSchema,
  email: z.union([z.string().email(), z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/)]),
  name: z.string().min(1),
  locale: z.string(),
  timezone: z.string(),
  status: z.enum(['active', 'disabled', 'deleted']),
  verified_at: TimestampSchema.nullable(),
});
export type User = z.infer<typeof UserSchema>;

export const WorkspaceSchema = z.object({
  id: UuidSchema,
  name: z.string().min(1),
  slug: z.string().min(1),
  kind: z.enum(['individual', 'organization']),
  plane: z.enum(['local', 'cloud']),
  status: z.enum(['active', 'suspended', 'revoked']),
  revision: UnsignedIntStringSchema,
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const SessionSchema = z.object({
  user: UserSchema,
  csrf_token: z.string().min(1),
  expires_at: TimestampSchema,
  workspaces: z.array(WorkspaceSchema),
});
export type Session = z.infer<typeof SessionSchema>;

export const WorkspaceMembershipRoleSchema = z.object({
  id: UuidSchema,
  key: z.string().min(1),
  label: z.string().min(1),
  builtin: z.boolean(),
});
export type WorkspaceMembershipRole = z.infer<typeof WorkspaceMembershipRoleSchema>;

export const WorkspaceMembershipSchema = z.object({
  member_id: UuidSchema,
  workspace_id: UuidSchema,
  user_id: UuidSchema,
  status: z.enum(['active', 'invited', 'suspended', 'revoked']),
  roles: z.array(WorkspaceMembershipRoleSchema),
  capabilities: z.array(z.string()),
  separate_approver_required: z.boolean(),
  policy_id: UuidSchema,
  revision: UnsignedIntStringSchema,
});
export type WorkspaceMembership = z.infer<typeof WorkspaceMembershipSchema>;

export const RoleSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  key: z.string(),
  label: z.string(),
  builtin: z.boolean(),
  permissions: z.array(z.string()),
});
export type Role = z.infer<typeof RoleSchema>;

export const MemberSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  user_id: UuidSchema,
  name: z.string(),
  email: z.union([z.string().email(), z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/)]),
  status: z.enum(['invited', 'active', 'suspended', 'revoked']),
  roles: z.array(RoleSchema),
});
export type Member = z.infer<typeof MemberSchema>;

export const SiteRestrictionsSchema = z.object({
  max_pages: z.number().int().positive(),
  allow_frames: z.boolean(),
  allowed_paths: z.array(z.string()),
});

export const SiteSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  origin: z.string(),
  label: z.string(),
  capabilities: z.array(ActionKindSchema),
  restrictions: SiteRestrictionsSchema,
  enabled: z.boolean(),
});
export type Site = z.infer<typeof SiteSchema>;

// --- Devices & Pairing DTOs ---

export const DeviceSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  owner_id: UuidSchema.nullable(),
  kind: z.enum(['extension', 'companion', 'cloud_runner']),
  name: z.string(),
  fingerprint: z.string(),
  capabilities: z.array(z.string()),
  protocol_version: z.string(),
  status: z.enum(['pending', 'active', 'offline', 'revoked']),
  last_seen_at: TimestampSchema.nullable(),
});
export type Device = z.infer<typeof DeviceSchema>;

export const PairingSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema.nullable(),
  challenge: z.string(),
  expires_at: TimestampSchema,
  device_id: UuidSchema.nullable(),
  fingerprint: z.string().optional(),
  status: z.enum(['pending', 'approved', 'consumed', 'expired']),
});
export type Pairing = z.infer<typeof PairingSchema>;

// --- Models & Quota DTOs ---

export const ModelSchema = z.object({
  id: UuidSchema,
  provider: z.string(),
  model_key: z.string(),
  capabilities: z.array(z.string()),
  free_eligible: z.boolean(),
  enabled: z.boolean(),
  checked_at: TimestampSchema,
  availability: z.enum(['ready', 'blocked', 'unknown']),
});
export type Model = z.infer<typeof ModelSchema>;

export const QuotaSchema = z.object({
  provider: z.string(),
  resource: z.string(),
  unit: z.string(),
  window_start: TimestampSchema,
  window_end: TimestampSchema,
  hard_limit: DecimalStringSchema,
  reserved: DecimalStringSchema,
  consumed: DecimalStringSchema,
  source: z.string(),
  checked_at: TimestampSchema,
});
export type Quota = z.infer<typeof QuotaSchema>;

// --- Run, Coverage, ROI & Dashboard Summary DTOs ---

export const CoverageSchema = z.object({
  expected_count: z.number().int().nullable(),
  observed_count: z.number().int(),
  verified_count: z.number().int(),
  failed_count: z.number().int(),
  unknown_count: z.number().int(),
  missing_fields: z.array(z.string()),
  limitations: z.array(z.string()),
});
export type Coverage = z.infer<typeof CoverageSchema>;

export const RunSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  task_id: UuidSchema,
  task_title: z.string().optional(),
  plan_id: UuidSchema,
  owner_id: UuidSchema,
  policy_id: UuidSchema,
  parent_run_id: UuidSchema.nullable(),
  kind: z.enum(['real', 'dry_run']),
  status: RunStateSchema,
  verification: VerificationStateSchema,
  browser_mode: BrowserModeSchema,
  inference_mode: InferenceModeSchema,
  last_seq: UnsignedIntStringSchema,
  control_epoch: UnsignedIntStringSchema,
  cancel_requested_at: TimestampSchema.nullable(),
  started_at: TimestampSchema.nullable(),
  ended_at: TimestampSchema.nullable(),
  deadline: TimestampSchema,
  summary: CoverageSchema.nullable(),
});
export type Run = z.infer<typeof RunSchema>;

export const RoiSummarySchema = z.object({
  window_start: TimestampSchema,
  window_end: TimestampSchema,
  completed: z.number().int(),
  partial: z.number().int(),
  failed: z.number().int(),
  eligible_items: z.number().int(),
  manual_baseline_minutes: DecimalStringSchema.nullable(),
  human_intervention_minutes: DecimalStringSchema.nullable(),
  time_saved_minutes: DecimalStringSchema.nullable(),
  elapsed_minutes: DecimalStringSchema,
  estimated_labor_value: DecimalStringSchema.nullable(),
  currency: z.string().nullable(),
  estimated: z.boolean(),
  methodology_version: z.string(),
  coverage: CoverageSchema,
});
export type RoiSummary = z.infer<typeof RoiSummarySchema>;

export const DashboardSchema = z.object({
  window_start: TimestampSchema,
  window_end: TimestampSchema,
  counts: z.record(z.string(), z.number().int()),
  pending_approvals: z.number().int(),
  open_exceptions: z.number().int(),
  unread_notifications: z.number().int(),
  active_runs: z.array(RunSchema),
  recent_runs: z.array(RunSchema),
  quota: z.array(QuotaSchema),
  roi: RoiSummarySchema,
});
export type Dashboard = z.infer<typeof DashboardSchema>;

export const NotificationSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  run_id: UuidSchema.nullable(),
  exception_id: UuidSchema.nullable(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  read_at: TimestampSchema.nullable(),
  data: z.object({
    resource_kind: z.string().optional(),
    resource_id: UuidSchema.optional(),
  }),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const StreamTicketSchema = z.object({
  ticket: z.string().min(1),
  expires_at: TimestampSchema,
});
export type StreamTicket = z.infer<typeof StreamTicketSchema>;

export const RunEventSchema = z.object({
  v: z.literal(1),
  event_id: UuidSchema,
  workspace_id: UuidSchema,
  run_id: UuidSchema,
  seq: UnsignedIntStringSchema,
  revision: UnsignedIntStringSchema,
  type: z.string(),
  occurred_at: TimestampSchema,
  correlation_id: UuidSchema,
  actor_id: UuidSchema.nullable(),
  payload: z.record(z.string(), z.unknown()),
});
export type RunEvent = z.infer<typeof RunEventSchema>;

export const HealthLiveSchema = z.object({
  ok: z.boolean(),
});
export type HealthLive = z.infer<typeof HealthLiveSchema>;

// --- Milestone 2 Core Operator Loop DTOs (Tasks, Plans, Simulations, Live Runs, Mappings, Approvals) ---

export const TaskOutputFieldSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['text', 'number', 'date', 'boolean']),
  required: z.boolean(),
});
export type TaskOutputField = z.infer<typeof TaskOutputFieldSchema>;

export const TaskSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  title: z.string().min(1),
  prompt: z.string().min(1),
  language: z.enum(['en', 'ta', 'hi']),
  site_id: UuidSchema,
  site_origin: z.string(),
  browser_mode: BrowserModeSchema,
  inference_mode: InferenceModeSchema,
  privacy_class: PrivacyClassSchema,
  output_format: z.enum(['xlsx', 'csv', 'pdf', 'json']),
  output_filter: z.string(),
  output_fields: z.array(TaskOutputFieldSchema),
  attachment_names: z.array(z.string()),
  bounds: z.object({
    max_steps: z.number().int().positive(),
    max_pages: z.number().int().positive(),
    max_items: z.number().int().positive(),
  }),
  status: z.enum(['draft', 'clarifying', 'planned', 'archived']),
  latest_plan_id: UuidSchema.nullable(),
});
export type Task = z.infer<typeof TaskSchema>;

export const VoiceTranscriptionSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  language: z.enum(['en', 'ta', 'hi']),
  transcript: z.string(),
  confirmed: z.boolean(),
  created_at: TimestampSchema,
});
export type VoiceTranscription = z.infer<typeof VoiceTranscriptionSchema>;

export const ClarificationSchema = z.object({
  id: UuidSchema,
  task_id: UuidSchema,
  question: z.string(),
  required: z.boolean(),
  options: z.array(z.string()).optional(),
  answer: z.string().nullable(),
  answered_at: TimestampSchema.nullable(),
});
export type Clarification = z.infer<typeof ClarificationSchema>;

export const PlanStepSchema = z.object({
  index: z.number().int().positive(),
  title: z.string(),
  description: z.string(),
  action_kind: ActionKindSchema,
  risk: RiskClassSchema,
  target_origin: z.string(),
  is_verification: z.boolean().optional(),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const PlanSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  task_id: UuidSchema,
  version: z.number().int().positive(),
  revision: UnsignedIntStringSchema,
  digest: Sha256HexSchema,
  goal_summary: z.string(),
  approved_origin: z.string(),
  browser_mode: BrowserModeSchema,
  inference_mode: InferenceModeSchema,
  output_summary: z.string(),
  predicted_external_writes: z.number().int().nonnegative(),
  status: z.enum(['draft', 'confirmed', 'superseded']),
  confirmed_at: TimestampSchema.nullable(),
  steps: z.array(PlanStepSchema),
});
export type Plan = z.infer<typeof PlanSchema>;

export const SimulationDiffRowSchema = z.object({
  record_id: z.string(),
  field: z.string(),
  before: z.string(),
  after: z.string(),
  risk: RiskClassSchema,
});
export type SimulationDiffRow = z.infer<typeof SimulationDiffRowSchema>;

export const SimulationSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  task_id: UuidSchema.nullable(),
  plan_id: UuidSchema.nullable(),
  plan_version: z.number().int().positive().nullable(),
  created_at: TimestampSchema,
  status: z.enum(['ready', 'blocked']),
  external_writes_performed: z.literal(0),
  predicted_item_count: z.number().int().nullable(),
  predicted_writes: z.number().int().nonnegative(),
  assumptions: z.array(z.string()),
  limitations: z.array(z.string()),
  diffs: z.array(SimulationDiffRowSchema),
});
export type Simulation = z.infer<typeof SimulationSchema>;

export const RunStepSchema = z.object({
  id: UuidSchema,
  run_id: UuidSchema,
  index: z.number().int().positive(),
  title: z.string(),
  detail: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'paused', 'failed', 'blocked', 'skipped']),
  risk: RiskClassSchema,
  started_at: TimestampSchema.nullable(),
  ended_at: TimestampSchema.nullable(),
});
export type RunStep = z.infer<typeof RunStepSchema>;

export const RunItemSchema = z.object({
  id: UuidSchema,
  run_id: UuidSchema,
  record_key: z.string(),
  source_ref: z.string(),
  status: z.enum(['observed', 'verified', 'exception']),
  verification: VerificationStateSchema,
  effect_state: EffectStateSchema,
  note: z.string().nullable(),
});
export type RunItem = z.infer<typeof RunItemSchema>;

export const BrowserSessionSchema = z.object({
  id: UuidSchema,
  run_id: UuidSchema,
  device_name: z.string(),
  authorized_origin: z.string(),
  current_url: z.string(),
  control_owner: z.enum(['agent', 'human']),
  status: z.enum(['active', 'auth_handoff', 'disconnected', 'released']),
  last_frame_at: TimestampSchema,
  redacted_rows: z.array(
    z.object({
      id: z.string(),
      contact: z.string(),
      status: z.string(),
    }),
  ),
});
export type BrowserSession = z.infer<typeof BrowserSessionSchema>;

export const FormMappingSchema = z.object({
  id: UuidSchema,
  run_id: UuidSchema.nullable(),
  revision: UnsignedIntStringSchema,
  field_name: z.string(),
  field_label: z.string(),
  required: z.boolean(),
  input_reference: z.string().nullable(),
  preview_value: z.string().nullable(),
  confidence: z.number().min(0).max(100).nullable(),
  status: z.enum(['confirmed', 'proposed', 'missing', 'rejected']),
});
export type FormMapping = z.infer<typeof FormMappingSchema>;

export const ModelRouteRecordSchema = z.object({
  id: UuidSchema,
  run_id: UuidSchema,
  step_title: z.string(),
  provider: z.string(),
  model_key: z.string(),
  location: z.enum(['local', 'cloud']),
  reason: z.string(),
  occurred_at: TimestampSchema,
});
export type ModelRouteRecord = z.infer<typeof ModelRouteRecordSchema>;

export const AgentSubtaskSchema = z.object({
  id: UuidSchema,
  run_id: UuidSchema,
  role: z.enum(['supervisor','planner','recovery','navigator','extractor','verifier','reporter']),
  label: z.string(),
  scope_note: z.string(),
  status: z.enum(['waiting','running','completed','cancelled','failed']),
});
export type AgentSubtask = z.infer<typeof AgentSubtaskSchema>;

export const ApprovalDiffRowSchema = z.object({
  record: z.string(),
  field: z.string(),
  before: z.string(),
  after: z.string(),
});
export type ApprovalDiffRow = z.infer<typeof ApprovalDiffRowSchema>;

export const ApprovalRequestSchema = z.object({
  id: UuidSchema,
  code: z.string(),
  workspace_id: UuidSchema,
  run_id: UuidSchema.nullable(),
  plan_version: z.number().int().positive().nullable(),
  revision: UnsignedIntStringSchema,
  title: z.string(),
  summary: z.string(),
  origin: z.string(),
  risk: RiskClassSchema,
  status: z.enum(['pending','approved','rejected','revision_requested','expired','revoked','consumed']),
  nonce: z.string(),
  plan_digest: Sha256HexSchema,
  digest_matches: z.boolean().nullable(),
  affected_count: z.number().int().nonnegative(),
  assigned_to: z.string(),
  evidence_snapshot_at: TimestampSchema,
  expires_at: TimestampSchema,
  decision_reason: z.string().nullable(),
  decided_at: TimestampSchema.nullable(),
  diffs: z.array(ApprovalDiffRowSchema),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const RunActivityDaySchema = z.object({
  day: z.string(),
  completed: z.number().int().nonnegative(),
  other: z.number().int().nonnegative(),
});
export type RunActivityDay = z.infer<typeof RunActivityDaySchema>;

export const AttentionItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  tone: z.enum(['warning', 'info', 'danger']),
  route: z.string(),
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

// --- Milestone 3 Outputs, Evidence & Recovery DTOs (DA01–DA02, H01–H03, E01–E02) ---

export const DatasetSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  run_id: UuidSchema,
  run_code: z.string(),
  name: z.string().min(1),
  schema_version: z.string(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  expected_count: z.number().int().nullable(),
  observed_count: z.number().int(),
  verified_count: z.number().int(),
  inaccessible_count: z.number().int().nonnegative().nullable(),
  unknown_count: z.number().int().nonnegative(),
  failed_count: z.number().int().nonnegative(),
  coverage_percent: z.number().min(0).max(100).nullable(),
  partial_coverage: z.boolean(),
  limitations: z.array(z.string()),
  fields: z.array(z.string()),
});
export type Dataset = z.infer<typeof DatasetSchema>;

export const DatasetRowSchema = z.object({
  id: UuidSchema,
  dataset_id: UuidSchema,
  enquiry_id: z.string(),
  status: z.string(),
  source_ref: z.string(),
  observed_at: TimestampSchema,
  verification: VerificationStateSchema,
  fields: z.record(z.string(), z.string().nullable()),
});
export type DatasetRow = z.infer<typeof DatasetRowSchema>;

export const ReportFormatSchema = z.enum(['xlsx', 'csv', 'pdf', 'json']);
export type ReportFormat = z.infer<typeof ReportFormatSchema>;

export const ReportPreviewRowSchema = z.object({
  enquiry_id: z.string(),
  status: z.string(),
  source_ref: z.string().optional(),
  verification: VerificationStateSchema.optional(),
});
export type ReportPreviewRow = z.infer<typeof ReportPreviewRowSchema>;

export const ReportSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  run_id: UuidSchema,
  run_code: z.string(),
  plan_version: z.number().int().positive().nullable(),
  dataset_id: UuidSchema.nullable(),
  dataset_name: z.string(),
  filename: z.string(),
  format: ReportFormatSchema,
  status: z.enum(['pending','ready','failed','deleted']),
  verification: VerificationStateSchema,
  partially_verified: z.boolean(),
  observed_rows: z.number().int().nonnegative(),
  verified_rows: z.number().int().nonnegative(),
  expected_count: z.number().int().nullable(),
  inaccessible_count: z.number().int().nonnegative().nullable(),
  output_fields: z.array(z.string()),
  include_verification_summary: z.boolean(),
  formula_sanitized: z.boolean(),
  created_at: TimestampSchema,
  revision: UnsignedIntStringSchema.nullable(),
  preview_rows: z.array(ReportPreviewRowSchema),
});
export type Report = z.infer<typeof ReportSchema>;

export const ReportDownloadSchema = z.object({
  report_id: UuidSchema,
  filename: z.string(),
  mime_type: z.string(),
  sha256: Sha256HexSchema,
  sanitized: z.boolean(),
  content_preview: z.string(),
  generated_at: TimestampSchema,
});
export type ReportDownload = z.infer<typeof ReportDownloadSchema>;

export const ReplayFrameSchema = z.object({
  seq: UnsignedIntStringSchema,
  timestamp: TimestampSchema,
  time_label: z.string(),
  step_title: z.string(),
  event_type: z.string(),
  summary: z.string(),
  origin: z.string(),
  redacted: z.boolean(),
  verification: VerificationStateSchema,
});
export type ReplayFrame = z.infer<typeof ReplayFrameSchema>;

export const VerificationCheckSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  expected: z.string(),
  observed: z.string(),
  result: VerificationStateSchema,
  detail: z.string(),
  checked_at: TimestampSchema,
});
export type VerificationCheck = z.infer<typeof VerificationCheckSchema>;

export const VerificationReportSchema = z.object({
  run_id: UuidSchema,
  run_code: z.string(),
  overall: VerificationStateSchema,
  summary_title: z.string(),
  summary_detail: z.string(),
  expected_count: z.number().int().nullable(),
  observed_count: z.number().int(),
  verified_count: z.number().int(),
  unknown_count: z.number().int(),
  checked_at: TimestampSchema.nullable(),
  checks: z.array(VerificationCheckSchema),
});
export type VerificationReport = z.infer<typeof VerificationReportSchema>;

export const EvidenceItemSchema = z.object({
  id: UuidSchema,
  artifact_id: UuidSchema.nullable(),
  run_id: UuidSchema,
  kind: z.string(),
  title: z.string(),
  source_origin: z.string(),
  captured_at: TimestampSchema,
  sha256: Sha256HexSchema,
  redacted: z.boolean(),
  size_bytes: z.number().int().nonnegative().nullable(),
  summary: z.string(),
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

export const ArtifactDownloadSchema = z.object({
  artifact_id: UuidSchema,
  filename: z.string(),
  mime_type: z.string(),
  sha256: Sha256HexSchema,
  redacted: z.boolean(),
  content: z.string(),
});
export type ArtifactDownload = z.infer<typeof ArtifactDownloadSchema>;

export const ExceptionResolutionSchema = z.object({
  id: UuidSchema,
  exception_id: UuidSchema,
  action: z.enum(['assign','escalate','correct','reconcile','retry','skip']),
  actor_name: z.string(),
  note: z.string(),
  corrected_fields: z.record(z.string(), z.string()).optional(),
  resulting_effect_state: EffectStateSchema,
  created_at: TimestampSchema,
});
export type ExceptionResolution = z.infer<typeof ExceptionResolutionSchema>;

export const ExceptionItemSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  run_id: UuidSchema,
  run_code: z.string(),
  record_label: z.string(),
  summary: z.string(),
  detail: z.string(),
  category: z.enum(['reconcile', 'blocked', 'correct']),
  status: z.enum(['open','assigned','resolving','reconciled','resolved','skipped']),
  effect_state: EffectStateSchema,
  retry_allowed: z.boolean(),
  missing_field: z.string().nullable(),
  known_input_options: z.array(z.string()),
  preserved_success_count: z.number().int().nonnegative().nullable(),
  revision: UnsignedIntStringSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type ExceptionItem = z.infer<typeof ExceptionItemSchema>;

export const RecoveryDiffRowSchema = z.object({
  record: z.string(),
  field: z.string(),
  earlier_value: z.string(),
  expected_after_value: z.string(),
  current_value: z.string(),
  conflict: z.boolean(),
});
export type RecoveryDiffRow = z.infer<typeof RecoveryDiffRowSchema>;

export const ChangeReceiptSchema = z.object({
  id: UuidSchema,
  code: z.string(),
  workspace_id: UuidSchema,
  run_id: UuidSchema,
  run_code: z.string(),
  title: z.string(),
  origin: z.string(),
  action_summary: z.string(),
  reversible: z.boolean(),
  conflict_detected: z.boolean(),
  status: z.enum(['conflict', 'eligible', 'unsupported', 'recovered', 'rejected']),
  verified_at: TimestampSchema,
  proposed_inverse: z.string(),
  conflict_reason: z.string().nullable(),
  recovery_id: UuidSchema.nullable(),
  recovery_run_id: UuidSchema.nullable(),
  revision: UnsignedIntStringSchema.nullable(),
  rows: z.array(RecoveryDiffRowSchema),
});
export type ChangeReceipt = z.infer<typeof ChangeReceiptSchema>;

export const RecoveryPreviewSchema = z.object({
  digest: Sha256HexSchema.optional(),
  id: UuidSchema,
  workspace_id: UuidSchema,
  change_id: UuidSchema,
  change_code: z.string(),
  original_run_id: UuidSchema,
  original_run_code: z.string(),
  status: z.enum(['preview', 'blocked_conflict', 'unsupported', 'executed', 'rejected']),
  conflict_detected: z.boolean(),
  conflict_reason: z.string().nullable(),
  proposed_inverse: z.string(),
  rows: z.array(RecoveryDiffRowSchema),
  created_at: TimestampSchema,
  executed_run_id: UuidSchema.nullable(),
  decision_reason: z.string().nullable(),
  revision: UnsignedIntStringSchema,
});
export type RecoveryPreview = z.infer<typeof RecoveryPreviewSchema>;

// --- Milestone 4: Workflow Reuse & Intelligence (W01–W04, S01–S02, I01–I04, R03) ---

export const WorkflowNodeKindSchema = z.enum([
  'observe','scroll','click','type','select','read','screenshot','download','auth_handoff','submit','checkpoint',
  'navigate',
  'extract',
  'branch',
  'wait',
  'verify',
  'report',
]);
export type WorkflowNodeKind = z.infer<typeof WorkflowNodeKindSchema>;

export const WorkflowBranchRuleSchema = z.object({
  op: z.enum(['eq', 'ne', 'exists', 'in']),
  field: z.string().optional(),
  value: z.unknown().optional(),
  target: z.string(),
});
export type WorkflowBranchRule = z.infer<typeof WorkflowBranchRuleSchema>;

export const WorkflowNodeSchema = z.object({
  key: z.string(),
  kind: WorkflowNodeKindSchema,
  title: z.string(),
  subtitle: z.string(),
  depends_on: z.array(z.string()),
  site_id: UuidSchema.nullable().optional(),
  site_origin: z.string().nullable(),
  max_items: z.number().int().positive().nullable(),
  fields: z.array(z.string()),
  condition_expr: z.string().nullable(),
  branches: z.array(WorkflowBranchRuleSchema).optional(),
  wait_seconds: z.number().int().positive().nullable(),
  output_format: ReportFormatSchema.nullable(),
  risk: RiskClassSchema,
});
export type RiskLevel = RiskClass;
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const WorkflowValidationIssueSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type WorkflowValidationIssue = z.infer<typeof WorkflowValidationIssueSchema>;

export const WorkflowValidationSchema = z.object({
  valid: z.boolean(),
  issues: z.array(WorkflowValidationIssueSchema),
  warnings: z.array(z.string()),
  checked_at: TimestampSchema.nullable(),
});
export type WorkflowValidation = z.infer<typeof WorkflowValidationSchema>;

export const WorkflowVersionSchema = z.object({
  graph: z.looseObject({ nodes: z.array(z.record(z.string(), z.unknown())).optional() }).optional(),
  input_schema: z.record(z.string(), z.unknown()).optional(),
  output_schema: z.record(z.string(), z.unknown()).optional(),
  id: UuidSchema,
  workflow_id: UuidSchema,
  version: z.number().int().positive(),
  status: z.enum(['draft', 'published', 'retired']),
  digest: Sha256HexSchema.nullable(),
  published_at: TimestampSchema.nullable(),
  revision: UnsignedIntStringSchema,
  nodes: z.array(WorkflowNodeSchema),
  input_fields: z.array(z.string()),
  output_fields: z.array(z.string()),
  validation: WorkflowValidationSchema,
  updated_at: TimestampSchema,
});
export type WorkflowVersion = z.infer<typeof WorkflowVersionSchema>;

export const WorkflowPublishedVersionSummarySchema = z.object({
  id: UuidSchema,
  version: z.number().int().positive(),
});
export type WorkflowPublishedVersionSummary = z.infer<typeof WorkflowPublishedVersionSummarySchema>;

export const WorkflowSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  name: z.string(),
  description: z.string(),
  status: z.enum(['draft', 'published', 'archived']),
  site_origin: z.string(),
  latest_version_id: UuidSchema.nullable(),
  latest_version_number: z.number().int().nonnegative(),
  published_version_id: UuidSchema.nullable().optional(),
  published_version_number: z.number().int().positive().nullable(),
  published_versions: z.array(WorkflowPublishedVersionSummarySchema).optional(),
  risk: RiskClassSchema,
  step_count: z.number().int().nonnegative(),
  revision: UnsignedIntStringSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
});
export type Workflow = z.infer<typeof WorkflowSchema>;

export const WorkflowTemplateSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  workflow_version_id: UuidSchema,
  code_letter: z.string().min(1).max(2),
  name: z.string(),
  category: z.string(),
  description: z.string(),
  tags: z.array(z.string()),
  risk_label: z.enum(['Read', 'Review']),
  version_label: z.string(),
  required_site_origin: z.string(),
  visibility: z.enum(['private', 'workspace']),
  status: z.enum(['active', 'retired']),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type WorkflowTemplate = z.infer<typeof WorkflowTemplateSchema>;

export const RecordingEventSchema = z.object({
  id: UuidSchema,
  recording_id: UuidSchema,
  seq: UnsignedIntStringSchema,
  action_kind: z.string(),
  title: z.string(),
  target_summary: z.string(),
  value_placeholder: z.string().nullable(),
  redacted: z.boolean(),
  occurred_at: TimestampSchema,
});
export type RecordingEvent = z.infer<typeof RecordingEventSchema>;

export const RecordingSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  device_id: UuidSchema,
  site_id: UuidSchema,
  site_origin: z.string(),
  name: z.string(),
  status: z.enum(['recording', 'stopped', 'converted', 'discarded']),
  workflow_id: UuidSchema.nullable(),
  event_count: z.number().int().nonnegative().nullable(),
  redacted_notice: z.string(),
  started_at: TimestampSchema,
  stopped_at: TimestampSchema.nullable(),
  revision: UnsignedIntStringSchema,
});
export type Recording = z.infer<typeof RecordingSchema>;

export const ScheduleSchema = z.object({
  config: z.record(z.string(), z.unknown()).optional(),
  id: UuidSchema,
  workspace_id: UuidSchema,
  workflow_version_id: UuidSchema,
  workflow_version_label: z.string(),
  employee_id: UuidSchema.nullable(),
  name: z.string(),
  trigger_type: z.enum(['once', 'cron', 'webhook']),
  trigger_label: z.string(),
  expression: z.string().nullable().optional(),
  time_of_day: z.string(),
  timezone: z.string(),
  run_date_iso: z.string().nullable().optional(),
  next_due_at: TimestampSchema.nullable().optional(),
  end_at: TimestampSchema.nullable().optional(),
  next_due_label: z.string(),
  end_date_label: z.string(),
  max_runs: z.number().int().positive().nullable(),
  runs_completed: z.number().int().nonnegative().nullable(),
  misfire_policy: z.enum(['coalesce', 'skip']),
  dst_policy: z.literal('skip_nonexistent_first'),
  status: z.enum(['enabled', 'paused', 'disabled']),
  enabled: z.boolean(),
  webhook_key_version: z.number().int().nonnegative(),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type Schedule = z.infer<typeof ScheduleSchema>;

export const ScheduleOccurrenceSchema = z.object({
  id: UuidSchema,
  schedule_id: UuidSchema,
  scheduled_at_label: z.string(),
  run_id: UuidSchema.nullable(),
  run_code: z.string(),
  outcome: z.enum(['pending', 'dispatched', 'blocked', 'skipped']),
  reason: z.string().nullable(),
});
export type ScheduleOccurrence = z.infer<typeof ScheduleOccurrenceSchema>;

export const ScheduleWebhookKeySchema = z.object({
  schedule_id: UuidSchema,
  key_version: z.number().int().positive(),
  secret: z.string(),
  signature_header: z.string(),
  created_at: TimestampSchema.nullable(),
});
export type ScheduleWebhookKey = z.infer<typeof ScheduleWebhookKeySchema>;

export const GoalConditionOpSchema = z.enum(['exists','eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains']);
export type GoalConditionOp = z.infer<typeof GoalConditionOpSchema>;

export const GoalMonitorSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  employee_id: UuidSchema.nullable(),
  workflow_version_id: UuidSchema,
  workflow_version_label: z.string(),
  name: z.string(),
  condition_field: z.string(),
  condition_op: GoalConditionOpSchema,
  condition_value: z.string(),
  condition_summary: z.string(),
  current_metric_value: z.number().int().nonnegative().nullable(),
  target_baseline_value: z.number().int().positive(),
  metric_unit_label: z.string(),
  interval_minutes: z.number().positive(),
  next_check_label: z.string(),
  deadline_label: z.string(),
  max_checks: z.number().int().positive(),
  checks_done: z.number().int().nonnegative(),
  status: z.enum(['active', 'paused', 'met', 'expired', 'stopped', 'blocked']),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type GoalMonitor = z.infer<typeof GoalMonitorSchema>;

export const MonitorCheckSchema = z.object({
  id: UuidSchema,
  goal_id: UuidSchema,
  run_id: UuidSchema.nullable(),
  check_no: z.number().int().positive(),
  time_label: z.string(),
  observed_value: z.number().int().nonnegative().nullable(),
  verification: VerificationStateSchema,
  condition_met: z.boolean().nullable(),
  result_label: z.string(),
});
export type MonitorCheck = z.infer<typeof MonitorCheckSchema>;

export const DigitalEmployeeSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  initials: z.string().min(1).max(3),
  name: z.string(),
  goal: z.string(),
  summary_line: z.string(),
  workflow_version_id: UuidSchema.nullable(),
  workflow_version_label: z.string(),
  site_origin: z.string(),
  browser_mode: BrowserModeSchema.nullable(),
  remaining_checks: z.number().int().nonnegative().nullable(),
  max_steps: z.number().int().positive(),
  max_items: z.number().int().positive(),
  skill_ids: z.array(UuidSchema),
  status: z.enum(['active', 'paused', 'draft', 'stopped']),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type DigitalEmployee = z.infer<typeof DigitalEmployeeSchema>;

export const SkillVersionSchema = z.object({
  id: UuidSchema,
  skill_id: UuidSchema,
  correction_id: UuidSchema.nullable(),
  version: z.number().int().positive(),
  site_origin: z.string(),
  task_kind: z.string(),
  field_keys: z.array(z.string()),
  rule_summary: z.string(),
  test_status: z.enum(['untested', 'passed', 'failed']),
  test_cases_passed: z.number().int().nonnegative(),
  test_cases_total: z.number().int().nonnegative(),
  digest: Sha256HexSchema,
  status: z.enum(['draft', 'approved', 'retired']),
  approved_by: z.string().nullable(),
  approved_at: TimestampSchema.nullable(),
  revision: UnsignedIntStringSchema,
});
export type SkillVersion = z.infer<typeof SkillVersionSchema>;

export const SkillSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  site_id: UuidSchema,
  site_origin: z.string(),
  name: z.string(),
  subtitle: z.string(),
  latest_version_number: z.number().int().nonnegative(),
  status: z.enum(['approved', 'draft', 'disabled', 'archived']),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type Skill = z.infer<typeof SkillSchema>;

export const ConsentRecordSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  kind: z.enum(['voice_capture', 'tab_recording', 'discovery', 'correction_learning']),
  granted: z.boolean(),
  scope_label: z.string(),
  updated_at: TimestampSchema,
});
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;

export const DiscoveryCandidateSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  title: z.string(),
  rationale: z.string(),
  site_origin: z.string(),
  repeat_count: z.number().int().nonnegative(),
  estimated_minutes_saved: z.number().nonnegative(),
  proposed_steps: z.array(z.string()),
  status: z.enum(['new', 'accepted', 'dismissed', 'expired']),
  workflow_id: UuidSchema.nullable(),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type DiscoveryCandidate = z.infer<typeof DiscoveryCandidateSchema>;

export const DeletionJobSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  resource_kind: z.string(),
  state: z.enum(['pending', 'running', 'completed', 'failed']),
  removed_count: z.number().int().nonnegative(),
  reason: z.string(),
  created_at: TimestampSchema,
});
export type DeletionJob = z.infer<typeof DeletionJobSchema>;

export const CorrectionRecordSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  run_id: UuidSchema,
  run_code: z.string(),
  incorrect_mapping: z.string(),
  correct_mapping: z.string(),
  persistence: z.enum(['reusable_rule', 'one_time_fix']),
  scope_label: z.string(),
  site_origin: z.string(),
  status: z.enum(['proposed', 'accepted', 'rejected', 'withdrawn']),
  linked_skill_id: UuidSchema.nullable(),
  created_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
});
export type CorrectionRecord = z.infer<typeof CorrectionRecordSchema>;

// --- Milestone 5: Governance, Analytics, Settings & Companion Surfaces (AN01–X05) ---

export const RoiBaselineSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  workflow_id: UuidSchema.nullable(),
  workflow_name: z.string().nullable(),
  name: z.string().min(1),
  manual_minutes: DecimalStringSchema,
  hourly_rate: DecimalStringSchema.nullable(),
  currency: z.string().nullable(),
  source: z.string(),
  effective_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type RoiBaseline = z.infer<typeof RoiBaselineSchema>;

export const UsageRecordSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  run_id: UuidSchema.nullable(),
  metric: z.string(),
  units: DecimalStringSchema,
  unit: z.string(),
  measured: z.boolean(),
  occurred_at: TimestampSchema,
  source: z.string(),
});
export type UsageRecord = z.infer<typeof UsageRecordSchema>;

export const RoiExportResultSchema = z.object({
  artifact_id: UuidSchema,
  filename: z.string(),
  format: ReportFormatSchema,
  sha256: Sha256HexSchema,
  generated_at: TimestampSchema,
  content_preview: z.string(),
});
export type RoiExportResult = z.infer<typeof RoiExportResultSchema>;

export const NotificationPreferenceSchema = z.object({
  channel: z.enum(['in_app', 'email', 'webhook']),
  label: z.string(),
  enabled: z.boolean(),
  available: z.boolean(),
  availability_note: z.string(),
  config: z.object({
    frequency: z.enum(['instant', 'digest']),
    target_label: z.string().optional(),
  }),
  revision: UnsignedIntStringSchema,
});
export type NotificationPreference = z.infer<typeof NotificationPreferenceSchema>;

export const ModelRoutingPreferenceModeSchema = z.enum([
  'intelligent_auto',
  'local_inference',
  'explicit_model',
]);
export type ModelRoutingPreferenceMode = z.infer<typeof ModelRoutingPreferenceModeSchema>;

export const ModelPreferenceSchema = z.object({
  scope: z.enum(['member', 'workspace']),
  preference: ModelRoutingPreferenceModeSchema,
  model_id: UuidSchema.nullable(),
  inference_mode: InferenceModeSchema,
  allowed_providers: z.array(z.string()),
  free_only: z.literal(true),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type ModelPreference = z.infer<typeof ModelPreferenceSchema>;

export const ProviderConnectionSchema = z.object({
  provider: z.string(),
  label: z.string(),
  locality: z.enum(['local', 'cloud']),
  enabled: z.boolean(),
  verification_status: z.enum(['ready', 'policy_blocked', 'unverified']),
  allowed_classes: z.array(PrivacyClassSchema),
  quota_summary: z.string(),
  last_verified_at: TimestampSchema.nullable(),
  revision: UnsignedIntStringSchema,
});
export type ProviderConnection = z.infer<typeof ProviderConnectionSchema>;

export const CredentialRefSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  site_id: UuidSchema,
  site_origin: z.string(),
  alias: z.string().min(1),
  storage_mode: z.enum(['local_keyring', 'cloud_vault']),
  storage_label: z.string(),
  status: z.enum(['active', 'missing', 'revoked']),
  grants_summary: z.string(),
  device_id: UuidSchema.nullable(),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type CredentialRef = z.infer<typeof CredentialRefSchema>;

export const CredentialGrantSchema = z.object({
  id: UuidSchema,
  credential_id: UuidSchema,
  member_id: UuidSchema,
  member_name: z.string(),
  member_role: z.string(),
  allowed_ops: z.array(z.string()),
  expires_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
});
export type CredentialGrant = z.infer<typeof CredentialGrantSchema>;

export const WorkspaceMemberSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  user_id: UuidSchema.nullable(),
  name: z.string(),
  email: z.union([z.string().email(), z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/)]),
  role_ids: z.array(UuidSchema),
  role_label: z.string(),
  status: z.enum(['active', 'invited', 'suspended', 'revoked']),
  is_owner: z.boolean(),
  invitation_id: UuidSchema.nullable(),
  invitation_token: z.string().optional(),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const RoleDefinitionSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  key: z.string(),
  label: z.string(),
  description: z.string(),
  builtin: z.boolean(),
  permissions: z.array(z.string()),
  revision: UnsignedIntStringSchema,
});
export type RoleDefinition = z.infer<typeof RoleDefinitionSchema>;

export const ResourceGrantSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  member_id: UuidSchema,
  member_name: z.string(),
  resource_kind: z.enum(['site', 'workflow', 'credential', 'schedule', 'employee']),
  resource_id: UuidSchema,
  resource_label: z.string(),
  capability: z.string(),
  expires_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
});
export type ResourceGrant = z.infer<typeof ResourceGrantSchema>;

export const WorkspaceSettingsSchema = z.object({
  workspace_id: UuidSchema,
  privacy_default: PrivacyClassSchema,
  retention_days: z.number().int().positive(),
  timezone: z.string(),
  max_runs_per_day: z.number().int().positive(),
  free_only: z.literal(true),
  cloud_egress_default: z.enum(['denied', 'explicit_consent']),
  revision: UnsignedIntStringSchema,
  updated_at: TimestampSchema,
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettingsSchema>;

export const PolicySnapshotSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  version: z.number().int().positive(),
  active: z.boolean(),
  sensitive_write_rule: z.string(),
  site_scope_rule: z.string(),
  retention_rule: z.string(),
  cloud_egress_rule: z.string(),
  separate_approver_required: z.boolean(),
  created_by: z.string(),
  created_at: TimestampSchema,
});
export type PolicySnapshot = z.infer<typeof PolicySnapshotSchema>;

export const AuditEventSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  actor_id: UuidSchema.nullable(),
  actor_label: z.string(),
  device_id: UuidSchema.nullable(),
  operation: z.string(),
  resource_kind: z.string(),
  resource_id: UuidSchema.nullable(),
  outcome: z.enum(['allowed', 'denied', 'recorded', 'revoked']),
  correlation_id: UuidSchema,
  occurred_at: TimestampSchema,
  reason_code: z.string().nullable(),
  summary: z.string(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const DeviceSessionSchema = z.object({
  device: DeviceSchema,
  token_type: z.literal('Bearer'),
  expires_at: TimestampSchema,
  scopes: z.array(z.string()),
});
export type DeviceSession = z.infer<typeof DeviceSessionSchema>;

// --- Document 05 Normative Wire Schemas (Operations, Snapshots, Commands, Artifacts, Confirmations, Frames) ---

export const AcceptedOperationSchema = z.object({
  operation_id: UuidSchema,
  state: z.enum(['queued', 'accepted']),
  resource_id: UuidSchema.nullable(),
  status_url: z.string().nullable(),
});
export type AcceptedOperation = z.infer<typeof AcceptedOperationSchema>;

export const OperationSchema = z.object({
  id: UuidSchema,
  kind: z.string(),
  status: z.enum(['queued', 'running', 'complete', 'failed', 'blocked', 'cancelled']),
  result_resource_id: UuidSchema.nullable(),
  error: ProblemSchema.nullable(),
});
export type Operation = z.infer<typeof OperationSchema>;

export const ArtifactSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  kind: z.string(),
  media_type: z.string(),
  bytes: UnsignedIntStringSchema,
  digest: Sha256HexSchema.nullable(),
  privacy: PrivacyClassSchema,
  status: z.enum(['staged', 'ready', 'quarantined', 'deleted']),
  expires_at: TimestampSchema.nullable(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const PlanConfirmationSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  plan_id: UuidSchema,
  member_id: UuidSchema,
  digest: Sha256HexSchema,
  decision: z.enum(['confirm', 'reject', 'revoke']),
  expires_at: TimestampSchema.nullable(),
});
export type PlanConfirmation = z.infer<typeof PlanConfirmationSchema>;

export const CommandReceiptSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  run_id: UuidSchema,
  command: z.enum(['pause', 'resume', 'cancel', 'takeover', 'handback']),
  status: z.enum(['pending', 'applied', 'rejected', 'expired']),
  expected_revision: UnsignedIntStringSchema,
  expected_epoch: UnsignedIntStringSchema,
  applied_at: TimestampSchema.nullable(),
  result_code: z.string().nullable(),
});
export type CommandReceipt = z.infer<typeof CommandReceiptSchema>;

export const FrameSchema = z.object({
  session_id: UuidSchema,
  observation_revision: UnsignedIntStringSchema,
  artifact_id: UuidSchema.nullable(),
  viewport: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  captured_at: TimestampSchema,
  expires_at: TimestampSchema,
});
export type Frame = z.infer<typeof FrameSchema>;

export const RunSnapshotSchema = z.object({
  run: RunSchema,
  steps: z.array(RunStepSchema),
  session: BrowserSessionSchema.nullable(),
  counts: CoverageSchema,
  last_seq: UnsignedIntStringSchema,
});
export type RunSnapshot = z.infer<typeof RunSnapshotSchema>;

export const EventPageSchema = z.object({
  items: z.array(RunEventSchema),
  next_seq: UnsignedIntStringSchema,
  last_seq: UnsignedIntStringSchema,
  has_more: z.boolean(),
});
export type EventPage = z.infer<typeof EventPageSchema>;

export const FieldDefWireSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['string', 'integer', 'decimal', 'boolean', 'date', 'datetime']),
  required: z.boolean(),
});
export type FieldDefWire = z.infer<typeof FieldDefWireSchema>;

export const LimitsWireSchema = z.object({
  max_steps: z.number().int().positive(),
  max_pages: z.number().int().positive(),
  max_items: z.number().int().positive(),
  timeout_seconds: z.number().int().positive(),
  max_model_calls: z.number().int().positive(),
  max_browser_seconds: z.number().int().positive(),
});
export type LimitsWire = z.infer<typeof LimitsWireSchema>;

export const InputRefWireSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['value', 'artifact', 'credential']),
  privacy: PrivacyClassSchema,
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  artifact_id: UuidSchema.nullish(),
  credential_id: UuidSchema.nullish(),
});
export type InputRefWire = z.infer<typeof InputRefWireSchema>;

export const OutputSpecWireSchema = z.object({
  fields: z.array(FieldDefWireSchema),
  format: ReportFormatSchema.nullish(),
  filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullish(),
});
export type OutputSpecWire = z.infer<typeof OutputSpecWireSchema>;

export const TaskIntentWireSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  owner_id: UuidSchema,
  title: z.string().min(1),
  goal: z.string().min(1),
  locale: z.string(),
  privacy: PrivacyClassSchema,
  browser_mode: BrowserModeSchema,
  inference_mode: InferenceModeSchema,
  status: z.enum(['draft', 'clarifying', 'planning', 'planned', 'archived']),
  site_ids: z.array(UuidSchema),
  inputs: z.array(InputRefWireSchema),
  output_spec: OutputSpecWireSchema,
  limits: LimitsWireSchema,
  parent_task_id: UuidSchema.nullable(),
});
export type TaskIntentWire = z.infer<typeof TaskIntentWireSchema>;

export const PlanNodeWireSchema = z.object({
  key: z.string(),
  kind: z.string(),
  depends_on: z.array(z.string()),
  title: z.string(),
  site_id: UuidSchema.nullable(),
  arguments: z.record(z.string(), z.unknown()),
  expected: z.record(z.string(), z.unknown()),
  risk_hint: RiskClassSchema,
});

export const PlanVersionWireSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  task_id: UuidSchema,
  version: z.number().int().positive(),
  intent_revision: UnsignedIntStringSchema,
  policy_id: UuidSchema,
  workflow_version_id: UuidSchema.nullable(),
  graph: z.object({
    schema_version: z.number().int().positive(),
    nodes: z.array(PlanNodeWireSchema),
  }),
  expected_output: OutputSpecWireSchema,
  digest: Sha256HexSchema,
  confirmation: z.enum(['pending', 'confirmed', 'rejected', 'revoked']),
});
export type PlanVersionWire = z.infer<typeof PlanVersionWireSchema>;

export const VoiceWireSchema = z.object({
  id: UuidSchema,
  workspace_id: UuidSchema,
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  revision: UnsignedIntStringSchema,
  task_id: UuidSchema.nullable(),
  locale: z.string(),
  transcript: z.string().nullable(),
  status: z.enum(['pending', 'ready', 'failed', 'confirmed', 'deleted']),
  model_id: UuidSchema.nullable(),
  confirmed_at: TimestampSchema.nullable(),
});
export type VoiceWire = z.infer<typeof VoiceWireSchema>;

// --- 64-bit Decimal String Utilities (BigInt safe per Doc 05 §1 & Doc 06 §8) ---

export function parseBigIntString(value: string): bigint {
  if (!/^\d+$/.test(value)) {
    throw new Error(`Expected nonnegative decimal integer string, received: ${value}`);
  }
  return BigInt(value);
}

export function compareRevision(a: string, b: string): -1 | 0 | 1 {
  const bigA = parseBigIntString(a);
  const bigB = parseBigIntString(b);
  if (bigA < bigB) return -1;
  if (bigA > bigB) return 1;
  return 0;
}

export function nextSeq(seq: string): string {
  return (parseBigIntString(seq) + 1n).toString();
}

export function formatQuotedEtag(revision: string): string {
  const clean = revision.replace(/^"|"$/g, '');
  parseBigIntString(clean);
  return `"${clean}"`;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function formatTimestamp(iso: string, timeZone = 'Asia/Kolkata'): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return iso;
  }
}
