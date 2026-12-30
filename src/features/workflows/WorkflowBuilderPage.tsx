import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  CopyPlus,
  List,
  Lock,
  Network,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  generateIdempotencyKey,
  type RiskLevel,
  type WorkflowNode,
  type WorkflowNodeKind,
  type WorkflowValidation,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Input, Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmDialog, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const STEP_PALETTE: Array<{
  kind: WorkflowNodeKind;
  title: string;
  subtitle: string;
  defaultTitle: string;
  defaultSubtitle: string;
}> = [
  {
    kind: 'navigate',
    title: 'Navigate',
    subtitle: 'Approved site',
    defaultTitle: 'Navigate',
    defaultSubtitle: 'Approved site origin',
  },
  {
    kind: 'extract',
    title: 'Read / extract',
    subtitle: 'Table or fields',
    defaultTitle: 'Extract rows',
    defaultSubtitle: 'enquiry_id, status',
  },
  {
    kind: 'branch',
    title: 'Branch',
    subtitle: 'Typed condition',
    defaultTitle: 'Branch on status',
    defaultSubtitle: 'status == pending',
  },
  {
    kind: 'wait',
    title: 'Wait',
    subtitle: 'Bounded delay',
    defaultTitle: 'Wait for table',
    defaultSubtitle: 'Bounded 10s delay',
  },
  {
    kind: 'verify',
    title: 'Verify',
    subtitle: 'Postcondition',
    defaultTitle: 'Verify',
    defaultSubtitle: 'count and coverage',
  },
  {
    kind: 'report',
    title: 'Report',
    subtitle: 'XLSX / PDF',
    defaultTitle: 'Generate report',
    defaultSubtitle: 'XLSX',
  },
];

