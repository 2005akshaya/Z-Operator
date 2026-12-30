import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, CheckCircle2, ExternalLink, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { generateIdempotencyKey, type ChangeReceipt, type Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmationDialog, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function ChangeStatusChip({ status }: { status: ChangeReceipt['status'] }) {
  if (status === 'conflict') {
    return <StatusChip tone="danger" label="Conflict detected" />;
  }
  if (status === 'eligible') {
    return <StatusChip tone="success" label="Eligible" />;
  }
  if (status === 'recovered') {
    return <StatusChip tone="primary" label="Recovered" />;
  }
  if (status === 'rejected') {
    return <StatusChip tone="neutral" label="Rejected" />;
  }
  return <StatusChip tone="neutral" label="Unsupported" />;
}

/**
 * E02 — Changes & Guarded Compensating Recovery (Frame M19 · Features F26, F25, F08)
 */
export const GuardedRecoveryPage: React.FC = () => {
  const { id: routeRecoveryId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedChangeId, setSelectedChangeId] = useState<string | null>(null);
  const [creatingPreview, setCreatingPreview] = useState(false);
  const [reviewed, setReviewed] = useState<{ id: string; revision: string; digest?: string } | null>(null);
  const [executing, setExecuting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [mutationProblem, setMutationProblem] = useState<Problem | null>(null);

  const canRequestRecovery = hasCapability(capabilities, 'recovery.request');

  const changesQuery = useQuery({
    queryKey: ['changes', activeWorkspaceId],
    queryFn: () => apiClient.listChanges(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const changes = useMemo(() => changesQuery.data?.items ?? [], [changesQuery.data]);

  const selectedReceipt = useMemo(() => {
    if (changes.length === 0) return null;
    if (selectedChangeId) {
      return changes.find((c) => c.id === selectedChangeId) ?? changes[0];
    }
    if (routeRecoveryId) {
      return changes.find((c) => c.recovery_id === routeRecoveryId) ?? changes[0];
    }
    return changes[0];
  }, [changes, selectedChangeId, routeRecoveryId]);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const recoveryIdToLoad = previewId ?? (selectedChangeId ? null : routeRecoveryId) ?? selectedReceipt?.recovery_id ?? null;

  const recoveryQuery = useQuery({
    queryKey: ['recovery', activeWorkspaceId, recoveryIdToLoad],
    queryFn: () => apiClient.getRecovery(activeWorkspaceId!, recoveryIdToLoad!),
    enabled: Boolean(activeWorkspaceId && recoveryIdToLoad),
  });

  const activeChange = routeRecoveryId && !selectedChangeId && recoveryQuery.data
    ? changes.find((change) => change.id === recoveryQuery.data.change_id) ?? null
    : selectedReceipt;
  const activeRecovery = recoveryQuery.data?.change_id === activeChange?.id ? (recoveryQuery.data ?? null) : null;
  const hasConflict = Boolean(activeChange?.conflict_detected || activeRecovery?.conflict_detected);

  const activeProblem = mutationProblem ?? (isApiError(changesQuery.error) ? changesQuery.error.problem :
    isApiError(recoveryQuery.error) ? recoveryQuery.error.problem : null);

  const handleSelectChange = (change: ChangeReceipt) => {
    if (routeRecoveryId && change.id !== activeChange?.id) navigate('/changes', { replace: true });
    if (change.id === activeChange?.id) return;
    setSelectedChangeId(change.id);
    setPreviewId(null);
    setReviewed(null);
    setMutationProblem(null);
  };

  const handleCreatePreview = async () => {
    if (!activeWorkspaceId || !activeChange) return;
    setCreatingPreview(true);
    setMutationProblem(null);
    try {
      const preview = await apiClient.createRecovery(activeWorkspaceId, activeChange.id, {
        idempotencyKey: generateIdempotencyKey(),
      });
      setPreviewId(preview.id);
      queryClient.setQueryData(['recovery', activeWorkspaceId, preview.id], preview);
      navigate(`/recoveries/${preview.id}`, { replace: true });
      await queryClient.invalidateQueries({ queryKey: ['changes', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: `Recovery preview prepared for ${activeChange.code}`,
        description: preview.conflict_detected
          ? 'External changes detected. Automatic recovery is blocked.'
          : 'Inspect current values before dispatching a compensating run.',
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setCreatingPreview(false);
    }
  };

  const handleExecuteCompensation = async () => {
    if (!activeWorkspaceId || !activeChange) return;
    setExecuting(true);
    setMutationProblem(null);
    try {
      const recoveryToRun = activeRecovery;
      if (
        !reviewed ||
        reviewed.id !== recoveryToRun?.id ||
        reviewed.digest !== recoveryToRun.digest ||
        reviewed.revision !== recoveryToRun.revision ||
        !canExecuteCompensation
      )
        return;
      if (!recoveryToRun || recoveryToRun.change_id !== activeChange.id || recoveryToRun.status !== 'preview') return;
      await apiClient.executeRecovery(activeWorkspaceId, recoveryToRun.id, {
        ifMatch: recoveryToRun.revision,
        reviewedDigest: reviewed.digest,
        idempotencyKey: generateIdempotencyKey(),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['changes', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['recovery', activeWorkspaceId, recoveryToRun.id] }),
      ]);
      setReviewed(null);
      pushToast({
        tone: 'success',
        title: `Compensating run launched for ${activeChange.code}`,
        description: `Original run ${activeChange.run_code} history remains intact.`,
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
      setReviewed(null);
    } finally {
      setExecuting(false);
    }
  };

  const handleRejectRecovery = async () => {
    if (!activeWorkspaceId || !activeChange || !activeRecovery) return;
    setRejecting(true);
    setMutationProblem(null);
    try {
      await apiClient.rejectRecovery(
        activeWorkspaceId,
        activeRecovery.id,
        { reason: 'Rejected after reviewing external change conflict.' },
        {
          ifMatch: activeRecovery.revision,
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['changes', activeWorkspaceId] }),
        queryClient.invalidateQueries({ queryKey: ['recovery', activeWorkspaceId, activeRecovery.id] }),
      ]);
      pushToast({
        tone: 'info',
        title: `Rejected recovery for ${activeChange.code}`,
        description: 'No compensating run was dispatched.',
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setRejecting(false);
    }
  };

  if (changesQuery.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading change receipts">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="h-96 lg:col-span-5" />
          <SkeletonBlock className="h-96 lg:col-span-7" />
        </div>
      </div>
    );
  }

  const canExecuteCompensation = Boolean(
    activeChange &&
      canRequestRecovery &&
      activeChange.reversible &&
      !activeChange.conflict_detected &&
      activeRecovery?.status === 'preview' &&
      !activeRecovery.conflict_detected &&
      activeChange.status === 'eligible',
  );

  const disabledExecuteReason = !canRequestRecovery
    ? 'Operator capability (recovery.request) is required to execute compensating recovery.'
    : !activeChange?.reversible
      ? 'This external action is irreversible and cannot be undone automatically.'
      : hasConflict
        ? 'External conflict detected; automatic overwrite is prohibited.'
        : activeChange.status === 'recovered'
          ? 'Compensating recovery run has already been dispatched.'
          : activeChange.status === 'rejected'
            ? 'Recovery was rejected.'
            : undefined;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Changes & recovery"
        subtitle="Inspect verified change receipts and preview supported compensating actions."
        meta={<SyntheticDataNotice label="Synthetic change receipts" />}
        actions={
          <Button
            variant="secondary"
            leftIcon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => navigate('/exceptions')}
          >
            Exception inbox
          </Button>
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setMutationProblem(null);
            void changesQuery.refetch();
          }}
        />
      )}

      {!activeProblem && changes.length === 0 ? (
        <EmptyState
          icon={<RotateCcw className="h-5 w-5" />}
          title="No verified change receipts"
          description="Write actions applied by reviewed runs produce immutable change receipts here for guarded compensating undo."
          action={
            <Button variant="secondary" onClick={() => navigate('/history')}>
              View run history
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Change receipts selector */}
          <Card padding="md" className="lg:col-span-5 space-y-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#14283C]">Change receipts</h2>
              <p className="text-[12px] text-[#526779] mt-0.5 tabular-nums">{changes.length} recorded write receipts</p>
            </div>

            <div className="space-y-2.5">
              {changes.map((chg) => {
                const selected = activeChange?.id === chg.id;
                return (
                  <button
                    key={chg.id}
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => handleSelectChange(chg)}
                    className={`w-full text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer ${
                      selected ? 'border-[#007C76] bg-[#DBF4EF]/55' : 'border-[#E1EAF0] bg-white hover:border-[#B5C6D0]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14px] font-semibold text-[#14283C]">{chg.title}</span>
                      <span className="font-mono text-[12px] text-[#526779]">{chg.code}</span>
                    </div>
                    <p className="text-[12px] text-[#526779] mt-0.5">
                      Run {chg.run_code} · {chg.origin}
                    </p>
                    <div className="mt-2">
                      <ChangeStatusChip status={chg.id === activeChange?.id && hasConflict ? 'conflict' : chg.status} />
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Right: Supported recovery preview (Frame M19) */}
          <Card padding="lg" className="lg:col-span-7 space-y-5">
            {!activeChange ? (
              <EmptyState
                title="Select a change receipt"
                description="Choose a receipt to inspect current external state and supported inverse fields."
              />
            ) : (
              <>
                <div>
                  <h2 className="text-[16px] font-semibold text-[#14283C]">Supported recovery preview</h2>
                  <p className="text-[13px] text-[#526779] mt-0.5">
                    Selected change receipt {activeChange.code} · {activeChange.title}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <ChangeStatusChip status={hasConflict ? 'conflict' : activeChange.status} />
                    <StatusChip tone="neutral" label={`Run ${activeChange.run_code}`} />
                  </div>
                </div>

                {/* Comparison table (Frame M19) */}
                <div className="overflow-x-auto rounded-[10px] border border-[#E5EDF2]">
                  <table className="w-full min-w-[460px] text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                        <th className="py-2.5 px-3">Record</th>
                        <th className="py-2.5 px-3">Earlier value</th>
                        <th className="py-2.5 px-3">Current value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EDF2F6] text-[#14283C]">
                      {(activeRecovery?.rows ?? activeChange.rows).map((row) => (
                        <tr key={`${row.record}-${row.field}`}>
                          <td className="py-3 px-3 font-semibold font-mono text-[13px]">{row.record}</td>
                          <td className="py-3 px-3">{row.earlier_value}</td>
                          <td className="py-3 px-3">
                            <span
                              className={
                                row.conflict
                                  ? 'inline-flex items-center gap-1.5 font-semibold text-[#A32C39]'
                                  : 'text-[#14283C]'
                              }
                            >
                              {row.conflict && <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                              <span>{row.current_value}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <h3 className="text-[15px] font-semibold text-[#14283C]">Proposed inverse</h3>
                  <p className="text-[13px] leading-[21px] text-[#526779] mt-1">
                    {activeRecovery?.proposed_inverse ?? activeChange.proposed_inverse}
                  </p>
                </div>

                {hasConflict && (
                  <Banner
                    tone="danger"
                    title="Automatic recovery blocked"
                    description={
                      activeRecovery?.conflict_reason ?? activeChange.conflict_reason ??
                      'One record changed externally. Review and revalidate; no overwrite.'
                    }
                  />
                )}

                {!activeChange.reversible && (
                  <Banner
                    tone="warning"
                    title="Compensating recovery unsupported"
                    description={
                      activeChange.conflict_reason ??
                      'This external effect is irreversible and cannot be automatically compensated.'
                    }
                  />
                )}

                {activeChange.status === 'recovered' && activeChange.recovery_run_id && (
                  <Banner
                    tone="success"
                    title="Compensating run authorized"
                    description={`A new recovery run was created for ${activeChange.code} while preserving Run ${activeChange.run_code}.`}
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        rightIcon={<ExternalLink className="h-3.5 w-3.5" />}
                        onClick={() => navigate(`/runs/${activeChange.recovery_run_id}`)}
                      >
                        Open compensating run
                      </Button>
                    }
                  />
                )}

                {activeChange.status === 'rejected' && (
                  <Banner
                    tone="info"
                    title="Recovery rejected"
                    description="No compensating write was dispatched. Original receipt and evidence remain archived."
                  />
                )}

                <div className="space-y-2.5 pt-1">
                  {activeChange.reversible && !recoveryIdToLoad && activeChange.status === 'eligible' && (
                    <Button
                      variant="secondary"
                      fullWidth
                      loading={creatingPreview}
                      disabled={!canRequestRecovery}
                      onClick={() => void handleCreatePreview()}
                    >
                      Create recovery preview
                    </Button>
                  )}

                  <Button
                    variant={canExecuteCompensation ? 'primary' : 'secondary'}
                    fullWidth
                    leftIcon={<RotateCcw className="h-4 w-4" />}
                    disabled={!canExecuteCompensation}
                    disabledReason={disabledExecuteReason}
                    onClick={() => setReviewed(activeRecovery)}
                  >
                    Execute compensation
                  </Button>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <Button
                      variant="secondary"
                      fullWidth
                      leftIcon={<ShieldCheck className="h-4 w-4" />}
                      onClick={() => navigate(`/runs/${activeChange.run_id}/verification`)}
                    >
                      View original evidence
                    </Button>
                    {activeChange.reversible &&
                      activeRecovery &&
                      activeChange.status !== 'recovered' &&
                      activeChange.status !== 'rejected' && (
                        <Button
                          variant="danger-outline"
                          fullWidth
                          leftIcon={<XCircle className="h-4 w-4" />}
                          loading={rejecting}
                          disabled={!canRequestRecovery}
                          disabledReason="Operator capability (recovery.request) is required."
                          onClick={() => void handleRejectRecovery()}
                        >
                          Reject recovery
                        </Button>
                      )}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[12px] text-[#526779] pt-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#007C76] shrink-0" aria-hidden="true" />
                  <span>Recovery creates a new authorized run and leaves the original history intact.</span>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      <ConfirmationDialog
        open={Boolean(
          reviewed &&
            activeRecovery &&
            reviewed.id === activeRecovery.id &&
            reviewed.revision === activeRecovery.revision &&
            reviewed.digest === activeRecovery.digest &&
            canExecuteCompensation,
        )}
        onClose={() => setReviewed(null)}
        onConfirm={() => void handleExecuteCompensation()}
        title={`Execute compensating recovery for ${activeChange?.code ?? ''}?`}
        description="Z-Operator will revalidate that each current value still matches the verified after-state, then launch a new authorized compensating run. The original run history remains untouched."
        confirmLabel="Launch compensating run"
        tone="primary"
        loading={executing}
      />
    </div>
  );
};
