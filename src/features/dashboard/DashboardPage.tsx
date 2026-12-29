import React, { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, Plus } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatTimestamp,
  type AttentionItem,
  type Dashboard,
  type Run,
  type RunActivityDay,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import {
  Banner,
  InlineProblem,
  RunStateChip,
  VerificationChip,
} from '../../shared/ui/StatusIndicators';
import {
  Card,
  EmptyState,
  MetricCard,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';

type PeriodKey = '7d' | '30d' | '1d';

const PERIOD_LABELS: Record<PeriodKey, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '1d': 'Last 24 hours',
};

const PREVIEW_NORTHSTAR_WS_ID = '00000000-0000-4000-8000-000000000101';
const PREVIEW_APPROVAL_AP082 = '00000000-0000-4000-8000-000000004082';

const PREVIEW_ACTIVITY_BY_PERIOD: Record<PeriodKey, RunActivityDay[]> = {
  '7d': [
    { day: 'Mon', completed: 2, other: 1 },
    { day: 'Tue', completed: 3, other: 0 },
    { day: 'Wed', completed: 2, other: 1 },
    { day: 'Thu', completed: 4, other: 1 },
    { day: 'Fri', completed: 2, other: 1 },
    { day: 'Sat', completed: 3, other: 1 },
    { day: 'Sun', completed: 2, other: 1 },
  ],
  '30d': [
    { day: 'Wk 1', completed: 14, other: 3 },
    { day: 'Wk 2', completed: 19, other: 4 },
    { day: 'Wk 3', completed: 16, other: 2 },
    { day: 'Wk 4', completed: 20, other: 4 },
  ],
  '1d': [
    { day: '08:00', completed: 1, other: 0 },
    { day: '10:00', completed: 2, other: 1 },
    { day: '12:00', completed: 1, other: 2 },
  ],
};

const PREVIEW_ATTENTION_ITEMS: Record<string, AttentionItem[]> = {
  [PREVIEW_NORTHSTAR_WS_ID]: [
    {
      id: 'att-ap082',
      title: 'CRM update approval',
      detail: 'Expires in 4m 28s',
      tone: 'warning',
      route: `/approvals/${PREVIEW_APPROVAL_AP082}`,
    },
    {
      id: 'att-exc018',
      title: 'Invoice row 018',
      detail: 'Missing supplier ID',
      tone: 'warning',
      route: '/exceptions',
    },
    {
      id: 'att-runner',
      title: 'Browser runner',
      detail: 'Reconnecting · last seen 12s ago',
      tone: 'info',
      route: '/connections',
    },
  ],
};

function computeRealRunActivity(dashboard: Dashboard, period: PeriodKey, runs: Run[]): RunActivityDay[] {
  const totalRuns = Object.values(dashboard.counts).reduce((a, b) => a + b, 0);
  if (totalRuns === 0) return [];

  if (runs.length !== totalRuns) {
    const completed = dashboard.counts.completed ?? 0;
    const other = Math.max(0, totalRuns - completed);
    return [{ day: PERIOD_LABELS[period], completed, other }];
  }

  const buckets = new Map<string, { completed: number; other: number }>();
  for (const r of runs) {
    const dt = new Date(r.created_at ?? r.updated_at);
    let label: string;
    if (Number.isNaN(dt.getTime())) {
      label = 'Recent';
    } else if (period === '1d') {
      label = `${String(dt.getHours()).padStart(2, '0')}:00`;
    } else {
      label = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }
    const existing = buckets.get(label) ?? { completed: 0, other: 0 };
    if (r.status === 'completed') {
      existing.completed += 1;
    } else {
      existing.other += 1;
    }
    buckets.set(label, existing);
  }
  return Array.from(buckets.entries())
    .reverse()
    .map(([day, counts]) => ({ day, ...counts }));
}

