import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Archive, BookOpen, Copy, Plus, Search, ShieldCheck, Video } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { hasCapability } from '../../shared/security/rbac';
import { formatQuotedEtag, generateIdempotencyKey, type WorkflowTemplate } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Input, Select, Textarea } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const CATEGORIES = ['All', 'CRM', 'Finance', 'Forms', 'Quality'] as const;

export const TemplatesPage: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const [category, setCategory] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [retireTarget, setRetireTarget] = useState<WorkflowTemplate | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState<'CRM' | 'Finance' | 'Forms' | 'Quality'>('CRM');
  const [tplDesc, setTplDesc] = useState('');
  const [tplWorkflowId, setTplWorkflowId] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<unknown>(null);

  const canWriteWorkflow = hasCapability(capabilities, 'workflow.write');
  const canManageTemplates = hasCapability(capabilities, 'template.manage');
  const canManageRecordings = hasCapability(capabilities, 'recording.manage');

  const templatesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'templates', category, search],
    queryFn: ({ signal }) =>
      apiClient.listTemplates(
        activeWorkspaceId!,
        { category: category === 'All' ? undefined : category, search: search || undefined },
        { signal },
      ),
    enabled: Boolean(activeWorkspaceId),
  });

  const workflowsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'workflows', 'all'],
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, undefined, { signal }),
    enabled: Boolean(activeWorkspaceId && canManageTemplates),
  });

  const recordingsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'recordings'],
    queryFn: ({ signal }) => apiClient.listRecordings(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId && canManageRecordings),
  });

  const featuredRecording = recordingsQuery.data?.items[0] ?? null;

  const recordingEventsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'recording-events', featuredRecording?.id],
    queryFn: ({ signal }) => apiClient.listRecordingEvents(activeWorkspaceId!, featuredRecording!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && featuredRecording?.id && canManageRecordings),
  });

  const templates = templatesQuery.data?.items ?? [];
  const selectedTemplate = id ? templates.find((t) => t.id === id) ?? null : null;

  const activeProblem = isApiError(actionProblem)
    ? actionProblem.problem
    : isApiError(templatesQuery.error)
      ? templatesQuery.error.problem
      : null;

  async function handleCloneTemplate(tpl: WorkflowTemplate) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const wf = await apiClient.instantiateTemplate(
        activeWorkspaceId,
        tpl.id,
        { name: `${tpl.name} (draft)` },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] });
      pushToast({
        tone: 'success',
        title: `Cloned "${tpl.name}" as draft without inherited secrets`,
      });
      navigate(`/workflows/${wf.id}/edit`);
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  const publishedVersionOptions = React.useMemo(() => {
    const items = workflowsQuery.data?.items ?? [];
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
  }, [workflowsQuery.data]);

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    if (!tplName.trim()) {
      setActionProblem(inputProblem('Enter a template name.'));
      return;
    }
    const chosenVerId =
      publishedVersionOptions.find((opt) => opt.value === tplWorkflowId)?.value ??
      publishedVersionOptions[0]?.value ??
      '';
    if (!chosenVerId) {
      setActionProblem(
        inputProblem('Templates must reference a published workflow version. Publish a workflow version first.'),
      );
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.createTemplate(
        activeWorkspaceId,
        {
          workflow_version_id: chosenVerId,
          name: tplName.trim(),
          category: tplCategory,
          description: tplDesc.trim() || 'Reviewed workspace workflow pattern.',
          tags: [tplCategory.toLowerCase(), 'reviewed'],
          visibility: 'workspace',
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'templates'] });
      setCreateOpen(false);
      setTplName('');
      setTplDesc('');
      pushToast({ tone: 'success', title: 'Workspace template published to catalog' });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleRetireTemplate() {
    if (!activeWorkspaceId || !retireTarget) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.updateTemplate(
        activeWorkspaceId,
        retireTarget.id,
        { status: 'retired' },
        { ifMatch: formatQuotedEtag(retireTarget.revision) },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'templates'] });
      pushToast({ tone: 'info', title: `Retired template "${retireTarget.name}"` });
      setRetireTarget(null);
    } catch (err) {
      setActionProblem(err);
      setRetireTarget(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertFeaturedRecording() {
    if (!activeWorkspaceId || !featuredRecording) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const res = await apiClient.convertRecording(
        activeWorkspaceId,
        featuredRecording.id,
        { name: `${featuredRecording.name} draft`, parameter_fields: ['status_filter'] },
        {
          idempotencyKey: generateIdempotencyKey(),
          ifMatch: formatQuotedEtag(featuredRecording.revision),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'recordings'] });
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] });
      pushToast({ tone: 'success', title: `Converted recording into draft "${res.workflow.name}"` });
      navigate(`/workflows/${res.workflow.id}/edit`);
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Templates & recordings"
        subtitle="Clone reviewed patterns or record a permitted tab."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canManageTemplates && (
              <Button variant="secondary" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Save template
              </Button>
            )}
            <Button
              variant="primary"
              disabled={!canManageRecordings}
              onClick={() => navigate('/recordings')}
            >
              New recording
            </Button>
          </div>
        }
      />

      <SyntheticDataNotice />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setActionProblem(null);
            void templatesQuery.refetch();
          }}
        />
      )}

      {selectedTemplate && (
        <Banner
          tone="info"
          title={`Inspecting template: ${selectedTemplate.name}`}
          body={`Required site origin: ${selectedTemplate.required_site_origin}. Cloning creates an editable draft with zero inherited credentials or site grants.`}
          action={
            <Button
              size="sm"
              variant="primary"
              disabled={!canWriteWorkflow || busy}
              onClick={() => void handleCloneTemplate(selectedTemplate)}
            >
              Clone draft
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Workflow templates catalog (Frame M11) */}
        <Card padding="lg" className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Workflow templates</h2>
            <span className="text-[12px] text-[#526779]">Zero inherited secrets on clone</span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <select
              aria-label="Template category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-[#C6D5DF] bg-white px-3 py-2 text-[13px] font-medium text-[#14283C]"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c === 'All' ? 'All categories' : c}
                </option>
              ))}
            </select>
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#526779]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search templates"
                aria-label="Search templates"
                className="w-full rounded-lg border border-[#C6D5DF] bg-white pl-9 pr-3 py-2 text-[13px] text-[#14283C] placeholder:text-[#7B8E9D] focus:border-[#007C76] focus:outline-none"
              />
            </div>
          </div>

          {templatesQuery.isLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <SkeletonBlock className="h-44" />
              <SkeletonBlock className="h-44" />
            </div>
          ) : templates.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="h-5 w-5" />}
              title="No matching workflow templates"
              description="Clear search filters or publish a reviewed workflow version to the workspace template library."
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-xl border border-[#D9E3E9] bg-white p-4 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#DBF4EF] text-[15px] font-bold text-[#00645F]"
                        aria-hidden="true"
                      >
                        {tpl.code_letter}
                      </span>
                      <StatusBadge
                        tone={tpl.risk_label === 'Review' ? 'warning' : 'info'}
                        label={tpl.risk_label}
                      />
                    </div>
                    <div>
                      <h3 className="text-[15px] font-semibold text-[#14283C]">{tpl.name}</h3>
                      <p className="text-[13px] text-[#526779] mt-0.5">{tpl.description}</p>
                    </div>
                    <p className="text-[12px] text-[#526779]">
                      {tpl.version_label} · <span className="font-mono">{tpl.required_site_origin}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="flex-1"
                      disabled={!canWriteWorkflow || busy}
                      onClick={() => void handleCloneTemplate(tpl)}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Clone draft
                    </Button>
                    {canManageTemplates && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Retire ${tpl.name}`}
                        disabled={busy}
                        onClick={() => setRetireTarget(tpl)}
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Right: Recording review summary (Frame M11) */}
        <Card padding="lg" className="lg:col-span-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold text-[#14283C]">Recording review</h2>
              <p className="text-[12px] text-[#526779] mt-0.5">
                {featuredRecording
                  ? `Permitted tab · ${featuredRecording.site_origin}`
                  : 'Opt-in permitted tab recording'}
              </p>
            </div>
            {featuredRecording && (
              <StatusBadge
                tone={featuredRecording.status === 'recording' ? 'danger' : 'neutral'}
                label={featuredRecording.status.charAt(0).toUpperCase() + featuredRecording.status.slice(1)}
              />
            )}
          </div>

          {!canManageRecordings ? (
            <Banner
              tone="info"
              title="Editor role required for recordings"
              body="Switch to a Workflow Editor role to inspect redacted tab recordings and convert them into draft workflows."
            />
          ) : recordingsQuery.isLoading ? (
            <SkeletonBlock className="h-64" />
          ) : !featuredRecording ? (
            <EmptyState
              icon={<Video className="h-5 w-5" />}
              title="No tab recordings yet"
              description="Start an opt-in recording on an authorized site tab to capture redacted interactions."
              action={
                <Button variant="primary" onClick={() => navigate('/recordings')}>
                  Open recordings
                </Button>
              }
            />
          ) : (
            <>
              <p className="text-[13px] font-semibold text-[#14283C] tabular-nums">
                {(recordingEventsQuery.data ?? []).length || featuredRecording.event_count} captured interactions
              </p>
              <ol className="space-y-3">
                {(recordingEventsQuery.data ?? []).map((ev) => (
                  <li key={ev.id} className="flex items-start gap-2.5">
                    <span
                      className="mt-1.5 h-2 w-2 rounded-full bg-[#166B47] shrink-0"
                      aria-hidden="true"
                    />
                    <div className="text-[13px]">
                      <p className="font-semibold text-[#14283C]">{ev.title}</p>
                      <p className="text-[#526779]">{ev.target_summary}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <div className="rounded-lg border border-[#C6DCF7] bg-[#E7F0FC]/70 p-3 text-[12px] text-[#245B9B]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Redacted recording</span>
                </div>
                <p className="mt-0.5">{featuredRecording.redacted_notice}</p>
              </div>

              <div className="space-y-2">
                <Button
                  variant="primary"
                  className="w-full"
                  disabled={busy || featuredRecording.status === 'recording'}
                  onClick={() => void handleConvertFeaturedRecording()}
                >
                  Convert to draft
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => navigate(`/recordings/${featuredRecording.id}`)}
                >
                  Open full recording review
                </Button>
              </div>
            </>
          )}
        </Card>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Save workspace template">
        <form onSubmit={(e) => void handleCreateTemplate(e)} noValidate className="space-y-4">
          {isApiError(actionProblem) && <InlineProblem problem={actionProblem.problem} />}
          {!workflowsQuery.isLoading && publishedVersionOptions.length === 0 && (
            <Banner
              tone="warning"
              title="Published workflow version required"
              body="Only immutable published workflow versions can be shared as templates."
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    navigate('/workflows');
                  }}
                >
                  Open workflows
                </Button>
              }
            />
          )}
          <Input
            label="Template name"
            required
            value={tplName}
            onChange={(e) => setTplName(e.target.value)}
            placeholder="e.g. Monthly supplier check"
          />
          <Select
            label="Category"
            value={tplCategory}
            onChange={(e) => setTplCategory(e.target.value as 'CRM' | 'Finance' | 'Forms' | 'Quality')}
            options={[
              { value: 'CRM', label: 'CRM' },
              { value: 'Finance', label: 'Finance' },
              { value: 'Forms', label: 'Forms' },
              { value: 'Quality', label: 'Quality' },
            ]}
          />
          <Select
            label="Published workflow version"
            value={
              publishedVersionOptions.find((opt) => opt.value === tplWorkflowId)?.value ??
              publishedVersionOptions[0]?.value ??
              ''
            }
            onChange={(e) => setTplWorkflowId(e.target.value)}
            options={
              publishedVersionOptions.length > 0
                ? publishedVersionOptions
                : [{ value: '', label: 'No published workflow versions available' }]
            }
          />
          <Textarea
            label="Description"
            rows={2}
            value={tplDesc}
            onChange={(e) => setTplDesc(e.target.value)}
            placeholder="Describe required permissions and expected output."
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={busy}>
              Publish template
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(retireTarget)}
        onClose={() => setRetireTarget(null)}
        onConfirm={() => void handleRetireTemplate()}
        title="Retire workflow template?"
        description={`Retiring "${retireTarget?.name ?? ''}" hides it from future cloning while leaving existing drafted or published workflows intact.`}
        confirmLabel="Retire template"
        destructive
        loading={busy}
      />
    </div>
  );
};
