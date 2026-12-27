import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, ShieldAlert, XCircle } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  generateIdempotencyKey,
  type FormMapping,
  type Problem,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

interface KnownInputOption {
  value: string;
  label: string;
  previewValue: string;
}

const PREVIEW_RUN_R2411 = '00000000-0000-4000-8000-000000002411';
const PREVIEW_APPROVAL_AP082 = '00000000-0000-4000-8000-000000004082';

function buildKnownInputOptions(isPreviewMode: boolean): KnownInputOption[] {
  return [
    { value: '', label: 'Select existing input…', previewValue: '' },
    {
      value: 'row.contact_email',
      label: isPreviewMode ? 'row.contact_email (ops-contact@example.test)' : 'row.contact_email',
      previewValue: isPreviewMode ? 'ops-contact@example.test' : 'row.contact_email',
    },
    {
      value: 'row.fallback_email',
      label: isPreviewMode ? 'row.fallback_email (intake-desk@example.test)' : 'row.fallback_email',
      previewValue: isPreviewMode ? 'intake-desk@example.test' : 'row.fallback_email',
    },
    {
      value: 'row.enquiry_id',
      label: isPreviewMode ? 'row.enquiry_id (ENQ-019)' : 'row.enquiry_id',
      previewValue: isPreviewMode ? 'ENQ-019' : 'row.enquiry_id',
    },
    {
      value: 'row.contact_name',
      label: isPreviewMode ? 'row.contact_name (Redacted fixture contact)' : 'row.contact_name',
      previewValue: isPreviewMode ? 'Redacted fixture contact' : 'row.contact_name',
    },
    {
      value: 'row.source',
      label: isPreviewMode ? 'row.source (Inbound web)' : 'row.source',
      previewValue: isPreviewMode ? 'Inbound web' : 'row.source',
    },
    {
      value: 'pending',
      label: 'pending (Pending)',
      previewValue: 'Pending',
    },
  ];
}

function shortRunCode(runId: string): string {
  return `R-${runId.slice(-4).toUpperCase()}`;
}

