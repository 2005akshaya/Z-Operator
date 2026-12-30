import type {
  AcceptedOperation,
  AgentSubtask,
  ApprovalRequest,
  Artifact,
  ArtifactDownload,
  AuditEvent,
  BrowserMode,
  BrowserSession,
  ChangeReceipt,
  Clarification,
  CommandReceipt,
  ConsentRecord,
  CorrectionRecord,
  CredentialGrant,
  CredentialRef,
  Dashboard,
  Dataset,
  DatasetRow,
  DeletionJob,
  Device,
  DeviceSession,
  DigitalEmployee,
  DiscoveryCandidate,
  EventPage,
  EvidenceItem,
  ExceptionItem,
  ExceptionResolution,
  FormMapping,
  Frame,
  GoalConditionOp,
  GoalMonitor,
  HealthLive,
  InferenceMode,
  Model,
  ModelPreference,
  ModelRouteRecord,
  ModelRoutingPreferenceMode,
  MonitorCheck,
  Notification,
  NotificationPreference,
  Operation,
  Page,
  Pairing,
  Plan,
  PolicySnapshot,
  PrivacyClass,
  Problem,
  ProviderConnection,
  Quota,
  Recording,
  RecordingEvent,
  RecoveryPreview,
  ReplayFrame,
  Report,
  ReportDownload,
  ReportFormat,
  ResourceGrant,
  RoiBaseline,
  RoiExportResult,
  RoiSummary,
  RoleDefinition,
  Run,
  RunEvent,
  RunItem,
  RunSnapshot,
  RunStep,
  Schedule,
  ScheduleOccurrence,
  ScheduleWebhookKey,
  Simulation,
  Site,
  Skill,
  SkillVersion,
  StreamTicket,
  Task,
  TaskOutputField,
  UsageRecord,
  User,
  VerificationReport,
  VoiceTranscription,
  Workflow,
  WorkflowNode,
  WorkflowTemplate,
  WorkflowValidation,
  WorkflowVersion,
  Workspace,
  WorkspaceMember,
  WorkspaceMembership,
  WorkspaceSettings,
} from '../types/contracts';
import type { PreviewPersonaId } from '../security/rbac';

export type ApiMode = 'fixture' | 'http';

export type PreviewScenarioId =
  | 'normal'
  | 'offline'
  | 'stale_revision'
  | 'quota_blocked'
  | 'session_expired'
  | 'cross_tenant_denied';

export interface RequestOptions {
  reviewedDigest?: string;
  idempotencyKey?: string;
  ifMatch?: string;
  signal?: AbortSignal;
}

/** A completed compilation can return questions instead of a plan version. */
export class ClarificationRequired extends Error {}

export class ApiError extends Error {
  public readonly problem: Problem;
  public readonly status: number;

