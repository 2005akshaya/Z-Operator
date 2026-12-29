import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  HelpCircle,
  History,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  generateIdempotencyKey,
  type Problem,
  type Run,
  type VerificationState,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Banner, InlineProblem, RunStateChip, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function formatRunCode(run: Run): string {
  return `R-${run.id.slice(-4).toUpperCase()}`;
}

function formatRunDateLabel(iso: string, isPreviewMode: boolean): string {
  if (isPreviewMode) {
    if (iso.startsWith('2026-12-23')) {
      return `Today ${iso.slice(11, 16)}`;
    }
    if (iso.startsWith('2026-12-22')) {
      return 'Yesterday';
    }
    return iso.slice(0, 10);
  }
  const todayUtc = new Date().toISOString().slice(0, 10);
  const yesterdayUtc = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  if (iso.startsWith(todayUtc)) {
    return `Today ${iso.slice(11, 16)}`;
  }
  if (iso.startsWith(yesterdayUtc)) {
    return 'Yesterday';
  }
  return iso.slice(0, 10);
}

function CheckResultCell({ result }: { result: VerificationState }) {
  if (result === 'pass') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#166B47]">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Pass</span>
      </span>
    );
  }
  if (result === 'fail') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#A32C39]">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Fail</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#895213]">
      <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Unknown</span>
    </span>
  );
}

/**
 * H01 & H02 — Immutable Run History & Read-Only Execution Replay (Frame M13 · Features F16, F25)
 */
