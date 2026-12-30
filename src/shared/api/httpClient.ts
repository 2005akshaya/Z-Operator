import * as wire from './wireResponses';
import { workflowBody, inputProblem, fields, scheduleBody, goalBody, grantBody } from './wireRequests';
import { z } from 'zod';
import {
  AcceptedOperationSchema,
  ArtifactDownloadSchema,
  ArtifactSchema,
  AuditEventSchema,
  ClarificationSchema,
  CommandReceiptSchema,
  ConsentRecordSchema,
  createPageSchema,
  DashboardSchema,
  DeletionJobSchema,
  DeviceSessionSchema,
  EventPageSchema,
  formatQuotedEtag,
  FrameSchema,
  generateIdempotencyKey,
  HealthLiveSchema,
  ModelPreferenceSchema,
  ModelRouteRecordSchema,
  ModelSchema,
  NotificationPreferenceSchema,
  NotificationSchema,
  OperationSchema,
  PlanConfirmationSchema,
  PlanSchema,
  PlanVersionWireSchema,
  PolicySnapshotSchema,
  ProblemSchema,
  ProviderConnectionSchema,
  QuotaSchema,
  ReportDownloadSchema,
  ResourceGrantSchema,
  RoiBaselineSchema,
  RoiExportResultSchema,
  RoiSummarySchema,
  RoleDefinitionSchema,
  RunEventSchema,
  RunSchema,
  RunSnapshotSchema,
  SessionSchema,
  SiteSchema,
  StreamTicketSchema,
  TaskIntentWireSchema,
  TaskSchema,
  UsageRecordSchema,
  UserSchema,
  VoiceTranscriptionSchema,
  VoiceWireSchema,
  WorkspaceMemberSchema,
  WorkspaceMembershipSchema,
  WorkspaceSchema,
  WorkspaceSettingsSchema,
  type AcceptedOperation,
  type ActionKind,
  type AgentSubtask,
  type WorkflowNode,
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
  type InputRefWire,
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
  type PlanVersionWire,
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
  type TaskIntentWire,
  type UsageRecord,
  type User,
  type VerificationReport,
  type VoiceTranscription,
  type VoiceWire,
  type Workflow,
  type WorkflowTemplate,
  type WorkflowValidation,
  type WorkflowVersion,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceMembership,
  type WorkspaceSettings,
} from '../types/contracts';
import {
  ApiError,
  ClarificationRequired,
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

const MOCK_KEY_PATTERNS = [/^ed25519-(extension|companion|preview)-pub/i, /^ed25519:local-pilot-demo-public-key$/i];

const MOCK_SIGNATURE_PATTERNS = [/^sig-verified-local$/i, /^sig-preview-verified$/i];

function isMockCryptographicMaterial(value: string, patterns: RegExp[]): boolean {
  const trimmed = value.trim();
  return patterns.some((re) => re.test(trimmed));
}

function sanitizeDownloadFilename(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  return cleaned || fallback;
}

function extractFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return sanitizeDownloadFilename(decodeURIComponent(utf8Match[1]), fallback);
    } catch {
      return sanitizeDownloadFilename(utf8Match[1], fallback);
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plainMatch?.[1]) {
    return sanitizeDownloadFilename(plainMatch[1], fallback);
  }
  return fallback;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return '0'.repeat(64);
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return;
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const WireLimitsSchema = z.object({
  max_steps: z.number(),
  max_pages: z.number(),
  max_items: z.number(),
  timeout_seconds: z.number(),
  max_model_calls: z.number(),
  max_browser_seconds: z.number(),
});

const WireModelPreferenceSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.string(),
  member_id: z.string().nullable(),
  preference: z.enum(['auto', 'local', 'explicit']),
  model_id: z.string().nullable(),
  inference_mode: z.enum(['local', 'cloud', 'auto']),
  allowed_providers: z.array(z.string()),
  limits: WireLimitsSchema,
});

const WireProviderSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  revision: z.string(),
  provider: z.string(),
  status: z.enum(['disabled', 'ready', 'blocked', 'expired']),
  allowed_classes: z.array(z.enum(['public', 'internal', 'confidential', 'restricted'])),
  verified_at: z.string().nullable(),
  quota_config: z.record(z.string(), z.string()),
});

const WireRouteRecordSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  created_at: z.string(),
  run_id: z.string().nullable(),
  task_id: z.string().nullable(),
  agent_id: z.string().nullable(),
  model_id: z.string(),
  modality: z.string(),
  privacy: z.enum(['public', 'internal', 'confidential', 'restricted']),
  route_reason: z.string(),
  input_tokens: z.string(),
  output_tokens: z.string(),
  latency_ms: z.number(),
  status: z.string(),
});

function normalizeWireModelPreference(raw: z.infer<typeof WireModelPreferenceSchema>): ModelPreference {
  const prefMap: Record<'auto' | 'local' | 'explicit', ModelPreference['preference']> = {
    auto: 'intelligent_auto',
    local: 'local_inference',
    explicit: 'explicit_model',
  };
  return ModelPreferenceSchema.parse({
    scope: raw.member_id ? 'member' : 'workspace',
    preference: prefMap[raw.preference],
    model_id: raw.model_id,
    inference_mode: raw.inference_mode,
    allowed_providers: raw.allowed_providers,
    free_only: true,
    revision: raw.revision,
    updated_at: raw.updated_at,
  });
}