  constructor(problem: Problem) {
    super(problem.detail || problem.title);
    this.name = 'ApiError';
    this.problem = problem;
    this.status = problem.status;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  email: string;
  name: string;
  password: string;
  locale?: string;
  timezone?: string;
}

export interface ResetPasswordPayload {
  token: string;
  new_password: string;
}

export interface CreateWorkspacePayload {
  name: string;
  kind: 'individual' | 'organization';
}

export interface CreatePairingPayload {
  kind: 'extension' | 'companion';
  name: string;
  public_key: string;
  protocol_version: string;
  capabilities: string[];
}

export interface ApprovePairingPayload {
  fingerprint: string;
  challenge: string;
}

export interface CreateTaskPayload {
  title: string;
  prompt: string;
  language: 'en' | 'ta' | 'hi';
  site_id: string;
  browser_mode: BrowserMode;
  inference_mode: InferenceMode;
  privacy_class: PrivacyClass;
  output_format: 'xlsx' | 'csv' | 'pdf' | 'json';
  output_filter: string;
  output_fields: TaskOutputField[];
  attachment_names?: string[];
  artifact_refs?: { id: string; name: string }[];
  bounds?: { max_steps: number; max_pages: number; max_items: number };
}

export interface UploadArtifactPayload {
  file: Blob | File;
  filename?: string;
  kind: string;
  privacy: PrivacyClass;
  consent_id?: string;
}

export interface ReserveSessionPayload {
  device_id: string;
  site_id?: string;
  credential_id?: string;
}

export interface ReleaseSessionPayload {
  reason?: string;
  expected_epoch: string;
}

export type UpdateTaskPayload = Partial<CreateTaskPayload>;

export interface StartRunPayload {
  task_id: string;
  plan_id: string;
  plan_digest: string;
}

export type RunCommandAction = 'pause' | 'resume' | 'takeover' | 'handback' | 'cancel';

export interface UpdateFormMappingPayload {
  input_reference: string | null;
  preview_value?: string | null;
  status: 'confirmed' | 'rejected' | 'proposed';
}

export interface ApprovalDecisionPayload {
  decision: 'approve' | 'reject' | 'request_revision';
  reason: string;
  nonce: string;
  plan_digest: string;
}

export interface CreateReportPayload {
  dataset_id: string;
  format: ReportFormat;
  output_fields: string[];
  include_verification_summary: boolean;
}

export interface ResolveExceptionPayload {
  action: 'reconcile' | 'correct' | 'retry' | 'skip';
  note: string;
  corrected_fields?: Record<string, string>;
}

export interface RejectRecoveryPayload {
  reason: string;
}

export interface CreateWorkflowPayload {
  name: string;
  description: string;
  site_origin?: string;
}

export interface UpdateWorkflowPayload {
  name?: string;
  description?: string;
  status?: 'archived';
}

export interface UpdateWorkflowVersionPayload {
  source?: WorkflowVersion;
  nodes: WorkflowNode[];
  input_fields?: string[];
  output_fields?: string[];
}

export interface CreateTemplatePayload {
  workflow_version_id: string;
  name: string;
  category: 'CRM' | 'Finance' | 'Forms' | 'Quality';
  description: string;
  tags: string[];
  visibility: 'private' | 'workspace';
}

export interface UpdateTemplatePayload {
  name?: string;
  description?: string;
  status?: 'retired';
}

export interface CreateRecordingPayload {
  device_id: string;
  site_id: string;
  name: string;
  consent_id?: string;
}

export interface ConvertRecordingPayload {
  name: string;
  parameter_fields: string[];
}

export interface CreateSchedulePayload {
  workflow_version_id: string;
  employee_id?: string | null;
  name: string;
  trigger_type: 'once' | 'cron' | 'webhook';
  trigger_label: string;
  time_of_day: string;
  timezone: string;
  run_date?: string;
  end_date_label: string;
  max_runs: number | null;
  misfire_policy: 'coalesce' | 'skip';
}

export interface UpdateSchedulePayload extends Partial<CreateSchedulePayload> {
  source?: Schedule;
  enabled?: boolean;
  status?: 'enabled' | 'paused' | 'disabled';
}

export interface CreateGoalPayload {
  workflow_version_id: string;
  employee_id?: string | null;
  name: string;
  condition_field: string;
  condition_op: GoalConditionOp;
  condition_value: string;
  interval_minutes: number;
  deadline_label: string;
  max_checks: number;
}

export interface UpdateGoalPayload extends Partial<CreateGoalPayload> {
  status?: 'active' | 'paused' | 'stopped';
}

export interface CreateEmployeePayload {
  name: string;
  goal: string;
  workflow_version_id: string;
  site_origin: string;
  remaining_checks: number;
  max_steps?: number;
  max_items?: number;
}

export interface UpdateEmployeePayload extends Partial<CreateEmployeePayload> {
  status?: 'active' | 'paused' | 'draft' | 'stopped';
}

export interface CreateSkillPayload {
  site_id: string;
  name: string;
  subtitle?: string;
}

export interface CreateSkillVersionPayload {
  correction_id?: string | null;
  task_kind: string;
  field_keys: string[];
  rule_summary: string;
}

export interface CreateCorrectionPayload {
  run_id: string;
  incorrect_mapping: string;
  correct_mapping: string;
  persistence: 'reusable_rule' | 'one_time_fix';
  scope_label: string;
  site_origin?: string;
}

export interface UpdateMePayload {
  name?: string;
  locale?: string;
  timezone?: string;
}

export interface CreateRoiBaselinePayload {
  workflow_id?: string | null;
  name: string;
  manual_minutes: string;
  hourly_rate?: string | null;
  currency?: string | null;
  source: string;
  effective_at: string;
}

export interface UpdateRoiBaselinePayload {
  manual_minutes?: string;
  hourly_rate?: string | null;
  currency?: string | null;
  source?: string;
  effective_at?: string;
}

export interface UpdateModelPreferencePayload {
  scope: 'member' | 'workspace';
  preference: ModelRoutingPreferenceMode;
  model_id?: string | null;
  inference_mode: InferenceMode;
  allowed_providers: string[];
}

export interface UpdateProviderPayload {
  enabled: boolean;
  allowed_classes: PrivacyClass[];
}

export interface CreateCredentialPayload {
  site_id: string;
  alias: string;
  storage_mode: 'local_keyring' | 'cloud_vault';
  device_id?: string | null;
}

export interface CreateCredentialGrantPayload {
  member_id: string;
  allowed_ops: string[];
  expires_at?: string | null;
}

export interface CreateInvitationPayload {
  email: string;
  role_id: string;
  expires_in_seconds?: number;
}

export interface CreateRolePayload {
  key: string;
  label: string;
  description?: string;
  permissions: string[];
}

export interface UpdateRolePayload {
  label?: string;
  description?: string;
  permissions?: string[];
}

export interface CreateResourceGrantPayload {
  member_id: string;
  resource_kind: 'site' | 'workflow' | 'credential' | 'schedule' | 'employee';
  resource_id: string;
  capability: string;
  expires_at?: string | null;
}

export interface CreateSitePayload {
  origin: string;
  label: string;
  capabilities: string[];
  restrictions?: {
    allowed_paths?: string[];
    blocked_paths?: string[];
    allow_submit?: boolean;
  };
}

export interface UpdateSitePayload {
  label?: string;
  capabilities?: string[];
  enabled?: boolean;
}

export interface CreatePolicyPayload {
  expected_policy_id: string;
  sensitive_write_rule: string;
  site_scope_rule: string;
  retention_rule: string;
  cloud_egress_rule: string;
  separate_approver_required: boolean;
}

export interface UpdateWorkspaceSettingsPayload {
  privacy_default?: PrivacyClass;
  retention_days?: number;
  timezone?: string;
  max_runs_per_day?: number;
  cloud_egress_default?: 'denied' | 'explicit_consent';
  free_only?: boolean;
}

/**
 * Authoritative Phase 3 Frontend ApiClient contract.
 * Implemented independently by FixtureApiClient (synthetic preview) and HttpApiClient (FastAPI).
 * HttpApiClient NEVER falls back to FixtureApiClient.
 */
export interface ApiClient {
  readonly mode: ApiMode;