export const FormMappingPage: React.FC = () => {
  const { id: runId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, previewScenario } = useApp();
  const { pushToast } = useToast();
  const knownInputOptions = useMemo(() => buildKnownInputOptions(isPreviewMode), [isPreviewMode]);

  const [selectedMappingId, setSelectedMappingId] = useState<string | null>(null);
  const [chosenInput, setChosenInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<'confirm' | 'reject' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const canControl = hasCapability(capabilities, 'run.control');

  const runQuery = useQuery({
    queryKey: ['run', activeWorkspaceId, runId, previewScenario],
    enabled: Boolean(activeWorkspaceId && runId),
    queryFn: () => apiClient.getRun(activeWorkspaceId!, runId!),
  });

  const mappingsQuery = useQuery({
    queryKey: ['form-mappings', activeWorkspaceId, runId, previewScenario],
    enabled: Boolean(activeWorkspaceId && runId),
    queryFn: () => apiClient.listFormMappings(activeWorkspaceId!, runId!),
  });

  const mappings = useMemo(() => mappingsQuery.data ?? [], [mappingsQuery.data]);

  const activeMapping: FormMapping | null = useMemo(() => {
    if (mappings.length === 0) return null;
    if (selectedMappingId) {
      const found = mappings.find((m) => m.id === selectedMappingId);
      if (found) return found;
    }
    return mappings.find((m) => m.status === 'missing') ?? mappings.find((m) => m.status === 'proposed') ?? mappings[0];
  }, [mappings, selectedMappingId]);

  const missingRequiredCount = useMemo(
    () => mappings.filter((m) => m.required && m.status === 'missing').length,
    [mappings],
  );

  const handleSelectRow = (mapping: FormMapping) => {
    setSelectedMappingId(mapping.id);
    setChosenInput(mapping.input_reference ?? '');
    setProblem(null);
  };

  const handleUpdateMapping = async (nextStatus: 'confirmed' | 'rejected') => {
    if (!activeWorkspaceId || !activeMapping) return;
    if (nextStatus === 'confirmed' && !chosenInput) {
      pushToast({
        tone: 'warning',
        title: 'Known input required',
        description: 'Select an existing input reference before confirming. Missing values are never guessed.',
      });
      return;
    }
    setProblem(null);
    setSubmitting(nextStatus === 'confirmed' ? 'confirm' : 'reject');
    try {
      const known = knownInputOptions.find((opt) => opt.value === chosenInput);
      const updated = await apiClient.updateFormMapping(
        activeWorkspaceId,
        activeMapping.id,
        {
          input_reference: nextStatus === 'confirmed' ? chosenInput : null,
          preview_value:
            nextStatus === 'confirmed' ? (known?.previewValue || activeMapping.preview_value || chosenInput) : null,
          status: nextStatus,
        },
        {
          ifMatch: formatQuotedEtag(activeMapping.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['form-mappings', activeWorkspaceId, runId] });
      pushToast({
        tone: nextStatus === 'confirmed' ? 'success' : 'info',
        title: nextStatus === 'confirmed' ? `${updated.field_label} mapping confirmed` : `${updated.field_label} rejected`,
        description: 'Form filling and external form submission remain separate actions.',
      });
    } catch (err) {
      if (isApiError(err)) {
        setProblem(err.problem);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to update mapping' });
      }
    } finally {
      setSubmitting(null);
    }
  };

  if (runQuery.isLoading || mappingsQuery.isLoading) {
    return (
      <div className="space-y-5">
        <SkeletonBlock className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-8 h-[420px]" />
          <SkeletonBlock className="lg:col-span-4 h-[420px]" />
        </div>
      </div>
    );
  }

  const err = runQuery.error ?? mappingsQuery.error;
  if (err) {
    return (
      <div className="space-y-4">
        <PageHeader title="Review field mappings" />
        {isApiError(err) ? (
          <InlineProblem
            problem={err.problem}
            onRetry={() => {
              void runQuery.refetch();
              void mappingsQuery.refetch();
            }}
          />
        ) : (
          <Banner tone="danger" title="Failed to load form mappings" />
        )}
      </div>
    );
  }

  const run = runQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Review field mappings"
        subtitle={`${run?.task_title ?? 'CRM intake'} · Step 3 of 6 · Run ${run ? shortRunCode(run.id) : ''}`}
        meta={<SyntheticDataNotice />}
        actions={
          <>
            <Button
              variant="secondary"
              leftIcon={<ArrowLeft className="h-4 w-4" />}
              onClick={() => navigate(run ? `/runs/${run.id}` : '/runs')}
            >
              Back to run
            </Button>
            {run?.status === 'awaiting_approval' && (
              <Button
                variant="primary"
                onClick={() =>
                  navigate(
                    isPreviewMode && run.id === PREVIEW_RUN_R2411
                      ? `/approvals/${PREVIEW_APPROVAL_AP082}`
                      : '/approvals',
                  )
                }
              >
                Open approval
              </Button>
            )}
          </>
        }
      />

      {problem && (
        <InlineProblem
          problem={problem}
          onRetry={() => {
            setProblem(null);
            void mappingsQuery.refetch();
          }}
        />
      )}

      {/* Missing required field banner matching M07 */}
      {missingRequiredCount > 0 && (
        <Banner
          tone="warning"
          title={`${missingRequiredCount} required field ${missingRequiredCount === 1 ? 'is' : 'are'} missing`}
          description="Provide a known input or reject this mapping. Confirming a field does not submit the form."
        />
      )}

      {mappings.length === 0 ? (
        <EmptyState
          title="No form mappings for this run"
          description="This run does not include interactive form-fill steps."
          action={
            <Button variant="secondary" onClick={() => navigate(run ? `/runs/${run.id}` : '/runs')}>
              Return to run
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Proposed mappings table + Correct mapping card */}
          <div className="lg:col-span-8 space-y-5">
            <Card padding="md">
              <h2 className="text-[16px] font-semibold text-[#14283C] mb-3">Proposed mappings</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-[#E8EFF3] text-[12px] text-[#526779]">
                      <th className="py-2.5 pr-4 font-medium">Form field</th>
                      <th className="py-2.5 pr-4 font-medium">Input reference</th>
                      <th className="py-2.5 pr-4 font-medium">Confidence</th>
                      <th className="py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3F6]">
                    {mappings.map((mapping) => {
                      const isSelected = activeMapping?.id === mapping.id;
                      const statusChip =
                        mapping.status === 'confirmed' ? (
                          <StatusChip tone="success" label="Confirmed" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />
                        ) : mapping.status === 'missing' ? (
                          <StatusChip tone="danger" label="Missing" icon={<ShieldAlert className="h-3.5 w-3.5" />} />
                        ) : mapping.status === 'rejected' ? (
                          <StatusChip tone="neutral" label="Rejected" icon={<XCircle className="h-3.5 w-3.5" />} />
                        ) : (
                          <StatusChip tone="info" label="Proposed" />
                        );

                      return (
                        <tr
                          key={mapping.id}
                          onClick={() => handleSelectRow(mapping)}
                          className={`transition-colors cursor-pointer ${
                            isSelected ? 'bg-[#DBF4EF]/40' : 'hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <td className="py-3 pr-4 font-semibold text-[#14283C]">
                            {mapping.field_label}
                            {mapping.required && (
                              <span className="ml-1 text-[11px] font-normal text-[#526779]">(required)</span>
                            )}
                          </td>
                          <td className="py-3 pr-4 font-mono text-[12px] text-[#3E5263]">
                            {mapping.input_reference ?? 'Not supplied'}
                          </td>
                          <td className="py-3 pr-4 tabular-nums text-[#526779]">
                            {mapping.confidence !== null ? `${mapping.confidence}%` : '—'}
                          </td>
                          <td className="py-3">{statusChip}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* Correct mapping card matching M07 */}
            {activeMapping && (
              <Card padding="md">
                <h2 className="text-[16px] font-semibold text-[#14283C]">Correct mapping</h2>
                <p className="text-[12px] text-[#526779] mt-0.5">
                  Editing{' '}
                  <span className="font-semibold text-[#14283C]">
                    {activeMapping.required ? `Required ${activeMapping.field_label.toLowerCase()} field` : activeMapping.field_label}
                  </span>{' '}
                  (revision {activeMapping.revision}).
                </p>

                <div className="mt-4 flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="flex-1">
                    <Select
                      label={
                        activeMapping.required
                          ? `Required ${activeMapping.field_label.toLowerCase()} field`
                          : `${activeMapping.field_label} input reference`
                      }
                      value={chosenInput}
                      onChange={(e) => setChosenInput(e.target.value)}
                      options={knownInputOptions.map((o) => ({ value: o.value, label: o.label }))}
                      disabled={!canControl}
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="primary"
                      onClick={() => void handleUpdateMapping('confirmed')}
                      loading={submitting === 'confirm'}
                      disabled={!canControl || !chosenInput}
                      disabledReason={
                        !canControl
                          ? 'Requires run.control permission'
                          : 'Select an existing input reference first'
                      }
                    >
                      Confirm mapping
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void handleUpdateMapping('rejected')}
                      loading={submitting === 'reject'}
                      disabled={!canControl}
                      disabledReason="Requires run.control permission"
                    >
                      Reject
                    </Button>
                  </div>
                </div>
              </Card>
            )}
          </div>

          {/* Right: Form preview matching M07 */}
          <Card className="lg:col-span-4 h-fit" padding="md">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Form preview</h2>
            <p className="text-[12px] text-[#526779] mt-0.5 mb-4">Authorized fixture · no external submit</p>

            <div className="space-y-3.5">
              {mappings.map((field) => {
                const isMissing = field.required && field.status === 'missing';
                return (
                  <div key={field.id}>
                    <label className="block text-[12px] font-medium text-[#14283C] mb-1">
                      {field.field_label}
                      {field.required ? ' (required)' : ''}
                    </label>
                    <div
                      className={`rounded-lg border px-3 py-2 text-[13px] ${
                        isMissing
                          ? 'border-[#E5B8BD] bg-[#FFFBFB] text-[#A32C39]'
                          : 'border-[#D9E3E9] bg-[#F8FAFC] text-[#14283C]'
                      }`}
                    >
                      {field.preview_value ?? (field.status === 'rejected' ? 'Rejected (excluded)' : 'Missing')}
                    </div>
                    {isMissing && (
                      <p role="alert" className="mt-1 text-[12px] font-medium text-[#A32C39]">
                        {field.field_label} is required. No guessed value.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-5 pt-4 border-t border-[#E8EFF3]">
              <Button
                variant="secondary"
                fullWidth
                disabled
                disabledReason="External form submission requires a separate approval decision."
              >
                Submit requires approval
              </Button>
              <p className="mt-2 text-[12px] text-[#526779]">Form filling and submission are separate actions.</p>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
