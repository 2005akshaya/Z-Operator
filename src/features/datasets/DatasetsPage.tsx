import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Database,
  FileSpreadsheet,
  HelpCircle,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import type { VerificationState } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Banner, InlineProblem } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, MetricCard, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';

function RowVerificationBadge({ state }: { state: VerificationState }) {
  if (state === 'pass') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#166B47]">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Pass</span>
      </span>
    );
  }
  if (state === 'fail') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#A32C39]">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Fail</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#895213]">
      <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Unknown</span>
    </span>
  );
}

/**
 * DA01 — Datasets & preview (Frame M08 · Features F10, F11, F25)
 */
export const DatasetsPage: React.FC = () => {
  const { id: routeDatasetId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities } = useApp();

  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [statusFilterOverride, setStatusFilterOverride] = useState<string | null>(null);
  const [verificationFilter, setVerificationFilter] = useState<string>('all');
  const [showExtraFields, setShowExtraFields] = useState(false);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [activeCursor, setActiveCursor] = useState<string | undefined>(undefined);

  const canCreateReport = hasCapability(capabilities, 'report.create');

  const datasetsQuery = useQuery({
    queryKey: ['datasets', activeWorkspaceId],
    queryFn: () => apiClient.listDatasets(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const datasets = useMemo(() => datasetsQuery.data?.items ?? [], [datasetsQuery.data]);

  const activeDataset = useMemo(() => {
    if (datasets.length === 0) return null;
    const preferredId = routeDatasetId ?? selectedDatasetId;
    return (preferredId ? datasets.find((d) => d.id === preferredId) : null) ?? datasets[0];
  }, [datasets, routeDatasetId, selectedDatasetId]);

  const effectiveStatusFilter =
    statusFilterOverride ?? (activeDataset?.run_code === 'R-2408' ? 'pending' : 'all');

  const rowsQuery = useQuery({
    queryKey: [
      'dataset-rows',
      activeWorkspaceId,
      activeDataset?.id,
      effectiveStatusFilter,
      verificationFilter,
      activeCursor ?? 'first',
    ],
    queryFn: () =>
      apiClient.listDatasetRows(activeWorkspaceId!, activeDataset!.id, {
        status: effectiveStatusFilter,
        verification: verificationFilter,
        cursor: activeCursor,
        limit: 5,
      }),
    enabled: Boolean(activeWorkspaceId && activeDataset?.id),
  });

  const rows = rowsQuery.data?.items ?? [];
  const nextCursor = rowsQuery.data?.next_cursor ?? null;

  const activeProblem =
    (isApiError(datasetsQuery.error) ? datasetsQuery.error.problem : null) ??
    (isApiError(rowsQuery.error) ? rowsQuery.error.problem : null);

  const handleDatasetChange = (nextId: string) => {
    setSelectedDatasetId(nextId);
    setStatusFilterOverride(null);
    setVerificationFilter('all');
    setCursorHistory([]);
    setActiveCursor(undefined);
    navigate(`/datasets/${nextId}`);
  };

  const handleCycleStatus = () => {
    const order = ['pending', 'all', 'qualified', 'contacted', 'closed', 'verified'];
    const idx = order.indexOf(effectiveStatusFilter);
    const next = order[(idx + 1) % order.length];
    setStatusFilterOverride(next);
    setCursorHistory([]);
    setActiveCursor(undefined);
  };

  const handleCycleVerification = () => {
    const order = ['all', 'pass', 'unknown', 'fail'];
    const next = order[(order.indexOf(verificationFilter) + 1) % order.length];
    setVerificationFilter(next);
    setCursorHistory([]);
    setActiveCursor(undefined);
  };

  const handleNextPage = () => {
    if (!nextCursor) return;
    setCursorHistory((prev) => [...prev, activeCursor ?? '0']);
    setActiveCursor(nextCursor);
  };

  const handlePrevPage = () => {
    if (cursorHistory.length === 0) return;
    const prevStack = [...cursorHistory];
    const previous = prevStack.pop();
    setCursorHistory(prevStack);
    setActiveCursor(previous === '0' ? undefined : previous);
  };

  if (datasetsQuery.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading datasets">
        <SkeletonBlock className="h-10 w-72" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
        </div>
        <SkeletonBlock className="h-72" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={activeDataset ? activeDataset.name : 'Extracted datasets'}
        subtitle={
          activeDataset
            ? `Run ${activeDataset.run_code} / ${activeDataset.schema_version} / Sources linked to each row`
            : 'Structured extraction tables with source lineage and explicit coverage counts.'
        }
        meta={<SyntheticDataNotice label="Synthetic dataset fixture" />}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            {datasets.length > 1 && activeDataset && (
              <>
                <label className="sr-only" htmlFor="dataset-selector">
                  Select dataset
                </label>
                <select
                  id="dataset-selector"
                  aria-label="Select dataset"
                  value={activeDataset.id}
                  onChange={(e) => handleDatasetChange(e.target.value)}
                  className="min-h-[40px] rounded-lg border border-[#D9E3E9] bg-white px-3 text-[13px] font-medium text-[#14283C]"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name} ({ds.run_code})
                    </option>
                  ))}
                </select>
              </>
            )}
            {activeDataset && (
              <Button
                variant="primary"
                leftIcon={<FileSpreadsheet className="h-4 w-4" />}
                disabled={!canCreateReport}
                disabledReason="Operator capability (report.create) is required to generate a new report."
                onClick={() => navigate(`/reports?dataset=${activeDataset.id}`)}
              >
                Generate report
              </Button>
            )}
          </div>
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            void datasetsQuery.refetch();
            void rowsQuery.refetch();
          }}
        />
      )}

      {!activeProblem && !activeDataset && (
        <EmptyState
          icon={<Database className="h-5 w-5" />}
          title="No extracted datasets yet"
          description="Structured datasets appear here after a scoped extraction run observes records on an approved site."
          action={
            <Button variant="primary" onClick={() => navigate('/tasks/new')}>
              Create extraction task
            </Button>
          }
        />
      )}

      {activeDataset && (
        <>
          {/* KPI Grid — Frame M08 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Expected accessible"
              value={activeDataset.expected_count}
              detail="From fixture source"
            />
            <MetricCard
              label="Observed rows"
              value={activeDataset.observed_count}
              detail={
                activeDataset.inaccessible_count === null
                  ? 'Expected total unknown'
                  : activeDataset.inaccessible_count > 0
                    ? `${activeDataset.inaccessible_count} not accessible`
                    : 'All accessible rows observed'
              }
            />
            <MetricCard
              label="Verified rows"
              value={activeDataset.verified_count}
              detail={
                activeDataset.unknown_count > 0
                  ? `${activeDataset.unknown_count} unknown`
                  : 'All observed rows verified'
              }
            />
            <MetricCard
              label="Coverage"
              value={activeDataset.coverage_percent !== null ? `${activeDataset.coverage_percent}%` : null}
              detail={
                activeDataset.expected_count !== null
                  ? `${activeDataset.verified_count} verified / ${activeDataset.expected_count} expected`
                  : 'Expected total unavailable'
              }
            />
          </div>

          {activeDataset.partial_coverage && (
            <Banner
              tone="warning"
              title="Partial coverage"
              description={
                activeDataset.limitations[0] ??
                (activeDataset.inaccessible_count !== null
                  ? `${activeDataset.inaccessible_count} records are inaccessible and ${activeDataset.unknown_count} observed records are not yet verified. Values are not fabricated.`
                  : `${activeDataset.unknown_count} observed records are not yet verified or total source count could not be determined. Values are not fabricated.`)
              }
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => navigate(`/runs/${activeDataset.run_id}/verification`)}
                >
                  Inspect verification
                </Button>
              }
            />
          )}

          {/* Extracted records table — Frame M08 */}
          <Card padding="md">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-[16px] font-semibold text-[#14283C]">Extracted records</h2>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={handleCycleStatus}>
                    Status: {effectiveStatusFilter}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={handleCycleVerification}>
                    Verification: {verificationFilter}
                  </Button>
                  <Button
                    variant={showExtraFields ? 'primary' : 'secondary'}
                    size="sm"
                    leftIcon={<Columns3 className="h-3.5 w-3.5" />}
                    onClick={() => setShowExtraFields((prev) => !prev)}
                  >
                    Fields
                  </Button>
                </div>
              </div>
              <p className="text-[13px] font-medium text-[#526779] tabular-nums shrink-0">
                {activeDataset.observed_count} observed rows
              </p>
            </div>

            {rowsQuery.isLoading ? (
              <div className="space-y-2.5 py-4" aria-busy="true">
                <SkeletonBlock className="h-10" />
                <SkeletonBlock className="h-10" />
                <SkeletonBlock className="h-10" />
              </div>
            ) : rows.length === 0 ? (
              <EmptyState
                title="No rows match current filters"
                description="Reset status or verification filters to inspect all extracted records."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStatusFilterOverride('all');
                      setVerificationFilter('all');
                      setCursorHistory([]);
                      setActiveCursor(undefined);
                    }}
                  >
                    Reset filters
                  </Button>
                }
              />
            ) : (
              <div className="overflow-x-auto -mx-5 px-5">
                <table className="w-full min-w-[640px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[12px] font-semibold text-[#526779]">
                      <th className="py-2.5 px-3">Enquiry ID</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Source</th>
                      <th className="py-2.5 px-3">Observed at</th>
                      {showExtraFields && <th className="py-2.5 px-3">Extra fields</th>}
                      <th className="py-2.5 px-3">Verification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF2F6] text-[13px] text-[#14283C]">
                    {rows.map((row) => (
                      <tr key={row.id} className="hover:bg-[#F9FBFC] transition-colors">
                        <td className="py-3 px-3 font-semibold font-mono text-[13px]">{row.enquiry_id}</td>
                        <td className="py-3 px-3">{row.status}</td>
                        <td className="py-3 px-3 text-[#526779]">{row.source_ref}</td>
                        <td className="py-3 px-3 font-mono text-[12px] text-[#526779] tabular-nums">
                          {row.observed_at.slice(11, 19)}
                        </td>
                        {showExtraFields && (
                          <td className="py-3 px-3 text-[12px] text-[#526779]">
                            {Object.entries(row.fields)
                              .map(([k, v]) => `${k}: ${v ?? '—'}`)
                              .join(' · ')}
                          </td>
                        )}
                        <td className="py-3 px-3">
                          <RowVerificationBadge state={row.verification} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 pt-3 border-t border-[#E8EFF3] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-[12px] text-[#526779]">
                Showing {rows.length} sample rows · Cursor-based pages
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<ChevronLeft className="h-4 w-4" />}
                  disabled={cursorHistory.length === 0 || rowsQuery.isFetching}
                  onClick={handlePrevPage}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  rightIcon={<ChevronRight className="h-4 w-4" />}
                  disabled={!nextCursor || rowsQuery.isFetching}
                  onClick={handleNextPage}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
};