export const WorkflowBuilderPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [draftNodesByVersion, setDraftNodesByVersion] = useState<Record<string, WorkflowNode[]>>({});
  const [draftInputsByVersion, setDraftInputsByVersion] = useState<Record<string, string[]>>({});
  const [draftOutputsByVersion, setDraftOutputsByVersion] = useState<Record<string, string[]>>({});
  const [pageSiteId, setPageSiteId] = useState('');
  const [pageFields, setPageFields] = useState(['title', 'headings', 'links']);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'canvas' | 'list'>('canvas');
  const [validationResult, setValidationResult] = useState<WorkflowValidation | null>(null);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<unknown>(null);

  const canWrite = hasCapability(capabilities, 'workflow.write');
  const canPublish = hasCapability(capabilities, 'workflow.publish');

  const workflowQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'workflow', id],
    queryFn: ({ signal }) => apiClient.getWorkflow(activeWorkspaceId!, id!, { signal }),
    enabled: Boolean(activeWorkspaceId && id),
  });

  const versionsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'workflow-versions', id],
    queryFn: ({ signal }) => apiClient.listWorkflowVersions(activeWorkspaceId!, id!, { signal }),
    enabled: Boolean(activeWorkspaceId && id),
  });

  const sitesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'sites'],
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, { enabled: true }, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const enabledSites = useMemo(() => sitesQuery.data?.items ?? [], [sitesQuery.data]);
  const defaultSite = useMemo(() => {
    const wfOrigin = workflowQuery.data?.site_origin;
    if (wfOrigin) {
      const match = enabledSites.find((s) => s.origin === wfOrigin);
      if (match) return match;
    }
    return enabledSites[0] ?? null;
  }, [enabledSites, workflowQuery.data?.site_origin]);

  const versions = useMemo(() => versionsQuery.data ?? [], [versionsQuery.data]);
  const activeVersion = useMemo(() => {
    if (versions.length === 0) return null;
    if (selectedVersionId) {
      const found = versions.find((v) => v.id === selectedVersionId);
      if (found) return found;
    }
    return versions[0];
  }, [versions, selectedVersionId]);

  const nodes: WorkflowNode[] = useMemo(() => {
    if (!activeVersion) return [];
    return draftNodesByVersion[activeVersion.id] ?? activeVersion.nodes;
  }, [activeVersion, draftNodesByVersion]);

  const inputFields: string[] = useMemo(() => {
    if (!activeVersion) return [];
    return draftInputsByVersion[activeVersion.id] ?? activeVersion.input_fields;
  }, [activeVersion, draftInputsByVersion]);

  const outputFields: string[] = useMemo(() => {
    if (!activeVersion) return [];
    return draftOutputsByVersion[activeVersion.id] ?? activeVersion.output_fields;
  }, [activeVersion, draftOutputsByVersion]);

  const hasUnsavedDraftChanges = Boolean(
    activeVersion &&
      (draftNodesByVersion[activeVersion.id] !== undefined ||
        draftInputsByVersion[activeVersion.id] !== undefined ||
        draftOutputsByVersion[activeVersion.id] !== undefined),
  );

  const selectedNode = useMemo(() => {
    if (nodes.length === 0) return null;
    if (selectedNodeKey) {
      const found = nodes.find((n) => n.key === selectedNodeKey);
      if (found) return found;
    }
    return nodes.find((n) => n.kind === 'extract') ?? nodes[0];
  }, [nodes, selectedNodeKey]);

  const isPublished = activeVersion?.status === 'published';
  const effectiveValidation = validationResult ?? activeVersion?.validation ?? null;

  const activeProblem = isApiError(actionProblem)
    ? actionProblem.problem
    : isApiError(workflowQuery.error)
      ? workflowQuery.error.problem
      : isApiError(versionsQuery.error)
        ? versionsQuery.error.problem
        : null;

  function setNodesForActive(updater: (prev: WorkflowNode[]) => WorkflowNode[]) {
    if (!activeVersion || isPublished) return;
    setValidationResult(null);
    setDraftNodesByVersion((prev) => {
      const base = prev[activeVersion.id] ?? activeVersion.nodes;
      return { ...prev, [activeVersion.id]: updater(base) };
    });
  }

  function normalizeNodesChain(list: WorkflowNode[]): WorkflowNode[] {
    return list.map((node, idx) => {
      const nextNode = list[idx + 1];
      const nextBranches =
        node.kind === 'branch' && nextNode
          ? [
              {
                op: node.branches?.[0]?.op ?? ('eq' as const),
                field: node.branches?.[0]?.field ?? 'status',
                value: node.branches?.[0]?.value ?? 'pending',
                target: nextNode.key,
              },
            ]
          : undefined;
      return {
        ...node,
        depends_on: idx === 0 ? [] : [list[idx - 1].key],
        ...(nextBranches ? { branches: nextBranches } : { branches: undefined }),
      };
    });
  }

  const pageSites = enabledSites.filter(site =>
    site.enabled && site.origin.startsWith('https://') && site.restrictions.allowed_paths.length === 1 &&
    ['navigate', 'observe', 'read', 'extract'].every(cap => site.capabilities.some(c => c === cap)),
  );
  const pageSite = pageSites.find(site => site.id === pageSiteId);
  const pageUrl = pageSite && pageSite.origin + (pageSite.origin === 'https://z-operator-pilot-c9bh.onrender.com'
    ? '/auth/login' : pageSite.restrictions.allowed_paths[0]);

  function applyPageCheck() {
    if (!activeVersion || isPublished || !canWrite || !pageSite || !pageUrl || !pageFields.length || busy) return;
    const prefix = generateIdempotencyKey().slice(0, 8);
    const steps = (['navigate', 'extract', 'verify'] as const).map((kind, index): WorkflowNode => ({
      key: 'page_' + prefix + '_' + index, kind,
      title: ['Open approved page', 'Read ' + pageFields.join(', '), 'Verify selected fields'][index],
      subtitle: pageUrl, site_id: pageSite.id, site_origin: pageSite.origin,
      depends_on: [], max_items: kind === 'extract' ? 1 : null, fields: index ? pageFields : [],
      condition_expr: null, wait_seconds: null, output_format: null, risk: 'read',
    }));
    setNodesForActive(() => normalizeNodesChain(steps));
    setDraftInputsByVersion(prev => ({ ...prev, [activeVersion.id]: [] }));
    setDraftOutputsByVersion(prev => ({ ...prev, [activeVersion.id]: pageFields }));
    setSelectedNodeKey(steps[0].key);
    setReplaceOpen(false);
    pushToast({ tone: 'success', title: 'Page check prepared. Save draft and validate before publishing.' });
  }

  async function handleInitializeFirstDraft(monitor: boolean | 'transit' = false) {
    if (!activeWorkspaceId || !id || !canWrite || busy) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const siteOrigin = defaultSite?.origin ?? workflowQuery.data?.site_origin ?? (isPreviewMode ? 'crm.example.test' : null);
      const transit = monitor === 'transit';
      const origin = transit ? 'https://ztransit-chennai.vercel.app' : window.location.origin;
      const path = transit ? '/' : '/auth/login';
      const monitorFields = ['title', 'headings', 'links'];
      const site = monitor ? enabledSites.find(s => s.origin === origin) ?? await apiClient.createSite(
        activeWorkspaceId, {
          origin, label: transit ? 'ZTransit Chennai' : 'Public sign-in page', capabilities: ['navigate', 'observe', 'read', 'extract'],
          restrictions: {allowed_paths: [path]},
        }, {idempotencyKey: generateIdempotencyKey()},
      ) : null;
      if (site) await sitesQuery.refetch();
      const created = await apiClient.createWorkflowVersion(
        activeWorkspaceId,
        id,
        {
          nodes: site ? (['navigate', 'extract', 'verify'] as const).map((kind, i) => ({
            key: kind, kind, title: [transit ? 'Open ZTransit homepage' : 'Open sign-in page', 'Read title, headings and links', 'Verify results'][i],
            subtitle: origin + path, depends_on: i ? [i === 1 ? 'navigate' : 'extract'] : [],
            site_id: site.id, site_origin: origin, max_items: i === 1 ? 1 : null,
            fields: i ? monitorFields : [], condition_expr: null, wait_seconds: null,
            output_format: null, risk: 'read' as const,
          })) : siteOrigin
            ? [
                {
                  key: 'step_navigate_1',
                  kind: 'navigate',
                  title: 'Navigate',
                  subtitle: siteOrigin,
                  depends_on: [],
                  site_id: defaultSite?.id ?? null,
                  site_origin: siteOrigin,
                  max_items: null,
                  fields: [],
                  condition_expr: null,
                  wait_seconds: null,
                  output_format: null,
                  risk: 'read',
                },
              ]
            : [],
          input_fields: [],
          output_fields: site ? monitorFields : ['enquiry_id', 'status'],
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflow-versions', id] });
      setSelectedVersionId(created.id);
      pushToast({ tone: 'success', title: 'Initialized Draft version 1' });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  function handleAddStep(paletteItem: (typeof STEP_PALETTE)[number]) {
    if (!activeVersion || isPublished || !canWrite) return;
    const suffix = nodes.reduce((max, n) => {
      const m = n.key.match(/_(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, nodes.length) + 1;
    const key = `step_${paletteItem.kind}_${suffix}`;
    const lastKey = nodes.length > 0 ? nodes[nodes.length - 1].key : null;
    const siteOrigin =
      defaultSite?.origin || workflowQuery.data?.site_origin || (isPreviewMode ? 'crm.example.test' : null);
    const newNode: WorkflowNode = {
      key,
      kind: paletteItem.kind,
      title: paletteItem.defaultTitle,
      subtitle:
        paletteItem.kind === 'navigate'
          ? siteOrigin || paletteItem.defaultSubtitle
          : paletteItem.defaultSubtitle,
      depends_on: lastKey ? [lastKey] : [],
      site_id: defaultSite?.id ?? null,
      site_origin: siteOrigin,
      max_items: paletteItem.kind === 'extract' ? 500 : null,
      fields: paletteItem.kind === 'extract' || paletteItem.kind === 'verify' ? ['enquiry_id', 'status'] : [],
      condition_expr: paletteItem.kind === 'branch' ? 'status == pending' : null,
      wait_seconds: paletteItem.kind === 'wait' ? 10 : null,
      output_format: paletteItem.kind === 'report' ? 'xlsx' : null,
      risk: 'read',
    };
    setNodesForActive((prev) => normalizeNodesChain([...prev, newNode]));
    setSelectedNodeKey(key);
  }

  function handleUpdateSelected(patch: Partial<WorkflowNode>) {
    if (!selectedNode || isPublished || !canWrite) return;
    setNodesForActive((prev) =>
      normalizeNodesChain(prev.map((n) => (n.key === selectedNode.key ? { ...n, ...patch } : n))),
    );
  }

  function handleMoveStep(index: number, direction: -1 | 1) {
    if (isPublished || !canWrite) return;
    const target = index + direction;
    if (target < 0 || target >= nodes.length) return;
    setNodesForActive((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return normalizeNodesChain(copy);
    });
  }

  function handleRemoveSelected() {
    if (!selectedNode || isPublished || !canWrite) return;
    const removeKey = selectedNode.key;
    setNodesForActive((prev) => normalizeNodesChain(prev.filter((n) => n.key !== removeKey)));
    setSelectedNodeKey(null);
  }

  function clearVersionDraft(verId: string) {
    setDraftNodesByVersion((prev) => {
      const next = { ...prev };
      delete next[verId];
      return next;
    });
    setDraftInputsByVersion((prev) => {
      const next = { ...prev };
      delete next[verId];
      return next;
    });
    setDraftOutputsByVersion((prev) => {
      const next = { ...prev };
      delete next[verId];
      return next;
    });
  }

  function buildVersionUpdatePayload(baseVersion: NonNullable<typeof activeVersion>) {
    const resolvedNodes = nodes.map((n) => {
      if (!n.site_id && defaultSite) {
        return { ...n, site_id: defaultSite.id, site_origin: n.site_origin ?? defaultSite.origin };
      }
      return n;
    });
    const sanitizeFieldKeys = (keys: string[]) =>
      Array.from(
        new Set(
          keys
            .map((k) => k.trim().replace(/[^a-zA-Z0-9_]/g, '_').replace(/^[^a-zA-Z]+/, ''))
            .filter((k) => k.length > 0 && k.length <= 64),
        ),
      );
    const cleanInputs = sanitizeFieldKeys(inputFields);
    const extractedFields = resolvedNodes.filter((n) => n.kind === 'extract').flatMap((n) => n.fields);
    const cleanOutputs = sanitizeFieldKeys(outputFields.length > 0 ? outputFields : extractedFields);
    return {
      source: baseVersion,
      nodes: normalizeNodesChain(resolvedNodes),
      input_fields: cleanInputs,
      output_fields: cleanOutputs,
    };
  }

  async function handleSaveDraft(): Promise<boolean> {
    if (!activeWorkspaceId || !id) return false;
    if (!activeVersion) {
      setActionProblem(inputProblem('Initialize Draft version 1 before saving.'));
      return false;
    }
    if (isPublished) return false;
    setBusy(true);
    setActionProblem(null);
    try {
      const updated = await apiClient.updateWorkflowVersion(
        activeWorkspaceId,
        id,
        activeVersion.id,
        buildVersionUpdatePayload(activeVersion),
        { ifMatch: formatQuotedEtag(activeVersion.revision) },
      );
      setValidationResult(updated.validation);
      clearVersionDraft(activeVersion.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflow-versions', id] }),
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] }),
        queryClient.invalidateQueries({ queryKey: ['published-workflows', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['workflows', activeWorkspaceId] }),
      ]);
      pushToast({ tone: 'success', title: `Saved draft version ${updated.version}` });
      return true;
    } catch (err) {
      setActionProblem(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleValidate() {
    if (!activeWorkspaceId || !id) return;
    if (!activeVersion) {
      setActionProblem(inputProblem('Initialize Draft version 1 before running validation.'));
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      let currentRev = activeVersion.revision;
      if (!isPublished && (hasUnsavedDraftChanges || nodes.some((n) => !n.site_id && Boolean(defaultSite)))) {
        const updated = await apiClient.updateWorkflowVersion(
          activeWorkspaceId,
          id,
          activeVersion.id,
          buildVersionUpdatePayload(activeVersion),
          { ifMatch: formatQuotedEtag(currentRev) },
        );
        currentRev = updated.revision;
        clearVersionDraft(activeVersion.id);
      }
      const res = await apiClient.validateWorkflowVersion(activeWorkspaceId, id, activeVersion.id, {
        idempotencyKey: generateIdempotencyKey(),
        ifMatch: formatQuotedEtag(currentRev),
      });
      setValidationResult(res);
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflow-versions', id] });
      pushToast({
        tone: res.valid ? 'success' : 'warning',
        title: res.valid ? 'Validated: Bounded DAG; no arbitrary scripts' : `${res.issues.length} validation issue(s) found`,
      });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!activeWorkspaceId || !id) return;
    if (!activeVersion) {
      setActionProblem(inputProblem('Initialize and validate Draft version 1 before publishing.'));
      setPublishConfirmOpen(false);
      return;
    }
    if (!isPreviewMode && nodes.every((n) => !n.site_id) && !defaultSite) {
      setActionProblem(
        inputProblem(
          'Bind at least one approved workspace site origin (Settings -> Site scopes & security) before publishing this workflow.',
        ),
      );
      setPublishConfirmOpen(false);
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      let currentRev = activeVersion.revision;
      if (hasUnsavedDraftChanges || nodes.some((n) => !n.site_id && Boolean(defaultSite))) {
        const saved = await apiClient.updateWorkflowVersion(
          activeWorkspaceId,
          id,
          activeVersion.id,
          buildVersionUpdatePayload(activeVersion),
          { ifMatch: formatQuotedEtag(currentRev) },
        );
        currentRev = saved.revision;
      }
      const published = await apiClient.publishWorkflowVersion(activeWorkspaceId, id, activeVersion.id, {
        idempotencyKey: generateIdempotencyKey(),
        ifMatch: formatQuotedEtag(currentRev),
      });
      setValidationResult(published.validation);
      clearVersionDraft(activeVersion.id);
      setPublishConfirmOpen(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflow-versions', id] }),
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflow', id] }),
        queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] }),
        queryClient.invalidateQueries({ queryKey: ['published-workflows', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['workflows', activeWorkspaceId] }),
      ]);
      pushToast({
        tone: 'success',
        title: `Published immutable version ${published.version} (no execution triggered)`,
      });
    } catch (err) {
      setActionProblem(err);
      setPublishConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateNewDraftFromPublished() {
    if (!activeWorkspaceId || !id || !activeVersion) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const created = await apiClient.createWorkflowVersion(
        activeWorkspaceId,
        id,
        {
          source: activeVersion,
          nodes: activeVersion.nodes,
          input_fields: activeVersion.input_fields,
          output_fields: activeVersion.output_fields,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflow-versions', id] });
      setSelectedVersionId(created.id);
      pushToast({ tone: 'success', title: `Created editable Draft version ${created.version}` });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  if (workflowQuery.isLoading || versionsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-14" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-3 h-96" />
          <SkeletonBlock className="lg:col-span-5 h-96" />
          <SkeletonBlock className="lg:col-span-4 h-96" />
        </div>
      </div>
    );
  }

  const wf = workflowQuery.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#526779]">
        <button
          type="button"
          onClick={() => navigate('/workflows')}
          className="inline-flex items-center gap-1 hover:text-[#14283C] cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Workflow library</span>
        </button>
      </div>

      <PageHeader
        title="Workflow builder"
        subtitle={
          wf && activeVersion
            ? `${wf.name} / ${activeVersion.status === 'published' ? 'Published' : 'Draft'} version ${activeVersion.version}`
            : 'Bounded DAG editor'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {versions.length > 1 && activeVersion && (
              <select
                aria-label="Select workflow version"
                value={activeVersion.id}
                onChange={(e) => {
                  setSelectedVersionId(e.target.value);
                  setValidationResult(null);
                }}
                className="rounded-lg border border-[#C6D5DF] bg-white px-2.5 py-2 text-[13px] font-medium text-[#14283C]"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version} ({v.status})
                  </option>
                ))}
              </select>
            )}
            <Button
              variant="secondary"
              disabled={!canWrite || busy}
              onClick={() => void handleValidate()}
            >
              Validate
            </Button>
            {isPublished ? (
              <Button
                variant="primary"
                disabled={!canWrite || busy}
                onClick={() => void handleCreateNewDraftFromPublished()}
              >
                <CopyPlus className="h-4 w-4" aria-hidden="true" />
                New draft version
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  disabled={!canWrite || busy}
                  onClick={() => void handleSaveDraft()}
                >
                  Save draft
                </Button>
                <Button
                  variant="primary"
                  disabled={!canPublish || busy}
                  onClick={() => setPublishConfirmOpen(true)}
                >
                  Publish version
                </Button>
              </>
            )}
          </div>
        }
      />

      <SyntheticDataNotice />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setActionProblem(null);
            void versionsQuery.refetch();
          }}
        />
      )}

      {!activeVersion && wf && (
        <Banner
          tone="warning"
          title="No draft version initialized yet"
          body="Create editable Draft version 1 to start configuring bounded DAG steps, input parameters, and output fields."
          action={
            canWrite ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" loading={busy} onClick={() => void handleInitializeFirstDraft()}>
                  Initialize Draft v1
                </Button>
                {!isPreviewMode && window.location.origin === 'https://z-operator-pilot-c9bh.onrender.com' && (
                  <>
                  <Button size="sm" loading={busy} onClick={() => void handleInitializeFirstDraft('transit')}>
                    Add ZTransit homepage and draft a read-only cloud check
                  </Button>
                  <Button size="sm" loading={busy} onClick={() => void handleInitializeFirstDraft(true)}>
                    Add site and draft cloud sign-in page check
                  </Button>
                  </>
                )}
              </div>
            ) : undefined
          }
        />
      )}

      {activeVersion && !isPublished && canWrite && !isPreviewMode && (
        <section className="rounded-xl border border-[#D9E3E9] bg-white p-5 space-y-3">
          <h2 className="font-semibold">Read an approved public page</h2>
          <p className="text-sm text-[#526779]">
            Prepare a read-only workflow, then publish and schedule it. New sites must serve the selected fields in the initial HTML.
            No redirects, sign-in or form submissions. Links are limited to the same site.
          </p>
          <Select label="Approved public page" value={pageSite?.id ?? ''}
            onChange={e => setPageSiteId(e.target.value)}
            options={[{ value: '', label: 'Select a site with one approved path' }, ...pageSites.map(site => ({
              value: site.id, label: site.label + ' (' + site.origin + ')',
            }))]} />
          {pageUrl && <p className="text-sm break-all">{pageUrl}</p>}
          <div className="flex gap-4 flex-wrap">
            {['title', 'headings', 'links', 'description', 'paragraphs'].map(field => (
              <label key={field} className="flex gap-2 items-center">
                <input type="checkbox" checked={pageFields.includes(field)}
                  onChange={e => setPageFields(e.target.checked ? [...pageFields, field] : pageFields.filter(f => f !== field))} />
                {field}
              </label>
            ))}
          </div>
          <div className="flex gap-4 items-center flex-wrap">
            <Button disabled={!pageSite || !pageFields.length || busy}
              onClick={() => nodes.length || inputFields.length || outputFields.length ? setReplaceOpen(true) : applyPageCheck()}>
              Prepare page check
            </Button>
            <a className="underline text-[#007C76]" href="/settings/security" target="_blank" rel="noopener noreferrer">
              Manage approved sites
            </a>
          </div>
          <ConfirmDialog open={replaceOpen} onClose={() => setReplaceOpen(false)} onConfirm={applyPageCheck}
            title="Replace draft steps and fields?"
            description={'Replace the current draft steps, inputs and outputs with a read-only check of ' + pageUrl + '. Changes stay unsaved until you save or validate.'}
            confirmLabel="Replace draft steps" />
        </section>
      )}

      {isPublished && activeVersion && (
        <Banner
          tone="info"
          title={`Published version ${activeVersion.version} is immutable`}
          body={`Digest ${activeVersion.digest?.slice(0, 16) ?? 'verified'} is locked for schedules and digital employees. Create a new draft version to modify steps.`}
          action={
            <Button
              size="sm"
              variant="secondary"
              disabled={!canWrite || busy}
              onClick={() => void handleCreateNewDraftFromPublished()}
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Create draft copy
            </Button>
          }
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Steps palette (Frame M10) */}
        <Card padding="md" className="lg:col-span-3 space-y-3">
          <div>
            <h2 className="text-[16px] font-semibold text-[#14283C]">Steps</h2>
            <p className="text-[12px] text-[#526779]">Bounded DAG blocks only; arbitrary loops disallowed.</p>
          </div>
          <div className="space-y-2">
            {STEP_PALETTE.map((item) => (
              <button
                key={item.kind}
                type="button"
                disabled={!canWrite || isPublished}
                onClick={() => handleAddStep(item)}
                className="w-full rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] px-3 py-2.5 text-left transition-colors hover:border-[#007C76] hover:bg-[#DBF4EF]/30 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-between gap-2"
              >
                <div>
                  <span className="block text-[13px] font-semibold text-[#14283C]">{item.title}</span>
                  <span className="block text-[12px] text-[#526779]">{item.subtitle}</span>
                </div>
                <Plus className="h-4 w-4 text-[#007C76] shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        </Card>

        {/* Center: Workflow canvas + synchronized accessible list view (Frame M10) */}
        <Card padding="md" className="lg:col-span-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold text-[#14283C]">Workflow canvas</h2>
              <p className="text-[12px] text-[#526779]">Accessible list view available</p>
            </div>
            <div className="inline-flex rounded-lg border border-[#D9E3E9] bg-[#F4F7FA] p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === 'canvas'}
                onClick={() => setViewMode('canvas')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                  viewMode === 'canvas' ? 'bg-white text-[#14283C] shadow-xs' : 'text-[#526779]'
                }`}
              >
                <Network className="h-3.5 w-3.5" aria-hidden="true" />
                Canvas
              </button>
              <button
                type="button"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium cursor-pointer ${
                  viewMode === 'list' ? 'bg-white text-[#14283C] shadow-xs' : 'text-[#526779]'
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                List view
              </button>
            </div>
          </div>

          {nodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#C6D5DF] p-6 text-center text-[13px] text-[#526779]">
              No steps in this workflow. Add a bounded block from the Steps palette.
            </div>
          ) : viewMode === 'canvas' ? (
            <div className="flex flex-col items-center py-2" role="list" aria-label="Workflow DAG steps">
              {nodes.map((node, idx) => {
                const isSelected = selectedNode?.key === node.key;
                return (
                  <React.Fragment key={node.key}>
                    {idx > 0 && <div className="h-6 w-0.5 bg-[#007C76]/60" aria-hidden="true" />}
                    <button
                      type="button"
                      role="listitem"
                      aria-current={isSelected ? 'step' : undefined}
                      onClick={() => setSelectedNodeKey(node.key)}
                      className={`w-full max-w-[300px] rounded-[10px] border px-4 py-3 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-[#007C76] bg-[#DBF4EF]/70 ring-1 ring-[#007C76]'
                          : 'border-[#D9E3E9] bg-white hover:border-[#9CB2C1]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 rounded-full bg-[#007C76] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-[14px] font-semibold text-[#14283C]">{node.title}</span>
                      </div>
                      <p className="mt-1 pl-4 text-[12px] text-[#526779]">{node.subtitle}</p>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          ) : (
            <ol className="space-y-2" aria-label="Accessible keyboard workflow step list">
              {nodes.map((node, idx) => {
                const isSelected = selectedNode?.key === node.key;
                return (
                  <li
                    key={node.key}
                    className={`rounded-lg border p-3 flex items-center justify-between gap-2 ${
                      isSelected ? 'border-[#007C76] bg-[#DBF4EF]/50' : 'border-[#D9E3E9] bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedNodeKey(node.key)}
                      className="text-left flex-1 cursor-pointer"
                    >
                      <span className="text-[12px] font-mono text-[#526779] mr-2">#{idx + 1}</span>
                      <span className="text-[14px] font-semibold text-[#14283C]">{node.title}</span>
                      <span className="block text-[12px] text-[#526779] mt-0.5">
                        {node.kind} · {node.subtitle}
                      </span>
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move ${node.title} up`}
                        disabled={idx === 0 || isPublished || !canWrite}
                        onClick={() => handleMoveStep(idx, -1)}
                        className="rounded border border-[#D9E3E9] p-1.5 text-[#526779] hover:bg-[#F4F7FA] disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${node.title} down`}
                        disabled={idx === nodes.length - 1 || isPublished || !canWrite}
                        onClick={() => handleMoveStep(idx, 1)}
                        className="rounded border border-[#D9E3E9] p-1.5 text-[#526779] hover:bg-[#F4F7FA] disabled:opacity-40 cursor-pointer"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>

        {/* Right: Step properties & Validation status (Frame M10) */}
        <Card padding="md" className="lg:col-span-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Step properties</h2>
            {selectedNode && (
              <StatusBadge tone="info" label={selectedNode.kind} />
            )}
          </div>

          {selectedNode ? (
            <div className="space-y-3.5">
              <Input
                label="Node name"
                value={selectedNode.title}
                disabled={isPublished || !canWrite}
                onChange={(e) => handleUpdateSelected({ title: e.target.value })}
              />

              <Select
                label="Approved site"
                value={selectedNode.site_id ?? defaultSite?.id ?? ''}
                disabled={isPublished || !canWrite}
                onChange={(e) => {
                  const chosen = enabledSites.find((s) => s.id === e.target.value);
                  handleUpdateSelected({
                    site_id: chosen?.id ?? null,
                    site_origin: chosen?.origin ?? selectedNode.site_origin,
                    subtitle:
                      selectedNode.kind === 'navigate' && chosen
                        ? chosen.origin
                        : selectedNode.subtitle,
                  });
                }}
                options={
                  enabledSites.length > 0
                    ? enabledSites.map((s) => ({
                        value: s.id,
                        label: `${s.label} (${s.origin})`,
                      }))
                    : isPreviewMode
                      ? [{ value: '', label: 'crm.example.test (Preview)' }]
                      : [{ value: '', label: 'No approved site origins configured' }]
                }
              />

              {selectedNode.kind === 'extract' && (
                <Input
                  label="Max items"
                  type="number"
                  min={1}
                  max={1000}
                  value={selectedNode.max_items ?? 500}
                  disabled={isPublished || !canWrite}
                  onChange={(e) =>
                    handleUpdateSelected({ max_items: Number(e.target.value) || 1 })
                  }
                />
              )}

              {selectedNode.kind === 'branch' && (
                <Input
                  label="Typed condition"
                  value={selectedNode.condition_expr ?? ''}
                  disabled={isPublished || !canWrite}
                  onChange={(e) =>
                    handleUpdateSelected({
                      condition_expr: e.target.value,
                      subtitle: e.target.value || 'Typed condition',
                    })
                  }
                />
              )}

              {selectedNode.kind === 'wait' && (
                <Input
                  label="Bounded delay (seconds)"
                  type="number"
                  min={1}
                  max={300}
                  value={selectedNode.wait_seconds ?? 10}
                  disabled={isPublished || !canWrite}
                  onChange={(e) =>
                    handleUpdateSelected({
                      wait_seconds: Number(e.target.value) || 1,
                      subtitle: `Bounded ${Number(e.target.value) || 1}s delay`,
                    })
                  }
                />
              )}

              <Input
                label="Fields"
                value={selectedNode.fields.join(', ')}
                disabled={isPublished || !canWrite}
                onChange={(e) => {
                  const list = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  handleUpdateSelected({
                    fields: list,
                    subtitle:
                      selectedNode.kind === 'extract'
                        ? list.join(', ') || 'No fields selected'
                        : selectedNode.subtitle,
                  });
                }}
              />

              <Select
                label="Risk classification"
                value={selectedNode.risk}
                disabled={isPublished || !canWrite}
                onChange={(e) => handleUpdateSelected({ risk: e.target.value as RiskLevel })}
                options={[
                  { value: 'read', label: 'Read' },
                  { value: 'reversible_write', label: 'Reversible write' },
                  { value: 'sensitive_write', label: 'Sensitive write (approval required)' },
                ]}
              />

              {effectiveValidation && (
                <div
                  className={`rounded-lg border p-3 text-[13px] ${
                    effectiveValidation.valid
                      ? 'border-[#B6E2CD] bg-[#E2F5EA]/70 text-[#166B47]'
                      : 'border-[#F2B8BE] bg-[#FDE9EA] text-[#A32C39]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    {effectiveValidation.valid ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{effectiveValidation.valid ? 'Validated' : 'Validation issues'}</span>
                  </div>
                  {effectiveValidation.valid ? (
                    <p className="mt-1 text-[12px]">Bounded DAG; no arbitrary scripts.</p>
                  ) : (
                    <ul className="mt-1 list-disc pl-4 text-[12px] space-y-0.5">
                      {effectiveValidation.issues.map((iss, idx) => (
                        <li key={idx}>{iss.message}</li>
                      ))}
                    </ul>
                  )}
                  {effectiveValidation.warnings.length > 0 && (
                    <p className="mt-1.5 text-[12px] text-[#895213]">
                      Note: {effectiveValidation.warnings.join(' ')}
                    </p>
                  )}
                </div>
              )}

              <Button
                variant="danger"
                className="w-full"
                disabled={isPublished || !canWrite}
                onClick={handleRemoveSelected}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Remove step
              </Button>
            </div>
          ) : (
            <p className="text-[13px] text-[#526779]">Select a step on the canvas to inspect or edit properties.</p>
          )}

          {activeVersion && (
            <div className="space-y-3 pt-3 border-t border-[#E6EEF2]">
              <h3 className="text-[14px] font-semibold text-[#14283C]">Workflow schema</h3>
              <Input
                label="Input parameters (comma-separated)"
                value={inputFields.join(', ')}
                disabled={isPublished || !canWrite}
                placeholder="e.g. status_filter, region"
                onChange={(e) => {
                  const list = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  setValidationResult(null);
                  setDraftInputsByVersion((prev) => ({ ...prev, [activeVersion.id]: list }));
                }}
              />
              <Input
                label="Output fields (comma-separated)"
                value={outputFields.join(', ')}
                disabled={isPublished || !canWrite}
                placeholder="e.g. enquiry_id, customer, status"
                onChange={(e) => {
                  const list = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  setValidationResult(null);
                  setDraftOutputsByVersion((prev) => ({ ...prev, [activeVersion.id]: list }));
                }}
              />
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={publishConfirmOpen}
        onClose={() => setPublishConfirmOpen(false)}
        onConfirm={() => void handlePublish()}
        title="Publish immutable workflow version?"
        description="Publishing locks this validated DAG version with a SHA-256 digest for schedules and digital employees. Publishing does not execute the workflow."
        confirmLabel="Publish version"
        loading={busy}
      />
    </div>
  );
};
