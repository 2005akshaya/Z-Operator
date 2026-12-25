import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { formatTimestamp } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Banner, InlineProblem, RiskChip, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, MetricCard, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';

/**
 * Screen T04: Dry-run simulation result (/simulations/:id) — Visual reference Frame M04.
 */
export const SimulationResultPage: React.FC = () => {
  const { id: simulationId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId } = useApp();

  const simQuery = useQuery({
    queryKey: ['simulation', activeWorkspaceId, simulationId],
    queryFn: () => apiClient.getSimulation(activeWorkspaceId!, simulationId!),
    enabled: Boolean(activeWorkspaceId && simulationId),
  });

  const sim = simQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dry-run simulation result"
        subtitle={
          sim
            ? `${sim.plan_version ? 'Plan version '+sim.plan_version : 'Simulation'} · Read-only preview created ${formatTimestamp(sim.created_at)}`
            : 'Inspect predicted effects without writing to external sites.'
        }
        meta={
          <>
            <SyntheticDataNotice />
            {sim && (
              <StatusChip
                tone={sim.status === 'ready' ? 'success' : 'warning'}
                label={sim.status === 'ready' ? 'Read-only preview ready' : 'Blocked by quota'}
                icon={<ShieldCheck className="h-3.5 w-3.5" />}
              />
            )}
          </>
        }
        actions={
          sim ? (
            <Button
              variant="primary"
              leftIcon={<ArrowLeft className="h-4 w-4" />}
              onClick={() => sim.task_id ? navigate(`/tasks/${sim.task_id}/plan`) : navigate(-1)}
            >
              Return to plan review
            </Button>
          ) : undefined
        }
      />

      <Banner
        tone="info"
        title="Zero external writes performed"
        description="Dry-run simulation is strictly read-only. Launching a real browser run requires confirming the plan separately."
      />

      {simQuery.error && isApiError(simQuery.error) && (
        <InlineProblem problem={simQuery.error.problem} onRetry={() => void simQuery.refetch()} />
      )}

      {simQuery.isLoading ? (
        <div className="space-y-4">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-52" />
        </div>
      ) : sim ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <MetricCard
              label="External writes performed"
              value={sim.external_writes_performed}
              detail="Guaranteed 0 in dry-run mode"
            />
            <MetricCard
              label="Predicted accessible items"
              value={sim.predicted_item_count}
              detail="Based on last observed snapshot"
            />
            <MetricCard
              label="Predicted real-run writes"
              value={sim.predicted_writes}
              detail={
                sim.predicted_writes === 0
                  ? 'Read-only scope'
                  : 'Separate human approval required'
              }
            />
          </div>

          <Card padding="none">
            <div className="px-5 py-4 border-b border-[#E8EFF3]">
              <h2 className="text-[16px] font-semibold text-[#14283C]">Predicted effects & diffs</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-[#F4F7FA] text-[#526779] border-b border-[#D9E3E9]">
                  <tr>
                    <th className="px-5 py-3 font-medium">Record</th>
                    <th className="px-4 py-3 font-medium">Field</th>
                    <th className="px-4 py-3 font-medium">Before</th>
                    <th className="px-4 py-3 font-medium">Predicted after</th>
                    <th className="px-5 py-3 font-medium">Risk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8EFF3]">
                  {sim.diffs.map((row) => (
                    <tr key={`${row.record_id}-${row.field}`}>
                      <td className="px-5 py-3 font-mono font-medium text-[#14283C]">{row.record_id}</td>
                      <td className="px-4 py-3 text-[#526779]">{row.field}</td>
                      <td className="px-4 py-3 text-[#526779]">{row.before}</td>
                      <td className="px-4 py-3 font-medium text-[#14283C]">{row.after}</td>
                      <td className="px-5 py-3">
                        <RiskChip risk={row.risk} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <h2 className="text-[15px] font-semibold text-[#14283C] mb-3">Assumptions</h2>
              <ul className="space-y-2 text-[13px] text-[#526779] list-disc list-inside">
                {sim.assumptions.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </Card>
            <Card>
              <h2 className="text-[15px] font-semibold text-[#14283C] mb-3">Known limitations</h2>
              <ul className="space-y-2 text-[13px] text-[#895213] list-disc list-inside">
                {sim.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
};
