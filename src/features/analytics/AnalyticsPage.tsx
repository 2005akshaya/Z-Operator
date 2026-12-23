import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BarChart3, Download, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { formatTimestamp, type ReportFormat, type RoiExportResult } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, MetricCard, Modal, PageHeader, ProgressBar, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const CURRENCY_SYMBOLS: Record<string, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
};

function formatHoursFromMinutes(minutesStr: string | null): string | null {
  if (minutesStr === null) return null;
  const mins = Number.parseFloat(minutesStr);
  if (!Number.isFinite(mins)) return null;
  const hrs = mins / 60;
  return `${hrs % 1 === 0 ? hrs.toFixed(1) : hrs.toFixed(2)} h`;
}

function formatCurrencyValue(valueStr: string | null, currency: string | null): string | null {
  if (valueStr === null) return null;
  const num = Number.parseFloat(valueStr);
  if (!Number.isFinite(num)) return null;
  const sym = currency ? (CURRENCY_SYMBOLS[currency] ?? `${currency} `) : '';
  return `${sym} ${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export const AnalyticsPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities } = useApp();
  const { pushToast } = useToast();
  const [period, setPeriod] = useState<'7d' | '30d' | '90d'>('30d');
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ReportFormat>('csv');
  const [exportResult, setExportResult] = useState<RoiExportResult | null>(null);

  const canWriteBaseline = hasCapability(capabilities, 'roi.write');

  const roiQuery = useQuery({
    queryKey: ['roi-summary', activeWorkspaceId, period],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.getRoiSummary(activeWorkspaceId!, { from: period }, { signal }),
  });

  const baselinesQuery = useQuery({
    queryKey: ['roi-baselines', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listRoiBaselines(activeWorkspaceId!, undefined, { signal }),
  });

  const usageQuery = useQuery({
    queryKey: ['usage', activeWorkspaceId, period],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listUsage(activeWorkspaceId!, { from: period }, { signal }),
  });

  const quotaQuery = useQuery({
    queryKey: ['quota', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.getQuota(activeWorkspaceId!, undefined, { signal }),
  });

  const exportMutation = useMutation({
    mutationFn: () =>
      apiClient.exportRoiSummary(activeWorkspaceId!, {
        from: period,
        format: exportFormat,
      }),
    onSuccess: (res) => {
      setExportResult(res);
      pushToast({
        tone: 'success',
        title: 'ROI summary exported',
        description: `${res.filename} prepared with explicit gross-only disclosures.`,
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Export failed',
        description: err instanceof ApiError ? err.problem.detail : 'Unable to export ROI summary.',
      });
    },
  });

  const primaryBaseline = baselinesQuery.data?.items[0] ?? null;
  const summary = roiQuery.data ?? null;

  const chartData = useMemo(() => {
    if (!summary || summary.manual_baseline_minutes === null) return null;
    const manualH = Number.parseFloat(summary.manual_baseline_minutes) / 60;
    const humanH = summary.human_intervention_minutes
      ? Number.parseFloat(summary.human_intervention_minutes) / 60
      : 0;
    const savedH = summary.time_saved_minutes ? Number.parseFloat(summary.time_saved_minutes) / 60 : 0;
    const axisMax = Math.max(10, Math.ceil(manualH / 2) * 2);
    return { manualH, humanH, savedH, axisMax };
  }, [summary]);

  const errorProblem =
    roiQuery.error instanceof ApiError
      ? roiQuery.error.problem
      : usageQuery.error instanceof ApiError
        ? usageQuery.error.problem
        : null;

  const isLoading = roiQuery.isLoading || baselinesQuery.isLoading;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Automation ROI"
        subtitle="Measured effort and labelled estimates · Comparable verified outcomes"
        meta={<SyntheticDataNotice />}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Select
              label="Reporting period"
              hideLabel
              aria-label="Reporting period"
              value={period}
              onChange={(e) => setPeriod(e.target.value as '7d' | '30d' | '90d')}
              options={[
                { value: '7d', label: 'Last 7 days' },
                { value: '30d', label: 'Last 30 days' },
                { value: '90d', label: 'Last 90 days' },
              ]}
              className="w-40"
            />
            <Button
              variant="primary"
              leftIcon={<Download className="h-4 w-4" />}
              onClick={() => {
                setExportResult(null);
                setExportOpen(true);
              }}
              disabled={isLoading || Boolean(errorProblem)}
            >
              Export summary
            </Button>
          </div>
        }
      />

      {errorProblem && (
        <InlineProblem
          problem={errorProblem}
          onRetry={() => {
            void roiQuery.refetch();
            void baselinesQuery.refetch();
            void usageQuery.refetch();
          }}
        />
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <Card key={n}>
              <SkeletonBlock className="h-4 w-28" />
              <SkeletonBlock className="mt-3 h-9 w-24" />
              <SkeletonBlock className="mt-2 h-3.5 w-36" />
            </Card>
          ))}
        </div>
      ) : summary ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="Comparable runs"
              value={summary.completed}
              detail="Verified completed subset"
            />
            <MetricCard
              label="Manual baseline"
              value={formatHoursFromMinutes(summary.manual_baseline_minutes)}
              unavailableLabel="No baseline"
              detail={
                primaryBaseline
                  ? `${Number.parseFloat(primaryBaseline.manual_minutes)} min × ${summary.completed}`
                  : 'Configure a manual baseline'
              }
            />
            <MetricCard
              label="Human intervention"
              value={formatHoursFromMinutes(summary.human_intervention_minutes)}
              unavailableLabel="Unavailable"
              detail={
                summary.completed > 0 && summary.human_intervention_minutes
                  ? `${Math.round(Number.parseFloat(summary.human_intervention_minutes) / summary.completed)} min × ${summary.completed}`
                  : 'Measured approval & review time'
              }
            />
            <MetricCard
              label="Estimated time saved"
              value={formatHoursFromMinutes(summary.time_saved_minutes)}
              unavailableLabel="Unavailable"
              detail={
                summary.time_saved_minutes !== null
                  ? 'Manual minus human time'
                  : 'Requires manual baseline'
              }
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card
              className="lg:col-span-7"
              title="Manual vs human effort"
              subtitle="Hours · comparable runs only"
            >
              {chartData ? (
                <div className="space-y-5">
                  <div>
                    <div className="flex items-center justify-between text-[13px] mb-1.5">
                      <span className="font-medium text-[#14283C]">Manual baseline</span>
                      <span className="font-semibold text-[#14283C] tabular-nums">
                        {chartData.manualH % 1 === 0 ? `${chartData.manualH} h` : `${chartData.manualH.toFixed(2)} h`}
                      </span>
                    </div>
                    <div className="h-5 w-full rounded-full bg-[#EFF4F7] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#8FA7B7] transition-all duration-300"
                        style={{ width: `${Math.min(100, (chartData.manualH / chartData.axisMax) * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[13px] mb-1.5">
                      <span className="font-medium text-[#14283C]">Human intervention</span>
                      <span className="font-semibold text-[#14283C] tabular-nums">
                        {chartData.humanH.toFixed(2)} h
                      </span>
                    </div>
                    <div className="h-5 w-full rounded-full bg-[#EFF4F7] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#245B9B] transition-all duration-300"
                        style={{ width: `${Math.min(100, (chartData.humanH / chartData.axisMax) * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[13px] mb-1.5">
                      <span className="font-medium text-[#14283C]">Estimated saved</span>
                      <span className="font-semibold text-[#00645F] tabular-nums">
                        {chartData.savedH.toFixed(2)} h
                      </span>
                    </div>
                    <div className="h-5 w-full rounded-full bg-[#EFF4F7] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#007C76] transition-all duration-300"
                        style={{ width: `${Math.min(100, (chartData.savedH / chartData.axisMax) * 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex justify-between pt-2 border-t border-[#E8EFF3] text-[12px] text-[#526779] tabular-nums">
                    {[0, 0.2, 0.4, 0.6, 0.8, 1].map((frac) => (
                      <span key={frac}>{Math.round(chartData.axisMax * frac)}</span>
                    ))}
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon={<BarChart3 className="h-5 w-5" />}
                  title="No manual baseline configured"
                  description="Time saved and gross labour value remain null until you enter a documented manual baseline for this workspace."
                  action={
                    canWriteBaseline ? (
                      <Link to="/analytics/baselines">
                        <Button variant="primary" size="sm">
                          Add manual baseline
                        </Button>
                      </Link>
                    ) : undefined
                  }
                />
              )}
            </Card>

            <Card className="lg:col-span-5" title="Estimated gross labour value">
              <div className="space-y-4">
                <div>
                  <p className="text-[36px] leading-[44px] font-semibold tracking-tight text-[#14283C] tabular-nums">
                    {formatCurrencyValue(summary.estimated_labor_value, summary.currency) ?? (
                      <span className="text-[22px] font-medium text-[#526779]">Unavailable</span>
                    )}
                  </p>
                  <p className="mt-1 text-[13px] text-[#526779]">
                    {primaryBaseline?.hourly_rate && primaryBaseline.currency
                      ? `At ${CURRENCY_SYMBOLS[primaryBaseline.currency] ?? primaryBaseline.currency}${Number.parseFloat(primaryBaseline.hourly_rate)} per hour · user-entered rate`
                      : 'Enter an hourly rate and currency in baseline settings to estimate gross value.'}
                  </p>
                </div>

                <Banner
                  tone="warning"
                  title="Net savings unavailable"
                  description="Costs not provided; gross value is an estimate."
                />

                <Link to="/analytics/baselines" className="block">
                  <Button
                    variant="secondary"
                    fullWidth
                    leftIcon={<SlidersHorizontal className="h-4 w-4" />}
                  >
                    {canWriteBaseline ? 'Edit baseline' : 'View baselines'}
                  </Button>
                </Link>
              </div>
            </Card>
          </div>

          <Card title="Methodology & data coverage">
            {primaryBaseline && summary.time_saved_minutes !== null && summary.human_intervention_minutes !== null ? (
              <div className="space-y-2">
                <p className="text-[14px] font-semibold text-[#14283C] tabular-nums">
                  Saved time = ({Number.parseFloat(primaryBaseline.manual_minutes)} minutes × {summary.completed}{' '}
                  comparable runs) − (
                  {summary.completed > 0
                    ? Math.round(Number.parseFloat(summary.human_intervention_minutes) / summary.completed)
                    : 0}{' '}
                  minutes × {summary.completed}) = {Math.round(Number.parseFloat(summary.time_saved_minutes))} minutes.
                </p>
                <p className="text-[13px] text-[#526779]">
                  Partial/failed runs ({summary.partial} partial · {summary.failed} failed) are not counted as fully
                  verified. Currency {summary.currency ?? 'unspecified'}; no income or net profit claim.
                </p>
                <p className="text-[12px] text-[#526779]">
                  Baseline source: <span className="font-medium text-[#14283C]">{primaryBaseline.source}</span>
                </p>
              </div>
            ) : (
              <p className="text-[13px] text-[#526779]">
                Comparable verified runs: {summary.completed}. Partial ({summary.partial}) and failed ({summary.failed})
                runs are excluded from savings calculations. Without a user-entered manual baseline, time saved and
                gross labour value are returned as null and never fabricated.
              </p>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Card
              className="lg:col-span-7"
              title="Measured usage ledger"
              subtitle="Observed runtime metrics separated from manual estimates"
            >
              {usageQuery.data && usageQuery.data.items.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E8EFF3] text-[12px] font-medium text-[#526779]">
                        <th className="py-2 pr-4">Metric</th>
                        <th className="py-2 pr-4">Observed</th>
                        <th className="py-2 pr-4">Source</th>
                        <th className="py-2">Recorded</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                      {usageQuery.data.items.map((u) => (
                        <tr key={u.id}>
                          <td className="py-2.5 pr-4 font-mono text-[12px] text-[#14283C]">{u.metric}</td>
                          <td className="py-2.5 pr-4 font-medium text-[#14283C] tabular-nums">
                            {u.units} {u.unit}
                          </td>
                          <td className="py-2.5 pr-4 text-[#526779]">{u.source}</td>
                          <td className="py-2.5 text-[#526779] tabular-nums">{formatTimestamp(u.occurred_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-[13px] text-[#526779]">No usage records observed in the selected period.</p>
              )}
            </Card>

            <Card
              className="lg:col-span-5"
              title="Free resource windows"
              subtitle="Current provider & browser quotas"
            >
              <div className="space-y-4">
                {(quotaQuery.data ?? []).map((q) => {
                  const used = Number.parseFloat(q.consumed);
                  const limit = Number.parseFloat(q.hard_limit);
                  return (
                    <ProgressBar
                      key={`${q.provider}-${q.resource}`}
                      label={`${q.provider} · ${q.resource.replace(/_/g, ' ')}`}
                      value={used}
                      max={limit}
                      valueText={`${used} / ${limit} ${q.unit}`}
                    />
                  );
                })}
                {(!quotaQuery.data || quotaQuery.data.length === 0) && (
                  <p className="text-[13px] text-[#526779]">Quota meters will appear once a runner is active.</p>
                )}
              </div>
            </Card>
          </div>
        </>
      ) : null}

      <Modal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="Export ROI summary"
        description="Exports include verified-subset counts, user-entered baseline sources, and gross-only disclosures."
        footer={
          <>
            <Button variant="secondary" onClick={() => setExportOpen(false)}>
              Close
            </Button>
            <Button
              variant="primary"
              loading={exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              Generate export
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Export format"
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as ReportFormat)}
            options={[
              { value: 'csv', label: 'CSV (.csv)' },
              { value: 'json', label: 'JSON (.json)' },
              { value: 'xlsx', label: 'Excel (.xlsx)' },
              { value: 'pdf', label: 'PDF (.pdf)' },
            ]}
          />
          {exportResult && (
            <div className="rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[#14283C]">{exportResult.filename}</span>
                <StatusChip tone="success" label="Ready" />
              </div>
              <p className="text-[11px] font-mono text-[#526779] break-all">
                SHA-256: {exportResult.sha256}
              </p>
              <pre className="max-h-48 overflow-auto rounded border border-[#E2EBF0] bg-white p-2.5 text-[12px] text-[#14283C] font-mono whitespace-pre-wrap">
                {exportResult.content_preview}
              </pre>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