function computeRealAttentionItems(dashboard: Dashboard): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (dashboard.pending_approvals > 0) {
    items.push({
      id: 'pending-approvals',
      title: `${dashboard.pending_approvals} pending ${dashboard.pending_approvals === 1 ? 'approval' : 'approvals'}`,
      detail: 'Sensitive actions awaiting assigned approver review',
      tone: 'warning',
      route: '/approvals',
    });
  }
  if (dashboard.open_exceptions > 0) {
    items.push({
      id: 'open-exceptions',
      title: `${dashboard.open_exceptions} open ${dashboard.open_exceptions === 1 ? 'exception' : 'exceptions'}`,
      detail: 'Inspect or reconcile paused and failed run items',
      tone: 'danger',
      route: '/exceptions',
    });
  }
  return items;
}

/**
 * Screen D01: Operations overview (/dashboard) — Visual reference Frame M02.
 */
export const DashboardPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, activeWorkspace, capabilities, isPreviewMode } = useApp();
  const navigate = useNavigate();
  const [period, setPeriod] = useState<PeriodKey>('7d');

  const canCreateTask = hasCapability(capabilities, 'task.write');
  const canManageMembers = hasCapability(capabilities, 'members.manage');

  const canReadDashboard = isPreviewMode || capabilities.some(
    (code) => code === 'task.read' || code === 'run.read' || code === 'audit.read',
  );
  const canOpenQueue = (route: string) => isPreviewMode || (route === '/approvals'
    ? capabilities.includes('approval.read') || capabilities.includes('approval.decide')
    : capabilities.includes('run.read') || capabilities.includes('exception.resolve'));

  const dashboardQuery = useQuery({
    queryKey: ['dashboard', activeWorkspaceId, period],
    queryFn: () => apiClient.getDashboard(activeWorkspaceId!, { from: period }),
    enabled: Boolean(activeWorkspaceId) && canReadDashboard,
  });

  const dashboard = dashboardQuery.data;
  const recentRuns = useMemo(() => dashboard?.recent_runs ?? [], [dashboard?.recent_runs]);

  const activitySeries = useMemo(() => {
    if (!dashboard) return [];
    const sum = Object.values(dashboard.counts).reduce((a, b) => a + b, 0);
    if (sum === 0) return [];
    if (isPreviewMode) {
      return PREVIEW_ACTIVITY_BY_PERIOD[period];
    }
    return computeRealRunActivity(dashboard, period, recentRuns);
  }, [dashboard, isPreviewMode, period, recentRuns]);

  const maxActivity = useMemo(() => {
    if (activitySeries.length === 0) return 1;
    return Math.max(1, ...activitySeries.map((d) => Math.max(d.completed, d.other)));
  }, [activitySeries]);

  const attentionItems = useMemo(() => {
    if (!activeWorkspaceId || !dashboard) return [];
    if (dashboard.pending_approvals === 0 && dashboard.open_exceptions === 0) return [];
    if (isPreviewMode) {
      return PREVIEW_ATTENTION_ITEMS[activeWorkspaceId] ?? [];
    }
    return computeRealAttentionItems(dashboard);
  }, [activeWorkspaceId, dashboard, isPreviewMode]);

  const quotaExhausted = useMemo(
    () => (dashboard?.quota ?? []).some((q) => Number(q.consumed) >= Number(q.hard_limit)),
    [dashboard?.quota],
  );

  const totalRuns = dashboard
    ? Object.values(dashboard.counts).reduce((sum, count) => sum + count, 0)
    : 0;
  const completedCount = dashboard?.counts.completed ?? 0;
  const partialCount = dashboard?.counts.partial ?? 0;
  const runningCount = dashboard?.counts.running ?? 0;
  const queuedCount = dashboard?.counts.queued ?? 0;
  const activeRunCount = Object.entries(dashboard?.counts ?? {}).reduce(
    (sum, [state, count]) => sum + (['queued', 'running', 'awaiting_approval', 'paused',
      'manual_takeover', 'retrying', 'reconciling', 'verifying'].includes(state) ? count : 0), 0,
  );
  const attentionRoute = attentionItems.find((item) => canOpenQueue(item.route))?.route;
  const attentionTotal = dashboard ? dashboard.pending_approvals + dashboard.open_exceptions : 0;

  const estimatedHours = useMemo(() => {
    if (!dashboard?.roi.time_saved_minutes) return null;
    const mins = Number(dashboard.roi.time_saved_minutes);
    if (!Number.isFinite(mins)) return null;
    const hrs = mins / 60;
    const formatted = hrs % 1 === 0 ? hrs.toFixed(1) : Number(hrs.toFixed(2)).toString();
    return `${formatted} h`;
  }, [dashboard?.roi.time_saved_minutes]);

  if (!canReadDashboard) return <Navigate to="/403" replace />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operations overview"
        subtitle="Monitor tasks, approvals and verified outcomes."
        meta={
          <>
            <SyntheticDataNotice label="Synthetic fixture data · Northstar pilot" />
            {activeWorkspace && (
              <span className="text-[12px] text-[#526779]">
                {PERIOD_LABELS[period]} · {activeWorkspace.name}
              </span>
            )}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Reporting period"
              value={period}
              onChange={(e) => setPeriod(e.target.value as PeriodKey)}
              className="min-h-[40px] max-sm:min-h-[44px] rounded-lg border border-[#D9E3E9] bg-white px-3 text-[13px] font-medium text-[#14283C]"
            >
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="1d">Last 24 hours</option>
            </select>
            <Button
              variant="primary"
              leftIcon={<Plus className="h-4 w-4" />}
              disabled={!canCreateTask}
              disabledReason="Operator role is required to create new tasks."
              onClick={() => navigate('/tasks/new')}
            >
              New task
            </Button>
          </div>
        }
      />

      {!isPreviewMode && canManageMembers && !canCreateTask && (
        <Banner
          tone="info"
          title="Governance-only role active"
          description="Owners and admins manage the workspace. Continue setup to choose Operator and Workflow Editor access for tasks, workflows and schedules. A separate teammate can handle approvals."
          action={
            <div className="flex flex-wrap gap-2">
            <Link
              to="/onboarding"
              className="inline-flex items-center rounded-lg bg-[#00645F] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#004E4A]"
            >
              Continue workspace setup
            </Link>
            <Link
              to="/settings/team"
              className="inline-flex items-center rounded-lg border border-[#245B9B]/30 bg-white px-3 py-1.5 text-[12px] font-medium text-[#245B9B] hover:bg-[#E7F0FC]"
            >
              Assign operational roles
            </Link>
            </div>
          }
        />
      )}

      {dashboardQuery.error && isApiError(dashboardQuery.error) && (
        <InlineProblem
          problem={dashboardQuery.error.problem}
          onRetry={() => {
            void dashboardQuery.refetch();
          }}
        />
      )}

      {quotaExhausted && (
        <Banner
          tone="warning"
          title="Free resource quota exhausted"
          description="One or more free-only execution windows reached hard limits. New runs are blocked until the window resets; no paid fallback is permitted."
          action={
            <Link
              to="/settings/models"
              className="inline-flex items-center rounded-lg border border-[#895213]/30 bg-white px-3 py-1.5 text-[12px] font-medium text-[#895213] hover:bg-[#FFF8EB]"
            >
              Inspect quotas
            </Link>
          }
        />
      )}

      {/* KPI Strip matching M02 (4 cards desktop, 2x2 mobile matching M23) */}
      {dashboardQuery.isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i}>
              <SkeletonBlock className="h-4 w-28" />
              <SkeletonBlock className="h-9 w-16 mt-3" />
              <SkeletonBlock className="h-3 w-36 mt-2" />
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard
            label="Runs in period"
            value={dashboard ? totalRuns : null}
            detail={dashboard ? `${completedCount} completed · ${partialCount} partial` : 'Unavailable'}
            onClick={() => navigate('/runs')}
          />
          <MetricCard
            label="Active runs"
            value={dashboard ? activeRunCount : null}
            detail={dashboard ? `${runningCount} running · ${queuedCount} queued` : 'Unavailable'}
            onClick={() => navigate('/runs')}
          />
          <MetricCard
            label="Needs attention"
            value={dashboard ? attentionTotal : null}
            detail={
              dashboard
                ? `${dashboard.pending_approvals} approvals · ${dashboard.open_exceptions} exceptions`
                : 'Unavailable'
            }
            onClick={attentionRoute ? () => navigate(attentionRoute) : undefined}
          />
          <MetricCard
            label="Estimated time saved"
            value={estimatedHours}
            unavailableLabel="No baseline"
            detail={
              estimatedHours && dashboard?.roi.completed
                ? `${dashboard.roi.completed} comparable runs · Estimated`
                : 'Add manual baseline in Analytics'
            }
            onClick={() => navigate('/analytics')}
          />
        </div>
      )}

      {/* Middle grid: Run activity chart + Needs attention panel (Frame M02) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h2 className="text-[16px] font-semibold text-[#14283C]">Run activity</h2>
              <p className="text-[12px] text-[#526779] mt-0.5">
                {!isPreviewMode && totalRuns > recentRuns.length ? 'Period totals' : 'Run states'} · {PERIOD_LABELS[period]}
                {isPreviewMode ? ' · Synthetic sample' : ''}
              </p>
            </div>
            <div className="flex items-center gap-4 text-[12px] text-[#526779]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#007C76]" aria-hidden="true" />
                <span>Completed</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#D9A75A]" aria-hidden="true" />
                <span>Other</span>
              </span>
            </div>
          </div>

          {dashboardQuery.isLoading ? (
            <SkeletonBlock className="h-44 w-full" />
          ) : !dashboard ? (
            <p>Run activity unavailable</p>
          ) : activitySeries.length === 0 ? (
            <EmptyState
              title="No run activity in this period"
              description="Create a scoped task and confirm a reviewed plan to see daily verified run states here."
            />
          ) : (
            <div
              role="img"
              aria-label={`Run activity bar chart for ${PERIOD_LABELS[period]}`}
              className="grid gap-3 pt-4 overflow-x-auto"
              style={{ gridTemplateColumns: `repeat(${activitySeries.length}, minmax(64px, 1fr))` }}
            >
              {activitySeries.map((bucket) => {
                const completedPct = Math.round((bucket.completed / maxActivity) * 100);
                const otherPct = Math.round((bucket.other / maxActivity) * 100);
                return (
                  <div key={bucket.day} className="flex flex-col items-center">
                    <div className="flex h-36 w-full items-end justify-center gap-1.5">
                      <div className="flex flex-col items-center justify-end h-full w-6 sm:w-7">
                        <span className="text-[11px] font-medium text-[#526779] tabular-nums mb-1">
                          {bucket.completed}
                        </span>
                        <div
                          className="w-full rounded-t-md bg-[#007C76] transition-all duration-200"
                          style={{ height: `${Math.max(bucket.completed > 0 ? 12 : 2, completedPct)}%` }}
                          title={`${bucket.day}: ${bucket.completed} completed`}
                        />
                      </div>
                      <div className="flex flex-col items-center justify-end h-full w-6 sm:w-7">
                        <span className="text-[11px] font-medium text-[#526779] tabular-nums mb-1">
                          {bucket.other}
                        </span>
                        <div
                          className="w-full rounded-t-md bg-[#DFB06A] transition-all duration-200"
                          style={{ height: `${Math.max(bucket.other > 0 ? 12 : 2, otherPct)}%` }}
                          title={`${bucket.day}: ${bucket.other} other`}
                        />
                      </div>
                    </div>
                    <span className="mt-2.5 text-[12px] text-[#526779]">{bucket.day}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Needs attention</h2>
            <AlertCircle className="h-4 w-4 text-[#895213]" aria-hidden="true" />
          </div>

          {dashboardQuery.isLoading ? (
            <div className="space-y-3">
              <SkeletonBlock className="h-14" />
              <SkeletonBlock className="h-14" />
              <SkeletonBlock className="h-14" />
            </div>
          ) : !dashboard ? (
            <p>Attention counts unavailable</p>
          ) : attentionItems.length === 0 ? (
            <EmptyState
              title="All clear"
              description="No pending approvals or open exceptions visible to you."
            />
          ) : (
            <ul className="divide-y divide-[#E8EFF3]">
              {attentionItems.map((item) => (
                <li key={item.id} className="py-3 first:pt-0 last:pb-0">
                  {!canOpenQueue(item.route) ? <p className="text-sm">{item.title}</p> : (
                  <Link
                    to={item.route}
                    className="group flex items-start justify-between gap-2 rounded-lg p-1.5 -mx-1.5 hover:bg-[#F4F7FA] transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                          item.tone === 'warning'
                            ? 'bg-[#B36B19]'
                            : item.tone === 'danger'
                              ? 'bg-[#A32C39]'
                              : 'bg-[#245B9B]'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-[#14283C] group-hover:text-[#007C76]">
                          {item.title}
                        </p>
                        <p className="text-[12px] text-[#526779] mt-0.5 tabular-nums">{item.detail}</p>
                      </div>
                    </div>
                    <ArrowRight
                      className="h-4 w-4 text-[#8699A8] group-hover:text-[#007C76] shrink-0 mt-1"
                      aria-hidden="true"
                    />
                  </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Recent Runs Table (Frame M02) */}
      <Card padding="none">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#E8EFF3]">
          <div>
            <h2 className="text-[16px] font-semibold text-[#14283C]">Recent runs</h2>
            <p className="text-[12px] text-[#526779] mt-0.5">
              Select a run to inspect live redacted views, verification checks, and safe controls.
            </p>
          </div>
          {hasCapability(capabilities, 'run.read') && (
            <Link
              to="/runs"
              className="text-[13px] font-medium text-[#007C76] hover:text-[#00645F] hover:underline whitespace-nowrap"
            >
              View all runs
            </Link>
          )}
        </div>

        {dashboardQuery.isLoading ? (
          <div className="p-5 space-y-2.5">
            <SkeletonBlock className="h-11" />
            <SkeletonBlock className="h-11" />
            <SkeletonBlock className="h-11" />
          </div>
        ) : !dashboard ? (
          <p className="p-5">Recent runs unavailable</p>
        ) : recentRuns.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No runs in this period"
              description="Draft a task, review its execution plan, and confirm the digest before launching your first browser run."
              action={
                canCreateTask ? (
                  <Button variant="primary" onClick={() => navigate('/tasks/new')}>
                    Create your first task
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-[#F4F7FA] text-[#526779] border-b border-[#D9E3E9]">
                <tr>
                  <th className="px-5 py-3 font-medium">Task</th>
                  <th className="px-4 py-3 font-medium">Run status</th>
                  <th className="px-4 py-3 font-medium">Verification</th>
                  <th className="px-4 py-3 font-medium hidden sm:table-cell">Location</th>
                  <th className="px-5 py-3 font-medium text-right">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8EFF3]">
                {recentRuns.slice(0, 6).map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => navigate(`/runs/${run.id}`)}
                    className="hover:bg-[#F8FAFC] cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3.5 font-medium text-[#14283C]">
                      <Link
                        to={`/runs/${run.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="hover:text-[#007C76] hover:underline"
                      >
                        {run.task_title ?? 'Scoped browser run'}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <RunStateChip status={run.status} />
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <VerificationChip verification={run.verification} />
                    </td>
                    <td className="px-4 py-3.5 text-[#526779] capitalize hidden sm:table-cell">
                      {run.browser_mode}
                    </td>
                    <td className="px-5 py-3.5 text-right text-[#526779] tabular-nums whitespace-nowrap">
                      {formatTimestamp(run.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