function normalizeWireProvider(raw: z.infer<typeof WireProviderSchema>): ProviderConnection {
  const labelMap: Record<string, string> = {
    ollama: 'Ollama (Local)',
    gemini: 'Google Gemini (Free Tier)',
    groq: 'Groq (Free Tier)',
  };
  const verificationStatus: ProviderConnection['verification_status'] =
    raw.status === 'blocked' || raw.status === 'expired'
      ? 'policy_blocked'
      : raw.status === 'ready' && raw.verified_at
        ? 'ready'
        : 'unverified';
  const quotaEntries = Object.entries(raw.quota_config);
  const quotaSummary =
    quotaEntries.length > 0 ? quotaEntries.map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v.replace(/\.0+$/, '')}`).join(', ') : 'Free-only quota active';

  return ProviderConnectionSchema.parse({
    provider: raw.provider,
    label: labelMap[raw.provider] ?? raw.provider,
    locality: raw.provider === 'ollama' ? 'local' : 'cloud',
    enabled: raw.status === 'ready',
    verification_status: verificationStatus,
    allowed_classes: raw.allowed_classes,
    quota_summary: quotaSummary,
    last_verified_at: raw.verified_at,
    revision: raw.revision,
  });
}

function normalizeWireRouteRecord(raw: z.infer<typeof WireRouteRecordSchema>, fallbackRunId: string): ModelRouteRecord {
  const isLocal = raw.route_reason.includes('ollama') || raw.privacy === 'restricted';
  const provider = raw.route_reason.includes('gemini')
    ? 'gemini'
    : raw.route_reason.includes('groq')
      ? 'groq'
      : 'ollama';
  return ModelRouteRecordSchema.parse({
    id: raw.id,
    run_id: raw.run_id ?? fallbackRunId,
    step_title: raw.modality,
    provider,
    model_key: raw.model_id,
    location: isLocal ? 'local' : 'cloud',
    reason: raw.route_reason,
    occurred_at: raw.created_at,
  });
}

function mapUiFieldTypeToWire(type: 'text' | 'number' | 'date' | 'boolean'): 'string' | 'decimal' | 'date' | 'boolean' {
  if (type === 'text') return 'string';
  if (type === 'number') return 'decimal';
  return type;
}

function mapWireFieldTypeToUi(
  type: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'datetime',
): 'text' | 'number' | 'date' | 'boolean' {
  if (type === 'integer' || type === 'decimal') return 'number';
  if (type === 'date' || type === 'datetime') return 'date';
  if (type === 'boolean') return 'boolean';
  return 'text';
}

function parseOutputFilterToMap(raw: string): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const part of raw.split(/[,;&]/)) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) filters[k] = v;
    }
  }
  return filters;
}

function normalizeTaskIntentWire(wire: TaskIntentWire): Task {
  const lang = wire.locale.toLowerCase().startsWith('ta')
    ? 'ta'
    : wire.locale.toLowerCase().startsWith('hi')
      ? 'hi'
      : 'en';
  const filterEntries = Object.entries(wire.output_spec.filters ?? {});
  const filterString = filterEntries.map(([k, v]) => `${k} = ${String(v ?? '')}`).join(', ');
  return {
    id: wire.id,
    workspace_id: wire.workspace_id,
    created_at: wire.created_at,
    updated_at: wire.updated_at,
    revision: wire.revision,
    title: wire.title,
    prompt: wire.goal,
    language: lang,
    site_id: wire.site_ids[0] ?? '00000000-0000-4000-8000-000000000000',
    site_origin: wire.site_ids[0] ?? 'configured-site',
    browser_mode: wire.browser_mode,
    inference_mode: wire.inference_mode,
    privacy_class: wire.privacy,
    output_format: wire.output_spec.format ?? 'xlsx',
    output_filter: filterString,
    output_fields: wire.output_spec.fields.map((f) => ({
      name: f.key,
      type: mapWireFieldTypeToUi(f.type),
      required: f.required,
    })),
    attachment_names: wire.inputs.filter((i) => i.kind === 'artifact').map((i) => i.name),
    bounds: {
      max_steps: wire.limits.max_steps,
      max_pages: wire.limits.max_pages,
      max_items: wire.limits.max_items,
    },
    status: wire.status,
    latest_plan_id: null,
  };
}

function normalizePlanVersionWire(wire: PlanVersionWire): Plan {
  const validActions = new Set<ActionKind>([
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
  const writeCount = wire.graph.nodes.filter(
    (n) => n.risk_hint === 'reversible_write' || n.risk_hint === 'sensitive_write',
  ).length;
  const format = wire.expected_output.format?.toUpperCase() ?? 'XLSX';
  return {
    id: wire.id,
    workspace_id: wire.workspace_id,
    task_id: wire.task_id,
    version: wire.version,
    revision: wire.intent_revision,
    digest: wire.digest,
    goal_summary: `${wire.graph.nodes.length} planned step(s) targeting ${format} output`,
    approved_origin: wire.graph.nodes.find((n) => n.site_id)?.site_id ?? 'workspace-site',
    browser_mode: 'local',
    inference_mode: 'local',
    output_summary: `${format} · ${wire.expected_output.fields.length} requested fields`,
    predicted_external_writes: writeCount,
    status: wire.confirmation === 'confirmed' ? 'confirmed' : wire.confirmation === 'pending' ? 'draft' : 'superseded',
    confirmed_at: wire.confirmation === 'confirmed' ? wire.created_at : null,
    steps: wire.graph.nodes.map((n, idx) => ({
      index: idx + 1,
      title: n.title,
      description: `${n.kind} (${n.key})`,
      action_kind: validActions.has(n.kind as ActionKind) ? (n.kind as ActionKind) : 'read',
      risk: n.risk_hint,
      target_origin: n.site_id ?? 'approved-site',
      is_verification: n.kind === 'verify',
    })),
  };
}

function normalizeVoiceWire(wire: VoiceWire): VoiceTranscription {
  const lang = wire.locale.toLowerCase().startsWith('ta')
    ? 'ta'
    : wire.locale.toLowerCase().startsWith('hi')
      ? 'hi'
      : 'en';
  return {
    id: wire.id,
    workspace_id: wire.workspace_id,
    language: lang,
    transcript: wire.transcript ?? '',
    confirmed: wire.status === 'confirmed' || Boolean(wire.confirmed_at),
    created_at: wire.created_at,
  };
}

function createArrayOrPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.union([z.array(itemSchema), createPageSchema(itemSchema).transform((page) => page.items)]);
}

/**
 * Real HTTP API adapter strictly implementing Document 05 Phase 3 contracts.
 * - Uses same-origin or configured VITE_API_BASE_URL.
 * - Sends HttpOnly session cookies via credentials: 'include'.
 * - Stores X-CSRF-Token in memory only (never localStorage).
 * - Validates every response with Zod schemas.
 * - NEVER silently falls back to synthetic fixtures on failure.
 */
export class HttpApiClient implements ApiClient {
  public readonly mode = 'http' as const;
  private readonly baseUrl: string;
  private readonly defaultTimeoutMs: number;
  private csrfToken: string | null = null;
  private onUnauthorized: ((problem: Problem) => void) | null = null;
  private onWorkspaceAccessRevoked: ((workspaceId: string, problem: Problem) => void) | null = null;
  private readonly prefLimitsCache = new Map<string, z.infer<typeof WireLimitsSchema>>();
  private readonly providerQuotaCache = new Map<string, Record<string, string>>();

  constructor(baseUrl = '', defaultTimeoutMs = 15_000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  public setCsrfToken(token: string | null): void {
    this.csrfToken = token;
  }

  public hasCsrfToken(): boolean {
    return Boolean(this.csrfToken);
  }

  public setOnUnauthorized(handler: ((problem: Problem) => void) | null): void {
    this.onUnauthorized = handler;
  }

  public setOnWorkspaceAccessRevoked(handler: ((workspaceId: string, problem: Problem) => void) | null): void {
    this.onWorkspaceAccessRevoked = handler;
  }

  private buildUrl(path: string, query?: Record<string, string | number | boolean | undefined>): string {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${cleanPath}`, window.location.origin);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return this.baseUrl ? url.toString() : `${url.pathname}${url.search}`;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    schema: z.ZodType<T> | null,
    config?: {
      body?: unknown;
      query?: Record<string, string | number | boolean | undefined>;
      requireIdempotency?: boolean;
      timeoutMs?: number;
      opts?: RequestOptions;
    },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
    };

    const isMutation = method !== 'GET';
    if (isMutation) {
      if (this.csrfToken) {
        headers['X-CSRF-Token'] = this.csrfToken;
      }
      if (config?.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (config?.requireIdempotency) {
        headers['Idempotency-Key'] = config.opts?.idempotencyKey ?? generateIdempotencyKey();
      }
      if (config?.opts?.ifMatch) {
        headers['If-Match'] = formatQuotedEtag(config.opts.ifMatch);
      }
    }

    const url = this.buildUrl(path, config?.query);
    const timeoutMs = config?.timeoutMs ?? this.defaultTimeoutMs;
    const callerSignal = config?.opts?.signal;
    const timeoutController = timeoutMs > 0 ? new AbortController() : null;
    const timeoutId =
      timeoutController !== null
        ? setTimeout(() => {
            timeoutController.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'));
          }, timeoutMs)
        : null;

    let effectiveSignal: AbortSignal | undefined = callerSignal ?? timeoutController?.signal;
    let detachCallerAbort: (() => void) | null = null;
    if (callerSignal && timeoutController) {
      if (typeof AbortSignal.any === 'function') {
        effectiveSignal = AbortSignal.any([callerSignal, timeoutController.signal]);
      } else if (callerSignal.aborted) {
        timeoutController.abort(callerSignal.reason);
        effectiveSignal = timeoutController.signal;
      } else {
        const forwardAbort = () => timeoutController.abort(callerSignal.reason);
        callerSignal.addEventListener('abort', forwardAbort, { once: true });
        detachCallerAbort = () => callerSignal.removeEventListener('abort', forwardAbort);
        effectiveSignal = timeoutController.signal;
      }
    }

    let response: Response;

    try {
      response = await fetch(url, {
        method,
        headers,
        credentials: 'include',
        body: config?.body !== undefined ? JSON.stringify(config.body) : undefined,
        signal: effectiveSignal,
      });
    } catch (err) {
      const timedOut = Boolean(timeoutController?.signal.aborted && !callerSignal?.aborted);
      if (callerSignal?.aborted) {
        throw new ApiError({
          type: 'https://z-operator.invalid/problems/request-cancelled',
          title: 'Request cancelled',
          status: 499,
          detail: 'The request was cancelled before completion.',
          instance: path,
          code: 'CONFLICT',
          correlation_id: generateIdempotencyKey(),
        });
      }
      const problem: Problem = timedOut
        ? {
            type: 'https://z-operator.invalid/problems/request-timeout',
            title: 'API request timed out',
            status: 504,
            detail: `The Z-Operator API did not respond within ${Math.round(timeoutMs / 1000)}s. Verify backend and PostgreSQL health, then retry.`,
            instance: path,
            code: 'RUNNER_UNAVAILABLE',
            correlation_id: generateIdempotencyKey(),
          }
        : {
            type: 'https://z-operator.invalid/problems/network-unavailable',
            title: 'API server unreachable',
            status: 503,
            detail:
              err instanceof Error
                ? `Unable to reach the configured Z-Operator API (${err.message}). No fixture fallback is permitted in HTTP mode.`
                : 'Unable to reach the configured Z-Operator API.',
            instance: path,
            code: 'RUNNER_UNAVAILABLE',
            correlation_id: generateIdempotencyKey(),
          };
      throw new ApiError(problem);
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      detachCallerAbort?.();
    }

    if (!response.ok) {
      const problem = await this.parseErrorResponse(response, path);
      if (response.status === 401 && !path.startsWith('/api/v1/auth/')) {
        this.csrfToken = null;
        this.onUnauthorized?.(problem);
      } else if (
        response.status === 403 &&
        problem.code === 'SCOPE_DENIED' &&
        /membership inactive/i.test(problem.title)
      ) {
        const wsMatch = /^\/api\/v1\/workspaces\/([^/]+)(?:\/|$)/.exec(path);
        if (wsMatch?.[1]) {
          this.onWorkspaceAccessRevoked?.(decodeURIComponent(wsMatch[1]), problem);
        }
      }
      throw new ApiError(problem);
    }

    const headerCsrf = response.headers.get('X-CSRF-Token');
    if (headerCsrf) {
      this.csrfToken = headerCsrf;
    }

    if (response.status === 204 || schema === null) {
      return undefined as T;
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch {
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/malformed-response',
        title: 'Malformed API response',
        status: 502,
        detail: 'The server returned an unreadable JSON payload.',
        instance: path,
        code: 'INTERNAL_ERROR',
        correlation_id: response.headers.get('X-Request-Id') ?? generateIdempotencyKey(),
      });
    }

    const parsed = schema.safeParse(rawJson);
    if (!parsed.success) {
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/contract-mismatch',
        title: 'Response contract validation failed',
        status: 502,
        detail: `API response did not match the Phase 3 contract schema (${parsed.error.issues[0]?.path.join('.') || 'root'}).`,
        instance: path,
        code: 'INTERNAL_ERROR',
        correlation_id: response.headers.get('X-Request-Id') ?? generateIdempotencyKey(),
      });
    }

    return parsed.data;
  }

  private async parseErrorResponse(response: Response, path: string): Promise<Problem> {
    const requestId = response.headers.get('X-Request-Id') ?? generateIdempotencyKey();
    try {
      const json = await response.json();
      const parsed = ProblemSchema.safeParse(json);
      if (parsed.success) {
        return parsed.data;
      }
    } catch {
      // Fall through to structured HTTP fallback problem
    }

    const statusCodeMap: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'SESSION_EXPIRED',
      403: 'SCOPE_DENIED',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      410: 'RESOURCE_PURGED',
      422: 'VALIDATION_FAILED',
      423: 'CONTROL_LOCKED',
      428: 'PRECONDITION_REQUIRED',
      429: 'RATE_LIMITED',
      503: 'PROVIDER_UNAVAILABLE',
    };

    return {
      type: `https://z-operator.invalid/problems/http-${response.status}`,
      title: response.statusText || 'Request failed',
      status: response.status,
      detail: `The server returned HTTP ${response.status}.`,
      instance: path,
      code: statusCodeMap[response.status] ?? 'INTERNAL_ERROR',
      correlation_id: requestId,
    };
  }

  private wsPath(workspaceId: string, subPath: string): string {
    const normalized = subPath.startsWith('/') ? subPath : `/${subPath}`;
    return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}${normalized}`;
  }

  // --- Global & Auth ---

  public getHealthLive(opts?: RequestOptions): Promise<HealthLive> {
    return this.request('GET', '/api/v1/health/live', HealthLiveSchema, { opts });
  }

  public async login(payload: LoginPayload, opts?: RequestOptions): Promise<Session> {
    const session = await this.request('POST', '/api/v1/auth/login', SessionSchema, { body: payload, opts });
    this.csrfToken = session.csrf_token;
    return session;
  }

  public register(payload: RegisterPayload, opts?: RequestOptions): Promise<{ accepted: boolean; recovery_codes?: string[] }> {
    return this.request('POST', '/api/v1/auth/register', z.object({ accepted: z.boolean(), recovery_codes: z.array(z.string()).optional() }), {
      body: payload,
      opts,
    });
  }

  public requestRecovery(email: string, opts?: RequestOptions): Promise<{ accepted: boolean }> {
    return this.request('POST', '/api/v1/auth/recovery', z.object({ accepted: z.boolean() }), {
      body: { email },
      opts,
    });
  }

  public resetPassword(payload: ResetPasswordPayload, opts?: RequestOptions): Promise<void> {
    return this.request('POST', '/api/v1/auth/reset', null, { body: payload, opts });
  }

  public verifyEmail(token: string, opts?: RequestOptions): Promise<void> {
    return this.request('POST', '/api/v1/auth/verify-email', null, { body: { token }, opts });
  }

  public getMe(opts?: RequestOptions): Promise<User> {
    return this.request('GET', '/api/v1/auth/me', UserSchema, { opts });
  }

  public async getAuthSession(opts?: RequestOptions): Promise<Session> {
    const session = await this.request('GET', '/api/v1/auth/session', SessionSchema, { opts });
    this.csrfToken = session.csrf_token;
    return session;
  }

  public async renewSession(opts?: RequestOptions): Promise<Session> {
    const session = await this.request('POST', '/api/v1/auth/renew', SessionSchema, { opts });
    this.csrfToken = session.csrf_token;
    return session;
  }

  public async logout(opts?: RequestOptions): Promise<void> {
    await this.request('POST', '/api/v1/auth/logout', null, { opts });
    this.csrfToken = null;
  }

  private async pollOperation(
    workspaceId: string,
    operationId: string,
    opts?: RequestOptions,
    maxAttempts = 60,
    initialIntervalMs = 50,
    maxIntervalMs = 2000,
    deadlineMs = 60_000,
  ): Promise<Operation> {
    const startedAt = Date.now();
    let delayMs = initialIntervalMs;
    let lastStatus: Operation['status'] = 'queued';

    for (let i = 0; i < maxAttempts; i++) {
      if (opts?.signal?.aborted) {
        throw new ApiError({
          type: 'https://z-operator.invalid/problems/operation-aborted',
          title: 'Operation polling aborted',
          status: 499,
          detail: `Polling for operation ${operationId} was aborted while in state "${lastStatus}".`,
          instance: this.wsPath(workspaceId, `/operations/${encodeURIComponent(operationId)}`),
          code: 'CONFLICT',
          correlation_id: operationId,
          current_status: lastStatus,
        });
      }

      const op = await this.getOperation(workspaceId, operationId, opts);
      lastStatus = op.status;
      if (op.status === 'complete') {
        return op;
      }
      if (op.status === 'failed' || op.status === 'blocked' || op.status === 'cancelled') {
        throw new ApiError(
          op.error ?? {
            type: `https://z-operator.invalid/problems/operation-${op.status}`,
            title:
              op.status === 'blocked'
                ? 'Operation blocked'
                : op.status === 'cancelled'
                  ? 'Operation cancelled'
                  : 'Operation failed',
            status: op.status === 'blocked' ? 403 : 409,
            detail: `Asynchronous operation ${op.id} ended in state "${op.status}".`,
            instance: this.wsPath(workspaceId, `/operations/${encodeURIComponent(operationId)}`),
            code: op.status === 'blocked' ? 'POLICY_DENIED' : 'CONFLICT',
            correlation_id: op.id,
            current_status: op.status,
          },
        );
      }
      if (Date.now() - startedAt >= deadlineMs) {
        break;
      }
      if (delayMs > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, delayMs);
          if (opts?.signal) {
            opts.signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          }
        });
        delayMs = Math.min(maxIntervalMs, Math.round(delayMs * 1.5));
      }
    }
    throw new ApiError({
      type: 'https://z-operator.invalid/problems/operation-pending',
      title: 'Operation still pending',
      status: 503,
      detail: `Operation ${operationId} was accepted and remains "${lastStatus}"; check status again shortly.`,
      instance: this.wsPath(workspaceId, `/operations/${encodeURIComponent(operationId)}`),
      code: 'PROVIDER_UNAVAILABLE',
      correlation_id: operationId,
      current_status: lastStatus,
    });
  }

  public getOperation(workspaceId: string, operationId: string, opts?: RequestOptions): Promise<Operation> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/operations/${encodeURIComponent(operationId)}`),
      OperationSchema,
      { opts },
    );
  }

  // --- Workspaces ---

  public listWorkspaces(params?: { cursor?: string; limit?: number }, opts?: RequestOptions): Promise<Page<Workspace>> {
    return this.request('GET', '/api/v1/workspaces', createPageSchema(WorkspaceSchema), {
      query: params,
      opts,
    });
  }

  public createWorkspace(payload: CreateWorkspacePayload, opts?: RequestOptions): Promise<Workspace> {
    return this.request('POST', '/api/v1/workspaces', WorkspaceSchema, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public getWorkspace(workspaceId: string, opts?: RequestOptions): Promise<Workspace> {
    return this.request('GET', this.wsPath(workspaceId, '/'), WorkspaceSchema, { opts });
  }

  public getWorkspaceMembership(workspaceId: string, opts?: RequestOptions): Promise<WorkspaceMembership> {
    return this.request('GET', this.wsPath(workspaceId, '/me'), WorkspaceMembershipSchema, { opts });
  }

  public updateWorkspace(workspaceId: string, payload: { name?: string }, opts?: RequestOptions): Promise<Workspace> {
    return this.request('PATCH', this.wsPath(workspaceId, '/'), WorkspaceSchema, {
      body: payload,
      opts,
    });
  }

  public acceptInvitation(token: string, opts?: RequestOptions): Promise<WorkspaceMember> {
    return this.request('POST', '/api/v1/invitations/accept', this.workspaceMemberResponseSchema, {
      body: { token },
      opts,
    });
  }

  public listModelCatalog(
    params?: { capability?: string; provider?: string },
    opts?: RequestOptions,
  ): Promise<Page<Model>> {
    return this.request('GET', '/api/v1/models/catalog', createPageSchema(ModelSchema), {
      query: params,
      opts,
    });
  }

  // --- Workspace Scoped Core ---

  public listSites(
    workspaceId: string,
    params?: { enabled?: boolean; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Site>> {
    return this.request('GET', this.wsPath(workspaceId, '/sites'), createPageSchema(SiteSchema), {
      query: params,
      opts,
    });
  }

  public listDevices(
    workspaceId: string,
    params?: { cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Device>> {
    return this.request('GET', this.wsPath(workspaceId, '/devices'), createPageSchema(wire.device), {
      query: params,
      opts,
    });
  }

  public createDevicePairing(
    workspaceId: string,
    payload: CreatePairingPayload,
    opts?: RequestOptions,
  ): Promise<Pairing> {
    if (isMockCryptographicMaterial(payload.public_key, MOCK_KEY_PATTERNS)) {
      return Promise.reject(
        new ApiError({
          type: 'https://z-operator.invalid/problems/mock-key-disallowed',
          title: 'Preview pairing key rejected',
          status: 400,
          detail:
            'Synthetic fixture pairing keys cannot be sent to a production HTTP API. Supply a real companion-generated public key.',
          instance: this.wsPath(workspaceId, '/devices/pairings'),
          code: 'BAD_REQUEST',
          correlation_id: generateIdempotencyKey(),
        }),
      );
    }
    return this.request('POST', this.wsPath(workspaceId, '/devices/pairings'), wire.pairing(workspaceId), {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public approveDevicePairing(
    workspaceId: string,
    pairingId: string,
    payload: ApprovePairingPayload,
    opts?: RequestOptions,
  ): Promise<Pairing> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/devices/pairings/${encodeURIComponent(pairingId)}/approve`),
      wire.pairing(workspaceId),
      {
        body: payload,
        requireIdempotency: true,
        opts,
      },
    );
  }

  public revokeDevice(workspaceId: string, deviceId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/devices/${encodeURIComponent(deviceId)}`), null, {
      requireIdempotency: true,
      opts,
    });
  }

  public listModelAvailability(
    workspaceId: string,
    params?: { modality?: string; privacy?: string },
    opts?: RequestOptions,
  ): Promise<Page<Model>> {
    return this.request('GET', this.wsPath(workspaceId, '/models/availability'), createPageSchema(ModelSchema), {
      query: params,
      opts,
    });
  }

  public getQuota(workspaceId: string, params?: { provider?: string }, opts?: RequestOptions): Promise<Quota[]> {
    return this.request('GET', this.wsPath(workspaceId, '/quota'), z.array(QuotaSchema), {
      query: params,
      opts,
    });
  }

  private normalizeWindowParam(raw?: string): string | undefined {
    if (!raw) return raw;
    const m = /^(\d+)([hd])$/i.exec(raw.trim());
    if (!m) return raw;
    const amount = Number(m[1]);
    const unitMs = m[2].toLowerCase() === 'h' ? 3_600_000 : 86_400_000;
    return new Date(Date.now() - amount * unitMs).toISOString();
  }

  public getDashboard(
    workspaceId: string,
    params?: { from?: string; to?: string },
    opts?: RequestOptions,
  ): Promise<Dashboard> {
    const query = params
      ? { ...params, from: this.normalizeWindowParam(params.from), to: this.normalizeWindowParam(params.to) }
      : undefined;
    return this.request('GET', this.wsPath(workspaceId, '/dashboard'), DashboardSchema, {
      query,
      opts,
    });
  }

  public listRuns(
    workspaceId: string,
    params?: { status?: string; kind?: string; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Run>> {
    return this.request('GET', this.wsPath(workspaceId, '/runs'), createPageSchema(RunSchema), {
      query: params,
      opts,
    });
  }

  private readonly roiSummaryResponseSchema = RoiSummarySchema.extend({
    coverage: RoiSummarySchema.shape.coverage.optional(),
  }).transform(
    (raw): RoiSummary =>
      RoiSummarySchema.parse({
        ...raw,
        coverage: raw.coverage ?? {
          expected_count: null,
          observed_count: raw.completed + raw.partial + raw.failed,
          verified_count: raw.completed,
          failed_count: raw.failed,
          skipped_count: 0,
          unknown_count: raw.partial,
          missing_fields: [],
          partial: raw.partial > 0,
          limitations: [],
        },
      }),
  );

  public getRoiSummary(
    workspaceId: string,
    params?: { from?: string; to?: string },
    opts?: RequestOptions,
  ): Promise<RoiSummary> {
    const query = params
      ? { ...params, from: this.normalizeWindowParam(params.from), to: this.normalizeWindowParam(params.to) }
      : undefined;
    return this.request('GET', this.wsPath(workspaceId, '/roi/summary'), this.roiSummaryResponseSchema, {
      query,
      opts,
    });
  }

  public listNotifications(
    workspaceId: string,
    params?: { unread?: boolean; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Notification>> {
    return this.request('GET', this.wsPath(workspaceId, '/notifications'), createPageSchema(NotificationSchema), {
      query: params,
      opts,
    });
  }

  public createStreamTicket(
    workspaceId: string,
    payload: { audience: 'web_events' | 'runner'; run_id?: string; session_id?: string },
    opts?: RequestOptions,
  ): Promise<StreamTicket> {
    return this.request('POST', this.wsPath(workspaceId, '/stream-tickets'), StreamTicketSchema, {
      body: payload,
      opts,
    });
  }

  // --- Milestone 2: Tasks, Voice, Clarifications, Plans & Simulations ---

  private toTaskCreateWireBody(payload: CreateTaskPayload): Record<string, unknown> {
    const inputs: InputRefWire[] = (payload.artifact_refs ?? []).map((ref) => ({
      name: ref.name,
      kind: 'artifact',
      privacy: payload.privacy_class,
      artifact_id: ref.id,
    }));
    return {
      title: payload.title,
      goal: payload.prompt,
      locale: payload.language,
      privacy: payload.privacy_class,
      browser_mode: payload.browser_mode,
      inference_mode: payload.inference_mode,
      site_ids: payload.site_id ? [payload.site_id] : [],
      inputs,
      output_spec: {
        fields: payload.output_fields.map((f) => ({
          key: f.name,
          label: f.name,
          type: mapUiFieldTypeToWire(f.type),
          required: f.required,
        })),
        format: payload.output_format,
        filters: parseOutputFilterToMap(payload.output_filter),
      },
      limits: {
        max_steps: payload.bounds?.max_steps ?? 40,
        max_pages: payload.bounds?.max_pages ?? 10,
        max_items: payload.bounds?.max_items ?? 500,
        timeout_seconds: 600,
        max_model_calls: 20,
        max_browser_seconds: 480,
      },
    };
  }

  private get taskResponseSchema() {
    return z.union([TaskSchema, TaskIntentWireSchema.transform(normalizeTaskIntentWire)]);
  }

  public listTasks(
    workspaceId: string,
    params?: { status?: string; cursor?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<Page<Task>> {
    return this.request('GET', this.wsPath(workspaceId, '/tasks'), createPageSchema(this.taskResponseSchema), {
      query: params,
      opts,
    });
  }

  public getTask(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Task> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}`),
      this.taskResponseSchema,
      {
        opts,
      },
    );
  }

  public createTask(workspaceId: string, payload: CreateTaskPayload, opts?: RequestOptions): Promise<Task> {
    return this.request('POST', this.wsPath(workspaceId, '/tasks'), this.taskResponseSchema, {
      body: this.toTaskCreateWireBody(payload),
      requireIdempotency: true,
      opts,
    });
  }

  public updateTask(
    workspaceId: string,
    taskId: string,
    payload: UpdateTaskPayload,
    opts?: RequestOptions,
  ): Promise<Task> {
    const patchBody: Record<string, unknown> = {};
    if (payload.title !== undefined) patchBody.title = payload.title;
    if (payload.prompt !== undefined) patchBody.goal = payload.prompt;
    if (payload.language !== undefined) patchBody.locale = payload.language;
    if (payload.privacy_class !== undefined) patchBody.privacy = payload.privacy_class;
    if (payload.browser_mode !== undefined) patchBody.browser_mode = payload.browser_mode;
    if (payload.inference_mode !== undefined) patchBody.inference_mode = payload.inference_mode;
    if (payload.site_id !== undefined) patchBody.site_ids = payload.site_id ? [payload.site_id] : [];
    if (payload.artifact_refs !== undefined) {
      patchBody.inputs = payload.artifact_refs.map((ref) => ({
        name: ref.name,
        kind: 'artifact',
        privacy: payload.privacy_class ?? 'internal',
        artifact_id: ref.id,
      }));
    }
    if (
      payload.output_fields !== undefined ||
      payload.output_format !== undefined ||
      payload.output_filter !== undefined
    ) {
      patchBody.output_spec = {
        fields: (payload.output_fields ?? []).map((f) => ({
          key: f.name,
          label: f.name,
          type: mapUiFieldTypeToWire(f.type),
          required: f.required,
        })),
        ...(payload.output_format ? { format: payload.output_format } : {}),
        ...(payload.output_filter !== undefined ? { filters: parseOutputFilterToMap(payload.output_filter) } : {}),
      };
    }
    if (payload.bounds !== undefined) {
      patchBody.limits = {
        max_steps: payload.bounds.max_steps,
        max_pages: payload.bounds.max_pages,
        max_items: payload.bounds.max_items,
        timeout_seconds: 600,
        max_model_calls: 20,
        max_browser_seconds: 480,
      };
    }
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}`),
      this.taskResponseSchema,
      {
        body: patchBody,
        opts,
      },
    );
  }

  public archiveTask(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}`), null, { opts });
  }

  public recordConsent(
    workspaceId: string,
    payload: { kind: 'voice_capture' | 'tab_recording' | 'discovery' | 'correction_learning'; granted: boolean },
    opts?: RequestOptions,
  ): Promise<{ granted: boolean }> {
    const wireKindMap: Record<typeof payload.kind, string> = {
      voice_capture: 'voice',
      tab_recording: 'recording',
      discovery: 'discovery',
      correction_learning: 'correction',
    };
    return this.request(
      'POST',
      this.wsPath(workspaceId, '/consents'),
      z.union([
        z.object({ granted: z.boolean() }),
        z.object({ decision: z.enum(['grant', 'withdraw']) }).transform((d) => ({ granted: d.decision === 'grant' })),
      ]),
      {
        body: {
          kind: wireKindMap[payload.kind],
          decision: payload.granted ? 'grant' : 'withdraw',
          scope: {},
        },
        requireIdempotency: true,
        opts,
      },
    );
  }

  private get voiceResponseSchema() {
    return z.union([VoiceTranscriptionSchema, VoiceWireSchema.transform(normalizeVoiceWire)]);
  }

  public async createVoiceTranscription(
    workspaceId: string,
    payload: {
      language: 'en' | 'ta' | 'hi';
      sample_phrase?: string;
      audio_artifact_id?: string;
      consent_id?: string;
      task_id?: string;
    },
    opts?: RequestOptions,
  ): Promise<VoiceTranscription> {
    if (!payload.audio_artifact_id || !payload.consent_id) {
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/voice-audio-required',
        title: 'Audio artifact and consent required',
        status: 422,
        detail:
          'Document 05 requires an uploaded audio_artifact_id and explicit consent_id for voice transcription in HTTP mode.',
        instance: this.wsPath(workspaceId, '/voice/transcriptions'),
        code: 'VALIDATION_FAILED',
        correlation_id: generateIdempotencyKey(),
      });
    }
    const res = await this.request(
      'POST',
      this.wsPath(workspaceId, '/voice/transcriptions'),
      z.union([AcceptedOperationSchema, this.voiceResponseSchema]),
      {
        body: {
          audio_artifact_id: payload.audio_artifact_id,
          locale: payload.language,
          consent_id: payload.consent_id,
          ...(payload.task_id ? { task_id: payload.task_id } : {}),
        },
        requireIdempotency: true,
        opts,
      },
    );
    if ('operation_id' in res) {
      const op = await this.pollOperation(workspaceId, res.operation_id, opts);
      const transcriptionId = op.result_resource_id ?? res.resource_id;
      if (!transcriptionId) {
        throw new ApiError({
          type: 'https://z-operator.invalid/problems/voice-missing-resource',
          title: 'Voice transcription resource missing',
          status: 502,
          detail: 'Completed voice operation did not return a transcription resource ID.',
          instance: this.wsPath(workspaceId, `/operations/${encodeURIComponent(res.operation_id)}`),
          code: 'INTERNAL_ERROR',
          correlation_id: res.operation_id,
        });
      }
      return this.getVoiceTranscription(workspaceId, transcriptionId, opts);
    }
    return res;
  }

  public getVoiceTranscription(
    workspaceId: string,
    transcriptionId: string,
    opts?: RequestOptions,
  ): Promise<VoiceTranscription> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/voice/transcriptions/${encodeURIComponent(transcriptionId)}`),
      this.voiceResponseSchema,
      { opts },
    );
  }

  public updateVoiceTranscription(
    workspaceId: string,
    transcriptionId: string,
    payload: { transcript: string; confirmed: boolean },
    opts?: RequestOptions,
  ): Promise<VoiceTranscription> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/voice/transcriptions/${encodeURIComponent(transcriptionId)}`),
      this.voiceResponseSchema,
      { body: { transcript: payload.transcript, confirm: payload.confirmed }, opts },
    );
  }

  public deleteVoiceTranscription(workspaceId: string, transcriptionId: string, opts?: RequestOptions): Promise<void> {
    return this.request(
      'DELETE',
      this.wsPath(workspaceId, `/voice/transcriptions/${encodeURIComponent(transcriptionId)}`),
      null,
      { opts },
    );
  }

  public listClarifications(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Clarification[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}/clarifications`),
      createArrayOrPageSchema(ClarificationSchema),
      { opts },
    );
  }

  public answerClarification(
    workspaceId: string,
    taskId: string,
    questionId: string,
    answer: string,
    opts?: RequestOptions,
  ): Promise<Clarification> {
    return this.request(
      'POST',
      this.wsPath(
        workspaceId,
        `/tasks/${encodeURIComponent(taskId)}/clarifications/${encodeURIComponent(questionId)}/answer`,
      ),
      z.union([
        ClarificationSchema,
        this.taskResponseSchema.transform(() => ({
          id: questionId,
          task_id: taskId,
          question: 'Clarification',
          required: true,
          answer,
          answered_at: new Date().toISOString(),
        })),
      ]),
      { body: { answer }, requireIdempotency: true, opts },
    );
  }

  private get planResponseSchema() {
    return z.union([PlanSchema, PlanVersionWireSchema.transform(normalizePlanVersionWire)]);
  }

  public async generatePlan(
    workspaceId: string,
    taskId: string,
    opts?: RequestOptions & { workflowVersionId?: string; expectedIntentRevision?: string },
  ): Promise<Plan> {
    const expectedRevision = opts?.expectedIntentRevision ?? opts?.ifMatch?.replace(/^"|"$/g, '') ?? '1';
    const res = await this.request(
      'POST',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}/plan`),
      z.union([AcceptedOperationSchema, this.planResponseSchema]),
      {
        body: {
          expected_intent_revision: expectedRevision,
          ...(opts?.workflowVersionId ? { workflow_version_id: opts.workflowVersionId } : {}),
        },
        requireIdempotency: true,
        opts: { ...opts, ifMatch: opts?.ifMatch ?? expectedRevision },
      },
    );
    if ('operation_id' in res) {
      const op = await this.pollOperation(workspaceId, res.operation_id, opts);
      // The accepted job points at the task. Only a completed plan has a version ID.
      const planId = op.result_resource_id ?? (res.resource_id !== taskId ? res.resource_id : undefined);
      if (!planId && res.resource_id === taskId) {
        const questions = await this.listClarifications(workspaceId, taskId, opts);
        if (questions.some(question => !question.answer)) throw new ClarificationRequired();
      }
      if (planId) {
        return this.getPlan(workspaceId, taskId, planId, opts);
      }
      const plans = await this.listPlans(workspaceId, taskId, opts);
      if (plans[0]) return plans[0];
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/plan-not-found',
        title: 'Generated plan unavailable',
        status: 502,
        detail: 'Plan generation completed but no plan version was returned.',
        instance: this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}/plans`),
        code: 'INTERNAL_ERROR',
        correlation_id: res.operation_id,
      });
    }
    return res;
  }

  public listPlans(workspaceId: string, taskId: string, opts?: RequestOptions): Promise<Plan[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}/plans`),
      createArrayOrPageSchema(this.planResponseSchema),
      { opts },
    );
  }

  public getPlan(workspaceId: string, taskId: string, planId: string, opts?: RequestOptions): Promise<Plan> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}/plans/${encodeURIComponent(planId)}`),
      this.planResponseSchema,
      { opts },
    );
  }

  public async confirmPlan(
    workspaceId: string,
    taskId: string,
    planId: string,
    payload: { digest: string; decision?: 'confirm' | 'reject' | 'revoke' },
    opts?: RequestOptions,
  ): Promise<Plan> {
    const res = await this.request(
      'POST',
      this.wsPath(workspaceId, `/tasks/${encodeURIComponent(taskId)}/plans/${encodeURIComponent(planId)}/confirm`),
      z.union([PlanConfirmationSchema, this.planResponseSchema]),
      {
        body: { digest: payload.digest, decision: payload.decision ?? 'confirm' },
        requireIdempotency: true,
        opts: { ...opts, ifMatch: opts?.ifMatch ?? '1' },
      },
    );
    if ('decision' in res && 'plan_id' in res) {
      const updatedPlan = await this.getPlan(workspaceId, taskId, res.plan_id, opts);
      return {
        ...updatedPlan,
        status: res.decision === 'confirm' ? 'confirmed' : 'superseded',
        confirmed_at: res.decision === 'confirm' ? res.created_at : null,
      };
    }
    return res;
  }

  public async createSimulation(
    workspaceId: string,
    payload: { task_id: string; plan_id: string; plan_digest: string },
    opts?: RequestOptions,
  ): Promise<Simulation> {
    const dryRun = await this.request('POST', this.wsPath(workspaceId, '/runs'), RunSchema, {
      body: { ...payload, kind: 'dry_run', deadline: new Date(Date.now() + 3_600_000).toISOString() },
      requireIdempotency: true,
      opts,
    });
    const res = await this.request(
      'POST',
      this.wsPath(workspaceId, '/simulations'),
      z.union([AcceptedOperationSchema, wire.simulation]),
      {
        body: { plan_id: payload.plan_id, run_id: dryRun.id },
        requireIdempotency: true,
        opts,
      },
    );
    if ('operation_id' in res) {
      const op = await this.pollOperation(workspaceId, res.operation_id, opts);
      const simId = op.result_resource_id ?? res.resource_id;
      if (simId) {
        const simulation = await this.getSimulation(workspaceId, simId, opts);
        return { ...simulation, task_id: payload.task_id };
      }
      throw new Error('Simulation completed without a resource ID.');
    }
    return { ...res, task_id: payload.task_id };
  }

  public getSimulation(workspaceId: string, simulationId: string, opts?: RequestOptions): Promise<Simulation> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/simulations/${encodeURIComponent(simulationId)}`),
      wire.simulation,
      { opts },
    );
  }

  // --- Milestone 2: Live Runs, Sessions, Mappings & Approvals ---

  public async getRun(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Run> {
    const res = await this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}`),
      z.union([wire.snapshot, RunSchema]),
      { opts },
    );
    return 'run' in res ? res.run : res;
  }

  public async getRunSnapshot(workspaceId: string, runId: string, opts?: RequestOptions): Promise<RunSnapshot> {
    const res = await this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}`),
      z.union([wire.snapshot, RunSchema]),
      { opts },
    );
    if ('run' in res) return res;
    return {
      run: res,
      steps: [],
      session: null,
      counts: res.summary ?? {
        expected_count: null,
        observed_count: 0,
        verified_count: 0,
        failed_count: 0,
        unknown_count: 0,
        missing_fields: [],
        limitations: [],
      },
      last_seq: res.last_seq,
    };
  }

  public startRun(workspaceId: string, payload: StartRunPayload, opts?: RequestOptions): Promise<Run> {
    return this.request('POST', this.wsPath(workspaceId, '/runs'), RunSchema, {
      body: {
        task_id: payload.task_id,
        plan_id: payload.plan_id,
        plan_digest: payload.plan_digest,
        kind: 'real',
        deadline: new Date(Date.now() + 3_600_000).toISOString(),
      },
      requireIdempotency: true,
      opts,
    });
  }

  public listRunSteps(workspaceId: string, runId: string, opts?: RequestOptions): Promise<RunStep[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/steps`),
      createArrayOrPageSchema(wire.step),
      { opts },
    );
  }

  public listRunItems(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Page<RunItem>> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/items`),
      createPageSchema(wire.item),
      { opts },
    );
  }

  public async listRunEvents(
    workspaceId: string,
    runId: string,
    params?: { after_seq?: string },
    opts?: RequestOptions,
  ): Promise<RunEvent[]> {
    const page = await this.getRunEventsPage(workspaceId, runId, params, opts);
    return page.items;
  }

  public async getRunEventsPage(
    workspaceId: string,
    runId: string,
    params?: { after_seq?: string; limit?: number },
    opts?: RequestOptions,
  ): Promise<EventPage> {
    const res = await this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/events`),
      z.union([EventPageSchema, z.array(RunEventSchema)]),
      { query: params, opts },
    );
    if (Array.isArray(res)) {
      const lastSeq = res.length > 0 ? res[res.length - 1].seq : (params?.after_seq ?? '0');
      return { items: res, next_seq: lastSeq, last_seq: lastSeq, has_more: false };
    }
    return res;
  }

  public async sendRunCommand(
    workspaceId: string,
    runId: string,
    command: RunCommandAction,
    opts?: RequestOptions & { expectedEpoch?: string; reason?: string },
  ): Promise<Run> {
    const res = await this.request(
      'POST',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/commands`),
      z.union([CommandReceiptSchema, RunSchema]),
      {
        body: {
          command,
          expected_epoch: opts?.expectedEpoch ?? '1',
          ...(opts?.reason ? { reason: opts.reason } : {}),
        },
        requireIdempotency: true,
        opts,
      },
    );
    if ('command' in res && 'expected_epoch' in res) {
      if (res.status === 'pending') {
        await this.getRunCommand(workspaceId, runId, res.id, opts).catch(() => res);
      }
      return this.getRun(workspaceId, runId, opts);
    }
    return res;
  }

  public getRunCommand(
    workspaceId: string,
    runId: string,
    commandId: string,
    opts?: RequestOptions,
  ): Promise<CommandReceipt> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/commands/${encodeURIComponent(commandId)}`),
      CommandReceiptSchema,
      { opts },
    );
  }

  public listRunSessions(workspaceId: string, runId: string, opts?: RequestOptions): Promise<BrowserSession[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/sessions`),
      createArrayOrPageSchema(wire.session),
      { opts },
    );
  }

  public reserveRunSession(
    workspaceId: string,
    runId: string,
    payload: ReserveSessionPayload,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    return this.request('POST', this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/sessions`), wire.session, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public getSession(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<BrowserSession> {
    return this.request('GET', this.wsPath(workspaceId, `/sessions/${encodeURIComponent(sessionId)}`), wire.session, {
      opts,
    });
  }

  public getSessionFrame(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<Frame> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/sessions/${encodeURIComponent(sessionId)}/frame`),
      FrameSchema,
      { opts },
    );
  }

  public releaseSession(
    workspaceId: string,
    sessionId: string,
    payload: ReleaseSessionPayload,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/sessions/${encodeURIComponent(sessionId)}/release`),
      wire.session,
      { body: { reason: payload.reason }, requireIdempotency: true, opts },
    );
  }

  public async uploadArtifact(
    workspaceId: string,
    payload: UploadArtifactPayload,
    opts?: RequestOptions,
  ): Promise<Artifact> {
    const path = this.wsPath(workspaceId, '/artifacts');
    const url = this.buildUrl(path);
    const formData = new FormData();
    const safeName = sanitizeDownloadFilename(
      payload.filename ?? (payload.file instanceof File ? payload.file.name : 'upload.bin'),
      'upload.bin',
    );
    formData.append('file', payload.file, safeName);
    formData.append('kind', payload.kind);
    formData.append('privacy', payload.privacy);
    if (payload.consent_id) {
      formData.append('consent_id', payload.consent_id);
    }

    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
      'Idempotency-Key': opts?.idempotencyKey ?? generateIdempotencyKey(),
    };
    if (this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: formData,
        signal: opts?.signal,
      });
    } catch (err) {
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/network-unavailable',
        title: 'API server unreachable',
        status: 503,
        detail:
          err instanceof Error
            ? `Unable to upload artifact to configured Z-Operator API (${err.message}).`
            : 'Unable to upload artifact to configured Z-Operator API.',
        instance: path,
        code: 'RUNNER_UNAVAILABLE',
        correlation_id: generateIdempotencyKey(),
      });
    }

    if (!response.ok) {
      const problem = await this.parseErrorResponse(response, path);
      if (response.status === 401) {
        this.csrfToken = null;
        this.onUnauthorized?.(problem);
      }
      throw new ApiError(problem);
    }

    const rawJson = await response.json();
    const parsed = ArtifactSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/contract-mismatch',
        title: 'Artifact upload response mismatch',
        status: 502,
        detail: `Artifact response did not match Document 05 schema (${parsed.error.issues[0]?.path.join('.') || 'root'}).`,
        instance: path,
        code: 'INTERNAL_ERROR',
        correlation_id: response.headers.get('X-Request-Id') ?? generateIdempotencyKey(),
      });
    }
    return parsed.data;
  }

  public getArtifact(workspaceId: string, artifactId: string, opts?: RequestOptions): Promise<Artifact> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/artifacts/${encodeURIComponent(artifactId)}`),
      ArtifactSchema,
      { opts },
    );
  }

  public deleteArtifact(workspaceId: string, artifactId: string, opts?: RequestOptions): Promise<AcceptedOperation> {
    return this.request(
      'DELETE',
      this.wsPath(workspaceId, `/artifacts/${encodeURIComponent(artifactId)}`),
      AcceptedOperationSchema,
      { requireIdempotency: true, opts },
    );
  }

  public async captureSessionFrame(
    workspaceId: string,
    sessionId: string,
    opts?: RequestOptions,
  ): Promise<BrowserSession> {
    const session = await this.getSession(workspaceId, sessionId, opts);
    if (!session.current_url) throw inputProblem('An active session origin is required for capture.');
    const observation = await this.request(
      'POST',
      this.wsPath(workspaceId, `/sessions/${encodeURIComponent(sessionId)}/capture`),
      z.object({ observation_id: z.string(), session_id: z.literal(sessionId), observed_at: z.string() }),
      { body: { origin: session.current_url, page_ref: session.id }, requireIdempotency: true, opts },
    );
    return { ...session, last_frame_at: observation.observed_at };
  }

  public triggerAuthHandoff(workspaceId: string, sessionId: string, opts?: RequestOptions): Promise<BrowserSession> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/sessions/${encodeURIComponent(sessionId)}/auth-handoff`),
      wire.session,
      { body: { reason: 'User requested authentication handoff' }, requireIdempotency: true, opts },
    );
  }

  public listFormMappings(workspaceId: string, runId: string, opts?: RequestOptions): Promise<FormMapping[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/form-mappings`),
      createArrayOrPageSchema(wire.mapping(runId)),
      { opts },
    );
  }

  public updateFormMapping(
    workspaceId: string,
    mappingId: string,
    payload: UpdateFormMappingPayload,
    opts?: RequestOptions,
  ): Promise<FormMapping> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/form-mappings/${encodeURIComponent(mappingId)}`),
      wire.mapping(),
      {
        body: { value_ref: payload.input_reference ? { key: payload.input_reference } : null, status: payload.status },
        opts,
      },
    );
  }

  public async listRunModelRoutes(
    workspaceId: string,
    runId: string,
    opts?: RequestOptions,
  ): Promise<ModelRouteRecord[]> {
    const raw = await this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/model-routes`),
      createArrayOrPageSchema(z.union([ModelRouteRecordSchema, WireRouteRecordSchema])),
      { opts },
    );
    return raw.map((item) => ('route_reason' in item ? normalizeWireRouteRecord(item, runId) : item));
  }

  public listRunAgents(workspaceId: string, runId: string, opts?: RequestOptions): Promise<AgentSubtask[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/agents`),
      createArrayOrPageSchema(wire.agent),
      { opts },
    );
  }

  public listApprovals(
    workspaceId: string,
    params?: { status?: 'pending' | 'history' },
    opts?: RequestOptions,
  ): Promise<Page<ApprovalRequest>> {
    return this.request('GET', this.wsPath(workspaceId, '/approvals'), createPageSchema(wire.approval), {
      query: params,
      opts,
    });
  }

  public getApproval(workspaceId: string, approvalId: string, opts?: RequestOptions): Promise<ApprovalRequest> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/approvals/${encodeURIComponent(approvalId)}`),
      wire.approval,
      { opts },
    );
  }

  public async decideApproval(
    workspaceId: string,
    approvalId: string,
    payload: ApprovalDecisionPayload,
    opts?: RequestOptions,
  ): Promise<ApprovalRequest> {
    const receipt = await this.request(
      'POST',
      this.wsPath(workspaceId, `/approvals/${encodeURIComponent(approvalId)}/decisions`),
      z.object({
        request_id: z.literal(approvalId),
        digest: z.literal(payload.plan_digest),
        decision: z.literal(payload.decision),
      }),
      {
        body: { decision: payload.decision, reason: payload.reason, digest: payload.plan_digest },
        requireIdempotency: true,
        opts,
      },
    );
    return this.getApproval(workspaceId, receipt.request_id, { signal: opts?.signal });
  }

  // --- Milestone 3: Datasets, Reports, History/Replay, Evidence/Verification, Exceptions & Recovery ---

  public listDatasets(
    workspaceId: string,
    params?: { run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<Dataset>> {
    const path = params?.run_id
      ? this.wsPath(workspaceId, `/runs/${encodeURIComponent(params.run_id)}/datasets`)
      : this.wsPath(workspaceId, '/datasets');
    return this.request('GET', path, createPageSchema(wire.dataset), { opts });
  }

  public getDataset(workspaceId: string, datasetId: string, opts?: RequestOptions): Promise<Dataset> {
    return this.request('GET', this.wsPath(workspaceId, `/datasets/${encodeURIComponent(datasetId)}`), wire.dataset, {
      opts,
    });
  }

  public listDatasetRows(
    workspaceId: string,
    datasetId: string,
    params?: {
      status?: string;
      field?: string;
      op?: 'eq' | 'ne' | 'contains' | 'exists';
      value?: string;
      verification?: string;
      cursor?: string;
      limit?: number;
    },
    opts?: RequestOptions,
  ): Promise<Page<DatasetRow>> {
    const statusFilter = params?.status && params.status !== 'all' ? params.status : undefined;
    const effectiveField = params?.field ?? (statusFilter ? 'status' : undefined);
    const effectiveOp = params?.op ?? (statusFilter ? 'eq' : undefined);
    const effectiveValue = params?.value ?? statusFilter;
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/datasets/${encodeURIComponent(datasetId)}/rows`),
      createPageSchema(wire.row),
      {
        query: {
          field: effectiveField,
          op: effectiveOp,
          value: effectiveValue,
          verification: params?.verification === 'all' ? undefined : params?.verification,
          cursor: params?.cursor,
          limit: params?.limit,
        },
        opts,
      },
    );
  }

  public listReports(workspaceId: string, params?: { run_id?: string }, opts?: RequestOptions): Promise<Page<Report>> {
    const path = params?.run_id
      ? this.wsPath(workspaceId, `/runs/${encodeURIComponent(params.run_id)}/reports`)
      : this.wsPath(workspaceId, '/reports');
    return this.request('GET', path, createPageSchema(wire.report), { opts });
  }

  public getReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<Report> {
    return this.request('GET', this.wsPath(workspaceId, `/reports/${encodeURIComponent(reportId)}`), wire.report, {
      opts,
    });
  }

  public async createReport(
    workspaceId: string,
    runId: string,
    payload: CreateReportPayload,
    opts?: RequestOptions,
  ): Promise<Report> {
    const accepted = await this.request(
      'POST',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/reports`),
      AcceptedOperationSchema,
      {
        body: {
          dataset_id: payload.dataset_id,
          format: payload.format,
          parameters: {
            fields: fields(payload.output_fields),
            format: payload.format,
            filters: {
              include_verification_summary: payload.include_verification_summary,
            },
          },
        },
        requireIdempotency: true,
        opts,
      },
    );
    const op = await this.pollOperation(workspaceId, accepted.operation_id, opts);
    const id = op.result_resource_id ?? accepted.resource_id;
    if (!id) throw new Error('Completed report operation returned no report ID.');
    return this.getReport(workspaceId, id, { signal: opts?.signal });
  }

  private async downloadBinary(
    path: string,
    fallbackFilename: string,
    opts?: RequestOptions,
  ): Promise<{
    blob: Blob;
    filename: string;
    mimeType: string;
    sha256: string;
    textPreview: string;
  }> {
    const url = this.buildUrl(path);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept:
            'application/octet-stream, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, text/csv, application/pdf, application/json, application/problem+json',
        },
        credentials: 'include',
        signal: opts?.signal,
      });
    } catch (err) {
      throw new ApiError({
        type: 'https://z-operator.invalid/problems/network-unavailable',
        title: 'API server unreachable',
        status: 503,
        detail:
          err instanceof Error
            ? `Unable to download binary file from configured Z-Operator API (${err.message}).`
            : 'Unable to download binary file from configured Z-Operator API.',
        instance: path,
        code: 'RUNNER_UNAVAILABLE',
        correlation_id: generateIdempotencyKey(),
      });
    }

    if (!response.ok) {
      const problem = await this.parseErrorResponse(response, path);
      if (response.status === 401) {
        this.csrfToken = null;
        this.onUnauthorized?.(problem);
      }
      throw new ApiError(problem);
    }

    const mimeType = (response.headers.get('Content-Type') ?? 'application/octet-stream').split(';')[0].trim();
    const filename = extractFilenameFromDisposition(response.headers.get('Content-Disposition'), fallbackFilename);
    const buffer = await response.arrayBuffer();
    const blob = new Blob([buffer], { type: mimeType });
    const sha256 = await computeSha256Hex(buffer);
    triggerBrowserBlobDownload(blob, filename);

    let textPreview = `Binary download (${buffer.byteLength} bytes, ${mimeType})`;
    if (mimeType.startsWith('text/') || mimeType === 'application/json') {
      try {
        textPreview = new TextDecoder('utf-8').decode(buffer).slice(0, 4096);
      } catch {
        // Keep binary summary
      }
    }

    return { blob, filename, mimeType, sha256, textPreview };
  }

  public async downloadReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<ReportDownload> {
    const path = this.wsPath(workspaceId, `/reports/${encodeURIComponent(reportId)}/download`);
    const result = await this.downloadBinary(path, `report-${reportId.slice(0, 8)}.bin`, opts);
    if (result.mimeType === 'application/json') {
      try {
        const parsed = ReportDownloadSchema.safeParse(JSON.parse(result.textPreview));
        if (parsed.success) return parsed.data;
      } catch {
        // Treat as raw JSON report download
      }
    }
    return {
      report_id: reportId,
      filename: result.filename,
      mime_type: result.mimeType,
      sha256: result.sha256,
      sanitized: true,
      content_preview: result.textPreview,
      generated_at: new Date().toISOString(),
    };
  }

  public deleteReport(workspaceId: string, reportId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/reports/${encodeURIComponent(reportId)}`), null, {
      requireIdempotency: true,
      opts,
    });
  }

  public getRunReplay(workspaceId: string, runId: string, opts?: RequestOptions): Promise<ReplayFrame[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/replay`),
      z.union([
        z.array(wire.replay),
        EventPageSchema.extend({ items: z.array(wire.replay) }).transform((page) => page.items),
      ]),
      { opts },
    );
  }

  public getRunEvidence(workspaceId: string, runId: string, opts?: RequestOptions): Promise<EvidenceItem[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/evidence`),
      createArrayOrPageSchema(wire.evidence),
      { opts },
    );
  }

  public getRunVerification(workspaceId: string, runId: string, opts?: RequestOptions): Promise<VerificationReport> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/verification`),
      wire.verification(runId),
      { opts },
    );
  }

  public async recheckRunVerification(
    workspaceId: string,
    runId: string,
    opts?: RequestOptions,
  ): Promise<VerificationReport> {
    const accepted = await this.request(
      'POST',
      this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/verification`),
      AcceptedOperationSchema,
      { body: { method: 'read_only_recheck' }, requireIdempotency: true, opts },
    );
    await this.pollOperation(workspaceId, accepted.operation_id, opts);
    return this.getRunVerification(workspaceId, runId, { signal: opts?.signal });
  }

  public rerunFromHistory(workspaceId: string, runId: string, opts?: RequestOptions): Promise<Run> {
    return this.request('POST', this.wsPath(workspaceId, `/runs/${encodeURIComponent(runId)}/rerun`), RunSchema, {
      requireIdempotency: true,
      opts,
    });
  }

  public async downloadArtifact(
    workspaceId: string,
    artifactId: string,
    opts?: RequestOptions,
  ): Promise<ArtifactDownload> {
    const path = this.wsPath(workspaceId, `/artifacts/${encodeURIComponent(artifactId)}/download`);
    const result = await this.downloadBinary(path, `artifact-${artifactId.slice(0, 8)}.bin`, opts);
    if (result.mimeType === 'application/json') {
      try {
        const parsed = ArtifactDownloadSchema.safeParse(JSON.parse(result.textPreview));
        if (parsed.success) return parsed.data;
      } catch {
        // Treat as raw JSON artifact download
      }
    }
    return {
      artifact_id: artifactId,
      filename: result.filename,
      mime_type: result.mimeType,
      sha256: result.sha256,
      redacted: true,
      content: result.textPreview,
    };
  }

  public listExceptions(
    workspaceId: string,
    params?: { status?: string; run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<ExceptionItem>> {
    return this.request('GET', this.wsPath(workspaceId, '/exceptions'), createPageSchema(wire.exception), {
      query: params,
      opts,
    });
  }

  public getException(workspaceId: string, exceptionId: string, opts?: RequestOptions): Promise<ExceptionItem> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/exceptions/${encodeURIComponent(exceptionId)}`),
      wire.exception,
      { opts },
    );
  }

  public listExceptionResolutions(
    workspaceId: string,
    exceptionId: string,
    opts?: RequestOptions,
  ): Promise<ExceptionResolution[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/exceptions/${encodeURIComponent(exceptionId)}/resolutions`),
      createArrayOrPageSchema(wire.resolution),
      { opts },
    );
  }

  public async resolveException(
    workspaceId: string,
    exceptionId: string,
    payload: ResolveExceptionPayload,
    opts?: RequestOptions,
  ): Promise<{ exception: ExceptionItem; resolution: ExceptionResolution }> {
    const resolution = await this.request(
      'POST',
      this.wsPath(workspaceId, `/exceptions/${encodeURIComponent(exceptionId)}/resolutions`),
      wire.resolution,
      {
        body: { operation: payload.action, reason: payload.note, patch: payload.corrected_fields },
        requireIdempotency: true,
        opts,
      },
    );
    return { resolution, exception: await this.getException(workspaceId, exceptionId, { signal: opts?.signal }) };
  }

  public listChanges(
    workspaceId: string,
    params?: { run_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<ChangeReceipt>> {
    const path = params?.run_id
      ? this.wsPath(workspaceId, `/runs/${encodeURIComponent(params.run_id)}/changes`)
      : this.wsPath(workspaceId, '/changes');
    return this.request('GET', path, createPageSchema(wire.change), { opts });
  }

  public createRecovery(workspaceId: string, changeId: string, opts?: RequestOptions): Promise<RecoveryPreview> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/changes/${encodeURIComponent(changeId)}/recoveries`),
      wire.recovery,
      { body: {}, requireIdempotency: true, opts },
    );
  }

  public getRecovery(workspaceId: string, recoveryId: string, opts?: RequestOptions): Promise<RecoveryPreview> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/recoveries/${encodeURIComponent(recoveryId)}`),
      wire.recovery,
      { opts },
    );
  }

  public async executeRecovery(
    workspaceId: string,
    recoveryId: string,
    opts?: RequestOptions,
  ): Promise<{ recovery: RecoveryPreview; run: Run }> {
    if (!opts?.reviewedDigest) throw inputProblem('Review the recovery preview before executing.');
    const accepted = await this.request(
      'POST',
      this.wsPath(workspaceId, `/recoveries/${encodeURIComponent(recoveryId)}/execute`),
      AcceptedOperationSchema,
      { body: { digest: opts.reviewedDigest }, requireIdempotency: true, opts },
    );
    const op = await this.pollOperation(workspaceId, accepted.operation_id, opts);
    const read = { signal: opts.signal };
    const recovery = await this.getRecovery(workspaceId, recoveryId, read);
    const runId = recovery.executed_run_id ?? op.result_resource_id;
    if (!runId) throw new Error('Recovery operation returned no run ID.');
    return { recovery, run: await this.getRun(workspaceId, runId, read) };
  }

  public rejectRecovery(
    workspaceId: string,
    recoveryId: string,
    payload: RejectRecoveryPayload,
    opts?: RequestOptions,
  ): Promise<RecoveryPreview> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/recoveries/${encodeURIComponent(recoveryId)}/reject`),
      wire.recovery,
      { body: payload, requireIdempotency: true, opts },
    );
  }

  // --- Milestone 4: Workflows, Templates, Recordings, Schedules, Goals, Employees, Skills, Discovery & Corrections ---

  private async enrichWorkflowWithVersions(
    workspaceId: string,
    workflow: Workflow,
    opts?: { statusFilter?: string; siteById?: Map<string, string>; signal?: AbortSignal },
  ): Promise<Workflow> {
    if (workflow.latest_version_id && workflow.published_versions) return workflow;
    const versions = await this.listWorkflowVersions(workspaceId, workflow.id, { signal: opts?.signal });
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    const publishedVersions = sorted
      .filter((v) => v.status === 'published')
      .map((v) => ({ id: v.id, version: v.version }));
    const latest =
      opts?.statusFilter === 'published' ? (sorted.find((v) => v.status === 'published') ?? sorted[0]) : sorted[0];
    if (!latest) {
      return {
        ...workflow,
        published_version_id: null,
        published_version_number: null,
        published_versions: [],
      };
    }
    const nodeOrigin =
      latest.nodes.find((n) => n.site_origin)?.site_origin ||
      (latest.nodes.find((n) => n.site_id)?.site_id
        ? (opts?.siteById?.get(String(latest.nodes.find((n) => n.site_id)?.site_id)) ?? '')
        : '');
    return {
      ...workflow,
      site_origin: workflow.site_origin || nodeOrigin,
      latest_version_id: latest.id,
      latest_version_number: latest.version,
      step_count: latest.nodes.length,
      published_version_id: publishedVersions[0]?.id ?? null,
      published_version_number: publishedVersions[0]?.version ?? null,
      published_versions: publishedVersions,
    };
  }

  public async listWorkflows(
    workspaceId: string,
    params?: { status?: string },
    opts?: RequestOptions,
  ): Promise<Page<Workflow>> {
    const statusQuery = params?.status && params.status !== 'all' ? params.status : undefined;
    const collected: Workflow[] = [];
    let cursor: string | undefined;
    let lastPage: Page<Workflow> = { items: [], next_cursor: null, has_more: false };

    for (let pageIdx = 0; pageIdx < 10; pageIdx += 1) {
      const page = await this.request('GET', this.wsPath(workspaceId, '/workflows'), createPageSchema(wire.workflow), {
        query: { status: statusQuery, cursor },
        opts,
      });
      collected.push(...page.items);
      lastPage = page;
      if (!page.has_more || !page.next_cursor) break;
      cursor = page.next_cursor;
    }

    let siteById: Map<string, string> | undefined;
    if (collected.length > 0) {
      try {
        const sites = await this.listSites(workspaceId, {}, { signal: opts?.signal });
        siteById = new Map(sites.items.map((s) => [s.id, s.origin]));
      } catch {
        siteById = undefined;
      }
    }

    const items = await Promise.all(
      collected.map((workflow) =>
        this.enrichWorkflowWithVersions(workspaceId, workflow, {
          statusFilter: statusQuery,
          siteById,
          signal: opts?.signal,
        }),
      ),
    );
    return { ...lastPage, items, next_cursor: null, has_more: false };
  }

  public async createWorkflow(
    workspaceId: string,
    payload: CreateWorkflowPayload,
    opts?: RequestOptions,
  ): Promise<Workflow> {
    const created = await this.request('POST', this.wsPath(workspaceId, '/workflows'), wire.workflow, {
      body: { name: payload.name, description: payload.description },
      requireIdempotency: true,
      opts,
    });

    let matchedSiteId: string | null = null;
    let resolvedOrigin = payload.site_origin?.trim() ?? '';
    try {
      const sites = await this.listSites(workspaceId, { enabled: true }, { signal: opts?.signal });
      const matched = resolvedOrigin
        ? sites.items.find((s) => s.origin === resolvedOrigin)
        : sites.items[0];
      if (matched) {
        matchedSiteId = matched.id;
        resolvedOrigin = matched.origin;
      }
    } catch {
      // Leave site unbound if workspace has no readable enabled sites yet.
    }

    const initialNodes: WorkflowNode[] = resolvedOrigin
      ? [
          {
            key: 'step_navigate_1',
            kind: 'navigate',
            title: 'Navigate',
            subtitle: resolvedOrigin,
            depends_on: [],
            site_id: matchedSiteId,
            site_origin: resolvedOrigin,
            max_items: null,
            fields: [],
            condition_expr: null,
            wait_seconds: null,
            output_format: null,
            risk: 'read',
          },
          {
            key: 'step_extract_2',
            kind: 'extract',
            title: 'Extract rows',
            subtitle: 'enquiry_id, status',
            depends_on: ['step_navigate_1'],
            site_id: matchedSiteId,
            site_origin: resolvedOrigin,
            max_items: 500,
            fields: ['enquiry_id', 'status'],
            condition_expr: null,
            wait_seconds: null,
            output_format: null,
            risk: 'read',
          },
          {
            key: 'step_verify_3',
            kind: 'verify',
            title: 'Verify',
            subtitle: 'count and coverage',
            depends_on: ['step_extract_2'],
            site_id: matchedSiteId,
            site_origin: resolvedOrigin,
            max_items: null,
            fields: ['enquiry_id', 'status'],
            condition_expr: null,
            wait_seconds: null,
            output_format: null,
            risk: 'read',
          },
        ]
      : [];

    const v1 = await this.createWorkflowVersion(
      workspaceId,
      created.id,
      {
        nodes: initialNodes,
        input_fields: [],
        output_fields: initialNodes.length > 0 ? ['enquiry_id', 'status'] : [],
      },
      { idempotencyKey: generateIdempotencyKey(), signal: opts?.signal },
    );

    return {
      ...created,
      site_origin: resolvedOrigin,
      latest_version_id: v1.id,
      latest_version_number: v1.version,
      published_version_id: null,
      published_version_number: null,
      published_versions: [],
      step_count: v1.nodes.length,
    };
  }

  public async getWorkflow(workspaceId: string, workflowId: string, opts?: RequestOptions): Promise<Workflow> {
    const wf = await this.request(
      'GET',
      this.wsPath(workspaceId, `/workflows/${encodeURIComponent(workflowId)}`),
      wire.workflow,
      { opts },
    );
    try {
      const sites = await this.listSites(workspaceId, {}, { signal: opts?.signal });
      const siteById = new Map(sites.items.map((s) => [s.id, s.origin]));
      return await this.enrichWorkflowWithVersions(workspaceId, wf, { siteById, signal: opts?.signal });
    } catch {
      return wf;
    }
  }

  public updateWorkflow(
    workspaceId: string,
    workflowId: string,
    payload: UpdateWorkflowPayload,
    opts?: RequestOptions,
  ): Promise<Workflow> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/workflows/${encodeURIComponent(workflowId)}`),
      wire.workflow,
      { body: payload, opts },
    );
  }

  public cloneWorkflow(
    workspaceId: string,
    workflowId: string,
    payload: { version_id: string; name: string },
    opts?: RequestOptions,
  ): Promise<Workflow> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/workflows/${encodeURIComponent(workflowId)}/clone`),
      wire.workflow,
      { body: payload, requireIdempotency: true, opts },
    );
  }

  public listWorkflowVersions(
    workspaceId: string,
    workflowId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/workflows/${encodeURIComponent(workflowId)}/versions`),
      createArrayOrPageSchema(wire.version),
      { opts },
    );
  }

  public createWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    payload: UpdateWorkflowVersionPayload,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/workflows/${encodeURIComponent(workflowId)}/versions`),
      wire.version,
      {
        body: workflowBody(payload),
        requireIdempotency: true,
        opts,
      },
    );
  }

  public getWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    return this.request(
      'GET',
      this.wsPath(
        workspaceId,
        `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}`,
      ),
      wire.version,
      { opts },
    );
  }

  public async updateWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    payload: UpdateWorkflowVersionPayload,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    const source = payload.source ?? await this.getWorkflowVersion(workspaceId, workflowId, versionId, { signal: opts?.signal });
    if (source.id !== versionId || source.workflow_id !== workflowId || !source.graph) {
      throw inputProblem('Reload this workflow version before saving.');
    }
    return this.request(
      'PATCH',
      this.wsPath(
        workspaceId,
        `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}`,
      ),
      wire.version,
      {
        body: workflowBody({ ...payload, source }),
        opts,
      },
    );
  }

  public validateWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowValidation> {
    return this.request(
      'POST',
      this.wsPath(
        workspaceId,
        `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}/validate`,
      ),
      wire.validation,
      { body: {}, requireIdempotency: true, opts },
    );
  }

  public publishWorkflowVersion(
    workspaceId: string,
    workflowId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<WorkflowVersion> {
    return this.request(
      'POST',
      this.wsPath(
        workspaceId,
        `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}/publish`,
      ),
      wire.version,
      { body: {}, requireIdempotency: true, opts },
    );
  }

  public listTemplates(
    workspaceId: string,
    params?: { category?: string; search?: string },
    opts?: RequestOptions,
  ): Promise<Page<WorkflowTemplate>> {
    return this.request('GET', this.wsPath(workspaceId, '/templates'), createPageSchema(wire.template), {
      query: { category: params?.category, search: params?.search },
      opts,
    });
  }

  public createTemplate(
    workspaceId: string,
    payload: CreateTemplatePayload,
    opts?: RequestOptions,
  ): Promise<WorkflowTemplate> {
    return this.request('POST', this.wsPath(workspaceId, '/templates'), wire.template, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public updateTemplate(
    workspaceId: string,
    templateId: string,
    payload: UpdateTemplatePayload,
    opts?: RequestOptions,
  ): Promise<WorkflowTemplate> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/templates/${encodeURIComponent(templateId)}`),
      wire.template,
      { body: payload, opts },
    );
  }

  public instantiateTemplate(
    workspaceId: string,
    templateId: string,
    payload: { name: string },
    opts?: RequestOptions,
  ): Promise<Workflow> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/templates/${encodeURIComponent(templateId)}/instantiate`),
      wire.workflow,
      { body: payload, requireIdempotency: true, opts },
    );
  }

  public listRecordings(workspaceId: string, opts?: RequestOptions): Promise<Page<Recording>> {
    return this.request('GET', this.wsPath(workspaceId, '/recordings'), createPageSchema(wire.recording), { opts });
  }

  public async createRecording(
    workspaceId: string,
    payload: CreateRecordingPayload,
    opts?: RequestOptions,
  ): Promise<Recording> {
    const consent = (await this.listConsents(workspaceId, { signal: opts?.signal })).find(
      (c) => c.kind === 'tab_recording',
    );
    if (!consent?.granted) throw inputProblem('Active tab recording consent is required.');
    return this.request('POST', this.wsPath(workspaceId, '/recordings'), wire.recording, {
      body: { ...payload, consent_id: consent.id },
      requireIdempotency: true,
      opts,
    });
  }

  public listRecordingEvents(
    workspaceId: string,
    recordingId: string,
    opts?: RequestOptions,
  ): Promise<RecordingEvent[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/recordings/${encodeURIComponent(recordingId)}/events`),
      createArrayOrPageSchema(wire.event),
      { opts },
    );
  }

  public stopRecording(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<Recording> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/recordings/${encodeURIComponent(recordingId)}/stop`),
      wire.recording,
      { body: {}, requireIdempotency: true, opts },
    );
  }

  public async convertRecording(
    workspaceId: string,
    recordingId: string,
    payload: ConvertRecordingPayload,
    opts?: RequestOptions,
  ): Promise<{ recording: Recording; workflow: Workflow }> {
    const workflow = await this.request(
      'POST',
      this.wsPath(workspaceId, `/recordings/${encodeURIComponent(recordingId)}/convert`),
      wire.workflow,
      { body: { name: payload.name }, requireIdempotency: true, opts },
    );
    const page = await this.listRecordings(workspaceId, { signal: opts?.signal });
    const recording = page.items.find((r) => r.id === recordingId);
    if (!recording) throw new Error('Workflow created, but the converted recording could not be reloaded.');
    return { recording, workflow };
  }

  public deleteRecording(workspaceId: string, recordingId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/recordings/${encodeURIComponent(recordingId)}`), null, {
      opts,
    });
  }

  public listSchedules(workspaceId: string, opts?: RequestOptions): Promise<Page<Schedule>> {
    return this.request('GET', this.wsPath(workspaceId, '/schedules'), createPageSchema(wire.schedule), { opts });
  }

  public createSchedule(workspaceId: string, payload: CreateSchedulePayload, opts?: RequestOptions): Promise<Schedule> {
    return this.request('POST', this.wsPath(workspaceId, '/schedules'), wire.schedule, {
      body: scheduleBody(payload),
      requireIdempotency: true,
      opts,
    });
  }

  public getSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<Schedule> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/schedules/${encodeURIComponent(scheduleId)}`),
      wire.schedule,
      { opts },
    );
  }

  public async updateSchedule(
    workspaceId: string,
    scheduleId: string,
    payload: UpdateSchedulePayload,
    opts?: RequestOptions,
  ): Promise<Schedule> {
    const source = payload.source ?? (payload.misfire_policy
      ? await this.getSchedule(workspaceId, scheduleId, { signal: opts?.signal })
      : undefined);
    if (source && (source.id !== scheduleId || source.workspace_id !== workspaceId || (payload.misfire_policy && !source.config))) {
      throw inputProblem('Reload this schedule before saving.');
    }
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/schedules/${encodeURIComponent(scheduleId)}`),
      wire.schedule,
      { body: scheduleBody({ ...payload, source }), opts },
    );
  }

  public deleteSchedule(workspaceId: string, scheduleId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/schedules/${encodeURIComponent(scheduleId)}`), null, {
      opts,
    });
  }

  public listScheduleOccurrences(
    workspaceId: string,
    scheduleId: string,
    opts?: RequestOptions,
  ): Promise<ScheduleOccurrence[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/schedules/${encodeURIComponent(scheduleId)}/occurrences`),
      createArrayOrPageSchema(wire.occurrence),
      { opts },
    );
  }

  public testTriggerSchedule(
    workspaceId: string,
    scheduleId: string,
    opts?: RequestOptions,
  ): Promise<{ occurrence: ScheduleOccurrence; simulation?: Simulation }> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/schedules/${encodeURIComponent(scheduleId)}/test-trigger`),
      wire.occurrence.transform((occurrence) => ({ occurrence })),
      { body: { dry_run: true }, requireIdempotency: true, opts },
    );
  }

  public generateScheduleWebhookKey(
    workspaceId: string,
    scheduleId: string,
    opts?: RequestOptions,
  ): Promise<ScheduleWebhookKey> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/schedules/${encodeURIComponent(scheduleId)}/webhook-key`),
      wire.webhook,
      { body: {}, opts },
    );
  }

  public listGoals(workspaceId: string, opts?: RequestOptions): Promise<Page<GoalMonitor>> {
    return this.request('GET', this.wsPath(workspaceId, '/goals'), createPageSchema(wire.goal), { opts });
  }

  public createGoal(workspaceId: string, payload: CreateGoalPayload, opts?: RequestOptions): Promise<GoalMonitor> {
    return this.request('POST', this.wsPath(workspaceId, '/goals'), wire.goal, {
      body: goalBody(payload),
      requireIdempotency: true,
      opts,
    });
  }

  public getGoal(workspaceId: string, goalId: string, opts?: RequestOptions): Promise<GoalMonitor> {
    return this.request('GET', this.wsPath(workspaceId, `/goals/${encodeURIComponent(goalId)}`), wire.goal, {
      opts,
    });
  }

  public updateGoal(
    workspaceId: string,
    goalId: string,
    payload: UpdateGoalPayload,
    opts?: RequestOptions,
  ): Promise<GoalMonitor> {
    return this.request('PATCH', this.wsPath(workspaceId, `/goals/${encodeURIComponent(goalId)}`), wire.goal, {
      body: goalBody(payload),
      opts,
    });
  }

  public listGoalChecks(workspaceId: string, goalId: string, opts?: RequestOptions): Promise<MonitorCheck[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/goals/${encodeURIComponent(goalId)}/checks`),
      createArrayOrPageSchema(wire.monitor),
      { opts },
    );
  }

  public listEmployees(workspaceId: string, opts?: RequestOptions): Promise<Page<DigitalEmployee>> {
    return this.request('GET', this.wsPath(workspaceId, '/employees'), createPageSchema(wire.employee), {
      opts,
    });
  }

  public async createEmployee(
    workspaceId: string,
    payload: CreateEmployeePayload,
    opts?: RequestOptions,
  ): Promise<DigitalEmployee> {
    const [workflows, sites] = await Promise.all([
      this.listWorkflows(workspaceId, {}, opts),
      this.listSites(workspaceId, { enabled: true }, opts),
    ]);
    const workflow = workflows.items.find(
      (w) =>
        w.latest_version_id === payload.workflow_version_id ||
        w.published_version_id === payload.workflow_version_id ||
        (w.published_versions ?? []).some((pv) => pv.id === payload.workflow_version_id),
    );
    const site = sites.items.find((s) => s.origin === payload.site_origin && s.enabled);
    if (!workflow || !site) throw inputProblem('Select a workflow and enabled workspace site.');
    return this.request('POST', this.wsPath(workspaceId, '/employees'), wire.employee, {
      body: {
        name: payload.name,
        goal: payload.goal,
        allowed_scope: { workflow_ids: [workflow.id], site_ids: [site.id], read_only: true },
        limits: {
          max_steps: payload.max_steps ?? 40,
          max_items: payload.max_items ?? 500,
          max_pages: 10,
          timeout_seconds: 600,
          max_model_calls: 20,
          max_browser_seconds: 480,
        },
      },
      requireIdempotency: true,
      opts,
    });
  }

  public getEmployee(workspaceId: string, employeeId: string, opts?: RequestOptions): Promise<DigitalEmployee> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/employees/${encodeURIComponent(employeeId)}`),
      wire.employee,
      { opts },
    );
  }

  public updateEmployee(
    workspaceId: string,
    employeeId: string,
    payload: UpdateEmployeePayload,
    opts?: RequestOptions,
  ): Promise<DigitalEmployee> {
    const hasLimits = payload.max_steps !== undefined || payload.max_items !== undefined;
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/employees/${encodeURIComponent(employeeId)}`),
      wire.employee,
      {
        body: {
          name: payload.name,
          goal: payload.goal,
          status: payload.status,
          ...(hasLimits
            ? {
                limits: {
                  max_steps: payload.max_steps ?? 40,
                  max_pages: 10,
                  max_items: payload.max_items ?? 500,
                  timeout_seconds: 600,
                  max_model_calls: 20,
                  max_browser_seconds: 480,
                },
              }
            : {}),
        },
        opts,
      },
    );
  }

  public listEmployeeRuns(workspaceId: string, employeeId: string, opts?: RequestOptions): Promise<Run[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/employees/${encodeURIComponent(employeeId)}/runs`),
      createArrayOrPageSchema(RunSchema),
      { opts },
    );
  }

  public listSkills(workspaceId: string, opts?: RequestOptions): Promise<Page<Skill>> {
    return this.request('GET', this.wsPath(workspaceId, '/skills'), createPageSchema(wire.skill), { opts });
  }

  public createSkill(workspaceId: string, payload: CreateSkillPayload, opts?: RequestOptions): Promise<Skill> {
    return this.request('POST', this.wsPath(workspaceId, '/skills'), wire.skill, {
      body: { site_id: payload.site_id, name: payload.name },
      requireIdempotency: true,
      opts,
    });
  }

  public updateSkill(
    workspaceId: string,
    skillId: string,
    payload: { name?: string; status?: 'disabled' | 'archived' },
    opts?: RequestOptions,
  ): Promise<Skill> {
    return this.request('PATCH', this.wsPath(workspaceId, `/skills/${encodeURIComponent(skillId)}`), wire.skill, {
      body: payload,
      opts,
    });
  }

  public listSkillVersions(workspaceId: string, skillId: string, opts?: RequestOptions): Promise<SkillVersion[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/skills/${encodeURIComponent(skillId)}/versions`),
      createArrayOrPageSchema(wire.skillVersion),
      { opts },
    );
  }

  public createSkillVersion(
    workspaceId: string,
    skillId: string,
    payload: CreateSkillVersionPayload,
    opts?: RequestOptions,
  ): Promise<SkillVersion> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/skills/${encodeURIComponent(skillId)}/versions`),
      wire.skillVersion,
      {
        body: {
          correction_id: payload.correction_id,
          matcher: { task_kind: payload.task_kind, field_keys: payload.field_keys },
          rules: { summary: payload.rule_summary },
        },
        requireIdempotency: true,
        opts,
      },
    );
  }

  public testSkillVersion(
    workspaceId: string,
    skillId: string,
    versionId: string,
    opts?: RequestOptions,
  ): Promise<SkillVersion> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/skills/${encodeURIComponent(skillId)}/versions/${encodeURIComponent(versionId)}/test`),
      wire.skillVersion,
      { body: {}, requireIdempotency: true, opts },
    );
  }

  public approveSkillVersion(
    workspaceId: string,
    skillId: string,
    versionId: string,
    payload: { digest: string },
    opts?: RequestOptions,
  ): Promise<SkillVersion> {
    return this.request(
      'POST',
      this.wsPath(
        workspaceId,
        `/skills/${encodeURIComponent(skillId)}/versions/${encodeURIComponent(versionId)}/approve`,
      ),
      wire.skillVersion,
      { body: payload, requireIdempotency: true, opts },
    );
  }

  private readonly consentResponseSchema = z
    .union([
      ConsentRecordSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        created_at: z.string(),
        kind: z.string(),
        decision: z.enum(['grant', 'withdraw']),
        scope: z.record(z.string(), z.unknown()).optional(),
        expires_at: z.string().nullable().optional(),
      }),
    ])
    .transform((raw): ConsentRecord => {
      if ('granted' in raw) return raw;
      const kindMap: Record<string, ConsentRecord['kind']> = {
        voice: 'voice_capture',
        voice_capture: 'voice_capture',
        recording: 'tab_recording',
        tab_recording: 'tab_recording',
        discovery: 'discovery',
        correction: 'correction_learning',
        correction_learning: 'correction_learning',
      };
      return ConsentRecordSchema.parse({
        id: raw.id,
        workspace_id: raw.workspace_id,
        kind: kindMap[raw.kind] ?? 'discovery',
        granted: raw.decision === 'grant',
        scope_label: raw.scope?.provider ? `Provider: ${String(raw.scope.provider)}` : 'Workspace scope',
        updated_at: raw.created_at,
      });
    });

  public listConsents(workspaceId: string, opts?: RequestOptions): Promise<ConsentRecord[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, '/consents'),
      createArrayOrPageSchema(this.consentResponseSchema),
      {
        opts,
      },
    );
  }

  public listDiscoveryCandidates(workspaceId: string, opts?: RequestOptions): Promise<Page<DiscoveryCandidate>> {
    return this.request('GET', this.wsPath(workspaceId, '/discovery/candidates'), createPageSchema(wire.candidate), {
      opts,
    });
  }

  public async decideDiscoveryCandidate(
    workspaceId: string,
    candidateId: string,
    payload: { decision: 'accept' | 'dismiss'; name?: string },
    opts?: RequestOptions,
  ): Promise<{ candidate: DiscoveryCandidate; workflow?: Workflow }> {
    const candidate = await this.request(
      'POST',
      this.wsPath(workspaceId, `/discovery/candidates/${encodeURIComponent(candidateId)}/decision`),
      wire.candidate,
      { body: payload, requireIdempotency: true, opts },
    );
    return {
      candidate,
      workflow: candidate.workflow_id
        ? await this.getWorkflow(workspaceId, candidate.workflow_id, { signal: opts?.signal })
        : undefined,
    };
  }

  private readonly deletionJobResponseSchema = z
    .union([
      DeletionJobSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        resource_kind: z.string(),
        state: z.string(),
        removed_count: z.number().int().nonnegative().default(0),
        reason: z.string(),
        created_at: z.string(),
      }),
    ])
    .transform((raw): DeletionJob => {
      const state: DeletionJob['state'] =
        raw.state === 'pending' || raw.state === 'running' || raw.state === 'completed' || raw.state === 'failed'
          ? raw.state
          : 'failed';
      return DeletionJobSchema.parse({
        id: raw.id,
        workspace_id: raw.workspace_id,
        resource_kind: raw.resource_kind,
        state,
        removed_count: raw.removed_count,
        reason: raw.reason,
        created_at: raw.created_at,
      });
    });

  public requestDeletion(
    workspaceId: string,
    payload: { resource_kind: string; reason: string },
    opts?: RequestOptions,
  ): Promise<DeletionJob> {
    const wireKindMap: Record<string, string> = {
      ephemeral_frames: 'artifact',
      artifact: 'artifact',
      recording: 'recording',
      voice_transcript: 'voice_transcript',
      discovery_signals: 'discovery_signals',
      dataset: 'dataset',
      report: 'report',
    };
    return this.request('POST', this.wsPath(workspaceId, '/deletions'), this.deletionJobResponseSchema, {
      body: {
        resource_kind: wireKindMap[payload.resource_kind] ?? 'artifact',
        reason: payload.reason,
      },
      requireIdempotency: true,
      opts,
    });
  }

  public listCorrections(workspaceId: string, opts?: RequestOptions): Promise<Page<CorrectionRecord>> {
    return this.request('GET', this.wsPath(workspaceId, '/corrections'), createPageSchema(wire.correction), {
      opts,
    });
  }

  public async createCorrection(
    workspaceId: string,
    payload: CreateCorrectionPayload,
    opts?: RequestOptions,
  ): Promise<CorrectionRecord> {
    const consent = (await this.listConsents(workspaceId, { signal: opts?.signal })).find(
      (c) => c.kind === 'correction_learning',
    );
    if (!consent?.granted) throw inputProblem('Active correction learning consent is required.');
    return this.request('POST', this.wsPath(workspaceId, '/corrections'), wire.correction, {
      body: {
        run_id: payload.run_id,
        consent_id: consent.id,
        reusable: payload.persistence === 'reusable_rule',
        correction: {
          incorrect_mapping: payload.incorrect_mapping,
          correct_mapping: payload.correct_mapping,
          persistence: payload.persistence,
          scope_label: payload.scope_label,
          site_origin: payload.site_origin,
        },
      },
      requireIdempotency: true,
      opts,
    });
  }

  public updateCorrection(
    workspaceId: string,
    correctionId: string,
    payload: { status: 'accepted' | 'rejected' | 'withdrawn' },
    opts?: RequestOptions,
  ): Promise<CorrectionRecord> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/corrections/${encodeURIComponent(correctionId)}`),
      wire.correction,
      { body: payload, opts },
    );
  }

  // --- Milestone 5: Analytics, Notifications, Settings, Governance & Extension (AN01–X05) ---

  public updateMe(payload: UpdateMePayload, opts?: RequestOptions): Promise<User> {
    return this.request('PATCH', '/api/v1/auth/me', UserSchema, { body: payload, opts });
  }

  public listUsage(
    workspaceId: string,
    params?: { from?: string; to?: string; metric?: string },
    opts?: RequestOptions,
  ): Promise<Page<UsageRecord>> {
    const query = params
      ? { ...params, from: this.normalizeWindowParam(params.from), to: this.normalizeWindowParam(params.to) }
      : undefined;
    return this.request('GET', this.wsPath(workspaceId, '/usage'), createPageSchema(UsageRecordSchema), {
      query,
      opts,
    });
  }

  public listRoiBaselines(
    workspaceId: string,
    params?: { workflow_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<RoiBaseline>> {
    return this.request('GET', this.wsPath(workspaceId, '/roi/baselines'), createPageSchema(RoiBaselineSchema), {
      query: params,
      opts,
    });
  }

  public createRoiBaseline(
    workspaceId: string,
    payload: CreateRoiBaselinePayload,
    opts?: RequestOptions,
  ): Promise<RoiBaseline> {
    return this.request('POST', this.wsPath(workspaceId, '/roi/baselines'), RoiBaselineSchema, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public updateRoiBaseline(
    workspaceId: string,
    baselineId: string,
    payload: UpdateRoiBaselinePayload,
    opts?: RequestOptions,
  ): Promise<RoiBaseline> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/roi/baselines/${encodeURIComponent(baselineId)}`),
      RoiBaselineSchema,
      { body: payload, opts },
    );
  }

  public exportRoiSummary(
    workspaceId: string,
    payload: { from?: string; to?: string; workflow_id?: string; format: ReportFormat },
    opts?: RequestOptions,
  ): Promise<RoiExportResult> {
    const body = {
      ...payload,
      from: this.normalizeWindowParam(payload.from),
      to: this.normalizeWindowParam(payload.to),
    };
    return this.request('POST', this.wsPath(workspaceId, '/roi/export'), RoiExportResultSchema, {
      body,
      requireIdempotency: true,
      opts,
    });
  }

  public markNotificationRead(
    workspaceId: string,
    notificationId: string,
    opts?: RequestOptions,
  ): Promise<Notification> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/notifications/${encodeURIComponent(notificationId)}/read`),
      NotificationSchema,
      { body: {}, requireIdempotency: true, opts },
    );
  }

  public markAllNotificationsRead(
    workspaceId: string,
    payload: { through: string },
    opts?: RequestOptions,
  ): Promise<{ updated: number }> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, '/notifications/read-all'),
      z.object({ updated: z.number().int().nonnegative() }),
      { body: payload, requireIdempotency: true, opts },
    );
  }

  private readonly notificationPreferenceResponseSchema = z
    .object({
      channel: z.enum(['in_app', 'email', 'webhook']),
      label: z.string(),
      enabled: z.boolean(),
      available: z.boolean(),
      availability_note: z.string(),
      config: z.object({
        frequency: z.enum(['instant', 'digest']),
        target_label: z.string().nullable().optional(),
      }),
      revision: z.string(),
    })
    .transform(
      (raw): NotificationPreference =>
        NotificationPreferenceSchema.parse({
          ...raw,
          config: {
            frequency: raw.config.frequency,
            ...(raw.config.target_label ? { target_label: raw.config.target_label } : {}),
          },
        }),
    );

  public listNotificationPreferences(workspaceId: string, opts?: RequestOptions): Promise<NotificationPreference[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, '/notification-preferences'),
      createArrayOrPageSchema(this.notificationPreferenceResponseSchema),
      { opts },
    );
  }

  public updateNotificationPreference(
    workspaceId: string,
    channel: 'in_app' | 'email' | 'webhook',
    payload: { enabled: boolean; config: { frequency: 'instant' | 'digest'; target_label?: string } },
    opts?: RequestOptions,
  ): Promise<NotificationPreference> {
    return this.request(
      'PUT',
      this.wsPath(workspaceId, `/notification-preferences/${encodeURIComponent(channel)}`),
      this.notificationPreferenceResponseSchema,
      { body: payload, opts },
    );
  }

  public async getModelPreferences(
    workspaceId: string,
    params?: { scope?: 'member' | 'workspace' },
    opts?: RequestOptions,
  ): Promise<ModelPreference> {
    const raw = await this.request(
      'GET',
      this.wsPath(workspaceId, '/models/preferences'),
      z.union([ModelPreferenceSchema, WireModelPreferenceSchema]),
      {
        query: params,
        opts,
      },
    );
    if ('member_id' in raw) {
      const scopeKey = raw.member_id ? 'member' : 'workspace';
      this.prefLimitsCache.set(`${workspaceId}:${scopeKey}`, raw.limits);
      return normalizeWireModelPreference(raw);
    }
    return raw;
  }

  public async updateModelPreferences(
    workspaceId: string,
    payload: UpdateModelPreferencePayload,
    opts?: RequestOptions,
  ): Promise<ModelPreference> {
    const prefToWire: Record<string, 'auto' | 'local' | 'explicit'> = {
      intelligent_auto: 'auto',
      local_inference: 'local',
      explicit_model: 'explicit',
      auto: 'auto',
      local: 'local',
      explicit: 'explicit',
    };
    const cachedLimits = this.prefLimitsCache.get(`${workspaceId}:${payload.scope}`);
    const wireBody: Record<string, unknown> = {
      scope: payload.scope,
      preference: prefToWire[payload.preference] ?? 'auto',
      model_id: payload.model_id ?? null,
      inference_mode: payload.inference_mode,
      allowed_providers: payload.allowed_providers.map((p) => (p === 'local-ollama' ? 'ollama' : p)),
    };
    if (cachedLimits) {
      wireBody.limits = cachedLimits;
    }
    const raw = await this.request(
      'PUT',
      this.wsPath(workspaceId, '/models/preferences'),
      z.union([ModelPreferenceSchema, WireModelPreferenceSchema]),
      {
        body: wireBody,
        opts,
      },
    );
    if ('member_id' in raw) {
      const scopeKey = raw.member_id ? 'member' : 'workspace';
      this.prefLimitsCache.set(`${workspaceId}:${scopeKey}`, raw.limits);
      return normalizeWireModelPreference(raw);
    }
    return raw;
  }

  public async listProviders(workspaceId: string, opts?: RequestOptions): Promise<Page<ProviderConnection>> {
    const raw = await this.request(
      'GET',
      this.wsPath(workspaceId, '/providers'),
      createPageSchema(z.union([ProviderConnectionSchema, WireProviderSchema])),
      { opts },
    );
    return {
      ...raw,
      items: raw.items.map((item) => {
        if ('status' in item) {
          this.providerQuotaCache.set(`${workspaceId}:${item.provider}`, item.quota_config);
          return normalizeWireProvider(item);
        }
        return item;
      }),
    };
  }

  public async updateProvider(
    workspaceId: string,
    provider: string,
    payload: UpdateProviderPayload,
    opts?: RequestOptions,
  ): Promise<ProviderConnection> {
    const cachedQuota = this.providerQuotaCache.get(`${workspaceId}:${provider}`);
    const wireBody: Record<string, unknown> = {
      enabled: payload.enabled,
      allowed_classes: payload.allowed_classes,
    };
    if (cachedQuota && Object.keys(cachedQuota).length > 0) {
      wireBody.quota_config = cachedQuota;
    }
    const raw = await this.request(
      'PUT',
      this.wsPath(workspaceId, `/providers/${encodeURIComponent(provider)}`),
      z.union([ProviderConnectionSchema, WireProviderSchema]),
      { body: wireBody, opts },
    );
    if ('status' in raw) {
      this.providerQuotaCache.set(`${workspaceId}:${raw.provider}`, raw.quota_config);
      return normalizeWireProvider(raw);
    }
    return raw;
  }

  public async verifyProvider(
    workspaceId: string,
    provider: string,
    opts?: RequestOptions,
  ): Promise<ProviderConnection> {
    const res = await this.request(
      'POST',
      this.wsPath(workspaceId, `/providers/${encodeURIComponent(provider)}/verify`),
      z.union([AcceptedOperationSchema, ProviderConnectionSchema, WireProviderSchema]),
      { body: {}, requireIdempotency: true, opts },
    );
    if ('operation_id' in res) {
      await this.pollOperation(workspaceId, res.operation_id, opts);
      const page = await this.listProviders(workspaceId, opts);
      const found = page.items.find((p) => p.provider === provider);
      if (!found) {
        throw new ApiError({
          type: 'https://z-operator.invalid/problems/not-found',
          title: 'Provider not found',
          status: 404,
          detail: `Provider "${provider}" was not found after verification completed.`,
          instance: this.wsPath(workspaceId, `/providers/${encodeURIComponent(provider)}`),
          code: 'NOT_FOUND',
          correlation_id: res.operation_id,
        });
      }
      return found;
    }
    return 'status' in res ? normalizeWireProvider(res) : res;
  }

  public listCredentials(
    workspaceId: string,
    params?: { site_id?: string },
    opts?: RequestOptions,
  ): Promise<Page<CredentialRef>> {
    return this.request('GET', this.wsPath(workspaceId, '/credentials'), createPageSchema(wire.credential), {
      query: params,
      opts,
    });
  }

  public createCredential(
    workspaceId: string,
    payload: CreateCredentialPayload,
    opts?: RequestOptions,
  ): Promise<CredentialRef> {
    return this.request('POST', this.wsPath(workspaceId, '/credentials'), wire.credential, {
      body: {
        site_id: payload.site_id,
        label: payload.alias,
        storage_mode: payload.storage_mode === 'cloud_vault' ? 'encrypted_cloud' : 'local_keyring',
        opaque_ref: payload.alias,
      },
      requireIdempotency: true,
      opts,
    });
  }

  public updateCredential(
    workspaceId: string,
    credentialId: string,
    payload: { alias?: string },
    opts?: RequestOptions,
  ): Promise<CredentialRef> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/credentials/${encodeURIComponent(credentialId)}`),
      wire.credential,
      { body: { label: payload.alias }, opts },
    );
  }

  public enrollCredential(
    workspaceId: string,
    credentialId: string,
    payload?: { device_id?: string },
    opts?: RequestOptions,
  ): Promise<CredentialRef> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/credentials/${encodeURIComponent(credentialId)}/enroll`),
      wire.credential,
      { body: payload ?? {}, requireIdempotency: true, opts },
    );
  }

  public revokeCredential(workspaceId: string, credentialId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/credentials/${encodeURIComponent(credentialId)}`), null, {
      opts,
    });
  }

  public listCredentialGrants(
    workspaceId: string,
    credentialId: string,
    opts?: RequestOptions,
  ): Promise<Page<CredentialGrant>> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/credentials/${encodeURIComponent(credentialId)}/grants`),
      createPageSchema(wire.grant),
      { opts },
    );
  }

  public createCredentialGrant(
    workspaceId: string,
    credentialId: string,
    payload: CreateCredentialGrantPayload,
    opts?: RequestOptions,
  ): Promise<CredentialGrant> {
    return this.request(
      'POST',
      this.wsPath(workspaceId, `/credentials/${encodeURIComponent(credentialId)}/grants`),
      wire.grant,
      { body: grantBody(payload), requireIdempotency: true, opts },
    );
  }

  public revokeCredentialGrant(
    workspaceId: string,
    credentialId: string,
    grantId: string,
    opts?: RequestOptions,
  ): Promise<void> {
    return this.request(
      'DELETE',
      this.wsPath(
        workspaceId,
        `/credentials/${encodeURIComponent(credentialId)}/grants/${encodeURIComponent(grantId)}`,
      ),
      null,
      { requireIdempotency: true, opts },
    );
  }

  public async exchangeDevicePairing(
    workspaceId: string,
    pairingId: string,
    payload: { challenge: string; public_key: string; signature: string; client_nonce: string },
    opts?: RequestOptions,
  ): Promise<DeviceSession> {
    if (
      isMockCryptographicMaterial(payload.public_key, MOCK_KEY_PATTERNS) ||
      isMockCryptographicMaterial(payload.signature, MOCK_SIGNATURE_PATTERNS)
    ) {
      return Promise.reject(
        new ApiError({
          type: 'https://z-operator.invalid/problems/mock-signature-disallowed',
          title: 'Preview cryptographic material rejected',
          status: 400,
          detail:
            'Synthetic fixture pairing keys and mock signatures cannot be sent to a production HTTP API. Exchange must be performed by the native companion.',
          instance: this.wsPath(workspaceId, `/devices/pairings/${encodeURIComponent(pairingId)}/exchange`),
          code: 'BAD_REQUEST',
          correlation_id: generateIdempotencyKey(),
        }),
      );
    }
    const result = await this.request(
      'POST',
      this.wsPath(workspaceId, `/devices/pairings/${encodeURIComponent(pairingId)}/exchange`),
      z.object({ device_id: z.string(), scopes: z.array(z.string()), expires_at: z.string() }),
      { body: payload, opts },
    );
    const devices = await this.listDevices(workspaceId, {}, { signal: opts?.signal });
    const device = devices.items.find((d) => d.id === result.device_id);
    if (!device) throw new Error('Paired device unavailable.');
    return DeviceSessionSchema.parse({
      device,
      token_type: 'Bearer',
      expires_at: result.expires_at,
      scopes: result.scopes,
    });
  }

  private readonly workspaceMemberResponseSchema = z
    .union([
      WorkspaceMemberSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        user_id: z.string().nullable().optional(),
        name: z.string().optional(),
        email: z.string(),
        status: z
          .enum(['active', 'invited', 'suspended', 'revoked', 'pending', 'accepted', 'expired'])
          .default('active'),
        roles: z
          .array(
            z.object({
              id: z.string(),
              key: z.string(),
              label: z.string(),
            }),
          )
          .optional(),
        role_id: z.string().optional(),
        invitation_token: z.string().optional(),
        revision: z.string().optional(),
        updated_at: z.string().optional(),
        created_at: z.string().optional(),
      }),
    ])
    .transform((raw): WorkspaceMember => {
      if ('role_ids' in raw) return raw;
      const roles = raw.roles ?? [];
      const roleIds = roles.length > 0 ? roles.map((r) => r.id) : raw.role_id ? [raw.role_id] : [];
      const roleLabel = roles.length > 0 ? roles.map((r) => r.label).join(', ') : 'Invited member';
      const statusMap: Record<string, WorkspaceMember['status']> = {
        active: 'active',
        invited: 'invited',
        pending: 'invited',
        accepted: 'active',
        suspended: 'suspended',
        revoked: 'revoked',
        expired: 'revoked',
      };
      return WorkspaceMemberSchema.parse({
        id: raw.id,
        workspace_id: raw.workspace_id,
        user_id: raw.user_id ?? null,
        name: raw.name ?? raw.email,
        email: raw.email,
        role_ids: roleIds,
        role_label: roleLabel,
        status: statusMap[raw.status] ?? 'active',
        is_owner: roles.some((r) => r.key === 'owner'),
        invitation_token: raw.invitation_token,
        invitation_id: raw.role_id ? raw.id : null,
        revision: raw.revision ?? '1',
        updated_at: raw.updated_at ?? raw.created_at ?? new Date().toISOString(),
      });
    });

  private readonly roleDefinitionResponseSchema = z
    .union([
      RoleDefinitionSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        key: z.string(),
        label: z.string(),
        builtin: z.boolean(),
        permissions: z.array(z.string()),
        revision: z.string(),
      }),
    ])
    .transform((raw): RoleDefinition => {
      if ('description' in raw) return raw;
      return RoleDefinitionSchema.parse({
        ...raw,
        description: raw.builtin ? `Built-in ${raw.label} role` : `Custom role (${raw.permissions.length} permissions)`,
      });
    });

  private readonly resourceGrantResponseSchema = z
    .union([
      ResourceGrantSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        member_id: z.string(),
        resource_kind: z.enum(['site', 'workflow', 'credential', 'schedule', 'employee']),
        resource_id: z.string(),
        capability: z.string(),
        expires_at: z.string().nullable(),
        created_at: z.string(),
      }),
    ])
    .transform((raw): ResourceGrant => {
      if ('member_name' in raw) return raw;
      return ResourceGrantSchema.parse({
        id: raw.id,
        workspace_id: raw.workspace_id,
        member_id: raw.member_id,
        member_name: `Member ${raw.member_id.slice(0, 8)}`,
        resource_kind: raw.resource_kind,
        resource_id: raw.resource_id,
        resource_label: `${raw.resource_kind} ${raw.resource_id.slice(0, 8)}`,
        capability: raw.capability,
        expires_at: raw.expires_at,
        created_at: raw.created_at,
      });
    });

  private readonly policySnapshotResponseSchema = z
    .union([
      PolicySnapshotSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        created_at: z.string(),
        version: z.number().int().positive(),
        rules: z.object({
          allowed_site_ids: z.array(z.string()).optional(),
          separate_reviewer: z.boolean().optional(),
        }),
        digest: z.string(),
      }),
    ])
    .transform((raw): PolicySnapshot => {
      if ('active' in raw) return raw;
      const separate = raw.rules.separate_reviewer ?? true;
      const siteCount = raw.rules.allowed_site_ids?.length ?? 0;
      return PolicySnapshotSchema.parse({
        id: raw.id,
        workspace_id: raw.workspace_id,
        version: raw.version,
        active: true,
        sensitive_write_rule: separate ? 'Separate reviewer required' : 'Explicit approval required',
        site_scope_rule: siteCount > 0 ? `${siteCount} approved site(s)` : 'Approved workspace sites only',
        retention_rule: 'Workspace retention policy',
        cloud_egress_rule: 'Denied by default for confidential/restricted',
        separate_approver_required: separate,
        created_by: 'Workspace admin',
        created_at: raw.created_at,
      });
    });

  private readonly workspaceSettingsResponseSchema = z
    .union([
      WorkspaceSettingsSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        created_at: z.string(),
        updated_at: z.string(),
        revision: z.string(),
        policy_id: z.string(),
        privacy_default: z.enum(['public', 'internal', 'confidential', 'restricted']),
        retention: z.record(z.string(), z.number().int().nonnegative()),
        timezone: z.string(),
        max_runs: z.number().int().positive(),
        free_only: z.literal(true),
      }),
    ])
    .transform((raw): WorkspaceSettings => {
      if ('retention_days' in raw) return raw;
      const firstPositiveRetention = Object.values(raw.retention).find((v) => v > 0);
      const retentionDays =
        raw.retention.default ?? raw.retention.artifacts ?? raw.retention.days ?? firstPositiveRetention ?? 30;
      return WorkspaceSettingsSchema.parse({
        workspace_id: raw.workspace_id,
        privacy_default: raw.privacy_default,
        retention_days: Math.max(1, retentionDays),
        timezone: raw.timezone,
        max_runs_per_day: Math.max(1, raw.max_runs),
        free_only: raw.free_only,
        cloud_egress_default:
          raw.privacy_default === 'restricted' || raw.privacy_default === 'confidential'
            ? 'denied'
            : 'explicit_consent',
        revision: raw.revision,
        updated_at: raw.updated_at,
      });
    });

  private readonly auditEventResponseSchema = z
    .union([
      AuditEventSchema,
      z.object({
        id: z.string(),
        workspace_id: z.string(),
        actor_id: z.string().nullable(),
        device_id: z.string().nullable(),
        operation: z.string(),
        resource_kind: z.string(),
        resource_id: z.string().nullable(),
        outcome: z.string(),
        correlation_id: z.string(),
        occurred_at: z.string(),
        details: z.record(z.string(), z.unknown()).optional(),
      }),
    ])
    .transform((raw): AuditEvent => {
      if ('actor_label' in raw) return raw;
      const outcomeMap: Record<string, AuditEvent['outcome']> = {
        allowed: 'allowed',
        success: 'allowed',
        ok: 'allowed',
        denied: 'denied',
        blocked: 'denied',
        failed: 'denied',
        recorded: 'recorded',
        revoked: 'revoked',
      };
      const reasonCode =
        typeof raw.details?.reason_code === 'string'
          ? raw.details.reason_code
          : typeof raw.details?.code === 'string'
            ? raw.details.code
            : null;
      return AuditEventSchema.parse({
        id: raw.id,
        workspace_id: raw.workspace_id,
        actor_id: raw.actor_id,
        actor_label: raw.actor_id ? `Member ${raw.actor_id.slice(0, 8)}` : 'System',
        device_id: raw.device_id,
        operation: raw.operation,
        resource_kind: raw.resource_kind,
        resource_id: raw.resource_id,
        outcome: outcomeMap[raw.outcome.toLowerCase()] ?? 'recorded',
        correlation_id: raw.correlation_id,
        occurred_at: raw.occurred_at,
        reason_code: reasonCode,
        summary: `${raw.operation} on ${raw.resource_kind}`,
      });
    });

  public listMembers(
    workspaceId: string,
    params?: { status?: string },
    opts?: RequestOptions,
  ): Promise<Page<WorkspaceMember>> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, '/members'),
      createPageSchema(this.workspaceMemberResponseSchema),
      {
        query: params,
        opts,
      },
    );
  }

  public createInvitation(
    workspaceId: string,
    payload: CreateInvitationPayload,
    opts?: RequestOptions,
  ): Promise<WorkspaceMember> {
    return this.request('POST', this.wsPath(workspaceId, '/invitations'), this.workspaceMemberResponseSchema, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public deleteInvitation(workspaceId: string, invitationId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/invitations/${encodeURIComponent(invitationId)}`), null, {
      requireIdempotency: true,
      opts,
    });
  }

  public updateMember(
    workspaceId: string,
    memberId: string,
    payload: { status: 'active' | 'suspended' | 'revoked' },
    opts?: RequestOptions,
  ): Promise<WorkspaceMember> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/members/${encodeURIComponent(memberId)}`),
      this.workspaceMemberResponseSchema,
      { body: payload, opts },
    );
  }

  public setMemberRoles(
    workspaceId: string,
    memberId: string,
    payload: { role_ids: string[] },
    opts?: RequestOptions,
  ): Promise<WorkspaceMember> {
    return this.request(
      'PUT',
      this.wsPath(workspaceId, `/members/${encodeURIComponent(memberId)}/roles`),
      this.workspaceMemberResponseSchema,
      { body: payload, opts },
    );
  }

  public listRoles(workspaceId: string, opts?: RequestOptions): Promise<Page<RoleDefinition>> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, '/roles'),
      createPageSchema(this.roleDefinitionResponseSchema),
      { opts },
    );
  }

  public createRole(workspaceId: string, payload: CreateRolePayload, opts?: RequestOptions): Promise<RoleDefinition> {
    return this.request('POST', this.wsPath(workspaceId, '/roles'), this.roleDefinitionResponseSchema, {
      body: { key: payload.key, label: payload.label, permissions: payload.permissions },
      requireIdempotency: true,
      opts,
    });
  }

  public updateRole(
    workspaceId: string,
    roleId: string,
    payload: UpdateRolePayload,
    opts?: RequestOptions,
  ): Promise<RoleDefinition> {
    return this.request(
      'PATCH',
      this.wsPath(workspaceId, `/roles/${encodeURIComponent(roleId)}`),
      this.roleDefinitionResponseSchema,
      {
        body: { label: payload.label, permissions: payload.permissions },
        opts,
      },
    );
  }

  public listResourceGrants(
    workspaceId: string,
    params?: { member_id?: string; resource_kind?: string },
    opts?: RequestOptions,
  ): Promise<Page<ResourceGrant>> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, '/resource-grants'),
      createPageSchema(this.resourceGrantResponseSchema),
      { query: params, opts },
    );
  }

  public createResourceGrant(
    workspaceId: string,
    payload: CreateResourceGrantPayload,
    opts?: RequestOptions,
  ): Promise<ResourceGrant> {
    return this.request('POST', this.wsPath(workspaceId, '/resource-grants'), this.resourceGrantResponseSchema, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public deleteResourceGrant(workspaceId: string, grantId: string, opts?: RequestOptions): Promise<void> {
    return this.request('DELETE', this.wsPath(workspaceId, `/resource-grants/${encodeURIComponent(grantId)}`), null, {
      requireIdempotency: true,
      opts,
    });
  }

  public createSite(workspaceId: string, payload: CreateSitePayload, opts?: RequestOptions): Promise<Site> {
    return this.request('POST', this.wsPath(workspaceId, '/sites'), SiteSchema, {
      body: payload,
      requireIdempotency: true,
      opts,
    });
  }

  public updateSite(
    workspaceId: string,
    siteId: string,
    payload: UpdateSitePayload,
    opts?: RequestOptions,
  ): Promise<Site> {
    return this.request('PATCH', this.wsPath(workspaceId, `/sites/${encodeURIComponent(siteId)}`), SiteSchema, {
      body: payload,
      opts,
    });
  }

  public async listPolicies(workspaceId: string, opts?: RequestOptions): Promise<Page<PolicySnapshot>> {
    const page = await this.request(
      'GET',
      this.wsPath(workspaceId, '/policies'),
      createPageSchema(this.policySnapshotResponseSchema),
      { opts },
    );
    const maxVersion = page.items.reduce((acc, p) => Math.max(acc, p.version), 0);
    return {
      ...page,
      items: page.items.map((p) => ({ ...p, active: p.version === maxVersion })),
    };
  }

  public createPolicy(
    workspaceId: string,
    payload: CreatePolicyPayload,
    opts?: RequestOptions,
  ): Promise<PolicySnapshot> {
    return this.request('POST', this.wsPath(workspaceId, '/policies'), this.policySnapshotResponseSchema, {
      body: {
        expected_policy_id: payload.expected_policy_id,
        rules: {
          separate_reviewer: payload.separate_approver_required ?? true,
        },
      },
      requireIdempotency: true,
      opts,
    });
  }

  public getWorkspaceSettings(workspaceId: string, opts?: RequestOptions): Promise<WorkspaceSettings> {
    return this.request('GET', this.wsPath(workspaceId, '/settings'), this.workspaceSettingsResponseSchema, { opts });
  }

  public updateWorkspaceSettings(
    workspaceId: string,
    payload: UpdateWorkspaceSettingsPayload,
    opts?: RequestOptions,
  ): Promise<WorkspaceSettings> {
    const body: Record<string, unknown> = {};
    if (payload.privacy_default !== undefined) body.privacy_default = payload.privacy_default;
    if (payload.retention_days !== undefined) {
      body.retention = { default: payload.retention_days, artifacts: payload.retention_days };
    }
    if (payload.timezone !== undefined) body.timezone = payload.timezone;
    if (payload.max_runs_per_day !== undefined) {
      body.max_runs = Math.min(10, Math.max(1, payload.max_runs_per_day));
    }
    return this.request('PATCH', this.wsPath(workspaceId, '/settings'), this.workspaceSettingsResponseSchema, {
      body,
      opts,
    });
  }

  public listDeletions(workspaceId: string, opts?: RequestOptions): Promise<DeletionJob[]> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, '/deletions'),
      createArrayOrPageSchema(this.deletionJobResponseSchema),
      {
        opts,
      },
    );
  }

  public getDeletion(workspaceId: string, deletionId: string, opts?: RequestOptions): Promise<DeletionJob> {
    return this.request(
      'GET',
      this.wsPath(workspaceId, `/deletions/${encodeURIComponent(deletionId)}`),
      this.deletionJobResponseSchema,
      { opts },
    );
  }

  public listAuditEvents(
    workspaceId: string,
    params?: { resource_kind?: string; from?: string; to?: string },
    opts?: RequestOptions,
  ): Promise<Page<AuditEvent>> {
    const query = params
      ? { ...params, from: this.normalizeWindowParam(params.from), to: this.normalizeWindowParam(params.to) }
      : undefined;
    return this.request('GET', this.wsPath(workspaceId, '/audit'), createPageSchema(this.auditEventResponseSchema), {
      query,
      opts,
    });
  }
}