  // Global & Health
  getHealthLive(opts?: RequestOptions): Promise<HealthLive>;

  // Auth (Document 05 §3.1)
  login(payload: LoginPayload, opts?: RequestOptions): Promise<{
    user: User;
    csrf_token: string;
    expires_at: string;
    workspaces: Workspace[];
  }>;
  register(payload: RegisterPayload, opts?: RequestOptions): Promise<{ accepted: boolean; recovery_codes?: string[] }>;
  requestRecovery(email: string, opts?: RequestOptions): Promise<{ accepted: boolean }>;
  resetPassword(payload: ResetPasswordPayload, opts?: RequestOptions): Promise<void>;
  verifyEmail(token: string, opts?: RequestOptions): Promise<void>;
  getMe(opts?: RequestOptions): Promise<User>;
  getAuthSession(opts?: RequestOptions): Promise<{
    user: User;
    csrf_token: string;
    expires_at: string;
    workspaces: Workspace[];
  }>;
  updateMe(payload: UpdateMePayload, opts?: RequestOptions): Promise<User>;
  renewSession(opts?: RequestOptions): Promise<{
    user: User;
    csrf_token: string;
    expires_at: string;
    workspaces: Workspace[];
  }>;
  logout(opts?: RequestOptions): Promise<void>;

