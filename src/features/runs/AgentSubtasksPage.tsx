import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Cpu,
  FileCheck2,
  GitBranch,
  Play,
  ShieldAlert,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { hasCapability } from '../../shared/security/rbac';
import type { AgentSubtask } from '../../shared/types/contracts';
import { formatTimestamp, generateIdempotencyKey } from '../../shared/types/contracts';
import { ApiError } from '../../shared/api/client';
import { Button } from '../../shared/ui/Button';
import { Input, Select } from '../../shared/ui/FormControls';
import { InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import {
  Card,
  EmptyState,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const AGENT_TONE: Record<AgentSubtask['status'], 'success' | 'info' | 'neutral' | 'warning'> = {
  completed: 'success',
  failed: 'warning',
  running: 'info',
  waiting: 'neutral',
  cancelled: 'warning',
};

const AGENT_LABEL: Record<AgentSubtask['status'], string> = {
  completed: 'Completed',
  failed: 'Failed',
  running: 'Running',
  waiting: 'Waiting',
  cancelled: 'Cancelled',
};

export const AgentSubtasksPage: React.FC = () => {
  const { id: routeRunId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient, isPreviewMode } = useApp();
  const { pushToast } = useToast();

  const canCreateCorrection = hasCapability(capabilities, 'correction.create');

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  // Embedded Frame M20 Teach-by-Correction quick panel state
  const [incorrectMapping, setIncorrectMapping] = useState('invoice_date ← received_date');
  const [correctMapping, setCorrectMapping] = useState('invoice_date ← issue_date');
  const [persistence, setPersistence] = useState<'reusable_rule' | 'one_time_fix'>('reusable_rule');
  const [scopeLabel, setScopeLabel] = useState('Invoice site · invoice task only');
  const [submittingMode, setSubmittingMode] = useState<'reusable_rule' | 'one_time_fix' | null>(null);

  const runsQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'agents-picker'],
    queryFn: ({ signal }) => apiClient.listRuns(activeWorkspaceId!, { limit: 15 }, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const runs = useMemo(() => runsQuery.data?.items ?? [], [runsQuery.data?.items]);

  const activeRunId = useMemo(() => {
    if (routeRunId && runs.some((r) => r.id === routeRunId)) return routeRunId;
    return routeRunId ?? runs[0]?.id ?? null;
  }, [routeRunId, runs]);

  const activeRunQuery = useQuery({
    queryKey: ['run', activeWorkspaceId, activeRunId],
    queryFn: ({ signal }) => apiClient.getRun(activeWorkspaceId!, activeRunId!, { signal }),
    enabled: Boolean(activeWorkspaceId && activeRunId),
  });

  const agentsQuery = useQuery({
    queryKey: ['run-agents', activeWorkspaceId, activeRunId],
    queryFn: ({ signal }) => apiClient.listRunAgents(activeWorkspaceId!, activeRunId!, { signal }),
    enabled: Boolean(activeWorkspaceId && activeRunId),
  });

  const modelRoutesQuery = useQuery({
    queryKey: ['run-model-routes', activeWorkspaceId, activeRunId],
    queryFn: ({ signal }) => apiClient.listRunModelRoutes(activeWorkspaceId!, activeRunId!, { signal }),
    enabled: Boolean(activeWorkspaceId && activeRunId),
  });

  const evidenceQuery = useQuery({
    queryKey: ['run-evidence', activeWorkspaceId, activeRunId],
    queryFn: ({ signal }) => apiClient.getRunEvidence(activeWorkspaceId!, activeRunId!, { signal }),
    enabled: Boolean(activeWorkspaceId && activeRunId),
  });

  const agents = useMemo(() => agentsQuery.data ?? [], [agentsQuery.data]);
  const modelRoutes = useMemo(() => modelRoutesQuery.data ?? [], [modelRoutesQuery.data]);
  const evidence = useMemo(() => evidenceQuery.data ?? [], [evidenceQuery.data]);

  const supervisor = useMemo(
    () => agents.find((a) => a.role.toLowerCase() === 'supervisor') ?? null,
    [agents],
  );
  const specialists = useMemo(
    () => agents.filter((a) => a.role.toLowerCase() !== 'supervisor'),
    [agents],
  );

  const inspectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? specialists[0] ?? supervisor ?? null,
    [agents, selectedAgentId, specialists, supervisor],
  );

  const runCode = activeRunId ? `R-${activeRunId.slice(-4)}` : isPreviewMode ? 'R-2408' : 'No active run';

  const handleQuickCorrection = async (mode: 'reusable_rule' | 'one_time_fix') => {
    if (!activeWorkspaceId || !activeRunId) return;
    setActionProblem(null);
    setSubmittingMode(mode);
    try {
      await apiClient.createCorrection(
        activeWorkspaceId,
        {
          run_id: activeRunId,
          incorrect_mapping: incorrectMapping.trim(),
          correct_mapping: correctMapping.trim(),
          persistence: mode,
          scope_label: scopeLabel.trim() || 'Scoped run task only',
          site_origin: isPreviewMode ? 'invoices.example.test' : undefined,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['corrections', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: mode === 'reusable_rule' ? 'Correction proposed for review' : 'One-time fix saved',
        description:
          mode === 'reusable_rule'
            ? 'Test and approval required before this rule can be promoted to a skill.'
            : 'Applied to this run only without modifying reusable skills.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to submit correction' });
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  if (runsQuery.isLoading || agentsQuery.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Agent collaboration & correction"
          subtitle="Specialists inherit the parent scope."
        />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.9fr)]">
          <SkeletonBlock className="h-[460px]" />
          <SkeletonBlock className="h-[460px]" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agent collaboration & correction"
        subtitle={`Run ${runCode} / Specialists inherit the parent scope`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {runs.length > 0 && (
              <Select
                label="Select run"
                hideLabel
                aria-label="Select run to inspect specialist agents"
                value={activeRunId ?? ''}
                onChange={(e) => navigate(`/runs/${e.target.value}/agents`)}
                options={runs.map((r) => ({
                  value: r.id,
                  label: `R-${r.id.slice(-4)} · ${r.task_title}`,
                }))}
              />
            )}
            {activeRunId && (
              <Button variant="secondary" onClick={() => navigate(`/runs/${activeRunId}`)}>
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Live run</span>
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate('/corrections')}>
              <span>All corrections</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        }
      />

      <SyntheticDataNotice />

      {agentsQuery.isError && (
        <InlineProblem
          problem={agentsQuery.error instanceof ApiError ? agentsQuery.error.problem : null}
          fallbackMessage="Unable to load specialist agent subtasks for this run."
          onRetry={() => void agentsQuery.refetch()}
        />
      )}

      {actionProblem && (
        <InlineProblem
          problem={actionProblem.problem}
          onRetry={() => setActionProblem(null)}
        />
      )}

      {/* Frame M20 Two-Column Layout */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,0.9fr)] items-start">
        {/* Left: Specialist Orchestration DAG + Model Routes + Evidence */}
        <div className="space-y-6">
          <Card
            title="Specialist orchestration"
            subtitle="No direct browser dispatch from AI suggestions"
            actions={
              activeRunQuery.data && (
                <StatusBadge
                  tone={
                    activeRunQuery.data.status === 'completed'
                      ? 'success'
                      : activeRunQuery.data.status === 'running'
                        ? 'info'
                        : activeRunQuery.data.status === 'cancelled'
                          ? 'warning'
                          : 'neutral'
                  }
                  label={`Parent run: ${activeRunQuery.data.status}`}
                />
              )
            }
          >
            {agents.length === 0 ? (
              <EmptyState
                icon={<GitBranch className="h-6 w-6" />}
                title="No specialist subtasks recorded for this run"
                description="Select a run with multi-agent orchestration (such as R-2408) to inspect the bounded Supervisor and specialist hierarchy."
              />
            ) : (
              <div className="space-y-5">
                {/* Supervisor root node */}
                <div className="flex flex-col items-center">
                  <button
                    type="button"
                    onClick={() => supervisor && setSelectedAgentId(supervisor.id)}
                    className={`w-full max-w-[300px] rounded-[12px] bg-[#11263A] px-5 py-4 text-left text-white shadow-sm transition-transform cursor-pointer ${
                      inspectedAgent?.id === supervisor?.id ? 'ring-2 ring-[#007C76] ring-offset-2' : ''
                    }`}
                  >
                    <p className="text-[15px] font-semibold">
                      {supervisor?.label ?? 'Supervisor'}
                    </p>
                    <p className="mt-1 text-[12px] text-[#A9C2D3]">
                      {supervisor?.scope_note ?? 'Parent plan · finite scope'}
                    </p>
                  </button>

                  {/* Connector stem */}
                  <div className="h-6 w-px bg-[#C7D5DF]" aria-hidden="true" />
                  <div className="hidden sm:block h-px w-1/2 bg-[#C7D5DF]" aria-hidden="true" />
                </div>

                {/* Bounded Specialists 2x2 Grid */}
                <div className="grid gap-4 sm:grid-cols-2">
                  {specialists.map((agent) => {
                    const isSelected = inspectedAgent?.id === agent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => setSelectedAgentId(agent.id)}
                        className={`rounded-[12px] border p-4 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#007C76] bg-[#F4FBF9]'
                            : 'border-[#D9E3E9] bg-white hover:border-[#B5C8D4]'
                        }`}
                      >
                        <p className="text-[15px] font-semibold text-[#14283C]">{agent.label}</p>
                        <div className="mt-2">
                          <StatusBadge
                            tone={AGENT_TONE[agent.status]}
                            label={AGENT_LABEL[agent.status]}
                          />
                        </div>
                        <p className="mt-2.5 text-[12px] text-[#526779]">{agent.scope_note}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Selected specialist inspector */}
                {inspectedAgent && (
                  <div className="rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-3.5 text-[12px] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#14283C]">
                        Selected agent: {inspectedAgent.label}
                      </span>
                      <StatusBadge
                        tone={AGENT_TONE[inspectedAgent.status]}
                        label={AGENT_LABEL[inspectedAgent.status]}
                      />
                    </div>
                    <p className="text-[#3E5568]">
                      Role: <strong className="capitalize text-[#14283C]">{inspectedAgent.role}</strong> · Bounded subtask inheriting parent plan and origin permissions.
                    </p>
                    <p className="text-[#526779]">
                      Scope constraint: <strong className="text-[#14283C]">{inspectedAgent.scope_note}</strong>
                    </p>
                  </div>
                )}

                {/* Frame M20 Cancellation Propagation Notice */}
                <div className="rounded-[10px] border border-[#C7DCF6] bg-[#EEF5FD] px-4 py-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#245B9B]">
                    <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Parent cancellation propagates</span>
                  </div>
                  <p className="mt-1 text-[12px] text-[#355A86]">
                    Unknown effects are reconciled before additional dispatch.
                  </p>
                </div>
              </div>
            )}
          </Card>

          {/* Model Route Attribution (GET /runs/{id}/model-routes) */}
          <Card
            title="Model route attribution"
            subtitle="Actual free-tier/local routing recorded per specialist step."
          >
            {modelRoutes.length === 0 ? (
              <p className="text-[13px] text-[#526779]">No model routes recorded for this run.</p>
            ) : (
              <div className="overflow-x-auto rounded-[10px] border border-[#D9E3E9]">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wide text-[#526779]">
                    <tr>
                      <th className="px-3.5 py-2">Stage</th>
                      <th className="px-3.5 py-2">Model</th>
                      <th className="px-3.5 py-2">Location</th>
                      <th className="px-3.5 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EDF2F6]">
                    {modelRoutes.map((route) => (
                      <tr key={route.id}>
                        <td className="px-3.5 py-2.5 font-medium text-[#14283C]">
                          <span className="inline-flex items-center gap-1.5">
                            <Cpu className="h-3.5 w-3.5 text-[#007C76]" aria-hidden="true" />
                            {route.step_title}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[12px] text-[#14283C]">
                          {route.model_key}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <StatusBadge
                            tone={route.location === 'local' ? 'success' : 'info'}
                            label={route.location}
                          />
                        </td>
                        <td className="px-3.5 py-2.5 text-[12px] text-[#526779]">{route.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Linked Evidence Receipts (GET /runs/{id}/evidence) */}
          <Card
            title="Linked evidence receipts"
            subtitle="Redacted provenance linked to specialist verification."
            actions={
              activeRunId && (
                <Link
                  to={`/runs/${activeRunId}/verification`}
                  className="text-[12px] font-medium text-[#007C76] hover:underline"
                >
                  Open full verification
                </Link>
              )
            }
          >
            {evidence.length === 0 ? (
              <p className="text-[13px] text-[#526779]">No evidence artifacts attached yet.</p>
            ) : (
              <ul className="divide-y divide-[#EDF2F6]">
                {evidence.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#14283C]">
                        <FileCheck2 className="h-3.5 w-3.5 text-[#007C76]" aria-hidden="true" />
                        <span>{item.title}</span>
                      </p>
                      <p className="text-[12px] text-[#526779]">{item.summary}</p>
                    </div>
                    <span className="font-mono text-[11px] text-[#526779] tabular-nums">
                      {formatTimestamp(item.captured_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {/* Right: Frame M20 Teach by Correction Panel */}
        <Card
          title="Teach by correction"
          subtitle="Make a scoped improvement, not automatic learning"
        >
          <div className="space-y-4">
            <div>
              <label
                htmlFor="agent-incorrect-mapping"
                className="block text-[13px] font-semibold text-[#14283C] mb-1.5"
              >
                Incorrect field mapping
              </label>
              <div className="rounded-[10px] border border-[#F5C6CB] bg-[#FDEEEF] p-3">
                <input
                  id="agent-incorrect-mapping"
                  type="text"
                  value={incorrectMapping}
                  disabled={!canCreateCorrection}
                  onChange={(e) => setIncorrectMapping(e.target.value)}
                  className="w-full bg-transparent text-[14px] font-semibold text-[#A32C39] focus:outline-none disabled:opacity-75"
                />
                <p className="mt-0.5 text-[12px] text-[#A32C39]/80">Current proposed mapping</p>
              </div>
            </div>

            <div>
              <label
                htmlFor="agent-correct-mapping"
                className="block text-[13px] font-semibold text-[#14283C] mb-1.5"
              >
                Correct mapping
              </label>
              <div className="rounded-[10px] border border-[#B4E6DD] bg-[#EAF8F2] p-3">
                <input
                  id="agent-correct-mapping"
                  type="text"
                  value={correctMapping}
                  disabled={!canCreateCorrection}
                  onChange={(e) => setCorrectMapping(e.target.value)}
                  className="w-full bg-transparent text-[14px] font-semibold text-[#18794E] focus:outline-none disabled:opacity-75"
                />
                <p className="mt-0.5 text-[12px] text-[#18794E]/80">User-proposed semantic field</p>
              </div>
            </div>

            <Select
              label="Persistence"
              value={persistence}
              disabled={!canCreateCorrection}
              onChange={(e) =>
                setPersistence(e.target.value as 'reusable_rule' | 'one_time_fix')
              }
              options={[
                { value: 'reusable_rule', label: 'Reusable rule · requires review' },
                { value: 'one_time_fix', label: 'One-time fix only' },
              ]}
            />

            <Input
              label="Scope"
              value={scopeLabel}
              disabled={!canCreateCorrection}
              onChange={(e) => setScopeLabel(e.target.value)}
            />

            <div className="space-y-2.5 pt-1">
              <Button
                variant="primary"
                className="w-full"
                disabled={!canCreateCorrection}
                loading={submittingMode === 'reusable_rule'}
                onClick={() => void handleQuickCorrection('reusable_rule')}
              >
                Propose correction
              </Button>
              <Button
                variant="secondary"
                className="w-full"
                disabled={!canCreateCorrection}
                loading={submittingMode === 'one_time_fix'}
                onClick={() => void handleQuickCorrection('one_time_fix')}
              >
                One-time fix only
              </Button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[#526779]">
              <span>Test and approval required before applying a reusable skill.</span>
              <Link to="/corrections" className="shrink-0 font-medium text-[#007C76] hover:underline">
                Queue
              </Link>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
};
