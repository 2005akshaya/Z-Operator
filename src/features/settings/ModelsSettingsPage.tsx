import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import {
  formatQuotedEtag,
  type InferenceMode,
  type ModelRoutingPreferenceMode,
  type ProviderConnection,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { RadioCardGroup, Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip, type SemanticTone } from '../../shared/ui/StatusIndicators';
import { Card, PageHeader, ProgressBar, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function providerStatusTone(status: ProviderConnection['verification_status']): SemanticTone {
  if (status === 'ready') return 'success';
  if (status === 'policy_blocked') return 'warning';
  return 'neutral';
}

function providerStatusLabel(status: ProviderConnection['verification_status']): string {
  if (status === 'ready') return 'Ready';
  if (status === 'policy_blocked') return 'Unavailable';
  return 'Unverified';
}

export const ModelsSettingsPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canManageProviders =
    isPreviewMode ||
    hasCapability(capabilities, 'provider.manage') ||
    hasCapability(capabilities, 'workspace.manage');
  const canReadRuns =
    isPreviewMode ||
    hasCapability(capabilities, 'run.read') ||
    hasCapability(capabilities, 'audit.read');
  const prefScope = canManageProviders ? 'workspace' : 'member';

  const prefQuery = useQuery({
    queryKey: ['model-preferences', activeWorkspaceId, prefScope],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.getModelPreferences(activeWorkspaceId!, { scope: prefScope }, { signal }),
  });

  const modelsQuery = useQuery({
    queryKey: ['model-availability', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listModelAvailability(activeWorkspaceId!, undefined, { signal }),
  });

  const providersQuery = useQuery({
    queryKey: ['providers', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && canManageProviders,
    queryFn: ({ signal }) => apiClient.listProviders(activeWorkspaceId!, { signal }),
  });

  const quotaQuery = useQuery({
    queryKey: ['quota', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.getQuota(activeWorkspaceId!, undefined, { signal }),
  });

  const runsQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'latest-route'],
    enabled: Boolean(activeWorkspaceId) && canReadRuns,
    queryFn: ({ signal }) => apiClient.listRuns(activeWorkspaceId!, { limit: 1 }, { signal }),
  });

  const [draftRoutingMode, setDraftRoutingMode] = useState<ModelRoutingPreferenceMode | null>(null);
  const [draftExplicitModelId, setDraftExplicitModelId] = useState<string | null>(null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const routingMode: ModelRoutingPreferenceMode =
    draftRoutingMode ?? prefQuery.data?.preference ?? 'local_inference';
  const explicitModelId: string = draftExplicitModelId ?? prefQuery.data?.model_id ?? '';

  const savePreferenceMutation = useMutation({
    mutationFn: () => {
      const inferenceMode: InferenceMode =
        routingMode === 'local_inference' ? 'local' : routingMode === 'intelligent_auto' ? 'auto' : 'local';
      return apiClient.updateModelPreferences(
        activeWorkspaceId!,
        {
          scope: prefScope,
          preference: routingMode,
          model_id: routingMode === 'explicit_model' ? explicitModelId || null : prefQuery.data?.model_id ?? null,
          inference_mode: inferenceMode,
          allowed_providers: prefQuery.data?.allowed_providers ?? ['ollama'],
        },
        prefQuery.data ? { ifMatch: formatQuotedEtag(prefQuery.data.revision) } : undefined,
      );
    },
    onSuccess: (updated) => {
      setActionProblem(null);
      setDraftRoutingMode(null);
      setDraftExplicitModelId(null);
      void queryClient.invalidateQueries({ queryKey: ['model-preferences', activeWorkspaceId, prefScope] });
      pushToast({
        tone: 'success',
        title: 'Routing preference saved',
        description: `Active preference: ${updated.preference.replace(/_/g, ' ')} (free-only enforced).`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const verifyProviderMutation = useMutation({
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['providers', activeWorkspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['model-availability', activeWorkspaceId] });
    },
    mutationFn: (provider: string) => apiClient.verifyProvider(activeWorkspaceId!, provider),
    onSuccess: (updated) => {
      setActionProblem(null);
      pushToast({
        tone: updated.verification_status === 'ready' ? 'success' : 'warning',
        title: updated.verification_status === 'ready' ? `Verified ${updated.label}` : `${updated.label} is unavailable`,
        description: `Current status: ${providerStatusLabel(updated.verification_status)}.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const toggleProviderMutation = useMutation({
    mutationFn: (item: ProviderConnection) =>
      apiClient.updateProvider(
        activeWorkspaceId!,
        item.provider,
        {
          enabled: !item.enabled,
          allowed_classes: item.allowed_classes,
        },
        { ifMatch: formatQuotedEtag(item.revision) },
      ),
    onSuccess: (updated) => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['providers', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: `${updated.label} ${updated.enabled ? 'enabled' : 'disabled'}`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const errorProblem =
    actionProblem?.problem ??
    (prefQuery.error instanceof ApiError
      ? prefQuery.error.problem
      : providersQuery.error instanceof ApiError
        ? providersQuery.error.problem
        : null);

  const latestRunId = runsQuery.data?.items[0]?.id ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Models & inference"
        subtitle="Select eligible routing with a strict free-only budget."
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant="primary"
            loading={savePreferenceMutation.isPending}
            disabled={prefQuery.isLoading}
            onClick={() => savePreferenceMutation.mutate()}
          >
            Save preference
          </Button>
        }
      />

      <Banner
        tone="success"
        title="Free-only mode is active"
        description="Unavailable or exhausted models block execution. No paid fallback. Public tasks can use a verified cloud provider when your preferences allow it."
      />

      {!isPreviewMode && (
        <Card title="Website tools on this device" subtitle="Chrome and Edge · Personal browser tasks">
          <p className="text-sm text-[#526779]">
            Open a permitted HTTPS page to read its title, headings and links. Review the results before downloading JSON.
            Reading and drafting steps on Windows do not require a local model.
          </p>
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-semibold text-[#007C76]">Set up the reader and background form tasks</summary>
            <ol className="my-3 list-decimal space-y-2 pl-5">
              <li><a href="/z-operator-reader.zip" download className="underline">Download the companion</a> and extract the ZIP.</li>
              <li>In browser extensions, turn on developer mode. Choose Load unpacked and select the extension folder.</li>
              <li>Open the extension on a page you can read. Choose fields and click Read selected fields.</li>
              <li>For personal form tasks on Windows, install Python 3.12, run install-browser.cmd and register the extension ID with setup.cmd. Open Background form task on the authorized site. Draft steps using the example format or enter them manually. Enable scripts only for trusted sites. Simple same-path login forms support manual sign-in. Keep the browser running and review the exact submission within two minutes.</li>
              <li>For device pairing, use the extension ID under Companion setup when running setup.cmd.</li>
            </ol>
          </details>
        </Card>
      )}

      {errorProblem && (
        <InlineProblem
          problem={errorProblem}
          onRetry={() => {
            setActionProblem(null);
            void prefQuery.refetch();
            void providersQuery.refetch();
            void quotaQuery.refetch();
          }}
        />
      )}

      {prefQuery.isLoading ? (
        <Card>
          <SkeletonBlock className="h-24 w-full" />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-5">
            <Card title="Routing preferences">
              <div className="space-y-4">
                <RadioCardGroup<ModelRoutingPreferenceMode>
                  name="model-routing-preference"
                  legend="Inference routing mode"
                  columns={1}
                  value={routingMode}
                  onChange={setDraftRoutingMode}
                  options={[
                    {
                      value: 'intelligent_auto',
                      title: 'Intelligent auto',
                      description: 'Select eligible capability within privacy policy.',
                    },
                    {
                      value: 'local_inference',
                      title: isPreviewMode ? 'Local inference' : 'Block cloud inference',
                      description: isPreviewMode ? 'Keep model processing on the approved device.' : 'AI planning stays off. Manual browser tools remain available.',
                    },
                    {
                      value: 'explicit_model',
                      title: 'Explicit model',
                      description: 'Use a selected configured model or block.',
                    },
                  ]}
                />

                {routingMode === 'explicit_model' && (
                  <Select
                    label="Explicit eligible model"
                    value={explicitModelId}
                    onChange={(e) => setDraftExplicitModelId(e.target.value)}
                    options={[
                      { value: '', label: 'Select a configured model…' },
                      ...(modelsQuery.data?.items ?? []).filter(m => isPreviewMode || m.provider !== 'ollama').map((m) => ({
                        value: m.id,
                        label: `${m.model_key} (${m.provider} · ${m.availability})`,
                      })),
                    ]}
                  />
                )}
              </div>
            </Card>

            <Card
              title="Server providers"
              subtitle="Enabling a provider saves a preference. Only a successful model check confirms availability."
            >
              {!canManageProviders ? (
                <p className="text-[13px] text-[#526779]">
                  Server provider connections are managed by workspace owners and admins. Your personal routing preference above applies to your runs.
                </p>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E8EFF3] text-[12px] font-medium text-[#526779]">
                      <th className="py-2 pr-4">Provider / model</th>
                      <th className="py-2 pr-4">Locality & scope</th>
                      <th className="py-2 pr-4">Availability</th>
                      {canManageProviders && <th className="py-2 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                    {(providersQuery.data?.items ?? []).filter(p => isPreviewMode || p.provider !== 'ollama').map((p) => (
                      <tr key={p.provider}>
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-[#14283C]">{p.label}</p>
                          <p className="text-[12px] text-[#526779]">{p.quota_summary}</p>
                          {!isPreviewMode && p.verification_status !== 'ready' && (
                            <p className="text-[12px] text-[#526779]">
                              {p.provider === 'ollama' ? 'Verify on your device in the reader.' : p.provider === 'groq' ? 'Enable, then verify for public planning. Verification uses one free request.' : 'Live checks unavailable on this server.'}
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-[#526779]">
                          <span className="capitalize">{p.locality}</span> · {p.allowed_classes.join(', ')}
                        </td>
                        <td className="py-3 pr-4">
                          <StatusChip
                            tone={providerStatusTone(p.verification_status)}
                            label={providerStatusLabel(p.verification_status)}
                            icon={
                              p.verification_status === 'ready' ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <ShieldAlert className="h-3.5 w-3.5" />
                              )
                            }
                          />
                        </td>
                        {canManageProviders && (
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="secondary"
                                size="sm"
                                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                                loading={
                                  verifyProviderMutation.isPending &&
                                  verifyProviderMutation.variables === p.provider
                                }
                                disabled={verifyProviderMutation.isPending || toggleProviderMutation.isPending}
                                onClick={() => verifyProviderMutation.mutate(p.provider)}
                              >
                                Verify
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={
                                  toggleProviderMutation.isPending &&
                                  toggleProviderMutation.variables?.provider === p.provider
                                }
                                disabled={verifyProviderMutation.isPending || toggleProviderMutation.isPending}
                                onClick={() => toggleProviderMutation.mutate(p)}
                              >
                                {p.enabled ? 'Disable' : 'Enable'}
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </Card>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <Card title="Free resource windows">
              <div className="space-y-4">
                {(quotaQuery.data ?? []).map((q) => {
                  const consumed = Number.parseFloat(q.consumed);
                  const hardLimit = Number.parseFloat(q.hard_limit);
                  const displayName =
                    q.resource === 'local_model_calls'
                      ? 'Local model calls'
                      : q.resource === 'cloud_free_calls'
                        ? 'Cloud free quota'
                        : q.resource === 'browser_seconds'
                          ? 'Browser seconds'
                          : q.resource.replace(/_/g, ' ');
                  return (
                    <ProgressBar
                      key={`${q.provider}-${q.resource}`}
                      label={displayName}
                      value={consumed}
                      max={hardLimit}
                      valueText={`${consumed} / ${hardLimit}`}
                    />
                  );
                })}
              </div>

              <div className="mt-6 space-y-3">
                <Banner
                  tone="info"
                  title="Actual routing is recorded"
                  description="View the run's model route and reason."
                />
                {latestRunId && (
                  <Link to={`/runs/${latestRunId}`} className="block">
                    <Button variant="secondary" fullWidth>
                      Inspect model route
                    </Button>
                  </Link>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
};
