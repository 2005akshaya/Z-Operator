import {
  generateIdempotencyKey,
  nextSeq,
  TERMINAL_RUN_STATES,
  type AcceptedOperation,
  type ActionKind,
  type AgentSubtask,
  type ApprovalRequest,
  type Artifact,
  type ArtifactDownload,
  type AuditEvent,
  type BrowserSession,
  type ChangeReceipt,
  type Clarification,
  type CommandReceipt,
  type ConsentRecord,
  type CorrectionRecord,
  type CredentialGrant,
  type CredentialRef,
  type Dashboard,
  type Dataset,
  type DatasetRow,
  type DeletionJob,
  type Device,
  type DeviceSession,
  type DigitalEmployee,
  type DiscoveryCandidate,
  type EventPage,
  type EvidenceItem,
  type ExceptionItem,
  type ExceptionResolution,
  type FormMapping,
  type Frame,
  type GoalMonitor,
  type HealthLive,
  type Model,
  type ModelPreference,
  type ModelRouteRecord,
  type MonitorCheck,
  type Notification,
  type NotificationPreference,
  type Operation,
  type Page,
  type Pairing,
  type Plan,
  type PolicySnapshot,
  type Problem,
  type ProviderConnection,
  type Quota,
  type Recording,
  type RecordingEvent,
  type RecoveryPreview,
  type ReplayFrame,
  type Report,
  type ReportDownload,
  type ReportFormat,
  type ResourceGrant,
  type RoiBaseline,
  type RoiExportResult,
  type RoiSummary,
  type RoleDefinition,
  type Run,
  type RunEvent,
  type RunItem,
  type RunSnapshot,
  type RunStep,
  type Schedule,
  type ScheduleOccurrence,
  type ScheduleWebhookKey,
  type Session,
  type Simulation,
  type Site,
  type Skill,
  type SkillVersion,
  type StreamTicket,
  type Task,
  type UsageRecord,
  type User,
  type VerificationReport,
  type VoiceTranscription,
  type Workflow,
  type WorkflowNode,
  type WorkflowTemplate,
  type WorkflowValidation,
  type WorkflowVersion,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceMembership,
  type WorkspaceSettings,
} from '../types/contracts';
import { hasCapability, PREVIEW_PERSONAS, type CapabilityCode, type PreviewPersonaId } from '../security/rbac';
import {
  ApiError,
  type ApiClient,
  type ApprovalDecisionPayload,
  type ApprovePairingPayload,
  type ConvertRecordingPayload,
  type CreateCorrectionPayload,
  type CreateCredentialGrantPayload,
  type CreateCredentialPayload,
  type CreateEmployeePayload,
  type CreateGoalPayload,
  type CreateInvitationPayload,
  type CreatePairingPayload,
  type CreatePolicyPayload,
  type CreateRecordingPayload,
  type CreateReportPayload,
  type CreateResourceGrantPayload,
  type CreateRoiBaselinePayload,
  type CreateRolePayload,
  type CreateSchedulePayload,
  type CreateSitePayload,
  type CreateSkillPayload,
  type CreateSkillVersionPayload,
  type CreateTaskPayload,
  type CreateTemplatePayload,
  type CreateWorkflowPayload,
  type CreateWorkspacePayload,
  type LoginPayload,
  type PreviewScenarioId,
  type RegisterPayload,
  type RejectRecoveryPayload,
  type ReleaseSessionPayload,
  type RequestOptions,
  type ReserveSessionPayload,
  type ResetPasswordPayload,
  type ResolveExceptionPayload,
  type RunCommandAction,
  type StartRunPayload,
  type UploadArtifactPayload,
  type UpdateEmployeePayload,
  type UpdateFormMappingPayload,
  type UpdateGoalPayload,
  type UpdateMePayload,
  type UpdateModelPreferencePayload,
  type UpdateProviderPayload,
  type UpdateRoiBaselinePayload,
  type UpdateRolePayload,
  type UpdateSchedulePayload,
  type UpdateSitePayload,
  type UpdateTaskPayload,
  type UpdateTemplatePayload,
  type UpdateWorkflowPayload,
  type UpdateWorkflowVersionPayload,
  type UpdateWorkspaceSettingsPayload,
} from './client';
import {
  createInitialDashboard,
  FIXTURE_IDS,
  INITIAL_DEVICES,
  INITIAL_MODELS,
  INITIAL_NOTIFICATIONS,
  INITIAL_QUOTAS,
  INITIAL_ROI,
  INITIAL_RUNS,
  INITIAL_SITES,
  INITIAL_WORKSPACES,
} from './fixtureData';
import {
  EXTRA_M2_RUNS,
  INITIAL_AGENT_SUBTASKS,
  INITIAL_APPROVALS,
  INITIAL_CLARIFICATIONS,
  INITIAL_FORM_MAPPINGS,
  INITIAL_MODEL_ROUTES,
  INITIAL_PLANS,
  INITIAL_RUN_EVENTS,
  INITIAL_RUN_ITEMS,
  INITIAL_RUN_STEPS,
  INITIAL_SESSIONS,
  INITIAL_SIMULATIONS,
  INITIAL_TASKS,
  SAMPLE_PLAN_DIGEST_V2,
} from './milestone2Fixtures';
import {
  EXTRA_M3_HISTORY_RUNS,
  INITIAL_CHANGES,
  INITIAL_DATASET_ROWS,
  INITIAL_DATASETS,
  INITIAL_EVIDENCE,
  INITIAL_EXCEPTION_RESOLUTIONS,
  INITIAL_EXCEPTIONS,
  INITIAL_RECOVERIES,
  INITIAL_REPLAY_FRAMES,
  INITIAL_REPORTS,
  INITIAL_VERIFICATIONS,
} from './milestone3Fixtures';
import {
  INITIAL_CONSENTS,
  INITIAL_CORRECTIONS,
  INITIAL_DISCOVERY_CANDIDATES,
  INITIAL_EMPLOYEES,
  INITIAL_GOAL_CHECKS,
  INITIAL_GOALS,
  INITIAL_RECORDING_EVENTS,
  INITIAL_RECORDINGS,
  INITIAL_SCHEDULE_OCCURRENCES,
  INITIAL_SCHEDULES,
  INITIAL_SKILL_VERSIONS,
  INITIAL_SKILLS,
  INITIAL_TEMPLATES,
  INITIAL_WORKFLOW_VERSIONS,
  INITIAL_WORKFLOWS,
} from './milestone4Fixtures';
import { createInitialMilestone5State, type Milestone5WorkspaceState } from './milestone5Fixtures';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeUuid(counter: number): string {
  const hex = counter.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

function makeProblem(
  status: number,
  code: string,
  title: string,
  detail: string,
  instance: string,
  extra?: Partial<Problem>,
): ApiError {
  return new ApiError({
    type: `https://z-operator.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`,
    title,
    status,
    detail,
    instance,
    code,
    correlation_id: generateIdempotencyKey(),
    ...extra,
  });
}

/**
 * Deterministic stateful synthetic fixture adapter for Design Preview mode.
 * Implements the full ApiClient interface with realistic latency, RBAC checks,
 * Idempotency-Key conflict checking, cross-tenant 404 isolation, and preview scenarios.
 */
export class FixtureApiClient implements ApiClient {
  public readonly mode = 'fixture' as const;

  private persona: PreviewPersonaId = 'owner_operator';
  private scenario: PreviewScenarioId = 'normal';
  private authenticated = true;
  private idCounter = 5000;
  private readonly latencyMs: number;

  private workspaces: Workspace[] = clone(INITIAL_WORKSPACES);
  private sitesByWs: Record<string, Site[]> = clone(INITIAL_SITES);
  private devicesByWs: Record<string, Device[]> = clone(INITIAL_DEVICES);
  private pairingsByWs: Record<string, Pairing[]> = {};
  private models: Model[] = clone(INITIAL_MODELS);
  private quotas: Quota[] = clone(INITIAL_QUOTAS);
  private runsByWs: Record<string, Run[]> = {
    ...clone(INITIAL_RUNS),
    [FIXTURE_IDS.workspaceNorthstar]: [
      ...clone(INITIAL_RUNS[FIXTURE_IDS.workspaceNorthstar] ?? []),
      ...clone(EXTRA_M2_RUNS),
      ...clone(EXTRA_M3_HISTORY_RUNS),
    ],
  };
  private notificationsByWs: Record<string, Notification[]> = clone(INITIAL_NOTIFICATIONS);
  private tasksByWs: Record<string, Task[]> = clone(INITIAL_TASKS);
  private voiceByWs: Record<string, VoiceTranscription[]> = {};
  private clarificationsByTask: Record<string, Clarification[]> = clone(INITIAL_CLARIFICATIONS);
  private plansByTask: Record<string, Plan[]> = clone(INITIAL_PLANS);
  private simulationsById: Record<string, Simulation> = clone(INITIAL_SIMULATIONS);
  private runStepsByRun: Record<string, RunStep[]> = clone(INITIAL_RUN_STEPS);
  private runItemsByRun: Record<string, RunItem[]> = clone(INITIAL_RUN_ITEMS);
  private runEventsByRun: Record<string, RunEvent[]> = clone(INITIAL_RUN_EVENTS);
  private sessionsByRun: Record<string, BrowserSession[]> = clone(INITIAL_SESSIONS);
  private formMappingsByRun: Record<string, FormMapping[]> = clone(INITIAL_FORM_MAPPINGS);
  private modelRoutesByRun: Record<string, ModelRouteRecord[]> = clone(INITIAL_MODEL_ROUTES);
  private agentSubtasksByRun: Record<string, AgentSubtask[]> = clone(INITIAL_AGENT_SUBTASKS);
  private approvalsByWs: Record<string, ApprovalRequest[]> = clone(INITIAL_APPROVALS);
  private datasetsByWs: Record<string, Dataset[]> = clone(INITIAL_DATASETS);
  private datasetRowsById: Record<string, DatasetRow[]> = clone(INITIAL_DATASET_ROWS);
  private reportsByWs: Record<string, Report[]> = clone(INITIAL_REPORTS);
  private replayByRun: Record<string, ReplayFrame[]> = clone(INITIAL_REPLAY_FRAMES);
  private verificationByRun: Record<string, VerificationReport> = clone(INITIAL_VERIFICATIONS);
  private evidenceByRun: Record<string, EvidenceItem[]> = clone(INITIAL_EVIDENCE);
  private exceptionsByWs: Record<string, ExceptionItem[]> = clone(INITIAL_EXCEPTIONS);
  private exceptionResolutionsById: Record<string, ExceptionResolution[]> = clone(INITIAL_EXCEPTION_RESOLUTIONS);
  private changesByWs: Record<string, ChangeReceipt[]> = clone(INITIAL_CHANGES);
  private recoveriesById: Record<string, RecoveryPreview> = clone(INITIAL_RECOVERIES);
  private workflowsByWs: Record<string, Workflow[]> = clone(INITIAL_WORKFLOWS);
  private workflowVersionsByWf: Record<string, WorkflowVersion[]> = clone(INITIAL_WORKFLOW_VERSIONS);
  private templatesByWs: Record<string, WorkflowTemplate[]> = clone(INITIAL_TEMPLATES);
  private recordingsByWs: Record<string, Recording[]> = clone(INITIAL_RECORDINGS);
  private recordingEventsById: Record<string, RecordingEvent[]> = clone(INITIAL_RECORDING_EVENTS);
  private schedulesByWs: Record<string, Schedule[]> = clone(INITIAL_SCHEDULES);
  private occurrencesBySchedule: Record<string, ScheduleOccurrence[]> = clone(INITIAL_SCHEDULE_OCCURRENCES);
  private goalsByWs: Record<string, GoalMonitor[]> = clone(INITIAL_GOALS);
  private goalChecksByGoal: Record<string, MonitorCheck[]> = clone(INITIAL_GOAL_CHECKS);
  private employeesByWs: Record<string, DigitalEmployee[]> = clone(INITIAL_EMPLOYEES);
  private skillsByWs: Record<string, Skill[]> = clone(INITIAL_SKILLS);
  private skillVersionsBySkill: Record<string, SkillVersion[]> = clone(INITIAL_SKILL_VERSIONS);
  private consentsByWs: Record<string, ConsentRecord[]> = clone(INITIAL_CONSENTS);
  private candidatesByWs: Record<string, DiscoveryCandidate[]> = clone(INITIAL_DISCOVERY_CANDIDATES);
  private correctionsByWs: Record<string, CorrectionRecord[]> = clone(INITIAL_CORRECTIONS);
  private m5ByWs: Record<string, Milestone5WorkspaceState> = createInitialMilestone5State();
  private userOverrides: Partial<Record<PreviewPersonaId, Partial<Pick<User, 'name' | 'locale' | 'timezone'>>>> = {};
  private idempotencyStore = new Map<string, { payloadHash: string; response: unknown }>();

  constructor(options?: { latencyMs?: number; initialAuthenticated?: boolean }) {
    this.latencyMs = options?.latencyMs ?? 120;
    this.authenticated = options?.initialAuthenticated ?? true;
  }

  private assertCapability(capability: CapabilityCode, path: string): void {
    const profile = PREVIEW_PERSONAS[this.persona];
    if (!hasCapability(profile.capabilities, capability)) {
      throw makeProblem(
        403,
        'SCOPE_DENIED',
        'Permission required',
        `Your active preview role (${profile.roleSummary}) does not include ${capability}.`,
        path,
      );
    }
  }

  private assertNotStale(currentRevision: string, opts: RequestOptions | undefined, path: string): void {
    if (this.scenario === 'stale_revision') {
      throw makeProblem(
        409,
        'STALE_REVISION',
        'Resource modified elsewhere',
        'The resource revision changed before your update was applied. Refresh to inspect the latest version.',
        path,
        { current_revision: nextSeq(currentRevision) },
      );
    }
    if (opts?.ifMatch) {
      const cleaned = opts.ifMatch.replace(/^"|"$/g, '');
      if (cleaned !== currentRevision) {
        throw makeProblem(
          409,
          'STALE_REVISION',
          'Revision mismatch',
          `Expected revision ${currentRevision}, but request carried ${cleaned}. Refresh and retry.`,
          path,
          { current_revision: currentRevision },
        );
      }
    }
  }

  public setPreviewPersona(persona: PreviewPersonaId): void {
    this.persona = persona;
  }

  public setPreviewScenario(scenario: PreviewScenarioId): void {
    this.scenario = scenario;
  }

  public getPreviewState(): { persona: PreviewPersonaId; scenario: PreviewScenarioId } {
    return { persona: this.persona, scenario: this.scenario };
  }

  private async delay(signal?: AbortSignal): Promise<void> {
    if (this.latencyMs <= 0) return;
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => resolve(), this.latencyMs);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    });
  }

  private currentUser(): User {
    const profile = PREVIEW_PERSONAS[this.persona];
    const override = this.userOverrides[this.persona];
    return {
      id: FIXTURE_IDS.userOperator,
      email: profile.email,
      name: override?.name ?? profile.name,
      locale: override?.locale ?? 'en',
      timezone: override?.timezone ?? 'Asia/Kolkata',
      status: 'active',
      verified_at: '2026-12-01T08:00:00Z',
    };
  }

  private getM5(workspaceId: string): Milestone5WorkspaceState {
    if (!this.m5ByWs[workspaceId]) {
      const template = createInitialMilestone5State()[FIXTURE_IDS.workspaceStaging];
      this.m5ByWs[workspaceId] = {
        ...clone(template),
        settings: {
          ...clone(template.settings),
          workspace_id: workspaceId,
        },
        roles: template.roles.map((r) => ({ ...r, workspace_id: workspaceId })),
        policies: template.policies.map((p) => ({ ...p, workspace_id: workspaceId })),
        members: template.members.map((m) => ({ ...m, workspace_id: workspaceId })),
      };
    }
    return this.m5ByWs[workspaceId];
  }

  private appendAuditEvent(
    workspaceId: string,
    operation: string,
    resourceKind: string,
    resourceId: string | null,
    outcome: AuditEvent['outcome'],
    reasonCode: string | null,
    summary: string,
  ): void {
    const m5 = this.getM5(workspaceId);
    const user = this.currentUser();
    m5.auditEvents.unshift({
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      actor_id: user.id,
      actor_label: user.name,
      device_id: null,
      operation,
      resource_kind: resourceKind,
      resource_id: resourceId,
      outcome,
      correlation_id: makeUuid(++this.idCounter),
      occurred_at: new Date().toISOString(),
      reason_code: reasonCode,
      summary,
    });
  }

  private checkGlobalGuards(path: string, requireAuth = true): void {
    if (this.scenario === 'offline') {
      throw makeProblem(
        503,
        'RUNNER_UNAVAILABLE',
        'Connection lost',
        'The control plane is unreachable while offline. Reconnect and refresh before issuing commands.',
        path,
      );
    }
    if (requireAuth && (this.scenario === 'session_expired' || !this.authenticated)) {
      throw makeProblem(
        401,
        'SESSION_EXPIRED',
        'Session expired',
        'Your session is no longer active. Sign in again to continue.',
        path,
      );
    }
  }

  private assertWorkspaceAccess(workspaceId: string, path: string): Workspace {
    this.checkGlobalGuards(path, true);
    if (this.scenario === 'cross_tenant_denied') {
      throw makeProblem(
        404,
        'NOT_FOUND',
        'Resource not found',
        'The requested workspace or resource is unavailable.',
        path,
      );
    }
    const ws = this.workspaces.find((w) => w.id === workspaceId);
    if (!ws) {
      throw makeProblem(
        404,
        'NOT_FOUND',
        'Resource not found',
        'The requested workspace could not be found.',
        path,
      );
    }
    if (ws.status === 'revoked') {
      throw makeProblem(
        403,
        'SCOPE_DENIED',
        'Workspace access revoked',
        'Your membership in this workspace has been revoked. Choose an active workspace.',
        path,
      );
    }
    return ws;
  }

  private checkIdempotency<T>(routeKey: string, payload: unknown, opts?: RequestOptions): T | null {
    if (!opts?.idempotencyKey) return null;
    const key = `${this.persona}:${routeKey}:${opts.idempotencyKey}`;
    const payloadHash = JSON.stringify(payload ?? {});
    const existing = this.idempotencyStore.get(key);
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw makeProblem(
          409,
          'IDEMPOTENCY_CONFLICT',
          'Idempotency key conflict',
          'This idempotency key was already used with a different request payload.',
          routeKey,
        );
      }
      return clone(existing.response as T);
    }
    return null;
  }

  private storeIdempotency(routeKey: string, payload: unknown, response: unknown, opts?: RequestOptions): void {
    if (!opts?.idempotencyKey) return;
    const key = `${this.persona}:${routeKey}:${opts.idempotencyKey}`;
    this.idempotencyStore.set(key, {
      payloadHash: JSON.stringify(payload ?? {}),
      response: clone(response),
    });
  }

  // --- Global & Auth ---

  public async getHealthLive(opts?: RequestOptions): Promise<HealthLive> {
    await this.delay(opts?.signal);
    if (this.scenario === 'offline') {
      throw makeProblem(503, 'RUNNER_UNAVAILABLE', 'Service unreachable', 'Health check failed while offline.', '/api/v1/health/live');
    }
    return { ok: true };
  }

  public async login(payload: LoginPayload, opts?: RequestOptions): Promise<Session> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/login', false);

    if (!payload.email.includes('@') || payload.password.length < 6) {
      throw makeProblem(
        401,
        'TOKEN_INVALID',
        'Invalid credentials',
        'The email address or password is incorrect.',
        '/api/v1/auth/login',
      );
    }

    if (payload.password === 'wrongpass') {
      throw makeProblem(
        401,
        'TOKEN_INVALID',
        'Invalid credentials',
        'The email address or password is incorrect.',
        '/api/v1/auth/login',
      );
    }

    this.authenticated = true;
    const matchedPersona = (Object.values(PREVIEW_PERSONAS).find(
      (p) => p.email.toLowerCase() === payload.email.trim().toLowerCase(),
    )?.id ?? this.persona) as PreviewPersonaId;
    this.persona = matchedPersona;

    return {
      user: this.currentUser(),
      csrf_token: `fixture-csrf-${Date.now()}`,
      expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(),
      workspaces: clone(this.workspaces),
    };
  }

  public async register(payload: RegisterPayload, opts?: RequestOptions): Promise<{ accepted: boolean }> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/register', false);
    const passwordLen = Array.from(payload.password).length;
    if (!payload.email.includes('@') || passwordLen < 12 || passwordLen > 128) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Validation failed',
        'Enter a valid email address and a password between 12 and 128 characters.',
        '/api/v1/auth/register',
        {
          field_errors: [
            ...(!payload.email.includes('@')
              ? [{ path: 'email', code: 'INVALID_EMAIL', message: 'Enter a valid email address.' }]
              : []),
            ...(passwordLen < 12
              ? [{ path: 'password', code: 'TOO_SHORT', message: 'Password must be at least 12 characters.' }]
              : []),
            ...(passwordLen > 128
              ? [{ path: 'password', code: 'TOO_LONG', message: 'Password must be 128 characters or fewer.' }]
              : []),
          ],
        },
      );
    }
    return { accepted: true };
  }

  public async requestRecovery(email: string, opts?: RequestOptions): Promise<{ accepted: boolean }> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/recovery', false);
    if (!email.includes('@')) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Invalid email', 'Enter a valid email address.', '/api/v1/auth/recovery');
    }
    return { accepted: true };
  }

  public async resetPassword(payload: ResetPasswordPayload, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/reset', false);
    if (payload.token.trim().toLowerCase() === 'expired') {
      throw makeProblem(
        400,
        'TOKEN_INVALID',
        'Reset link expired',
        'This single-use reset token has expired or was already consumed.',
        '/api/v1/auth/reset',
      );
    }
    const newPasswordLen = Array.from(payload.new_password).length;
    if (newPasswordLen < 12 || newPasswordLen > 128) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        newPasswordLen < 12 ? 'Password too short' : 'Password too long',
        'New password must be between 12 and 128 characters.',
        '/api/v1/auth/reset',
        {
          field_errors: [
            {
              path: 'new_password',
              code: newPasswordLen < 12 ? 'TOO_SHORT' : 'TOO_LONG',
              message:
                newPasswordLen < 12
                  ? 'New password must be at least 12 characters.'
                  : 'New password must be 128 characters or fewer.',
            },
          ],
        },
      );
    }
  }

  public async verifyEmail(token: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/verify-email', false);
    if (token.trim().toLowerCase() === 'invalid' || token.trim().length < 6) {
      throw makeProblem(
        400,
        'TOKEN_INVALID',
        'Verification token invalid',
        'This verification token is invalid or has already been used.',
        '/api/v1/auth/verify-email',
      );
    }
  }

  public async getMe(opts?: RequestOptions): Promise<User> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/me', true);
    return this.currentUser();
  }

  public async renewSession(opts?: RequestOptions): Promise<Session> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/auth/renew', true);
    return {
      user: this.currentUser(),
      csrf_token: `fixture-csrf-${Date.now()}`,
      expires_at: new Date(Date.now() + 8 * 3600_000).toISOString(),
      workspaces: clone(this.workspaces),
    };
  }

  public async logout(opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    this.authenticated = false;
  }

  // --- Workspaces ---

  public async listWorkspaces(
    params?: { cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Workspace>> {
    await this.delay(opts?.signal);
    this.checkGlobalGuards('/api/v1/workspaces', true);
    const limit = Math.min(params?.limit ?? 25, 100);
    return {
      items: clone(this.workspaces.slice(0, limit)),
      next_cursor: null,
      has_more: false,
    };
  }

  public async createWorkspace(payload: CreateWorkspacePayload, opts?: RequestOptions): Promise<Workspace> {
    await this.delay(opts?.signal);
    const route = '/api/v1/workspaces';
    this.checkGlobalGuards(route, true);

    const cached = this.checkIdempotency<Workspace>(route, payload, opts);
    if (cached) return cached;

    if (payload.name.trim().length < 2) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Invalid workspace name',
        'Workspace name must be at least 2 characters.',
        route,
        { field_errors: [{ path: 'name', code: 'MIN_LENGTH', message: 'Enter at least 2 characters.' }] },
      );
    }

    const id = makeUuid(++this.idCounter);
    const slugBase = payload.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const created: Workspace = {
      id,
      name: payload.name.trim(),
      slug: `${slugBase || 'workspace'}-${this.idCounter}`,
      kind: payload.kind,
      plane: 'local',
      status: 'active',
      revision: '1',
    };

    this.workspaces = [created, ...this.workspaces];
    this.sitesByWs[id] = [];
    this.devicesByWs[id] = [];
    this.runsByWs[id] = [];
    this.notificationsByWs[id] = [];

    this.storeIdempotency(route, payload, created, opts);
    return clone(created);
  }

  public async getWorkspace(workspaceId: string, opts?: RequestOptions): Promise<Workspace> {
    await this.delay(opts?.signal);
    const ws = this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}`);
    return clone(ws);
  }

  // --- Workspace Scoped Core ---

  public async listSites(
    workspaceId: string,
    params?: { enabled?: boolean; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Site>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/sites`);
    let items = this.sitesByWs[workspaceId] ?? [];
    if (params?.enabled !== undefined) {
      items = items.filter((s) => s.enabled === params.enabled);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async listDevices(
    workspaceId: string,
    _params?: { cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Device>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/devices`);
    return { items: clone(this.devicesByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async createDevicePairing(
    workspaceId: string,
    payload: CreatePairingPayload,
    opts?: RequestOptions,
  ): Promise<Pairing> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/devices/pairings`;
    this.assertWorkspaceAccess(workspaceId, route);

    const cached = this.checkIdempotency<Pairing>(route, payload, opts);
    if (cached) return cached;

    if (this.scenario === 'stale_revision') {
      throw makeProblem(
        409,
        'STALE_REVISION',
        'Workspace revision changed',
        'Refresh workspace state before starting a new device pairing challenge.',
        route,
        { current_revision: '15' },
      );
    }

    const pairing: Pairing = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      created_at: new Date().toISOString(),
      challenge: `CHAL-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      fingerprint: payload.kind === 'companion' ? '9A:72:3E' : '4C:18:F1',
      expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      device_id: null,
      status: 'pending',
    };

    const existing = this.pairingsByWs[workspaceId] ?? [];
    this.pairingsByWs[workspaceId] = [pairing, ...existing];
    this.storeIdempotency(route, payload, pairing, opts);
    return clone(pairing);
  }

  public async approveDevicePairing(
    workspaceId: string,
    pairingId: string,
    payload: ApprovePairingPayload,
    opts?: RequestOptions,
  ): Promise<Pairing> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/devices/pairings/${pairingId}/approve`;
    this.assertWorkspaceAccess(workspaceId, route);

    const list = this.pairingsByWs[workspaceId] ?? [];
    const target = list.find((p) => p.id === pairingId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Pairing challenge not found', 'Start a fresh pairing challenge.', route);
    }
    if (target.challenge !== payload.challenge || (target.fingerprint && target.fingerprint !== payload.fingerprint)) {
      throw makeProblem(
        409,
        'CONFLICT',
        'Fingerprint mismatch',
        'The supplied fingerprint does not match the active local pairing challenge.',
        route,
      );
    }

    const newDeviceId = makeUuid(++this.idCounter);
    target.status = 'approved';
    target.device_id = newDeviceId;

    const devices = this.devicesByWs[workspaceId] ?? [];
    devices.unshift({
      id: newDeviceId,
      workspace_id: workspaceId,
      created_at: new Date().toISOString(),
      owner_id: FIXTURE_IDS.userOperator,
      kind: 'companion',
      name: 'Paired local companion',
      fingerprint: payload.fingerprint,
      capabilities: ['playwright_local', 'os_keyring', 'redacted_frames', 'manual_takeover'],
      protocol_version: '1.0',
      status: 'active',
      last_seen_at: new Date().toISOString(),
    });
    this.devicesByWs[workspaceId] = devices;

    return clone(target);
  }

  public async revokeDevice(workspaceId: string, deviceId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/devices/${deviceId}`;
    this.assertWorkspaceAccess(workspaceId, route);

    const devices = this.devicesByWs[workspaceId] ?? [];
    const target = devices.find((d) => d.id === deviceId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Device not found', 'No matching device in this workspace.', route);
    }
    target.status = 'revoked';
  }

  public async listModelAvailability(
    workspaceId: string,
    _params?: { modality?: string; privacy?: string },
    opts?: RequestOptions,
  ): Promise<Page<Model>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/models/availability`);

    const items = clone(this.models).map((model) => {
      if (this.scenario === 'quota_blocked') {
        return { ...model, availability: 'blocked' as const };
      }
      return model;
    });

    return { items, next_cursor: null, has_more: false };
  }

  public async getQuota(workspaceId: string, _params?: { provider?: string }, opts?: RequestOptions): Promise<Quota[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/quota`);

    return clone(this.quotas).map((q) => {
      if (this.scenario === 'quota_blocked') {
        return { ...q, consumed: q.hard_limit };
      }
      return q;
    });
  }

  public async getDashboard(
    workspaceId: string,
    _params?: { from?: string; to?: string },
    opts?: RequestOptions,
  ): Promise<Dashboard> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/dashboard`);

    const base = createInitialDashboard(workspaceId);
    if (this.scenario === 'quota_blocked') {
      base.quota = base.quota.map((q) => ({ ...q, consumed: q.hard_limit }));
    }
    return base;
  }

  public async listRuns(
    workspaceId: string,
    params?: { status?: string; kind?: string; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Run>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs`);
    let items = this.runsByWs[workspaceId] ?? [];
    if (params?.status) {
      items = items.filter((r) => r.status === params.status);
    }
    if (params?.kind) {
      items = items.filter((r) => r.kind === params.kind);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getRoiSummary(
    workspaceId: string,
    _params?: { from?: string; to?: string },
    opts?: RequestOptions,
  ): Promise<RoiSummary> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roi/summary`;
    this.assertWorkspaceAccess(workspaceId, route);
    const m5 = this.getM5(workspaceId);
    const primaryBaseline = m5.baselines[0] ?? null;

    if (workspaceId !== FIXTURE_IDS.workspaceNorthstar) {
      if (!primaryBaseline) {
        return {
          ...INITIAL_ROI,
          completed: 0,
          partial: 0,
          failed: 0,
          eligible_items: 0,
          manual_baseline_minutes: null,
          human_intervention_minutes: null,
          time_saved_minutes: null,
          elapsed_minutes: '0.000000',
          estimated_labor_value: null,
          currency: null,
        };
      }
      return {
        ...INITIAL_ROI,
        completed: 0,
        partial: 0,
        failed: 0,
        eligible_items: 0,
        manual_baseline_minutes: '0.000000',
        human_intervention_minutes: '0.000000',
        time_saved_minutes: '0.000000',
        elapsed_minutes: '0.000000',
        estimated_labor_value: primaryBaseline.hourly_rate ? '0.00' : null,
        currency: primaryBaseline.currency,
      };
    }

    const comparableRuns = 20;
    const humanMinutesPerRun = 5;
    const humanTotal = comparableRuns * humanMinutesPerRun; // 100 min = 1.67 h

    if (!primaryBaseline) {
      return {
        ...clone(INITIAL_ROI),
        completed: comparableRuns,
        partial: 2,
        failed: 1,
        manual_baseline_minutes: null,
        human_intervention_minutes: humanTotal.toFixed(6),
        time_saved_minutes: null,
        estimated_labor_value: null,
        currency: null,
      };
    }

    const manualPerRun = Number.parseFloat(primaryBaseline.manual_minutes);
    const manualTotal = manualPerRun * comparableRuns;
    const savedTotal = Math.max(0, manualTotal - humanTotal);
    const hourlyRate = primaryBaseline.hourly_rate ? Number.parseFloat(primaryBaseline.hourly_rate) : null;
    const grossValue = hourlyRate !== null ? ((savedTotal / 60) * hourlyRate).toFixed(2) : null;

    return {
      ...clone(INITIAL_ROI),
      completed: comparableRuns,
      partial: 2,
      failed: 1,
      eligible_items: 960,
      manual_baseline_minutes: manualTotal.toFixed(6),
      human_intervention_minutes: humanTotal.toFixed(6),
      time_saved_minutes: savedTotal.toFixed(6),
      elapsed_minutes: '48.000000',
      estimated_labor_value: grossValue,
      currency: primaryBaseline.currency,
    };
  }

  public async listNotifications(
    workspaceId: string,
    params?: { unread?: boolean; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Notification>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/notifications`);
    let items = this.notificationsByWs[workspaceId] ?? [];
    if (params?.unread) {
      items = items.filter((n) => n.read_at === null);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async createStreamTicket(
    workspaceId: string,
    _payload: { audience: 'web_events' | 'runner'; run_id?: string; session_id?: string },
    opts?: RequestOptions,
  ): Promise<StreamTicket> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/stream-tickets`);
    return {
      ticket: `fixture-ticket-${generateIdempotencyKey()}`,
      expires_at: new Date(Date.now() + 30_000).toISOString(),
    };
  }

  // --- Milestone 2: Tasks, Voice, Clarifications, Plans & Simulations ---

  public async listTasks(
    workspaceId: string,
    params?: { status?: string; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Task>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/tasks`);
    let items = this.tasksByWs[workspaceId] ?? [];
    if (params?.status && params.status !== 'all') {
      items = items.filter((t) => t.status === params.status);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getTask(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Task> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const found = (this.tasksByWs[workspaceId] ?? []).find((t) => t.id === taskId);
    if (!found) {
      throw makeProblem(404, 'NOT_FOUND', 'Task not found', 'No matching task exists in this workspace.', route);
    }
    return clone(found);
  }

  public async createTask(workspaceId: string, payload: CreateTaskPayload, opts?: RequestOptions): Promise<Task> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    const cached = this.checkIdempotency<Task>(route, payload, opts);
    if (cached) return cached;

    if (payload.title.trim().length < 2 || payload.prompt.trim().length < 8) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Task instructions incomplete',
        'Provide a task name (min 2 characters) and clear instructions (min 8 characters).',
        route,
      );
    }

    const sites = this.sitesByWs[workspaceId] ?? [];
    const site = sites.find((s) => s.id === payload.site_id);
    const origin = site ? site.origin.replace(/^https?:\/\//, '') : 'crm.example.test';
    const now = new Date().toISOString();

    const task: Task = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      created_at: now,
      updated_at: now,
      revision: '1',
      title: payload.title.trim(),
      prompt: payload.prompt.trim(),
      language: payload.language,
      site_id: site?.id ?? payload.site_id,
      site_origin: origin,
      browser_mode: payload.browser_mode,
      inference_mode: payload.inference_mode,
      privacy_class: payload.privacy_class,
      output_format: payload.output_format,
      output_filter: payload.output_filter.trim(),
      output_fields: payload.output_fields,
      attachment_names: payload.attachment_names ?? [],
      bounds: payload.bounds ?? { max_steps: 40, max_pages: 10, max_items: 500 },
      status: 'draft',
      latest_plan_id: null,
    };

    const existing = this.tasksByWs[workspaceId] ?? [];
    this.tasksByWs[workspaceId] = [task, ...existing];
    this.storeIdempotency(route, payload, task, opts);
    return clone(task);
  }

  public async updateTask(
    workspaceId: string,
    taskId: string,
    payload: UpdateTaskPayload,
    opts?: RequestOptions,
  ): Promise<Task> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    const tasks = this.tasksByWs[workspaceId] ?? [];
    const idx = tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) {
      throw makeProblem(404, 'NOT_FOUND', 'Task not found', 'Task does not exist in this workspace.', route);
    }

    const current = tasks[idx];
    this.assertNotStale(current.revision, opts, route);

    const site = payload.site_id ? (this.sitesByWs[workspaceId] ?? []).find((s) => s.id === payload.site_id) : null;
    const updated: Task = {
      ...current,
      ...payload,
      site_origin: site ? site.origin.replace(/^https?:\/\//, '') : current.site_origin,
      revision: nextSeq(current.revision),
      updated_at: new Date().toISOString(),
    };

    tasks[idx] = updated;
    return clone(updated);
  }

  public async archiveTask(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    const tasks = this.tasksByWs[workspaceId] ?? [];
    const task = tasks.find((t) => t.id === taskId);
    if (!task) {
      throw makeProblem(404, 'NOT_FOUND', 'Task not found', 'Task does not exist in this workspace.', route);
    }
    this.assertNotStale(task.revision, opts, route);
    task.status = 'archived';
    task.revision = nextSeq(task.revision);
    task.updated_at = new Date().toISOString();
  }

  public async recordConsent(
    workspaceId: string,
    payload: { kind: 'voice_capture' | 'tab_recording' | 'discovery' | 'correction_learning'; granted: boolean },
    opts?: RequestOptions,
  ): Promise<{ granted: boolean }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/consents`;
    this.assertWorkspaceAccess(workspaceId, route);
    const list = this.consentsByWs[workspaceId] ?? [];
    const now = new Date().toISOString();
    const existing = list.find((c) => c.kind === payload.kind);
    if (existing) {
      existing.granted = payload.granted;
      existing.updated_at = now;
    } else {
      list.unshift({
        id: makeUuid(++this.idCounter),
        workspace_id: workspaceId,
        kind: payload.kind,
        granted: payload.granted,
        scope_label:
          payload.kind === 'discovery'
            ? 'Allowed CRM domain only · no unrelated browsing.'
            : payload.kind === 'tab_recording'
              ? 'Explicit active tab only · secret fields excluded.'
              : payload.kind === 'correction_learning'
                ? 'Scoped deterministic rule proposals only · no foundation-model retraining.'
                : 'Microphone opt-in required per session.',
        updated_at: now,
      });
      this.consentsByWs[workspaceId] = list;
    }
    return { granted: payload.granted };
  }

  public async createVoiceTranscription(
    workspaceId: string,
    payload: { language: 'en' | 'ta' | 'hi'; sample_phrase?: string },
    opts?: RequestOptions,
  ): Promise<VoiceTranscription> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/voice/transcriptions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    if (this.scenario === 'quota_blocked') {
      throw makeProblem(
        429,
        'QUOTA_EXHAUSTED',
        'Free speech quota exhausted',
        'Free-only speech quota is exhausted. Type instructions directly or wait for the next window.',
        route,
      );
    }

    const defaultSamples: Record<'en' | 'ta' | 'hi', string> = {
      en: 'Open Northstar CRM, retrieve all pending enquiries, and generate an Excel report.',
      ta: 'நார்த்ஸ்டார் CRM திறந்து நிலுவையில் உள்ள அனைத்து விசாரணைகளையும் எடுத்து எக்செல் அறிக்கை உருவாக்கவும்.',
      hi: 'नॉर्थस्टार CRM खोलें, सभी लंबित पूछताछ निकालें और एक्सेल रिपोर्ट बनाएं।',
    };

    const item: VoiceTranscription = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      language: payload.language,
      transcript: payload.sample_phrase?.trim() || defaultSamples[payload.language],
      confirmed: false,
      created_at: new Date().toISOString(),
    };
    const list = this.voiceByWs[workspaceId] ?? [];
    this.voiceByWs[workspaceId] = [item, ...list];
    return clone(item);
  }

  public async updateVoiceTranscription(
    workspaceId: string,
    transcriptionId: string,
    payload: { transcript: string; confirmed: boolean },
    opts?: RequestOptions,
  ): Promise<VoiceTranscription> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/voice/transcriptions/${transcriptionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const list = this.voiceByWs[workspaceId] ?? [];
    const target = list.find((v) => v.id === transcriptionId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Transcription not found', 'Record a new voice transcript.', route);
    }
    target.transcript = payload.transcript;
    target.confirmed = payload.confirmed;
    return clone(target);
  }

  public async deleteVoiceTranscription(
    workspaceId: string,
    transcriptionId: string,
    opts?: RequestOptions,
  ): Promise<void> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/voice/transcriptions/${transcriptionId}`);
    this.voiceByWs[workspaceId] = (this.voiceByWs[workspaceId] ?? []).filter((v) => v.id !== transcriptionId);
  }

  public async listClarifications(
    workspaceId: string,
    taskId: string,
    opts?: RequestOptions,
  ): Promise<Clarification[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/tasks/${taskId}/clarifications`);
    return clone(this.clarificationsByTask[taskId] ?? []);
  }

  public async answerClarification(
    workspaceId: string,
    taskId: string,
    questionId: string,
    answer: string,
    opts?: RequestOptions,
  ): Promise<Clarification> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}/clarifications/${questionId}/answer`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    const list = this.clarificationsByTask[taskId] ?? [];
    const target = list.find((c) => c.id === questionId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Clarification not found', 'No matching question found.', route);
    }
    target.answer = answer.trim();
    target.answered_at = new Date().toISOString();
    return clone(target);
  }

  public async generatePlan(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Plan> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}/plan`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    if (this.scenario === 'quota_blocked') {
      throw makeProblem(
        429,
        'QUOTA_EXHAUSTED',
        'Model quota exhausted',
        'Free-only local model calls are exhausted. Execution blocked with zero paid fallback.',
        route,
      );
    }

    const task = (this.tasksByWs[workspaceId] ?? []).find((t) => t.id === taskId);
    if (!task) {
      throw makeProblem(404, 'NOT_FOUND', 'Task not found', 'Cannot generate plan for unknown task.', route);
    }

    const existing = this.plansByTask[taskId] ?? [];
    const nextVersion = existing.length > 0 ? Math.max(...existing.map((p) => p.version)) + 1 : 1;
    const planId = makeUuid(++this.idCounter);
    const isWriteLike = /update|submit|send|qualify|write|delete/i.test(task.prompt);

    const newPlan: Plan = {
      id: planId,
      workspace_id: workspaceId,
      task_id: taskId,
      version: nextVersion,
      revision: '1',
      digest: SAMPLE_PLAN_DIGEST_V2,
      goal_summary: `Goal: ${task.title.toLowerCase()} · ${isWriteLike ? 'Approval-gated write scope' : 'Read-only scope'}`,
      approved_origin: task.site_origin,
      browser_mode: task.browser_mode,
      inference_mode: task.inference_mode,
      output_summary: `${task.output_format.toUpperCase()} · ${task.output_fields.length} requested fields`,
      predicted_external_writes: isWriteLike ? 2 : 0,
      status: 'draft',
      confirmed_at: null,
      steps: [
        {
          index: 1,
          title: `Open approved site`,
          description: `Navigate to ${task.site_origin}`,
          action_kind: 'navigate',
          risk: 'read',
          target_origin: task.site_origin,
        },
        {
          index: 2,
          title: 'Apply task filter',
          description: task.output_filter ? `Filter by ${task.output_filter}` : 'Inspect accessible rows',
          action_kind: 'read',
          risk: 'read',
          target_origin: task.site_origin,
        },
        {
          index: 3,
          title: 'Extract requested fields',
          description: `Collect ${task.output_fields.map((f) => f.name).join(', ') || 'scoped fields'}`,
          action_kind: 'extract',
          risk: isWriteLike ? 'sensitive_write' : 'read',
          target_origin: task.site_origin,
        },
        {
          index: 4,
          title: 'Verify coverage',
          description: 'Compare accessible record count and check missing required fields',
          action_kind: 'checkpoint',
          risk: 'read',
          target_origin: task.site_origin,
          is_verification: true,
        },
        {
          index: 5,
          title: `Generate ${task.output_format.toUpperCase()} report`,
          description: isWriteLike ? 'Record evidence after approval checkpoint' : 'Private artifact, no external writes',
          action_kind: 'download',
          risk: 'read',
          target_origin: task.site_origin,
          is_verification: true,
        },
      ],
    };

    this.plansByTask[taskId] = [newPlan, ...existing];
    task.status = 'planned';
    task.latest_plan_id = planId;
    task.revision = nextSeq(task.revision);
    return clone(newPlan);
  }

  public async listPlans(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Plan[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/tasks/${taskId}/plans`);
    return clone(this.plansByTask[taskId] ?? []);
  }

  public async confirmPlan(
    workspaceId: string,
    taskId: string,
    planId: string,
    payload: { digest: string },
    opts?: RequestOptions,
  ): Promise<Plan> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}/plans/${planId}/confirm`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('plan.confirm', route);

    const openRequired = (this.clarificationsByTask[taskId] ?? []).filter((c) => c.required && !c.answer);
    if (openRequired.length > 0) {
      throw makeProblem(
        422,
        'CLARIFICATIONS_REQUIRED',
        'Clarifications required',
        'Answer all required clarification questions before confirming this plan.',
        route,
      );
    }

    const plans = this.plansByTask[taskId] ?? [];
    const target = plans.find((p) => p.id === planId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Plan not found', 'Generate a plan before confirming.', route);
    }
    this.assertNotStale(target.revision, opts, route);

    if (target.digest !== payload.digest) {
      throw makeProblem(
        409,
        'DIGEST_MISMATCH',
        'Plan digest changed',
        'Review the latest plan version before confirming.',
        route,
      );
    }

    target.status = 'confirmed';
    target.confirmed_at = new Date().toISOString();
    target.revision = nextSeq(target.revision);
    return clone(target);
  }

  public async createSimulation(
    workspaceId: string,
    payload: { task_id: string; plan_id: string },
    opts?: RequestOptions,
  ): Promise<Simulation> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/simulations`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('simulation.create', route);

    const cached = this.checkIdempotency<Simulation>(route, payload, opts);
    if (cached) return cached;

    const plans = this.plansByTask[payload.task_id] ?? [];
    const plan = plans.find((p) => p.id === payload.plan_id) ?? plans[0];
    if (!plan) {
      throw makeProblem(404, 'NOT_FOUND', 'Plan not found', 'Cannot simulate without a generated plan.', route);
    }

    const sim: Simulation = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      task_id: payload.task_id,
      plan_id: plan.id,
      plan_version: plan.version,
      created_at: new Date().toISOString(),
      status: this.scenario === 'quota_blocked' ? 'blocked' : 'ready',
      external_writes_performed: 0,
      predicted_item_count: 50,
      predicted_writes: plan.predicted_external_writes,
      assumptions: [
        `Authorized local browser session remains active on ${plan.approved_origin}.`,
        'Step, page, and item bounds remain enforced by workspace policy.',
      ],
      limitations: [
        'Dry-run simulation is read-only; zero external requests were submitted.',
        'Target site records may change between simulation and real execution.',
      ],
      diffs:
        plan.predicted_external_writes > 0
          ? [
              { record_id: 'ENQ-019', field: 'Status', before: 'Pending', after: 'Qualified', risk: 'sensitive_write' },
              { record_id: 'ENQ-020', field: 'Status', before: 'Pending', after: 'Qualified', risk: 'sensitive_write' },
            ]
          : [
              {
                record_id: 'ENQ-019..066',
                field: 'Private report artifact',
                before: 'Not generated',
                after: `${plan.output_summary} (local workspace only)`,
                risk: 'read',
              },
            ],
    };

    this.simulationsById[sim.id] = sim;
    this.storeIdempotency(route, payload, sim, opts);
    return clone(sim);
  }

  public async getSimulation(
    workspaceId: string,
    simulationId: string,
    opts?: RequestOptions,
  ): Promise<Simulation> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/simulations/${simulationId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const sim = this.simulationsById[simulationId];
    if (!sim || sim.workspace_id !== workspaceId) {
      throw makeProblem(404, 'NOT_FOUND', 'Simulation not found', 'No matching dry-run simulation exists.', route);
    }
    return clone(sim);
  }

  // --- Milestone 2: Live Runs, Sessions, Mappings & Approvals ---

  public async getRun(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Run> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const run = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === runId);
    if (!run) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'The requested run is not available in this workspace.', route);
    }
    return clone(run);
  }

  public async startRun(workspaceId: string, payload: StartRunPayload, opts?: RequestOptions): Promise<Run> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.start', route);

    if (this.scenario === 'quota_blocked') {
      throw makeProblem(
        429,
        'QUOTA_EXHAUSTED',
        'Free quota exhausted',
        'Run blocked: free-only budget has been reached. No automatic paid fallback.',
        route,
      );
    }

    const cached = this.checkIdempotency<Run>(route, payload, opts);
    if (cached) return cached;

    const plans = this.plansByTask[payload.task_id] ?? [];
    const plan = plans.find((p) => p.id === payload.plan_id);
    if (!plan || plan.status !== 'confirmed') {
      throw makeProblem(
        409,
        'PLAN_UNCONFIRMED',
        'Plan confirmation required',
        'Confirm the reviewed plan digest before starting a real run.',
        route,
      );
    }

    const task = (this.tasksByWs[workspaceId] ?? []).find((t) => t.id === payload.task_id);
    const runId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();

    const newRun: Run = {
      id: runId,
      workspace_id: workspaceId,
      created_at: now,
      updated_at: now,
      revision: '1',
      task_id: payload.task_id,
      task_title: task?.title ?? 'Reviewed browser run',
      plan_id: payload.plan_id,
      owner_id: FIXTURE_IDS.userOperator,
      policy_id: FIXTURE_IDS.policyV4,
      parent_run_id: null,
      kind: 'real',
      status: 'running',
      verification: 'unknown',
      browser_mode: plan.browser_mode,
      inference_mode: plan.inference_mode,
      last_seq: '1',
      control_epoch: '1',
      cancel_requested_at: null,
      started_at: now,
      ended_at: null,
      deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
      summary: {
        expected_count: null,
        observed_count: 0,
        verified_count: 0,
        failed_count: 0,
        unknown_count: 0,
        missing_fields: [],
        limitations: [],
      },
    };

    const existing = this.runsByWs[workspaceId] ?? [];
    this.runsByWs[workspaceId] = [newRun, ...existing];
    this.runStepsByRun[runId] = plan.steps.map((s, idx) => ({
      id: makeUuid(++this.idCounter),
      run_id: runId,
      index: s.index,
      title: s.title,
      detail: idx === 0 ? 'Started on authorized tab' : 'Queued',
      status: idx === 0 ? 'running' : 'queued',
      risk: s.risk,
      started_at: idx === 0 ? now : null,
      ended_at: null,
    }));
    this.sessionsByRun[runId] = [
      {
        id: makeUuid(++this.idCounter),
        run_id: runId,
        device_name: 'Desktop companion (9A:72:3E)',
        authorized_origin: plan.approved_origin,
        current_url: `${plan.approved_origin}/`,
        control_owner: 'agent',
        status: 'active',
        last_frame_at: now,
        redacted_rows: [
          { id: 'ENQ-019', contact: 'Redacted', status: 'Pending' },
          { id: 'ENQ-020', contact: 'Redacted', status: 'Pending' },
        ],
      },
    ];
    this.runEventsByRun[runId] = [
      {
        v: 1,
        event_id: makeUuid(++this.idCounter),
        workspace_id: workspaceId,
        run_id: runId,
        seq: '1',
        revision: '1',
        type: 'run.started',
        occurred_at: now,
        correlation_id: generateIdempotencyKey(),
        actor_id: FIXTURE_IDS.userOperator,
        payload: { message: `Run started from confirmed Plan v${plan.version}` },
      },
    ];
    this.storeIdempotency(route, payload, newRun, opts);
    return clone(newRun);
  }

  public async listRunSteps(workspaceId: string, runId: string, opts?: RequestOptions): Promise<RunStep[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/steps`);
    return clone(this.runStepsByRun[runId] ?? []);
  }

  public async listRunItems(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Page<RunItem>> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/items`);
    return { items: clone(this.runItemsByRun[runId] ?? []), next_cursor: null, has_more: false };
  }

  public async listRunEvents(
    workspaceId: string,
    runId: string,
    _params?: { after_seq?: string },
    opts?: RequestOptions,
  ): Promise<RunEvent[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/events`);
    return clone(this.runEventsByRun[runId] ?? []);
  }

  public async sendRunCommand(
    workspaceId: string,
    runId: string,
    command: RunCommandAction,
    opts?: RequestOptions,
  ): Promise<Run> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/commands`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.control', route);

    const runs = this.runsByWs[workspaceId] ?? [];
    const run = runs.find((r) => r.id === runId);
    if (!run) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'Run does not exist in this workspace.', route);
    }
    this.assertNotStale(run.revision, opts, route);

    if (TERMINAL_RUN_STATES.has(run.status)) {
      throw makeProblem(
        409,
        'RUN_TERMINAL',
        'Run already ended',
        `Cannot apply "${command}" because the run is in terminal state "${run.status}".`,
        route,
      );
    }

    const sessions = this.sessionsByRun[runId] ?? [];
    const primarySession = sessions[0];
    const now = new Date().toISOString();

    if (command === 'pause') {
      run.status = 'paused';
    } else if (command === 'resume') {
      run.status = 'running';
    } else if (command === 'takeover') {
      run.status = 'manual_takeover';
      run.control_epoch = nextSeq(run.control_epoch);
      if (primarySession) primarySession.control_owner = 'human';
    } else if (command === 'handback') {
      run.status = 'running';
      run.control_epoch = nextSeq(run.control_epoch);
      if (primarySession) primarySession.control_owner = 'agent';
    } else if (command === 'cancel') {
      run.status = 'cancelled';
      run.cancel_requested_at = now;
      run.ended_at = now;
    }

    run.revision = nextSeq(run.revision);
    run.last_seq = nextSeq(run.last_seq);
    run.updated_at = now;

    const events = this.runEventsByRun[runId] ?? [];
    events.push({
      v: 1,
      event_id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      run_id: runId,
      seq: run.last_seq,
      revision: run.revision,
      type: `command.${command}`,
      occurred_at: now,
      correlation_id: generateIdempotencyKey(),
      actor_id: FIXTURE_IDS.userOperator,
      payload: { message: `Operator issued "${command}" command (control epoch ${run.control_epoch}).` },
    });
    this.runEventsByRun[runId] = events;

    return clone(run);
  }

  public async simulateNextRunEvent(workspaceId: string, runId: string): Promise<RunEvent> {
    await this.delay();
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/events`;
    this.assertWorkspaceAccess(workspaceId, route);
    const run = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === runId);
    if (!run) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'Run not found.', route);
    }

    const now = new Date().toISOString();
    run.last_seq = nextSeq(run.last_seq);
    run.revision = nextSeq(run.revision);
    run.updated_at = now;

    const steps = this.runStepsByRun[runId] ?? [];
    const runningIdx = steps.findIndex((s) => s.status === 'running');
    let summaryMsg = `Observed incremental snapshot at seq ${run.last_seq}.`;
    if (runningIdx !== -1) {
      steps[runningIdx].status = 'completed';
      steps[runningIdx].detail = `${now.slice(11, 19)} · completed`;
      steps[runningIdx].ended_at = now;
      summaryMsg = `Completed step "${steps[runningIdx].title}".`;
      if (steps[runningIdx + 1]) {
        steps[runningIdx + 1].status = 'running';
        steps[runningIdx + 1].detail = `${now.slice(11, 19)} · in progress`;
        steps[runningIdx + 1].started_at = now;
      } else {
        run.status = 'completed';
        run.verification = 'pass';
        run.ended_at = now;
        summaryMsg = 'All planned steps completed and verified.';
      }
    }

    const evt: RunEvent = {
      v: 1,
      event_id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      run_id: runId,
      seq: run.last_seq,
      revision: run.revision,
      type: 'step.progressed',
      occurred_at: now,
      correlation_id: generateIdempotencyKey(),
      actor_id: null,
      payload: { message: summaryMsg },
    };
    const events = this.runEventsByRun[runId] ?? [];
    events.push(evt);
    this.runEventsByRun[runId] = events;
    return clone(evt);
  }

  public async listRunSessions(workspaceId: string, runId: string, opts?: RequestOptions): Promise<BrowserSession[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/sessions`);
    return clone(this.sessionsByRun[runId] ?? []);
  }

  public async captureSessionFrame(
    workspaceId: string,
    sessionId: string,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sessions/${sessionId}/capture`;
    this.assertWorkspaceAccess(workspaceId, route);
    for (const sessions of Object.values(this.sessionsByRun)) {
      const found = sessions.find((s) => s.id === sessionId);
      if (found) {
        found.last_frame_at = new Date().toISOString();
        return clone(found);
      }
    }
    throw makeProblem(404, 'NOT_FOUND', 'Session not found', 'No matching browser session.', route);
  }

  public async triggerAuthHandoff(
    workspaceId: string,
    sessionId: string,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sessions/${sessionId}/auth-handoff`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.control', route);
    for (const sessions of Object.values(this.sessionsByRun)) {
      const found = sessions.find((s) => s.id === sessionId);
      if (found) {
        found.status = 'auth_handoff';
        found.control_owner = 'human';
        found.last_frame_at = new Date().toISOString();
        return clone(found);
      }
    }
    throw makeProblem(404, 'NOT_FOUND', 'Session not found', 'No matching browser session.', route);
  }

  public async listFormMappings(workspaceId: string, runId: string, opts?: RequestOptions): Promise<FormMapping[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/form-mappings`);
    return clone(this.formMappingsByRun[runId] ?? []);
  }

  public async updateFormMapping(
    workspaceId: string,
    mappingId: string,
    payload: UpdateFormMappingPayload,
    opts?: RequestOptions,
  ): Promise<FormMapping> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/form-mappings/${mappingId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);

    for (const mappings of Object.values(this.formMappingsByRun)) {
      const target = mappings.find((m) => m.id === mappingId);
      if (target) {
        this.assertNotStale(target.revision, opts, route);
        target.input_reference = payload.input_reference;
        if (payload.preview_value !== undefined) {
          target.preview_value = payload.preview_value;
        }
        target.status = payload.status;
        target.confidence = payload.status === 'confirmed' ? 100 : target.confidence;
        target.revision = nextSeq(target.revision);
        return clone(target);
      }
    }
    throw makeProblem(404, 'NOT_FOUND', 'Form mapping not found', 'No matching field mapping exists.', route);
  }

  public async listRunModelRoutes(
    workspaceId: string,
    runId: string,
    opts?: RequestOptions,
  ): Promise<ModelRouteRecord[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/model-routes`);
    return clone(this.modelRoutesByRun[runId] ?? []);
  }

  public async listRunAgents(workspaceId: string, runId: string, opts?: RequestOptions): Promise<AgentSubtask[]> {
    await this.delay(opts?.signal);
    this.assertWorkspaceAccess(workspaceId, `/api/v1/workspaces/${workspaceId}/runs/${runId}/agents`);
    return clone(this.agentSubtasksByRun[runId] ?? []);
  }

  public async listApprovals(
    workspaceId: string,
    params?: { status?: 'pending' | 'history' },
    opts?: RequestOptions,
  ): Promise<Page<ApprovalRequest>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/approvals`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('approval.read', route);

    let items = this.approvalsByWs[workspaceId] ?? [];
    if (params?.status === 'pending') {
      items = items.filter((a) => a.status === 'pending');
    } else if (params?.status === 'history') {
      items = items.filter((a) => a.status !== 'pending');
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getApproval(
    workspaceId: string,
    approvalId: string,
    opts?: RequestOptions,
  ): Promise<ApprovalRequest> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/approvals/${approvalId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('approval.read', route);

    const found = (this.approvalsByWs[workspaceId] ?? []).find((a) => a.id === approvalId);
    if (!found) {
      throw makeProblem(404, 'NOT_FOUND', 'Approval not found', 'No matching approval request exists.', route);
    }
    return clone(found);
  }

  public async decideApproval(
    workspaceId: string,
    approvalId: string,
    payload: ApprovalDecisionPayload,
    opts?: RequestOptions,
  ): Promise<ApprovalRequest> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/approvals/${approvalId}/decisions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('approval.decide', route);

    const cached = this.checkIdempotency<ApprovalRequest>(route, payload, opts);
    if (cached) return cached;

    const list = this.approvalsByWs[workspaceId] ?? [];
    const target = list.find((a) => a.id === approvalId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Approval not found', 'No matching approval request exists.', route);
    }

    this.assertNotStale(target.revision, opts, route);

    if (target.status !== 'pending') {
      throw makeProblem(
        409,
        'APPROVAL_ALREADY_DECIDED',
        'Approval already finalized',
        `This approval request was already marked "${target.status}".`,
        route,
      );
    }
    if (target.nonce !== payload.nonce) {
      throw makeProblem(
        409,
        'NONCE_INVALID',
        'Single-use approval nonce invalid',
        'Refresh the approval request before submitting a decision.',
        route,
      );
    }
    if (target.plan_digest !== payload.plan_digest || !target.digest_matches) {
      throw makeProblem(
        409,
        'DIGEST_MISMATCH',
        'Plan version changed',
        'Current plan digest no longer matches this approval snapshot. A new approval is required.',
        route,
      );
    }
    if (payload.reason.trim().length < 4) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Decision reason required',
        'Enter a brief decision rationale (minimum 4 characters) for the audit record.',
        route,
        { field_errors: [{ path: 'reason', code: 'MIN_LENGTH', message: 'Enter at least 4 characters.' }] },
      );
    }

    target.status =
      payload.decision === 'approve'
        ? 'approved'
        : payload.decision === 'reject'
          ? 'rejected'
          : 'revision_requested';
    target.decision_reason = payload.reason.trim();
    target.decided_at = new Date().toISOString();
    target.nonce = `consumed-${Date.now()}`;
    target.revision = nextSeq(target.revision);

    this.storeIdempotency(route, payload, target, opts);
    return clone(target);
  }

  // --- Milestone 3: Datasets, Reports, History/Replay, Evidence/Verification, Exceptions & Recovery ---

  public async listDatasets(
    workspaceId: string,
    params?: { run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<Dataset>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/datasets`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('data.read', route);

    let items = this.datasetsByWs[workspaceId] ?? [];
    if (params?.run_id) {
      items = items.filter((d) => d.run_id === params.run_id);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getDataset(workspaceId: string, datasetId: string, opts?: RequestOptions): Promise<Dataset> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/datasets/${datasetId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('data.read', route);

    const found = (this.datasetsByWs[workspaceId] ?? []).find((d) => d.id === datasetId);
    if (!found) {
      throw makeProblem(404, 'NOT_FOUND', 'Dataset not found', 'No matching dataset exists in this workspace.', route);
    }
    return clone(found);
  }

  public async listDatasetRows(
    workspaceId: string,
    datasetId: string,
    params?: { status?: string; verification?: string; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<DatasetRow>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/datasets/${datasetId}/rows`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('data.read', route);

    const dataset = (this.datasetsByWs[workspaceId] ?? []).find((d) => d.id === datasetId);
    if (!dataset) {
      throw makeProblem(404, 'NOT_FOUND', 'Dataset not found', 'No matching dataset exists in this workspace.', route);
    }

    let rows = this.datasetRowsById[datasetId] ?? [];
    if (params?.status && params.status !== 'all') {
      const wanted = params.status.toLowerCase();
      rows = rows.filter((r) => r.status.toLowerCase() === wanted);
    }
    if (params?.verification && params.verification !== 'all') {
      rows = rows.filter((r) => r.verification === params.verification);
    }

    const limit = Math.max(1, Math.min(params?.limit ?? 5, 50));
    const offset = params?.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
    const slice = rows.slice(offset, offset + limit);
    const nextOffset = offset + slice.length;
    const hasMore = nextOffset < rows.length;

    return {
      items: clone(slice),
      next_cursor: hasMore ? String(nextOffset) : null,
      has_more: hasMore,
    };
  }

  public async listReports(
    workspaceId: string,
    params?: { run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<Report>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/reports`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('data.read', route);

    let items = this.reportsByWs[workspaceId] ?? [];
    if (params?.run_id) {
      items = items.filter((r) => r.run_id === params.run_id);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<Report> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/reports/${reportId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('data.read', route);

    const found = (this.reportsByWs[workspaceId] ?? []).find((r) => r.id === reportId);
    if (!found) {
      throw makeProblem(404, 'NOT_FOUND', 'Report not found', 'No matching report exists in this workspace.', route);
    }
    return clone(found);
  }

  public async createReport(
    workspaceId: string,
    runId: string,
    payload: CreateReportPayload,
    opts?: RequestOptions,
  ): Promise<Report> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/reports`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('report.create', route);

    if (this.scenario === 'quota_blocked') {
      throw makeProblem(
        429,
        'QUOTA_EXHAUSTED',
        'Export budget reached',
        'Report export quota is exhausted for this window.',
        route,
      );
    }

    const cached = this.checkIdempotency<Report>(route, payload, opts);
    if (cached) return cached;

    const dataset = (this.datasetsByWs[workspaceId] ?? []).find((d) => d.id === payload.dataset_id);
    if (!dataset) {
      throw makeProblem(404, 'NOT_FOUND', 'Dataset not found', 'Select a valid extracted dataset.', route);
    }

    const cleanFields = payload.output_fields.map((f) => f.trim()).filter(Boolean);
    if (cleanFields.length === 0) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Output fields required',
        'Specify at least one output field before generating a report.',
        route,
        { field_errors: [{ path: 'output_fields', code: 'REQUIRED', message: 'Provide at least one field.' }] },
      );
    }

    const slug = dataset.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    const rows = this.datasetRowsById[dataset.id] ?? [];
    const created: Report = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      run_id: dataset.run_id,
      run_code: dataset.run_code,
      plan_version: 2,
      dataset_id: dataset.id,
      dataset_name: dataset.name,
      filename: `${slug || 'report'}.${payload.format}`,
      format: payload.format,
      status: 'ready',
      verification: dataset.partial_coverage ? 'unknown' : 'pass',
      partially_verified: dataset.partial_coverage,
      observed_rows: dataset.observed_count,
      verified_rows: dataset.verified_count,
      expected_count: dataset.expected_count,
      inaccessible_count: dataset.inaccessible_count,
      output_fields: cleanFields,
      include_verification_summary: payload.include_verification_summary,
      formula_sanitized: true,
      created_at: new Date().toISOString(),
      revision: '1',
      preview_rows: rows.slice(0, 3).map((r) => ({
        enquiry_id: r.enquiry_id,
        status: r.status,
        source_ref: r.source_ref,
        verification: r.verification,
      })),
    };

    const existing = this.reportsByWs[workspaceId] ?? [];
    this.reportsByWs[workspaceId] = [created, ...existing];
    this.storeIdempotency(route, payload, created, opts);
    return clone(created);
  }

  public async downloadReport(
    workspaceId: string,
    reportId: string,
    opts?: RequestOptions,
  ): Promise<ReportDownload> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/reports/${reportId}/download`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('data.read', route);

    const report = (this.reportsByWs[workspaceId] ?? []).find((r) => r.id === reportId);
    if (!report) {
      throw makeProblem(404, 'NOT_FOUND', 'Report not found', 'No matching report exists in this workspace.', route);
    }
    if (report.status !== 'ready') {
      throw makeProblem(
        409,
        'REPORT_NOT_READY',
        'Report not ready',
        'Only ready artifacts can be downloaded after access checks succeed.',
        route,
      );
    }

    const mimeMap: Record<Report['format'], string> = {
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      csv: 'text/csv;charset=utf-8',
      pdf: 'application/pdf',
      json: 'application/json;charset=utf-8',
    };

    const sanitizeFormula = (cell: string) => (/^[=+\-@]/.test(cell) ? `'${cell}` : cell);
    const contentPreview =
      report.format === 'json'
        ? JSON.stringify(
            {
              provenance: {
                run: report.run_code,
                plan_version: report.plan_version,
                observed_rows: report.observed_rows,
                verified_rows: report.verified_rows,
                expected_count: report.expected_count,
                partially_verified: report.partially_verified,
              },
              rows: report.preview_rows,
            },
            null,
            2,
          )
        : [
            report.output_fields.join(','),
            ...report.preview_rows.map((r) =>
              [r.enquiry_id, r.status, r.source_ref ?? '', r.verification ?? 'unknown']
                .map((v) => sanitizeFormula(String(v)))
                .join(','),
            ),
          ].join('\n');

    return {
      report_id: report.id,
      filename: report.filename,
      mime_type: mimeMap[report.format],
      sha256: '9b2d4f6a8c0e1f3a5b7d9e0c2a4f6b8d1e3c5a7f9b0d2e4c6a8f1b3d5e7a9c1e',
      sanitized: true,
      content_preview: contentPreview,
      generated_at: report.created_at,
    };
  }

  public async deleteReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/reports/${reportId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('report.create', route);

    const list = this.reportsByWs[workspaceId] ?? [];
    const target = list.find((r) => r.id === reportId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Report not found', 'Report does not exist in this workspace.', route);
    }
    if (target.revision) this.assertNotStale(target.revision, opts, route);
    this.reportsByWs[workspaceId] = list.filter((r) => r.id !== reportId);
  }

  public async getRunReplay(workspaceId: string, runId: string, opts?: RequestOptions): Promise<ReplayFrame[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/replay`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    const run = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === runId);
    if (!run) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'No matching run history record exists.', route);
    }

    const existing = this.replayByRun[runId];
    if (existing) {
      return clone(existing);
    }

    return [
      {
        seq: run.last_seq,
        timestamp: run.updated_at,
        time_label: run.updated_at.slice(11, 19),
        step_title: run.task_title ?? 'Recorded execution step',
        event_type: `run.${run.status}`,
        summary: `Read-only redacted replay snapshot (${run.status}).`,
        origin: 'crm.example.test',
        redacted: true,
        verification: run.verification,
      },
    ];
  }

  public async getRunEvidence(workspaceId: string, runId: string, opts?: RequestOptions): Promise<EvidenceItem[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/evidence`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    const run = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === runId);
    if (!run) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'No matching run exists in this workspace.', route);
    }

    return clone(this.evidenceByRun[runId] ?? []);
  }

  public async getRunVerification(
    workspaceId: string,
    runId: string,
    opts?: RequestOptions,
  ): Promise<VerificationReport> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/verification`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    const run = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === runId);
    if (!run) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'No matching run exists in this workspace.', route);
    }

    const found = this.verificationByRun[runId];
    if (found) {
      return clone(found);
    }

    const code = `R-${run.id.slice(-4).toUpperCase()}`;
    return {
      run_id: run.id,
      run_code: code,
      overall: run.verification,
      summary_title:
        run.verification === 'pass'
          ? 'Verification: Complete pass'
          : run.verification === 'fail'
            ? 'Verification: Failed'
            : 'Verification: Unknown',
      summary_detail:
        run.summary?.limitations[0] ?? 'Independent verification checks recorded for this run.',
      expected_count: run.summary?.expected_count ?? null,
      observed_count: run.summary?.observed_count ?? 0,
      verified_count: run.summary?.verified_count ?? 0,
      unknown_count: run.summary?.unknown_count ?? 0,
      checked_at: run.updated_at,
      checks: [
        {
          id: makeUuid(++this.idCounter),
          name: 'Accessible count',
          expected: run.summary?.expected_count !== null && run.summary?.expected_count !== undefined
            ? String(run.summary.expected_count)
            : 'Unknown',
          observed: String(run.summary?.observed_count ?? 0),
          result: run.verification,
          detail: 'Read-only count verification against observed source items.',
          checked_at: run.updated_at,
        },
      ],
    };
  }

  public async recheckRunVerification(
    workspaceId: string,
    runId: string,
    opts?: RequestOptions,
  ): Promise<VerificationReport> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/verification`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.control', route);

    const current = await this.getRunVerification(workspaceId, runId, opts);
    const now = new Date().toISOString();
    const updated: VerificationReport = {
      ...current,
      checked_at: now,
      checks: current.checks.map((c) => ({
        ...c,
        checked_at: now,
      })),
    };
    this.verificationByRun[runId] = updated;
    return clone(updated);
  }

  public async rerunFromHistory(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Run> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/rerun`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.start', route);

    if (this.scenario === 'quota_blocked') {
      throw makeProblem(
        429,
        'QUOTA_EXHAUSTED',
        'Free quota exhausted',
        'Cannot launch rerun: free-only resource window is exhausted.',
        route,
      );
    }

    const cached = this.checkIdempotency<Run>(route, { runId }, opts);
    if (cached) return cached;

    const sourceRun = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === runId);
    if (!sourceRun) {
      throw makeProblem(404, 'NOT_FOUND', 'Run not found', 'Cannot rerun an unknown run.', route);
    }

    const newRunId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const freshRun: Run = {
      ...clone(sourceRun),
      id: newRunId,
      created_at: now,
      updated_at: now,
      revision: '1',
      parent_run_id: sourceRun.id,
      status: 'running',
      verification: 'unknown',
      last_seq: '1',
      control_epoch: '1',
      cancel_requested_at: null,
      started_at: now,
      ended_at: null,
      deadline: new Date(Date.now() + 30 * 60_000).toISOString(),
      summary: {
        expected_count: sourceRun.summary?.expected_count ?? null,
        observed_count: 0,
        verified_count: 0,
        failed_count: 0,
        unknown_count: 0,
        missing_fields: [],
        limitations: ['Fresh rerun initiated from immutable history; original history remains intact.'],
      },
    };

    const existing = this.runsByWs[workspaceId] ?? [];
    this.runsByWs[workspaceId] = [freshRun, ...existing];
    this.runStepsByRun[newRunId] = [
      {
        id: makeUuid(++this.idCounter),
        run_id: newRunId,
        index: 1,
        title: 'Open approved site',
        detail: `${now.slice(11, 19)} · started`,
        status: 'running',
        risk: 'read',
        started_at: now,
        ended_at: null,
      },
      {
        id: makeUuid(++this.idCounter),
        run_id: newRunId,
        index: 2,
        title: 'Verify and extract records',
        detail: 'Queued',
        status: 'queued',
        risk: 'read',
        started_at: null,
        ended_at: null,
      },
    ];
    this.sessionsByRun[newRunId] = [
      {
        id: makeUuid(++this.idCounter),
        run_id: newRunId,
        device_name: 'Desktop companion (9A:72:3E)',
        authorized_origin: 'crm.example.test',
        current_url: 'crm.example.test/enquiries?status=pending',
        control_owner: 'agent',
        status: 'active',
        last_frame_at: now,
        redacted_rows: [
          { id: 'ENQ-019', contact: 'Redacted', status: 'Pending' },
          { id: 'ENQ-020', contact: 'Redacted', status: 'Pending' },
        ],
      },
    ];
    this.runEventsByRun[newRunId] = [
      {
        v: 1,
        event_id: makeUuid(++this.idCounter),
        workspace_id: workspaceId,
        run_id: newRunId,
        seq: '1',
        revision: '1',
        type: 'run.rerun_started',
        occurred_at: now,
        correlation_id: generateIdempotencyKey(),
        actor_id: FIXTURE_IDS.userOperator,
        payload: { message: `Fresh rerun created from reviewed plan (parent run ${sourceRun.id.slice(-4)}).` },
      },
    ];

    this.storeIdempotency(route, { runId }, freshRun, opts);
    return clone(freshRun);
  }

  public async downloadArtifact(
    workspaceId: string,
    artifactId: string,
    opts?: RequestOptions,
  ): Promise<ArtifactDownload> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/artifacts/${artifactId}/download`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    const allEvidence = Object.values(this.evidenceByRun).flat();
    const item = allEvidence.find((e) => e.artifact_id === artifactId);
    if (!item) {
      throw makeProblem(404, 'NOT_FOUND', 'Artifact not found', 'No matching evidence artifact exists.', route);
    }

    return {
      artifact_id: artifactId,
      filename: `${item.kind}_${artifactId.slice(-4)}.json`,
      mime_type: 'application/json;charset=utf-8',
      sha256: item.sha256,
      redacted: item.redacted,
      content: JSON.stringify(
        {
          title: item.title,
          source_origin: item.source_origin,
          captured_at: item.captured_at,
          sha256: item.sha256,
          redacted: item.redacted,
          summary: item.summary,
        },
        null,
        2,
      ),
    };
  }

  public async listExceptions(
    workspaceId: string,
    params?: { status?: string; run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<ExceptionItem>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/exceptions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    let items = this.exceptionsByWs[workspaceId] ?? [];
    if (params?.status && params.status !== 'all') {
      items = items.filter((e) => e.status === params.status);
    }
    if (params?.run_id) {
      items = items.filter((e) => e.run_id === params.run_id);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getException(
    workspaceId: string,
    exceptionId: string,
    opts?: RequestOptions,
  ): Promise<ExceptionItem> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/exceptions/${exceptionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    const found = (this.exceptionsByWs[workspaceId] ?? []).find((e) => e.id === exceptionId);
    if (!found) {
      throw makeProblem(404, 'NOT_FOUND', 'Exception not found', 'No matching exception exists.', route);
    }
    return clone(found);
  }

  public async listExceptionResolutions(
    workspaceId: string,
    exceptionId: string,
    opts?: RequestOptions,
  ): Promise<ExceptionResolution[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/exceptions/${exceptionId}/resolutions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    return clone(this.exceptionResolutionsById[exceptionId] ?? []);
  }

  public async resolveException(
    workspaceId: string,
    exceptionId: string,
    payload: ResolveExceptionPayload,
    opts?: RequestOptions,
  ): Promise<{ exception: ExceptionItem; resolution: ExceptionResolution }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/exceptions/${exceptionId}/resolutions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('exception.resolve', route);

    const cached = this.checkIdempotency<{ exception: ExceptionItem; resolution: ExceptionResolution }>(
      route,
      payload,
      opts,
    );
    if (cached) return cached;

    const list = this.exceptionsByWs[workspaceId] ?? [];
    const target = list.find((e) => e.id === exceptionId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Exception not found', 'No matching exception exists.', route);
    }
    this.assertNotStale(target.revision, opts, route);

    // Guardrail: unknown external effects CANNOT be retried before reconciliation.
    if (payload.action === 'retry' && target.effect_state === 'unknown') {
      throw makeProblem(
        409,
        'UNKNOWN_EFFECT_LOCKED',
        'Retry disabled for unknown effect',
        'External state must be reconciled before retrying this item to prevent duplicate side effects.',
        route,
      );
    }

    if (payload.action === 'correct') {
      const provided = payload.corrected_fields && Object.values(payload.corrected_fields).some((v) => v.trim().length > 0);
      if (!provided) {
        throw makeProblem(
          422,
          'VALIDATION_FAILED',
          'Known input required',
          'Provide a verified value for the missing field before applying a correction.',
          route,
          { field_errors: [{ path: target.missing_field ?? 'input', code: 'REQUIRED', message: 'Enter or select a known value.' }] },
        );
      }
    }

    const now = new Date().toISOString();
    const profile = PREVIEW_PERSONAS[this.persona];

    if (payload.action === 'reconcile') {
      target.effect_state = 'no_effect';
      target.retry_allowed = true;
      target.status = 'reconciled';
      target.summary = 'Reconciled — confirmed no external write applied';
    } else if (payload.action === 'correct') {
      target.status = 'resolved';
      target.effect_state = 'applied';
      target.retry_allowed = false;
      target.summary = 'Corrected input applied without re-running verified rows';
    } else if (payload.action === 'retry') {
      target.status = 'resolved';
      target.effect_state = 'applied';
      target.retry_allowed = false;
      target.summary = 'Targeted item retry completed';
    } else if (payload.action === 'skip') {
      target.status = 'skipped';
      target.retry_allowed = false;
      target.summary = 'Item skipped; remaining successful work preserved';
    }

    target.revision = nextSeq(target.revision);
    target.updated_at = now;

    const resolution: ExceptionResolution = {
      id: makeUuid(++this.idCounter),
      exception_id: target.id,
      action: payload.action,
      actor_name: profile.name,
      note: payload.note.trim() || `Applied "${payload.action}" resolution.`,
      corrected_fields: payload.corrected_fields,
      resulting_effect_state: target.effect_state,
      created_at: now,
    };

    const history = this.exceptionResolutionsById[target.id] ?? [];
    this.exceptionResolutionsById[target.id] = [resolution, ...history];

    const result = { exception: clone(target), resolution: clone(resolution) };
    this.storeIdempotency(route, payload, result, opts);
    return result;
  }

  public async listChanges(
    workspaceId: string,
    params?: { run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<ChangeReceipt>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/changes`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    let items = this.changesByWs[workspaceId] ?? [];
    if (params?.run_id) {
      items = items.filter((c) => c.run_id === params.run_id);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async createRecovery(
    workspaceId: string,
    changeId: string,
    opts?: RequestOptions,
  ): Promise<RecoveryPreview> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/changes/${changeId}/recoveries`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recovery.request', route);

    const change = (this.changesByWs[workspaceId] ?? []).find((c) => c.id === changeId);
    if (!change) {
      throw makeProblem(404, 'NOT_FOUND', 'Change receipt not found', 'No matching change receipt exists.', route);
    }
    if (!change.reversible) {
      throw makeProblem(
        409,
        'RECOVERY_UNSUPPORTED',
        'Compensating recovery unsupported',
        'This external action is irreversible and cannot be automatically undone.',
        route,
      );
    }

    if (change.recovery_id && this.recoveriesById[change.recovery_id]) {
      return clone(this.recoveriesById[change.recovery_id]);
    }

    const recoveryId = makeUuid(++this.idCounter);
    const preview: RecoveryPreview = {
      id: recoveryId,
      workspace_id: workspaceId,
      change_id: change.id,
      change_code: change.code,
      original_run_id: change.run_id,
      original_run_code: change.run_code,
      status: change.conflict_detected ? 'blocked_conflict' : 'preview',
      conflict_detected: change.conflict_detected,
      conflict_reason: change.conflict_reason,
      proposed_inverse: change.proposed_inverse,
      rows: clone(change.rows),
      created_at: new Date().toISOString(),
      executed_run_id: null,
      decision_reason: null,
      revision: '1',
    };
    this.recoveriesById[recoveryId] = preview;
    change.recovery_id = recoveryId;
    return clone(preview);
  }

  public async getRecovery(
    workspaceId: string,
    recoveryId: string,
    opts?: RequestOptions,
  ): Promise<RecoveryPreview> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recoveries/${recoveryId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);

    const found = this.recoveriesById[recoveryId];
    if (!found || found.workspace_id !== workspaceId) {
      throw makeProblem(404, 'NOT_FOUND', 'Recovery preview not found', 'No matching recovery preview exists.', route);
    }
    return clone(found);
  }

  public async executeRecovery(
    workspaceId: string,
    recoveryId: string,
    opts?: RequestOptions,
  ): Promise<{ recovery: RecoveryPreview; run: Run }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recoveries/${recoveryId}/execute`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recovery.request', route);

    const cached = this.checkIdempotency<{ recovery: RecoveryPreview; run: Run }>(route, { recoveryId }, opts);
    if (cached) return cached;

    const recovery = this.recoveriesById[recoveryId];
    if (!recovery || recovery.workspace_id !== workspaceId) {
      throw makeProblem(404, 'NOT_FOUND', 'Recovery preview not found', 'No matching recovery preview exists.', route);
    }
    this.assertNotStale(recovery.revision, opts, route);

    if (recovery.conflict_detected || recovery.status === 'blocked_conflict') {
      throw makeProblem(
        409,
        'RECOVERY_CONFLICT',
        'Automatic recovery blocked',
        'One or more records changed externally after the original run. Overwriting external changes is prohibited.',
        route,
      );
    }
    if (recovery.status === 'executed') {
      throw makeProblem(
        409,
        'RECOVERY_ALREADY_EXECUTED',
        'Recovery already executed',
        'A compensating run was already dispatched for this change receipt.',
        route,
      );
    }

    const now = new Date().toISOString();
    const compRunId = makeUuid(++this.idCounter);
    const compRun: Run = {
      id: compRunId,
      workspace_id: workspaceId,
      created_at: now,
      updated_at: now,
      revision: '1',
      task_id: FIXTURE_IDS.taskInvoices,
      task_title: `Compensating recovery for ${recovery.change_code}`,
      plan_id: FIXTURE_IDS.planV2,
      owner_id: FIXTURE_IDS.userOperator,
      policy_id: FIXTURE_IDS.policyV4,
      parent_run_id: recovery.original_run_id,
      kind: 'real',
      status: 'running',
      verification: 'unknown',
      browser_mode: 'local',
      inference_mode: 'local',
      last_seq: '1',
      control_epoch: '1',
      cancel_requested_at: null,
      started_at: now,
      ended_at: null,
      deadline: new Date(Date.now() + 20 * 60_000).toISOString(),
      summary: {
        expected_count: recovery.rows.length,
        observed_count: 0,
        verified_count: 0,
        failed_count: 0,
        unknown_count: recovery.rows.length,
        missing_fields: [],
        limitations: [`Authorized compensating run for ${recovery.change_code}; original run ${recovery.original_run_code} preserved.`],
      },
    };

    const existingRuns = this.runsByWs[workspaceId] ?? [];
    this.runsByWs[workspaceId] = [compRun, ...existingRuns];
    this.runStepsByRun[compRunId] = [
      {
        id: makeUuid(++this.idCounter),
        run_id: compRunId,
        index: 1,
        title: `Revalidate current state (${recovery.change_code})`,
        detail: `${now.slice(11, 19)} · verified match`,
        status: 'completed',
        risk: 'read',
        started_at: now,
        ended_at: now,
      },
      {
        id: makeUuid(++this.idCounter),
        run_id: compRunId,
        index: 2,
        title: 'Apply supported inverse field values',
        detail: 'In progress on authorized tab',
        status: 'running',
        risk: 'reversible_write',
        started_at: now,
        ended_at: null,
      },
    ];
    this.sessionsByRun[compRunId] = [
      {
        id: makeUuid(++this.idCounter),
        run_id: compRunId,
        device_name: 'Desktop companion (9A:72:3E)',
        authorized_origin: 'invoices.example.test',
        current_url: 'invoices.example.test/invoices',
        control_owner: 'agent',
        status: 'active',
        last_frame_at: now,
        redacted_rows: recovery.rows.map((r) => ({ id: r.record, contact: 'Redacted', status: r.earlier_value })),
      },
    ];
    this.runEventsByRun[compRunId] = [
      {
        v: 1,
        event_id: makeUuid(++this.idCounter),
        workspace_id: workspaceId,
        run_id: compRunId,
        seq: '1',
        revision: '1',
        type: 'recovery.executed',
        occurred_at: now,
        correlation_id: generateIdempotencyKey(),
        actor_id: FIXTURE_IDS.userOperator,
        payload: { message: `Compensating recovery run created for ${recovery.change_code}.` },
      },
    ];

    recovery.status = 'executed';
    recovery.executed_run_id = compRunId;
    recovery.revision = nextSeq(recovery.revision);

    const change = (this.changesByWs[workspaceId] ?? []).find((c) => c.id === recovery.change_id);
    if (change) {
      change.status = 'recovered';
      change.recovery_run_id = compRunId;
      change.revision = nextSeq(change.revision ?? '0');
    }

    const result = { recovery: clone(recovery), run: clone(compRun) };
    this.storeIdempotency(route, { recoveryId }, result, opts);
    return result;
  }

  public async rejectRecovery(
    workspaceId: string,
    recoveryId: string,
    payload: RejectRecoveryPayload,
    opts?: RequestOptions,
  ): Promise<RecoveryPreview> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recoveries/${recoveryId}/reject`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recovery.request', route);

    const recovery = this.recoveriesById[recoveryId];
    if (!recovery || recovery.workspace_id !== workspaceId) {
      throw makeProblem(404, 'NOT_FOUND', 'Recovery preview not found', 'No matching recovery preview exists.', route);
    }
    this.assertNotStale(recovery.revision, opts, route);

    recovery.status = 'rejected';
    recovery.decision_reason = payload.reason.trim() || 'Operator rejected compensating recovery.';
    recovery.revision = nextSeq(recovery.revision);

    const change = (this.changesByWs[workspaceId] ?? []).find((c) => c.id === recovery.change_id);
    if (change) {
      change.status = 'rejected';
      change.revision = nextSeq(change.revision ?? '0');
    }

    return clone(recovery);
  }

  // ===========================================================================
  // MILESTONE 4: Workflow Reuse & Intelligence (W01–W04, S01–S02, I01–I04)
  // ===========================================================================

  private validateDagNodes(nodes: WorkflowNode[]): WorkflowValidation {
    const issues: WorkflowValidation['issues'] = [];
    const warnings: string[] = [];
    const keys = new Set<string>();

    if (nodes.length === 0) {
      issues.push({
        path: 'graph.nodes',
        code: 'EMPTY_GRAPH',
        message: 'Add at least one bounded step before publishing.',
      });
    }

    for (const node of nodes) {
      if (keys.has(node.key)) {
        issues.push({
          path: `nodes.${node.key}`,
          code: 'DUPLICATE_NODE_KEY',
          message: `Duplicate node key "${node.key}".`,
        });
      }
      keys.add(node.key);

      if (!node.title.trim()) {
        issues.push({
          path: `nodes.${node.key}.title`,
          code: 'MISSING_TITLE',
          message: `Step "${node.key}" requires a name.`,
        });
      }
      if (node.max_items !== null && node.max_items > 500) {
        issues.push({
          path: `nodes.${node.key}.max_items`,
          code: 'LIMIT_EXCEEDED',
          message: `Step "${node.title}" exceeds workspace cap of 500 items.`,
        });
      }
      if (node.wait_seconds !== null && node.wait_seconds > 120) {
        issues.push({
          path: `nodes.${node.key}.wait_seconds`,
          code: 'WAIT_EXCEEDED',
          message: `Wait step "${node.title}" exceeds bounded 120s delay cap.`,
        });
      }
      if (node.kind === 'branch' && (!node.condition_expr || /eval|function|=>|script/i.test(node.condition_expr))) {
        issues.push({
          path: `nodes.${node.key}.condition_expr`,
          code: 'INVALID_CONDITION',
          message: `Branch "${node.title}" must use a typed comparator (no arbitrary scripts).`,
        });
      }
    }

    // Check dependencies & detect cycles (DAG acyclicity)
    const adj = new Map<string, string[]>();
    for (const node of nodes) {
      for (const dep of node.depends_on) {
        if (!keys.has(dep)) {
          issues.push({
            path: `nodes.${node.key}.depends_on`,
            code: 'MISSING_DEPENDENCY',
            message: `Step "${node.title}" references missing dependency "${dep}".`,
          });
        } else {
          adj.set(dep, [...(adj.get(dep) ?? []), node.key]);
        }
      }
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const hasCycle = (k: string): boolean => {
      if (visiting.has(k)) return true;
      if (visited.has(k)) return false;
      visiting.add(k);
      for (const nxt of adj.get(k) ?? []) {
        if (hasCycle(nxt)) return true;
      }
      visiting.delete(k);
      visited.add(k);
      return false;
    };

    for (const node of nodes) {
      if (hasCycle(node.key)) {
        issues.push({
          path: 'graph.nodes',
          code: 'CYCLE_DETECTED',
          message: 'Workflow graph must be a bounded DAG; loops are not permitted.',
        });
        break;
      }
    }

    if (!nodes.some((n) => n.kind === 'verify')) {
      warnings.push('No Verify step included; run verification outcome will remain Unknown.');
    }

    return {
      valid: issues.length === 0,
      issues,
      warnings,
      checked_at: new Date().toISOString(),
    };
  }

  private findWorkflowVersion(versionId: string): { workflowId: string; version: WorkflowVersion } | null {
    for (const [workflowId, list] of Object.entries(this.workflowVersionsByWf)) {
      const found = list.find((v) => v.id === versionId);
      if (found) return { workflowId, version: found };
    }
    return null;
  }

  public async listWorkflows(
    workspaceId: string,
    params?: { status?: string },
    opts?: RequestOptions,
  ): Promise<Page<Workflow>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    let items = clone(this.workflowsByWs[workspaceId] ?? []).map((wf) => {
      const vers = [...(this.workflowVersionsByWf[wf.id] ?? [])].sort((a, b) => b.version - a.version);
      const pubVers = vers
        .filter((v) => v.status === 'published')
        .map((v) => ({ id: v.id, version: v.version }));
      return {
        ...wf,
        published_version_id: pubVers[0]?.id ?? null,
        published_version_number: pubVers[0]?.version ?? wf.published_version_number,
        published_versions: pubVers,
      };
    });
    if (params?.status && params.status !== 'all') {
      items = items.filter((w) => w.status === params.status);
    }
    return { items, next_cursor: null, has_more: false };
  }

  public async createWorkflow(
    workspaceId: string,
    payload: CreateWorkflowPayload,
    opts?: RequestOptions,
  ): Promise<Workflow> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);

    const cached = this.checkIdempotency<Workflow>(route, payload, opts);
    if (cached) return cached;

    const wfId = makeUuid(++this.idCounter);
    const verId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const origin = payload.site_origin?.trim() || 'crm.example.test';
    const initialNodes: WorkflowNode[] = [
      {
        key: 'step_navigate',
        kind: 'navigate',
        title: 'Navigate',
        subtitle: origin,
        depends_on: [],
        site_origin: origin,
        max_items: null,
        fields: [],
        condition_expr: null,
        wait_seconds: null,
        output_format: null,
        risk: 'read',
      },
      {
        key: 'step_verify',
        kind: 'verify',
        title: 'Verify',
        subtitle: 'Read-only postcondition',
        depends_on: ['step_navigate'],
        site_origin: origin,
        max_items: null,
        fields: [],
        condition_expr: null,
        wait_seconds: null,
        output_format: null,
        risk: 'read',
      },
    ];
    const wf: Workflow = {
      id: wfId,
      workspace_id: workspaceId,
      name: payload.name.trim(),
      description: payload.description.trim() || 'Draft workflow created in builder.',
      status: 'draft',
      site_origin: origin,
      latest_version_id: verId,
      latest_version_number: 1,
      published_version_number: null,
      risk: 'read',
      step_count: initialNodes.length,
      revision: '1',
      created_at: now,
      updated_at: now,
    };
    const ver: WorkflowVersion = {
      id: verId,
      workflow_id: wfId,
      version: 1,
      status: 'draft',
      digest: null,
      published_at: null,
      revision: '1',
      nodes: initialNodes,
      input_fields: [],
      output_fields: [],
      validation: this.validateDagNodes(initialNodes),
      updated_at: now,
    };
    this.workflowsByWs[workspaceId] = [wf, ...(this.workflowsByWs[workspaceId] ?? [])];
    this.workflowVersionsByWf[wfId] = [ver];
    this.storeIdempotency(route, payload, wf, opts);
    return clone(wf);
  }

  public async getWorkflow(workspaceId: string, workflowId: string, opts?: RequestOptions): Promise<Workflow> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    if (!wf) {
      throw makeProblem(404, 'NOT_FOUND', 'Workflow not found', 'No authorized workflow matched.', route);
    }
    return clone(wf);
  }

  public async updateWorkflow(
    workspaceId: string,
    workflowId: string,
    payload: UpdateWorkflowPayload,
    opts?: RequestOptions,
  ): Promise<Workflow> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);
    const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    if (!wf) {
      throw makeProblem(404, 'NOT_FOUND', 'Workflow not found', 'No authorized workflow matched.', route);
    }
    this.assertNotStale(wf.revision, opts, route);
    if (payload.name !== undefined) wf.name = payload.name.trim();
    if (payload.description !== undefined) wf.description = payload.description.trim();
    if (payload.status !== undefined) wf.status = payload.status;
    wf.revision = nextSeq(wf.revision);
    wf.updated_at = new Date().toISOString();
    return clone(wf);
  }

  public async cloneWorkflow(
    workspaceId: string,
    workflowId: string,
    payload: { version_id: string; name: string },
    opts?: RequestOptions,
  ): Promise<Workflow> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/clone`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);

    const srcWf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    const srcVer = (this.workflowVersionsByWf[workflowId] ?? []).find((v) => v.id === payload.version_id);
    if (!srcWf || !srcVer) {
      throw makeProblem(404, 'NOT_FOUND', 'Workflow version not found', 'Cannot clone missing workflow version.', route);
    }

    const newWfId = makeUuid(++this.idCounter);
    const newVerId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const clonedNodes = clone(srcVer.nodes);
    const newWf: Workflow = {
      ...clone(srcWf),
      id: newWfId,
      name: payload.name.trim() || `${srcWf.name} (draft copy)`,
      status: 'draft',
      latest_version_id: newVerId,
      latest_version_number: 1,
      published_version_number: null,
      revision: '1',
      created_at: now,
      updated_at: now,
    };
    const newVer: WorkflowVersion = {
      id: newVerId,
      workflow_id: newWfId,
      version: 1,
      status: 'draft',
      digest: null,
      published_at: null,
      revision: '1',
      nodes: clonedNodes,
      input_fields: clone(srcVer.input_fields),
      output_fields: clone(srcVer.output_fields),
      validation: this.validateDagNodes(clonedNodes),
      updated_at: now,
    };
    this.workflowsByWs[workspaceId] = [newWf, ...(this.workflowsByWs[workspaceId] ?? [])];
    this.workflowVersionsByWf[newWfId] = [newVer];
    return clone(newWf);
  }

  public async listWorkflowVersions(
    workspaceId: string,
    workflowId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/versions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    if (!wf) {
      throw makeProblem(404, 'NOT_FOUND', 'Workflow not found', 'No authorized workflow matched.', route);
    }
    return clone(this.workflowVersionsByWf[workflowId] ?? []);
  }

  public async createWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    payload: UpdateWorkflowVersionPayload,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/versions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);
    const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    if (!wf) {
      throw makeProblem(404, 'NOT_FOUND', 'Workflow not found', 'No authorized workflow matched.', route);
    }
    const existing = this.workflowVersionsByWf[workflowId] ?? [];
    const nextNum = existing.reduce((max, v) => Math.max(max, v.version), 0) + 1;
    const verId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const ver: WorkflowVersion = {
      id: verId,
      workflow_id: workflowId,
      version: nextNum,
      status: 'draft',
      digest: null,
      published_at: null,
      revision: '1',
      nodes: clone(payload.nodes),
      input_fields: clone(payload.input_fields ?? []),
      output_fields: clone(payload.output_fields ?? []),
      validation: this.validateDagNodes(payload.nodes),
      updated_at: now,
    };
    this.workflowVersionsByWf[workflowId] = [ver, ...existing];
    wf.latest_version_id = verId;
    wf.latest_version_number = nextNum;
    wf.step_count = payload.nodes.length;
    wf.revision = nextSeq(wf.revision);
    wf.updated_at = now;
    return clone(ver);
  }

  public async getWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/versions/${versionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    const ver = (this.workflowVersionsByWf[workflowId] ?? []).find((v) => v.id === versionId);
    if (!ver) {
      throw makeProblem(404, 'NOT_FOUND', 'Version not found', 'Workflow version does not exist.', route);
    }
    return clone(ver);
  }

  public async updateWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    payload: UpdateWorkflowVersionPayload,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/versions/${versionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);
    const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    const ver = (this.workflowVersionsByWf[workflowId] ?? []).find((v) => v.id === versionId);
    if (!wf || !ver) {
      throw makeProblem(404, 'NOT_FOUND', 'Version not found', 'Workflow version does not exist.', route);
    }
    if (ver.status !== 'draft') {
      throw makeProblem(
        409,
        'VERSION_IMMUTABLE',
        'Published version is immutable',
        'Create a new draft version or clone this workflow before editing steps.',
        route,
      );
    }
    this.assertNotStale(ver.revision, opts, route);

    ver.nodes = clone(payload.nodes);
    if (payload.input_fields) ver.input_fields = clone(payload.input_fields);
    if (payload.output_fields) ver.output_fields = clone(payload.output_fields);
    ver.validation = this.validateDagNodes(ver.nodes);
    ver.revision = nextSeq(ver.revision);
    ver.updated_at = new Date().toISOString();

    wf.step_count = ver.nodes.length;
    wf.updated_at = ver.updated_at;
    return clone(ver);
  }

  public async validateWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowValidation> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/versions/${versionId}/validate`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);
    const ver = (this.workflowVersionsByWf[workflowId] ?? []).find((v) => v.id === versionId);
    if (!ver) {
      throw makeProblem(404, 'NOT_FOUND', 'Version not found', 'Workflow version does not exist.', route);
    }
    ver.validation = this.validateDagNodes(ver.nodes);
    return clone(ver.validation);
  }

  public async publishWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/versions/${versionId}/publish`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.publish', route);
    const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === workflowId);
    const ver = (this.workflowVersionsByWf[workflowId] ?? []).find((v) => v.id === versionId);
    if (!wf || !ver) {
      throw makeProblem(404, 'NOT_FOUND', 'Version not found', 'Workflow version does not exist.', route);
    }
    this.assertNotStale(ver.revision, opts, route);

    const validation = this.validateDagNodes(ver.nodes);
    ver.validation = validation;
    if (!validation.valid) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Workflow validation failed',
        validation.issues.map((i) => i.message).join(' '),
        route,
      );
    }

    const now = new Date().toISOString();
    ver.status = 'published';
    ver.published_at = now;
    ver.digest = `${(++this.idCounter).toString(16).padStart(8, '0')}e4b8a1c39f02d714a6c9e531b04a2d7c98f3e124a5b6c7d8e9f01234`;
    ver.revision = nextSeq(ver.revision);
    ver.updated_at = now;

    wf.status = 'published';
    wf.published_version_number = ver.version;
    wf.revision = nextSeq(wf.revision);
    wf.updated_at = now;

    return clone(ver);
  }

  public async listTemplates(
    workspaceId: string,
    params?: { category?: string; search?: string },
    opts?: RequestOptions,
  ): Promise<Page<WorkflowTemplate>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/templates`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    let items = clone(this.templatesByWs[workspaceId] ?? []).filter((t) => t.status === 'active');
    if (params?.category && params.category !== 'All') {
      items = items.filter((t) => t.category === params.category);
    }
    if (params?.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      items = items.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.tags.some((tag) => tag.toLowerCase().includes(q)),
      );
    }
    return { items, next_cursor: null, has_more: false };
  }

  public async createTemplate(
    workspaceId: string,
    payload: CreateTemplatePayload,
    opts?: RequestOptions,
  ): Promise<WorkflowTemplate> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/templates`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('template.manage', route);

    const found = this.findWorkflowVersion(payload.workflow_version_id);
    const origin = found?.version.nodes.find((n) => n.site_origin)?.site_origin ?? 'crm.example.test';
    const tpl: WorkflowTemplate = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      workflow_version_id: payload.workflow_version_id,
      code_letter: payload.name.trim().charAt(0).toUpperCase() || 'T',
      name: payload.name.trim(),
      category: payload.category,
      description: payload.description.trim(),
      tags: payload.tags,
      risk_label: found?.version.nodes.some((n) => n.risk !== 'read') ? 'Review' : 'Read',
      version_label: 'v1 · site permission required',
      required_site_origin: origin,
      visibility: payload.visibility,
      status: 'active',
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    this.templatesByWs[workspaceId] = [tpl, ...(this.templatesByWs[workspaceId] ?? [])];
    return clone(tpl);
  }

  public async updateTemplate(
    workspaceId: string,
    templateId: string,
    payload: UpdateTemplatePayload,
    opts?: RequestOptions,
  ): Promise<WorkflowTemplate> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/templates/${templateId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('template.manage', route);
    const tpl = (this.templatesByWs[workspaceId] ?? []).find((t) => t.id === templateId);
    if (!tpl) {
      throw makeProblem(404, 'NOT_FOUND', 'Template not found', 'No matching template exists.', route);
    }
    this.assertNotStale(tpl.revision, opts, route);
    if (payload.name !== undefined) tpl.name = payload.name.trim();
    if (payload.description !== undefined) tpl.description = payload.description.trim();
    if (payload.status !== undefined) tpl.status = payload.status;
    tpl.revision = nextSeq(tpl.revision);
    tpl.updated_at = new Date().toISOString();
    return clone(tpl);
  }

  public async instantiateTemplate(
    workspaceId: string,
    templateId: string,
    payload: { name: string },
    opts?: RequestOptions,
  ): Promise<Workflow> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/templates/${templateId}/instantiate`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.write', route);
    const tpl = (this.templatesByWs[workspaceId] ?? []).find((t) => t.id === templateId);
    if (!tpl) {
      throw makeProblem(404, 'NOT_FOUND', 'Template not found', 'No matching template exists.', route);
    }

    const src = this.findWorkflowVersion(tpl.workflow_version_id);
    const wfId = makeUuid(++this.idCounter);
    const verId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const clonedNodes = src
      ? clone(src.version.nodes)
      : [
          {
            key: 'tpl_nav',
            kind: 'navigate' as const,
            title: 'Navigate',
            subtitle: tpl.required_site_origin,
            depends_on: [],
            site_origin: tpl.required_site_origin,
            max_items: null,
            fields: [],
            condition_expr: null,
            wait_seconds: null,
            output_format: null,
            risk: 'read' as const,
          },
        ];

    const wf: Workflow = {
      id: wfId,
      workspace_id: workspaceId,
      name: payload.name.trim() || `${tpl.name} (draft)`,
      description: `${tpl.description} Cloned from template without inherited secrets.`,
      status: 'draft',
      site_origin: tpl.required_site_origin,
      latest_version_id: verId,
      latest_version_number: 1,
      published_version_number: null,
      risk: tpl.risk_label === 'Review' ? 'sensitive_write' : 'read',
      step_count: clonedNodes.length,
      revision: '1',
      created_at: now,
      updated_at: now,
    };
    const ver: WorkflowVersion = {
      id: verId,
      workflow_id: wfId,
      version: 1,
      status: 'draft',
      digest: null,
      published_at: null,
      revision: '1',
      nodes: clonedNodes,
      input_fields: src ? clone(src.version.input_fields) : [],
      output_fields: src ? clone(src.version.output_fields) : [],
      validation: this.validateDagNodes(clonedNodes),
      updated_at: now,
    };
    this.workflowsByWs[workspaceId] = [wf, ...(this.workflowsByWs[workspaceId] ?? [])];
    this.workflowVersionsByWf[wfId] = [ver];
    return clone(wf);
  }

  public async listRecordings(workspaceId: string, opts?: RequestOptions): Promise<Page<Recording>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recordings`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recording.manage', route);
    const items = clone(this.recordingsByWs[workspaceId] ?? []).filter((r) => r.status !== 'discarded');
    return { items, next_cursor: null, has_more: false };
  }

  public async createRecording(
    workspaceId: string,
    payload: CreateRecordingPayload,
    opts?: RequestOptions,
  ): Promise<Recording> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recordings`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recording.manage', route);

    const consent = (this.consentsByWs[workspaceId] ?? []).find((c) => c.kind === 'tab_recording');
    if (!consent?.granted) {
      throw makeProblem(
        403,
        'CONSENT_REQUIRED',
        'Recording consent required',
        'Grant explicit active-tab recording consent before capturing browser interactions.',
        route,
      );
    }

    const site = (this.sitesByWs[workspaceId] ?? []).find((s) => s.id === payload.site_id);
    const origin = site?.origin ?? 'crm.example.test';
    const recId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const rec: Recording = {
      id: recId,
      workspace_id: workspaceId,
      device_id: payload.device_id,
      site_id: payload.site_id,
      site_origin: origin,
      name: payload.name.trim(),
      status: 'recording',
      workflow_id: null,
      event_count: 2,
      redacted_notice: 'No login fields or unrelated tabs.',
      started_at: now,
      stopped_at: null,
      revision: '1',
    };
    this.recordingsByWs[workspaceId] = [rec, ...(this.recordingsByWs[workspaceId] ?? [])];
    this.recordingEventsById[recId] = [
      {
        id: makeUuid(++this.idCounter),
        recording_id: recId,
        seq: '1',
        action_kind: 'navigate',
        title: 'Navigate',
        target_summary: origin,
        value_placeholder: null,
        redacted: true,
        occurred_at: now,
      },
      {
        id: makeUuid(++this.idCounter),
        recording_id: recId,
        seq: '2',
        action_kind: 'read',
        title: 'Read',
        target_summary: 'Authorized table view (secret fields excluded)',
        value_placeholder: null,
        redacted: true,
        occurred_at: now,
      },
    ];
    return clone(rec);
  }

  public async listRecordingEvents(
    workspaceId: string,
    recordingId: string,
    opts?: RequestOptions,
  ): Promise<RecordingEvent[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recordings/${recordingId}/events`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recording.manage', route);
    return clone(this.recordingEventsById[recordingId] ?? []);
  }

  public async stopRecording(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<Recording> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recordings/${recordingId}/stop`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recording.manage', route);
    const rec = (this.recordingsByWs[workspaceId] ?? []).find((r) => r.id === recordingId);
    if (!rec) {
      throw makeProblem(404, 'NOT_FOUND', 'Recording not found', 'No matching recording exists.', route);
    }
    this.assertNotStale(rec.revision, opts, route);
    rec.status = 'stopped';
    rec.stopped_at = new Date().toISOString();
    rec.revision = nextSeq(rec.revision);
    return clone(rec);
  }

  public async convertRecording(
    workspaceId: string,
    recordingId: string,
    payload: ConvertRecordingPayload,
    opts?: RequestOptions,
  ): Promise<{ recording: Recording; workflow: Workflow }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recordings/${recordingId}/convert`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recording.manage', route);
    const rec = (this.recordingsByWs[workspaceId] ?? []).find((r) => r.id === recordingId);
    if (!rec) {
      throw makeProblem(404, 'NOT_FOUND', 'Recording not found', 'No matching recording exists.', route);
    }
    if (rec.status === 'recording') {
      throw makeProblem(
        409,
        'RECORDING_ACTIVE',
        'Stop recording before converting',
        'Stop the active tab recording before converting captured steps into a draft workflow.',
        route,
      );
    }
    this.assertNotStale(rec.revision, opts, route);

    const events = this.recordingEventsById[recordingId] ?? [];
    const nodes: WorkflowNode[] = events.map((ev, idx) => ({
      key: `rec_step_${idx + 1}`,
      kind: ev.action_kind === 'navigate' ? 'navigate' : ev.action_kind === 'extract' ? 'extract' : 'extract',
      title: `${ev.title}: ${ev.target_summary}`,
      subtitle: ev.value_placeholder ? `Param ${ev.value_placeholder}` : ev.target_summary,
      depends_on: idx === 0 ? [] : [`rec_step_${idx}`],
      site_origin: rec.site_origin,
      max_items: ev.action_kind === 'extract' ? 500 : null,
      fields: payload.parameter_fields,
      condition_expr: null,
      wait_seconds: null,
      output_format: null,
      risk: 'read',
    }));
    nodes.push({
      key: 'rec_verify',
      kind: 'verify',
      title: 'Verify extracted rows',
      subtitle: 'Read-only postcondition',
      depends_on: nodes.length > 0 ? [nodes[nodes.length - 1].key] : [],
      site_origin: rec.site_origin,
      max_items: null,
      fields: payload.parameter_fields,
      condition_expr: null,
      wait_seconds: null,
      output_format: null,
      risk: 'read',
    });

    const wfId = makeUuid(++this.idCounter);
    const verId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const wf: Workflow = {
      id: wfId,
      workspace_id: workspaceId,
      name: payload.name.trim() || `${rec.name} draft`,
      description: `Converted from redacted recording "${rec.name}" (${rec.site_origin}).`,
      status: 'draft',
      site_origin: rec.site_origin,
      latest_version_id: verId,
      latest_version_number: 1,
      published_version_number: null,
      risk: 'read',
      step_count: nodes.length,
      revision: '1',
      created_at: now,
      updated_at: now,
    };
    const ver: WorkflowVersion = {
      id: verId,
      workflow_id: wfId,
      version: 1,
      status: 'draft',
      digest: null,
      published_at: null,
      revision: '1',
      nodes,
      input_fields: payload.parameter_fields,
      output_fields: ['enquiry_id', 'status'],
      validation: this.validateDagNodes(nodes),
      updated_at: now,
    };

    this.workflowsByWs[workspaceId] = [wf, ...(this.workflowsByWs[workspaceId] ?? [])];
    this.workflowVersionsByWf[wfId] = [ver];

    rec.status = 'converted';
    rec.workflow_id = wfId;
    rec.revision = nextSeq(rec.revision);
    return { recording: clone(rec), workflow: clone(wf) };
  }

  public async deleteRecording(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/recordings/${recordingId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('recording.manage', route);
    const rec = (this.recordingsByWs[workspaceId] ?? []).find((r) => r.id === recordingId);
    if (!rec) {
      throw makeProblem(404, 'NOT_FOUND', 'Recording not found', 'No matching recording exists.', route);
    }
    this.assertNotStale(rec.revision, opts, route);
    rec.status = 'discarded';
    rec.revision = nextSeq(rec.revision);
  }

  public async listSchedules(workspaceId: string, opts?: RequestOptions): Promise<Page<Schedule>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return { items: clone(this.schedulesByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async createSchedule(
    workspaceId: string,
    payload: CreateSchedulePayload,
    opts?: RequestOptions,
  ): Promise<Schedule> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('schedule.manage', route);

    if (payload.max_runs !== null && (payload.max_runs <= 0 || payload.max_runs > 100)) {
      throw makeProblem(
        422,
        'FINITE_LIMIT_REQUIRED',
        'Finite run limit required',
        'Schedules must define a bounded maximum run count between 1 and 100.',
        route,
      );
    }

    const found = this.findWorkflowVersion(payload.workflow_version_id);
    if (found && found.version.status !== 'published') {
      throw makeProblem(
        422,
        'PUBLISHED_VERSION_REQUIRED',
        'Published workflow version required',
        'Only published immutable workflow versions can be scheduled.',
        route,
      );
    }

    const wfName =
      (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === found?.workflowId)?.name ?? 'Workflow';
    const sched: Schedule = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      workflow_version_id: payload.workflow_version_id,
      workflow_version_label: `${wfName} · published v${found?.version.version ?? 1}`,
      employee_id: payload.employee_id ?? null,
      name: payload.name.trim(),
      trigger_type: payload.trigger_type,
      trigger_label: payload.trigger_label.trim() || 'Recurring · weekdays',
      time_of_day: payload.time_of_day,
      timezone: payload.timezone,
      next_due_label: 'Paused until enabled',
      end_date_label: payload.end_date_label,
      max_runs: payload.max_runs,
      runs_completed: 0,
      misfire_policy: payload.misfire_policy,
      dst_policy: 'skip_nonexistent_first',
      status: 'disabled',
      enabled: false,
      webhook_key_version: 0,
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    this.schedulesByWs[workspaceId] = [sched, ...(this.schedulesByWs[workspaceId] ?? [])];
    this.occurrencesBySchedule[sched.id] = [];
    return clone(sched);
  }

  public async getSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<Schedule> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules/${scheduleId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    const sched = (this.schedulesByWs[workspaceId] ?? []).find((s) => s.id === scheduleId);
    if (!sched) {
      throw makeProblem(404, 'NOT_FOUND', 'Schedule not found', 'No matching schedule exists.', route);
    }
    return clone(sched);
  }

  public async updateSchedule(
    workspaceId: string,
    scheduleId: string,
    payload: UpdateSchedulePayload,
    opts?: RequestOptions,
  ): Promise<Schedule> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules/${scheduleId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('schedule.manage', route);
    const sched = (this.schedulesByWs[workspaceId] ?? []).find((s) => s.id === scheduleId);
    if (!sched) {
      throw makeProblem(404, 'NOT_FOUND', 'Schedule not found', 'No matching schedule exists.', route);
    }
    this.assertNotStale(sched.revision, opts, route);

    if (payload.name !== undefined) sched.name = payload.name.trim();
    if (payload.trigger_type !== undefined) sched.trigger_type = payload.trigger_type;
    if (payload.trigger_label !== undefined) sched.trigger_label = payload.trigger_label;
    if (payload.time_of_day !== undefined) sched.time_of_day = payload.time_of_day;
    if (payload.timezone !== undefined) sched.timezone = payload.timezone;
    if (payload.end_date_label !== undefined) sched.end_date_label = payload.end_date_label;
    if (payload.max_runs !== undefined) sched.max_runs = payload.max_runs;
    if (payload.misfire_policy !== undefined) sched.misfire_policy = payload.misfire_policy;
    if (payload.status !== undefined) {
      sched.status = payload.status;
      sched.enabled = payload.status === 'enabled';
    } else if (payload.enabled !== undefined) {
      sched.enabled = payload.enabled;
      sched.status = payload.enabled ? 'enabled' : 'paused';
    }
    sched.next_due_label = sched.enabled ? `Tomorrow ${sched.time_of_day}` : 'Not scheduled';
    sched.revision = nextSeq(sched.revision);
    sched.updated_at = new Date().toISOString();
    return clone(sched);
  }

  public async deleteSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules/${scheduleId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('schedule.manage', route);
    const sched = (this.schedulesByWs[workspaceId] ?? []).find((s) => s.id === scheduleId);
    if (!sched) {
      throw makeProblem(404, 'NOT_FOUND', 'Schedule not found', 'No matching schedule exists.', route);
    }
    this.assertNotStale(sched.revision, opts, route);
    sched.enabled = false;
    sched.status = 'disabled';
    sched.next_due_label = 'Not scheduled';
    sched.revision = nextSeq(sched.revision);
  }

  public async listScheduleOccurrences(
    workspaceId: string,
    scheduleId: string,
    opts?: RequestOptions,
  ): Promise<ScheduleOccurrence[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules/${scheduleId}/occurrences`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return clone(this.occurrencesBySchedule[scheduleId] ?? []);
  }

  public async testTriggerSchedule(
    workspaceId: string,
    scheduleId: string,
    opts?: RequestOptions,
  ): Promise<{ occurrence: ScheduleOccurrence; simulation: Simulation }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules/${scheduleId}/test-trigger`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('schedule.manage', route);
    const sched = (this.schedulesByWs[workspaceId] ?? []).find((s) => s.id === scheduleId);
    if (!sched) {
      throw makeProblem(404, 'NOT_FOUND', 'Schedule not found', 'No matching schedule exists.', route);
    }
    this.assertNotStale(sched.revision, opts, route);

    const simId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const simulation: Simulation = {
      id: simId,
      workspace_id: workspaceId,
      task_id: FIXTURE_IDS.taskCrmEnquiries,
      plan_id: FIXTURE_IDS.planV2,
      plan_version: 2,
      status: 'ready',
      external_writes_performed: 0,
      predicted_item_count: 50,
      predicted_writes: 0,
      diffs: [],
      assumptions: [
        `Dry-run trigger test for schedule "${sched.name}" (${sched.workflow_version_label}).`,
        'Zero external writes dispatched; paired local runner eligibility checked.',
      ],
      limitations: ['Dry-run verifies scope and finite budget without modifying remote CRM records.'],
      created_at: now,
    };
    this.simulationsById[simId] = simulation;

    const occ: ScheduleOccurrence = {
      id: makeUuid(++this.idCounter),
      schedule_id: scheduleId,
      scheduled_at_label: 'Dry-run test · just now',
      run_id: null,
      run_code: `DRY-${++this.idCounter}`,
      outcome: 'dispatched',
      reason: 'Dry-run simulation only (0 external writes).',
    };
    this.occurrencesBySchedule[scheduleId] = [occ, ...(this.occurrencesBySchedule[scheduleId] ?? [])];
    return { occurrence: clone(occ), simulation: clone(simulation) };
  }

  public async generateScheduleWebhookKey(
    workspaceId: string,
    scheduleId: string,
    opts?: RequestOptions,
  ): Promise<ScheduleWebhookKey> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/schedules/${scheduleId}/webhook-key`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('schedule.manage', route);
    const sched = (this.schedulesByWs[workspaceId] ?? []).find((s) => s.id === scheduleId);
    if (!sched) {
      throw makeProblem(404, 'NOT_FOUND', 'Schedule not found', 'No matching schedule exists.', route);
    }
    this.assertNotStale(sched.revision, opts, route);
    sched.webhook_key_version += 1;
    sched.revision = nextSeq(sched.revision);

    const suffix = (++this.idCounter).toString(36).padStart(8, '0');
    return {
      schedule_id: scheduleId,
      key_version: sched.webhook_key_version,
      secret: `zop_whsec_preview_v${sched.webhook_key_version}_${suffix}_one_time_only`,
      signature_header: 'X-ZOp-Signature-256 (HMAC-SHA256 of timestamp + "." + raw_body)',
      created_at: new Date().toISOString(),
    };
  }

  public async listGoals(workspaceId: string, opts?: RequestOptions): Promise<Page<GoalMonitor>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/goals`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return { items: clone(this.goalsByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async createGoal(
    workspaceId: string,
    payload: CreateGoalPayload,
    opts?: RequestOptions,
  ): Promise<GoalMonitor> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/goals`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('goal.manage', route);
    if (payload.max_checks <= 0 || payload.max_checks > 100) {
      throw makeProblem(
        422,
        'FINITE_BUDGET_REQUIRED',
        'Finite check budget required',
        'Goal monitors must specify a finite check budget between 1 and 100.',
        route,
      );
    }
    const opLabels: Record<string, string> = {
      eq: 'equals',
      ne: 'does not equal',
      gt: 'greater than',
      gte: 'at least',
      lt: 'less than',
      lte: 'at most',
      contains: 'contains',
    };
    const found = this.findWorkflowVersion(payload.workflow_version_id);
    const wfName =
      (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === found?.workflowId)?.name ?? 'Approved workflow';

    const goal: GoalMonitor = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      employee_id: payload.employee_id ?? null,
      workflow_version_id: payload.workflow_version_id,
      workflow_version_label: `${wfName} · published v${found?.version.version ?? 1}`,
      name: payload.name.trim(),
      condition_field: payload.condition_field.trim(),
      condition_op: payload.condition_op,
      condition_value: payload.condition_value.trim(),
      condition_summary: `${payload.condition_field.trim()} ${opLabels[payload.condition_op]} ${payload.condition_value.trim()}`,
      current_metric_value: 0,
      target_baseline_value: 10,
      metric_unit_label: 'pending',
      interval_minutes: payload.interval_minutes,
      next_check_label: 'Paused until activated',
      deadline_label: payload.deadline_label.trim(),
      max_checks: payload.max_checks,
      checks_done: 0,
      status: 'paused',
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    this.goalsByWs[workspaceId] = [goal, ...(this.goalsByWs[workspaceId] ?? [])];
    this.goalChecksByGoal[goal.id] = [];
    return clone(goal);
  }

  public async getGoal(workspaceId: string, goalId: string, opts?: RequestOptions): Promise<GoalMonitor> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/goals/${goalId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    const goal = (this.goalsByWs[workspaceId] ?? []).find((g) => g.id === goalId);
    if (!goal) {
      throw makeProblem(404, 'NOT_FOUND', 'Goal monitor not found', 'No matching goal monitor exists.', route);
    }
    return clone(goal);
  }

  public async updateGoal(
    workspaceId: string,
    goalId: string,
    payload: UpdateGoalPayload,
    opts?: RequestOptions,
  ): Promise<GoalMonitor> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/goals/${goalId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('goal.manage', route);
    const goal = (this.goalsByWs[workspaceId] ?? []).find((g) => g.id === goalId);
    if (!goal) {
      throw makeProblem(404, 'NOT_FOUND', 'Goal monitor not found', 'No matching goal monitor exists.', route);
    }
    this.assertNotStale(goal.revision, opts, route);
    if (payload.status !== undefined) {
      goal.status = payload.status;
      goal.next_check_label =
        payload.status === 'active'
          ? 'In 30m (IST)'
          : payload.status === 'paused'
            ? 'Paused'
            : 'Stopped';
    }
    if (payload.interval_minutes !== undefined) goal.interval_minutes = payload.interval_minutes;
    if (payload.max_checks !== undefined) goal.max_checks = payload.max_checks;
    if (payload.deadline_label !== undefined) goal.deadline_label = payload.deadline_label;
    goal.revision = nextSeq(goal.revision);
    goal.updated_at = new Date().toISOString();
    return clone(goal);
  }

  public async listGoalChecks(workspaceId: string, goalId: string, opts?: RequestOptions): Promise<MonitorCheck[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/goals/${goalId}/checks`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return clone(this.goalChecksByGoal[goalId] ?? []);
  }

  public async listEmployees(workspaceId: string, opts?: RequestOptions): Promise<Page<DigitalEmployee>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/employees`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return { items: clone(this.employeesByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async createEmployee(
    workspaceId: string,
    payload: CreateEmployeePayload,
    opts?: RequestOptions,
  ): Promise<DigitalEmployee> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/employees`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('employee.manage', route);

    const words = payload.name.trim().split(/\s+/);
    const initials = words
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('') || 'DE';
    const found = this.findWorkflowVersion(payload.workflow_version_id);
    const wfName =
      (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === found?.workflowId)?.name ?? 'Workflow';
    const label = `${wfName} v${found?.version.version ?? 1}`;

    const emp: DigitalEmployee = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      initials,
      name: payload.name.trim(),
      goal: payload.goal.trim(),
      summary_line: `${label} · Local · ${payload.remaining_checks} remaining checks`,
      workflow_version_id: payload.workflow_version_id,
      workflow_version_label: label,
      site_origin: payload.site_origin,
      browser_mode: 'local',
      remaining_checks: payload.remaining_checks,
      max_steps: payload.max_steps ?? 40,
      max_items: payload.max_items ?? 500,
      skill_ids: [],
      status: 'draft',
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    this.employeesByWs[workspaceId] = [emp, ...(this.employeesByWs[workspaceId] ?? [])];
    return clone(emp);
  }

  public async getEmployee(workspaceId: string, employeeId: string, opts?: RequestOptions): Promise<DigitalEmployee> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/employees/${employeeId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    const emp = (this.employeesByWs[workspaceId] ?? []).find((e) => e.id === employeeId);
    if (!emp) {
      throw makeProblem(404, 'NOT_FOUND', 'Digital employee not found', 'No matching duty profile exists.', route);
    }
    return clone(emp);
  }

  public async updateEmployee(
    workspaceId: string,
    employeeId: string,
    payload: UpdateEmployeePayload,
    opts?: RequestOptions,
  ): Promise<DigitalEmployee> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/employees/${employeeId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('employee.manage', route);
    const emp = (this.employeesByWs[workspaceId] ?? []).find((e) => e.id === employeeId);
    if (!emp) {
      throw makeProblem(404, 'NOT_FOUND', 'Digital employee not found', 'No matching duty profile exists.', route);
    }
    this.assertNotStale(emp.revision, opts, route);
    if (payload.name !== undefined) emp.name = payload.name.trim();
    if (payload.goal !== undefined) emp.goal = payload.goal.trim();
    if (payload.remaining_checks !== undefined) emp.remaining_checks = payload.remaining_checks;
    if (payload.status !== undefined) emp.status = payload.status;
    emp.summary_line = `${emp.workflow_version_label} · Local · ${emp.remaining_checks} remaining checks`;
    emp.revision = nextSeq(emp.revision);
    emp.updated_at = new Date().toISOString();
    return clone(emp);
  }

  public async listEmployeeRuns(workspaceId: string, employeeId: string, opts?: RequestOptions): Promise<Run[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/employees/${employeeId}/runs`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.read', route);
    const emp = (this.employeesByWs[workspaceId] ?? []).find((e) => e.id === employeeId);
    if (!emp) {
      throw makeProblem(404, 'NOT_FOUND', 'Digital employee not found', 'No matching duty profile exists.', route);
    }
    const runs = this.runsByWs[workspaceId] ?? [];
    if (emp.site_origin === 'invoices.example.test') {
      return clone(runs.filter((r) => (r.task_title ?? '').toLowerCase().includes('invoice')).slice(0, 3));
    }
    return clone(runs.filter((r) => !(r.task_title ?? '').toLowerCase().includes('invoice')).slice(0, 3));
  }

  public async listSkills(workspaceId: string, opts?: RequestOptions): Promise<Page<Skill>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return { items: clone(this.skillsByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async createSkill(workspaceId: string, payload: CreateSkillPayload, opts?: RequestOptions): Promise<Skill> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('skill.manage', route);

    const site = (this.sitesByWs[workspaceId] ?? []).find((s) => s.id === payload.site_id);
    const origin = site?.origin ?? 'crm.example.test';
    const skillId = makeUuid(++this.idCounter);
    const now = new Date().toISOString();
    const skill: Skill = {
      id: skillId,
      workspace_id: workspaceId,
      site_id: payload.site_id,
      site_origin: origin,
      name: payload.name.trim(),
      subtitle: payload.subtitle?.trim() || 'v1 · draft rule',
      latest_version_number: 1,
      status: 'draft',
      revision: '1',
      updated_at: now,
    };
    const ver: SkillVersion = {
      id: makeUuid(++this.idCounter),
      skill_id: skillId,
      correction_id: null,
      version: 1,
      site_origin: origin,
      task_kind: 'scoped_extraction',
      field_keys: ['status'],
      rule_summary: payload.subtitle?.trim() || 'Scoped deterministic rule awaiting read-only test run.',
      test_status: 'untested',
      test_cases_passed: 0,
      test_cases_total: 3,
      digest: `${(++this.idCounter).toString(16).padStart(8, '0')}c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccdd`,
      status: 'draft',
      approved_by: null,
      approved_at: null,
      revision: '1',
    };
    this.skillsByWs[workspaceId] = [skill, ...(this.skillsByWs[workspaceId] ?? [])];
    this.skillVersionsBySkill[skillId] = [ver];
    return clone(skill);
  }

  public async updateSkill(
    workspaceId: string,
    skillId: string,
    payload: { name?: string; status?: 'disabled' | 'archived' },
    opts?: RequestOptions,
  ): Promise<Skill> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills/${skillId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('skill.manage', route);
    const skill = (this.skillsByWs[workspaceId] ?? []).find((s) => s.id === skillId);
    if (!skill) {
      throw makeProblem(404, 'NOT_FOUND', 'Skill not found', 'No matching skill exists.', route);
    }
    this.assertNotStale(skill.revision, opts, route);
    if (payload.name !== undefined) skill.name = payload.name.trim();
    if (payload.status !== undefined) skill.status = payload.status;
    skill.revision = nextSeq(skill.revision);
    skill.updated_at = new Date().toISOString();
    return clone(skill);
  }

  public async listSkillVersions(
    workspaceId: string,
    skillId: string,
    opts?: RequestOptions,
  ): Promise<SkillVersion[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills/${skillId}/versions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workflow.read', route);
    return clone(this.skillVersionsBySkill[skillId] ?? []);
  }

  public async createSkillVersion(
    workspaceId: string,
    skillId: string,
    payload: CreateSkillVersionPayload,
    opts?: RequestOptions,
  ): Promise<SkillVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills/${skillId}/versions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('skill.manage', route);
    const skill = (this.skillsByWs[workspaceId] ?? []).find((s) => s.id === skillId);
    if (!skill) {
      throw makeProblem(404, 'NOT_FOUND', 'Skill not found', 'No matching skill exists.', route);
    }
    const existing = this.skillVersionsBySkill[skillId] ?? [];
    const nextNum = existing.reduce((max, v) => Math.max(max, v.version), 0) + 1;
    const ver: SkillVersion = {
      id: makeUuid(++this.idCounter),
      skill_id: skillId,
      correction_id: payload.correction_id ?? null,
      version: nextNum,
      site_origin: skill.site_origin,
      task_kind: payload.task_kind.trim(),
      field_keys: payload.field_keys,
      rule_summary: payload.rule_summary.trim(),
      test_status: 'untested',
      test_cases_passed: 0,
      test_cases_total: 4,
      digest: `${(++this.idCounter).toString(16).padStart(8, '0')}d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddee`,
      status: 'draft',
      approved_by: null,
      approved_at: null,
      revision: '1',
    };
    this.skillVersionsBySkill[skillId] = [ver, ...existing];
    skill.latest_version_number = nextNum;
    skill.subtitle = `v${nextNum} · draft rule`;
    skill.revision = nextSeq(skill.revision);
    skill.updated_at = new Date().toISOString();
    return clone(ver);
  }

  public async testSkillVersion(
    workspaceId: string,
    skillId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<SkillVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills/${skillId}/versions/${versionId}/test`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('skill.manage', route);
    const ver = (this.skillVersionsBySkill[skillId] ?? []).find((v) => v.id === versionId);
    if (!ver) {
      throw makeProblem(404, 'NOT_FOUND', 'Skill version not found', 'No matching skill version exists.', route);
    }
    this.assertNotStale(ver.revision, opts, route);
    ver.test_status = 'passed';
    ver.test_cases_passed = ver.test_cases_total;
    ver.revision = nextSeq(ver.revision);
    return clone(ver);
  }

  public async approveSkillVersion(
    workspaceId: string,
    skillId: string,
    versionId: string,
    payload: { digest: string },
    opts?: RequestOptions,
  ): Promise<SkillVersion> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/skills/${skillId}/versions/${versionId}/approve`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('skill.manage', route);
    const skill = (this.skillsByWs[workspaceId] ?? []).find((s) => s.id === skillId);
    const ver = (this.skillVersionsBySkill[skillId] ?? []).find((v) => v.id === versionId);
    if (!skill || !ver) {
      throw makeProblem(404, 'NOT_FOUND', 'Skill version not found', 'No matching skill version exists.', route);
    }
    this.assertNotStale(ver.revision, opts, route);

    if (ver.test_status !== 'passed') {
      throw makeProblem(
        409,
        'SKILL_UNTESTED',
        'Synthetic read-only test required before approval',
        'Run read-only verification tests on this skill version before approving it.',
        route,
      );
    }
    if (payload.digest !== ver.digest) {
      throw makeProblem(
        409,
        'DIGEST_MISMATCH',
        'Skill digest mismatch',
        'The skill rule digest changed before approval. Refresh and re-test.',
        route,
      );
    }

    const now = new Date().toISOString();
    ver.status = 'approved';
    ver.approved_by = PREVIEW_PERSONAS[this.persona].name;
    ver.approved_at = now;
    ver.revision = nextSeq(ver.revision);

    skill.status = 'approved';
    skill.subtitle = `v${ver.version} · reviewer approved`;
    skill.revision = nextSeq(skill.revision);
    skill.updated_at = now;
    return clone(ver);
  }

  public async listConsents(workspaceId: string, opts?: RequestOptions): Promise<ConsentRecord[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/consents`;
    this.assertWorkspaceAccess(workspaceId, route);
    return clone(this.consentsByWs[workspaceId] ?? []);
  }

  public async listDiscoveryCandidates(
    workspaceId: string,
    opts?: RequestOptions,
  ): Promise<Page<DiscoveryCandidate>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/discovery/candidates`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('discovery.manage', route);
    const consent = (this.consentsByWs[workspaceId] ?? []).find((c) => c.kind === 'discovery');
    if (!consent?.granted) {
      return { items: [], next_cursor: null, has_more: false };
    }
    return { items: clone(this.candidatesByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async decideDiscoveryCandidate(
    workspaceId: string,
    candidateId: string,
    payload: { decision: 'accept' | 'dismiss'; name?: string },
    opts?: RequestOptions,
  ): Promise<{ candidate: DiscoveryCandidate; workflow?: Workflow }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/discovery/candidates/${candidateId}/decision`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('discovery.manage', route);

    const cand = (this.candidatesByWs[workspaceId] ?? []).find((c) => c.id === candidateId);
    if (!cand) {
      throw makeProblem(404, 'NOT_FOUND', 'Candidate not found', 'No discovery candidate matched.', route);
    }
    this.assertNotStale(cand.revision, opts, route);

    const now = new Date().toISOString();
    if (payload.decision === 'dismiss') {
      cand.status = 'dismissed';
      cand.revision = nextSeq(cand.revision);
      cand.updated_at = now;
      return { candidate: clone(cand) };
    }

    // Accept creates a safe draft workflow only (never auto-publishes or executes)
    const wfId = makeUuid(++this.idCounter);
    const verId = makeUuid(++this.idCounter);
    const nodes: WorkflowNode[] = cand.proposed_steps.map((step, idx) => ({
      key: `disc_step_${idx + 1}`,
      kind: idx === 0 ? 'navigate' : idx === cand.proposed_steps.length - 1 ? 'verify' : 'extract',
      title: step,
      subtitle: cand.site_origin,
      depends_on: idx === 0 ? [] : [`disc_step_${idx}`],
      site_origin: cand.site_origin,
      max_items: idx === 1 ? 500 : null,
      fields: ['enquiry_id', 'status'],
      condition_expr: null,
      wait_seconds: null,
      output_format: null,
      risk: 'read',
    }));
    const wf: Workflow = {
      id: wfId,
      workspace_id: workspaceId,
      name: payload.name?.trim() || `${cand.title} (draft)`,
      description: `Accepted from opt-in discovery candidate (${cand.rationale}). Safe draft only.`,
      status: 'draft',
      site_origin: cand.site_origin,
      latest_version_id: verId,
      latest_version_number: 1,
      published_version_number: null,
      risk: 'read',
      step_count: nodes.length,
      revision: '1',
      created_at: now,
      updated_at: now,
    };
    const ver: WorkflowVersion = {
      id: verId,
      workflow_id: wfId,
      version: 1,
      status: 'draft',
      digest: null,
      published_at: null,
      revision: '1',
      nodes,
      input_fields: [],
      output_fields: ['enquiry_id', 'status'],
      validation: this.validateDagNodes(nodes),
      updated_at: now,
    };
    this.workflowsByWs[workspaceId] = [wf, ...(this.workflowsByWs[workspaceId] ?? [])];
    this.workflowVersionsByWf[wfId] = [ver];

    cand.status = 'accepted';
    cand.workflow_id = wfId;
    cand.revision = nextSeq(cand.revision);
    cand.updated_at = now;
    return { candidate: clone(cand), workflow: clone(wf) };
  }

  public async requestDeletion(
    workspaceId: string,
    payload: { resource_kind: string; reason: string },
    opts?: RequestOptions,
  ): Promise<DeletionJob> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/deletions`;
    this.assertWorkspaceAccess(workspaceId, route);
    let removed = 0;
    if (payload.resource_kind === 'discovery_signals') {
      removed = (this.candidatesByWs[workspaceId] ?? []).length;
      this.candidatesByWs[workspaceId] = [];
    }
    const job: DeletionJob = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      resource_kind: payload.resource_kind,
      state: 'completed',
      removed_count: removed,
      reason: payload.reason,
      created_at: new Date().toISOString(),
    };
    this.getM5(workspaceId).deletions.unshift(job);
    this.appendAuditEvent(
      workspaceId,
      'deletion.completed',
      payload.resource_kind,
      job.id,
      'recorded',
      'USER_REQUESTED_ERASURE',
      `Erased ${removed} records for ${payload.resource_kind} (${payload.reason}).`,
    );
    return clone(job);
  }

  public async listCorrections(workspaceId: string, opts?: RequestOptions): Promise<Page<CorrectionRecord>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/corrections`;
    this.assertWorkspaceAccess(workspaceId, route);
    const profile = PREVIEW_PERSONAS[this.persona];
    if (
      !hasCapability(profile.capabilities, 'correction.create') &&
      !hasCapability(profile.capabilities, 'correction.read')
    ) {
      throw makeProblem(
        403,
        'SCOPE_DENIED',
        'Permission required',
        `Your active preview role (${profile.roleSummary}) cannot inspect scoped corrections.`,
        route,
      );
    }
    return { items: clone(this.correctionsByWs[workspaceId] ?? []), next_cursor: null, has_more: false };
  }

  public async createCorrection(
    workspaceId: string,
    payload: CreateCorrectionPayload,
    opts?: RequestOptions,
  ): Promise<CorrectionRecord> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/corrections`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('correction.create', route);

    if (payload.persistence === 'reusable_rule') {
      const consent = (this.consentsByWs[workspaceId] ?? []).find((c) => c.kind === 'correction_learning');
      if (!consent?.granted) {
        throw makeProblem(
          403,
          'CONSENT_REQUIRED',
          'Correction learning consent required',
          'Enable scoped rule learning consent before proposing reusable corrections.',
          route,
        );
      }
    }

    const run = (this.runsByWs[workspaceId] ?? []).find((r) => r.id === payload.run_id);
    const runCode = run ? `R-${run.id.slice(-4)}` : 'R-2408';
    const rec: CorrectionRecord = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      run_id: payload.run_id,
      run_code: runCode,
      incorrect_mapping: payload.incorrect_mapping.trim(),
      correct_mapping: payload.correct_mapping.trim(),
      persistence: payload.persistence,
      scope_label: payload.scope_label.trim(),
      site_origin: payload.site_origin?.trim() || 'invoices.example.test',
      status: payload.persistence === 'one_time_fix' ? 'accepted' : 'proposed',
      linked_skill_id: null,
      created_at: new Date().toISOString(),
      revision: '1',
    };
    this.correctionsByWs[workspaceId] = [rec, ...(this.correctionsByWs[workspaceId] ?? [])];
    return clone(rec);
  }

  public async updateCorrection(
    workspaceId: string,
    correctionId: string,
    payload: { status: 'accepted' | 'rejected' | 'withdrawn' },
    opts?: RequestOptions,
  ): Promise<CorrectionRecord> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/corrections/${correctionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const profile = PREVIEW_PERSONAS[this.persona];
    if (
      !hasCapability(profile.capabilities, 'correction.create') &&
      !hasCapability(profile.capabilities, 'skill.manage')
    ) {
      throw makeProblem(
        403,
        'SCOPE_DENIED',
        'Permission required',
        `Your active preview role (${profile.roleSummary}) cannot update corrections.`,
        route,
      );
    }
    const rec = (this.correctionsByWs[workspaceId] ?? []).find((c) => c.id === correctionId);
    if (!rec) {
      throw makeProblem(404, 'NOT_FOUND', 'Correction not found', 'No matching correction record exists.', route);
    }
    this.assertNotStale(rec.revision, opts, route);
    rec.status = payload.status;
    rec.revision = nextSeq(rec.revision);
    return clone(rec);
  }

  // --- Milestone 5: Profile, Analytics, Notifications, Settings, Governance & Companion (AN01–X05) ---

  public async updateMe(payload: UpdateMePayload, opts?: RequestOptions): Promise<User> {
    await this.delay(opts?.signal);
    const route = '/api/v1/auth/me';
    this.checkGlobalGuards(route, true);
    if (payload.name !== undefined && payload.name.trim().length < 2) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Invalid display name',
        'Display name must be at least 2 characters.',
        route,
      );
    }
    const existing = this.userOverrides[this.persona] ?? {};
    this.userOverrides[this.persona] = {
      ...existing,
      ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
      ...(payload.locale !== undefined ? { locale: payload.locale } : {}),
      ...(payload.timezone !== undefined ? { timezone: payload.timezone } : {}),
    };
    return this.currentUser();
  }

  public async listUsage(
    workspaceId: string,
    params?: { from?: string; to?: string; metric?: string },
    opts?: RequestOptions,
  ): Promise<Page<UsageRecord>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/usage`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('roi.read', route);
    let items = this.getM5(workspaceId).usage;
    if (params?.metric) {
      items = items.filter((u) => u.metric === params.metric);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async listRoiBaselines(
    workspaceId: string,
    params?: { workflow_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<RoiBaseline>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roi/baselines`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('roi.read', route);
    let items = this.getM5(workspaceId).baselines;
    if (params?.workflow_id) {
      items = items.filter((b) => b.workflow_id === params.workflow_id);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async createRoiBaseline(
    workspaceId: string,
    payload: CreateRoiBaselinePayload,
    opts?: RequestOptions,
  ): Promise<RoiBaseline> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roi/baselines`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('roi.write', route);

    const cached = this.checkIdempotency<RoiBaseline>(route, payload, opts);
    if (cached) return cached;

    const mins = Number.parseFloat(payload.manual_minutes);
    if (!payload.name.trim() || !Number.isFinite(mins) || mins <= 0) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Invalid baseline parameters',
        'Provide a baseline name and a positive manual duration in minutes.',
        route,
      );
    }
    if (payload.hourly_rate && (!payload.currency || payload.currency.trim().length < 3)) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Currency required with hourly rate',
        'Specify a 3-letter ISO currency code (e.g. INR, USD) when setting an hourly rate.',
        route,
      );
    }

    const wf = payload.workflow_id
      ? (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === payload.workflow_id) ?? null
      : null;

    const baseline: RoiBaseline = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      workflow_id: payload.workflow_id ?? null,
      workflow_name: wf?.name ?? null,
      name: payload.name.trim(),
      manual_minutes: mins.toFixed(2),
      hourly_rate: payload.hourly_rate ? Number.parseFloat(payload.hourly_rate).toFixed(2) : null,
      currency: payload.currency ? payload.currency.trim().toUpperCase() : null,
      source: payload.source.trim() || 'User-entered manual baseline',
      effective_at: payload.effective_at || new Date().toISOString(),
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    this.getM5(workspaceId).baselines.unshift(baseline);
    this.storeIdempotency(route, payload, baseline, opts);
    this.appendAuditEvent(
      workspaceId,
      'roi_baseline.created',
      'roi_baseline',
      baseline.id,
      'recorded',
      null,
      `Created manual ROI baseline "${baseline.name}" (${baseline.manual_minutes} min).`,
    );
    return clone(baseline);
  }

  public async updateRoiBaseline(
    workspaceId: string,
    baselineId: string,
    payload: UpdateRoiBaselinePayload,
    opts?: RequestOptions,
  ): Promise<RoiBaseline> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roi/baselines/${baselineId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('roi.write', route);

    const m5 = this.getM5(workspaceId);
    const item = m5.baselines.find((b) => b.id === baselineId);
    if (!item) {
      throw makeProblem(404, 'NOT_FOUND', 'Baseline not found', 'No matching ROI baseline exists.', route);
    }
    this.assertNotStale(item.revision, opts, route);

    if (payload.manual_minutes !== undefined) {
      const mins = Number.parseFloat(payload.manual_minutes);
      if (!Number.isFinite(mins) || mins <= 0) {
        throw makeProblem(422, 'VALIDATION_FAILED', 'Invalid manual minutes', 'Manual duration must be greater than zero.', route);
      }
      item.manual_minutes = mins.toFixed(2);
    }
    if (payload.hourly_rate !== undefined) {
      item.hourly_rate = payload.hourly_rate ? Number.parseFloat(payload.hourly_rate).toFixed(2) : null;
    }
    if (payload.currency !== undefined) {
      item.currency = payload.currency ? payload.currency.trim().toUpperCase() : null;
    }
    if (payload.source !== undefined) {
      item.source = payload.source.trim();
    }
    if (payload.effective_at !== undefined) {
      item.effective_at = payload.effective_at;
    }
    item.revision = nextSeq(item.revision);
    item.updated_at = new Date().toISOString();
    return clone(item);
  }

  public async exportRoiSummary(
    workspaceId: string,
    payload: { from?: string; to?: string; workflow_id?: string; format: ReportFormat },
    opts?: RequestOptions,
  ): Promise<RoiExportResult> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roi/export`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('roi.read', route);
    const summary = await this.getRoiSummary(workspaceId, { from: payload.from, to: payload.to }, opts);
    const ext = payload.format;
    const filename = `z-operator-roi-summary.${ext}`;
    const preview =
      payload.format === 'json'
        ? JSON.stringify(
            {
              disclosure: 'Gross estimated labour value only. Costs not provided; no net profit claim.',
              summary,
            },
            null,
            2,
          )
        : `metric,value,note\ncomparable_runs,${summary.completed},Verified completed subset\nmanual_baseline_minutes,${summary.manual_baseline_minutes ?? 'null'},User-entered baseline\nhuman_intervention_minutes,${summary.human_intervention_minutes ?? 'null'},Measured intervention\nestimated_time_saved_minutes,${summary.time_saved_minutes ?? 'null'},Manual minus human time\nestimated_gross_labor_value,${summary.estimated_labor_value ?? 'null'},Gross estimate only (costs excluded)\n`;

    return {
      artifact_id: makeUuid(++this.idCounter),
      filename,
      format: payload.format,
      sha256: SAMPLE_PLAN_DIGEST_V2,
      generated_at: new Date().toISOString(),
      content_preview: preview,
    };
  }

  public async markNotificationRead(
    workspaceId: string,
    notificationId: string,
    opts?: RequestOptions,
  ): Promise<Notification> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/notifications/${notificationId}/read`;
    this.assertWorkspaceAccess(workspaceId, route);
    const items = this.notificationsByWs[workspaceId] ?? [];
    const target = items.find((n) => n.id === notificationId);
    if (!target) {
      throw makeProblem(404, 'NOT_FOUND', 'Notification not found', 'No matching notification exists.', route);
    }
    if (!target.read_at) {
      target.read_at = new Date().toISOString();
    }
    return clone(target);
  }

  public async markAllNotificationsRead(
    workspaceId: string,
    payload: { through: string },
    opts?: RequestOptions,
  ): Promise<{ updated: number }> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/notifications/read-all`;
    this.assertWorkspaceAccess(workspaceId, route);
    const throughMs = Date.parse(payload.through || new Date().toISOString());
    const now = new Date().toISOString();
    let updated = 0;
    for (const item of this.notificationsByWs[workspaceId] ?? []) {
      const createdMs = Date.parse(item.created_at);
      if (!item.read_at && (Number.isNaN(throughMs) || createdMs <= throughMs)) {
        item.read_at = now;
        updated += 1;
      }
    }
    return { updated };
  }

  public async listNotificationPreferences(
    workspaceId: string,
    opts?: RequestOptions,
  ): Promise<NotificationPreference[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/notification-preferences`;
    this.assertWorkspaceAccess(workspaceId, route);
    return clone(this.getM5(workspaceId).notificationPrefs);
  }

  public async updateNotificationPreference(
    workspaceId: string,
    channel: 'in_app' | 'email' | 'webhook',
    payload: { enabled: boolean; config: { frequency: 'instant' | 'digest'; target_label?: string } },
    opts?: RequestOptions,
  ): Promise<NotificationPreference> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/notification-preferences/${channel}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const prefs = this.getM5(workspaceId).notificationPrefs;
    const pref = prefs.find((p) => p.channel === channel);
    if (!pref) {
      throw makeProblem(404, 'NOT_FOUND', 'Notification channel not found', `Unknown channel ${channel}.`, route);
    }
    this.assertNotStale(pref.revision, opts, route);
    if (payload.enabled && !pref.available) {
      throw makeProblem(
        403,
        'CHANNEL_UNAVAILABLE',
        'External delivery channel unavailable',
        pref.availability_note,
        route,
      );
    }
    pref.enabled = payload.enabled;
    pref.config = { ...pref.config, ...payload.config };
    pref.revision = nextSeq(pref.revision);
    return clone(pref);
  }

  public async getModelPreferences(
    workspaceId: string,
    params?: { scope?: 'member' | 'workspace' },
    opts?: RequestOptions,
  ): Promise<ModelPreference> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/models/preferences`;
    this.assertWorkspaceAccess(workspaceId, route);
    const pref = clone(this.getM5(workspaceId).modelPreference);
    if (params?.scope) {
      pref.scope = params.scope;
    }
    return pref;
  }

  public async updateModelPreferences(
    workspaceId: string,
    payload: UpdateModelPreferencePayload,
    opts?: RequestOptions,
  ): Promise<ModelPreference> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/models/preferences`;
    this.assertWorkspaceAccess(workspaceId, route);
    if (payload.scope === 'workspace') {
      this.assertCapability('provider.manage', route);
    }
    const m5 = this.getM5(workspaceId);
    this.assertNotStale(m5.modelPreference.revision, opts, route);

    if (payload.preference === 'explicit_model' && !payload.model_id) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Explicit model required',
        'Select an eligible configured model when using explicit model routing.',
        route,
      );
    }

    m5.modelPreference = {
      scope: payload.scope,
      preference: payload.preference,
      model_id: payload.model_id ?? null,
      inference_mode: payload.inference_mode,
      allowed_providers: [...payload.allowed_providers],
      free_only: true,
      revision: nextSeq(m5.modelPreference.revision),
      updated_at: new Date().toISOString(),
    };
    this.appendAuditEvent(
      workspaceId,
      'model_preference.updated',
      'model_preference',
      null,
      'allowed',
      null,
      `Updated ${payload.scope} model routing preference to ${payload.preference} (free-only enforced).`,
    );
    return clone(m5.modelPreference);
  }

  public async listProviders(workspaceId: string, opts?: RequestOptions): Promise<Page<ProviderConnection>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/providers`;
    this.assertWorkspaceAccess(workspaceId, route);
    return { items: clone(this.getM5(workspaceId).providers), next_cursor: null, has_more: false };
  }

  public async updateProvider(
    workspaceId: string,
    provider: string,
    payload: UpdateProviderPayload,
    opts?: RequestOptions,
  ): Promise<ProviderConnection> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/providers/${provider}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('provider.manage', route);
    const list = this.getM5(workspaceId).providers;
    const item = list.find((p) => p.provider === provider);
    if (!item) {
      throw makeProblem(404, 'NOT_FOUND', 'Provider not found', `Unknown provider ${provider}.`, route);
    }
    this.assertNotStale(item.revision, opts, route);
    item.enabled = payload.enabled;
    item.allowed_classes = [...payload.allowed_classes];
    if (item.locality === 'cloud' && this.getM5(workspaceId).settings.cloud_egress_default === 'denied') {
      item.verification_status = 'policy_blocked';
    } else if (!payload.enabled) {
      item.verification_status = 'policy_blocked';
    }
    item.revision = nextSeq(item.revision);
    this.appendAuditEvent(
      workspaceId,
      'provider.updated',
      'provider',
      null,
      'allowed',
      null,
      `${payload.enabled ? 'Enabled' : 'Disabled'} provider ${item.label}.`,
    );
    return clone(item);
  }

  public async verifyProvider(
    workspaceId: string,
    provider: string,
    opts?: RequestOptions,
  ): Promise<ProviderConnection> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/providers/${provider}/verify`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('provider.manage', route);
    const m5 = this.getM5(workspaceId);
    const item = m5.providers.find((p) => p.provider === provider);
    if (!item) {
      throw makeProblem(404, 'NOT_FOUND', 'Provider not found', `Unknown provider ${provider}.`, route);
    }
    item.last_verified_at = new Date().toISOString();
    if (item.locality === 'cloud' && m5.settings.cloud_egress_default === 'denied') {
      item.verification_status = 'policy_blocked';
    } else {
      item.verification_status = 'ready';
    }
    item.revision = nextSeq(item.revision);
    return clone(item);
  }

  public async listCredentials(
    workspaceId: string,
    params?: { site_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<CredentialRef>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials`;
    this.assertWorkspaceAccess(workspaceId, route);
    let items = this.getM5(workspaceId).credentials;
    if (params?.site_id) {
      items = items.filter((c) => c.site_id === params.site_id);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async createCredential(
    workspaceId: string,
    payload: CreateCredentialPayload,
    opts?: RequestOptions,
  ): Promise<CredentialRef> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('vault.manage', route);

    const cached = this.checkIdempotency<CredentialRef>(route, payload, opts);
    if (cached) return cached;

    if (payload.alias.trim().length < 2) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Alias required', 'Enter an alias of at least 2 characters.', route);
    }
    const site = (this.sitesByWs[workspaceId] ?? []).find((s) => s.id === payload.site_id);
    if (!site) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Approved site required', 'Select an authorized workspace site.', route);
    }
    const ref: CredentialRef = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      site_id: site.id,
      site_origin: site.origin.replace(/^https?:\/\//, ''),
      alias: payload.alias.trim(),
      storage_mode: payload.storage_mode,
      storage_label: payload.storage_mode === 'local_keyring' ? 'Local' : 'Cloud',
      status: 'missing',
      grants_summary: 'Enrollment required out-of-band in local keyring before use',
      device_id: payload.device_id ?? FIXTURE_IDS.deviceCompanion,
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    const m5 = this.getM5(workspaceId);
    m5.credentials.unshift(ref);
    m5.credentialGrants[ref.id] = [];
    this.storeIdempotency(route, payload, ref, opts);
    this.appendAuditEvent(
      workspaceId,
      'credential.created',
      'credential',
      ref.id,
      'recorded',
      null,
      `Registered opaque credential reference "${ref.alias}" for ${ref.site_origin}.`,
    );
    return clone(ref);
  }

  public async updateCredential(
    workspaceId: string,
    credentialId: string,
    payload: { alias?: string },
    opts?: RequestOptions,
  ): Promise<CredentialRef> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials/${credentialId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('vault.manage', route);
    const ref = this.getM5(workspaceId).credentials.find((c) => c.id === credentialId);
    if (!ref) {
      throw makeProblem(404, 'NOT_FOUND', 'Credential not found', 'No matching credential reference exists.', route);
    }
    this.assertNotStale(ref.revision, opts, route);
    if (payload.alias !== undefined && payload.alias.trim().length >= 2) {
      ref.alias = payload.alias.trim();
    }
    ref.revision = nextSeq(ref.revision);
    ref.updated_at = new Date().toISOString();
    return clone(ref);
  }

  public async enrollCredential(
    workspaceId: string,
    credentialId: string,
    payload?: { device_id?: string },
    opts?: RequestOptions,
  ): Promise<CredentialRef> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials/${credentialId}/enroll`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('vault.manage', route);
    const ref = this.getM5(workspaceId).credentials.find((c) => c.id === credentialId);
    if (!ref) {
      throw makeProblem(404, 'NOT_FOUND', 'Credential not found', 'No matching credential reference exists.', route);
    }
    if (ref.storage_mode === 'cloud_vault') {
      throw makeProblem(
        403,
        'CLOUD_EGRESS_DENIED',
        'Cloud vault disabled in local-only mode',
        'Credentials do not synchronize between local and cloud under the active local-only policy.',
        route,
      );
    }
    ref.status = 'active';
    ref.device_id = payload?.device_id ?? ref.device_id ?? FIXTURE_IDS.deviceCompanion;
    ref.grants_summary = 'Operator · Read / extract · Local keyring verified';
    ref.revision = nextSeq(ref.revision);
    ref.updated_at = new Date().toISOString();
    this.appendAuditEvent(
      workspaceId,
      'credential.enrolled',
      'credential',
      ref.id,
      'allowed',
      'LOCAL_KEYRING_VERIFIED',
      `Completed out-of-band local keyring enrollment for "${ref.alias}".`,
    );
    return clone(ref);
  }

  public async revokeCredential(workspaceId: string, credentialId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials/${credentialId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('vault.manage', route);
    const m5 = this.getM5(workspaceId);
    const ref = m5.credentials.find((c) => c.id === credentialId);
    if (!ref) {
      throw makeProblem(404, 'NOT_FOUND', 'Credential not found', 'No matching credential reference exists.', route);
    }
    ref.status = 'revoked';
    ref.grants_summary = 'Revoked · future grants invalidated';
    ref.revision = nextSeq(ref.revision);
    ref.updated_at = new Date().toISOString();
    m5.credentialGrants[credentialId] = [];
    this.appendAuditEvent(
      workspaceId,
      'credential.revoked',
      'credential',
      ref.id,
      'revoked',
      'MANUAL_REVOCATION',
      `Revoked credential reference "${ref.alias}" and invalidated all active grants.`,
    );
  }

  public async listCredentialGrants(
    workspaceId: string,
    credentialId: string,
    opts?: RequestOptions,
  ): Promise<Page<CredentialGrant>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials/${credentialId}/grants`;
    this.assertWorkspaceAccess(workspaceId, route);
    const grants = this.getM5(workspaceId).credentialGrants[credentialId] ?? [];
    return { items: clone(grants), next_cursor: null, has_more: false };
  }

  public async createCredentialGrant(
    workspaceId: string,
    credentialId: string,
    payload: CreateCredentialGrantPayload,
    opts?: RequestOptions,
  ): Promise<CredentialGrant> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials/${credentialId}/grants`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('vault.manage', route);
    const m5 = this.getM5(workspaceId);
    const ref = m5.credentials.find((c) => c.id === credentialId);
    if (!ref) {
      throw makeProblem(404, 'NOT_FOUND', 'Credential not found', 'No matching credential reference exists.', route);
    }
    if (ref.status === 'revoked') {
      throw makeProblem(409, 'CREDENTIAL_REVOKED', 'Credential revoked', 'Cannot grant access to a revoked credential reference.', route);
    }
    const member = m5.members.find((m) => m.id === payload.member_id);
    if (!member) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Member required', 'Select an active workspace member.', route);
    }
    const grant: CredentialGrant = {
      id: makeUuid(++this.idCounter),
      credential_id: credentialId,
      member_id: member.id,
      member_name: member.name,
      member_role: member.role_label,
      allowed_ops: payload.allowed_ops.length > 0 ? payload.allowed_ops : ['navigate', 'read'],
      expires_at: payload.expires_at ?? null,
      created_at: new Date().toISOString(),
    };
    const existing = m5.credentialGrants[credentialId] ?? [];
    m5.credentialGrants[credentialId] = [grant, ...existing];
    return clone(grant);
  }

  public async revokeCredentialGrant(
    workspaceId: string,
    credentialId: string,
    grantId: string,
    opts?: RequestOptions,
  ): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/credentials/${credentialId}/grants/${grantId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('vault.manage', route);
    const m5 = this.getM5(workspaceId);
    const existing = m5.credentialGrants[credentialId] ?? [];
    m5.credentialGrants[credentialId] = existing.filter((g) => g.id !== grantId);
  }

  public async exchangeDevicePairing(
    workspaceId: string,
    pairingId: string,
    payload: { challenge: string; public_key: string; signature: string; client_nonce: string },
    opts?: RequestOptions,
  ): Promise<DeviceSession> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/device-pairings/${pairingId}/exchange`;
    this.assertWorkspaceAccess(workspaceId, route);
    const pairings = this.pairingsByWs[workspaceId] ?? [];
    const pairing = pairings.find((p) => p.id === pairingId);
    if (!pairing) {
      throw makeProblem(404, 'NOT_FOUND', 'Pairing not found', 'No matching device pairing challenge exists.', route);
    }
    if (pairing.status !== 'approved') {
      throw makeProblem(
        409,
        'PAIRING_NOT_APPROVED',
        'Pairing must be approved first',
        'Verify the local device fingerprint and approve the pairing challenge before token exchange.',
        route,
      );
    }
    if (pairing.challenge !== payload.challenge) {
      throw makeProblem(403, 'CHALLENGE_MISMATCH', 'Challenge mismatch', 'Signed challenge does not match active pairing.', route);
    }
    pairing.status = 'consumed';
    const devices = this.devicesByWs[workspaceId] ?? [];
    const device = devices.find((d) => d.id === pairing.device_id) ?? devices[0];
    return {
      device: clone(device),
      token_type: 'Bearer',
      expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
      scopes: ['runner.observe', 'runner.execute_approved', 'tab.authorized_only'],
    };
  }

  public async listMembers(
    workspaceId: string,
    params?: { status?: string },
    opts?: RequestOptions,
  ): Promise<Page<WorkspaceMember>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/members`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    let items = this.getM5(workspaceId).members;
    if (params?.status && params.status !== 'all') {
      items = items.filter((m) => m.status === params.status);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async createInvitation(
    workspaceId: string,
    payload: CreateInvitationPayload,
    opts?: RequestOptions,
  ): Promise<WorkspaceMember> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/invitations`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);

    const cached = this.checkIdempotency<WorkspaceMember>(route, payload, opts);
    if (cached) return cached;

    if (!payload.email.includes('@')) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Invalid email address', 'Enter a valid email address for the invitee.', route);
    }
    const m5 = this.getM5(workspaceId);
    const role = m5.roles.find((r) => r.id === payload.role_id);
    if (!role) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Role required', 'Select a valid workspace role.', route);
    }
    const member: WorkspaceMember = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      user_id: null,
      name: payload.email.split('@')[0],
      email: payload.email.trim().toLowerCase(),
      role_ids: [role.id],
      role_label: role.label,
      status: 'invited',
      is_owner: false,
      invitation_id: makeUuid(++this.idCounter),
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    m5.members.push(member);
    this.storeIdempotency(route, payload, member, opts);
    this.appendAuditEvent(
      workspaceId,
      'member.invited',
      'member',
      member.id,
      'recorded',
      null,
      `Invited ${member.email} with scoped role ${role.label}.`,
    );
    return clone(member);
  }

  public async deleteInvitation(workspaceId: string, invitationId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/invitations/${invitationId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    const m5 = this.getM5(workspaceId);
    const idx = m5.members.findIndex((m) => m.invitation_id === invitationId);
    if (idx === -1) {
      throw makeProblem(404, 'NOT_FOUND', 'Invitation not found', 'No matching pending invitation exists.', route);
    }
    const removed = m5.members[idx];
    m5.members.splice(idx, 1);
    this.appendAuditEvent(
      workspaceId,
      'invitation.cancelled',
      'invitation',
      invitationId,
      'revoked',
      null,
      `Cancelled pending workspace invitation for ${removed.email}.`,
    );
  }

  public async updateMember(
    workspaceId: string,
    memberId: string,
    payload: { status: 'active' | 'suspended' | 'revoked' },
    opts?: RequestOptions,
  ): Promise<WorkspaceMember> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/members/${memberId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    const m5 = this.getM5(workspaceId);
    const member = m5.members.find((m) => m.id === memberId);
    if (!member) {
      throw makeProblem(404, 'NOT_FOUND', 'Member not found', 'No matching workspace member exists.', route);
    }
    this.assertNotStale(member.revision, opts, route);

    if (member.is_owner && payload.status !== 'active') {
      const otherActiveOwners = m5.members.filter((m) => m.id !== member.id && m.is_owner && m.status === 'active');
      if (otherActiveOwners.length === 0) {
        throw makeProblem(
          409,
          'LAST_OWNER_PROTECTED',
          'Last active owner cannot be removed',
          'Assign another active workspace owner before suspending or revoking the last owner.',
          route,
        );
      }
    }

    member.status = payload.status;
    member.revision = nextSeq(member.revision);
    member.updated_at = new Date().toISOString();
    this.appendAuditEvent(
      workspaceId,
      'member.status_changed',
      'member',
      member.id,
      payload.status === 'revoked' ? 'revoked' : 'allowed',
      null,
      `Updated ${member.name} status to ${payload.status}.`,
    );
    return clone(member);
  }

  public async setMemberRoles(
    workspaceId: string,
    memberId: string,
    payload: { role_ids: string[] },
    opts?: RequestOptions,
  ): Promise<WorkspaceMember> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/members/${memberId}/roles`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    const m5 = this.getM5(workspaceId);
    const member = m5.members.find((m) => m.id === memberId);
    if (!member) {
      throw makeProblem(404, 'NOT_FOUND', 'Member not found', 'No matching workspace member exists.', route);
    }
    this.assertNotStale(member.revision, opts, route);

    const matchedRoles = m5.roles.filter((r) => payload.role_ids.includes(r.id));
    if (matchedRoles.length === 0) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'At least one role required', 'Select at least one valid role.', route);
    }
    const stillOwner = matchedRoles.some((r) => r.key === 'owner');
    if (member.is_owner && !stillOwner) {
      const otherActiveOwners = m5.members.filter((m) => m.id !== member.id && m.is_owner && m.status === 'active');
      if (otherActiveOwners.length === 0) {
        throw makeProblem(
          409,
          'LAST_OWNER_PROTECTED',
          'Last active owner role protected',
          'Cannot strip the Owner role from the sole active owner.',
          route,
        );
      }
    }

    member.role_ids = matchedRoles.map((r) => r.id);
    member.role_label = matchedRoles.map((r) => r.label).join(', ');
    member.is_owner = stillOwner;
    member.revision = nextSeq(member.revision);
    member.updated_at = new Date().toISOString();
    this.appendAuditEvent(
      workspaceId,
      'member.roles_updated',
      'member',
      member.id,
      'allowed',
      null,
      `Assigned roles [${member.role_label}] to ${member.name}.`,
    );
    return clone(member);
  }

  public async listRoles(workspaceId: string, opts?: RequestOptions): Promise<Page<RoleDefinition>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roles`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    return { items: clone(this.getM5(workspaceId).roles), next_cursor: null, has_more: false };
  }

  public async createRole(
    workspaceId: string,
    payload: CreateRolePayload,
    opts?: RequestOptions,
  ): Promise<RoleDefinition> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roles`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);

    const cached = this.checkIdempotency<RoleDefinition>(route, payload, opts);
    if (cached) return cached;

    if (payload.label.trim().length < 2 || payload.permissions.length === 0) {
      throw makeProblem(
        422,
        'VALIDATION_FAILED',
        'Role details incomplete',
        'Provide a role label and at least one explicit permission.',
        route,
      );
    }

    const m5 = this.getM5(workspaceId);
    const cleanKey = payload.key.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const role: RoleDefinition = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      key: cleanKey || `custom_${this.idCounter}`,
      label: payload.label.trim(),
      description: payload.description?.trim() || 'Custom scoped workspace role.',
      builtin: false,
      permissions: [...payload.permissions],
      revision: '1',
    };
    m5.roles.push(role);
    this.storeIdempotency(route, payload, role, opts);
    this.appendAuditEvent(
      workspaceId,
      'role.created',
      'role',
      role.id,
      'recorded',
      null,
      `Created custom role "${role.label}" with ${role.permissions.length} explicit capabilities.`,
    );
    return clone(role);
  }

  public async updateRole(
    workspaceId: string,
    roleId: string,
    payload: UpdateRolePayload,
    opts?: RequestOptions,
  ): Promise<RoleDefinition> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/roles/${roleId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    const role = this.getM5(workspaceId).roles.find((r) => r.id === roleId);
    if (!role) {
      throw makeProblem(404, 'NOT_FOUND', 'Role not found', 'No matching role exists.', route);
    }
    if (role.builtin) {
      throw makeProblem(
        403,
        'BUILTIN_ROLE_IMMUTABLE',
        'Built-in roles are immutable',
        'Built-in separation-of-duties roles cannot be modified. Create a custom role instead.',
        route,
      );
    }
    this.assertNotStale(role.revision, opts, route);
    if (payload.label !== undefined) role.label = payload.label.trim();
    if (payload.description !== undefined) role.description = payload.description.trim();
    if (payload.permissions !== undefined) role.permissions = [...payload.permissions];
    role.revision = nextSeq(role.revision);
    return clone(role);
  }

  public async listResourceGrants(
    workspaceId: string,
    params?: { member_id?: string; resource_kind?: string },
    opts?: RequestOptions,
  ): Promise<Page<ResourceGrant>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/resource-grants`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    let items = this.getM5(workspaceId).resourceGrants;
    if (params?.member_id) items = items.filter((g) => g.member_id === params.member_id);
    if (params?.resource_kind) items = items.filter((g) => g.resource_kind === params.resource_kind);
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async createResourceGrant(
    workspaceId: string,
    payload: CreateResourceGrantPayload,
    opts?: RequestOptions,
  ): Promise<ResourceGrant> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/resource-grants`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);

    const m5 = this.getM5(workspaceId);
    const member = m5.members.find((m) => m.id === payload.member_id);
    if (!member) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Member required', 'Select a valid member.', route);
    }
    let resourceLabel = payload.resource_id;
    if (payload.resource_kind === 'site') {
      const site = (this.sitesByWs[workspaceId] ?? []).find((s) => s.id === payload.resource_id);
      if (site) resourceLabel = site.origin.replace(/^https?:\/\//, '');
    } else if (payload.resource_kind === 'workflow') {
      const wf = (this.workflowsByWs[workspaceId] ?? []).find((w) => w.id === payload.resource_id);
      if (wf) resourceLabel = wf.name;
    }

    const grant: ResourceGrant = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      member_id: member.id,
      member_name: member.name,
      resource_kind: payload.resource_kind,
      resource_id: payload.resource_id,
      resource_label: resourceLabel,
      capability: payload.capability.trim() || 'read',
      expires_at: payload.expires_at ?? null,
      created_at: new Date().toISOString(),
    };
    m5.resourceGrants.unshift(grant);
    return clone(grant);
  }

  public async deleteResourceGrant(workspaceId: string, grantId: string, opts?: RequestOptions): Promise<void> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/resource-grants/${grantId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('members.manage', route);
    const m5 = this.getM5(workspaceId);
    m5.resourceGrants = m5.resourceGrants.filter((g) => g.id !== grantId);
  }

  public async createSite(workspaceId: string, payload: CreateSitePayload, opts?: RequestOptions): Promise<Site> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sites`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('policy.manage', route);

    const cached = this.checkIdempotency<Site>(route, payload, opts);
    if (cached) return cached;

    const cleanOrigin = payload.origin.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!cleanOrigin || !cleanOrigin.includes('.')) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Invalid site origin', 'Enter a valid domain origin such as portal.example.test.', route);
    }

    const now = new Date().toISOString();
    const validCaps: ActionKind[] = (
      payload.capabilities.length > 0 ? payload.capabilities : ['navigate', 'read', 'extract']
    ).filter((c): c is ActionKind =>
      ['navigate', 'observe', 'scroll', 'click', 'type', 'select', 'read', 'extract', 'wait', 'screenshot', 'download', 'auth_handoff', 'submit', 'checkpoint'].includes(c),
    );
    const site: Site = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      created_at: now,
      updated_at: now,
      revision: '1',
      origin: `https://${cleanOrigin}`,
      label: payload.label.trim() || cleanOrigin,
      capabilities: validCaps.length > 0 ? validCaps : ['navigate', 'read'],
      restrictions: {
        max_pages: 10,
        allow_frames: false,
        allowed_paths: payload.restrictions?.allowed_paths ?? ['/'],
      },
      enabled: true,
    };
    this.sitesByWs[workspaceId] = [site, ...(this.sitesByWs[workspaceId] ?? [])];
    this.storeIdempotency(route, payload, site, opts);
    this.appendAuditEvent(
      workspaceId,
      'site.added',
      'site',
      site.id,
      'allowed',
      null,
      `Added approved site origin ${cleanOrigin} with scoped capabilities.`,
    );
    return clone(site);
  }

  public async updateSite(
    workspaceId: string,
    siteId: string,
    payload: UpdateSitePayload,
    opts?: RequestOptions,
  ): Promise<Site> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sites/${siteId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('policy.manage', route);
    const site = (this.sitesByWs[workspaceId] ?? []).find((s) => s.id === siteId);
    if (!site) {
      throw makeProblem(404, 'NOT_FOUND', 'Site not found', 'No matching approved site exists.', route);
    }
    this.assertNotStale(site.revision, opts, route);
    if (payload.label !== undefined) site.label = payload.label.trim();
    if (payload.enabled !== undefined) site.enabled = payload.enabled;
    if (payload.capabilities !== undefined) {
      const filtered = payload.capabilities.filter((c): c is ActionKind =>
        ['navigate', 'observe', 'scroll', 'click', 'type', 'select', 'read', 'extract', 'wait', 'screenshot', 'download', 'auth_handoff', 'submit', 'checkpoint'].includes(c),
      );
      if (filtered.length > 0) site.capabilities = filtered;
    }
    site.revision = nextSeq(site.revision);
    site.updated_at = new Date().toISOString();
    return clone(site);
  }

  public async listPolicies(workspaceId: string, opts?: RequestOptions): Promise<Page<PolicySnapshot>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/policies`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('policy.manage', route);
    return { items: clone(this.getM5(workspaceId).policies), next_cursor: null, has_more: false };
  }

  public async createPolicy(
    workspaceId: string,
    payload: CreatePolicyPayload,
    opts?: RequestOptions,
  ): Promise<PolicySnapshot> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/policies`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('policy.manage', route);

    const m5 = this.getM5(workspaceId);
    const active = m5.policies.find((p) => p.active);
    if (active && payload.expected_policy_id !== active.id) {
      throw makeProblem(
        409,
        'STALE_REVISION',
        'Active policy changed',
        'A newer immutable policy snapshot is already active. Refresh and review before publishing.',
        route,
      );
    }
    const nextVersion = (active?.version ?? 0) + 1;
    for (const p of m5.policies) p.active = false;
    const snap: PolicySnapshot = {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      version: nextVersion,
      active: true,
      sensitive_write_rule: payload.sensitive_write_rule.trim(),
      site_scope_rule: payload.site_scope_rule.trim(),
      retention_rule: payload.retention_rule.trim(),
      cloud_egress_rule: payload.cloud_egress_rule.trim(),
      separate_approver_required: payload.separate_approver_required,
      created_by: this.currentUser().name,
      created_at: new Date().toISOString(),
    };
    m5.policies.unshift(snap);
    this.appendAuditEvent(
      workspaceId,
      'policy.published',
      'policy',
      snap.id,
      'recorded',
      null,
      `Published immutable policy snapshot v${snap.version}.`,
    );
    return clone(snap);
  }

  public async getWorkspaceSettings(workspaceId: string, opts?: RequestOptions): Promise<WorkspaceSettings> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/settings`;
    this.assertWorkspaceAccess(workspaceId, route);
    return clone(this.getM5(workspaceId).settings);
  }

  public async updateWorkspaceSettings(
    workspaceId: string,
    payload: UpdateWorkspaceSettingsPayload,
    opts?: RequestOptions,
  ): Promise<WorkspaceSettings> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/settings`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('policy.manage', route);
    if (payload.free_only === false) {
      throw makeProblem(
        403,
        'FREE_ONLY_IMMUTABLE',
        'Free-only mode is immutable',
        'Paid upgrades and automatic paid fallback cannot be enabled in the free-only pilot.',
        route,
      );
    }
    const m5 = this.getM5(workspaceId);
    this.assertNotStale(m5.settings.revision, opts, route);
    m5.settings = {
      ...m5.settings,
      privacy_default: payload.privacy_default ?? m5.settings.privacy_default,
      retention_days: payload.retention_days ?? m5.settings.retention_days,
      timezone: payload.timezone ?? m5.settings.timezone,
      max_runs_per_day: payload.max_runs_per_day ?? m5.settings.max_runs_per_day,
      cloud_egress_default: payload.cloud_egress_default ?? m5.settings.cloud_egress_default,
      free_only: true,
      revision: nextSeq(m5.settings.revision),
      updated_at: new Date().toISOString(),
    };
    this.appendAuditEvent(
      workspaceId,
      'workspace_settings.updated',
      'workspace_settings',
      workspaceId,
      'allowed',
      null,
      `Updated workspace retention (${m5.settings.retention_days}d) and privacy default (${m5.settings.privacy_default}).`,
    );
    return clone(m5.settings);
  }

  public async listDeletions(workspaceId: string, opts?: RequestOptions): Promise<DeletionJob[]> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/deletions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('retention.manage', route);
    return clone(this.getM5(workspaceId).deletions);
  }

  public async getDeletion(workspaceId: string, deletionId: string, opts?: RequestOptions): Promise<DeletionJob> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/deletions/${deletionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('retention.manage', route);
    const job = this.getM5(workspaceId).deletions.find((d) => d.id === deletionId);
    if (!job) {
      throw makeProblem(404, 'NOT_FOUND', 'Deletion job not found', 'No matching erasure job exists.', route);
    }
    return clone(job);
  }

  public async listAuditEvents(
    workspaceId: string,
    params?: { resource_kind?: string; from?: string; to?: string },
    opts?: RequestOptions,
  ): Promise<Page<AuditEvent>> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/audit-events`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('audit.read', route);
    let items = this.getM5(workspaceId).auditEvents;
    if (params?.resource_kind && params.resource_kind !== 'all') {
      items = items.filter((e) => e.resource_kind === params.resource_kind);
    }
    return { items: clone(items), next_cursor: null, has_more: false };
  }

  public async getAuthSession(opts?: RequestOptions): Promise<Session> {
    await this.delay(opts?.signal);
    const route = '/api/v1/auth/session';
    if (!this.authenticated) {
      throw makeProblem(401, 'SESSION_EXPIRED', 'Session expired', 'Sign in to restore your session.', route);
    }
    const me = await this.getMe(opts);
    const wsPage = await this.listWorkspaces({ limit: 50 }, opts);
    return {
      user: me,
      csrf_token: 'fixture-csrf-token-bootstrap',
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      workspaces: wsPage.items,
    };
  }

  public async getWorkspaceMembership(
    workspaceId: string,
    opts?: RequestOptions,
  ): Promise<WorkspaceMembership> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/me`;
    this.assertWorkspaceAccess(workspaceId, route);
    const profile = PREVIEW_PERSONAS[this.persona];
    const m5 = this.getM5(workspaceId);
    const activeRoles = m5.roles
      .filter((r) => profile.roles.includes(r.key as never))
      .map((r) => ({ id: r.id, key: r.key, label: r.label, builtin: r.builtin }));
    return {
      member_id: FIXTURE_IDS.userOperator,
      workspace_id: workspaceId,
      user_id: FIXTURE_IDS.userOperator,
      status: 'active',
      roles:
        activeRoles.length > 0
          ? activeRoles
          : [{ id: makeUuid(9001), key: this.persona, label: profile.label, builtin: true }],
      capabilities: [...profile.capabilities],
      separate_approver_required: true,
      policy_id: FIXTURE_IDS.policyV4,
      revision: '1',
    };
  }

  // --- Document 05 Hardening & Alignment Endpoints (Fixture Implementations) ---

  public async updateWorkspace(
    workspaceId: string,
    payload: { name?: string },
    opts?: RequestOptions,
  ): Promise<Workspace> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('workspace.manage', route);
    const ws = this.workspaces.find((w) => w.id === workspaceId);
    if (!ws) {
      throw makeProblem(404, 'NOT_FOUND', 'Workspace not found', 'Workspace does not exist.', route);
    }
    this.assertNotStale(ws.revision, opts, route);
    if (payload.name?.trim()) {
      ws.name = payload.name.trim();
    }
    ws.revision = nextSeq(ws.revision);
    return clone(ws);
  }

  public async acceptInvitation(token: string, opts?: RequestOptions): Promise<WorkspaceMember> {
    await this.delay(opts?.signal);
    const route = '/api/v1/invitations/accept';
    if (!this.authenticated) {
      throw makeProblem(401, 'SESSION_EXPIRED', 'Authentication required', 'Sign in to accept an invitation.', route);
    }
    if (!token.trim()) {
      throw makeProblem(422, 'VALIDATION_FAILED', 'Invitation token required', 'Provide a valid invitation token.', route);
    }
    const wsId = this.workspaces[0]?.id ?? FIXTURE_IDS.workspaceNorthstar;
    const member: WorkspaceMember = {
      id: makeUuid(++this.idCounter),
      workspace_id: wsId,
      user_id: FIXTURE_IDS.userOperator,
      name: 'Accepted member',
      email: 'invited@example.test',
      role_ids: [this.getM5(wsId).roles[0]?.id ?? makeUuid(++this.idCounter)],
      role_label: 'Operator',
      status: 'active',
      is_owner: false,
      invitation_id: null,
      revision: '1',
      updated_at: new Date().toISOString(),
    };
    return clone(member);
  }

  public async listModelCatalog(
    params?: { capability?: string; provider?: string },
    opts?: RequestOptions,
  ): Promise<Page<Model>> {
    await this.delay(opts?.signal);
    const route = '/api/v1/models/catalog';
    if (!this.authenticated) {
      throw makeProblem(401, 'SESSION_EXPIRED', 'Authentication required', 'Sign in to view the model catalog.', route);
    }
    let items = clone(this.models);
    if (params?.capability) {
      items = items.filter((m) => m.capabilities.includes(params.capability!));
    }
    if (params?.provider) {
      items = items.filter((m) => m.provider === params.provider);
    }
    return { items, next_cursor: null, has_more: false };
  }

  public async getOperation(
    workspaceId: string,
    operationId: string,
    opts?: RequestOptions,
  ): Promise<Operation> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/operations/${operationId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    return {
      id: operationId,
      kind: 'plan_generation',
      status: 'complete',
      result_resource_id: null,
      error: null,
    };
  }

  public async getVoiceTranscription(
    workspaceId: string,
    transcriptionId: string,
    opts?: RequestOptions,
  ): Promise<VoiceTranscription> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/voice/transcriptions/${transcriptionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const existing = (this.voiceByWs[workspaceId] ?? []).find((v) => v.id === transcriptionId);
    if (!existing) {
      throw makeProblem(404, 'NOT_FOUND', 'Transcription not found', 'No matching voice transcription.', route);
    }
    return clone(existing);
  }

  public async getPlan(
    workspaceId: string,
    taskId: string,
    planId: string,
    opts?: RequestOptions,
  ): Promise<Plan> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/tasks/${taskId}/plans/${planId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const list = await this.listPlans(workspaceId, taskId, opts);
    const found = list.find((p) => p.id === planId);
    if (!found) {
      throw makeProblem(404, 'NOT_FOUND', 'Plan version not found', 'No matching plan version exists.', route);
    }
    return clone(found);
  }

  public async getRunSnapshot(
    workspaceId: string,
    runId: string,
    opts?: RequestOptions,
  ): Promise<RunSnapshot> {
    const [run, steps, sessions] = await Promise.all([
      this.getRun(workspaceId, runId, opts),
      this.listRunSteps(workspaceId, runId, opts),
      this.listRunSessions(workspaceId, runId, opts),
    ]);
    return {
      run,
      steps,
      session: sessions[0] ?? null,
      counts: run.summary ?? {
        expected_count: null,
        observed_count: 0,
        verified_count: 0,
        failed_count: 0,
        unknown_count: 0,
        missing_fields: [],
        limitations: [],
      },
      last_seq: run.last_seq,
    };
  }

  public async getRunEventsPage(
    workspaceId: string,
    runId: string,
    params?: { after_seq?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<EventPage> {
    const items = await this.listRunEvents(workspaceId, runId, { after_seq: params?.after_seq }, opts);
    const limited = params?.limit ? items.slice(0, params.limit) : items;
    const lastSeq = limited.length > 0 ? limited[limited.length - 1].seq : (params?.after_seq ?? '0');
    return {
      items: limited,
      next_seq: lastSeq,
      last_seq: lastSeq,
      has_more: items.length > limited.length,
    };
  }

  public async getRunCommand(
    workspaceId: string,
    runId: string,
    commandId: string,
    opts?: RequestOptions,
  ): Promise<CommandReceipt> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/commands/${commandId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    const run = await this.getRun(workspaceId, runId, opts);
    return {
      id: commandId,
      workspace_id: workspaceId,
      created_at: new Date().toISOString(),
      run_id: runId,
      command: 'pause',
      status: 'applied',
      expected_revision: run.revision,
      expected_epoch: run.control_epoch,
      applied_at: new Date().toISOString(),
      result_code: 'OK',
    };
  }

  public async reserveRunSession(
    workspaceId: string,
    runId: string,
    payload: ReserveSessionPayload,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/runs/${runId}/sessions`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.control', route);
    const existing = await this.listRunSessions(workspaceId, runId, opts);
    if (existing[0]) return existing[0];
    return {
      id: makeUuid(++this.idCounter),
      run_id: runId,
      device_name: payload.device_id,
      authorized_origin: 'https://crm.example.test',
      current_url: 'https://crm.example.test',
      control_owner: 'agent',
      status: 'active',
      last_frame_at: new Date().toISOString(),
      redacted_rows: [],
    };
  }

  public async getSession(
    workspaceId: string,
    sessionId: string,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sessions/${sessionId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    for (const sessions of Object.values(this.sessionsByRun)) {
      const found = sessions.find((s) => s.id === sessionId);
      if (found) return clone(found);
    }
    throw makeProblem(404, 'NOT_FOUND', 'Session not found', 'No matching browser session exists.', route);
  }

  public async getSessionFrame(
    workspaceId: string,
    sessionId: string,
    opts?: RequestOptions,
  ): Promise<Frame> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sessions/${sessionId}/frame`;
    this.assertWorkspaceAccess(workspaceId, route);
    const now = new Date();
    return {
      session_id: sessionId,
      observation_revision: '1',
      artifact_id: null,
      viewport: { width: 1280, height: 800 },
      captured_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 60_000).toISOString(),
    };
  }

  public async releaseSession(
    workspaceId: string,
    sessionId: string,
    _payload: ReleaseSessionPayload,
    opts?: RequestOptions,
  ): Promise<AcceptedOperation> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/sessions/${sessionId}/release`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('run.control', route);
    return {
      operation_id: makeUuid(++this.idCounter),
      state: 'accepted',
      resource_id: sessionId,
      status_url: `/api/v1/workspaces/${workspaceId}/sessions/${sessionId}`,
    };
  }

  public async uploadArtifact(
    workspaceId: string,
    payload: UploadArtifactPayload,
    opts?: RequestOptions,
  ): Promise<Artifact> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/artifacts`;
    this.assertWorkspaceAccess(workspaceId, route);
    this.assertCapability('task.write', route);
    return {
      id: makeUuid(++this.idCounter),
      workspace_id: workspaceId,
      created_at: new Date().toISOString(),
      kind: payload.kind,
      media_type: payload.file.type || 'application/octet-stream',
      bytes: String(payload.file.size),
      digest: 'a'.repeat(64),
      privacy: payload.privacy,
      status: 'ready',
      expires_at: null,
    };
  }

  public async getArtifact(
    workspaceId: string,
    artifactId: string,
    opts?: RequestOptions,
  ): Promise<Artifact> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/artifacts/${artifactId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    return {
      id: artifactId,
      workspace_id: workspaceId,
      created_at: new Date().toISOString(),
      kind: 'evidence',
      media_type: 'application/json',
      bytes: '1024',
      digest: 'b'.repeat(64),
      privacy: 'internal',
      status: 'ready',
      expires_at: null,
    };
  }

  public async deleteArtifact(
    workspaceId: string,
    artifactId: string,
    opts?: RequestOptions,
  ): Promise<AcceptedOperation> {
    await this.delay(opts?.signal);
    const route = `/api/v1/workspaces/${workspaceId}/artifacts/${artifactId}`;
    this.assertWorkspaceAccess(workspaceId, route);
    return {
      operation_id: makeUuid(++this.idCounter),
      state: 'accepted',
      resource_id: artifactId,
      status_url: null,
    };
  }
}
