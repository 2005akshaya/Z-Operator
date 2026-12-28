import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Archive, Copy, GitBranch, Pencil, Plus, Search } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { hasCapability } from '../../shared/security/rbac';
import { formatQuotedEtag, formatTimestamp, generateIdempotencyKey, type Workflow } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Input, Select, Textarea } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const WorkflowLibraryPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, queryClient, activeWorkspace } = useApp();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newOrigin, setNewOrigin] = useState(isPreviewMode ? 'crm.example.test' : '');
  const [archiveTarget, setArchiveTarget] = useState<Workflow | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<ReturnType<typeof isApiError> extends boolean ? unknown : never>(
    null,
  );

  const canWrite = hasCapability(capabilities, 'workflow.write');
  const canManagePolicy = hasCapability(capabilities, 'policy.manage');
  const canManageMembers = hasCapability(capabilities, 'members.manage');

  const workflowsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'workflows', statusFilter],
    queryFn: ({ signal }) =>
      apiClient.listWorkflows(
        activeWorkspaceId!,
        { status: statusFilter === 'all' ? undefined : statusFilter },
        { signal },
      ),
    enabled: Boolean(activeWorkspaceId),
  });

  const sitesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'sites'],
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, { enabled: true }, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const workflows = useMemo(() => {
    const list = workflowsQuery.data?.items ?? [];
    if (!search.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.description.toLowerCase().includes(q) ||
        w.site_origin.toLowerCase().includes(q),
    );
  }, [workflowsQuery.data, search]);

  const activeProblem = isApiError(actionProblem)
    ? actionProblem.problem
    : isApiError(workflowsQuery.error)
      ? workflowsQuery.error.problem
      : null;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!activeWorkspaceId) return;
    if (!newName.trim()) {
      setActionProblem(inputProblem('Enter a workflow name before continuing.'));
      return;
    }
    const effectiveOrigin =
      newOrigin || sitesQuery.data?.items[0]?.origin || (isPreviewMode ? 'crm.example.test' : '');
    setBusy(true);
    setActionProblem(null);
    try {
      const created = await apiClient.createWorkflow(
        activeWorkspaceId,
        { name: newName.trim(), description: newDesc.trim(), site_origin: effectiveOrigin },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] }),
        queryClient.invalidateQueries({ queryKey: ['published-workflows', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['workflows', activeWorkspaceId] }),
      ]);
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      pushToast({ tone: 'success', title: `Draft workflow "${created.name}" created` });
      navigate(`/workflows/${created.id}/edit`);
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleClone(wf: Workflow) {
    if (!activeWorkspaceId) return;
    if (!wf.latest_version_id) {
      setActionProblem(inputProblem('Open this workflow in the builder to initialize version 1 before cloning.'));
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      const cloned = await apiClient.cloneWorkflow(
        activeWorkspaceId,
        wf.id,
        { version_id: wf.latest_version_id, name: `${wf.name} (draft copy)` },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] }),
        queryClient.invalidateQueries({ queryKey: ['published-workflows', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['workflows', activeWorkspaceId] }),
      ]);
      pushToast({ tone: 'success', title: `Cloned "${cloned.name}" as an editable draft` });
      navigate(`/workflows/${cloned.id}/edit`);
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive() {
    if (!activeWorkspaceId || !archiveTarget) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.updateWorkflow(
        activeWorkspaceId,
        archiveTarget.id,
        { status: 'archived' },
        { ifMatch: formatQuotedEtag(archiveTarget.revision) },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] }),
        queryClient.invalidateQueries({ queryKey: ['published-workflows', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['workflows', activeWorkspaceId] }),
      ]);
      pushToast({ tone: 'info', title: `Archived "${archiveTarget.name}" (history retained)` });
      setArchiveTarget(null);
    } catch (err) {
      setActionProblem(err);
      setArchiveTarget(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workflow library"
        subtitle="Manage bounded DAG workflows, immutable published versions, and editable drafts."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => navigate('/templates')}>
              Browse templates
            </Button>
            <Button
              variant="primary"
              disabled={!canWrite}
              disabledReason="Workflow Editor role (workflow.write) is required to create or edit workflows."
              onClick={() => {
                setActionProblem(null);
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New workflow
            </Button>
          </div>
        }
      />

      <SyntheticDataNotice />

      {!canWrite && (
        <Banner
          tone="info"
          title="Read-only workflow visibility"
          body="Your active workspace role does not include workflow.write. Assign the Workflow Editor role to create, edit, validate, or publish workflows."
          action={
            canManageMembers ? (
              <Button size="sm" variant="secondary" onClick={() => navigate('/settings/team')}>
                Manage team roles
              </Button>
            ) : undefined
          }
        />
      )}

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setActionProblem(null);
            void workflowsQuery.refetch();
          }}
        />
      )}

      <Card padding="md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'published', 'draft', 'archived'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                aria-pressed={statusFilter === st}
                className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#DBF4EF] text-[#00645F]'
                    : 'border border-[#D9E3E9] bg-white text-[#526779] hover:bg-[#F4F7FA]'
                }`}
              >
                {st === 'all' ? 'All states' : st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#526779]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter loaded workflows..."
              aria-label="Filter loaded workflows"
              className="w-full rounded-lg border border-[#C6D5DF] bg-white pl-9 pr-3 py-1.5 text-[13px] text-[#14283C] placeholder:text-[#7B8E9D] focus:border-[#007C76] focus:outline-none"
            />
          </div>
        </div>
      </Card>

      {workflowsQuery.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <SkeletonBlock className="h-44" />
          <SkeletonBlock className="h-44" />
          <SkeletonBlock className="h-44" />
        </div>
      ) : workflows.length === 0 ? (
        <EmptyState
          icon={<GitBranch className="h-5 w-5" />}
          title="No workflows in this workspace"
          description="Create a bounded DAG workflow from scratch, clone a reviewed template, or convert a redacted recording."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {canWrite && (
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  New workflow
                </Button>
              )}
              <Button variant="secondary" onClick={() => navigate('/templates')}>
                Browse templates
              </Button>
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {workflows.map((wf) => (
            <Card key={wf.id} padding="md" className="flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[16px] font-semibold text-[#14283C]">{wf.name}</h2>
                    <p className="text-[12px] font-mono text-[#526779] mt-0.5">{wf.site_origin}</p>
                  </div>
                  <StatusBadge
                    tone={wf.status === 'published' ? 'success' : wf.status === 'draft' ? 'warning' : 'neutral'}
                    label={wf.status.charAt(0).toUpperCase() + wf.status.slice(1)}
                  />
                </div>
                <p className="text-[13px] text-[#526779] leading-relaxed">{wf.description}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#526779] tabular-nums">
                  <span>Latest v{wf.latest_version_number}</span>
                  <span>·</span>
                  <span>
                    {wf.published_version_number
                      ? `Published v${wf.published_version_number}`
                      : 'Not yet published'}
                  </span>
                  <span>·</span>
                  <span>{wf.step_count} bounded steps</span>
                </div>
                <p className="text-[11px] text-[#7B8E9D]">
                  Updated {formatTimestamp(wf.updated_at)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E6EEF2]">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!canWrite}
                  onClick={() => navigate(`/workflows/${wf.id}/edit`)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Open builder
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!canWrite || busy}
                  onClick={() => void handleClone(wf)}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Clone draft
                </Button>
                {wf.status !== 'archived' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!canWrite || busy}
                    onClick={() => setArchiveTarget(wf)}
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    Archive
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create draft workflow">
        <form onSubmit={(e) => void handleCreate(e)} noValidate className="space-y-4">
          {isApiError(actionProblem) && <InlineProblem problem={actionProblem.problem} />}
          {!isPreviewMode && !sitesQuery.isLoading && (sitesQuery.data?.items.length ?? 0) === 0 && (
            <Banner
              tone="warning"
              title="No approved site origins configured yet"
              body="Publishing and running a workflow requires binding steps to an approved site origin in your workspace."
              action={
                canManagePolicy ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      setCreateOpen(false);
                      navigate('/settings/security');
                    }}
                  >
                    Authorize site
                  </Button>
                ) : undefined
              }
            />
          )}
          <Input
            label="Workflow name"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Monthly supplier check"
          />
          <Select
            label="Approved site origin"
            value={newOrigin || sitesQuery.data?.items[0]?.origin || ''}
            onChange={(e) => setNewOrigin(e.target.value)}
            options={
              (sitesQuery.data?.items?.length ?? 0) > 0
                ? (sitesQuery.data?.items ?? []).map((s) => ({
                    value: s.origin,
                    label: `${s.origin} (${s.label})`,
                  }))
                : isPreviewMode
                  ? [{ value: 'crm.example.test', label: 'crm.example.test (Northstar CRM)' }]
                  : [{ value: '', label: 'No approved site origins configured yet' }]
            }
          />
          <Textarea
            label="Description"
            rows={3}
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Describe the read/extract/verify scope for this bounded DAG."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={busy}>
              Create & open builder
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => void handleArchive()}
        title="Archive workflow?"
        description={`Archiving "${archiveTarget?.name ?? ''}" removes it from active publishing while preserving historical runs and immutable published versions.`}
        confirmLabel="Archive workflow"
        destructive
        loading={busy}
      />
    </div>
  );
};
