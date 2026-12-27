import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Compass,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  ShieldOff,
  StopCircle,
  Target,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { hasCapability } from '../../shared/security/rbac';
import type { DiscoveryCandidate, GoalMonitor } from '../../shared/types/contracts';
import { formatQuotedEtag, generateIdempotencyKey } from '../../shared/types/contracts';
import { ApiError } from '../../shared/api/client';
import { Button } from '../../shared/ui/Button';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import {
  Card,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const GOAL_TONE: Record<GoalMonitor['status'], 'success' | 'warning' | 'info' | 'danger' | 'neutral'> = {
  active: 'success',
  paused: 'warning',
  met: 'info',
  expired: 'neutral',
  stopped: 'danger',
  blocked: 'danger',
};

export const DiscoveryPage: React.FC = () => {
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const canManageDiscovery = hasCapability(capabilities, 'discovery.manage');
  const canManageGoals = hasCapability(capabilities, 'goal.manage');

  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);
  const [busyCandidateId, setBusyCandidateId] = useState<string | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [eraseSignalsOnWithdraw, setEraseSignalsOnWithdraw] = useState(true);
  const [goalBusy, setGoalBusy] = useState(false);
  const [stopGoalConfirm, setStopGoalConfirm] = useState(false);

  const consentsQuery = useQuery({
    queryKey: ['consents', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listConsents(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const candidatesQuery = useQuery({
    queryKey: ['discovery-candidates', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listDiscoveryCandidates(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId && canManageDiscovery),
  });

  const goalsQuery = useQuery({
    queryKey: ['goals', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listGoals(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const discoveryConsent = useMemo(
    () => (consentsQuery.data ?? []).find((c) => c.kind === 'discovery') ?? null,
    [consentsQuery.data],
  );
  const consentEnabled = Boolean(discoveryConsent?.granted);

  const candidates = useMemo(
    () => candidatesQuery.data?.items ?? [],
    [candidatesQuery.data?.items],
  );
  const visibleCandidates = useMemo(
    () => candidates.filter((c) => c.status !== 'dismissed'),
    [candidates],
  );

  const featuredGoal = useMemo(() => {
    const all = goalsQuery.data?.items ?? [];
    return all.find((g) => g.status === 'active') ?? all[0] ?? null;
  }, [goalsQuery.data?.items]);

  const goalChecksQuery = useQuery({
    queryKey: ['goal-checks', activeWorkspaceId, featuredGoal?.id],
    queryFn: ({ signal }) => apiClient.listGoalChecks(activeWorkspaceId!, featuredGoal!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && featuredGoal?.id),
  });

  const goalChecks = goalChecksQuery.data ?? [];

  const handleEnableDiscovery = async () => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setConsentBusy(true);
    try {
      await apiClient.recordConsent(
        activeWorkspaceId,
        { kind: 'discovery', granted: true },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['consents', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['discovery-candidates', activeWorkspaceId] }),
      ]);
      pushToast({
        tone: 'success',
        title: 'Discovery consent enabled',
        description: 'Only approved workspace domains are observed. Unrelated tabs are excluded.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to update discovery consent' });
      }
    } finally {
      setConsentBusy(false);
    }
  };

  const handleWithdrawDiscovery = async () => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setConsentBusy(true);
    try {
      await apiClient.recordConsent(
        activeWorkspaceId,
        { kind: 'discovery', granted: false },
        { idempotencyKey: generateIdempotencyKey() },
      );
      let erasedCount: number | null = null;
      if (eraseSignalsOnWithdraw) {
        const deletion = await apiClient.requestDeletion(
          activeWorkspaceId,
          {
            resource_kind: 'discovery_signals',
            reason: 'User withdrew automation discovery consent.',
          },
          { idempotencyKey: generateIdempotencyKey() },
        );
        erasedCount = deletion.removed_count;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['consents', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['discovery-candidates', activeWorkspaceId] }),
      ]);
      setWithdrawOpen(false);
      pushToast({
        tone: 'info',
        title: 'Discovery consent withdrawn',
        description:
          erasedCount !== null
            ? `Opt-in disabled and ${erasedCount} stored repetition candidate(s) erased.`
            : 'Opt-in disabled. No further repetition signals will be observed.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to withdraw discovery consent' });
      }
    } finally {
      setConsentBusy(false);
    }
  };

  const handleCandidateDecision = async (
    candidate: DiscoveryCandidate,
    decision: 'accept' | 'dismiss',
  ) => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setBusyCandidateId(candidate.id);
    try {
      const res = await apiClient.decideDiscoveryCandidate(
        activeWorkspaceId,
        candidate.id,
        { decision },
        {
          ifMatch: formatQuotedEtag(candidate.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['discovery-candidates', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['workflows', activeWorkspaceId] }),
      ]);
      if (decision === 'accept' && res.workflow) {
        pushToast({
          tone: 'success',
          title: 'Safe draft workflow created',
          description: `"${res.workflow.name}" is saved as a draft. Review and publish before running.`,
        });
      } else {
        pushToast({
          tone: 'info',
          title: 'Suggestion dismissed',
          description: `"${candidate.title}" removed from active discovery suggestions.`,
        });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to record candidate decision' });
      }
    } finally {
      setBusyCandidateId(null);
    }
  };

  const handleUpdateFeaturedGoal = async (nextStatus: 'active' | 'paused' | 'stopped') => {
    if (!activeWorkspaceId || !featuredGoal) return;
    setActionProblem(null);
    setGoalBusy(true);
    try {
      await apiClient.updateGoal(
        activeWorkspaceId,
        featuredGoal.id,
        { status: nextStatus },
        {
          ifMatch: formatQuotedEtag(featuredGoal.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['goals', activeWorkspaceId] });
      setStopGoalConfirm(false);
      pushToast({
        tone: 'success',
        title: `Goal monitor ${nextStatus}`,
        description: `${featuredGoal.name} is now ${nextStatus}.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to update goal monitor' });
      }
    } finally {
      setGoalBusy(false);
    }
  };

  const isLoading = consentsQuery.isLoading || candidatesQuery.isLoading;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Discovery & goal monitoring"
          subtitle="Opt-in suggestions and measurable, finite monitoring."
        />
        <div className="grid gap-6 lg:grid-cols-2">
          <SkeletonBlock className="h-96" />
          <SkeletonBlock className="h-96" />
        </div>
      </div>
    );
  }

  const remainingChecks = featuredGoal
    ? Math.max(0, featuredGoal.max_checks - featuredGoal.checks_done)
    : 0;
  const progressPercent =
    featuredGoal && featuredGoal.current_metric_value != null
      ? Math.min(
          100,
          Math.max(
            8,
            Math.round(
              ((featuredGoal.target_baseline_value - featuredGoal.current_metric_value) /
                featuredGoal.target_baseline_value) *
                100,
            ),
          ),
        )
      : featuredGoal
        ? Math.min(
            100,
            Math.round((featuredGoal.checks_done / Math.max(1, featuredGoal.max_checks)) * 100),
          )
        : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Discovery & goal monitoring"
        subtitle="Opt-in suggestions and measurable, finite monitoring."
        actions={
          <Button variant="primary" onClick={() => navigate('/goals')}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New goal</span>
          </Button>
        }
      />

      <SyntheticDataNotice />

      {actionProblem && (
        <InlineProblem
          problem={actionProblem.problem}
          onRetry={() => {
            setActionProblem(null);
            void candidatesQuery.refetch();
          }}
        />
      )}

      {candidatesQuery.isError && (
        <InlineProblem
          problem={candidatesQuery.error instanceof ApiError ? candidatesQuery.error.problem : null}
          fallbackMessage="Unable to load automation discovery suggestions."
          onRetry={() => void candidatesQuery.refetch()}
        />
      )}

      {/* Frame M18 Two-Column Layout */}
      <div className="grid gap-6 lg:grid-cols-2 items-start">
        {/* Left: Automation Discovery */}
        <Card title="Automation discovery">
          <div className="space-y-4">
            {/* Consent Banner */}
            {consentEnabled ? (
              <div className="rounded-[10px] border border-[#B4E6DD] bg-[#EAF8F4] px-4 py-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#18794E]">
                  <span className="h-2 w-2 rounded-full bg-[#18794E]" aria-hidden="true" />
                  <span>Discovery consent: enabled</span>
                </div>
                <p className="mt-1 text-[12px] text-[#285E47]">
                  {discoveryConsent?.scope_label ??
                    'Allowed CRM domain only · no unrelated browsing.'}
                </p>
              </div>
            ) : (
              <div className="rounded-[10px] border border-[#E6C792] bg-[#FEF6E7] px-4 py-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#895213]">
                  <ShieldOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Discovery consent: disabled</span>
                </div>
                <p className="text-[12px] text-[#7A4B16]">
                  Repetition discovery is strictly opt-in. Enable consent to detect repeated tasks
                  on approved workspace origins only. Unrelated tabs and secret inputs are never
                  inspected.
                </p>
                {canManageDiscovery && (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={consentBusy}
                    onClick={() => void handleEnableDiscovery()}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Enable opt-in discovery</span>
                  </Button>
                )}
              </div>
            )}

            {/* Discovery Candidates */}
            {!consentEnabled ? (
              <EmptyState
                icon={<Compass className="h-6 w-6" />}
                title="Discovery paused"
                description="No browser repetition signals are collected while discovery consent is disabled."
              />
            ) : visibleCandidates.length === 0 ? (
              <EmptyState
                icon={<Compass className="h-6 w-6" />}
                title="No new workflow suggestions"
                description="When repeated read-only or bounded patterns are observed on allowed origins, safe draft suggestions will appear here."
              />
            ) : (
              <div className="space-y-4">
                {visibleCandidates.map((cand) => {
                  const isBusy = busyCandidateId === cand.id;
                  const isAccepted = cand.status === 'accepted';
                  return (
                    <div
                      key={cand.id}
                      className="rounded-[12px] border border-[#D9E3E9] bg-white p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-[15px] font-semibold text-[#14283C]">{cand.title}</h3>
                          <p className="mt-0.5 text-[13px] text-[#3E5568]">{cand.rationale}</p>
                        </div>
                        {isAccepted && <StatusBadge tone="success" label="Draft created" />}
                      </div>

                      <p className="text-[12px] text-[#526779]">
                        Estimate: {cand.estimated_minutes_saved} min saved per use · Scope:{' '}
                        <span className="font-mono text-[#14283C]">{cand.site_origin}</span>
                      </p>

                      {cand.proposed_steps.length > 0 && (
                        <ol className="list-decimal list-inside space-y-0.5 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[12px] text-[#3E5568]">
                          {cand.proposed_steps.map((step, i) => (
                            <li key={`${cand.id}-s-${i}`}>{step}</li>
                          ))}
                        </ol>
                      )}

                      {isAccepted && cand.workflow_id ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[12px] text-[#18794E]">
                            Converted to safe draft (not auto-published).
                          </span>
                          <Link
                            to={`/workflows/${cand.workflow_id}/edit`}
                            className="inline-flex items-center gap-1 text-[13px] font-medium text-[#007C76] hover:underline"
                          >
                            <span>Open in workflow builder</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 pt-1">
                          <Button
                            variant="primary"
                            loading={isBusy}
                            disabled={!canManageDiscovery}
                            onClick={() => void handleCandidateDecision(cand, 'accept')}
                          >
                            Accept as draft
                          </Button>
                          <Button
                            variant="secondary"
                            loading={isBusy}
                            disabled={!canManageDiscovery}
                            onClick={() => void handleCandidateDecision(cand, 'dismiss')}
                          >
                            Dismiss
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Withdraw Consent Action */}
            {consentEnabled && canManageDiscovery && (
              <div className="pt-2">
                <Button
                  variant="danger"
                  className="w-full"
                  onClick={() => setWithdrawOpen(true)}
                >
                  Withdraw discovery consent
                </Button>
              </div>
            )}
          </div>
        </Card>

        {/* Right: Goal Monitor Summary (Frame M18 right column) */}
        <Card
          title="Goal monitor"
          subtitle={featuredGoal?.name ?? 'Finite read-only condition tracking'}
          actions={
            <Link
              to="/goals"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#007C76] hover:underline"
            >
              <span>All goals</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          }
        >
          {goalsQuery.isLoading ? (
            <SkeletonBlock className="h-72" />
          ) : !featuredGoal ? (
            <EmptyState
              icon={<Target className="h-6 w-6" />}
              title="No active goal monitors"
              description="Configure a finite read-only condition monitor with an explicit check budget and deadline."
              action={
                <Button variant="primary" onClick={() => navigate('/goals')}>
                  Create goal monitor
                </Button>
              }
            />
          ) : (
            <div className="space-y-5">
              <div>
                <StatusBadge
                  tone={GOAL_TONE[featuredGoal.status]}
                  label={
                    featuredGoal.status.charAt(0).toUpperCase() + featuredGoal.status.slice(1)
                  }
                />
                <p className="mt-3 text-[28px] font-bold tracking-tight text-[#14283C] tabular-nums">
                  {featuredGoal.current_metric_value != null
                    ? `${featuredGoal.current_metric_value} ${featuredGoal.metric_unit_label} of ${featuredGoal.target_baseline_value}`
                    : `Pending check · target ${featuredGoal.condition_summary}`}
                </p>
                <div
                  className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#E8EFF3]"
                  role="progressbar"
                  aria-valuenow={progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Goal progress toward target condition"
                >
                  <div
                    className="h-full rounded-full bg-[#007C76] transition-all"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              <dl className="divide-y divide-[#EDF2F6] text-[13px]">
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#526779]">Condition</dt>
                  <dd className="font-semibold text-[#14283C] text-right">
                    {featuredGoal.condition_summary}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#526779]">Check interval</dt>
                  <dd className="font-semibold text-[#14283C] text-right">
                    Every {featuredGoal.interval_minutes} minutes
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#526779]">Next check</dt>
                  <dd className="font-semibold text-[#14283C] text-right">
                    {featuredGoal.next_check_label}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-2.5">
                  <dt className="text-[#526779]">Deadline / budget</dt>
                  <dd className="font-semibold text-[#14283C] text-right tabular-nums">
                    {featuredGoal.deadline_label} · {remainingChecks} checks remaining
                  </dd>
                </div>
              </dl>

              {/* Last checks table */}
              <div>
                <h3 className="text-[13px] font-semibold text-[#14283C] mb-2">Last checks</h3>
                {goalChecks.length === 0 ? (
                  <p className="text-[12px] text-[#526779]">No checks recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-[10px] border border-[#D9E3E9]">
                    <table className="w-full text-left text-[13px]">
                      <thead className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[12px] font-medium text-[#526779]">
                        <tr>
                          <th className="px-3.5 py-2">Time</th>
                          <th className="px-3.5 py-2">Pending</th>
                          <th className="px-3.5 py-2">Result</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDF2F6]">
                        {goalChecks.slice(0, 3).map((chk) => (
                          <tr key={chk.id}>
                            <td className="px-3.5 py-2.5 font-semibold text-[#14283C] tabular-nums">
                              {chk.time_label}
                            </td>
                            <td className="px-3.5 py-2.5 text-[#14283C] tabular-nums">
                              {chk.observed_value}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <StatusBadge
                                tone={chk.condition_met ? 'success' : 'warning'}
                                label={chk.result_label}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {canManageGoals && featuredGoal.status !== 'stopped' && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {featuredGoal.status === 'active' ? (
                    <Button
                      variant="secondary"
                      loading={goalBusy}
                      onClick={() => void handleUpdateFeaturedGoal('paused')}
                    >
                      <Pause className="h-4 w-4" aria-hidden="true" />
                      <span>Pause</span>
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      loading={goalBusy}
                      onClick={() => void handleUpdateFeaturedGoal('active')}
                    >
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>Resume</span>
                    </Button>
                  )}
                  <Button
                    variant="danger"
                    loading={goalBusy}
                    onClick={() => setStopGoalConfirm(true)}
                  >
                    <StopCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Stop monitor</span>
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      {/* Withdraw Discovery Consent Confirmation */}
      <ConfirmDialog
        open={withdrawOpen}
        tone="danger"
        title="Withdraw automation discovery consent?"
        description="Z-Operator will immediately stop observing repetition patterns on authorized origins. Accepted draft workflows remain untouched."
        confirmLabel="Withdraw consent"
        loading={consentBusy}
        onCancel={() => setWithdrawOpen(false)}
        onConfirm={() => void handleWithdrawDiscovery()}
      >
        <label className="mt-3 flex items-start gap-2.5 rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-3 text-[12px] text-[#14283C] cursor-pointer">
          <input
            type="checkbox"
            checked={eraseSignalsOnWithdraw}
            onChange={(e) => setEraseSignalsOnWithdraw(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-[#B5C8D4] text-[#007C76]"
          />
          <span className="flex items-start gap-1.5">
            <Trash2 className="h-3.5 w-3.5 shrink-0 text-[#A32C39] mt-0.5" aria-hidden="true" />
            <span>Also request immediate erasure of stored discovery signals (`POST /deletions`).</span>
          </span>
        </label>
      </ConfirmDialog>

      {/* Stop Goal Monitor Confirmation */}
      <ConfirmDialog
        open={stopGoalConfirm}
        tone="danger"
        title={`Stop "${featuredGoal?.name ?? 'goal monitor'}"?`}
        description="Stopping this monitor ends all remaining checks immediately. Past check history stays immutable."
        confirmLabel="Stop monitor"
        loading={goalBusy}
        onCancel={() => setStopGoalConfirm(false)}
        onConfirm={() => void handleUpdateFeaturedGoal('stopped')}
      />
    </div>
  );
};
