import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Edit3, FileText, Plus, Search } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { formatTimestamp, type Problem, type Task } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmationDialog, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

type StatusFilter = 'all' | 'draft' | 'clarifying' | 'planning' | 'planned' | 'archived';

/**
 * Screen T01: Tasks list (/tasks) — Visual references M03 & M13.
 */
export const TasksListPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const canWrite = hasCapability(capabilities, 'task.write');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<Task | null>(null);
  const [actionProblem, setActionProblem] = useState<Problem | null>(null);

  const tasksQuery = useQuery({
    queryKey: ['tasks', activeWorkspaceId, statusFilter],
    queryFn: () =>
      apiClient.listTasks(activeWorkspaceId!, {
        status: statusFilter === 'all' ? undefined : statusFilter,
      }),
    enabled: Boolean(activeWorkspaceId),
  });

  const archiveMutation = useMutation({
    mutationFn: (task: Task) =>
      apiClient.archiveTask(activeWorkspaceId!, task.id, { ifMatch: task.revision }),
    onSuccess: async (_, task) => {
      setArchiveTarget(null);
      setActionProblem(null);
      await queryClient.invalidateQueries({ queryKey: ['tasks', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: 'Task archived',
        description: `"${task.title}" was moved to archived status.`,
      });
    },
    onError: (err) => {
      setArchiveTarget(null);
      if (isApiError(err)) setActionProblem(err.problem);
    },
  });

  const filteredTasks = useMemo(() => {
    const items = tasksQuery.data?.items ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.prompt.toLowerCase().includes(q) ||
        t.site_origin.toLowerCase().includes(q),
    );
  }, [tasksQuery.data?.items, search]);

  const statusTone = (status: Task['status']) => {
    switch (status) {
      case 'planned':
        return 'success' as const;
      case 'clarifying':
        return 'warning' as const;
      case 'planning':
      case 'draft':
        return 'info' as const;
      case 'archived':
        return 'neutral' as const;
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasks"
        subtitle="Describe scoped browser work, answer clarifications, and review execution plans before any browser action runs."
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            disabled={!canWrite}
            disabledReason="Operator role is required to create or edit tasks."
            onClick={() => navigate('/tasks/new')}
          >
            New task
          </Button>
        }
      />

      {tasksQuery.error && isApiError(tasksQuery.error) && (
        <InlineProblem problem={tasksQuery.error.problem} onRetry={() => void tasksQuery.refetch()} />
      )}

      {actionProblem && (
        <InlineProblem
          problem={actionProblem}
          onRetry={() => {
            setActionProblem(null);
            void tasksQuery.refetch();
          }}
        />
      )}

      {/* Filter bar */}
      <Card padding="sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter tasks by status">
            {(['all', 'draft', 'clarifying', 'planning', 'planned', 'archived'] as StatusFilter[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                aria-pressed={statusFilter === st}
                className={`rounded-lg px-3 py-1.5 text-[13px] font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#DBF4EF] text-[#00645F] border border-[#B4E6DD]'
                    : 'bg-white text-[#526779] border border-[#D9E3E9] hover:bg-[#F4F7FA]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search
              className="h-4 w-4 text-[#8699A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks by title or site…"
              aria-label="Filter tasks by title or site"
              className="w-full min-h-[38px] rounded-lg border border-[#D9E3E9] bg-white pl-9 pr-3 text-[13px] text-[#14283C] placeholder:text-[#8699A8]"
            />
          </div>
        </div>
      </Card>

      {/* Task cards */}
      {tasksQuery.isLoading ? (
        <div className="space-y-3">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
        </div>
      ) : filteredTasks.length === 0 ? (
        <EmptyState
          title={search || statusFilter !== 'all' ? 'No matching tasks' : 'No tasks in this workspace yet'}
          description={
            search || statusFilter !== 'all'
              ? 'Try clearing your search filter or switching task status.'
              : 'Create your first scoped task to generate a reviewed execution plan.'
          }
          icon={<FileText className="h-5 w-5" />}
          action={
            canWrite ? (
              <Button variant="primary" onClick={() => navigate('/tasks/new')}>
                Create a task
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {filteredTasks.map((task) => (
            <Card key={task.id} className="hover:border-[#B5C6D0] transition-colors">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-semibold text-[#14283C]">{task.title}</h2>
                    <StatusChip tone={statusTone(task.status)} label={task.status} />
                    <StatusChip tone="neutral" label={task.site_origin} />
                    <StatusChip tone="neutral" label={task.output_format.toUpperCase()} />
                  </div>
                  <p className="mt-2 text-[14px] leading-[22px] text-[#526779]">{task.prompt}</p>
                  <p className="mt-2.5 text-[12px] text-[#6B8090] font-mono">
                    rev {task.revision} · Browser: {task.browser_mode} · AI: {task.inference_mode} · Updated{' '}
                    {formatTimestamp(task.updated_at)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Link to={`/tasks/${task.id}/plan`}>
                    <Button variant="primary" size="sm">
                      Review plan
                    </Button>
                  </Link>
                  {canWrite && task.status !== 'archived' && task.status !== 'planning' && (
                    <>
                      <Link to={`/tasks/${task.id}/edit`}>
                        <Button variant="secondary" size="sm" leftIcon={<Edit3 className="h-3.5 w-3.5" />}>
                          Edit draft
                        </Button>
                      </Link>
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<Archive className="h-3.5 w-3.5" />}
                        onClick={() => setArchiveTarget(task)}
                      >
                        Archive
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <ConfirmationDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (archiveTarget) archiveMutation.mutate(archiveTarget);
        }}
        title="Archive task draft?"
        description={`Archiving "${archiveTarget?.title ?? ''}" removes it from active operator drafts while preserving historical runs and audit evidence.`}
        confirmLabel="Archive task"
        loading={archiveMutation.isPending}
      />
    </div>
  );
};
