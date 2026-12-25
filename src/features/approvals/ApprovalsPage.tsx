import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  FileCheck2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  formatTimestamp,
  generateIdempotencyKey,
  type ApprovalRequest,
  type Problem,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, RiskChip, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function formatCountdown(expiresAtIso: string, nowMs: number): { label: string; expired: boolean } {
  const diffSec = Math.floor((new Date(expiresAtIso).getTime() - nowMs) / 1000);
  if (Number.isNaN(diffSec) || diffSec <= 0) {
    return { label: 'Expired', expired: true };
  }
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `Expires in ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    expired: false,
  };
}

export const ApprovalsPage: React.FC = () => {
  const { id: routeApprovalId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { apiClient, activeWorkspaceId, capabilities, previewScenario } = useApp();
  const { pushToast } = useToast();

  const [inboxTab, setInboxTab] = useState<'pending' | 'history'>('pending');
  const [reasonOverrides, setReasonOverrides] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | 'request_revision' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const canDecide = hasCapability(capabilities, 'approval.decide');

  // Tick expiry countdown every second
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const approvalsQuery = useQuery({
    queryKey: ['approvals', activeWorkspaceId, inboxTab, previewScenario],
    enabled: Boolean(activeWorkspaceId),
    queryFn: () => apiClient.listApprovals(activeWorkspaceId!, { status: inboxTab }),
  });

  const detailQuery = useQuery({
    queryKey: ['approval-detail', activeWorkspaceId, routeApprovalId, previewScenario],
    enabled: Boolean(activeWorkspaceId && routeApprovalId),
    queryFn: () => apiClient.getApproval(activeWorkspaceId!, routeApprovalId!),
  });

  const inboxItems = useMemo(() => approvalsQuery.data?.items ?? [], [approvalsQuery.data]);

  const selectedApproval: ApprovalRequest | null = useMemo(() => {
    if (routeApprovalId && detailQuery.data) {
      return detailQuery.data;
    }
    if (routeApprovalId) {
      const fromList = inboxItems.find((a) => a.id === routeApprovalId);
      if (fromList) return fromList;
    }
    return inboxItems[0] ?? null;
  }, [routeApprovalId, detailQuery.data, inboxItems]);

  const reason = selectedApproval
    ? (reasonOverrides[selectedApproval.id] ??
      selectedApproval.decision_reason ??
      'Reviewed affected records and intended status.')
    : '';

  const handleDecision = async (decision: 'approve' | 'reject' | 'request_revision') => {
    if (!activeWorkspaceId || !selectedApproval) return;
    if (!reason.trim()) {
      pushToast({
        tone: 'warning',
        title: 'Decision reason required',
        description: 'Record a brief reason for the audit log before submitting your decision.',
      });
      return;
    }
    setProblem(null);
    setSubmitting(decision);
    try {
      const updated = await apiClient.decideApproval(
        activeWorkspaceId,
        selectedApproval.id,
        {
          decision,
          reason: reason.trim(),
          nonce: selectedApproval.nonce,
          plan_digest: selectedApproval.plan_digest,
        },
        {
          ifMatch: formatQuotedEtag(selectedApproval.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['approvals', activeWorkspaceId] });
      await queryClient.invalidateQueries({ queryKey: ['approval-detail', activeWorkspaceId, selectedApproval.id] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard', activeWorkspaceId] });
      await queryClient.invalidateQueries({ queryKey: ['runs', activeWorkspaceId] });

      const titleMap = {
        approve: `Approved ${updated.code}`,
        reject: `Rejected ${updated.code}`,
        request_revision: `Revision requested for ${updated.code}`,
      };
      pushToast({
        tone: decision === 'approve' ? 'success' : decision === 'reject' ? 'warning' : 'info',
        title: titleMap[decision],
        description: 'Approval records your decision; execution and verification occur separately.',
      });
    } catch (err) {
      if (isApiError(err)) {
        setProblem(err.problem);
      } else {
        pushToast({ tone: 'danger', title: 'Decision failed', description: 'Unable to submit approval decision.' });
      }
    } finally {
      setSubmitting(null);
    }
  };

  if (approvalsQuery.isLoading) {
    return (
      <div className="space-y-5">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-4 h-[440px]" />
          <SkeletonBlock className="lg:col-span-8 h-[440px]" />
        </div>
      </div>
    );
  }

  const err = approvalsQuery.error ?? detailQuery.error;
  if (err) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Human approvals"
          subtitle="Review exactly what will change. Approvals do not grant broad access."
        />
        {isApiError(err) ? (
          <InlineProblem
            problem={err.problem}
            onRetry={() => {
              void approvalsQuery.refetch();
              void detailQuery.refetch();
            }}
          />
        ) : (
          <Banner tone="danger" title="Unable to load approval requests" />
        )}
      </div>
    );
  }

  const selectedCountdown = selectedApproval ? formatCountdown(selectedApproval.expires_at, nowMs) : null;
  const isPending = selectedApproval?.status === 'pending';
  const canSubmitDecision =
    Boolean(selectedApproval) &&
    isPending &&
    canDecide &&
    Boolean(selectedApproval && selectedApproval.digest_matches !== false && selectedApproval.plan_digest) &&
    !selectedCountdown?.expired;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Human approvals"
        subtitle="Review exactly what will change. Approvals do not grant broad access."
        meta={<SyntheticDataNotice />}
      />

      {problem && (
        <InlineProblem
          problem={problem}
          onRetry={() => {
            setProblem(null);
            void approvalsQuery.refetch();
            void detailQuery.refetch();
          }}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Review inbox (AP01) */}
        <Card className="lg:col-span-4 h-fit" padding="md">
          <h2 className="text-[16px] font-semibold text-[#14283C] mb-3">Review inbox</h2>

          <div className="inline-flex rounded-lg bg-[#F0F4F7] p-1 mb-4" role="tablist" aria-label="Approval inbox tabs">
            <button
              type="button"
              role="tab"
              aria-selected={inboxTab === 'pending'}
              onClick={() => {
                setInboxTab('pending');
                navigate('/approvals');
              }}
              className={`px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                inboxTab === 'pending' ? 'bg-[#DBF4EF] text-[#00645F]' : 'text-[#526779] hover:text-[#14283C]'
              }`}
            >
              Pending
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inboxTab === 'history'}
              onClick={() => {
                setInboxTab('history');
                navigate('/approvals');
              }}
              className={`px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors cursor-pointer ${
                inboxTab === 'history' ? 'bg-[#DBF4EF] text-[#00645F]' : 'text-[#526779] hover:text-[#14283C]'
              }`}
            >
              History
            </button>
          </div>

          {inboxItems.length === 0 ? (
            <EmptyState
              title={inboxTab === 'pending' ? 'No pending approvals' : 'No approval history'}
              description={
                inboxTab === 'pending'
                  ? 'Sensitive writes will pause and appear here for exact review before dispatch.'
                  : 'Completed approval decisions in this workspace appear here.'
              }
              icon={<FileCheck2 className="h-5 w-5" />}
            />
          ) : (
            <div className="space-y-2.5">
              {inboxItems.map((item) => {
                const active = selectedApproval?.id === item.id;
                const countdown = formatCountdown(item.expires_at, nowMs);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(`/approvals/${item.id}`)}
                    className={`w-full text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#007C76] bg-[#DBF4EF]/55'
                        : 'border-[#D9E3E9] bg-white hover:border-[#B5C6D0]'
                    }`}
                  >
                    <p className="text-[14px] font-semibold text-[#14283C]">{item.title}</p>
                    <p className="text-[12px] text-[#526779] mt-0.5">{item.summary}</p>
                    <p
                      className={`text-[12px] font-medium mt-1.5 tabular-nums ${
                        item.status === 'pending'
                          ? 'text-[#895213]'
                          : item.status === 'approved'
                            ? 'text-[#166B47]'
                            : 'text-[#A32C39]'
                      }`}
                    >
                      {item.status === 'pending'
                        ? countdown.label
                        : `${item.status.replace('_', ' ')} · ${item.code}`}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Right: Approval detail (AP02) matching Frame M06 */}
        <Card className="lg:col-span-8" padding="md">
          {!selectedApproval ? (
            <EmptyState
              title="Select an approval request"
              description="Choose a request from the review inbox to inspect exact before/after diffs and submit your decision."
              icon={<ShieldCheck className="h-5 w-5" />}
            />
          ) : (
            <div className="space-y-5">
              <div>
                <h2 className="text-[20px] leading-[28px] font-semibold text-[#14283C]">
                  {selectedApproval.title}
                </h2>
                <p className="text-[13px] text-[#526779] mt-0.5">
                  Request {selectedApproval.code} · {selectedApproval.plan_version ? 'Plan v'+selectedApproval.plan_version : 'Action review'} · {selectedApproval.origin}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {selectedApproval.status === 'pending' ? (
                    <StatusChip
                      tone="warning"
                      label="Awaiting approval"
                      icon={<Clock className="h-3.5 w-3.5" />}
                    />
                  ) : selectedApproval.status === 'approved' ? (
                    <StatusChip
                      tone="success"
                      label="Approved"
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                    />
                  ) : selectedApproval.status === 'rejected' ? (
                    <StatusChip tone="danger" label="Rejected" icon={<XCircle className="h-3.5 w-3.5" />} />
                  ) : (
                    <StatusChip
                      tone="info"
                      label="Revision requested"
                      icon={<ShieldAlert className="h-3.5 w-3.5" />}
                    />
                  )}
                  <RiskChip risk={selectedApproval.risk} />
                </div>
              </div>

              {/* Exact scope banner matching M06 */}
              <Banner
                tone="warning"
                title={`Exact scope: ${selectedApproval.affected_count} ${
                  selectedApproval.affected_count === 1 ? 'record' : 'records'
                }`}
                description="Current state must still match at dispatch. New changes require a new approval."
              />

              {/* Before / After diff table */}
              <div className="overflow-x-auto rounded-[10px] border border-[#E8EFF3]">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[#F8FAFC] border-b border-[#E8EFF3] text-[12px] text-[#526779]">
                      <th className="py-2.5 px-4 font-medium">Record</th>
                      <th className="py-2.5 px-4 font-medium">Field</th>
                      <th className="py-2.5 px-4 font-medium">Before</th>
                      <th className="py-2.5 px-4 font-medium">After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3F6]">
                    {selectedApproval.diffs.map((row) => (
                      <tr key={`${row.record}-${row.field}`}>
                        <td className="py-3 px-4 font-mono font-semibold text-[#14283C]">{row.record}</td>
                        <td className="py-3 px-4 text-[#3E5263]">{row.field}</td>
                        <td className="py-3 px-4 text-[#526779]">{row.before}</td>
                        <td className="py-3 px-4 font-medium text-[#14283C]">{row.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Evidence & reviewer */}
              <div className="space-y-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#14283C]">Evidence and reviewer</h3>
                  <p className="text-[13px] text-[#526779] mt-0.5">
                    Redacted source snapshot · {formatTimestamp(selectedApproval.evidence_snapshot_at)} · Assigned:{' '}
                    {selectedApproval.assigned_to}
                  </p>
                </div>

                <TextField
                  label="Decision reason"
                  value={reason}
                  onChange={(e) => {
                    if (!selectedApproval) return;
                    const nextVal = e.target.value;
                    setReasonOverrides((prev) => ({ ...prev, [selectedApproval.id]: nextVal }));
                  }}
                  disabled={!isPending || !canDecide}
                  placeholder="Record why you approved, rejected, or requested revision"
                />

                <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium">
                  <span
                    className={`tabular-nums ${
                      selectedCountdown?.expired ? 'text-[#A32C39]' : 'text-[#895213]'
                    }`}
                  >
                    {isPending
                      ? selectedCountdown?.label
                      : selectedApproval.decided_at
                        ? `Decided ${formatTimestamp(selectedApproval.decided_at)}`
                        : 'Decided'}
                  </span>
                  <span className="text-[#C7D6DF]" aria-hidden="true">
                    ·
                  </span>
                  <span className={selectedApproval.digest_matches ? 'text-[#895213]' : 'text-[#A32C39]'}>
                    {selectedApproval.digest_matches === null ? 'Action digest '+selectedApproval.plan_digest : selectedApproval.digest_matches
                      ? `Digest matches current version (${selectedApproval.plan_digest.slice(0, 12)}…)`
                      : 'Plan digest mismatch — cannot approve stale request'}
                  </span>
                </div>
              </div>

              {/* Decision action bar matching M06 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => void handleDecision('request_revision')}
                  loading={submitting === 'request_revision'}
                  disabled={!canSubmitDecision}
                  disabledReason={!isPending ? 'Request has already been decided' : 'Requires active pending approval'}
                >
                  Request revision
                </Button>
                <Button
                  variant="danger-outline"
                  fullWidth
                  onClick={() => void handleDecision('reject')}
                  loading={submitting === 'reject'}
                  disabled={!canSubmitDecision}
                  disabledReason={!isPending ? 'Request has already been decided' : 'Requires active pending approval'}
                >
                  Reject
                </Button>
                <Button
                  variant="primary"
                  fullWidth
                  onClick={() => void handleDecision('approve')}
                  loading={submitting === 'approve'}
                  disabled={!canSubmitDecision}
                  disabledReason={
                    !isPending
                      ? 'Request has already been decided'
                      : selectedCountdown?.expired
                        ? 'Approval request has expired'
                        : 'Requires assigned approver permission'
                  }
                >
                  Approve exact change
                </Button>
              </div>

              <p className="text-[12px] text-[#526779]">
                Approval records your decision; execution and verification occur separately.
              </p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
