import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Pause, Play, Plus, StopCircle, Target } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  generateIdempotencyKey,
  type GoalConditionOp,
  type GoalMonitor,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Input, Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const GoalsPage: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient, isPreviewMode } = useApp();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(id ?? null);
  const [newOpen, setNewOpen] = useState(false);
  const [stopTarget, setStopTarget] = useState<GoalMonitor | null>(null);
  const [goalName, setGoalName] = useState('');
  const [condField, setCondField] = useState('pending_count');
  const [condOp, setCondOp] = useState<GoalConditionOp>('eq');
  const [condVal, setCondVal] = useState('0');
  const [intervalMin, setIntervalMin] = useState(30);
  const [maxChecks, setMaxChecks] = useState(10);
  const [deadline, setDeadline] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<unknown>(null);

  const [newWorkflowVerId, setNewWorkflowVerId] = useState('');
  const canReadWorkflows = hasCapability(capabilities, 'workflow.read');
  const published = useQuery({
    queryKey: ['published-workflows', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, undefined, { signal }),
    enabled: Boolean(activeWorkspaceId && canReadWorkflows),
    staleTime: 0,
  });
  const versions = useMemo(() => {
    return (published.data?.items ?? [])
      .filter((w) => w.status !== 'archived')
      .flatMap((w) => {
        if (w.published_versions && w.published_versions.length > 0) {
          return w.published_versions.map((pv) => ({
            value: pv.id,
            label: `${w.name} · v${pv.version}`,
          }));
        }
        if (w.latest_version_id && w.published_version_number && w.latest_version_number === w.published_version_number) {
          return [{ value: w.latest_version_id, label: `${w.name} · v${w.published_version_number}` }];
        }
        return [];
      });
  }, [published.data]);
  const versionId = versions.find((v) => v.value === newWorkflowVerId)?.value ?? versions[0]?.value ?? '';

  const canManage = hasCapability(capabilities, 'goal.manage');

  const goalsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'goals'],
    queryFn: ({ signal }) => apiClient.listGoals(activeWorkspaceId!, { signal }),
    refetchInterval: (query) => !isPreviewMode && query.state.data?.items.some((g) => g.status === 'active') ? 15000 : false,
    enabled: Boolean(activeWorkspaceId),
  });

  const goals = useMemo(() => goalsQuery.data?.items ?? [], [goalsQuery.data]);
  const activeGoal = useMemo(() => {
    if (goals.length === 0) return null;
    if (selectedId) {
      const found = goals.find((g) => g.id === selectedId);
      if (found) return found;
    }
    return goals[0];
  }, [goals, selectedId]);

  const checksQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'goal-checks', activeGoal?.id, activeGoal?.revision],
    queryFn: ({ signal }) => apiClient.listGoalChecks(activeWorkspaceId!, activeGoal!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && activeGoal?.id),
    refetchInterval: activeGoal?.status === 'active' && !isPreviewMode ? 15000 : false,
  });

  const activeProblem = isApiError(actionProblem)
    ? actionProblem.problem
    : isApiError(goalsQuery.error)
      ? goalsQuery.error.problem
      : null;

  async function handleStatusChange(goal: GoalMonitor, status: 'active' | 'paused' | 'stopped') {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      // Worker checks advance the revision while the user reads this page.
      const current = await apiClient.getGoal(activeWorkspaceId, goal.id);
      if (
        current.status !== goal.status ||
        current.name !== goal.name ||
        current.workflow_version_id !== goal.workflow_version_id ||
        current.employee_id !== goal.employee_id ||
        current.condition_summary !== goal.condition_summary ||
        current.interval_minutes !== goal.interval_minutes ||
        current.max_checks !== goal.max_checks ||
        current.deadline_label !== goal.deadline_label
      ) {
        throw inputProblem('This monitor changed. Review the latest details before changing its status.');
      }
      await apiClient.updateGoal(activeWorkspaceId, goal.id, { status }, { ifMatch: formatQuotedEtag(current.revision) });
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'goals'] });
      pushToast({ tone: 'info', title: `Goal monitor "${goal.name}" is now ${status}` });
      setStopTarget(null);
    } catch (err) {
      setActionProblem(err);
      setStopTarget(null);
      await goalsQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    if (!goalName.trim()) {
      setActionProblem(inputProblem('Enter a goal monitor name.'));
      return;
    }
    if (!versionId) {
      setActionProblem(
        inputProblem('Goal monitors require a published workflow version. Create and publish a workflow first.'),
      );
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      const created = await apiClient.createGoal(
        activeWorkspaceId,
        {
          workflow_version_id: versionId,
          name: goalName.trim(),
          condition_field: condField.trim() || 'pending_count',
          condition_op: condOp,
          condition_value: condVal.trim() || '0',
          interval_minutes: intervalMin,
          deadline_label: deadline.trim() || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
          max_checks: maxChecks,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'goals'] });
      setSelectedId(created.id);
      setNewOpen(false);
      setGoalName('');
      pushToast({
        tone: 'success',
        title: `Created goal monitor "${created.name}" (${created.status})`,
      });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Goal monitors"
        subtitle="Measurable, finite read-only condition monitoring with explicit check budgets and deadlines."
        actions={
          <Button variant="primary" disabled={!canManage} onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New goal
          </Button>
        }
      />

      <SyntheticDataNotice />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setActionProblem(null);
            void goalsQuery.refetch();
          }}
        />
      )}

      {goalsQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-5 h-80" />
          <SkeletonBlock className="lg:col-span-7 h-80" />
        </div>
      ) : goals.length === 0 ? (
        <EmptyState
          icon={<Target className="h-5 w-5" />}
          title="No goal monitors configured"
          description="Create a finite read-only monitor against an approved workflow output with a bounded check budget."
          action={
            canManage ? (
              <Button variant="primary" onClick={() => setNewOpen(true)}>
                New goal
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Goal list */}
          <Card padding="md" className="lg:col-span-5 space-y-3">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Configured monitors</h2>
            <div className="space-y-2.5">
              {goals.map((goal) => {
                const selected = activeGoal?.id === goal.id;
                const remaining = Math.max(0, goal.max_checks - goal.checks_done);
                return (
                  <button
                    key={goal.id}
                    type="button"
                    onClick={() => setSelectedId(goal.id)}
                    className={`w-full rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected ? 'border-[#007C76] bg-[#DBF4EF]/60' : 'border-[#D9E3E9] bg-white hover:border-[#B5C6D0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[14px] font-semibold text-[#14283C]">{goal.name}</span>
                      <StatusBadge
                        tone={goal.status === 'active' ? 'success' : goal.status === 'paused' ? 'warning' : 'neutral'}
                        label={goal.status.charAt(0).toUpperCase() + goal.status.slice(1)}
                      />
                    </div>
                    <p className="text-[12px] text-[#526779] mt-1 font-mono">{goal.condition_summary}</p>
                    <p className="text-[12px] text-[#526779] mt-1 tabular-nums">
                      {goal.deadline_label} · {remaining} checks remaining
                    </p>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Right: Goal monitor detail (Frame M18 right column) */}
          {activeGoal && (
            <Card padding="lg" className="lg:col-span-7 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[18px] font-semibold text-[#14283C]">Goal monitor</h2>
                    <p className="text-[13px] text-[#526779]">{activeGoal.name}</p>
                  </div>
                  <StatusBadge
                    tone={
                      activeGoal.status === 'active'
                        ? 'success'
                        : activeGoal.status === 'paused'
                          ? 'warning'
                          : 'neutral'
                    }
                    label={activeGoal.status.charAt(0).toUpperCase() + activeGoal.status.slice(1)}
                  />
                </div>

                {(() => {
                  if (!isPreviewMode) {
                    const check = checksQuery.data?.[0];
                    const value = check?.observed_fields?.[activeGoal.condition_field] ?? check?.observed_value;
                    return (
                      <p className="text-[16px] font-medium break-words text-[#14283C]">
                        {value != null ? `Latest ${activeGoal.condition_field} — ${String(value)}`
                          : activeGoal.status === 'blocked' ? 'No measurement. Check the run and the selected field before resuming.'
                          : `Waiting for a measurement · target ${activeGoal.condition_summary}`}
                      </p>
                    );
                  }
                  const latestObserved =
                    activeGoal.current_metric_value ??
                    checksQuery.data?.find((c) => c.observed_value !== null)?.observed_value ??
                    null;
                  const pct =
                    latestObserved !== null
                      ? Math.max(
                          0,
                          Math.min(
                            100,
                            Math.round(
                              ((activeGoal.target_baseline_value - latestObserved) /
                                activeGoal.target_baseline_value) *
                                100,
                            ),
                          ),
                        )
                      : 0;
                  return (
                    <>
                      <p className="text-[28px] font-bold text-[#14283C] tabular-nums pt-1">
                        {latestObserved !== null
                          ? `${latestObserved} ${activeGoal.metric_unit_label} of ${activeGoal.target_baseline_value}`
                          : `Not yet measured · target ${activeGoal.condition_summary}`}
                      </p>
                      <div
                        className="h-2.5 w-full rounded-full bg-[#E6EEF2] overflow-hidden"
                        role="progressbar"
                        aria-label="Goal progress toward target"
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="h-full rounded-full bg-[#007C76]"
                          style={{ width: `${latestObserved !== null ? Math.max(8, pct) : 0}%` }}
                        />
                      </div>
                    </>
                  );
                })()}
              </div>

              <dl className="divide-y divide-[#E6EEF2] text-[13px]">
                <div className="py-2.5 flex justify-between gap-3">
                  <dt className="text-[#526779]">Condition</dt>
                  <dd className="font-mono font-semibold text-[#14283C]">{activeGoal.condition_summary}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <dt className="text-[#526779]">Check interval</dt>
                  <dd className="font-semibold text-[#14283C] tabular-nums">
                    Every {activeGoal.interval_minutes} minutes
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <dt className="text-[#526779]">Next check</dt>
                  <dd className="font-semibold text-[#14283C] tabular-nums">{activeGoal.next_check_label}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-3">
                  <dt className="text-[#526779]">Deadline / budget</dt>
                  <dd className="font-semibold text-[#14283C] tabular-nums">
                    {activeGoal.deadline_label} · {Math.max(0, activeGoal.max_checks - activeGoal.checks_done)} checks
                    remaining
                  </dd>
                </div>
              </dl>

              <Banner
                tone="info"
                title="Read-only bounded check"
                body="Goal monitors evaluate typed comparators against approved workflow outputs only (no arbitrary eval and no automatic writes)."
              />

              <div className="space-y-2.5">
                <h3 className="text-[14px] font-semibold text-[#14283C]">Last checks</h3>
                {checksQuery.isLoading ? (
                  <SkeletonBlock className="h-24" />
                ) : (checksQuery.data ?? []).length === 0 ? (
                  <p className="text-[13px] text-[#526779]">No checks executed yet for this goal monitor.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E6EEF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                          <th className="px-3 py-2">Time</th>
                          <th className="px-3 py-2">Pending</th>
                          <th className="px-3 py-2">Result</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6EEF2] text-[13px]">
                        {(checksQuery.data ?? []).map((chk) => (
                          <tr key={chk.id}>
                            <td className="px-3 py-2.5 font-semibold text-[#14283C] tabular-nums">{chk.time_label}</td>
                            <td className="px-3 py-2.5 text-[#526779] tabular-nums">
                              {String(chk.observed_fields?.[activeGoal.condition_field] ?? chk.observed_value ?? 'Not measured')}
                            </td>
                            <td className="px-3 py-2.5">
                              <StatusBadge tone={chk.condition_met ? 'success' : 'warning'} label={chk.result_label === 'pass' ? (chk.condition_met ? 'Met' : 'Not met') : chk.result_label} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#E6EEF2]">
                {activeGoal.status === 'active' ? (
                  <Button
                    variant="secondary"
                    className="flex-1"
                    disabled={!canManage || busy}
                    onClick={() => void handleStatusChange(activeGoal, 'paused')}
                  >
                    <Pause className="h-4 w-4" aria-hidden="true" />
                    Pause
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    className="flex-1"
                    disabled={!canManage || busy || ['met', 'expired', 'stopped'].includes(activeGoal.status)}
                    onClick={() => void handleStatusChange(activeGoal, 'active')}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Resume monitor
                  </Button>
                )}
                <Button
                  variant="danger"
                  className="flex-1"
                  disabled={!canManage || busy || ['met', 'expired', 'stopped'].includes(activeGoal.status)}
                  onClick={() => setStopTarget(activeGoal)}
                >
                  <StopCircle className="h-4 w-4" aria-hidden="true" />
                  Stop monitor
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="Create finite goal monitor">
        <form onSubmit={(e) => void handleCreateGoal(e)} noValidate className="space-y-4">
          {isApiError(actionProblem) && <InlineProblem problem={actionProblem.problem} />}
          {!published.isLoading && versions.length === 0 && (
            <Banner
              tone="warning"
              title="No published workflow versions found"
              body="Publish a read-only workflow version before configuring a finite goal monitor."
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    setNewOpen(false);
                    navigate('/workflows');
                  }}
                >
                  Create workflow
                </Button>
              }
            />
          )}
          <Select
            label="Published workflow version"
            value={versionId}
            onChange={(e) => setNewWorkflowVerId(e.target.value)}
            options={versions.length ? versions : [{ value: '', label: 'No published versions' }]}
          />
          <Input
            label="Goal name"
            required
            value={goalName}
            onChange={(e) => setGoalName(e.target.value)}
            placeholder="e.g. Pending supplier invoices cleared"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input label="Output field" value={condField} onChange={(e) => setCondField(e.target.value)} />
            <Select
              label="Comparator"
              value={condOp}
              onChange={(e) => setCondOp(e.target.value as GoalConditionOp)}
              options={[
                { value: 'eq', label: 'equals' },
                { value: 'lt', label: 'less than' },
                { value: 'lte', label: 'at most' },
                { value: 'gt', label: 'greater than' },
                { value: 'contains', label: 'contains' },
              ]}
            />
            <Input label="Target value" value={condVal} onChange={(e) => setCondVal(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Interval (min)"
              type="number"
              min={5}
              max={1440}
              value={intervalMin}
              onChange={(e) => setIntervalMin(Number(e.target.value) || 30)}
            />
            <Input label="Deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            <Input
              label="Max checks"
              type="number"
              min={1}
              max={100}
              value={maxChecks}
              onChange={(e) => setMaxChecks(Number(e.target.value) || 10)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={busy}>
              Create goal
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(stopTarget)}
        onClose={() => setStopTarget(null)}
        onConfirm={() => {
          if (stopTarget) void handleStatusChange(stopTarget, 'stopped');
        }}
        title="Stop goal monitor permanently?"
        description={`Stopping "${stopTarget?.name ?? ''}" ends all future checks while retaining check history for verification.`}
        confirmLabel="Stop monitor"
        destructive
        loading={busy}
      />
    </div>
  );
};
