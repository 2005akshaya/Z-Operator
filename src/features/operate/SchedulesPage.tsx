import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, KeyRound, Play, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  generateIdempotencyKey,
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
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(id ?? null);
  const [editDraft, setEditDraft] = useState<{
    id: string;
    trigger_label: string;
    time_of_day: string;
    timezone: string;
    end_date_label: string;
    misfire_policy: 'coalesce' | 'skip';
  } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTriggerType, setNewTriggerType] = useState<'cron' | 'once' | 'webhook'>('cron');
  const [newTime, setNewTime] = useState('09:00');
  const [newTz, setNewTz] = useState('Asia/Kolkata');
  const [newMaxRuns, setNewMaxRuns] = useState(7);
  const [newEndDate, setNewEndDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));

  const [webhookKeyOnce, setWebhookKeyOnce] = useState<ScheduleWebhookKey | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<unknown>(null);

  const [newWorkflowVerId, setNewWorkflowVerId] = useState('');
  const published = useQuery({
    queryKey: ['published-workflows', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, { status: 'published' }, { signal }),
    enabled: Boolean(activeWorkspaceId && newOpen),
  });
  const versions = (published.data?.items ?? []).flatMap((w) =>
    w.latest_version_id && w.latest_version_number === w.published_version_number
      ? [{ value: w.latest_version_id, label: w.name + ' · v' + w.latest_version_number }]
      : [],
  );
  const versionId = versions.find((v) => v.value === newWorkflowVerId)?.value ?? versions[0]?.value ?? '';

  const canManage = hasCapability(capabilities, 'schedule.manage');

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

  const currentForm = useMemo(() => {
    if (!activeSchedule) return null;
    if (editDraft && editDraft.id === activeSchedule.id) return editDraft;
    return {
      id: activeSchedule.id,
      trigger_label: activeSchedule.trigger_label,
      time_of_day: activeSchedule.time_of_day,
      timezone: activeSchedule.timezone,
      end_date_label: activeSchedule.end_date_label,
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
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.updateSchedule(
        activeWorkspaceId,
        activeSchedule.id,
        {
          trigger_label: currentForm.trigger_label,
          trigger_type: activeSchedule.trigger_type,
          time_of_day: currentForm.time_of_day,
          timezone: currentForm.timezone,
          end_date_label: currentForm.end_date_label,
          source: activeSchedule,
          misfire_policy: currentForm.misfire_policy,
        },
        { ifMatch: formatQuotedEtag(activeSchedule.revision) },
      );
      setEditDraft(null);
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
      pushToast({ tone: 'success', title: `Saved schedule "${activeSchedule.name}"` });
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
    if (!activeWorkspaceId || !versionId || !newName.trim()) return;
    setBusy(true);
    setActionProblem(null);
    try {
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
          time_of_day: newTriggerType === 'webhook' ? 'On event' : newTime,
          timezone: newTz,
          end_date_label: `${newEndDate} / ${newMaxRuns} runs`,
          max_runs: newMaxRuns,
          misfire_policy: 'coalesce',
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'schedules'] });
      setSelectedId(created.id);
      setNewOpen(false);
      setNewName('');
      pushToast({
        tone: 'success',
        title: `Created schedule "${created.name}" (disabled until explicitly enabled)`,
      });
    } catch (err) {
      setActionProblem(err);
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
          <Button variant="primary" disabled={!canManage} onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New schedule
          </Button>
        }
      />

      <SyntheticDataNotice />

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
            canManage ? (
              <Button variant="primary" onClick={() => setNewOpen(true)}>
                New schedule
              </Button>
            ) : undefined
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
                <h3 className="text-[15px] font-semibold text-[#14283C]">Recent occurrences</h3>
                {occurrencesQuery.isLoading ? (
                  <SkeletonBlock className="h-32" />
                ) : (occurrencesQuery.data ?? []).length === 0 ? (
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
                          <th className="px-3 py-2">Outcome</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E6EEF2] text-[13px]">
                        {(occurrencesQuery.data ?? []).map((occ) => (
                          <tr key={occ.id}>
                            <td className="px-3 py-2.5 text-[#14283C] font-medium tabular-nums">
                              {occ.scheduled_at_label}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[#526779]">
                              {occ.run_id ? (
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
                              <StatusBadge
                                tone={
                                  occ.outcome === 'dispatched'
                                    ? 'success'
                                    : occ.outcome === 'blocked'
                                      ? 'warning'
                                      : 'neutral'
                                }
                                label={occ.outcome.charAt(0).toUpperCase() + occ.outcome.slice(1)}
                              />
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
                    {activeSchedule.status === 'enabled' ? 'Pause' : 'Enable'}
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

              <form onSubmit={(e) => void handleSaveSchedule(e)} className="space-y-3.5">
                <Input label="Workflow version" value={activeSchedule.workflow_version_label} disabled />
                <Input
                  label="Trigger"
                  value={currentForm.trigger_label}
                  disabled={!canManage}
                  onChange={(e) => setEditDraft({ ...currentForm, trigger_label: e.target.value })}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Time"
                    value={currentForm.time_of_day}
                    disabled={!canManage}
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
                <Input
                  label="End date / max runs"
                  value={currentForm.end_date_label}
                  disabled={!canManage}
                  onChange={(e) => setEditDraft({ ...currentForm, end_date_label: e.target.value })}
                  helperText={`DST policy: ${activeSchedule.dst_policy} · ${
                    activeSchedule.runs_completed ??
                    (occurrencesQuery.data
                      ? occurrencesQuery.data.filter((o) => o.outcome === 'dispatched').length
                      : '—')
                  } of ${activeSchedule.max_runs ?? 'unlimited'} runs completed`}
                />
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

                <Banner
                  tone="warning"
                  title="Requires authorized runner"
                  body="Offline or expired login may block dispatch. No unauthorized background credential replay."
                />

                <Button variant="primary" type="submit" className="w-full" disabled={!canManage || busy}>
                  Save schedule
                </Button>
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
                  disabled={!canManage || busy}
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
      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="New bounded schedule">
        <form onSubmit={(e) => void handleCreateSchedule(e)} className="space-y-4">
          <Input
            label="Schedule name"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Morning CRM summary"
          />
          <Select
            label="Published workflow version"
            value={versionId}
            onChange={(e) => setNewWorkflowVerId(e.target.value)}
            options={versions.length ? versions : [{ value: '', label: 'No published versions' }]}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Trigger type"
              value={newTriggerType}
              onChange={(e) => setNewTriggerType(e.target.value as 'cron' | 'once' | 'webhook')}
              options={[
                { value: 'cron', label: 'Recurring (cron)' },
                { value: 'once', label: 'One-time' },
                { value: 'webhook', label: 'Signed webhook' },
              ]}
            />
            <Input
              label="Time (HH:MM)"
              value={newTime}
              disabled={newTriggerType === 'webhook'}
              onChange={(e) => setNewTime(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input label="Timezone" value={newTz} onChange={(e) => setNewTz(e.target.value)} />
            <Input label="End date" type="date" value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} />
            <Input
              label="Max runs (finite)"
              type="number"
              min={1}
              max={100}
              value={newMaxRuns}
              onChange={(e) => setNewMaxRuns(Number(e.target.value) || 1)}
            />
          </div>
          <p className="text-[12px] text-[#526779]">
            New schedules start disabled until explicitly enabled and revalidated against your current permissions.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={busy}>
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
