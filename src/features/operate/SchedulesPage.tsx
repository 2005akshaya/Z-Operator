import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CalendarClock, KeyRound, Play, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  generateIdempotencyKey,
  type Problem,
  type Schedule,
  type ScheduleWebhookKey,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Input, Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const SchedulesPage: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const { activeWorkspaceId } = useApp();
  return <SchedulesPageContent key={`${activeWorkspaceId ?? 'none'}:${id ?? 'root'}`} routeScheduleId={id} />;
};

const SchedulesPageContent: React.FC<{ routeScheduleId?: string }> = ({ routeScheduleId: id }) => {
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(id ?? null);
  const [editDraft, setEditDraft] = useState<{
    id: string;
    name: string;
    trigger_label: string;
    time_of_day: string;
    run_date: string;
    timezone: string;
    end_date_label: string;
    max_runs: string;
    misfire_policy: 'coalesce' | 'skip';
  } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTriggerType, setNewTriggerType] = useState<'cron' | 'once' | 'webhook'>('cron');
  const [newTime, setNewTime] = useState('09:00');
  const [newRunDate, setNewRunDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [newTz, setNewTz] = useState('Asia/Kolkata');
  const [newMaxRuns, setNewMaxRuns] = useState('7');
  const [newEndDate, setNewEndDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));

  const [webhookKeyOnce, setWebhookKeyOnce] = useState<ScheduleWebhookKey | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<unknown>(null);
  const [modalProblem, setModalProblem] = useState<Problem | null>(null);

  const [newWorkflowVerId, setNewWorkflowVerId] = useState('');

  const canManage = hasCapability(capabilities, 'schedule.manage');
  const canManageMembers = hasCapability(capabilities, 'members.manage');
  const canWriteWorkflow = hasCapability(capabilities, 'workflow.write');
  const canReadWorkflows = hasCapability(capabilities, 'workflow.read');

  const workflowsCatalog = useQuery({
    queryKey: ['published-workflows', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, undefined, { signal }),
    enabled: Boolean(activeWorkspaceId && canReadWorkflows),
    staleTime: 0,
  });

  const versions = useMemo(() => {
    const items = workflowsCatalog.data?.items ?? [];
    return items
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
  }, [workflowsCatalog.data]);

  const versionLabelById = useMemo(
    () => new Map(versions.map((v) => [v.value, v.label])),
    [versions],
  );

  const versionId = versions.find((v) => v.value === newWorkflowVerId)?.value ?? versions[0]?.value ?? '';

  const schedulesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'schedules'],
    queryFn: ({ signal }) => apiClient.listSchedules(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const schedules = useMemo(() => schedulesQuery.data?.items ?? [], [schedulesQuery.data]);
  const activeSchedule = useMemo(() => {
    if (schedules.length === 0) return null;
    if (selectedId) {
      const found = schedules.find((s) => s.id === selectedId);
      if (found) return found;
    }
    return schedules[0];
  }, [schedules, selectedId]);

  const occurrencesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'schedule-occurrences', activeSchedule?.id],
    queryFn: ({ signal }) => apiClient.listScheduleOccurrences(activeWorkspaceId!, activeSchedule!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && activeSchedule?.id),
  });

  const canReadRuns = hasCapability(capabilities, 'run.read');
  const latestRunId = occurrencesQuery.data?.find((item) => item.outcome === 'dispatched' && item.run_id)?.run_id;
  const latestRun = useQuery({
    queryKey: ['run', activeWorkspaceId, latestRunId],
    queryFn: ({ signal }) => apiClient.getRun(activeWorkspaceId!, latestRunId!, { signal }),
    enabled: Boolean(activeWorkspaceId && canReadRuns && latestRunId),
    retry: false,
  });

  const priorRunId = occurrencesQuery.data?.find((o) => o.outcome === 'dispatched' && o.run_id && o.run_id !== latestRunId)?.run_id;
  const comparison = useQuery({
    queryKey: ['page-comparison', activeWorkspaceId, activeSchedule?.id, latestRunId, priorRunId],
    enabled: Boolean(activeWorkspaceId && latestRunId && priorRunId && canReadRuns &&
      hasCapability(capabilities, 'data.read') && latestRun.data?.status === 'completed'),
    retry: false,
    queryFn: async ({ signal }) => {
      const pages = await Promise.all([latestRunId!, priorRunId!].map(async (run_id) => {
        const datasets = await apiClient.listDatasets(activeWorkspaceId!, { run_id }, { signal });
        const ds = datasets.items.find((d) => d.run_id === run_id);
        if (!ds || ds.verified_count !== 1 || ds.observed_count !== 1) return null;
        const { items } = await apiClient.listDatasetRows(activeWorkspaceId!, ds.id, {}, { signal });
        const row = items[0];
        if (items.length !== 1 || row?.verification !== 'pass') return null;
        return row;
      }));
      const [current, prior] = pages;
      const fields = ['title', 'headings', 'links'];
      if (!current || !prior || current.source_ref !== prior.source_ref ||
          !fields.every((f) => current.fields[f] && prior.fields[f])) return null;
      const changed = fields.filter((f) => current.fields[f] !== prior.fields[f]);
      return changed.length ? 'Changed since previous run — ' + changed.join(', ') : 'No changes in the captured title, headings or links.';
    },
  });

  const currentForm = useMemo(() => {
    if (!activeSchedule) return null;
    if (editDraft && editDraft.id === activeSchedule.id) return editDraft;
    return {
      id: activeSchedule.id,
      name: activeSchedule.name,
      trigger_label: activeSchedule.trigger_label,
      time_of_day: activeSchedule.time_of_day,
      run_date: activeSchedule.run_date_iso ?? '',
      timezone: activeSchedule.timezone,
      end_date_label: activeSchedule.end_date_label,
      max_runs: activeSchedule.max_runs !== null ? String(activeSchedule.max_runs) : '',
      misfire_policy: activeSchedule.misfire_policy,
    };
  }, [activeSchedule, editDraft]);

  const activeProblem = isApiError(actionProblem)
    ? actionProblem.problem
    : isApiError(schedulesQuery.error)
      ? schedulesQuery.error.problem
      : null;

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspaceId || !activeSchedule || !currentForm) return;
    if (!currentForm.name.trim()) {
      setActionProblem(inputProblem('Enter a schedule name before saving.'));
      return;
    }
    const parsedMaxRuns =
      activeSchedule.trigger_type === 'once'
        ? 1
        : currentForm.max_runs.trim() === ''
          ? activeSchedule.max_runs
          : Number(currentForm.max_runs);
    if (
      parsedMaxRuns !== null &&
      (!Number.isInteger(parsedMaxRuns) || parsedMaxRuns < 1 || parsedMaxRuns > 10000)
    ) {
      setActionProblem(inputProblem('Maximum runs must be a whole number between 1 and 10,000.'));
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.updateSchedule(
        activeWorkspaceId,
        activeSchedule.id,
        {
          name: currentForm.name.trim(),
          trigger_label: currentForm.trigger_label,
          trigger_type: activeSchedule.trigger_type,
          time_of_day: currentForm.time_of_day,
          run_date: activeSchedule.trigger_type === 'once' ? currentForm.run_date : undefined,
          timezone: currentForm.timezone.trim(),
          end_date_label: currentForm.end_date_label.trim(),
          max_runs: parsedMaxRuns,
          source: activeSchedule,
          misfire_policy: currentForm.misfire_policy,
        },
        { ifMatch: formatQuotedEtag(activeSchedule.revision) },
      );
      setEditDraft(null);
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
      pushToast({ tone: 'success', title: `Saved schedule "${currentForm.name.trim()}"` });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleStatus(sched: Schedule, nextStatus: 'enabled' | 'paused') {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.updateSchedule(
        activeWorkspaceId,
        sched.id,
        { status: nextStatus, enabled: nextStatus === 'enabled' },
        { ifMatch: formatQuotedEtag(sched.revision) },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
      pushToast({
        tone: 'info',
        title: `Schedule "${sched.name}" is now ${nextStatus}`,
      });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleTestTrigger(sched: Schedule) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const res = await apiClient.testTriggerSchedule(activeWorkspaceId, sched.id, {
        idempotencyKey: generateIdempotencyKey(),
        ifMatch: formatQuotedEtag(sched.revision),
      });
      await queryClient.invalidateQueries({
        queryKey: ['workspace', activeWorkspaceId, 'schedule-occurrences', sched.id],
      });
      pushToast({
        tone: 'success',
        title: `Dry-run test triggered (${res.occurrence.run_code}) — 0 external writes`,
      });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateWebhookKey(sched: Schedule) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const key = await apiClient.generateScheduleWebhookKey(activeWorkspaceId, sched.id, {
        ifMatch: formatQuotedEtag(sched.revision),
      });
      setWebhookKeyOnce(key);
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setModalProblem(null);
    if (!activeWorkspaceId) {
      setModalProblem(inputProblem('Select or create an active workspace before creating a schedule.').problem);
      return;
    }
    if (!canManage) {
      setModalProblem(
        inputProblem('Your active workspace role does not include schedule.manage (Operator role required).').problem,
      );
      return;
    }
    if (!newName.trim()) {
      setModalProblem(inputProblem('Enter a schedule name.').problem);
      return;
    }
    if (workflowsCatalog.isError) {
      setModalProblem(
        isApiError(workflowsCatalog.error)
          ? workflowsCatalog.error.problem
          : inputProblem('Failed to load published workflows. Retry workflow loading before creating a schedule.')
              .problem,
      );
      return;
    }
    if (!versionId) {
      setModalProblem(
        inputProblem(
          'A published workflow version is required before creating a schedule. Create and publish a workflow first.',
        ).problem,
      );
      return;
    }

    const parsedRuns = newTriggerType === 'once' ? 1 : Number(newMaxRuns);
    if (!Number.isInteger(parsedRuns) || parsedRuns < 1 || parsedRuns > 10000) {
      setModalProblem(inputProblem('Maximum runs must be a whole number between 1 and 10,000.').problem);
      return;
    }
    if (!newTz.trim()) {
      setModalProblem(inputProblem('Enter a valid IANA timezone (such as Asia/Kolkata or UTC).').problem);
      return;
    }
    if (newTriggerType !== 'webhook' && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(newTime.trim())) {
      setModalProblem(inputProblem('Enter a valid 24-hour time in HH:MM format (for example 09:00).').problem);
      return;
    }
    if (newTriggerType === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(newRunDate.trim())) {
      setModalProblem(inputProblem('Select a valid run date in YYYY-MM-DD format.').problem);
      return;
    }
    if (newTriggerType === 'cron' && newEndDate.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(newEndDate.trim())) {
      setModalProblem(inputProblem('Select a valid end date in YYYY-MM-DD format.').problem);
      return;
    }

    setBusy(true);
    setActionProblem(null);
    try {
      const effectiveEndLabel =
        newTriggerType === 'once'
          ? ''
          : newEndDate.trim()
            ? `${newEndDate.trim()} / ${parsedRuns} runs`
            : '';
      const created = await apiClient.createSchedule(
        activeWorkspaceId,
        {
          workflow_version_id: versionId,
          name: newName.trim(),
          trigger_type: newTriggerType,
          trigger_label:
            newTriggerType === 'webhook'
              ? 'Signed webhook trigger'
              : newTriggerType === 'once'
                ? 'One-time bounded run'
                : 'Recurring · daily',
          time_of_day: newTriggerType === 'webhook' ? 'On event' : newTime.trim(),
          run_date: newTriggerType === 'once' ? newRunDate.trim() : undefined,
          timezone: newTz.trim(),
          end_date_label: effectiveEndLabel,
          max_runs: parsedRuns,
          misfire_policy: 'coalesce',
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
      setSelectedId(created.id);
      setNewOpen(false);
      setModalProblem(null);
      setNewName('');
      pushToast({
        tone: 'success',
        title: `Created schedule "${created.name}" (disabled until explicitly enabled)`,
      });
    } catch (err) {
      if (isApiError(err)) {
        setModalProblem(err.problem);
      } else {
        setModalProblem(inputProblem('Unable to create schedule right now. Check connectivity and try again.').problem);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSchedule() {
    if (!activeWorkspaceId || !deleteTarget) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.deleteSchedule(activeWorkspaceId, deleteTarget.id, {
        ifMatch: formatQuotedEtag(deleteTarget.revision),
      });
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
      pushToast({ tone: 'info', title: `Disabled schedule "${deleteTarget.name}" (history retained)` });
      setDeleteTarget(null);
    } catch (err) {
      setActionProblem(err);
      setDeleteTarget(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Schedules & triggers"
        subtitle="Schedule approved workflow versions within finite limits."
        actions={
          <Button
            variant="primary"
            disabled={!canManage}
            disabledReason="Operator role (schedule.manage) is required to create or modify schedules."
            onClick={() => {
              setModalProblem(null);
              void workflowsCatalog.refetch();
              setNewOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New schedule
          </Button>
        }
      />

      <SyntheticDataNotice />

      {!canManage && (
        <Banner
          tone="info"
          title="Read-only schedule visibility"
          body="Your active workspace role does not include schedule.manage. Assign the Operator role to create, edit, enable, pause, or disable schedules."
          action={
            canManageMembers ? (
              <Button size="sm" variant="secondary" onClick={() => navigate('/settings/team')}>
                Manage team roles
              </Button>
            ) : undefined
          }
        />
      )}

      {canManage && !workflowsCatalog.isLoading && !workflowsCatalog.isError && versions.length === 0 && (
        <Banner
          tone="warning"
          title="Published workflow version required"
          body="Schedules can only run immutable published workflow versions. Create a workflow, validate its steps against an approved site origin, and publish version 1 before scheduling."
          action={
            <Button
              size="sm"
              variant="primary"
              onClick={() => navigate('/workflows')}
            >
              {canWriteWorkflow ? 'Create & publish workflow' : 'View workflows'}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          }
        />
      )}

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setActionProblem(null);
            void schedulesQuery.refetch();
          }}
        />
      )}

      {schedulesQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-7 h-96" />
          <SkeletonBlock className="lg:col-span-5 h-96" />
        </div>
      ) : schedules.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-5 w-5" />}
          title="No scheduled automation in this workspace"
          description="Create a finite schedule bound to a published workflow version with explicit timezone and max-run limits."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {canManage && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setModalProblem(null);
                    void workflowsCatalog.refetch();
                    setNewOpen(true);
                  }}
                >
                  New schedule
                </Button>
              )}
              {versions.length === 0 && (
                <Button variant="secondary" onClick={() => navigate('/workflows')}>
                  Go to Workflow library
                </Button>
              )}
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Scheduled automation & Recent occurrences (Frame M12) */}
          <div className="lg:col-span-7 space-y-5">
            <Card padding="lg" className="space-y-4">
              <h2 className="text-[16px] font-semibold text-[#14283C]">Scheduled automation</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E6EEF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                      <th className="px-3 py-2.5">Name</th>
                      <th className="px-3 py-2.5">Next due</th>
                      <th className="px-3 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6EEF2] text-[13px]">
                    {schedules.map((sched) => {
                      const selected = activeSchedule?.id === sched.id;
                      return (
                        <tr
                          key={sched.id}
                          onClick={() => {
                            setSelectedId(sched.id);
                            setEditDraft(null);
                          }}
                          className={`cursor-pointer transition-colors ${
                            selected ? 'bg-[#DBF4EF]/50' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <td className="px-3 py-3 font-semibold text-[#14283C]">{sched.name}</td>
                          <td className="px-3 py-3 text-[#526779] tabular-nums">{sched.next_due_label}</td>
                          <td className="px-3 py-3">
                            <StatusBadge
                              tone={
                                sched.status === 'enabled'
                                  ? 'success'
                                  : sched.status === 'paused'
                                    ? 'warning'
                                    : 'neutral'
                              }
                              label={sched.status.charAt(0).toUpperCase() + sched.status.slice(1)}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="pt-2 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[15px] font-semibold text-[#14283C]">Recent occurrences</h3>
                  <Button size="sm" variant="secondary"
                    disabled={occurrencesQuery.isFetching || latestRun.isFetching}
                    onClick={() => {
                      void schedulesQuery.refetch();
                      void occurrencesQuery.refetch();
                      if (canReadRuns && latestRunId) void latestRun.refetch();
                    }}>Refresh status</Button>
                </div>
                {comparison.data && <p role="status" className="text-sm">{comparison.data}</p>}
                {occurrencesQuery.isError && <p role="alert">Could not refresh occurrences. Try Refresh status again.</p>}
                {occurrencesQuery.isLoading ? (
                  <SkeletonBlock className="h-32" />
                ) : occurrencesQuery.isError && !occurrencesQuery.data ? null : (occurrencesQuery.data ?? []).length === 0 ? (
                  <p className="text-[13px] text-[#526779] py-3">
                    No occurrences recorded for this schedule yet. Use Dry-run test trigger to verify scope safely.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E6EEF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                          <th className="px-3 py-2">Scheduled at</th>
                          <th className="px-3 py-2">Run</th>
                          <th className="px-3 py-2">Trigger status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6EEF2] text-[13px]">
                        {(occurrencesQuery.data ?? []).map((occ) => (
                          <tr key={occ.id}>
                            <td className="px-3 py-2.5 text-[#14283C] font-medium tabular-nums">
                              {occ.scheduled_at_label}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[#526779]">
                              {occ.run_id && canReadRuns ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/history/${occ.run_id}`)}
                                  className="text-[#00645F] underline hover:text-[#004E4A] cursor-pointer"
                                >
                                  {occ.run_code}
                                </button>
                              ) : (
                                occ.run_code
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusBadge
                                  tone={
                                    occ.outcome === 'dispatched'
                                      ? 'success'
                                      : occ.outcome === 'blocked'
                                        ? 'warning'
                                        : 'neutral'
                                  }
                                  label={occ.outcome === 'dry_run' ? 'Dry run' : occ.outcome.charAt(0).toUpperCase() + occ.outcome.slice(1)}
                                />
                                {occ.reason && (
                                  <span className="text-[11px] font-mono text-[#895213]">{occ.reason}</span>
                                )}
                              </div>
                              {canReadRuns && latestRunId && occ.run_id === latestRunId && (
                                <p className="mt-1 text-[12px] font-medium">
                                  {latestRun.isError ? 'Run status unavailable' : latestRun.data
                                    ? 'Run status — ' + latestRun.data.status.replaceAll('_', ' ')
                                    : 'Checking run status…'}
                                </p>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Right: Edit schedule panel (Frame M12) */}
          {activeSchedule && currentForm && (
            <Card padding="lg" className="lg:col-span-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-semibold text-[#14283C]">Edit schedule</h2>
                  <p className="text-[12px] text-[#526779]">{activeSchedule.name}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!canManage || busy}
                    onClick={() =>
                      void handleToggleStatus(
                        activeSchedule,
                        activeSchedule.status === 'enabled' ? 'paused' : 'enabled',
                      )
                    }
                  >
                    {activeSchedule.status === 'enabled'
                      ? 'Pause'
                      : activeSchedule.status === 'paused'
                        ? 'Resume'
                        : 'Enable'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Disable ${activeSchedule.name}`}
                    disabled={!canManage || busy}
                    onClick={() => setDeleteTarget(activeSchedule)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <form onSubmit={(e) => void handleSaveSchedule(e)} noValidate className="space-y-3.5">
                <Input
                  label="Schedule name"
                  value={currentForm.name}
                  disabled={!canManage}
                  onChange={(e) => setEditDraft({ ...currentForm, name: e.target.value })}
                />
                <Input
                  label="Workflow version"
                  value={versionLabelById.get(activeSchedule.workflow_version_id) ?? activeSchedule.workflow_version_label}
                  disabled
                />
                <Input
                  label="Trigger"
                  value={currentForm.trigger_label}
                  disabled={!canManage}
                  onChange={(e) => setEditDraft({ ...currentForm, trigger_label: e.target.value })}
                />
                {activeSchedule.trigger_type === 'once' && (
                  <Input
                    label="Run date"
                    type="date"
                    value={currentForm.run_date}
                    disabled={!canManage}
                    onChange={(e) => setEditDraft({ ...currentForm, run_date: e.target.value })}
                  />
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Time"
                    value={currentForm.time_of_day}
                    disabled={!canManage || activeSchedule.trigger_type === 'webhook'}
                    onChange={(e) => setEditDraft({ ...currentForm, time_of_day: e.target.value })}
                  />
                  <Select
                    label="Timezone"
                    value={currentForm.timezone}
                    disabled={!canManage}
                    onChange={(e) => setEditDraft({ ...currentForm, timezone: e.target.value })}
                    options={[
                      { value: 'Asia/Kolkata', label: 'Asia/Kolkata' },
                      { value: 'UTC', label: 'UTC' },
                      { value: 'America/New_York', label: 'America/New_York' },
                      { value: 'Europe/London', label: 'Europe/London' },
                    ]}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="End date"
                    type="date"
                    value={currentForm.end_date_label.slice(0, 10)}
                    disabled={!canManage || activeSchedule.trigger_type === 'once'}
                    onChange={(e) => setEditDraft({ ...currentForm, end_date_label: e.target.value })}
                  />
                  <Input
                    label="Max runs"
                    type="number"
                    min={1}
                    max={10000}
                    value={activeSchedule.trigger_type === 'once' ? '1' : currentForm.max_runs}
                    disabled={!canManage || activeSchedule.trigger_type === 'once'}
                    onChange={(e) => setEditDraft({ ...currentForm, max_runs: e.target.value })}
                  />
                </div>
                <p className="text-[12px] text-[#526779]">
                  {`DST policy: ${activeSchedule.dst_policy} · ${
                    activeSchedule.runs_completed ??
                    (occurrencesQuery.data
                      ? occurrencesQuery.data.filter((o) => o.outcome === 'dispatched').length
                      : '—')
                  } of ${activeSchedule.max_runs ?? 'unlimited'} runs dispatched`}
                </p>
                <Select
                  label="Missed run policy"
                  value={currentForm.misfire_policy}
                  disabled={!canManage}
                  onChange={(e) =>
                    setEditDraft({
                      ...currentForm,
                      misfire_policy: e.target.value as 'coalesce' | 'skip',
                    })
                  }
                  options={[
                    { value: 'coalesce', label: 'Coalesce · no duplicate run' },
                    { value: 'skip', label: 'Skip missed window' },
                  ]}
                />

                {activeSchedule.trigger_type === 'webhook' && activeWorkspaceId && (
                  <div className="rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] p-3 space-y-1 text-[12px]">
                    <p className="font-semibold text-[#14283C]">Signed webhook endpoint</p>
                    <code className="block font-mono text-[11px] text-[#3E5263] break-all">
                      {`/api/v1/workspaces/${activeWorkspaceId}/triggers/${activeSchedule.id}/webhook`}
                    </code>
                    <p className="text-[#526779]">
                      Requires headers <span className="font-mono">X-ZOperator-Timestamp</span>,{' '}
                      <span className="font-mono">X-ZOperator-Signature</span>, and{' '}
                      <span className="font-mono">X-ZOperator-Delivery-Id</span>. Intake is rejected while disabled.
                    </p>
                  </div>
                )}

                <Banner
                  tone="warning"
                  title="Requires authorized runner"
                  body="Offline or expired login may block dispatch. No unauthorized background credential replay."
                />

                <div className="flex items-center gap-2">
                  {editDraft && (
                    <Button
                      variant="secondary"
                      type="button"
                      className="flex-1"
                      disabled={busy}
                      onClick={() => {
                        setEditDraft(null);
                        setActionProblem(null);
                      }}
                    >
                      Cancel edits
                    </Button>
                  )}
                  <Button variant="primary" type="submit" className="flex-1" disabled={!canManage || busy} loading={busy}>
                    Save schedule
                  </Button>
                </div>
              </form>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6EEF2]">
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  disabled={!canManage || busy}
                  onClick={() => void handleTestTrigger(activeSchedule)}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Test trigger (dry-run)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!canManage || busy || (!isPreviewMode && activeSchedule.trigger_type !== 'webhook')}
                  disabledReason={
                    !isPreviewMode && activeSchedule.trigger_type !== 'webhook'
                      ? 'Webhook signing keys apply only to Signed webhook schedules.'
                      : undefined
                  }
                  onClick={() => void handleGenerateWebhookKey(activeSchedule)}
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  Rotate webhook key
                </Button>
              </div>
              <p className="text-[12px] text-[#526779]">Test trigger runs in dry-run mode (zero external writes).</p>
            </Card>
          )}
        </div>
      )}

      {/* New Schedule Modal */}
      <Modal
        open={newOpen}
        onClose={() => {
          setNewOpen(false);
          setModalProblem(null);
        }}
        title="New bounded schedule"
      >
        <form onSubmit={(e) => void handleCreateSchedule(e)} noValidate className="space-y-4">
          {modalProblem && (
            <InlineProblem
              problem={modalProblem}
              onRetry={
                workflowsCatalog.isError
                  ? () => {
                      setModalProblem(null);
                      void workflowsCatalog.refetch();
                    }
                  : undefined
              }
            />
          )}

          {workflowsCatalog.isError && !modalProblem && (
            <InlineProblem
              problem={
                isApiError(workflowsCatalog.error)
                  ? workflowsCatalog.error.problem
                  : inputProblem('Unable to load published workflows.').problem
              }
              onRetry={() => void workflowsCatalog.refetch()}
            />
          )}

          {!workflowsCatalog.isLoading && !workflowsCatalog.isError && versions.length === 0 && (
            <Banner
              tone="warning"
              title="No published workflow versions found"
              body="A schedule must pin an immutable published workflow version. Create a workflow in the Workflow Builder, validate it, and click Publish version first."
              action={
                <Button
                  size="sm"
                  variant="primary"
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

          <Input
            label="Schedule name"
            required
            value={newName}
            onChange={(e) => {
              setNewName(e.target.value);
              if (modalProblem) setModalProblem(null);
            }}
            placeholder="e.g. Morning CRM summary"
          />
          <Select
            label="Published workflow version"
            value={versionId}
            disabled={workflowsCatalog.isLoading || workflowsCatalog.isError || versions.length === 0}
            onChange={(e) => {
              setNewWorkflowVerId(e.target.value);
              if (modalProblem) setModalProblem(null);
            }}
            options={
              workflowsCatalog.isLoading
                ? [{ value: '', label: 'Loading published workflow versions...' }]
                : workflowsCatalog.isError
                  ? [{ value: '', label: 'Failed to load published workflow versions' }]
                  : versions.length > 0
                    ? versions
                    : [{ value: '', label: 'No published workflow versions — publish a workflow first' }]
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Trigger type"
              value={newTriggerType}
              onChange={(e) => {
                const nextType = e.target.value as 'cron' | 'once' | 'webhook';
                setNewTriggerType(nextType);
                if (nextType === 'once') {
                  setNewMaxRuns('1');
                } else if (newMaxRuns === '1') {
                  setNewMaxRuns('7');
                }
                if (modalProblem) setModalProblem(null);
              }}
              options={[
                { value: 'cron', label: 'Recurring (cron)' },
                { value: 'once', label: 'One-time' },
                { value: 'webhook', label: 'Signed webhook' },
              ]}
            />
            {newTriggerType !== 'webhook' ? (
              <Input
                label="Time (HH:MM)"
                value={newTime}
                placeholder="09:00"
                onChange={(e) => {
                  setNewTime(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
            ) : (
              <Input label="Trigger intake" value="HMAC-SHA256 signed POST" disabled />
            )}
          </div>

          {newTriggerType === 'once' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Run date"
                type="date"
                value={newRunDate}
                onChange={(e) => {
                  setNewRunDate(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
              <Input
                label="Timezone"
                value={newTz}
                onChange={(e) => {
                  setNewTz(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
              <Input label="Max runs (single)" type="number" value="1" disabled />
            </div>
          ) : newTriggerType === 'cron' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Timezone"
                value={newTz}
                onChange={(e) => {
                  setNewTz(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
              <Input
                label="End date"
                type="date"
                value={newEndDate}
                onChange={(e) => {
                  setNewEndDate(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
              <Input
                label="Max runs (finite)"
                type="number"
                min={1}
                max={10000}
                value={newMaxRuns}
                onChange={(e) => {
                  setNewMaxRuns(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Timezone"
                value={newTz}
                onChange={(e) => {
                  setNewTz(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
              <Input
                label="Max runs (finite)"
                type="number"
                min={1}
                max={10000}
                value={newMaxRuns}
                onChange={(e) => {
                  setNewMaxRuns(e.target.value);
                  if (modalProblem) setModalProblem(null);
                }}
              />
            </div>
          )}

          {newTriggerType === 'webhook' && (
            <Banner
              tone="info"
              title="Signed webhook key lifecycle"
              body="After creating this webhook schedule, click Rotate webhook key in the details panel to reveal a one-time HMAC-SHA256 secret, then enable the schedule when ready."
            />
          )}

          <p className="text-[12px] text-[#526779]">
            New schedules start disabled until explicitly enabled and revalidated against your current permissions.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                setNewOpen(false);
                setModalProblem(null);
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={busy} disabled={busy}>
              Create schedule
            </Button>
          </div>
        </form>
      </Modal>

      {/* One-time Webhook Secret Modal (zero persistence in localStorage) */}
      <Modal
        open={Boolean(webhookKeyOnce)}
        onClose={() => setWebhookKeyOnce(null)}
        title="One-time webhook signing key"
      >
        {webhookKeyOnce && (
          <div className="space-y-4">
            <Banner
              tone="warning"
              title="Shown once only — never stored in browser storage"
              body="Copy this HMAC-SHA256 signing secret now. Once closed, it cannot be revealed again; rotate to generate a new key version."
            />
            <div className="space-y-1.5">
              <p className="text-[12px] font-medium text-[#526779]">
                Key version v{webhookKeyOnce.key_version} · {webhookKeyOnce.signature_header}
              </p>
              <code
                data-testid="webhook-secret-once"
                className="block rounded-lg border border-[#C6D5DF] bg-[#F4F7FA] p-3 text-[12px] font-mono text-[#14283C] break-all"
              >
                {webhookKeyOnce.secret}
              </code>
            </div>
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setWebhookKeyOnce(null)}>
                I have copied this key
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteSchedule()}
        title="Disable schedule?"
        description={`Disabling "${deleteTarget?.name ?? ''}" stops all future triggers while retaining occurrence history for audit.`}
        confirmLabel="Disable schedule"
        destructive
        loading={busy}
      />
    </div>
  );
};
