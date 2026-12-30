import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Play, ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ClarificationRequired, isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { generateIdempotencyKey, type Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, RiskChip, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, KeyValueList, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

/**
 * Screen T03: Clarification & plan preview (/tasks/:id/plan) — Visual reference Frame M04.
 */
export const PlanPreviewPage: React.FC = () => {
  const { id: taskId } = useParams<{ id: string }>();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const canConfirm = hasCapability(capabilities, 'plan.confirm');
  const canStart = hasCapability(capabilities, 'run.start');
  const canSimulate = hasCapability(capabilities, 'simulation.create');

  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState<'confirm' | 'simulate' | 'start' | 'answer' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const taskQuery = useQuery({
    queryKey: ['task', activeWorkspaceId, taskId],
    queryFn: () => apiClient.getTask(activeWorkspaceId!, taskId!),
    enabled: Boolean(activeWorkspaceId && taskId),
  });

  const clarificationsQuery = useQuery({
    queryKey: ['clarifications', activeWorkspaceId, taskId],
    queryFn: () => apiClient.listClarifications(activeWorkspaceId!, taskId!),
    enabled: Boolean(activeWorkspaceId && taskId),
  });

  const plansQuery = useQuery({
    queryKey: ['plans', activeWorkspaceId, taskId],
    queryFn: () => apiClient.listPlans(activeWorkspaceId!, taskId!),
    enabled: Boolean(activeWorkspaceId && taskId),
  });

  const task = taskQuery.data;
  const clarifications = clarificationsQuery.data ?? [];
  const activePlan = plansQuery.data?.[0] ?? null;
  const openRequiredCount = clarifications.filter((c) => c.required && !c.answer).length;

  const handleAnswerClarification = async (questionId: string, value: string) => {
    if (!activeWorkspaceId || !taskId || !value.trim()) return;
    setProblem(null);
    setBusyAction('answer');
    try {
      await apiClient.answerClarification(activeWorkspaceId, taskId, questionId, value.trim(), {
        ifMatch: task?.revision,
        idempotencyKey: generateIdempotencyKey(),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['clarifications', activeWorkspaceId, taskId] }),
        queryClient.invalidateQueries({ queryKey: ['task', activeWorkspaceId, taskId] }),
      ]);
      pushToast({ tone: 'success', title: 'Clarification recorded' });
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmPlan = async () => {
    if (!activeWorkspaceId || !taskId || !activePlan) return;
    setProblem(null);
    setBusyAction('confirm');
    try {
      await apiClient.confirmPlan(
        activeWorkspaceId,
        taskId,
        activePlan.id,
        { digest: activePlan.digest },
        { idempotencyKey: generateIdempotencyKey(), ifMatch: activePlan.revision },
      );
      await queryClient.invalidateQueries({ queryKey: ['plans', activeWorkspaceId, taskId] });
      pushToast({
        tone: 'success',
        title: `Plan v${activePlan.version} confirmed`,
        description: 'Plan digest locked. You can now launch a reviewed run.',
      });
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunSimulation = async () => {
    if (!activeWorkspaceId || !taskId || !activePlan) return;
    setProblem(null);
    setBusyAction('simulate');
    try {
      const sim = await apiClient.createSimulation(
        activeWorkspaceId,
        { task_id: taskId, plan_id: activePlan.id, plan_digest: activePlan.digest },
        { idempotencyKey: generateIdempotencyKey() },
      );
      navigate(`/simulations/${sim.id}`);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartRun = async () => {
    if (!activeWorkspaceId || !taskId || !activePlan) return;
    setProblem(null);
    setBusyAction('start');
    try {
      const run = await apiClient.startRun(
        activeWorkspaceId,
        { task_id: taskId, plan_id: activePlan.id, plan_digest: activePlan.digest },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['runs', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Reviewed run started',
        description: 'Opening live run command center.',
      });
      navigate(`/runs/${run.id}`);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateFirstPlan = async () => {
    if (!activeWorkspaceId || !taskId || !task || openRequiredCount) return;
    setProblem(null);
    setBusyAction('confirm');
    try {
      await apiClient.generatePlan(activeWorkspaceId, taskId, {
        expectedIntentRevision: task.revision,
        idempotencyKey: generateIdempotencyKey(),
      });
      await queryClient.invalidateQueries({ queryKey: ['plans', activeWorkspaceId, taskId] });
    } catch (err) {
      if (err instanceof ClarificationRequired) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['clarifications', activeWorkspaceId, taskId] }),
          queryClient.invalidateQueries({ queryKey: ['task', activeWorkspaceId, taskId] }),
        ]);
      }
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setBusyAction(null);
    }
  };

  const isConfirmed = activePlan?.status === 'confirmed';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Review plan"
        subtitle={
          task
            ? `${task.title}${activePlan ? ` / Plan version ${activePlan.version}` : ''}`
            : 'Inspect every step before starting a real browser run.'
        }
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant={isConfirmed ? 'primary' : 'secondary'}
            leftIcon={<Play className="h-4 w-4" />}
            disabled={!canStart || !isConfirmed}
            disabledReason={
              !canStart
                ? 'Operator role is required to start runs.'
                : 'Confirm the plan digest first before starting a reviewed run.'
            }
            loading={busyAction === 'start'}
            onClick={() => void handleStartRun()}
          >
            Start reviewed run
          </Button>
        }
      />

      <Banner
        tone="info"
        title="Simulation is read-only"
        description="This preview predicts accessible effects. Starting a real run is a separate decision."
      />

      {(taskQuery.error || plansQuery.error) && (
        <InlineProblem
          problem={
            isApiError(taskQuery.error)
              ? taskQuery.error.problem
              : isApiError(plansQuery.error)
                ? plansQuery.error.problem
                : {
                    type: 'about:blank',
                    title: 'Unable to load plan',
                    status: 500,
                    detail: 'Refresh to try again.',
                    instance: `/tasks/${taskId}/plan`,
                    code: 'INTERNAL_ERROR',
                    correlation_id: 'plan-load-err',
                  }
          }
          onRetry={() => {
            void taskQuery.refetch();
            void plansQuery.refetch();
          }}
        />
      )}

      {problem && (
        <InlineProblem
          problem={problem}
          onRetry={() => {
            setProblem(null);
            void plansQuery.refetch();
          }}
        />
      )}

      {/* Clarifications Panel */}
      {clarifications.length > 0 && (
        <Card>
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Clarifications</h2>
            <StatusChip
              tone={openRequiredCount > 0 ? 'warning' : 'success'}
              label={
                openRequiredCount > 0
                  ? `${openRequiredCount} required open`
                  : 'All required answered'
              }
            />
          </div>
          <div className="space-y-3">
            {clarifications.map((q) => (
              <div
                key={q.id}
                className="rounded-[10px] border border-[#D9E3E9] bg-[#F8FAFC] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[14px] font-medium text-[#14283C]">{q.question}</p>
                  <StatusChip
                    tone={q.required ? 'warning' : 'neutral'}
                    label={q.required ? 'Required' : 'Optional'}
                  />
                </div>
                {q.answer ? (
                  <p className="text-[13px] text-[#166B47] flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Answered: {q.answer}</span>
                  </p>
                ) : (
                  <div className="space-y-2">
                    {q.options && q.options.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {q.options.map((opt) => (
                          <Button
                            key={opt}
                            variant="secondary"
                            size="sm"
                            loading={busyAction === 'answer'}
                            onClick={() => void handleAnswerClarification(q.id, opt)}
                          >
                            {opt}
                          </Button>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <TextField
                        label="Custom answer"
                        value={answerDrafts[q.id] ?? ''}
                        onChange={(e) =>
                          setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="Provide an explicit scope answer…"
                      />
                      <div className="sm:self-end">
                        <Button
                          variant="primary"
                          size="md"
                          disabled={!(answerDrafts[q.id] ?? '').trim()}
                          loading={busyAction === 'answer'}
                          onClick={() => void handleAnswerClarification(q.id, answerDrafts[q.id] ?? '')}
                        >
                          Submit answer
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Main Plan Preview Grid matching Frame M04 */}
      {plansQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <SkeletonBlock className="h-72 lg:col-span-2" />
          <SkeletonBlock className="h-72" />
        </div>
      ) : !activePlan ? (
        <EmptyState
          title="No plan generated yet"
          description="Generate a structured, bounded execution plan to review steps and risk classes before using the browser."
          action={
              <Button variant="primary" disabled={!task || openRequiredCount > 0 || clarificationsQuery.isFetching}
                loading={busyAction === 'confirm'} onClick={() => void handleGenerateFirstPlan()}>
              Generate plan
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Proposed Steps timeline */}
          <Card padding="lg" className="lg:col-span-2">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Proposed steps</h2>
            <p className="text-[13px] text-[#526779] mt-0.5">{activePlan.goal_summary}</p>

            <ol className="mt-5 space-y-3">
              {activePlan.steps.map((step, idx) => (
                <li key={step.index} className="relative flex items-start gap-3.5">
                  {idx < activePlan.steps.length - 1 && (
                    <span
                      aria-hidden="true"
                      className="absolute left-[15px] top-9 bottom-[-12px] w-px bg-[#D9E3E9]"
                    />
                  )}
                  <span className="relative z-10 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E7F0FC] text-[13px] font-semibold text-[#245B9B] tabular-nums">
                    {step.index}
                  </span>
                  <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2">
                    <div>
                      <p className="text-[14px] font-semibold text-[#14283C]">{step.title}</p>
                      <p className="text-[13px] text-[#526779] mt-0.5">{step.description}</p>
                    </div>
                    <div className="shrink-0">
                      {step.is_verification ? (
                        <StatusChip
                          tone="success"
                          label="Verify"
                          icon={<ShieldCheck className="h-3.5 w-3.5" />}
                        />
                      ) : (
                        <RiskChip risk={step.risk} />
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          {/* Review scope card */}
          <Card padding="lg" className="space-y-5">
            <div>
              <h2 className="text-[16px] font-semibold text-[#14283C]">Review scope</h2>
            </div>

            <KeyValueList
              items={[
                { label: 'Approved origin', value: activePlan.approved_origin, mono: true },
                {
                  label: 'Browser / AI',
                  value: `${(taskQuery.data?.browser_mode ?? activePlan.browser_mode) === 'local' ? 'Local' : 'Cloud'} / ${(taskQuery.data?.inference_mode ?? activePlan.inference_mode) === 'local' ? 'Local' : 'Auto'}`,
                },
                { label: 'Output', value: activePlan.output_summary },
                {
                  label: 'Plan version',
                  value: isConfirmed
                    ? `v${activePlan.version} · confirmed`
                    : `v${activePlan.version} · confirmation required`,
                },
                {
                  label: 'Plan digest',
                  value: `${activePlan.digest.slice(0, 14)}…`,
                  mono: true,
                },
                {
                  label: 'Predicted external writes',
                  value:
                    activePlan.predicted_external_writes === 0
                      ? '0 · no submit permitted'
                      : `${activePlan.predicted_external_writes} · approval required`,
                },
              ]}
            />

            <div className="space-y-2.5 pt-2 border-t border-[#E8EFF3]">
              <Button
                variant="secondary"
                size="lg"
                fullWidth
                disabled={!canSimulate || (!isPreviewMode && (!canStart || !isConfirmed))}
                disabledReason={
                  !isPreviewMode && !isConfirmed
                    ? 'Confirm the reviewed plan before simulating. Starting a real run is a separate action.'
                    : 'Operator role is required to run dry simulations.'
                }
                loading={busyAction === 'simulate'}
                onClick={() => void handleRunSimulation()}
              >
                Run dry simulation
              </Button>
              <Button
                variant="primary"
                size="lg"
                fullWidth
                disabled={!canConfirm || isConfirmed || openRequiredCount > 0}
                disabledReason={
                  isConfirmed
                    ? 'Plan is already confirmed.'
                    : openRequiredCount > 0
                      ? 'Answer all required clarifications first.'
                      : 'Operator role is required to confirm plans.'
                }
                loading={busyAction === 'confirm'}
                onClick={() => void handleConfirmPlan()}
              >
                {isConfirmed ? 'Plan confirmed' : 'Confirm plan'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
