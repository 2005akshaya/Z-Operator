import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { formatQuotedEtag, formatTimestamp, generateIdempotencyKey, type RoiBaseline } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const BaselinesPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canWrite = hasCapability(capabilities, 'roi.write');

  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<RoiBaseline | null>(null);

  const [name, setName] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [manualMinutes, setManualMinutes] = useState('30');
  const [hourlyRate, setHourlyRate] = useState('300');
  const [currency, setCurrency] = useState('INR');
  const [source, setSource] = useState('');
  const [formProblem, setFormProblem] = useState<ApiError | null>(null);

  const baselinesQuery = useQuery({
    queryKey: ['roi-baselines', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listRoiBaselines(activeWorkspaceId!, undefined, { signal }),
  });

  const workflowsQuery = useQuery({
    queryKey: ['workflows', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, undefined, { signal }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.createRoiBaseline(
        activeWorkspaceId!,
        {
          workflow_id: workflowId || null,
          name,
          manual_minutes: manualMinutes,
          hourly_rate: hourlyRate.trim() ? hourlyRate.trim() : null,
          currency: hourlyRate.trim() ? currency : null,
          source,
          effective_at: new Date().toISOString(),
        },
        { idempotencyKey: generateIdempotencyKey() },
      ),
    onSuccess: (created) => {
      setFormProblem(null);
      setCreateOpen(false);
      setName('');
      setSource('');
      void queryClient.invalidateQueries({ queryKey: ['roi-baselines', activeWorkspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['roi-summary', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Baseline saved',
        description: `"${created.name}" (${created.manual_minutes} min) is now active for future comparable runs.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setFormProblem(err);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (baseline: RoiBaseline) =>
      apiClient.updateRoiBaseline(
        activeWorkspaceId!,
        baseline.id,
        {
          manual_minutes: manualMinutes,
          hourly_rate: hourlyRate.trim() ? hourlyRate.trim() : null,
          currency: hourlyRate.trim() ? currency : null,
          source,
        },
        { ifMatch: formatQuotedEtag(baseline.revision) },
      ),
    onSuccess: (updated) => {
      setFormProblem(null);
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ['roi-baselines', activeWorkspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['roi-summary', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Baseline updated',
        description: `Updated "${updated.name}" to ${updated.manual_minutes} min (rev ${updated.revision}).`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setFormProblem(err);
    },
  });

  const openEditModal = (item: RoiBaseline) => {
    setFormProblem(null);
    setEditing(item);
    setManualMinutes(String(Number.parseFloat(item.manual_minutes)));
    setHourlyRate(item.hourly_rate ? String(Number.parseFloat(item.hourly_rate)) : '');
    setCurrency(item.currency ?? 'INR');
    setSource(item.source);
  };

  const openCreateModal = () => {
    setFormProblem(null);
    setName('');
    setWorkflowId('');
    setManualMinutes('25');
    setHourlyRate('300');
    setCurrency('INR');
    setSource('');
    setCreateOpen(true);
  };

  const errorProblem = baselinesQuery.error instanceof ApiError ? baselinesQuery.error.problem : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="ROI manual baselines"
        subtitle="Configure user-entered manual effort durations and optional gross hourly rates"
        meta={<SyntheticDataNotice />}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Link to="/analytics">
              <Button variant="secondary" leftIcon={<ArrowLeft className="h-4 w-4" />}>
                Back to ROI
              </Button>
            </Link>
            {canWrite && (
              <Button variant="primary" leftIcon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
                New baseline
              </Button>
            )}
          </div>
        }
      />

      <Banner
        tone="info"
        title="Baseline snapshots preserve historical auditability"
        description="Edits apply going forward and label every estimate with its source. Hourly rates produce gross labour estimates only — never net profit."
      />

      {errorProblem && <InlineProblem problem={errorProblem} onRetry={() => void baselinesQuery.refetch()} />}

      {baselinesQuery.isLoading ? (
        <Card>
          <SkeletonBlock className="h-6 w-48" />
          <SkeletonBlock className="mt-4 h-24 w-full" />
        </Card>
      ) : baselinesQuery.data && baselinesQuery.data.items.length === 0 ? (
        <EmptyState
          icon={<SlidersHorizontal className="h-5 w-5" />}
          title="No manual baselines configured"
          description="Without a user-entered baseline, Automation ROI leaves manual time, saved time, and gross labour value explicitly null."
          action={
            canWrite ? (
              <Button variant="primary" onClick={openCreateModal}>
                Create first baseline
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card title="Configured baselines" subtitle="Linked to verified comparable workflows">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EFF3] text-[12px] font-medium text-[#526779]">
                  <th className="py-2.5 pr-4">Baseline</th>
                  <th className="py-2.5 pr-4">Manual time</th>
                  <th className="py-2.5 pr-4">Gross rate</th>
                  <th className="py-2.5 pr-4">Source</th>
                  <th className="py-2.5 pr-4">Effective</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                {(baselinesQuery.data?.items ?? []).map((b) => (
                  <tr key={b.id}>
                    <td className="py-3 pr-4">
                      <p className="font-semibold text-[#14283C]">{b.name}</p>
                      <p className="text-[12px] text-[#526779]">
                        {b.workflow_name ?? 'Workspace default'} · rev {b.revision}
                      </p>
                    </td>
                    <td className="py-3 pr-4 font-medium text-[#14283C] tabular-nums">
                      {Number.parseFloat(b.manual_minutes)} min
                    </td>
                    <td className="py-3 pr-4 text-[#14283C] tabular-nums">
                      {b.hourly_rate && b.currency ? (
                        `${b.currency} ${Number.parseFloat(b.hourly_rate)}/hr`
                      ) : (
                        <StatusChip tone="neutral" label="Not set" />
                      )}
                    </td>
                    <td className="py-3 pr-4 text-[#526779] max-w-xs">{b.source}</td>
                    <td className="py-3 pr-4 text-[#526779] tabular-nums">{formatTimestamp(b.effective_at)}</td>
                    <td className="py-3 text-right">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canWrite}
                        disabledReason="Requires roi.write capability"
                        onClick={() => openEditModal(b)}
                      >
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add manual baseline"
        description="Provide measured manual duration and source documentation. Leave hourly rate empty if you only want time estimates."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Save baseline
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formProblem && <InlineProblem problem={formProblem.problem} />}
          <TextField
            label="Baseline name"
            required
            placeholder="e.g. Monthly supplier check baseline"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Select
            label="Workflow scope"
            value={workflowId}
            onChange={(e) => setWorkflowId(e.target.value)}
            options={[
              { value: '', label: 'Workspace default' },
              ...(workflowsQuery.data?.items ?? []).map((w) => ({ value: w.id, label: w.name })),
            ]}
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <TextField
              label="Manual minutes"
              type="number"
              min="1"
              step="0.5"
              required
              value={manualMinutes}
              onChange={(e) => setManualMinutes(e.target.value)}
            />
            <TextField
              label="Hourly rate (optional)"
              type="number"
              min="0"
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
            />
            <Select
              label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              options={[
                { value: 'INR', label: 'INR (₹)' },
                { value: 'USD', label: 'USD ($)' },
                { value: 'EUR', label: 'EUR (€)' },
                { value: 'GBP', label: 'GBP (£)' },
              ]}
            />
          </div>
          <TextField
            label="Assumptions & measurement source"
            required
            placeholder="e.g. Timed average across 5 manual runs"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Edit baseline${editing ? ` · ${editing.name}` : ''}`}
        description="Optimistic concurrency (If-Match) ensures concurrent edits are never silently overwritten."
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={updateMutation.isPending}
              onClick={() => editing && updateMutation.mutate(editing)}
            >
              Update baseline
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formProblem && <InlineProblem problem={formProblem.problem} />}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <TextField
              label="Manual minutes"
              type="number"
              min="1"
              step="0.5"
              required
              value={manualMinutes}
              onChange={(e) => setManualMinutes(e.target.value)}
            />
            <TextField
              label="Hourly rate (optional)"
              type="number"
              min="0"
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
            />
            <Select
              label="Currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              options={[
                { value: 'INR', label: 'INR (₹)' },
                { value: 'USD', label: 'USD ($)' },
                { value: 'EUR', label: 'EUR (€)' },
                { value: 'GBP', label: 'GBP (£)' },
              ]}
            />
          </div>
          <TextField
            label="Assumptions & measurement source"
            required
            value={source}
            onChange={(e) => setSource(e.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
};
