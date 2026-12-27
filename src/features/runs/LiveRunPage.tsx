import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  FileCheck2,
  Hand,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Table2,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError, type RunCommandAction } from '../../shared/api/client';
import { SequenceGuard, type StreamConnectionState } from '../../shared/events/eventStream';
import { hasCapability } from '../../shared/security/rbac';
import {
  TERMINAL_RUN_STATES,
  formatQuotedEtag,
  formatTimestamp,
  generateIdempotencyKey,
  type Problem,
  type Run,
  type RunEvent,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import {
  Banner,
  InlineProblem,
  RiskChip,
  RunStateChip,
  StatusChip,
  VerificationChip,
} from '../../shared/ui/StatusIndicators';
import { Card, ConfirmationDialog, EmptyState, KeyValueList, PageHeader, ProgressBar, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

type DetailTab = 'items' | 'mappings' | 'agents' | 'routes' | 'evidence' | 'events';

const PREVIEW_RUN_R2411 = '00000000-0000-4000-8000-000000002411';
const PREVIEW_APPROVAL_AP082 = '00000000-0000-4000-8000-000000004082';

function shortRunCode(runId: string): string {
  return `R-${runId.slice(-4).toUpperCase()}`;
}

export const LiveRunPage: React.FC = () => {
  const { id: routeRunId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { apiClient, eventStream, activeWorkspaceId, capabilities, isPreviewMode, previewScenario } = useApp();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<DetailTab>('items');
  const [commandLoading, setCommandLoading] = useState<RunCommandAction | 'frame' | 'handoff' | 'sim_event' | null>(
    null,
  );
  const [cancelOpen, setCancelOpen] = useState(false);
  const [actionProblem, setActionProblem] = useState<Problem | null>(null);
  const [simulatedEventsByRun, setSimulatedEventsByRun] = useState<Record<string, RunEvent[]>>({});
  const [gapWarning, setGapWarning] = useState<string | null>(null);
  const [streamState, setStreamState] = useState<StreamConnectionState>('disconnected');
  const [restFallbackActive, setRestFallbackActive] = useState(false);
  const [streamGeneration, setStreamGeneration] = useState(0);

  const canControl = hasCapability(capabilities, 'run.control');

  // List runs so /runs works directly and user can switch between running, awaiting_approval, failed, blocked runs.
  const runsListQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, previewScenario],
    enabled: Boolean(activeWorkspaceId),
    queryFn: () => apiClient.listRuns(activeWorkspaceId!, { limit: 25 }),
  });

  const activeRunId = useMemo(() => {
    if (routeRunId) return routeRunId;
    const list = runsListQuery.data?.items ?? [];
    const preferred =
      list.find((r) => r.status === 'running') ??
      list.find((r) => r.status === 'awaiting_approval') ??
      list[0];
    return preferred?.id ?? null;
  }, [routeRunId, runsListQuery.data]);

  const runQuery = useQuery({
    queryKey: ['run', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.getRun(activeWorkspaceId!, activeRunId!),
  });

  const stepsQuery = useQuery({
    queryKey: ['run-steps', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listRunSteps(activeWorkspaceId!, activeRunId!),
  });

  const itemsQuery = useQuery({
    queryKey: ['run-items', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listRunItems(activeWorkspaceId!, activeRunId!),
  });

  const sessionsQuery = useQuery({
    queryKey: ['run-sessions', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listRunSessions(activeWorkspaceId!, activeRunId!),
  });

  const mappingsQuery = useQuery({
    queryKey: ['form-mappings', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listFormMappings(activeWorkspaceId!, activeRunId!),
  });

  const routesQuery = useQuery({
    queryKey: ['run-model-routes', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listRunModelRoutes(activeWorkspaceId!, activeRunId!),
  });

  const agentsQuery = useQuery({
    queryKey: ['run-agents', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listRunAgents(activeWorkspaceId!, activeRunId!),
  });

  const eventsQuery = useQuery({
    queryKey: ['run-events', activeWorkspaceId, activeRunId, previewScenario],
    enabled: Boolean(activeWorkspaceId && activeRunId),
    queryFn: () => apiClient.listRunEvents(activeWorkspaceId!, activeRunId!),
  });

  const liveEvents = useMemo(() => {
    const base = eventsQuery.data ?? [];
    const extras = activeRunId ? (simulatedEventsByRun[activeRunId] ?? []) : [];
    const byId = new Map<string, RunEvent>();
    for (const ev of [...base, ...extras]) {
      byId.set(ev.event_id, ev);
    }
    return Array.from(byId.values()).sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1));
  }, [eventsQuery.data, simulatedEventsByRun, activeRunId]);

  const invalidateRunQueries = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['runs', activeWorkspaceId] });
    await queryClient.invalidateQueries({ queryKey: ['run', activeWorkspaceId, activeRunId] });
    await queryClient.invalidateQueries({ queryKey: ['run-steps', activeWorkspaceId, activeRunId] });
    await queryClient.invalidateQueries({ queryKey: ['run-sessions', activeWorkspaceId, activeRunId] });
    await queryClient.invalidateQueries({ queryKey: ['run-events', activeWorkspaceId, activeRunId] });
    await queryClient.invalidateQueries({ queryKey: ['dashboard', activeWorkspaceId] });
  }, [queryClient, activeWorkspaceId, activeRunId]);

  const initialSeqRef = useRef<string>('0');
  const loadedRunId = runQuery.data?.id ?? null;
  useEffect(() => {
    const seq = runQuery.data?.last_seq ?? '0';
    initialSeqRef.current = seq;
  }, [runQuery.data?.last_seq]);

  // Connect live WebSocket EventStream (Document 05 §5) with authenticated ticket,
  // monotonic sequence dedupe, gap recovery, resync, and REST replay fallback.
  useEffect(() => {
    if (!activeWorkspaceId || !activeRunId || !loadedRunId) {
      return;
    }
    const afterSeq = initialSeqRef.current ?? '0';
    const unsubscribe = eventStream.subscribeRun(activeWorkspaceId, activeRunId, afterSeq, {
      onEvent: (event) => {
        setSimulatedEventsByRun((prev) => {
          const existing = prev[activeRunId] ?? [];
          if (existing.some((e) => e.event_id === event.event_id)) return prev;
          return { ...prev, [activeRunId]: [...existing, event] };
        });
        setGapWarning(null);
        // Domain cache invalidation per Document 06 §8
        if (
          event.type.startsWith('run.') ||
          event.type === 'command.changed' ||
          event.type === 'step.changed' ||
          event.type === 'session.changed' ||
          event.type === 'frame.available'
        ) {
          void invalidateRunQueries();
        } else if (event.type === 'item.changed') {
          void queryClient.invalidateQueries({ queryKey: ['run-items', activeWorkspaceId, activeRunId] });
        } else if (event.type === 'agent.changed') {
          void queryClient.invalidateQueries({ queryKey: ['run-agents', activeWorkspaceId, activeRunId] });
        } else if (event.type === 'model.routed' || event.type === 'quota.blocked') {
          void queryClient.invalidateQueries({ queryKey: ['run-model-routes', activeWorkspaceId, activeRunId] });
        } else if (event.type.startsWith('approval.')) {
          void queryClient.invalidateQueries({ queryKey: ['approvals', activeWorkspaceId] });
        } else if (event.type === 'exception.changed') {
          void queryClient.invalidateQueries({ queryKey: ['exceptions', activeWorkspaceId] });
        }
      },
      onStateChange: (nextState) => {
        setStreamState(nextState);
      },
      onGapDetected: (expectedSeq, receivedSeq) => {
        setGapWarning(
          `Sequence gap detected (expected ${expectedSeq}, received ${receivedSeq}). Recovering missing events via REST.`,
        );
      },
      onResyncRequired: (reason) => {
        setGapWarning(
          reason === 'cursor_expired'
            ? 'Event cursor expired (410). Refreshing authoritative run snapshot.'
            : 'Event stream buffer overflow. Refreshing authoritative run snapshot.',
        );
        void invalidateRunQueries().then(() => {
          setStreamGeneration((g) => g + 1);
        });
      },
      onRestFallbackChange: (active) => {
        setRestFallbackActive(active);
      },
    });
    return () => {
      unsubscribe();
    };
  }, [
    activeWorkspaceId,
    activeRunId,
    loadedRunId,
    eventStream,
    invalidateRunQueries,
    queryClient,
    streamGeneration,
  ]);

  const handleCommand = async (action: RunCommandAction) => {
    const currentRun = runQuery.data;
    if (!activeWorkspaceId || !currentRun) return;
    setActionProblem(null);
    setCommandLoading(action);
    try {
      const updated = await apiClient.sendRunCommand(activeWorkspaceId, currentRun.id, action, {
        ifMatch: formatQuotedEtag(currentRun.revision),
        idempotencyKey: generateIdempotencyKey(),
        expectedEpoch: currentRun.control_epoch,
      });
      await invalidateRunQueries();
      const expectedAppliedStates: Record<RunCommandAction, string[]> = {
        pause: ['paused'],
        resume: ['running', 'queued'],
        takeover: ['manual_takeover'],
        handback: ['running', 'reconciling', 'queued'],
        cancel: ['cancelled'],
      };
      const isApplied = expectedAppliedStates[action].includes(updated.status);

      const labelMap: Record<RunCommandAction, string> = {
        pause: 'Run paused',
        resume: 'Run resumed',
        takeover: 'Manual browser control active',
        handback: 'Control handed back to agent',
        cancel: 'Run cancelled',
      };
      if (isApplied) {
        pushToast({
          tone: action === 'cancel' ? 'warning' : 'success',
          title: labelMap[action],
          description: `${shortRunCode(updated.id)} is now ${updated.status.replace('_', ' ')} (rev ${updated.revision}).`,
        });
      } else {
        pushToast({
          tone: 'info',
          title: 'Command accepted — awaiting acknowledgement',
          description: `Command "${action}" is pending safe-boundary acknowledgement for ${shortRunCode(updated.id)} (currently ${updated.status.replace('_', ' ')}).`,
        });
      }
      if (action === 'cancel') setCancelOpen(false);
    } catch (err) {
      if (isApiError(err)) {
        setActionProblem(err.problem);
      } else {
        pushToast({ tone: 'danger', title: 'Command failed', description: 'Unable to dispatch run command.' });
      }
    } finally {
      setCommandLoading(null);
    }
  };

  const handleCaptureFrame = async () => {
    const session = sessionsQuery.data?.[0];
    if (!activeWorkspaceId || !session) return;
    setActionProblem(null);
    setCommandLoading('frame');
    try {
      await apiClient.captureSessionFrame(activeWorkspaceId, session.id, {
        idempotencyKey: generateIdempotencyKey(),
      });
      await queryClient.invalidateQueries({ queryKey: ['run-sessions', activeWorkspaceId, activeRunId] });
      if (isPreviewMode) {
        pushToast({
          tone: 'info',
          title: 'Redacted frame captured',
          description: `Updated snapshot for ${session.authorized_origin}. Sensitive fields remain masked.`,
        });
      } else {
        pushToast({
          tone: 'info',
          title: 'Observation metadata recorded',
          description: `Recorded DOM observation timestamp for ${session.authorized_origin || 'active session'}. Live browser screenshot streaming is not connected.`,
        });
      }
    } catch (err) {
      if (isApiError(err)) setActionProblem(err.problem);
    } finally {
      setCommandLoading(null);
    }
  };

  const handleAuthHandoff = async () => {
    const session = sessionsQuery.data?.[0];
    if (!activeWorkspaceId || !session) return;
    setActionProblem(null);
    setCommandLoading('handoff');
    try {
      await apiClient.triggerAuthHandoff(activeWorkspaceId, session.id, {
        idempotencyKey: generateIdempotencyKey(),
      });
      await invalidateRunQueries();
      pushToast({
        tone: 'warning',
        title: 'Manual authentication handoff active',
        description: 'Complete login or MFA directly in the authorized browser tab. No credentials are stored.',
      });
    } catch (err) {
      if (isApiError(err)) setActionProblem(err.problem);
    } finally {
      setCommandLoading(null);
    }
  };

  const handleSimulateNextEvent = async () => {
    if (!isPreviewMode || !apiClient.simulateNextRunEvent || !activeWorkspaceId || !activeRunId) return;
    setActionProblem(null);
    setCommandLoading('sim_event');
    try {
      const currentMaxSeq = liveEvents.reduce((acc, ev) => (BigInt(ev.seq) > BigInt(acc) ? ev.seq : acc), '0');
      const guard = new SequenceGuard(currentMaxSeq);
      const nextEvent = await apiClient.simulateNextRunEvent(activeWorkspaceId, activeRunId);
      const outcome = guard.evaluate(nextEvent);
      if (outcome === 'accept') {
        setSimulatedEventsByRun((prev) => ({
          ...prev,
          [activeRunId]: [...(prev[activeRunId] ?? []), nextEvent],
        }));
        setGapWarning(null);
      } else if (outcome === 'gap') {
        setGapWarning(`Sequence gap detected at seq ${nextEvent.seq}. Refreshing authoritative run snapshot.`);
        await invalidateRunQueries();
      }
      await invalidateRunQueries();
    } catch (err) {
      if (isApiError(err)) setActionProblem(err.problem);
    } finally {
      setCommandLoading(null);
    }
  };

  if (runsListQuery.isLoading || (activeRunId && runQuery.isLoading)) {
    return (
      <div className="space-y-5">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-8 h-[360px]" />
          <SkeletonBlock className="lg:col-span-4 h-[360px]" />
        </div>
        <SkeletonBlock className="h-[180px]" />
      </div>
    );
  }

  const queryError = runsListQuery.error ?? runQuery.error;
  if (queryError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Live runs" subtitle="Monitor and control active browser runs." />
        {isApiError(queryError) ? (
          <InlineProblem
            problem={queryError.problem}
            onRetry={() => {
              void runsListQuery.refetch();
              void runQuery.refetch();
            }}
          />
        ) : (
          <Banner tone="danger" title="Unable to load live run" description="Verify connection and try refreshing." />
        )}
      </div>
    );
  }

  const runs = runsListQuery.data?.items ?? [];
  const run: Run | undefined = runQuery.data;

  if (!run) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Live runs"
          subtitle="Monitor and control active browser execution."
          meta={<SyntheticDataNotice />}
          actions={
            <Button variant="primary" onClick={() => navigate('/tasks/new')}>
              New task
            </Button>
          }
        />
        <EmptyState
          title="No runs in this workspace"
          description="Create a task, review its plan, and start a reviewed run to monitor live browser progress here."
          icon={<Activity className="h-5 w-5" />}
          action={
            <Button variant="primary" onClick={() => navigate('/tasks')}>
              Open tasks
            </Button>
          }
        />
      </div>
    );
  }

  const isTerminal = TERMINAL_RUN_STATES.has(run.status);
  const isPaused = run.status === 'paused';
  const isManual = run.status === 'manual_takeover';
  const steps = stepsQuery.data ?? [];
  const completedSteps = steps.filter((s) => s.status === 'completed').length;
  const session = sessionsQuery.data?.[0];
  const controlOwner = isManual || session?.control_owner === 'human' ? 'human' : 'agent';
  const mappings = mappingsQuery.data ?? [];
  const missingMappings = mappings.filter((m) => m.required && m.status === 'missing').length;
  const items = itemsQuery.data?.items ?? [];
  const observedCount = run.summary?.observed_count ?? items.length;
  const verifiedCount = run.summary?.verified_count ?? 0;
  const unknownCount = run.summary?.unknown_count ?? Math.max(0, observedCount - verifiedCount);
  const failedCount = run.summary?.failed_count ?? 0;

  return (
    <div className="space-y-5">
      {/* Run selector strip for inspecting all synthetic runs */}
      {runs.length > 1 && (
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1"
          role="navigation"
          aria-label="Workspace runs switcher"
        >
          <span className="text-[12px] font-medium text-[#526779] shrink-0 mr-1">Runs:</span>
          {runs.map((r) => {
            const active = r.id === run.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => navigate(`/runs/${r.id}`)}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-[#007C76] bg-[#DBF4EF]/70 text-[#00645F]'
                    : 'border-[#D9E3E9] bg-white text-[#14283C] hover:bg-[#F4F7FA]'
                }`}
              >
                <span className="font-mono">{shortRunCode(r.id)}</span>
                <span className="text-[#526779]">{r.status.replace('_', ' ')}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Header matching M05 */}
      <PageHeader
        title={run.task_title ?? 'Browser run'}
        subtitle={`Run ${shortRunCode(run.id)} / Plan v${run.plan_id.slice(-1)} / Browser: ${
          run.browser_mode === 'local' ? 'Local' : 'Cloud'
        } / AI: ${run.inference_mode === 'local' ? 'Local' : run.inference_mode === 'cloud' ? 'Cloud' : 'Auto'}`}
        meta={
          <>
            <RunStateChip status={run.status} />
            <VerificationChip verification={run.verification} />
            <StatusChip
              tone={controlOwner === 'human' ? 'warning' : 'primary'}
              label={controlOwner === 'human' ? 'Human controls browser' : 'Agent controls browser'}
              icon={controlOwner === 'human' ? <Hand className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
            />
            <StatusChip
              tone={
                streamState === 'connected'
                  ? 'success'
                  : streamState === 'stale' || restFallbackActive
                    ? 'warning'
                    : 'neutral'
              }
              label={
                restFallbackActive
                  ? 'REST replay fallback'
                  : streamState === 'connected'
                    ? 'Stream live'
                    : streamState === 'reconnecting'
                      ? 'Reconnecting…'
                      : streamState === 'stale'
                        ? 'Stream stale'
                        : 'Stream connecting'
              }
            />
            <SyntheticDataNotice />
          </>
        }
        actions={
          <>
            {isPaused ? (
              <Button
                variant="secondary"
                leftIcon={<Play className="h-4 w-4" />}
                onClick={() => void handleCommand('resume')}
                loading={commandLoading === 'resume'}
                disabled={!canControl || isTerminal}
                disabledReason={!canControl ? 'Requires run.control permission' : 'Run is in a terminal state'}
              >
                Resume
              </Button>
            ) : (
              <Button
                variant="secondary"
                leftIcon={<Pause className="h-4 w-4" />}
                onClick={() => void handleCommand('pause')}
                loading={commandLoading === 'pause'}
                disabled={!canControl || isTerminal || run.status === 'awaiting_approval'}
                disabledReason={
                  !canControl
                    ? 'Requires run.control permission'
                    : run.status === 'awaiting_approval'
                      ? 'Run is paused awaiting approval'
                      : 'Run is already finished'
                }
              >
                Pause
              </Button>
            )}
            {isManual ? (
              <Button
                variant="secondary"
                leftIcon={<Bot className="h-4 w-4" />}
                onClick={() => void handleCommand('handback')}
                loading={commandLoading === 'handback'}
                disabled={!canControl || isTerminal}
              >
                Hand back
              </Button>
            ) : (
              <Button
                variant="secondary"
                leftIcon={<Hand className="h-4 w-4" />}
                onClick={() => void handleCommand('takeover')}
                loading={commandLoading === 'takeover'}
                disabled={!canControl || isTerminal}
                disabledReason={!canControl ? 'Requires run.control permission' : 'Run is in a terminal state'}
              >
                Take over
              </Button>
            )}
            <Button
              variant="danger-outline"
              leftIcon={<Square className="h-3.5 w-3.5" />}
              onClick={() => setCancelOpen(true)}
              disabled={!canControl || isTerminal}
              disabledReason={!canControl ? 'Requires run.control permission' : 'Run is already in a terminal state'}
            >
              Cancel run
            </Button>
          </>
        }
      />

      {actionProblem && (
        <InlineProblem
          problem={actionProblem}
          onRetry={() => {
            setActionProblem(null);
            void invalidateRunQueries();
          }}
        />
      )}

      {gapWarning && (
        <Banner
          tone="warning"
          title="Live stream resynchronized"
          description={gapWarning}
          action={
            <Button variant="secondary" size="sm" onClick={() => void invalidateRunQueries()}>
              Refresh snapshot
            </Button>
          }
        />
      )}

      {/* State-specific operational banners (Awaiting approval, Blocked, Failed) */}
      {run.status === 'awaiting_approval' && (
        <Banner
          tone="warning"
          title="Approval pending"
          description="Execution is paused at a sensitive-write checkpoint. Open the exact review before proceeding."
          action={
            <div className="flex flex-wrap gap-2">
              {missingMappings > 0 && (
                <Button variant="secondary" size="sm" onClick={() => navigate(`/runs/${run.id}/mappings`)}>
                  Review mappings ({missingMappings} missing)
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                onClick={() =>
                  navigate(
                    isPreviewMode && run.id === PREVIEW_RUN_R2411
                      ? `/approvals/${PREVIEW_APPROVAL_AP082}`
                      : '/approvals',
                  )
                }
              >
                Open approval
              </Button>
            </div>
          }
        />
      )}

      {run.status === 'failed' && (
        <Banner
          tone="danger"
          title="Run failed — verification did not pass"
          description={
            run.summary?.limitations.join(' ') ||
            'An execution error halted this run. Review evidence and reconcile any unknown external effects before retrying.'
          }
        />
      )}

      {run.status === 'blocked' && (
        <Banner
          tone="danger"
          title="Run blocked by workspace policy or quota"
          description={
            run.summary?.limitations.join(' ') ||
            'Free-only or privacy routing policy prevented this run from executing. No automatic paid fallback or cloud egress occurred.'
          }
        />
      )}

      {/* Main 2-column command center matching M05 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Live browser view */}
        <Card className="lg:col-span-8 flex flex-col justify-between" padding="md">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[16px] font-semibold text-[#14283C]">Live browser view</h2>
                <p className="text-[12px] text-[#526779]">
                  Authorized tab ·{' '}
                  {session?.authorized_origin || (isPreviewMode ? 'crm.example.test' : 'No active origin')} · Updated{' '}
                  {session ? formatTimestamp(session.last_frame_at) : 'unavailable'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Camera className="h-3.5 w-3.5" />}
                  onClick={() => void handleCaptureFrame()}
                  loading={commandLoading === 'frame'}
                  disabled={!session || !canControl || isTerminal}
                >
                  {isPreviewMode ? 'Capture frame' : 'Record observation'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<KeyRound className="h-3.5 w-3.5" />}
                  onClick={() => void handleAuthHandoff()}
                  loading={commandLoading === 'handoff'}
                  disabled={!session || !canControl || isTerminal}
                >
                  Auth handoff
                </Button>
              </div>
            </div>

            {session ? (
              <div className="rounded-[12px] bg-[#11263A] p-3.5 sm:p-4 text-white">
                {/* Browser chrome bar */}
                <div className="flex items-center gap-2.5 mb-3">
                  <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#D96B6B]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#E5B85C]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#3DA377]" />
                  </div>
                  <div className="flex-1 truncate rounded-md bg-white px-3 py-1 text-[12px] font-mono text-[#14283C]">
                    {session.current_url || 'Origin pending'}
                  </div>
                </div>

                {/* Browser viewport: preview fixture rows vs honest HTTP observation/stream capability disclosure */}
                {isPreviewMode || session.redacted_rows.length > 0 ? (
                  <div className="rounded-[8px] bg-white p-4 text-[#14283C]">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div>
                        <p className="text-[16px] font-semibold text-[#14283C]">
                          {isPreviewMode ? 'Northstar CRM' : session.authorized_origin || 'Authorized page'}
                        </p>
                        <p className="text-[12px] text-[#526779]">
                          {session.status === 'auth_handoff'
                            ? 'Manual authentication handoff · sensitive login fields masked'
                            : 'Redacted DOM observation rows · sensitive fields masked'}
                        </p>
                      </div>
                      {session.status === 'auth_handoff' && (
                        <StatusChip
                          tone="warning"
                          label="Manual login required"
                          icon={<KeyRound className="h-3.5 w-3.5" />}
                        />
                      )}
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead>
                          <tr className="border-b border-[#E8EFF3] text-[12px] text-[#526779]">
                            <th className="py-2 pr-4 font-medium">Enquiry</th>
                            <th className="py-2 pr-4 font-medium">Contact</th>
                            <th className="py-2 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF3F6]">
                          {session.redacted_rows.map((row) => (
                            <tr key={row.id}>
                              <td className="py-2.5 pr-4 font-semibold font-mono text-[#14283C]">{row.id}</td>
                              <td className="py-2.5 pr-4 text-[#526779]">{row.contact}</td>
                              <td className="py-2.5 font-medium text-[#895213]">
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="h-2 w-2 rounded-full bg-[#B4701D]" aria-hidden="true" />
                                  {row.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-[8px] bg-white p-5 text-[#14283C] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[15px] font-semibold text-[#14283C]">
                        {session.status === 'auth_handoff'
                          ? 'Manual authentication handoff active'
                          : 'Live frame stream unavailable'}
                      </p>
                      <StatusChip
                        tone={session.status === 'auth_handoff' ? 'warning' : 'neutral'}
                        label={
                          session.status === 'auth_handoff'
                            ? 'Manual login required'
                            : `Session: ${session.status}`
                        }
                      />
                    </div>
                    <p className="text-[13px] leading-[20px] text-[#526779]">
                      {session.status === 'auth_handoff'
                        ? 'Complete authentication directly in the authorized companion browser tab. Sensitive credentials are never streamed or stored.'
                        : 'Session metadata is attached, but live browser frame streaming is not connected in this runtime. Any captured screenshots appear under the Evidence tab once verified.'}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-[12px] border border-dashed border-[#C7D6DF] bg-[#F8FAFC] p-8 text-center">
                <p className="text-[14px] font-medium text-[#14283C]">No active browser session attached</p>
                <p className="text-[12px] text-[#526779] mt-1">
                  This run is in <span className="font-mono">{run.status}</span> state and does not hold an active
                  companion browser tab.
                </p>
              </div>
            )}
          </div>
        </Card>

        {/* Right: Execution tracker */}
        <Card className="lg:col-span-4 flex flex-col justify-between" padding="md">
          <div>
            <h2 className="text-[16px] font-semibold text-[#14283C]">Execution tracker</h2>
            <p className="text-[12px] text-[#526779] mt-0.5 tabular-nums">
              {completedSteps} of {steps.length || 1} completed · last seq {run.last_seq}
            </p>

            <div className="mt-3 mb-4">
              <ProgressBar
                label="Step progress"
                value={completedSteps}
                max={steps.length || 1}
                valueText={`${completedSteps} / ${steps.length || 1}`}
              />
            </div>

            {steps.length === 0 ? (
              <p className="text-[13px] text-[#526779]">No execution steps recorded for this run yet.</p>
            ) : (
              <ol className="space-y-3">
                {steps.map((step) => {
                  const icon =
                    step.status === 'completed' ? (
                      <CheckCircle2 className="h-4 w-4 text-[#166B47] shrink-0 mt-0.5" />
                    ) : step.status === 'running' ? (
                      <Activity className="h-4 w-4 text-[#245B9B] shrink-0 mt-0.5" />
                    ) : step.status === 'paused' ? (
                      <Pause className="h-4 w-4 text-[#895213] shrink-0 mt-0.5" />
                    ) : step.status === 'failed' || step.status === 'blocked' ? (
                      <XCircle className="h-4 w-4 text-[#A32C39] shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="h-4 w-4 text-[#8699A8] shrink-0 mt-0.5" />
                    );

                  return (
                    <li key={step.id} className="flex items-start gap-2.5">
                      {icon}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[13px] font-semibold text-[#14283C]">{step.title}</p>
                          {step.risk === 'sensitive_write' && <RiskChip risk={step.risk} />}
                        </div>
                        <p className="text-[12px] text-[#526779]">{step.detail}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {isPreviewMode && apiClient.simulateNextRunEvent && !isTerminal && (
            <div className="mt-5 pt-4 border-t border-[#E8EFF3]">
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                leftIcon={<Sparkles className="h-3.5 w-3.5 text-[#007C76]" />}
                loading={commandLoading === 'sim_event'}
                onClick={() => void handleSimulateNextEvent()}
              >
                Simulate next live event (seq +1)
              </Button>
              <p className="mt-1.5 text-[11px] text-[#526779] text-center">
                Preview-only event generator validated by BigInt SequenceGuard.
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* Bottom Tabbed Run Details matching M05 */}
      <Card padding="none">
        <div className="px-5 pt-4 border-b border-[#E8EFF3]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Run details</h2>
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void invalidateRunQueries()}
            >
              Refresh snapshot
            </Button>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto" role="tablist" aria-label="Run inspection tabs">
            {(
              [
                { id: 'items', label: 'Items' },
                { id: 'mappings', label: `Form mappings${missingMappings > 0 ? ` (${missingMappings})` : ''}` },
                { id: 'agents', label: 'Agents' },
                { id: 'routes', label: 'Model routes' },
                { id: 'evidence', label: 'Evidence' },
                { id: 'events', label: `Events (${liveEvents.length})` },
              ] as { id: DetailTab; label: string }[]
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-2 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'border-[#007C76] text-[#00645F] bg-[#DBF4EF]/30 rounded-t-md'
                      : 'border-transparent text-[#526779] hover:text-[#14283C]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-5">
          {activeTab === 'items' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-[10px] border border-[#E8EFF3] bg-[#F8FAFC] p-3.5">
                <div>
                  <p className="text-[12px] text-[#526779]">Item count</p>
                  <p className="text-[15px] font-semibold text-[#14283C] tabular-nums">{observedCount} observed</p>
                </div>
                <div>
                  <p className="text-[12px] text-[#526779]">Verified</p>
                  <p className="text-[15px] font-semibold text-[#14283C] tabular-nums">{verifiedCount} verified</p>
                </div>
                <div>
                  <p className="text-[12px] text-[#526779]">Unknown</p>
                  <p className="text-[15px] font-semibold text-[#14283C] tabular-nums">{unknownCount} pending</p>
                </div>
                <div>
                  <p className="text-[12px] text-[#526779]">Exceptions</p>
                  <p className="text-[15px] font-semibold text-[#14283C] tabular-nums">{failedCount}</p>
                </div>
              </div>

              {items.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-[#E8EFF3] text-[12px] text-[#526779]">
                        <th className="py-2 pr-4 font-medium">Record</th>
                        <th className="py-2 pr-4 font-medium">Source reference</th>
                        <th className="py-2 pr-4 font-medium">Verification</th>
                        <th className="py-2 pr-4 font-medium">Effect</th>
                        <th className="py-2 font-medium">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF3F6]">
                      {items.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-[#14283C]">{item.record_key}</td>
                          <td className="py-2.5 pr-4 text-[#526779]">{item.source_ref}</td>
                          <td className="py-2.5 pr-4">
                            <VerificationChip verification={item.verification} />
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-[12px] text-[#526779]">{item.effect_state}</td>
                          <td className="py-2.5 text-[#526779]">{item.note ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[13px] text-[#526779]">No individual extracted rows recorded yet for this run.</p>
              )}
            </div>
          )}

          {activeTab === 'mappings' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-[14px] font-semibold text-[#14283C]">Proposed form field mappings</p>
                  <p className="text-[12px] text-[#526779]">
                    Confirming a field mapping never submits the external form automatically.
                  </p>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                  onClick={() => navigate(`/runs/${run.id}/mappings`)}
                >
                  Open form mapping review
                </Button>
              </div>
              {mappings.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {mappings.map((m) => (
                    <div key={m.id} className="rounded-lg border border-[#E8EFF3] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#14283C]">{m.field_label}</span>
                        <StatusChip
                          tone={
                            m.status === 'confirmed'
                              ? 'success'
                              : m.status === 'missing'
                                ? 'danger'
                                : m.status === 'rejected'
                                  ? 'neutral'
                                  : 'info'
                          }
                          label={m.status}
                        />
                      </div>
                      <p className="mt-1 text-[12px] font-mono text-[#526779]">
                        {m.input_reference ?? 'Not supplied'}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-[#526779]">No form mappings are attached to this run.</p>
              )}
            </div>
          )}

          {activeTab === 'agents' && (
            <div className="space-y-3">
              <p className="text-[12px] text-[#526779]">
                Specialist agents inherit the parent run scope and cannot dispatch browser actions outside approved
                steps.
              </p>
              {(agentsQuery.data ?? []).length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(agentsQuery.data ?? []).map((agent) => (
                    <div key={agent.id} className="rounded-lg border border-[#D9E3E9] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[14px] font-semibold text-[#14283C]">{agent.label}</span>
                        <StatusChip
                          tone={
                            agent.status === 'completed'
                              ? 'success'
                              : agent.status === 'running'
                                ? 'info'
                                : agent.status === 'cancelled'
                                  ? 'danger'
                                  : 'neutral'
                          }
                          label={agent.status}
                        />
                      </div>
                      <p className="text-[12px] text-[#526779] mt-1">{agent.scope_note}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-[#526779]">No specialist subtasks recorded for this run.</p>
              )}
            </div>
          )}

          {activeTab === 'routes' && (
            <div className="space-y-3">
              {(routesQuery.data ?? []).length > 0 ? (
                <div className="divide-y divide-[#E8EFF3]">
                  {(routesQuery.data ?? []).map((route) => (
                    <div key={route.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-semibold text-[#14283C]">
                          {route.step_title} · <span className="font-mono text-[#00645F]">{route.model_key}</span>
                        </p>
                        <p className="text-[12px] text-[#526779] mt-0.5">{route.reason}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusChip
                          tone={route.location === 'local' ? 'primary' : 'info'}
                          label={route.location === 'local' ? 'Local' : 'Cloud'}
                          icon={<Cpu className="h-3.5 w-3.5" />}
                        />
                        <span className="text-[12px] text-[#526779] tabular-nums">
                          {formatTimestamp(route.occurred_at)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-[#526779]">No model inference routes recorded for this run.</p>
              )}
            </div>
          )}

          {activeTab === 'evidence' && (
            <div className="space-y-4">
              <KeyValueList
                items={[
                  { label: 'Run ID', value: run.id, mono: true },
                  { label: 'Authoritative revision', value: run.revision, mono: true },
                  { label: 'Control epoch', value: run.control_epoch, mono: true },
                  { label: 'Last event seq', value: run.last_seq, mono: true },
                  { label: 'Verification state', value: run.verification.toUpperCase() },
                  {
                    label: 'Redacted evidence snapshot',
                    value: session ? `Captured at ${formatTimestamp(session.last_frame_at)}` : 'Unavailable',
                  },
                  {
                    label: 'Recorded limitations',
                    value: run.summary?.limitations.join(' · ') || 'None reported',
                  },
                ]}
              />
              <div className="flex flex-wrap gap-2">
                <Link
                  to={`/runs/${run.id}/mappings`}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#007C76] hover:underline"
                >
                  <Table2 className="h-4 w-4" />
                  <span>Inspect field mappings</span>
                </Link>
                <span className="text-[#C7D6DF]">·</span>
                <Link
                  to="/approvals"
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#007C76] hover:underline"
                >
                  <FileCheck2 className="h-4 w-4" />
                  <span>Open human approvals</span>
                </Link>
              </div>
            </div>
          )}

          {activeTab === 'events' && (
            <div className="space-y-2.5">
              {liveEvents.length === 0 ? (
                <p className="text-[13px] text-[#526779]">No run events received yet.</p>
              ) : (
                <ol className="divide-y divide-[#E8EFF3]">
                  {[...liveEvents].reverse().map((ev) => (
                    <li key={ev.event_id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] rounded bg-[#F0F4F7] px-1.5 py-0.5 text-[#3E5263]">
                            seq {ev.seq}
                          </span>
                          <span className="font-mono text-[12px] font-semibold text-[#14283C]">{ev.type}</span>
                        </div>
                        {typeof ev.payload.message === 'string' && (
                          <p className="text-[12px] text-[#526779] mt-0.5">{ev.payload.message}</p>
                        )}
                      </div>
                      <span className="text-[12px] text-[#526779] tabular-nums shrink-0">
                        {formatTimestamp(ev.occurred_at)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </Card>

      <ConfirmationDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => void handleCommand('cancel')}
        title={`Cancel run ${shortRunCode(run.id)}?`}
        description="Cancelling stops any remaining steps immediately. Already-observed evidence is preserved, and any unknown external effects must be reconciled before retrying."
        confirmLabel="Cancel run"
        tone="danger"
        loading={commandLoading === 'cancel'}
      />
    </div>
  );
};
