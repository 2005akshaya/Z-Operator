import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { formatTimestamp, type AuditEvent } from '../../shared/types/contracts';
import { Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip, type SemanticTone } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { GovernanceNav } from './GovernanceNav';

function outcomeTone(outcome: AuditEvent['outcome']): SemanticTone {
  if (outcome === 'allowed') return 'success';
  if (outcome === 'denied' || outcome === 'revoked') return 'danger';
  return 'info';
}

export const AuditLogPage: React.FC = () => {
  const { apiClient, activeWorkspaceId } = useApp();
  const [resourceKind, setResourceKind] = useState<string>('all');

  const query = useQuery({
    queryKey: ['audit-events', activeWorkspaceId, resourceKind],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) =>
      apiClient.listAuditEvents(
        activeWorkspaceId!,
        resourceKind === 'all' ? undefined : { resource_kind: resourceKind },
        { signal },
      ),
  });

  const errorProblem = query.error instanceof ApiError ? query.error.problem : null;
  const events = query.data?.items ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        subtitle="Immutable, redacted record of authorization decisions, approvals, revocations, and policy changes"
        meta={<SyntheticDataNotice />}
        actions={
          <Select
            label="Filter by resource"
            hideLabel
            aria-label="Filter audit events by resource kind"
            value={resourceKind}
            onChange={(e) => setResourceKind(e.target.value)}
            options={[
              { value: 'all', label: 'All resources' },
              { value: 'run', label: 'Runs' },
              { value: 'task', label: 'Tasks' },
              { value: 'workflow', label: 'Workflows' },
              { value: 'schedule', label: 'Schedules' },
              { value: 'approval', label: 'Approvals' },
              { value: 'credential', label: 'Credentials' },
              { value: 'device', label: 'Devices' },
              { value: 'member', label: 'Members' },
              { value: 'policy', label: 'Policies' },
              { value: 'provider', label: 'Providers' },
            ]}
            className="w-44"
          />
        }
      />

      <GovernanceNav />

      <Banner
        tone="info"
        title="Append-only and redacted"
        description="Audit records cannot be edited or deleted from the workspace UI. Secrets, tokens, and restricted payloads are never stored."
      />

      {errorProblem && <InlineProblem problem={errorProblem} onRetry={() => void query.refetch()} />}

      {query.isLoading ? (
        <Card>
          <SkeletonBlock className="h-40 w-full" />
        </Card>
      ) : events.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title="No matching audit events"
          description="Authorization events for the selected resource filter will appear here as actions occur."
        />
      ) : (
        <Card padding="none">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E8EFF3] bg-[#F8FAFC] text-[12px] font-medium text-[#526779]">
                  <th className="py-3 pl-5 pr-4">Time</th>
                  <th className="py-3 pr-4">Actor</th>
                  <th className="py-3 pr-4">Operation</th>
                  <th className="py-3 pr-4">Outcome</th>
                  <th className="py-3 pr-4">Summary</th>
                  <th className="py-3 pr-5">Correlation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-3 pl-5 pr-4 text-[#526779] tabular-nums whitespace-nowrap">
                      {formatTimestamp(ev.occurred_at)}
                    </td>
                    <td className="py-3 pr-4 font-medium text-[#14283C] whitespace-nowrap">{ev.actor_label}</td>
                    <td className="py-3 pr-4 font-mono text-[12px] text-[#14283C] whitespace-nowrap">
                      {ev.operation}
                    </td>
                    <td className="py-3 pr-4">
                      <StatusChip tone={outcomeTone(ev.outcome)} label={ev.outcome} />
                    </td>
                    <td className="py-3 pr-4 text-[#526779] max-w-md">
                      <p>{ev.summary}</p>
                      {ev.reason_code && (
                        <span className="font-mono text-[11px] text-[#6E8293]">{ev.reason_code}</span>
                      )}
                    </td>
                    <td className="py-3 pr-5 font-mono text-[11px] text-[#526779] whitespace-nowrap">
                      {ev.correlation_id.slice(0, 14)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};