  // Workspaces (Document 05 §3.1 & §3.2)
  listWorkspaces(params?: { cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Workspace>>;
  createWorkspace(payload: CreateWorkspacePayload, opts?: RequestOptions): Promise<Workspace>;
  getWorkspace(workspaceId: string, opts?: RequestOptions): Promise<Workspace>;
  getWorkspaceMembership(workspaceId: string, opts?: RequestOptions): Promise<WorkspaceMembership>;
  updateWorkspace(workspaceId: string, payload: { name?: string }, opts?: RequestOptions): Promise<Workspace>;
  acceptInvitation(token: string, opts?: RequestOptions): Promise<WorkspaceMember>;
  listModelCatalog(params?: { capability?: string; provider?: string }, opts?: RequestOptions): Promise<Page<Model>>;
  getOperation(workspaceId: string, operationId: string, opts?: RequestOptions): Promise<Operation>;

  // Workspace Scoped Core
  listSites(workspaceId: string, params?: { enabled?: boolean; cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Site>>;
  listDevices(workspaceId: string, params?: { cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Device>>;
  createDevicePairing(workspaceId: string, payload: CreatePairingPayload, opts?: RequestOptions): Promise<Pairing>;
  approveDevicePairing(workspaceId: string, pairingId: string, payload: ApprovePairingPayload, opts?: RequestOptions): Promise<Pairing>;
  revokeDevice(workspaceId: string, deviceId: string, opts?: RequestOptions): Promise<void>;

  // Models & Quota
  listModelAvailability(workspaceId: string, params?: { modality?: string; privacy?: string }, opts?: RequestOptions): Promise<Page<Model>>;
  getQuota(workspaceId: string, params?: { provider?: string }, opts?: RequestOptions): Promise<Quota[]>;

  // Dashboard, ROI & Notifications
  getDashboard(workspaceId: string, params?: { from?: string; to?: string }, opts?: RequestOptions): Promise<Dashboard>;
  getRoiSummary(workspaceId: string, params?: { from?: string; to?: string }, opts?: RequestOptions): Promise<RoiSummary>;
  listNotifications(workspaceId: string, params?: { unread?: boolean; cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Notification>>;
  createStreamTicket(workspaceId: string, payload: { audience: 'web_events' | 'runner'; run_id?: string; session_id?: string }, opts?: RequestOptions): Promise<StreamTicket>;

  // Milestone 2: Tasks, Voice, Clarifications, Plans & Simulations (T01–T04)
  listTasks(workspaceId: string, params?: { status?: string; cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Task>>;
  getTask(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Task>;
  createTask(workspaceId: string, payload: CreateTaskPayload, opts?: RequestOptions): Promise<Task>;
  updateTask(workspaceId: string, taskId: string, payload: UpdateTaskPayload, opts?: RequestOptions): Promise<Task>;
  archiveTask(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<void>;
  recordConsent(workspaceId: string, payload: { kind: 'voice_capture' | 'tab_recording' | 'discovery' | 'correction_learning'; granted: boolean }, opts?: RequestOptions): Promise<{ granted: boolean }>;
  createVoiceTranscription(
    workspaceId: string,
    payload: {
      language: 'en' | 'ta' | 'hi';
      sample_phrase?: string;
      audio_artifact_id?: string;
      consent_id?: string;
      task_id?: string;
    },
    opts?: RequestOptions,
  ): Promise<VoiceTranscription>;
  getVoiceTranscription(workspaceId: string, transcriptionId: string, opts?: RequestOptions): Promise<VoiceTranscription>;
  updateVoiceTranscription(workspaceId: string, transcriptionId: string, payload: { transcript: string; confirmed: boolean }, opts?: RequestOptions): Promise<VoiceTranscription>;
  deleteVoiceTranscription(workspaceId: string, transcriptionId: string, opts?: RequestOptions): Promise<void>;
  listClarifications(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Clarification[]>;
  answerClarification(workspaceId: string, taskId: string, questionId: string, answer: string, opts?: RequestOptions): Promise<Clarification>;
  generatePlan(workspaceId: string, taskId: string, opts?: RequestOptions & { workflowVersionId?: string; expectedIntentRevision?: string }): Promise<Plan>;
  listPlans(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Plan[]>;
  getPlan(workspaceId: string, taskId: string, planId: string, opts?: RequestOptions): Promise<Plan>;
  confirmPlan(workspaceId: string, taskId: string, planId: string, payload: { digest: string; decision?: 'confirm' | 'reject' | 'revoke' }, opts?: RequestOptions): Promise<Plan>;
  createSimulation(workspaceId: string, payload: { task_id: string; plan_id: string; plan_digest: string }, opts?: RequestOptions): Promise<Simulation>;
  getSimulation(workspaceId: string, simulationId: string, opts?: RequestOptions): Promise<Simulation>;

  // Milestone 2: Live Runs, Sessions, Mappings & Approvals (R01–R02, AP01–AP02)
  listRuns(workspaceId: string, params?: { status?: string; kind?: string; cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Run>>;
  getRun(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Run>;
  getRunSnapshot(workspaceId: string, runId: string, opts?: RequestOptions): Promise<RunSnapshot>;
  startRun(workspaceId: string, payload: StartRunPayload, opts?: RequestOptions): Promise<Run>;
  listRunSteps(workspaceId: string, runId: string, opts?: RequestOptions): Promise<RunStep[]>;
  listRunItems(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Page<RunItem>>;
  listRunEvents(workspaceId: string, runId: string, params?: { after_seq?: string }, opts?: RequestOptions): Promise<RunEvent[]>;
  getRunEventsPage(workspaceId: string, runId: string, params?: { after_seq?: string; limit?: number }, opts?: RequestOptions): Promise<EventPage>;
  sendRunCommand(workspaceId: string, runId: string, command: RunCommandAction, opts?: RequestOptions & { expectedEpoch?: string; reason?: string }): Promise<Run>;
  getRunCommand(workspaceId: string, runId: string, commandId: string, opts?: RequestOptions): Promise<CommandReceipt>;
  listRunSessions(workspaceId: string, runId: string, opts?: RequestOptions): Promise<BrowserSession[]>;
  reserveRunSession(workspaceId: string, runId: string, payload: ReserveSessionPayload, opts?: RequestOptions): Promise<BrowserSession>;
  getSession(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<BrowserSession>;
  getSessionFrame(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<Frame>;
  releaseSession(workspaceId: string, sessionId: string, payload: ReleaseSessionPayload, opts?: RequestOptions): Promise<AcceptedOperation | BrowserSession>;
  captureSessionFrame(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<BrowserSession>;
  triggerAuthHandoff(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<BrowserSession>;
  uploadArtifact(workspaceId: string, payload: UploadArtifactPayload, opts?: RequestOptions): Promise<Artifact>;
  getArtifact(workspaceId: string, artifactId: string, opts?: RequestOptions): Promise<Artifact>;
  deleteArtifact(workspaceId: string, artifactId: string, opts?: RequestOptions): Promise<AcceptedOperation>;
  listFormMappings(workspaceId: string, runId: string, opts?: RequestOptions): Promise<FormMapping[]>;
  updateFormMapping(workspaceId: string, mappingId: string, payload: UpdateFormMappingPayload, opts?: RequestOptions): Promise<FormMapping>;
  listRunModelRoutes(workspaceId: string, runId: string, opts?: RequestOptions): Promise<ModelRouteRecord[]>;
  listRunAgents(workspaceId: string, runId: string, opts?: RequestOptions): Promise<AgentSubtask[]>;
  listApprovals(workspaceId: string, params?: { status?: 'pending' | 'history' }, opts?: RequestOptions): Promise<Page<ApprovalRequest>>;
  getApproval(workspaceId: string, approvalId: string, opts?: RequestOptions): Promise<ApprovalRequest>;
  decideApproval(workspaceId: string, approvalId: string, payload: ApprovalDecisionPayload, opts?: RequestOptions): Promise<ApprovalRequest>;

  // Milestone 3: Datasets, Reports, History/Replay, Evidence/Verification, Exceptions & Recovery (DA01–E02)
  listDatasets(workspaceId: string, params?: { run_id?: string }, opts?: RequestOptions): Promise<Page<Dataset>>;
  getDataset(workspaceId: string, datasetId: string, opts?: RequestOptions): Promise<Dataset>;
  listDatasetRows(
    workspaceId: string,
    datasetId: string,
    params?: { status?: string; verification?: string; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<DatasetRow>>;
  listReports(workspaceId: string, params?: { run_id?: string }, opts?: RequestOptions): Promise<Page<Report>>;
  getReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<Report>;
  createReport(workspaceId: string, runId: string, payload: CreateReportPayload, opts?: RequestOptions): Promise<Report>;
  downloadReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<ReportDownload>;
  deleteReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<void>;
  getRunReplay(workspaceId: string, runId: string, opts?: RequestOptions): Promise<ReplayFrame[]>;
  getRunEvidence(workspaceId: string, runId: string, opts?: RequestOptions): Promise<EvidenceItem[]>;
  getRunVerification(workspaceId: string, runId: string, opts?: RequestOptions): Promise<VerificationReport>;
  recheckRunVerification(workspaceId: string, runId: string, opts?: RequestOptions): Promise<VerificationReport>;
  rerunFromHistory(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Run>;
  downloadArtifact(workspaceId: string, artifactId: string, opts?: RequestOptions): Promise<ArtifactDownload>;
  listExceptions(
    workspaceId: string,
    params?: { status?: string; run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<ExceptionItem>>;
  getException(workspaceId: string, exceptionId: string, opts?: RequestOptions): Promise<ExceptionItem>;
  listExceptionResolutions(workspaceId: string, exceptionId: string, opts?: RequestOptions): Promise<ExceptionResolution[]>;
  resolveException(
    workspaceId: string,
    exceptionId: string,
    payload: ResolveExceptionPayload,
    opts?: RequestOptions,
  ): Promise<{ exception: ExceptionItem; resolution: ExceptionResolution }>;
  listChanges(workspaceId: string, params?: { run_id?: string }, opts?: RequestOptions): Promise<Page<ChangeReceipt>>;
  createRecovery(workspaceId: string, changeId: string, opts?: RequestOptions): Promise<RecoveryPreview>;
  getRecovery(workspaceId: string, recoveryId: string, opts?: RequestOptions): Promise<RecoveryPreview>;
  executeRecovery(workspaceId: string, recoveryId: string, opts?: RequestOptions): Promise<{ recovery: RecoveryPreview; run: Run }>;
  rejectRecovery(
    workspaceId: string,
    recoveryId: string,
    payload: RejectRecoveryPayload,
    opts?: RequestOptions,
  ): Promise<RecoveryPreview>;

  // Milestone 4: Workflows, Templates, Recordings, Schedules, Goals, Employees, Skills, Discovery & Corrections (W01–I04)
  listWorkflows(workspaceId: string, params?: { status?: string }, opts?: RequestOptions): Promise<Page<Workflow>>;
  createWorkflow(workspaceId: string, payload: CreateWorkflowPayload, opts?: RequestOptions): Promise<Workflow>;
  getWorkflow(workspaceId: string, workflowId: string, opts?: RequestOptions): Promise<Workflow>;
  updateWorkflow(workspaceId: string, workflowId: string, payload: UpdateWorkflowPayload, opts?: RequestOptions): Promise<Workflow>;
  cloneWorkflow(workspaceId: string, workflowId: string, payload: { version_id: string; name: string }, opts?: RequestOptions): Promise<Workflow>;
  listWorkflowVersions(workspaceId: string, workflowId: string, opts?: RequestOptions): Promise<WorkflowVersion[]>;
  createWorkflowVersion(workspaceId: string, workflowId: string, payload: UpdateWorkflowVersionPayload, opts?: RequestOptions): Promise<WorkflowVersion>;
  getWorkflowVersion(workspaceId: string, workflowId: string, versionId: string, opts?: RequestOptions): Promise<WorkflowVersion>;
  updateWorkflowVersion(workspaceId: string, workflowId: string, versionId: string, payload: UpdateWorkflowVersionPayload, opts?: RequestOptions): Promise<WorkflowVersion>;
  validateWorkflowVersion(workspaceId: string, workflowId: string, versionId: string, opts?: RequestOptions): Promise<WorkflowValidation>;
  publishWorkflowVersion(workspaceId: string, workflowId: string, versionId: string, opts?: RequestOptions): Promise<WorkflowVersion>;

  listTemplates(workspaceId: string, params?: { category?: string; search?: string }, opts?: RequestOptions): Promise<Page<WorkflowTemplate>>;
  createTemplate(workspaceId: string, payload: CreateTemplatePayload, opts?: RequestOptions): Promise<WorkflowTemplate>;
  updateTemplate(workspaceId: string, templateId: string, payload: UpdateTemplatePayload, opts?: RequestOptions): Promise<WorkflowTemplate>;
  instantiateTemplate(workspaceId: string, templateId: string, payload: { name: string }, opts?: RequestOptions): Promise<Workflow>;

  listRecordings(workspaceId: string, opts?: RequestOptions): Promise<Page<Recording>>;
  createRecording(workspaceId: string, payload: CreateRecordingPayload, opts?: RequestOptions): Promise<Recording>;
  listRecordingEvents(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<RecordingEvent[]>;
  stopRecording(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<Recording>;
  convertRecording(workspaceId: string, recordingId: string, payload: ConvertRecordingPayload, opts?: RequestOptions): Promise<{ recording: Recording; workflow: Workflow }>;
  deleteRecording(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<void>;

  listSchedules(workspaceId: string, opts?: RequestOptions): Promise<Page<Schedule>>;
  createSchedule(workspaceId: string, payload: CreateSchedulePayload, opts?: RequestOptions): Promise<Schedule>;
  getSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<Schedule>;
  updateSchedule(workspaceId: string, scheduleId: string, payload: UpdateSchedulePayload, opts?: RequestOptions): Promise<Schedule>;
  deleteSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<void>;
  listScheduleOccurrences(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<ScheduleOccurrence[]>;
  testTriggerSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<{ occurrence: ScheduleOccurrence; simulation?: Simulation }>;
  generateScheduleWebhookKey(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<ScheduleWebhookKey>;

  listGoals(workspaceId: string, opts?: RequestOptions): Promise<Page<GoalMonitor>>;
  createGoal(workspaceId: string, payload: CreateGoalPayload, opts?: RequestOptions): Promise<GoalMonitor>;
  getGoal(workspaceId: string, goalId: string, opts?: RequestOptions): Promise<GoalMonitor>;
  updateGoal(workspaceId: string, goalId: string, payload: UpdateGoalPayload, opts?: RequestOptions): Promise<GoalMonitor>;
  listGoalChecks(workspaceId: string, goalId: string, opts?: RequestOptions): Promise<MonitorCheck[]>;

  listEmployees(workspaceId: string, opts?: RequestOptions): Promise<Page<DigitalEmployee>>;
  createEmployee(workspaceId: string, payload: CreateEmployeePayload, opts?: RequestOptions): Promise<DigitalEmployee>;
  getEmployee(workspaceId: string, employeeId: string, opts?: RequestOptions): Promise<DigitalEmployee>;
  updateEmployee(workspaceId: string, employeeId: string, payload: UpdateEmployeePayload, opts?: RequestOptions): Promise<DigitalEmployee>;
  listEmployeeRuns(workspaceId: string, employeeId: string, opts?: RequestOptions): Promise<Run[]>;

  listSkills(workspaceId: string, opts?: RequestOptions): Promise<Page<Skill>>;
  createSkill(workspaceId: string, payload: CreateSkillPayload, opts?: RequestOptions): Promise<Skill>;
  updateSkill(workspaceId: string, skillId: string, payload: { name?: string; status?: 'disabled' | 'archived' }, opts?: RequestOptions): Promise<Skill>;
  listSkillVersions(workspaceId: string, skillId: string, opts?: RequestOptions): Promise<SkillVersion[]>;
  createSkillVersion(workspaceId: string, skillId: string, payload: CreateSkillVersionPayload, opts?: RequestOptions): Promise<SkillVersion>;
  testSkillVersion(workspaceId: string, skillId: string, versionId: string, opts?: RequestOptions): Promise<SkillVersion>;
  approveSkillVersion(workspaceId: string, skillId: string, versionId: string, payload: { digest: string }, opts?: RequestOptions): Promise<SkillVersion>;

  listConsents(workspaceId: string, opts?: RequestOptions): Promise<ConsentRecord[]>;
  listDiscoveryCandidates(workspaceId: string, opts?: RequestOptions): Promise<Page<DiscoveryCandidate>>;
  decideDiscoveryCandidate(workspaceId: string, candidateId: string, payload: { decision: 'accept' | 'dismiss'; name?: string }, opts?: RequestOptions): Promise<{ candidate: DiscoveryCandidate; workflow?: Workflow }>;
  requestDeletion(workspaceId: string, payload: { resource_kind: string; reason: string }, opts?: RequestOptions): Promise<DeletionJob>;

  listCorrections(workspaceId: string, opts?: RequestOptions): Promise<Page<CorrectionRecord>>;
  createCorrection(workspaceId: string, payload: CreateCorrectionPayload, opts?: RequestOptions): Promise<CorrectionRecord>;
  updateCorrection(workspaceId: string, correctionId: string, payload: { status: 'accepted' | 'rejected' | 'withdrawn' }, opts?: RequestOptions): Promise<CorrectionRecord>;

  // Milestone 5: Analytics, Notifications, Settings, Governance & Extension (AN01–X05)
  listUsage(workspaceId: string, params?: { from?: string; to?: string; metric?: string }, opts?: RequestOptions): Promise<Page<UsageRecord>>;
  listRoiBaselines(workspaceId: string, params?: { workflow_id?: string }, opts?: RequestOptions): Promise<Page<RoiBaseline>>;
  createRoiBaseline(workspaceId: string, payload: CreateRoiBaselinePayload, opts?: RequestOptions): Promise<RoiBaseline>;
  updateRoiBaseline(workspaceId: string, baselineId: string, payload: UpdateRoiBaselinePayload, opts?: RequestOptions): Promise<RoiBaseline>;
  exportRoiSummary(workspaceId: string, payload: { from?: string; to?: string; workflow_id?: string; format: ReportFormat }, opts?: RequestOptions): Promise<RoiExportResult>;

  markNotificationRead(workspaceId: string, notificationId: string, opts?: RequestOptions): Promise<Notification>;
  markAllNotificationsRead(workspaceId: string, payload: { through: string }, opts?: RequestOptions): Promise<{ updated: number }>;
  listNotificationPreferences(workspaceId: string, opts?: RequestOptions): Promise<NotificationPreference[]>;
  updateNotificationPreference(
    workspaceId: string,
    channel: 'in_app' | 'email' | 'webhook',
    payload: { enabled: boolean; config: { frequency: 'instant' | 'digest'; target_label?: string } },
    opts?: RequestOptions,
  ): Promise<NotificationPreference>;

  getModelPreferences(workspaceId: string, params?: { scope?: 'member' | 'workspace' }, opts?: RequestOptions): Promise<ModelPreference>;
  updateModelPreferences(workspaceId: string, payload: UpdateModelPreferencePayload, opts?: RequestOptions): Promise<ModelPreference>;
  listProviders(workspaceId: string, opts?: RequestOptions): Promise<Page<ProviderConnection>>;
  updateProvider(workspaceId: string, provider: string, payload: UpdateProviderPayload, opts?: RequestOptions): Promise<ProviderConnection>;
  verifyProvider(workspaceId: string, provider: string, opts?: RequestOptions): Promise<ProviderConnection>;

  listCredentials(workspaceId: string, params?: { site_id?: string }, opts?: RequestOptions): Promise<Page<CredentialRef>>;
  createCredential(workspaceId: string, payload: CreateCredentialPayload, opts?: RequestOptions): Promise<CredentialRef>;
  updateCredential(workspaceId: string, credentialId: string, payload: { alias?: string }, opts?: RequestOptions): Promise<CredentialRef>;
  enrollCredential(workspaceId: string, credentialId: string, payload?: { device_id?: string }, opts?: RequestOptions): Promise<CredentialRef>;
  revokeCredential(workspaceId: string, credentialId: string, opts?: RequestOptions): Promise<void>;
  listCredentialGrants(workspaceId: string, credentialId: string, opts?: RequestOptions): Promise<Page<CredentialGrant>>;
  createCredentialGrant(workspaceId: string, credentialId: string, payload: CreateCredentialGrantPayload, opts?: RequestOptions): Promise<CredentialGrant>;
  revokeCredentialGrant(workspaceId: string, credentialId: string, grantId: string, opts?: RequestOptions): Promise<void>;

  exchangeDevicePairing(
    workspaceId: string,
    pairingId: string,
    payload: { challenge: string; public_key: string; signature: string; client_nonce: string },
    opts?: RequestOptions,
  ): Promise<DeviceSession>;

  listMembers(workspaceId: string, params?: { status?: string }, opts?: RequestOptions): Promise<Page<WorkspaceMember>>;
  createInvitation(workspaceId: string, payload: CreateInvitationPayload, opts?: RequestOptions): Promise<WorkspaceMember>;
  deleteInvitation(workspaceId: string, invitationId: string, opts?: RequestOptions): Promise<void>;
  updateMember(workspaceId: string, memberId: string, payload: { status: 'active' | 'suspended' | 'revoked' }, opts?: RequestOptions): Promise<WorkspaceMember>;
  setMemberRoles(workspaceId: string, memberId: string, payload: { role_ids: string[] }, opts?: RequestOptions): Promise<WorkspaceMember>;

  listRoles(workspaceId: string, opts?: RequestOptions): Promise<Page<RoleDefinition>>;
  createRole(workspaceId: string, payload: CreateRolePayload, opts?: RequestOptions): Promise<RoleDefinition>;
  updateRole(workspaceId: string, roleId: string, payload: UpdateRolePayload, opts?: RequestOptions): Promise<RoleDefinition>;

  listResourceGrants(workspaceId: string, params?: { member_id?: string; resource_kind?: string }, opts?: RequestOptions): Promise<Page<ResourceGrant>>;
  createResourceGrant(workspaceId: string, payload: CreateResourceGrantPayload, opts?: RequestOptions): Promise<ResourceGrant>;
  deleteResourceGrant(workspaceId: string, grantId: string, opts?: RequestOptions): Promise<void>;

  createSite(workspaceId: string, payload: CreateSitePayload, opts?: RequestOptions): Promise<Site>;
  updateSite(workspaceId: string, siteId: string, payload: UpdateSitePayload, opts?: RequestOptions): Promise<Site>;
  listPolicies(workspaceId: string, opts?: RequestOptions): Promise<Page<PolicySnapshot>>;
  createPolicy(workspaceId: string, payload: CreatePolicyPayload, opts?: RequestOptions): Promise<PolicySnapshot>;
  getWorkspaceSettings(workspaceId: string, opts?: RequestOptions): Promise<WorkspaceSettings>;
  updateWorkspaceSettings(workspaceId: string, payload: UpdateWorkspaceSettingsPayload, opts?: RequestOptions): Promise<WorkspaceSettings>;
  listDeletions(workspaceId: string, opts?: RequestOptions): Promise<DeletionJob[]>;
  getDeletion(workspaceId: string, deletionId: string, opts?: RequestOptions): Promise<DeletionJob>;

  listAuditEvents(workspaceId: string, params?: { resource_kind?: string; from?: string; to?: string }, opts?: RequestOptions): Promise<Page<AuditEvent>>;

  // Auth & CSRF lifecycle hooks (optional; implemented on HttpApiClient)
  hasCsrfToken?(): boolean;
  setCsrfToken?(token: string | null): void;
  setOnUnauthorized?(handler: ((problem: Problem) => void) | null): void;
  setOnWorkspaceAccessRevoked?(handler: ((workspaceId: string, problem: Problem) => void) | null): void;

  // Preview-only simulation hooks (optional; implemented ONLY on FixtureApiClient, never on HttpApiClient)
  setPreviewPersona?(persona: PreviewPersonaId): void;
  setPreviewScenario?(scenario: PreviewScenarioId): void;
  getPreviewState?(): { persona: PreviewPersonaId; scenario: PreviewScenarioId };
  simulateNextRunEvent?(workspaceId: string, runId: string): Promise<RunEvent>;
}
