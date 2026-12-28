import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  GitBranch,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { hasCapability } from '../../shared/security/rbac';
import type { CorrectionRecord } from '../../shared/types/contracts';
import {
  formatQuotedEtag,
  formatTimestamp,
  generateIdempotencyKey,
} from '../../shared/types/contracts';
import { ApiError } from '../../shared/api/client';
import { Button } from '../../shared/ui/Button';
import { Input, Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import {
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const CORRECTION_TONE: Record<CorrectionRecord['status'], 'warning' | 'success' | 'danger' | 'neutral'> = {
  proposed: 'warning',
  accepted: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

export const CorrectionsPage: React.FC = () => {
  const { id: routeCorrectionId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, queryClient } = useApp();
  const { pushToast } = useToast();

  const canCreateCorrection = hasCapability(capabilities, 'correction.create');
  const canManageSkills = hasCapability(capabilities, 'skill.manage');
  const canUpdateCorrection = canCreateCorrection || canManageSkills;

  // Frame M20 composer defaults
  const [selectedRunId, setSelectedRunId] = useState('');
  const [incorrectMapping, setIncorrectMapping] = useState('invoice_date ← received_date');
  const [correctMapping, setCorrectMapping] = useState('invoice_date ← issue_date');
  const [persistence, setPersistence] = useState<'reusable_rule' | 'one_time_fix'>('reusable_rule');
  const [scopeLabel, setScopeLabel] = useState('Invoice site · invoice task only');
  const [siteOrigin, setSiteOrigin] = useState(isPreviewMode ? 'invoices.example.test' : '');
  const [submittingMode, setSubmittingMode] = useState<'reusable_rule' | 'one_time_fix' | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | CorrectionRecord['status']>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [consentBusy, setConsentBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const correctionsQuery = useQuery({
    queryKey: ['corrections', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listCorrections(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const consentsQuery = useQuery({
    queryKey: ['consents', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listConsents(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const runsQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'corrections-picker'],
    queryFn: ({ signal }) => apiClient.listRuns(activeWorkspaceId!, { limit: 15 }, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const skillsQuery = useQuery({
    queryKey: ['skills', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listSkills(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const corrections = useMemo(
    () => correctionsQuery.data?.items ?? [],
    [correctionsQuery.data?.items],
  );
  const runs = useMemo(() => runsQuery.data?.items ?? [], [runsQuery.data?.items]);
  const skills = useMemo(() => skillsQuery.data?.items ?? [], [skillsQuery.data?.items]);

  const learningConsent = useMemo(
    () => (consentsQuery.data ?? []).find((c) => c.kind === 'correction_learning') ?? null,
    [consentsQuery.data],
  );
  const learningEnabled = Boolean(learningConsent?.granted);

  const filteredCorrections = useMemo(() => {
    if (statusFilter === 'all') return corrections;
    return corrections.filter((c) => c.status === statusFilter);
  }, [corrections, statusFilter]);

  const effectiveRunId =
    selectedRunId ||
    runs[0]?.id ||
    (isPreviewMode ? '00000000-0000-4000-8000-000000002408' : '');

  const handleToggleLearningConsent = async (granted: boolean) => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setConsentBusy(true);
    try {
      await apiClient.recordConsent(
        activeWorkspaceId,
        { kind: 'correction_learning', granted },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['consents', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: granted ? 'Scoped rule learning enabled' : 'Scoped rule learning disabled',
        description: granted
          ? 'Reusable corrections may be proposed as draft rules (testing & approval still required).'
          : 'Only one-time fixes are permitted while reusable learning consent is off.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to update learning consent' });
      }
    } finally {
      setConsentBusy(false);
    }
  };

  const handleSubmitCorrection = async (mode: 'reusable_rule' | 'one_time_fix') => {
    if (!activeWorkspaceId) return;
    if (!effectiveRunId) {
      pushToast({ tone: 'warning', title: 'Select an existing workspace run first' });
      return;
    }
    if (!incorrectMapping.trim() || !correctMapping.trim()) {
      pushToast({ tone: 'warning', title: 'Specify both current and corrected field mappings' });
      return;
    }
    setActionProblem(null);
    setSubmittingMode(mode);
    try {
      const created = await apiClient.createCorrection(
        activeWorkspaceId,
        {
          run_id: effectiveRunId,
          incorrect_mapping: incorrectMapping.trim(),
          correct_mapping: correctMapping.trim(),
          persistence: mode,
          scope_label: scopeLabel.trim() || 'Scoped task only',
          site_origin: siteOrigin.trim() || (isPreviewMode ? 'invoices.example.test' : undefined),
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['corrections', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: mode === 'reusable_rule' ? 'Reusable correction proposed' : 'One-time fix recorded',
        description:
          mode === 'reusable_rule'
            ? `Saved for review (${created.scope_label}). Test and approval are required before applying.`
            : 'Applied to this run context only; no reusable skill was modified.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to record correction' });
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleUpdateStatus = async (
    rec: CorrectionRecord,
    status: 'accepted' | 'rejected' | 'withdrawn',
  ) => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setBusyId(rec.id);
    try {
      await apiClient.updateCorrection(
        activeWorkspaceId,
        rec.id,
        { status },
        {
          ifMatch: formatQuotedEtag(rec.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['corrections', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: `Correction ${status}`,
        description: `${rec.correct_mapping} marked as ${status}.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to update correction' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePromoteToSkillDraft = async (rec: CorrectionRecord) => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setBusyId(rec.id);
    try {
      const targetSkill =
        skills.find((s) => s.id === rec.linked_skill_id) ??
        skills.find((s) => s.site_origin === rec.site_origin) ??
        skills[0];

      if (!targetSkill) {
        navigate('/skills');
        return;
      }

      const ver = await apiClient.createSkillVersion(
        activeWorkspaceId,
        targetSkill.id,
        {
          correction_id: rec.id,
          task_kind: 'scoped_correction',
          field_keys: [rec.correct_mapping.split('←')[0]?.trim() || 'mapped_field'],
          rule_summary: `Correction from ${rec.run_code}: replace "${rec.incorrect_mapping}" with "${rec.correct_mapping}" (${rec.scope_label}).`,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['skills', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['skill-versions', activeWorkspaceId, targetSkill.id] }),
      ]);
      pushToast({
        tone: 'success',
        title: `Draft skill v${ver.version} created`,
        description: `Run read-only tests and approve inside "${targetSkill.name}".`,
      });
      navigate(`/skills/${targetSkill.id}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Failed to create draft skill version' });
      }
    } finally {
      setBusyId(null);
    }
  };

  if (correctionsQuery.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Teach by correction"
          subtitle="Make a scoped improvement, not automatic learning."
        />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <SkeletonBlock className="h-96" />
          <SkeletonBlock className="h-96" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teach by correction"
        subtitle="Make a scoped improvement, not automatic learning."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={!effectiveRunId}
              disabledReason="Complete at least one run before inspecting specialist agent subtasks."
              onClick={() => effectiveRunId && navigate(`/runs/${effectiveRunId}/agents`)}
            >
              <GitBranch className="h-4 w-4" aria-hidden="true" />
              <span>Agent subtasks</span>
            </Button>
            <Button variant="secondary" onClick={() => navigate('/skills')}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Skill library</span>
            </Button>
          </div>
        }
      />

      <SyntheticDataNotice />

      {/* Explicit learning consent banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-[12px] border px-4 py-3 ${
          learningEnabled
            ? 'border-[#B4E6DD] bg-[#EAF8F4]'
            : 'border-[#E6C792] bg-[#FEF6E7]'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {learningEnabled ? (
            <ShieldCheck className="h-4 w-4 text-[#18794E] mt-0.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldOff className="h-4 w-4 text-[#895213] mt-0.5 shrink-0" aria-hidden="true" />
          )}
          <div className="text-[12px]">
            <p className={`font-semibold ${learningEnabled ? 'text-[#18794E]' : 'text-[#895213]'}`}>
              {learningEnabled
                ? 'Scoped rule learning consent: enabled'
                : 'Scoped rule learning consent: disabled'}
            </p>
            <p className="text-[#3E5568]">
              {learningConsent?.scope_label ??
                'Scoped deterministic rule proposals only · no foundation-model retraining.'}
            </p>
          </div>
        </div>
        {canCreateCorrection && (
          <Button
            variant="secondary"
            size="sm"
            loading={consentBusy}
            onClick={() => void handleToggleLearningConsent(!learningEnabled)}
          >
            {learningEnabled ? 'Disable reusable learning' : 'Enable reusable learning'}
          </Button>
        )}
      </div>

      {!canCreateCorrection && (
        <Banner
          tone="info"
          title="Reviewer / editor mode"
          description="Your role can review, accept, reject, and promote proposed corrections to draft skill versions. Operator permission is required to propose new run corrections."
        />
      )}

      {correctionsQuery.isError && (
        <InlineProblem
          problem={correctionsQuery.error instanceof ApiError ? correctionsQuery.error.problem : null}
          fallbackMessage="Unable to load correction records."
          onRetry={() => void correctionsQuery.refetch()}
        />
      )}

      {actionProblem && (
        <InlineProblem
          problem={actionProblem.problem}
          onRetry={() => setActionProblem(null)}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-start">
        {/* Left: Frame M20 Teach by Correction Composer */}
        <Card
          title="Teach by correction"
          subtitle="Make a scoped improvement, not automatic learning"
        >
          <div className="space-y-4">
            {/* Red incorrect mapping preview card */}
            <div>
              <label
                htmlFor="incorrect-mapping-input"
                className="block text-[13px] font-semibold text-[#14283C] mb-1.5"
              >
                Incorrect field mapping
              </label>
              <div className="rounded-[10px] border border-[#F5C6CB] bg-[#FDEEEF] p-3">
                <input
                  id="incorrect-mapping-input"
                  type="text"
                  value={incorrectMapping}
                  onChange={(e) => setIncorrectMapping(e.target.value)}
                  disabled={!canCreateCorrection}
                  className="w-full bg-transparent text-[14px] font-semibold text-[#A32C39] focus:outline-none disabled:opacity-75"
                />
                <p className="mt-0.5 text-[12px] text-[#A32C39]/80">Current proposed mapping</p>
              </div>
            </div>

            {/* Green correct mapping preview card */}
            <div>
              <label
                htmlFor="correct-mapping-input"
                className="block text-[13px] font-semibold text-[#14283C] mb-1.5"
              >
                Correct mapping
              </label>
              <div className="rounded-[10px] border border-[#B4E6DD] bg-[#EAF8F2] p-3">
                <input
                  id="correct-mapping-input"
                  type="text"
                  value={correctMapping}
                  onChange={(e) => setCorrectMapping(e.target.value)}
                  disabled={!canCreateCorrection}
                  className="w-full bg-transparent text-[14px] font-semibold text-[#18794E] focus:outline-none disabled:opacity-75"
                />
                <p className="mt-0.5 text-[12px] text-[#18794E]/80">User-proposed semantic field</p>
              </div>
            </div>

            <Select
              label="Source run"
              value={effectiveRunId}
              disabled={!canCreateCorrection || (!isPreviewMode && runs.length === 0)}
              onChange={(e) => setSelectedRunId(e.target.value)}
              options={
                runs.length > 0
                  ? runs.map((r) => ({
                      value: r.id,
                      label: `R-${r.id.slice(-4)} · ${r.task_title}`,
                    }))
                  : isPreviewMode
                    ? [{ value: effectiveRunId, label: 'R-2408 · Pending CRM enquiries' }]
                    : [{ value: '', label: 'No runs recorded in this workspace yet' }]
              }
            />

            <Select
              label="Persistence"
              value={persistence}
              disabled={!canCreateCorrection}
              onChange={(e) =>
                setPersistence(e.target.value as 'reusable_rule' | 'one_time_fix')
              }
              options={[
                { value: 'reusable_rule', label: 'Reusable rule · requires review' },
                { value: 'one_time_fix', label: 'One-time fix only' },
              ]}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Scope"
                value={scopeLabel}
                disabled={!canCreateCorrection}
                onChange={(e) => setScopeLabel(e.target.value)}
              />
              <Input
                label="Site origin"
                value={siteOrigin}
                disabled={!canCreateCorrection}
                onChange={(e) => setSiteOrigin(e.target.value)}
              />
            </div>

            <div className="space-y-2.5 pt-1">
              <Button
                variant="primary"
                className="w-full"
                disabled={!canCreateCorrection}
                loading={submittingMode === 'reusable_rule'}
                onClick={() => void handleSubmitCorrection('reusable_rule')}
              >
                Propose correction
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                disabled={!canCreateCorrection}
                loading={submittingMode === 'one_time_fix'}
                onClick={() => void handleSubmitCorrection('one_time_fix')}
              >
                One-time fix only
              </Button>
            </div>

            <p className="text-[12px] text-[#526779]">
              Test and approval required before applying a reusable skill.
            </p>
          </div>
        </Card>

        {/* Right: Correction History & Review Queue */}
        <Card
          title="Scoped corrections queue"
          subtitle="Explicit review before any correction becomes a tested deterministic skill version."
        >
          <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter corrections by status">
            {(['all', 'proposed', 'accepted', 'rejected', 'withdrawn'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1.5 text-[12px] font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#007C76] text-white'
                    : 'bg-[#F0F4F8] text-[#3E5568] hover:bg-[#E2EBF2]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {filteredCorrections.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-6 w-6" />}
              title="No corrections in this view"
              description="Propose a scoped field mapping improvement on the left to begin review."
            />
          ) : (
            <div className="space-y-3.5">
              {filteredCorrections.map((rec) => {
                const isHighlighted = routeCorrectionId === rec.id;
                const isBusy = busyId === rec.id;
                return (
                  <div
                    key={rec.id}
                    className={`rounded-[12px] border p-4 space-y-3 ${
                      isHighlighted
                        ? 'border-[#007C76] bg-[#F4FBF9]'
                        : 'border-[#D9E3E9] bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={CORRECTION_TONE[rec.status]} label={rec.status} />
                        <span className="rounded bg-[#F0F4F8] px-2 py-0.5 text-[11px] font-medium text-[#3E5568]">
                          {rec.persistence === 'reusable_rule'
                            ? 'Reusable rule · review required'
                            : 'One-time fix'}
                        </span>
                        <span className="font-mono text-[11px] text-[#526779]">{rec.run_code}</span>
                      </div>
                      <span className="text-[11px] text-[#526779] tabular-nums">
                        {formatTimestamp(rec.created_at)}
                      </span>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2 text-[12px]">
                      <div className="rounded-lg bg-[#FDEEEF] px-3 py-2 text-[#A32C39]">
                        <span className="block text-[10px] uppercase tracking-wide opacity-80">
                          Replaced
                        </span>
                        <span className="font-semibold">{rec.incorrect_mapping}</span>
                      </div>
                      <div className="rounded-lg bg-[#EAF8F2] px-3 py-2 text-[#18794E]">
                        <span className="block text-[10px] uppercase tracking-wide opacity-80">
                          Corrected
                        </span>
                        <span className="font-semibold">{rec.correct_mapping}</span>
                      </div>
                    </div>

                    <p className="text-[12px] text-[#526779]">
                      Scope: <strong className="text-[#14283C]">{rec.scope_label}</strong> ·{' '}
                      <span className="font-mono">{rec.site_origin}</span>
                    </p>

                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#EDF2F6]">
                      {canUpdateCorrection && rec.status === 'proposed' && (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            loading={isBusy}
                            onClick={() => void handleUpdateStatus(rec, 'accepted')}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Accept</span>
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            loading={isBusy}
                            onClick={() => void handleUpdateStatus(rec, 'rejected')}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Reject</span>
                          </Button>
                        </>
                      )}

                      {canUpdateCorrection &&
                        (rec.status === 'proposed' || rec.status === 'accepted') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={isBusy}
                            onClick={() => void handleUpdateStatus(rec, 'withdrawn')}
                          >
                            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Withdraw</span>
                          </Button>
                        )}

                      {canManageSkills &&
                        rec.persistence === 'reusable_rule' &&
                        rec.status === 'accepted' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={isBusy}
                            onClick={() => void handlePromoteToSkillDraft(rec)}
                          >
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Create draft skill version</span>
                          </Button>
                        )}

                      {rec.linked_skill_id && (
                        <Link
                          to={`/skills/${rec.linked_skill_id}`}
                          className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-[#007C76] hover:underline"
                        >
                          <span>Inspect skill</span>
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
