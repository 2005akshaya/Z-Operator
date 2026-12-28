import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Archive,
  Ban,
  Bot,
  CheckCircle2,
  FlaskConical,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { hasCapability } from '../../shared/security/rbac';
import type { Skill, SkillVersion } from '../../shared/types/contracts';
import {
  formatQuotedEtag,
  formatTimestamp,
  generateIdempotencyKey,
} from '../../shared/types/contracts';
import { ApiError } from '../../shared/api/client';
import { Button } from '../../shared/ui/Button';
import { Input, Select, Textarea } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import {
  Card,
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const SKILL_STATUS_TONE: Record<Skill['status'], 'success' | 'warning' | 'neutral'> = {
  approved: 'success',
  draft: 'warning',
  disabled: 'neutral',
  archived: 'neutral',
};

const TEST_STATUS_TONE: Record<SkillVersion['test_status'], 'success' | 'danger' | 'neutral'> = {
  passed: 'success',
  failed: 'danger',
  untested: 'neutral',
};

export const SkillsPage: React.FC = () => {
  const { id: routeSkillId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient, isPreviewMode } = useApp();
  const { pushToast } = useToast();

  const canManageSkills = hasCapability(capabilities, 'skill.manage');

  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'draft' | 'inactive'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(routeSkillId ?? null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);
  const [busyVersionId, setBusyVersionId] = useState<string | null>(null);

  // Create skill modal
  const [createSkillOpen, setCreateSkillOpen] = useState(false);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillSubtitle, setNewSkillSubtitle] = useState('');
  const [newSkillSiteId, setNewSkillSiteId] = useState('');
  const [creatingSkill, setCreatingSkill] = useState(false);

  // Create version modal
  const [newVersionOpen, setNewVersionOpen] = useState(false);
  const [versionTaskKind, setVersionTaskKind] = useState('crm_enquiry_extract');
  const [versionFields, setVersionFields] = useState('invoice_date, issue_date');
  const [versionSummary, setVersionSummary] = useState('');
  const [creatingVersion, setCreatingVersion] = useState(false);

  // Disable / archive confirm dialog
  const [skillStatusAction, setSkillStatusAction] = useState<{
    skill: Skill;
    targetStatus: 'disabled' | 'archived';
  } | null>(null);
  const [updatingSkillStatus, setUpdatingSkillStatus] = useState(false);

  const skillsQuery = useQuery({
    queryKey: ['skills', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listSkills(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, {}, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const skills = useMemo(() => skillsQuery.data?.items ?? [], [skillsQuery.data?.items]);
  const sites = useMemo(() => sitesQuery.data?.items ?? [], [sitesQuery.data?.items]);

  const filteredSkills = useMemo(() => {
    if (statusFilter === 'all') return skills;
    if (statusFilter === 'inactive') {
      return skills.filter((s) => s.status === 'disabled' || s.status === 'archived');
    }
    return skills.filter((s) => s.status === statusFilter);
  }, [skills, statusFilter]);

  const effectiveSkillId = useMemo(() => {
    if (routeSkillId && skills.some((s) => s.id === routeSkillId)) {
      return routeSkillId;
    }
    if (selectedId && filteredSkills.some((s) => s.id === selectedId)) {
      return selectedId;
    }
    return filteredSkills[0]?.id ?? skills[0]?.id ?? null;
  }, [filteredSkills, routeSkillId, selectedId, skills]);

  const activeSkill = useMemo(
    () => skills.find((s) => s.id === effectiveSkillId) ?? null,
    [skills, effectiveSkillId],
  );

  const versionsQuery = useQuery({
    queryKey: ['skill-versions', activeWorkspaceId, activeSkill?.id],
    queryFn: ({ signal }) => apiClient.listSkillVersions(activeWorkspaceId!, activeSkill!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && activeSkill?.id),
  });

  const versions = versionsQuery.data ?? [];

  const handleSelectSkill = (skill: Skill) => {
    setSelectedId(skill.id);
    setActionProblem(null);
    navigate(`/skills/${skill.id}`, { replace: true });
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSiteId =
      newSkillSiteId ||
      sites[0]?.id ||
      (isPreviewMode ? '00000000-0000-4000-8000-000000000201' : '');
    if (!activeWorkspaceId || !newSkillName.trim() || !resolvedSiteId) return;
    setActionProblem(null);
    setCreatingSkill(true);
    try {
      const created = await apiClient.createSkill(
        activeWorkspaceId,
        {
          site_id: resolvedSiteId,
          name: newSkillName.trim(),
          subtitle: newSkillSubtitle.trim() || undefined,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['skills', activeWorkspaceId] });
      setCreateSkillOpen(false);
      setNewSkillName('');
      setNewSkillSubtitle('');
      setSelectedId(created.id);
      navigate(`/skills/${created.id}`, { replace: true });
      pushToast({
        tone: 'success',
        title: 'Draft skill created',
        description: 'Run read-only synthetic tests before approving version 1.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Failed to create skill' });
      }
    } finally {
      setCreatingSkill(false);
    }
  };

  const handleCreateVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !activeSkill || !versionSummary.trim()) return;
    setActionProblem(null);
    setCreatingVersion(true);
    try {
      const fields = versionFields
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean);
      await apiClient.createSkillVersion(
        activeWorkspaceId,
        activeSkill.id,
        {
          task_kind: versionTaskKind.trim() || 'scoped_extraction',
          field_keys: fields.length > 0 ? fields : ['status'],
          rule_summary: versionSummary.trim(),
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['skill-versions', activeWorkspaceId, activeSkill.id] }),
        queryClient.invalidateQueries({ queryKey: ['skills', activeWorkspaceId] }),
      ]);
      setNewVersionOpen(false);
      setVersionSummary('');
      pushToast({
        tone: 'success',
        title: 'New draft skill version created',
        description: 'Run read-only synthetic tests before requesting approval.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Failed to create skill version' });
      }
    } finally {
      setCreatingVersion(false);
    }
  };

  const handleRunTest = async (ver: SkillVersion) => {
    if (!activeWorkspaceId || !activeSkill) return;
    setActionProblem(null);
    setBusyVersionId(ver.id);
    try {
      const tested = await apiClient.testSkillVersion(activeWorkspaceId, activeSkill.id, ver.id, {
        ifMatch: formatQuotedEtag(ver.revision),
        idempotencyKey: generateIdempotencyKey(),
      });
      await queryClient.invalidateQueries({
        queryKey: ['skill-versions', activeWorkspaceId, activeSkill.id],
      });
      pushToast({
        tone: 'success',
        title: `Read-only tests passed (${tested.test_cases_passed}/${tested.test_cases_total})`,
        description: `Version v${tested.version} is now eligible for explicit digest-verified approval.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Test execution failed' });
      }
    } finally {
      setBusyVersionId(null);
    }
  };

  const handleApproveVersion = async (ver: SkillVersion) => {
    if (!activeWorkspaceId || !activeSkill) return;
    setActionProblem(null);
    setBusyVersionId(ver.id);
    try {
      const approved = await apiClient.approveSkillVersion(
        activeWorkspaceId,
        activeSkill.id,
        ver.id,
        { digest: ver.digest },
        {
          ifMatch: formatQuotedEtag(ver.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['skill-versions', activeWorkspaceId, activeSkill.id] }),
        queryClient.invalidateQueries({ queryKey: ['skills', activeWorkspaceId] }),
      ]);
      pushToast({
        tone: 'success',
        title: `Skill version v${approved.version} approved`,
        description: `Digest verified and approved for ${approved.site_origin}.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Approval failed' });
      }
    } finally {
      setBusyVersionId(null);
    }
  };

  const handleConfirmSkillStatus = async () => {
    if (!activeWorkspaceId || !skillStatusAction) return;
    setActionProblem(null);
    setUpdatingSkillStatus(true);
    try {
      await apiClient.updateSkill(
        activeWorkspaceId,
        skillStatusAction.skill.id,
        { status: skillStatusAction.targetStatus },
        {
          ifMatch: formatQuotedEtag(skillStatusAction.skill.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['skills', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title:
          skillStatusAction.targetStatus === 'disabled' ? 'Skill disabled' : 'Skill archived',
        description: `${skillStatusAction.skill.name} will not be applied to new runs.`,
      });
      setSkillStatusAction(null);
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Failed to update skill status' });
      }
    } finally {
      setUpdatingSkillStatus(false);
    }
  };

  if (skillsQuery.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Skill library & versions"
          subtitle="Versioned deterministic rules · no foundation-model retraining."
        />
        <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
          <SkeletonBlock className="h-96" />
          <SkeletonBlock className="h-96" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Skill library & versions"
        subtitle="Versioned deterministic rules · no foundation-model retraining."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => navigate('/employees')}>
              <Bot className="h-4 w-4" aria-hidden="true" />
              <span>Digital employees</span>
            </Button>
            {canManageSkills && (
              <Button
                variant="primary"
                onClick={() => {
                  setActionProblem(null);
                  setNewSkillSiteId(sites[0]?.id ?? '');
                  setCreateSkillOpen(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New skill</span>
              </Button>
            )}
          </div>
        }
      />

      <SyntheticDataNotice />

      <Banner
        tone="info"
        title="Tested-only deterministic rules"
        description="Skills are scoped site/task rules versioned with SHA-256 digests. Only versions that pass read-only synthetic verification tests can be approved; no foundation-model retraining or silent rule activation occurs."
      />

      {!canManageSkills && (
        <Banner
          tone="warning"
          title="Read-only skill inspection"
          description="Workflow editor permission is required to create skill versions, run read-only synthetic tests, approve tested digests, or disable skills."
        />
      )}

      {skillsQuery.isError && (
        <InlineProblem
          problem={skillsQuery.error instanceof ApiError ? skillsQuery.error.problem : null}
          fallbackMessage="Unable to load workspace skills."
          onRetry={() => void skillsQuery.refetch()}
        />
      )}

      {actionProblem && (
        <InlineProblem
          problem={actionProblem.problem}
          onRetry={() => {
            setActionProblem(null);
            void versionsQuery.refetch();
          }}
        />
      )}

      {skills.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Sparkles className="h-6 w-6" />}
            title="No skills registered yet"
            description="Create a scoped deterministic rule or promote a reviewed correction from Teach by Correction."
            action={
              canManageSkills ? (
                <Button variant="primary" onClick={() => setCreateSkillOpen(true)}>
                  New skill
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)] items-start">
          {/* Left: Skill list */}
          <Card title="Workspace skills">
            <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter skills by status">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'approved', label: 'Approved' },
                  { id: 'draft', label: 'Draft' },
                  { id: 'inactive', label: 'Disabled / archived' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-[#007C76] text-white'
                      : 'bg-[#F0F4F8] text-[#3E5568] hover:bg-[#E2EBF2]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredSkills.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-[#526779]">
                No skills match the selected filter.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {filteredSkills.map((skill) => {
                  const selected = skill.id === activeSkill?.id;
                  return (
                    <li key={skill.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectSkill(skill)}
                        className={`w-full rounded-[10px] border p-3.5 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#007C76] bg-[#F4FBF9]'
                            : 'border-[#E5EDF2] bg-white hover:border-[#B5C8D4]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[14px] font-semibold text-[#14283C]">
                            {skill.name}
                          </span>
                          <StatusBadge
                            tone={SKILL_STATUS_TONE[skill.status]}
                            label={skill.status}
                          />
                        </div>
                        <p className="mt-1 text-[12px] text-[#526779]">{skill.subtitle}</p>
                        <p className="mt-1.5 font-mono text-[11px] text-[#526779]">
                          {skill.site_origin}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {/* Right: Selected Skill & Version History */}
          {activeSkill ? (
            <div className="space-y-4">
              <Card
                title={activeSkill.name}
                subtitle={`Origin scope: ${activeSkill.site_origin} · Latest v${activeSkill.latest_version_number}`}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone={SKILL_STATUS_TONE[activeSkill.status]}
                      label={activeSkill.status}
                    />
                    {canManageSkills && activeSkill.status !== 'archived' && (
                      <>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setActionProblem(null);
                            setNewVersionOpen(true);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>New version</span>
                        </Button>
                        {activeSkill.status !== 'disabled' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              setSkillStatusAction({ skill: activeSkill, targetStatus: 'disabled' })
                            }
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Disable</span>
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() =>
                            setSkillStatusAction({ skill: activeSkill, targetStatus: 'archived' })
                          }
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Archive</span>
                        </Button>
                      </>
                    )}
                  </div>
                }
              >
                {versionsQuery.isLoading ? (
                  <SkeletonBlock className="h-44" />
                ) : versions.length === 0 ? (
                  <p className="text-[13px] text-[#526779]">No versions recorded for this skill.</p>
                ) : (
                  <div className="space-y-4">
                    {versions.map((ver) => {
                      const isBusy = busyVersionId === ver.id;
                      const canApproveThis =
                        canManageSkills &&
                        ver.status === 'draft' &&
                        ver.test_status === 'passed';
                      return (
                        <div
                          key={ver.id}
                          className="rounded-[12px] border border-[#D9E3E9] bg-[#FAFBFD] p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[14px] font-semibold text-[#14283C]">
                                Version v{ver.version}
                              </span>
                              <StatusBadge
                                tone={
                                  ver.status === 'approved'
                                    ? 'success'
                                    : ver.status === 'draft'
                                      ? 'warning'
                                      : 'neutral'
                                }
                                label={ver.status}
                              />
                              <StatusBadge
                                tone={TEST_STATUS_TONE[ver.test_status]}
                                label={
                                  ver.test_status === 'passed'
                                    ? `Tests passed (${ver.test_cases_passed}/${ver.test_cases_total})`
                                    : ver.test_status === 'failed'
                                      ? `Tests failed (${ver.test_cases_passed}/${ver.test_cases_total})`
                                      : 'Untested'
                                }
                              />
                            </div>
                            <span className="font-mono text-[11px] text-[#526779]">
                              Digest: {ver.digest.slice(0, 12)}…
                            </span>
                          </div>

                          <p className="text-[13px] text-[#14283C]">{ver.rule_summary}</p>

                          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[#526779]">
                            <span>
                              Task kind: <strong className="font-mono text-[#14283C]">{ver.task_kind}</strong>
                            </span>
                            <span>
                              Fields:{' '}
                              <strong className="font-mono text-[#14283C]">
                                {ver.field_keys.join(', ')}
                              </strong>
                            </span>
                            {ver.approved_by && ver.approved_at && (
                              <span className="inline-flex items-center gap-1 text-[#18794E]">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Approved by {ver.approved_by} ({formatTimestamp(ver.approved_at)})
                              </span>
                            )}
                          </div>

                          {canManageSkills && ver.status === 'draft' && (
                            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#E5EDF2]">
                              <Button
                                variant="secondary"
                                size="sm"
                                loading={isBusy}
                                onClick={() => void handleRunTest(ver)}
                              >
                                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Run read-only tests</span>
                              </Button>

                              <Button
                                variant="primary"
                                size="sm"
                                disabled={!canApproveThis}
                                loading={isBusy}
                                onClick={() => void handleApproveVersion(ver)}
                              >
                                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Approve version</span>
                              </Button>

                              {ver.test_status !== 'passed' && (
                                <span className="text-[12px] text-[#895213]">
                                  Pass read-only tests first to unlock approval.
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <p className="mt-4 rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] px-3.5 py-2.5 text-[12px] text-[#526779]">
                  <strong>Version governance note:</strong> Phase 3 API contracts do not define a
                  server-side version revert endpoint. To supersede an approved skill rule, create,
                  test, and approve a new version or disable the skill above.
                </p>
              </Card>
            </div>
          ) : null}
        </div>
      )}

      {/* New Skill Modal */}
      <Modal
        open={createSkillOpen}
        title="New scoped skill"
        description="Register a versioned deterministic rule bound to one approved site origin."
        onClose={() => setCreateSkillOpen(false)}
      >
        <form onSubmit={handleCreateSkill} noValidate className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <Input
            label="Skill name"
            required
            placeholder="e.g., Invoice currency column mapping"
            value={newSkillName}
            onChange={(e) => setNewSkillName(e.target.value)}
          />
          <Select
            label="Approved site origin"
            value={newSkillSiteId}
            onChange={(e) => setNewSkillSiteId(e.target.value)}
            options={
              sites.length > 0
                ? sites.map((s) => ({ value: s.id, label: s.origin }))
                : isPreviewMode
                  ? [{ value: '00000000-0000-4000-8000-000000000201', label: 'crm.example.test' }]
                  : [{ value: '', label: 'Add an approved site origin first' }]
            }
          />
          <Textarea
            label="Initial rule summary"
            rows={3}
            placeholder="Explain the deterministic selector or semantic mapping behavior."
            value={newSkillSubtitle}
            onChange={(e) => setNewSkillSubtitle(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateSkillOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={creatingSkill}
              disabled={!isPreviewMode && sites.length === 0 && !newSkillSiteId}
            >
              Create draft skill
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Skill Version Modal */}
      <Modal
        open={newVersionOpen}
        title={`New version for ${activeSkill?.name ?? 'skill'}`}
        description="Draft versions must pass read-only synthetic tests before approval."
        onClose={() => setNewVersionOpen(false)}
      >
        <form onSubmit={handleCreateVersion} noValidate className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <Input
            label="Task kind"
            required
            value={versionTaskKind}
            onChange={(e) => setVersionTaskKind(e.target.value)}
          />
          <Input
            label="Affected fields (comma-separated)"
            required
            value={versionFields}
            onChange={(e) => setVersionFields(e.target.value)}
          />
          <Textarea
            label="Deterministic rule summary"
            required
            rows={3}
            placeholder="Describe the exact mapping or guard condition."
            value={versionSummary}
            onChange={(e) => setVersionSummary(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setNewVersionOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={creatingVersion}>
              Create draft version
            </Button>
          </div>
        </form>
      </Modal>

      {/* Disable / Archive Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(skillStatusAction)}
        tone="danger"
        title={
          skillStatusAction?.targetStatus === 'disabled'
            ? `Disable "${skillStatusAction.skill.name}"?`
            : `Archive "${skillStatusAction?.skill.name}"?`
        }
        description="Disabled or archived skills will no longer be offered during task planning or digital employee runs. Existing run evidence stays immutable."
        confirmLabel={skillStatusAction?.targetStatus === 'disabled' ? 'Disable skill' : 'Archive skill'}
        loading={updatingSkillStatus}
        onCancel={() => setSkillStatusAction(null)}
        onConfirm={() => void handleConfirmSkillStatus()}
      />
    </div>
  );
};