export const HistoryReplayPage: React.FC = () => {
  const { id: routeRunId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode } = useApp();
  const { pushToast } = useToast();

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [periodFilter, setPeriodFilter] = useState<'7d' | '30d' | 'all'>('7d');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [frameIndexByRun, setFrameIndexByRun] = useState<Record<string, number>>({});
  const [isPlaying, setIsPlaying] = useState(false);

  const [rerunning, setRerunning] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [mutationProblem, setMutationProblem] = useState<Problem | null>(null);

  const canRerun = hasCapability(capabilities, 'run.start');

  const runsQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'history'],
    queryFn: () => apiClient.listRuns(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const [mountNow] = useState(() => Date.now());
  const runs = useMemo(() => runsQuery.data?.items ?? [], [runsQuery.data]);

  const filteredRuns = useMemo(() => {
    const refNow = isPreviewMode ? new Date('2026-12-23T23:59:59Z').getTime() : mountNow;
    const cutoff7d = refNow - 7 * 86400000;
    const cutoff30d = refNow - 30 * 86400000;

    return runs.filter((run) => {
      if (statusFilter !== 'all' && run.status !== statusFilter) {
        return false;
      }
      const ts = new Date(run.created_at).getTime();
      if (periodFilter === '7d' && ts < cutoff7d) return false;
      if (periodFilter === '30d' && ts < cutoff30d) return false;
      return true;
    });
  }, [runs, periodFilter, statusFilter, isPreviewMode, mountNow]);

  const activeRun = useMemo(() => {
    const preferred = routeRunId ?? selectedRunId;
    return (
      (preferred ? filteredRuns.find((r) => r.id === preferred) : null) ??
      (preferred ? runs.find((r) => r.id === preferred) : null) ??
      filteredRuns[0] ??
      null
    );
  }, [filteredRuns, runs, routeRunId, selectedRunId]);

  const replayQuery = useQuery({
    queryKey: ['run-replay', activeWorkspaceId, activeRun?.id],
    queryFn: () => apiClient.getRunReplay(activeWorkspaceId!, activeRun!.id),
    enabled: Boolean(activeWorkspaceId && activeRun?.id),
  });

  const verificationQuery = useQuery({
    queryKey: ['run-verification', activeWorkspaceId, activeRun?.id],
    queryFn: () => apiClient.getRunVerification(activeWorkspaceId!, activeRun!.id),
    enabled: Boolean(activeWorkspaceId && activeRun?.id),
  });

  const canReadData = hasCapability(capabilities, 'data.read');
  const reportsQuery = useQuery({
    queryKey: ['run-reports', activeWorkspaceId, activeRun?.id],
    queryFn: () => apiClient.listReports(activeWorkspaceId!, { run_id: activeRun!.id }),
    enabled: Boolean(activeWorkspaceId && activeRun?.id && canReadData),
  });

  const replayFrames = useMemo(() => replayQuery.data ?? [], [replayQuery.data]);
  const verification = verificationQuery.data ?? null;
  const runReports = (reportsQuery.data?.items ?? []).filter((r) => r.run_id === activeRun?.id && r.status === 'ready');

  const canGenerate = canReadData && hasCapability(capabilities, 'report.create');
  const datasetsQuery = useQuery({
    queryKey: ['run-datasets', activeWorkspaceId, activeRun?.id],
    queryFn: () => apiClient.listDatasets(activeWorkspaceId!, { run_id: activeRun!.id }),
    enabled: Boolean(activeWorkspaceId && activeRun?.id && canGenerate && !runReports.length && reportsQuery.isSuccess),
  });
  const dataset = datasetsQuery.data?.items.find((d) => d.run_id === activeRun?.id);
  const defaultFrameIndex = Math.max(0, replayFrames.length - 2);
  const rawFrameIndex = activeRun ? (frameIndexByRun[activeRun.id] ?? defaultFrameIndex) : 0;
  const frameIndex = Math.min(Math.max(0, rawFrameIndex), Math.max(0, replayFrames.length - 1));

  const setActiveFrameIndex = (updater: number | ((prev: number) => number)) => {
    if (!activeRun) return;
    setFrameIndexByRun((prev) => {
      const current = prev[activeRun.id] ?? defaultFrameIndex;
      const next = typeof updater === 'function' ? updater(current) : updater;
      return { ...prev, [activeRun.id]: next };
    });
  };

  useEffect(() => {
    if (!isPlaying || !activeRun || replayFrames.length <= 1) return;
    const runId = activeRun.id;
    const maxIdx = replayFrames.length - 1;
    const timer = window.setInterval(() => {
      setFrameIndexByRun((prev) => {
        const current = prev[runId] ?? Math.max(0, maxIdx - 1);
        if (current >= maxIdx) {
          setIsPlaying(false);
          return prev;
        }
        return { ...prev, [runId]: current + 1 };
      });
    }, 1100);
    return () => window.clearInterval(timer);
  }, [isPlaying, activeRun, replayFrames.length]);

  const activeProblem =
    mutationProblem ??
    (isApiError(runsQuery.error) ? runsQuery.error.problem : null) ??
    (isApiError(replayQuery.error) ? replayQuery.error.problem : null) ??
    (isApiError(verificationQuery.error) ? verificationQuery.error.problem : null);

  const handleSelectRun = (run: Run) => {
    setSelectedRunId(run.id);
    setIsPlaying(false);
    navigate(`/history/${run.id}`);
  };

  const handleRerun = async () => {
    if (!activeWorkspaceId || !activeRun) return;
    setRerunning(true);
    setMutationProblem(null);
    try {
      const freshRun = await apiClient.rerunFromHistory(activeWorkspaceId, activeRun.id, {
        idempotencyKey: generateIdempotencyKey(),
      });
      pushToast({
        tone: 'success',
        title: `Started fresh rerun`,
        description: `Original history for ${formatRunCode(activeRun)} remains immutable.`,
      });
      navigate(`/runs/${freshRun.id}`);
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setRerunning(false);
    }
  };

  const handleDownloadReport = async () => {
    if (!activeWorkspaceId || !activeRun || downloading) return;
    setDownloading(true);
    setMutationProblem(null);
    try {
      let latest = runReports[0];
      if (!latest && dataset && canGenerate) {
        latest = await apiClient.createReport(activeWorkspaceId, activeRun.id, {
          dataset_id: dataset.id, format: 'csv', output_fields: [], include_verification_summary: true,
        }, { idempotencyKey: generateIdempotencyKey() });
        void reportsQuery.refetch();
      }
      if (!latest || latest.status !== 'ready' || latest.run_id !== activeRun.id) {
        pushToast({ tone: 'info', title: 'A report is not ready for this run yet.' });
        return;
      }
      const artifact = await apiClient.downloadReport(activeWorkspaceId, latest.id);
      pushToast({
        tone: 'success',
        title: `Downloaded ${artifact.filename}`,
        description: `Verified SHA-256 ${artifact.sha256.slice(0, 12)}… · Formula sanitized.`,
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setDownloading(false);
    }
  };

  const activeFrame = replayFrames[frameIndex] ?? replayFrames[0] ?? null;

  if (runsQuery.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading execution history">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="h-96 lg:col-span-5" />
          <SkeletonBlock className="h-96 lg:col-span-7" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Execution history"
        subtitle={
          activeRun
            ? `Read-only replay for ${formatRunCode(activeRun)} · ${activeRun.task_title ?? 'Recorded run'}`
            : 'Inspect immutable run records, redacted replay timelines, and independent verification checks.'
        }
        meta={<SyntheticDataNotice label="Synthetic history & replay" />}
        actions={
          activeRun && (
            <Button
              variant="primary"
              leftIcon={<RotateCcw className="h-4 w-4" />}
              loading={rerunning}
              disabled={!canRerun}
              disabledReason="Operator capability (run.start) is required to launch a reviewed rerun."
              onClick={() => void handleRerun()}
            >
              Rerun reviewed plan
            </Button>
          )
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setMutationProblem(null);
            void runsQuery.refetch();
            void replayQuery.refetch();
            void verificationQuery.refetch();
          }}
        />
      )}

      {!activeProblem && runs.length === 0 ? (
        <EmptyState
          icon={<History className="h-5 w-5" />}
          title="No execution history recorded"
          description="Once runs execute in this workspace, their immutable redacted timelines and verification checks appear here."
          action={
            <Button variant="primary" onClick={() => navigate('/tasks/new')}>
              Create a task
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Run history list (Frame M13) */}
          <Card padding="md" className="lg:col-span-5 space-y-4">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Run history</h2>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="history-period-filter" className="sr-only">
                  Filter period
                </label>
                <select
                  id="history-period-filter"
                  aria-label="Filter period"
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value as '7d' | '30d' | 'all')}
                  className="w-full min-h-[38px] rounded-lg border border-[#D9E3E9] bg-white px-3 text-[13px] font-medium text-[#14283C]"
                >
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="all">All time</option>
                </select>
              </div>
              <div>
                <label htmlFor="history-status-filter" className="sr-only">
                  Filter run state
                </label>
                <select
                  id="history-status-filter"
                  aria-label="Filter run state"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-full min-h-[38px] rounded-lg border border-[#D9E3E9] bg-white px-3 text-[13px] font-medium text-[#14283C]"
                >
                  <option value="all">All states</option>
                  <option value="completed">Completed</option>
                  <option value="partial">Partial</option>
                  <option value="running">Running</option>
                  <option value="failed">Failed</option>
                  <option value="blocked">Blocked</option>
                </select>
              </div>
            </div>

            {filteredRuns.length === 0 ? (
              <EmptyState
                title="No matching runs"
                description="Broaden the date range or run status filter to view archived runs."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPeriodFilter('all');
                      setStatusFilter('all');
                    }}
                  >
                    Show all runs
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {filteredRuns.map((run) => {
                  const selected = activeRun?.id === run.id;
                  const displayStatus =
                    isPreviewMode && run.id.endsWith('2408') && run.status === 'running' ? 'partial' : run.status;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => handleSelectRun(run)}
                      className={`w-full text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#007C76] bg-[#DBF4EF]/55'
                          : 'border-[#E1EAF0] bg-white hover:border-[#B5C6D0]'
                      }`}
                    >
                      <p className="text-[14px] font-semibold text-[#14283C]">
                        {run.task_title ?? 'Recorded run'}
                      </p>
                      <p className="text-[12px] text-[#526779] mt-0.5 tabular-nums">
                        {formatRunDateLabel(run.updated_at, isPreviewMode)} · {formatRunCode(run)}
                      </p>
                      <div className="mt-2">
                        <RunStateChip status={displayStatus} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Right: Recorded run evidence & replay (Frame M13) */}
          <Card padding="lg" className="lg:col-span-7 space-y-5">
            {replayQuery.isLoading || verificationQuery.isLoading ? (
              <div className="space-y-4" aria-busy="true">
                <SkeletonBlock className="h-7 w-48" />
                <SkeletonBlock className="h-16" />
                <SkeletonBlock className="h-28" />
                <SkeletonBlock className="h-40" />
              </div>
            ) : !activeRun ? (
              <EmptyState
                title="Select a run to replay"
                description="Choose a recorded run from the list to scrub its redacted timeline and inspect verification checks."
              />
            ) : (
              <>
                <div>
                  <h2 className="text-[16px] font-semibold text-[#14283C]">Recorded run evidence</h2>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <StatusChip tone="info" label="Read-only replay" />
                    <RunStateChip
                      status={
                        activeRun.id.endsWith('2408') && activeRun.status === 'running'
                          ? 'partial'
                          : activeRun.status
                      }
                    />
                  </div>
                </div>

                {verification && (
                  <Banner
                    tone={
                      verification.overall === 'pass'
                        ? 'success'
                        : verification.overall === 'fail'
                          ? 'danger'
                          : 'warning'
                    }
                    title={verification.summary_title}
                    description={verification.summary_detail}
                  />
                )}

                {/* Replay captured events scrubber (Frame M13) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[15px] font-semibold text-[#14283C]">Replay captured events</h3>
                    <span className="text-[12px] font-mono text-[#526779] tabular-nums">
                      Step {replayFrames.length > 0 ? frameIndex + 1 : 0} of {replayFrames.length}
                    </span>
                  </div>

                  {replayFrames.length > 0 && (
                    <>
                      <div className="space-y-1.5">
                        <input
                          type="range"
                          aria-label="Replay timeline scrubber"
                          min={0}
                          max={Math.max(0, replayFrames.length - 1)}
                          value={frameIndex}
                          onChange={(e) => {
                            setIsPlaying(false);
                            setActiveFrameIndex(Number(e.target.value));
                          }}
                          className="w-full accent-[#007C76] cursor-pointer"
                        />
                        <div className="flex items-center justify-between text-[12px] font-mono text-[#526779] tabular-nums">
                          <span>{replayFrames[0].time_label}</span>
                          <span>{replayFrames[replayFrames.length - 1].time_label}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={frameIndex <= 0}
                          onClick={() => {
                            setIsPlaying(false);
                            setActiveFrameIndex((i) => Math.max(0, i - 1));
                          }}
                        >
                          Previous
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                          disabled={replayFrames.length <= 1}
                          onClick={() => {
                            if (frameIndex >= replayFrames.length - 1) {
                              setActiveFrameIndex(0);
                            }
                            setIsPlaying((prev) => !prev);
                          }}
                        >
                          {isPlaying ? 'Pause replay' : 'Play replay'}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={frameIndex >= replayFrames.length - 1}
                          onClick={() => {
                            setIsPlaying(false);
                            setActiveFrameIndex((i) => Math.min(replayFrames.length - 1, i + 1));
                          }}
                        >
                          Next
                        </Button>
                      </div>

                      {activeFrame && (
                        <div
                          data-testid="replay-frame-card"
                          className="rounded-[10px] border border-[#D9E3E9] bg-[#F8FAFC] p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[14px] font-semibold text-[#14283C]">{activeFrame.step_title}</p>
                            <span className="font-mono text-[12px] text-[#526779] tabular-nums">
                              seq {activeFrame.seq} · {activeFrame.time_label}
                            </span>
                          </div>
                          <p className="mt-1 text-[13px] text-[#3E5263]">{activeFrame.summary}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#526779]">
                            <span className="font-mono">{activeFrame.origin}</span>
                            <span>·</span>
                            <span>{activeFrame.redacted ? 'Sensitive fields redacted' : 'Standard capture'}</span>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Verification checks table (Frame M13) */}
                {verification && (
                  <div className="space-y-2.5">
                    <h3 className="text-[15px] font-semibold text-[#14283C]">Verification checks</h3>
                    <div className="overflow-x-auto rounded-[10px] border border-[#E5EDF2]">
                      <table className="w-full min-w-[460px] text-left border-collapse text-[13px]">
                        <thead>
                          <tr className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                            <th className="py-2.5 px-3">Check</th>
                            <th className="py-2.5 px-3">Expected</th>
                            <th className="py-2.5 px-3">Observed</th>
                            <th className="py-2.5 px-3">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EDF2F6] text-[#14283C]">
                          {verification.checks.map((chk) => (
                            <tr key={chk.id}>
                              <td className="py-2.5 px-3 font-semibold">{chk.name}</td>
                              <td className="py-2.5 px-3 font-mono text-[12px] tabular-nums">{chk.expected}</td>
                              <td className="py-2.5 px-3 font-mono text-[12px] tabular-nums">{chk.observed}</td>
                              <td className="py-2.5 px-3">
                                <CheckResultCell result={chk.result} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Button
                    variant="secondary"
                    leftIcon={<ShieldCheck className="h-4 w-4" />}
                    onClick={() => navigate(`/runs/${activeRun.id}/verification`)}
                  >
                    View evidence
                  </Button>
                  <Button
                    variant="secondary"
                    leftIcon={<Download className="h-4 w-4" />}
                    loading={downloading || reportsQuery.isLoading || datasetsQuery.isLoading}
                    disabled={!canReadData || reportsQuery.isError || (!runReports.length && !(canGenerate && dataset))}
                    onClick={() => void handleDownloadReport()}
                  >
                    {reportsQuery.isError ? 'Reports unavailable' : runReports.length ? 'Download report' : dataset && canGenerate ? 'Create and download CSV' : 'No ready report for this run'}
                  </Button>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
