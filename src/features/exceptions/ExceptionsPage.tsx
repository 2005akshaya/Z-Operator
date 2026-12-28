import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  History,
  RefreshCw,
  ShieldAlert,
  SkipForward,
  Wrench,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  generateIdempotencyKey,
  type ExceptionItem,
  type Problem,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function ExceptionCategoryChip({ item }: { item: ExceptionItem }) {
  if (item.status === 'resolved') {
    return <StatusChip tone="success" label="Resolved" />;
  }
  if (item.status === 'skipped') {
    return <StatusChip tone="neutral" label="Skipped" />;
  }
  if (item.status === 'reconciled') {
    return <StatusChip tone="info" label="Reconciled" />;
  }
  if (item.category === 'reconcile') {
    return <StatusChip tone="danger" label="Reconcile" />;
  }
  if (item.category === 'blocked') {
    return <StatusChip tone="warning" label="Blocked" />;
  }
  return <StatusChip tone="warning" label="Correct" />;
}

/**
 * E01 — Exception Inbox & Targeted Item Resolution (Frame M19 · Features F29, F26)
 */
export const ExceptionsPage: React.FC = () => {
  const { id: routeExceptionId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [knownInputChoice, setKnownInputChoice] = useState('');
  const [customInputValue, setCustomInputValue] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mutationProblem, setMutationProblem] = useState<Problem | null>(null);

  const canResolve = hasCapability(capabilities, 'exception.resolve');

  const exceptionsQuery = useQuery({
    queryKey: ['exceptions', activeWorkspaceId],
    queryFn: () => apiClient.listExceptions(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const exceptions = useMemo(() => exceptionsQuery.data?.items ?? [], [exceptionsQuery.data]);

  const filteredExceptions = useMemo(() => {
    if (statusFilter === 'open') {
      return exceptions.filter((e) => e.status === 'open' || e.status === 'reconciled');
    }
    if (statusFilter === 'resolved') {
      return exceptions.filter((e) => e.status === 'resolved' || e.status === 'skipped');
    }
    return exceptions;
  }, [exceptions, statusFilter]);

  const activeException = useMemo(() => {
    const preferred = routeExceptionId ?? selectedId;
    return (
      (preferred ? exceptions.find((e) => e.id === preferred) : null) ??
      filteredExceptions[0] ??
      null
    );
  }, [exceptions, filteredExceptions, routeExceptionId, selectedId]);

  const resolutionsQuery = useQuery({
    queryKey: ['exception-resolutions', activeWorkspaceId, activeException?.id],
    queryFn: () => apiClient.listExceptionResolutions(activeWorkspaceId!, activeException!.id),
    enabled: Boolean(activeWorkspaceId && activeException?.id),
  });

  const resolutions = resolutionsQuery.data ?? [];

  const openCount = useMemo(
    () => exceptions.filter((e) => e.status === 'open' || e.status === 'reconciled').length,
    [exceptions],
  );

  const activeProblem =
    mutationProblem ?? (isApiError(exceptionsQuery.error) ? exceptionsQuery.error.problem : null);

  const handleSelect = (item: ExceptionItem) => {
    setSelectedId(item.id);
    setKnownInputChoice('');
    setCustomInputValue('');
    setResolutionNote('');
    setMutationProblem(null);
    navigate(`/exceptions/${item.id}`);
  };

  const handleResolveAction = async (action: 'reconcile' | 'correct' | 'retry' | 'skip') => {
    if (!activeWorkspaceId || !activeException) return;
    setSubmitting(true);
    setMutationProblem(null);
    try {
      const valueToApply = customInputValue.trim() || knownInputChoice.trim();
      const correctedFields =
        action === 'correct' && activeException.missing_field
          ? { [activeException.missing_field]: valueToApply }
          : undefined;

      const { exception: updated } = await apiClient.resolveException(
        activeWorkspaceId,
        activeException.id,
        {
          action,
          note:
            resolutionNote.trim() ||
            (action === 'reconcile'
              ? 'Verified external CRM state read-only; no duplicate write occurred.'
              : action === 'correct'
                ? `Provided known ${activeException.missing_field ?? 'field'} value.`
                : action === 'retry'
                  ? 'Retried isolated item while preserving successful rows.'
                  : 'Skipped item after operator review.'),
          corrected_fields: correctedFields,
        },
        {
          ifMatch: activeException.revision,
          idempotencyKey: generateIdempotencyKey(),
        },
      );

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['exceptions', activeWorkspaceId] }),
        queryClient.invalidateQueries({
          queryKey: ['exception-resolutions', activeWorkspaceId, activeException.id],
        }),
      ]);

      setKnownInputChoice('');
      setCustomInputValue('');
      setResolutionNote('');

      pushToast({
        tone: 'success',
        title:
          action === 'reconcile'
            ? `Reconciled ${updated.record_label}`
            : action === 'correct'
              ? `Applied known input for ${updated.record_label}`
              : action === 'retry'
                ? `Retried ${updated.record_label}`
                : `Skipped ${updated.record_label}`,
        description:
          updated.preserved_success_count !== null
            ? `${updated.preserved_success_count} verified records remain untouched.`
            : 'Previously verified records remain untouched.',
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setSubmitting(false);
    }
  };

  if (exceptionsQuery.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading exception inbox">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="h-96 lg:col-span-5" />
          <SkeletonBlock className="h-96 lg:col-span-7" />
        </div>
      </div>
    );
  }

  const isUnknownEffect = activeException?.effect_state === 'unknown';
  const isFinalized =
    activeException?.status === 'resolved' || activeException?.status === 'skipped';

  return (
    <div className="space-y-5">
      <PageHeader
        title="Exceptions & recovery"
        subtitle="Resolve individual problems while preserving successful work."
        meta={<SyntheticDataNotice label="Synthetic exception inbox" />}
        actions={
          <Button
            variant="secondary"
            rightIcon={<ArrowRight className="h-4 w-4" />}
            onClick={() => navigate('/changes')}
          >
            Changes &amp; recovery
          </Button>
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setMutationProblem(null);
            void exceptionsQuery.refetch();
          }}
        />
      )}

      {!activeProblem && exceptions.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-5 w-5 text-[#166B47]" />}
          title="No open exceptions"
          description="Isolated item failures or unknown-effect records requiring reconciliation will appear here."
          action={
            <Button variant="secondary" onClick={() => navigate('/changes')}>
              Inspect change receipts
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Exception inbox (Frame M19) */}
          <Card padding="md" className="lg:col-span-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[#14283C]">Exception inbox</h2>
                <p className="text-[12px] text-[#526779] mt-0.5 tabular-nums">
                  {openCount} open{activeException?.run_code ? ` · Run ${activeException.run_code}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] p-0.5 text-[12px]">
                {(['all', 'open', 'resolved'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    className={`rounded-md px-2 py-1 font-medium capitalize transition-colors cursor-pointer ${
                      statusFilter === tab
                        ? 'bg-white text-[#14283C] shadow-xs'
                        : 'text-[#526779] hover:text-[#14283C]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {filteredExceptions.length === 0 ? (
              <EmptyState
                title="No exceptions in this filter"
                description="Switch filters to inspect open or resolved exception items."
              />
            ) : (
              <div className="space-y-2.5">
                {filteredExceptions.map((item) => {
                  const selected = activeException?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={selected ? 'true' : undefined}
                      onClick={() => handleSelect(item)}
                      className={`w-full text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#007C76] bg-[#DBF4EF]/55'
                          : 'border-[#E1EAF0] bg-white hover:border-[#B5C6D0]'
                      }`}
                    >
                      <p className="text-[14px] font-semibold text-[#14283C]">{item.record_label}</p>
                      <p className="text-[12px] text-[#526779] mt-0.5">{item.summary}</p>
                      <div className="mt-2">
                        <ExceptionCategoryChip item={item} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {isUnknownEffect && activeException && (
              <div className="space-y-3 pt-1">
                <Banner
                  tone="danger"
                  title="Unknown effect"
                  description="Retry disabled until external state is reconciled."
                />
                <Button
                  variant="primary"
                  fullWidth
                  loading={submitting}
                  disabled={!canResolve}
                  disabledReason="Operator capability (exception.resolve) is required to request reconciliation."
                  onClick={() => void handleResolveAction('reconcile')}
                >
                  Request reconciliation
                </Button>
              </div>
            )}
          </Card>

          {/* Right: Targeted resolution panel */}
          <Card padding="lg" className="lg:col-span-7 space-y-5">
            {!activeException ? (
              <EmptyState
                title="Select an exception item"
                description="Choose an exception from the inbox to inspect its effect certainty and apply a targeted resolution."
              />
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[18px] font-semibold text-[#14283C]">
                      {activeException.record_label}
                    </h2>
                    <p className="text-[13px] text-[#526779] mt-0.5">
                      Run {activeException.run_code} · {activeException.summary}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ExceptionCategoryChip item={activeException} />
                    <StatusChip
                      tone={
                        activeException.effect_state === 'unknown'
                          ? 'danger'
                          : activeException.effect_state === 'applied'
                            ? 'success'
                            : 'neutral'
                      }
                      label={`Effect: ${activeException.effect_state.replace('_', ' ')}`}
                    />
                  </div>
                </div>

                <div className="rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-4 space-y-2">
                  <p className="text-[13px] leading-[21px] text-[#14283C]">{activeException.detail}</p>
                  <p className="text-[12px] text-[#166B47] font-medium">
                    {activeException.preserved_success_count !== null
                      ? `${activeException.preserved_success_count} verified records in Run ${activeException.run_code} are preserved and will not be re-executed.`
                      : `Verified records in Run ${activeException.run_code} are preserved and will not be re-executed.`}
                  </p>
                </div>

                {isUnknownEffect && (
                  <Banner
                    tone="danger"
                    title="Retry locked — external effect certainty is unknown"
                    description="Do not blindly retry an uncertain side effect. Run reconciliation first to verify whether the target site already recorded the change."
                  />
                )}

                {activeException.status === 'reconciled' && (
                  <Banner
                    tone="info"
                    title="Reconciliation complete — confirmed no external write"
                    description="External state was verified read-only. You may now retry this single item or skip it."
                  />
                )}

                {activeException.missing_field && !isFinalized && (
                  <div className="rounded-[10px] border border-[#D9E3E9] bg-white p-4 space-y-3.5">
                    <div className="flex items-center gap-2">
                      <Wrench className="h-4 w-4 text-[#007C76]" aria-hidden="true" />
                      <h3 className="text-[14px] font-semibold text-[#14283C]">
                        Supply known value for <span className="font-mono">{activeException.missing_field}</span>
                      </h3>
                    </div>
                    <p className="text-[12px] text-[#526779]">
                      Z-Operator never guesses missing required fields. Select an authorized known value or enter a verified identifier.
                    </p>
                    {activeException.known_input_options.length > 0 && (
                      <Select
                        label={`Known ${activeException.missing_field} options`}
                        value={knownInputChoice}
                        onChange={(e) => setKnownInputChoice(e.target.value)}
                        options={[
                          { value: '', label: 'Select verified input…' },
                          ...activeException.known_input_options.map((opt) => ({
                            value: opt,
                            label: opt,
                          })),
                        ]}
                      />
                    )}
                    <TextField
                      label={`Or enter verified ${activeException.missing_field}`}
                      value={customInputValue}
                      onChange={(e) => setCustomInputValue(e.target.value)}
                      placeholder="e.g. SUP-0412"
                    />
                  </div>
                )}

                {!isFinalized && (
                  <TextField
                    label="Resolution audit note (optional)"
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Document why this item was reconciled, corrected, retried, or skipped"
                  />
                )}

                {/* Targeted action bar */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {isUnknownEffect && !isFinalized && (
                    <Button
                      variant="primary"
                      leftIcon={<ShieldAlert className="h-4 w-4" />}
                      loading={submitting}
                      disabled={!canResolve}
                      disabledReason="Operator capability (exception.resolve) is required."
                      onClick={() => void handleResolveAction('reconcile')}
                    >
                      Request reconciliation
                    </Button>
                  )}

                  {activeException.missing_field && !isFinalized && (
                    <Button
                      variant="primary"
                      leftIcon={<Wrench className="h-4 w-4" />}
                      loading={submitting}
                      disabled={!canResolve || (!knownInputChoice && !customInputValue.trim())}
                      disabledReason={
                        !canResolve
                          ? 'Operator capability (exception.resolve) is required.'
                          : 'Select or enter a verified value first.'
                      }
                      onClick={() => void handleResolveAction('correct')}
                    >
                      Apply known input
                    </Button>
                  )}

                  <Button
                    variant={!isUnknownEffect && !activeException.missing_field && !isFinalized ? 'primary' : 'secondary'}
                    leftIcon={<RefreshCw className="h-4 w-4" />}
                    loading={submitting}
                    disabled={!canResolve || isUnknownEffect || !activeException.retry_allowed || isFinalized}
                    disabledReason={
                      isUnknownEffect
                        ? 'Retry disabled until external state is reconciled.'
                        : !canResolve
                          ? 'Operator capability (exception.resolve) is required.'
                          : 'This item is already finalized.'
                    }
                    onClick={() => void handleResolveAction('retry')}
                  >
                    Retry item
                  </Button>

                  <Button
                    variant="secondary"
                    leftIcon={<SkipForward className="h-4 w-4" />}
                    loading={submitting}
                    disabled={!canResolve || isFinalized}
                    disabledReason={
                      !canResolve
                        ? 'Operator capability (exception.resolve) is required.'
                        : 'Item is already finalized.'
                    }
                    onClick={() => void handleResolveAction('skip')}
                  >
                    Skip item
                  </Button>

                  <Button
                    variant="ghost"
                    onClick={() => navigate(`/runs/${activeException.run_id}/verification`)}
                  >
                    View run evidence
                  </Button>
                </div>

                {/* Resolution history */}
                <div className="pt-4 border-t border-[#E8EFF3] space-y-2.5">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-[#526779]" aria-hidden="true" />
                    <h3 className="text-[14px] font-semibold text-[#14283C]">Resolution history</h3>
                  </div>
                  {resolutions.length === 0 ? (
                    <p className="text-[13px] text-[#526779]">
                      No resolution actions recorded yet for {activeException.record_label}.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {resolutions.map((res) => (
                        <li
                          key={res.id}
                          className="rounded-lg border border-[#E5EDF2] bg-[#F8FAFC] p-3 text-[13px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#14283C] capitalize">
                              {res.action} · {res.actor_name}
                            </span>
                            <span className="font-mono text-[11px] text-[#526779]">
                              {res.created_at.slice(11, 19)} UTC
                            </span>
                          </div>
                          <p className="text-[#3E5263] mt-1">{res.note}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="h-4 w-4 text-[#895213] shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="text-[13px] font-semibold text-[#14283C]">
                        Need to undo a verified write?
                      </p>
                      <p className="text-[12px] text-[#526779]">
                        Inspect change receipts (e.g. CH-032) and guarded compensation previews without overwriting external edits.
                      </p>
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => navigate('/changes')}>
                    Open guarded recovery
                  </Button>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
