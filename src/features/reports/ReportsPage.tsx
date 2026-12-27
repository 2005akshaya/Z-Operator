import React, { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  generateIdempotencyKey,
  type Problem,
  type Report,
  type ReportDownload,
  type ReportFormat,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import {
  Card,
  ConfirmationDialog,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const FORMAT_OPTIONS: { format: ReportFormat; title: string; subtitle: string }[] = [
  { format: 'xlsx', title: 'XLSX', subtitle: 'Excel' },
  { format: 'csv', title: 'CSV', subtitle: 'Delimited' },
  { format: 'pdf', title: 'PDF', subtitle: 'Document' },
  { format: 'json', title: 'JSON', subtitle: 'Structured' },
];

/**
 * DA02 — Reports & download (Frame M09 · Features F11, F16, F25)
 */
export const ReportsPage: React.FC = () => {
  const { id: routeReportId } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [format, setFormat] = useState<ReportFormat>('xlsx');
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(searchParams.get('dataset') ?? '');
  const [customOutputFieldsInput, setCustomOutputFieldsInput] = useState<string | null>(
    isPreviewMode ? 'enquiry_id, status, source reference, verification' : null,
  );
  const [outputFieldsError, setOutputFieldsError] = useState<string | undefined>();
  const [includeSummary, setIncludeSummary] = useState(true);

  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [lastDownload, setLastDownload] = useState<ReportDownload | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Report | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [mutationProblem, setMutationProblem] = useState<Problem | null>(null);

  const canCreate = hasCapability(capabilities, 'report.create');

  const datasetsQuery = useQuery({
    queryKey: ['datasets', activeWorkspaceId],
    queryFn: () => apiClient.listDatasets(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const reportsQuery = useQuery({
    queryKey: ['reports', activeWorkspaceId],
    queryFn: () => apiClient.listReports(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const datasets = useMemo(() => datasetsQuery.data?.items ?? [], [datasetsQuery.data]);
  const reports = useMemo(() => reportsQuery.data?.items ?? [], [reportsQuery.data]);

  const activeDataset = useMemo(() => {
    if (datasets.length === 0) return null;
    const preferred = selectedDatasetId || searchParams.get('dataset') || '';
    return (preferred ? datasets.find((d) => d.id === preferred) : null) ?? datasets[0];
  }, [datasets, selectedDatasetId, searchParams]);

  const defaultFieldsInput = useMemo(() => {
    if (activeDataset && activeDataset.fields.length > 0) {
      return activeDataset.fields.join(', ');
    }
    return 'enquiry_id, customer, status, amount';
  }, [activeDataset]);

  const outputFieldsInput = customOutputFieldsInput ?? defaultFieldsInput;

  const activeReport = useMemo(() => {
    if (reports.length === 0) return null;
    const preferred = selectedReportId ?? routeReportId;
    return (preferred ? reports.find((r) => r.id === preferred) : null) ?? reports[0];
  }, [reports, selectedReportId, routeReportId]);

  const reportPreviewRowsQuery = useQuery({
    queryKey: ['report-preview-rows', activeWorkspaceId, activeReport?.dataset_id],
    queryFn: () =>
      apiClient.listDatasetRows(activeWorkspaceId!, activeReport!.dataset_id!, { limit: 5 }),
    enabled: Boolean(
      !isPreviewMode &&
        activeWorkspaceId &&
        activeReport?.dataset_id &&
        activeReport.preview_rows.length === 0,
    ),
  });

  const effectivePreviewRows = useMemo(() => {
    if (!activeReport) return [];
    if (activeReport.preview_rows.length > 0) return activeReport.preview_rows;
    return (reportPreviewRowsQuery.data?.items ?? []).map((r) => ({
      enquiry_id: r.enquiry_id,
      status: r.status || Object.values(r.fields).find((v) => v != null) || '—',
      source_ref: r.source_ref,
      verification: r.verification,
    }));
  }, [activeReport, reportPreviewRowsQuery.data]);

  const activeProblem =
    mutationProblem ??
    (isApiError(datasetsQuery.error) ? datasetsQuery.error.problem : null) ??
    (isApiError(reportsQuery.error) ? reportsQuery.error.problem : null);

  const handleGenerate = async () => {
    if (!activeWorkspaceId || !activeDataset) return;
    const fields = outputFieldsInput
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);
    if (!isPreviewMode) {
      if (fields.length === 0) {
        setOutputFieldsError('Specify at least one valid field key (e.g. enquiry_id, status).');
        return;
      }
      const invalidField = fields.find((f) => !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(f));
      if (invalidField) {
        setOutputFieldsError(
          `Invalid field key "${invalidField}". Use alphanumeric/underscore identifiers from the dataset schema (${defaultFieldsInput}).`,
        );
        return;
      }
    }
    setOutputFieldsError(undefined);
    setGenerating(true);
    setMutationProblem(null);
    try {
      const created = await apiClient.createReport(
        activeWorkspaceId,
        activeDataset.run_id,
        {
          dataset_id: activeDataset.id,
          format,
          output_fields: fields,
          include_verification_summary: includeSummary,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      setSelectedReportId(created.id);
      setLastDownload(null);
      await queryClient.invalidateQueries({ queryKey: ['reports', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: `Generated ${created.filename}`,
        description: `Sanitized ${created.format.toUpperCase()} artifact is ready with provenance metadata.`,
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async (report: Report) => {
    if (!activeWorkspaceId || report.status !== 'ready') return;
    setDownloading(true);
    setMutationProblem(null);
    try {
      const artifact = await apiClient.downloadReport(activeWorkspaceId, report.id);
      setLastDownload(artifact);
      pushToast({
        tone: 'success',
        title: `Artifact verified for download`,
        description: `${artifact.filename} (${artifact.sha256.slice(0, 12)}…) · Formula sanitization confirmed.`,
      });
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
    } finally {
      setDownloading(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!activeWorkspaceId || !deleteTarget) return;
    setDeleting(true);
    setMutationProblem(null);
    try {
      await apiClient.deleteReport(activeWorkspaceId, deleteTarget.id, {
        ifMatch: deleteTarget.revision ?? undefined,
        idempotencyKey: generateIdempotencyKey(),
      });
      if (selectedReportId === deleteTarget.id) {
        setSelectedReportId(null);
      }
      await queryClient.invalidateQueries({ queryKey: ['reports', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: `Deleted ${deleteTarget.filename}`,
        description: 'Report artifact removed from workspace storage.',
      });
      setDeleteTarget(null);
    } catch (err) {
      if (isApiError(err)) setMutationProblem(err.problem);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  if (datasetsQuery.isLoading || reportsQuery.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading reports">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="h-96 lg:col-span-7" />
          <SkeletonBlock className="h-96 lg:col-span-5" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Report generation"
        subtitle={
          activeDataset
            ? `Run ${activeDataset.run_code} / ${activeDataset.name}`
            : 'Generate and download sanitized XLSX, CSV, PDF, and JSON artifacts with provenance.'
        }
        meta={<SyntheticDataNotice label="Synthetic report fixtures" />}
        actions={
          <Button
            variant="primary"
            leftIcon={<FileSpreadsheet className="h-4 w-4" />}
            disabled={!canCreate || !activeDataset}
            disabledReason={
              !canCreate
                ? 'Operator capability (report.create) is required to generate reports.'
                : 'No dataset available in this workspace.'
            }
            loading={generating}
            onClick={() => void handleGenerate()}
          >
            Generate report
          </Button>
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setMutationProblem(null);
            void datasetsQuery.refetch();
            void reportsQuery.refetch();
          }}
        />
      )}

      {!activeProblem && datasets.length === 0 && reports.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="No reports or datasets in this workspace"
          description="Complete an extraction run first to generate sanitized XLSX, CSV, PDF, or JSON reports with full provenance."
          action={
            <Button variant="primary" onClick={() => navigate('/tasks/new')}>
              Create a task
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Report configuration (Frame M09) */}
          <div className="lg:col-span-7 space-y-5">
            <Card padding="lg">
              <h2 className="text-[16px] font-semibold text-[#14283C] mb-4">Report configuration</h2>

              <fieldset className="mb-4">
                <legend className="text-[13px] font-medium text-[#14283C] mb-2">Format</legend>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {FORMAT_OPTIONS.map((opt) => {
                    const selected = format === opt.format;
                    return (
                      <button
                        key={opt.format}
                        type="button"
                        aria-label={`${opt.title} (${opt.subtitle})`}
                        aria-pressed={selected}
                        onClick={() => setFormat(opt.format)}
                        className={`rounded-[10px] border p-3 text-left transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#007C76] bg-[#DBF4EF]/70 text-[#00645F]'
                            : 'border-[#D9E3E9] bg-white text-[#14283C] hover:border-[#B5C6D0]'
                        }`}
                      >
                        <span className="block text-[15px] font-semibold">{opt.title}</span>
                        <span className="block text-[12px] text-[#526779] mt-0.5">{opt.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="space-y-4">
                <Select
                  label="Dataset"
                  value={activeDataset?.id ?? ''}
                  onChange={(e) => {
                    setSelectedDatasetId(e.target.value);
                    if (!isPreviewMode) {
                      setCustomOutputFieldsInput(null);
                      setOutputFieldsError(undefined);
                    }
                  }}
                  options={
                    datasets.length > 0
                      ? datasets.map((d) => ({
                          value: d.id,
                          label: `${d.name} (${d.run_code})`,
                        }))
                      : [{ value: '', label: 'No datasets available' }]
                  }
                />

                <TextField
                  label="Output fields"
                  value={outputFieldsInput}
                  onChange={(e) => {
                    setCustomOutputFieldsInput(e.target.value);
                    setOutputFieldsError(undefined);
                  }}
                  placeholder={defaultFieldsInput}
                  helperText={
                    activeDataset && activeDataset.fields.length > 0
                      ? `Available dataset fields: ${activeDataset.fields.join(', ')}`
                      : undefined
                  }
                  error={outputFieldsError}
                />

                <Banner
                  tone="warning"
                  title="Partial evidence"
                  description="The report includes coverage limitations and a source reference for each row."
                />

                <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={includeSummary}
                    onChange={(e) => setIncludeSummary(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#007C76] shrink-0"
                  />
                  <span>
                    <span className="block text-[14px] font-semibold text-[#14283C]">
                      Include verification checks and exception summary
                    </span>
                    <span className="block text-[12px] text-[#526779] mt-0.5">
                      Source values are preserved; unsafe spreadsheet formula text sanitized.
                    </span>
                  </span>
                </label>

                <Button
                  variant="primary"
                  fullWidth
                  loading={generating}
                  disabled={!canCreate || !activeDataset}
                  disabledReason={
                    !canCreate
                      ? 'Operator capability (report.create) is required to generate reports.'
                      : 'Select a dataset first.'
                  }
                  onClick={() => void handleGenerate()}
                >
                  Generate {format.toUpperCase()}
                </Button>
              </div>
            </Card>

            {/* Generated reports list */}
            {reports.length > 0 && (
              <Card padding="md">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-[15px] font-semibold text-[#14283C]">Workspace reports</h2>
                  <span className="text-[12px] text-[#526779] tabular-nums">{reports.length} artifacts</span>
                </div>
                <div className="divide-y divide-[#EDF2F6]">
                  {reports.map((rep) => {
                    const isSelected = activeReport?.id === rep.id;
                    return (
                      <div
                        key={rep.id}
                        className={`py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-2.5 rounded-lg transition-colors ${
                          isSelected ? 'bg-[#EEF8F6]' : 'hover:bg-[#F9FBFC]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedReportId(rep.id);
                            setLastDownload(null);
                            navigate(`/reports/${rep.id}`);
                          }}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <p className="text-[14px] font-semibold text-[#14283C] truncate">{rep.filename}</p>
                          <p className="text-[12px] text-[#526779] mt-0.5">
                            Run {rep.run_code} · {rep.observed_rows} observed · {rep.verified_rows} verified
                          </p>
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <StatusChip
                            tone={rep.status === 'ready' ? 'success' : rep.status === 'failed' ? 'danger' : 'neutral'}
                            label={rep.status === 'ready' ? 'Ready' : rep.status === 'failed' ? 'Failed' : 'Pending'}
                          />
                          {canCreate && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Delete ${rep.filename}`}
                              onClick={() => setDeleteTarget(rep)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[#A32C39]" />
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            )}
          </div>

          {/* Right: Latest report & Provenance (Frame M09) */}
          <div className="lg:col-span-5">
            {activeReport ? (
              <Card padding="lg" className="space-y-4">
                <h2 className="text-[16px] font-semibold text-[#14283C]">Latest report</h2>

                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip
                    tone={activeReport.status === 'ready' ? 'success' : 'warning'}
                    label={activeReport.status === 'ready' ? 'Ready' : activeReport.status}
                    icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                  />
                  {activeReport.partially_verified && (
                    <StatusChip tone="warning" label="Partially verified" />
                  )}
                  {!activeReport.partially_verified && activeReport.verification === 'pass' && (
                    <StatusChip tone="success" label="Fully verified" />
                  )}
                  <StatusChip
                    tone={activeReport.include_verification_summary ? 'info' : 'neutral'}
                    label={
                      activeReport.include_verification_summary
                        ? 'Verification summary included'
                        : 'Data rows only (summary omitted)'
                    }
                  />
                </div>

                <div className="rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-4">
                  <p className="text-[15px] font-semibold text-[#14283C] font-mono break-all">
                    {activeReport.filename}
                  </p>
                  <p className="text-[12px] text-[#526779] mt-1 tabular-nums">
                    {activeReport.observed_rows} observed rows · {activeReport.verified_rows} verified
                    {activeReport.output_fields.length > 0
                      ? ` · Fields: ${activeReport.output_fields.join(', ')}`
                      : ''}
                  </p>

                  {effectivePreviewRows.length > 0 ? (
                    <div className="mt-3 overflow-x-auto rounded-lg border border-[#E5EDF2] bg-white">
                      <table className="w-full text-left border-collapse text-[12px]">
                        <thead>
                          <tr className="border-b border-[#E8EFF3] bg-[#F8FAFC] text-[#526779]">
                            <th className="py-2 px-3 font-semibold">Record</th>
                            <th className="py-2 px-3 font-semibold">Status / Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EDF2F6] text-[#14283C]">
                          {effectivePreviewRows.map((row) => (
                            <tr key={row.enquiry_id}>
                              <td className="py-2 px-3 font-semibold font-mono">{row.enquiry_id}</td>
                              <td className="py-2 px-3">{row.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="mt-3 rounded-lg border border-[#E5EDF2] bg-white px-3 py-2.5 text-[12px] text-[#526779]">
                      {reportPreviewRowsQuery.isLoading
                        ? 'Loading dataset row preview…'
                        : 'Inline row preview is unavailable for this report. Download the ready artifact below to inspect full exported contents.'}
                    </p>
                  )}
                </div>

                <div>
                  <h3 className="text-[14px] font-semibold text-[#14283C]">Provenance</h3>
                  <p className="text-[13px] text-[#526779] mt-1 tabular-nums">
                    Run {activeReport.run_code}
                    {activeReport.plan_version !== null ? ` · Plan v${activeReport.plan_version}` : ''} ·{' '}
                    {activeReport.created_at.slice(11, 16)} UTC
                  </p>
                  <p className="text-[13px] text-[#526779] mt-0.5 tabular-nums">
                    Expected count {activeReport.expected_count ?? 'Unknown'} ·{' '}
                    {activeReport.inaccessible_count ?? 'Unknown'} inaccessible
                  </p>
                </div>

                <div className="space-y-2.5 pt-1">
                  <Button
                    variant="primary"
                    fullWidth
                    leftIcon={<Download className="h-4 w-4" />}
                    loading={downloading}
                    disabled={activeReport.status !== 'ready'}
                    disabledReason="Only ready report artifacts can be downloaded."
                    onClick={() => void handleDownload(activeReport)}
                  >
                    Download {activeReport.format.toUpperCase()}
                  </Button>
                  <Button
                    variant="secondary"
                    fullWidth
                    leftIcon={<ShieldCheck className="h-4 w-4" />}
                    onClick={() => navigate(`/runs/${activeReport.run_id}/verification`)}
                  >
                    View evidence
                  </Button>
                </div>

                {lastDownload && lastDownload.report_id === activeReport.id && (
                  <div className="rounded-lg border border-[#BCE6CE] bg-[#E2F5EA]/50 p-3 text-[12px] text-[#14283C]">
                    <p className="font-semibold text-[#166B47]">
                      Download ready · SHA-256 {lastDownload.sha256.slice(0, 16)}…
                    </p>
                    <pre className="mt-2 max-h-32 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-[#3E5263] border border-[#D9E3E9]">
                      {lastDownload.content_preview}
                    </pre>
                  </div>
                )}

                <p className="text-[12px] text-[#526779]">
                  Ready artifact only · Access checked on download
                </p>
              </Card>
            ) : (
              <EmptyState
                title="No report selected"
                description="Generate a report on the left to inspect its preview, provenance, and download check."
              />
            )}
          </div>
        </div>
      )}

      <ConfirmationDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteConfirm()}
        title="Delete report artifact?"
        description={
          deleteTarget
            ? `Remove ${deleteTarget.filename} from this workspace? The underlying run evidence and extracted dataset remain intact.`
            : ''
        }
        confirmLabel="Delete report"
        tone="danger"
        loading={deleting}
      />
    </div>
  );
};
