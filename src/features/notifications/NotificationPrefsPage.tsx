import React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { formatQuotedEtag, type NotificationPreference } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const NotificationPrefsPage: React.FC = () => {
  const { apiClient, activeWorkspaceId } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['notification-preferences', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listNotificationPreferences(activeWorkspaceId!, { signal }),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      pref,
      enabled,
      frequency,
    }: {
      pref: NotificationPreference;
      enabled: boolean;
      frequency: 'instant' | 'digest';
    }) =>
      apiClient.updateNotificationPreference(
        activeWorkspaceId!,
        pref.channel,
        {
          enabled,
          config: { ...pref.config, frequency },
        },
        { ifMatch: formatQuotedEtag(pref.revision) },
      ),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['notification-preferences', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: `${updated.label} updated`,
        description: updated.enabled
          ? `Active (${updated.config.frequency} delivery).`
          : 'Channel paused.',
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Channel update blocked',
        description: err instanceof ApiError ? err.problem.detail : 'Unable to save preference.',
      });
    },
  });

  const errorProblem = query.error instanceof ApiError ? query.error.problem : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notification preferences"
        subtitle="Manage recipient-scoped delivery channels and cadence"
        meta={<SyntheticDataNotice />}
        actions={
          <Link to="/notifications">
            <Button variant="secondary" leftIcon={<ArrowLeft className="h-4 w-4" />}>
              Back to inbox
            </Button>
          </Link>
        }
      />

      <Banner
        tone="info"
        title="In-app inbox is the active pilot channel"
        description="External email and signed webhook delivery are conditional in free-only mode and remain disabled until verified endpoints are configured."
      />

      {errorProblem && <InlineProblem problem={errorProblem} onRetry={() => void query.refetch()} />}

      {query.isLoading ? (
        <Card>
          <SkeletonBlock className="h-16 w-full" />
          <SkeletonBlock className="mt-3 h-16 w-full" />
        </Card>
      ) : (
        <div className="space-y-4">
          {(query.data ?? []).map((pref) => (
            <Card key={pref.channel}>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[#14283C]">{pref.label}</h2>
                    {pref.available ? (
                      <StatusChip
                        tone={pref.enabled ? 'success' : 'neutral'}
                        label={pref.enabled ? 'Enabled' : 'Paused'}
                      />
                    ) : (
                      <StatusChip tone="warning" label="Conditional · Unverified" />
                    )}
                  </div>
                  <p className="text-[13px] text-[#526779]">{pref.availability_note}</p>
                  {pref.config.target_label && (
                    <p className="text-[12px] text-[#6E8293]">Destination: {pref.config.target_label}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <Select
                    label={`${pref.label} delivery cadence`}
                    hideLabel
                    aria-label={`${pref.label} delivery cadence`}
                    value={pref.config.frequency}
                    disabled={!pref.available || updateMutation.isPending}
                    onChange={(e) =>
                      updateMutation.mutate({
                        pref,
                        enabled: pref.enabled,
                        frequency: e.target.value as 'instant' | 'digest',
                      })
                    }
                    options={[
                      { value: 'instant', label: 'Instant' },
                      { value: 'digest', label: 'Daily digest' },
                    ]}
                    className="w-36"
                  />
                  <Button
                    variant={pref.enabled ? 'secondary' : 'primary'}
                    size="sm"
                    disabled={!pref.available || updateMutation.isPending}
                    disabledReason={!pref.available ? pref.availability_note : undefined}
                    onClick={() =>
                      updateMutation.mutate({
                        pref,
                        enabled: !pref.enabled,
                        frequency: pref.config.frequency,
                      })
                    }
                  >
                    {pref.enabled ? 'Pause' : 'Enable'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};
