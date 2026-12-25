import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileCheck2,
  HelpCircle,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  generateIdempotencyKey,
  type ArtifactDownload,
  type EvidenceItem,
  type Problem,
  type VerificationState,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import {
  Banner,
  InlineProblem,
  RunStateChip,
  StatusChip,
  VerificationChip,
} from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, MetricCard, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function CheckIcon({ result }: { result: VerificationState }) {
  if (result === 'pass') return <CheckCircle2 className="h-4 w-4 text-[#166B47] shrink-0" aria-hidden="true" />;
  if (result === 'fail') return <XCircle className="h-4 w-4 text-[#A32C39] shrink-0" aria-hidden="true" />;
  return <HelpCircle className="h-4 w-4 text-[#895213] shrink-0" aria-hidden="true" />;
}

/**
 * H03 — Evidence & Verification Ledger (Frame M13 · Features F25, F10, F11)
 */
export const VerificationEvidencePage: React.FC = () => {
  const { id: runId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const [inspectedArtifact, setInspectedArtifact] = useState<ArtifactDownload | null>(null);
  const [rechecking, setRechecking] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [mutationProblem, setMutationProblem] = useState<Problem | null>(null);

  const canRecheck = hasCapability(capabilities, 'run.control');

  const runQuery = useQuery({
    queryKey: ['run', activeWorkspaceId, runId],
    queryFn: () => apiClient.getRun(activeWorkspaceId!, runId!),
    enabled: Boolean(activeWorkspaceId && runId),
  });

  const verificationQuery = useQuery({
    queryKey: ['run-verification', activeWorkspaceId, runId],
    queryFn: () => apiClient.getRunVerification(activeWorkspaceId!, runId!),
    enabled: Boolean(activeWorkspaceId && runId),
  });

  const evidenceQuery = useQuery({
    queryKey: ['run-evidence', activeWorkspaceId, runId],
    queryFn: () => apiClient.getRunEvidence(activeWorkspaceId!, runId!),
    enabled: Boolean(activeWorkspaceId && runId),
  });

  const run = runQuery.data ?? null;
  const verification = verificationQuery.data ?? null;
  const evidence = evidenceQuery.data ?? [];

  const activeProblem =
    mutationProblem ??
    (isApiError(runQuery.error) ? runQuery.error.problem : null) ??
    (isApiError(verificationQuery.error) ? verificationQuery.error.problem : null) ??
    (isApiError(evidenceQuery.error) ? evidenceQuery.error.problem : null);

  const handleRecheck = async () => {
    if (!activeWorkspaceId || !runId) return;
    setRechecking(true);
    setMutationProblem(null);
    try {
      const refreshed = await apiClient.recheckRunVerification(activeWorkspaceId, runId, {
        idempotencyKey: generateIdempotencyKey(),
      });
      await queryClient.invalidateQueries({ queryKey: ['run-verification', activeWorkspaceId, runId] });
      pushToast({
        tone: 'info',
        title: 'Read-only verification recheck complete',
        description: `Independent checks refreshed at ${refreshed.checked_at?.slice(11, 19) ?? "—"} UTC without mutating external state.`,
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setRechecking(false);
    }
  };

  const handleDownloadEvidence = async (item: EvidenceItem) => {
    if (!activeWorkspaceId) return;
    if (!item.artifact_id) return;
    setDownloadingId(item.artifact_id);
    setMutationProblem(null);
    try {
      const artifact = await apiClient.downloadArtifact(activeWorkspaceId, item.artifact_id);
      setInspectedArtifact(artifact);
      pushToast({
        tone: 'success',
        title: `Loaded redacted receipt`,
        description: `${artifact.filename} · SHA-256 verified.`,
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setDownloadingId(null);
    }
  };

  if (runQuery.isLoading || verificationQuery.isLoading || evidenceQuery.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading verification evidence">
        <SkeletonBlock className="h-10 w-72" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-24" />
        </div>
        <SkeletonBlock className="h-72" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Evidence & verification${verification ? ` · ${verification.run_code}` : ''}`}
        subtitle={
          run
            ? `${run.task_title ?? 'Recorded run'} · Independent read-only verification checks and redacted source receipts`
            : 'Inspect independent verification receipts and redacted source hashes.'
        }
        meta={
          <>
            {run && <RunStateChip status={run.status} />}
            {verification && <VerificationChip verification={verification.overall} />}
            <SyntheticDataNotice label="Synthetic evidence ledger" />
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              leftIcon={<ArrowLeft className="h-4 w-4" />}
              onClick={() => navigate(runId ? `/history/${runId}` : '/history')}
            >
              Back to replay
            </Button>
            <Button
              variant="primary"
              leftIcon={<RefreshCw className="h-4 w-4" />}
              loading={rechecking}
              disabled={!canRecheck || !run}
              disabledReason="Operator capability (run.control) is required to trigger a read-only verification recheck."
              onClick={() => void handleRecheck()}
            >
              Run read-only recheck
            </Button>
          </div>
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setMutationProblem(null);
            void runQuery.refetch();
            void verificationQuery.refetch();
            void evidenceQuery.refetch();
          }}
        />
      )}

      {verification && (
        <>
          <Banner
            tone={
              verification.overall === 'pass'
                ? 'success'
                : verification.overall === 'fail'
                  ? 'danger'
                  : 'warning'
            }
            title={verification.summary_title}
            description={`${verification.summary_detail} Last verified ${verification.checked_at?.slice(11, 19) ?? "—"} UTC.`}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Expected accessible" value={verification.expected_count} />
            <MetricCard label="Observed rows" value={verification.observed_count} />
            <MetricCard label="Verified rows" value={verification.verified_count} />
            <MetricCard label="Unknown / unverified" value={verification.unknown_count} />
          </div>

          <Card padding="md">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-[16px] font-semibold text-[#14283C]">Independent verification checks</h2>
              <StatusChip tone="neutral" label="Read-only assertions" icon={<ShieldCheck className="h-3.5 w-3.5" />} />
            </div>
            <div className="overflow-x-auto -mx-5 px-5">
              <table className="w-full min-w-[600px] text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                    <th className="py-2.5 px-3">Check</th>
                    <th className="py-2.5 px-3">Expected</th>
                    <th className="py-2.5 px-3">Observed</th>
                    <th className="py-2.5 px-3">Result</th>
                    <th className="py-2.5 px-3">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF2F6] text-[#14283C]">
                  {verification.checks.map((chk) => (
                    <tr key={chk.id}>
                      <td className="py-3 px-3 font-semibold">{chk.name}</td>
                      <td className="py-3 px-3 font-mono text-[12px] tabular-nums">{chk.expected}</td>
                      <td className="py-3 px-3 font-mono text-[12px] tabular-nums">{chk.observed}</td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1.5 font-medium capitalize">
                          <CheckIcon result={chk.result} />
                          <span>{chk.result}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[#526779]">{chk.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <Card padding="md">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-[16px] font-semibold text-[#14283C]">Redacted evidence artifacts</h2>
          <span className="text-[12px] text-[#526779] tabular-nums">{evidence.length} receipts</span>
        </div>

        {evidence.length === 0 ? (
          <EmptyState
            icon={<FileCheck2 className="h-5 w-5" />}
            title="No stored evidence artifacts for this run"
            description="Evidence receipts are generated once extraction or verification checkpoints complete."
          />
        ) : (
          <div className="divide-y divide-[#EDF2F6]">
            {evidence.map((item) => (
              <div
                key={item.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[14px] font-semibold text-[#14283C]">{item.title}</p>
                    {item.redacted && <StatusChip tone="primary" label="Redacted" />}
                  </div>
                  <p className="text-[13px] text-[#526779] mt-0.5">{item.summary}</p>
                  <p className="text-[11px] font-mono text-[#526779] mt-1 break-all">
                    Origin: {item.source_origin} · SHA-256: {item.sha256.slice(0, 24)}… ·{' '}
                    {item.size_bytes == null ? 'Size unavailable' : Math.ceil(item.size_bytes / 1024) + ' KB'}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                  disabled={!item.artifact_id}
                  loading={Boolean(item.artifact_id && downloadingId === item.artifact_id)}
                  onClick={() => void handleDownloadEvidence(item)}
                >
                  Inspect receipt
                </Button>
              </div>
            ))}
          </div>
        )}

        {inspectedArtifact && (
          <div className="mt-4 rounded-[10px] border border-[#C6DCF7] bg-[#F4F8FD] p-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="text-[13px] font-semibold text-[#14283C] font-mono">
                {inspectedArtifact.filename}
              </p>
              <StatusChip tone="info" label="Redacted JSON receipt" />
            </div>
            <pre className="max-h-48 overflow-auto rounded-lg border border-[#D9E3E9] bg-white p-3 font-mono text-[12px] text-[#3E5263]">
              {inspectedArtifact.content}
            </pre>
          </div>
        )}
      </Card>
    </div>
  );
};
