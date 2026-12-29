import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Edit3,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  StopCircle,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { hasCapability } from '../../shared/security/rbac';
import type { DigitalEmployee } from '../../shared/types/contracts';
import {
  formatQuotedEtag,
  formatTimestamp,
  generateIdempotencyKey,
} from '../../shared/types/contracts';
import { ApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { Button } from '../../shared/ui/Button';
import { Input, Select, Textarea } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import {
  Card,
  ConfirmDialog,
  EmptyState,
  Modal,
  PageHeader,
  SkeletonBlock,
} from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

const EMPLOYEE_STATUS_TONE: Record<DigitalEmployee['status'], 'success' | 'warning' | 'neutral' | 'danger'> = {
  active: 'success',
  paused: 'warning',
  draft: 'neutral',
  stopped: 'danger',
};

const EMPLOYEE_STATUS_LABEL: Record<DigitalEmployee['status'], string> = {
  active: 'Active',
  paused: 'Paused',
  draft: 'Draft',
  stopped: 'Stopped',
};

export const EmployeesPage: React.FC = () => {
  const { id: routeEmployeeId } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode, queryClient } = useApp();
  const { pushToast } = useToast();

  const canManageEmployees = hasCapability(capabilities, 'employee.manage');

  const [selectedId, setSelectedId] = useState<string | null>(routeEmployeeId ?? null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const [newSiteOrigin, setNewSiteOrigin] = useState(isPreviewMode ? 'crm.example.test' : '');
  const [newWorkflowVersionId, setNewWorkflowVersionId] = useState('');
  const [newRemainingChecks, setNewRemainingChecks] = useState('10');
  const [newMaxSteps, setNewMaxSteps] = useState('40');
  const [newMaxItems, setNewMaxItems] = useState('500');
  const [creating, setCreating] = useState(false);

  // Edit modal
  const [editingEmployee, setEditingEmployee] = useState<DigitalEmployee | null>(null);
  const [editName, setEditName] = useState('');
  const [editGoal, setEditGoal] = useState('');
  const [editMaxSteps, setEditMaxSteps] = useState('40');
  const [editMaxItems, setEditMaxItems] = useState('500');
  const [savingEdit, setSavingEdit] = useState(false);

  // Stop confirmation
  const [stopTarget, setStopTarget] = useState<DigitalEmployee | null>(null);

  const employeesQuery = useQuery({
    queryKey: ['employees', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listEmployees(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const skillsQuery = useQuery({
    queryKey: ['skills', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listSkills(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const workflowsQuery = useQuery({
    queryKey: ['workflows', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, {}, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, {}, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const employees = useMemo(() => employeesQuery.data?.items ?? [], [employeesQuery.data?.items]);
  const skills = useMemo(() => skillsQuery.data?.items ?? [], [skillsQuery.data?.items]);
  const workflows = useMemo(() => workflowsQuery.data?.items ?? [], [workflowsQuery.data?.items]);
  const sites = useMemo(() => (sitesQuery.data?.items ?? []).filter((s) => s.enabled), [sitesQuery.data?.items]);

  const publishedVersionOptions = useMemo(() => {
    return workflows
      .filter((w) => w.status !== 'archived')
      .flatMap((w) => {
        if (w.published_versions && w.published_versions.length > 0) {
          return w.published_versions.map((pv) => ({
            value: pv.id,
            label: `${w.name} (v${pv.version})`,
          }));
        }
        if (w.latest_version_id && w.published_version_number && w.latest_version_number === w.published_version_number) {
          return [{ value: w.latest_version_id, label: `${w.name} (v${w.published_version_number})` }];
        }
        if (isPreviewMode && w.latest_version_id) {
          return [{ value: w.latest_version_id, label: `${w.name} (v${w.latest_version_number})` }];
        }
        return [];
      });
  }, [workflows, isPreviewMode]);

  const effectiveSelectedId = useMemo(() => {
    if (routeEmployeeId && employees.some((e) => e.id === routeEmployeeId)) {
      return routeEmployeeId;
    }
    if (selectedId && employees.some((e) => e.id === selectedId)) {
      return selectedId;
    }
    return employees[0]?.id ?? null;
  }, [employees, routeEmployeeId, selectedId]);

  const activeEmployee = useMemo(
    () => employees.find((e) => e.id === effectiveSelectedId) ?? null,
    [employees, effectiveSelectedId],
  );

  const employeeRunsQuery = useQuery({
    queryKey: ['employee-runs', activeWorkspaceId, activeEmployee?.id],
    queryFn: ({ signal }) => apiClient.listEmployeeRuns(activeWorkspaceId!, activeEmployee!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && activeEmployee?.id),
  });

  const employeeRuns = employeeRunsQuery.data ?? [];

  const handleSelectEmployee = (emp: DigitalEmployee) => {
    setSelectedId(emp.id);
    setActionProblem(null);
    navigate(`/employees/${emp.id}`, { replace: true });
  };

  const openCreateEmployeeModal = () => {
    setActionProblem(null);
    setNewWorkflowVersionId(publishedVersionOptions[0]?.value ?? '');
    setNewSiteOrigin(sites[0]?.origin ?? (isPreviewMode ? 'crm.example.test' : ''));
    setCreateOpen(true);
  };

  const openEditModal = (emp: DigitalEmployee) => {
    setEditingEmployee(emp);
    setEditName(emp.name);
    setEditGoal(emp.goal);
    setEditMaxSteps(String(emp.max_steps ?? 40));
    setEditMaxItems(String(emp.max_items ?? 500));
    setActionProblem(null);
  };

  const handleStatusChange = async (emp: DigitalEmployee, nextStatus: DigitalEmployee['status']) => {
    if (!activeWorkspaceId) return;
    setActionProblem(null);
    setBusyId(emp.id);
    try {
      await apiClient.updateEmployee(
        activeWorkspaceId,
        emp.id,
        { status: nextStatus },
        {
          ifMatch: formatQuotedEtag(emp.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['employees', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: `Duty ${EMPLOYEE_STATUS_LABEL[nextStatus].toLowerCase()}`,
        description: `${emp.name} is now ${EMPLOYEE_STATUS_LABEL[nextStatus].toLowerCase()}.`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to update duty status' });
      }
    } finally {
      setBusyId(null);
      setStopTarget(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !editingEmployee) return;
    if (!editName.trim() || !editGoal.trim()) {
      setActionProblem(inputProblem('Enter both a duty name and scoped objective.'));
      return;
    }
    if (!Number.isInteger(Number(editMaxItems)) || Number(editMaxItems) < 1 || Number(editMaxItems) > 500 ||
        !Number.isInteger(Number(editMaxSteps)) || Number(editMaxSteps) < 1 || Number(editMaxSteps) > 60) {
      setActionProblem(inputProblem('Enter whole numbers from 1 to 500 for items and 1 to 60 for steps.'));
      return;
    }
    setActionProblem(null);
    setSavingEdit(true);
    try {
      await apiClient.updateEmployee(
        activeWorkspaceId,
        editingEmployee.id,
        {
          name: editName.trim(),
          goal: editGoal.trim(),
          max_steps: Number(editMaxSteps),
          max_items: Number(editMaxItems),
        },
        {
          ifMatch: formatQuotedEtag(editingEmployee.revision),
          idempotencyKey: generateIdempotencyKey(),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ['employees', activeWorkspaceId] });
      setEditingEmployee(null);
      pushToast({ tone: 'success', title: 'Duty profile updated' });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Failed to update duty profile' });
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    if (!newName.trim() || !newGoal.trim()) {
      setActionProblem(inputProblem('Enter both a duty name and scoped objective.'));
      return;
    }
    const chosenVerId =
      publishedVersionOptions.find((opt) => opt.value === newWorkflowVersionId)?.value ??
      publishedVersionOptions[0]?.value ??
      '';
    const chosenSiteOrigin = newSiteOrigin || sites[0]?.origin || (isPreviewMode ? 'crm.example.test' : '');
    if (!chosenVerId) {
      setActionProblem(
        inputProblem('A digital employee must reference a published workflow version. Create and publish a workflow first.'),
      );
      return;
    }
    if (!chosenSiteOrigin) {
      setActionProblem(
        inputProblem('Authorize at least one workspace site origin before creating a digital employee.'),
      );
      return;
    }

    if (!Number.isInteger(Number(newMaxItems)) || Number(newMaxItems) < 1 || Number(newMaxItems) > 500 ||
        !Number.isInteger(Number(newMaxSteps)) || Number(newMaxSteps) < 1 || Number(newMaxSteps) > 60) {
      setActionProblem(inputProblem('Enter whole numbers from 1 to 500 for items and 1 to 60 for steps.'));
      return;
    }
    setActionProblem(null);
    setCreating(true);
    try {
      const created = await apiClient.createEmployee(
        activeWorkspaceId,
        {
          name: newName.trim(),
          goal: newGoal.trim(),
          workflow_version_id: chosenVerId,
          site_origin: chosenSiteOrigin,
          remaining_checks: Math.max(1, Math.min(100, Number.parseInt(newRemainingChecks, 10) || 10)),
          max_steps: Number(newMaxSteps),
          max_items: Number(newMaxItems),
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['employees', activeWorkspaceId] });
      setCreateOpen(false);
      setNewName('');
      setNewGoal('');
      setSelectedId(created.id);
      navigate(`/employees/${created.id}`, { replace: true });
      pushToast({
        tone: 'success',
        title: 'Duty profile created as draft',
        description: 'Review scope and finite limits before activating this digital employee.',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setActionProblem(err);
      } else {
        pushToast({ tone: 'danger', title: 'Unable to create digital employee' });
      }
    } finally {
      setCreating(false);
    }
  };

  const attachedSkills = useMemo(() => {
    if (!activeEmployee) return [];
    return skills.filter((s) => activeEmployee.skill_ids.includes(s.id));
  }, [activeEmployee, skills]);

  if (employeesQuery.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Digital employees"
          subtitle="Finite, scoped recurring duties and reviewed reusable skills."
        />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.9fr)]">
          <SkeletonBlock className="h-96" />
          <SkeletonBlock className="h-96" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Digital employees"
        subtitle="Finite, scoped recurring duties and reviewed reusable skills."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => navigate('/skills')}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>Skill library</span>
            </Button>
            {canManageEmployees && (
              <Button variant="primary" onClick={openCreateEmployeeModal}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New employee</span>
              </Button>
            )}
          </div>
        }
      />

      <SyntheticDataNotice />

      {!canManageEmployees && (
        <Banner
          tone="info"
          title="Read-only duty visibility"
          description="Your active role can inspect scoped duties, finite limits, and linked runs. Operator permission is required to create, edit, pause, or activate digital employees."
        />
      )}

      {employeesQuery.isError && (
        <InlineProblem
          problem={employeesQuery.error instanceof ApiError ? employeesQuery.error.problem : null}
          fallbackMessage="Unable to load digital employee duty profiles."
          onRetry={() => void employeesQuery.refetch()}
        />
      )}

      {actionProblem && (
        <InlineProblem
          problem={actionProblem.problem}
          onRetry={() => {
            setActionProblem(null);
            void employeesQuery.refetch();
          }}
        />
      )}

      {/* Primary Frame M17 Two-Column Layout */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.9fr)] items-start">
        {/* Left: Duty Profiles & Scope Inspector */}
        <div className="space-y-6">
          <Card title="Duty profiles">
            {employees.length === 0 ? (
              <EmptyState
                icon={<Bot className="h-6 w-6" />}
                title="No digital employees configured"
                description="Create a finite, scoped duty profile linked to an approved workflow version. Every duty inherits workspace permissions and explicit site limits."
                action={
                  canManageEmployees ? (
                    <Button variant="primary" onClick={openCreateEmployeeModal}>
                      New employee
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="space-y-4">
                {employees.map((emp) => {
                  const isSelected = emp.id === activeEmployee?.id;
                  const isBusy = busyId === emp.id;
                  return (
                    <div
                      key={emp.id}
                      className={`rounded-[12px] border p-4 transition-colors ${
                        isSelected
                          ? 'border-[#007C76] bg-[#F4FBF9]'
                          : 'border-[#D9E3E9] bg-white hover:border-[#B5C8D4]'
                      }`}
                    >
                      <div className="flex items-start gap-3.5">
                        <div
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[#E3F5F2] text-[14px] font-semibold text-[#00645F]"
                          aria-hidden="true"
                        >
                          {emp.initials}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-[15px] font-semibold text-[#14283C]">{emp.name}</h3>
                            <StatusBadge
                              tone={EMPLOYEE_STATUS_TONE[emp.status]}
                              label={EMPLOYEE_STATUS_LABEL[emp.status]}
                            />
                          </div>
                          <p className="mt-1 text-[13px] text-[#526779]">{emp.summary_line}</p>
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-2.5">
                        <Button
                          variant={isSelected ? 'primary' : 'secondary'}
                          size="sm"
                          onClick={() => handleSelectEmployee(emp)}
                        >
                          Review scope
                        </Button>

                        {canManageEmployees && emp.status === 'active' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={isBusy}
                            onClick={() => void handleStatusChange(emp, 'paused')}
                          >
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Pause duty</span>
                          </Button>
                        )}

                        {canManageEmployees && (emp.status === 'paused' || emp.status === 'draft') && (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openEditModal(emp)}
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit duty</span>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              loading={isBusy}
                              onClick={() => void handleStatusChange(emp, 'active')}
                            >
                              <Play className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{emp.status === 'draft' ? 'Activate duty' : 'Resume duty'}</span>
                            </Button>
                          </>
                        )}

                        {canManageEmployees && emp.status !== 'stopped' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setStopTarget(emp)}
                          >
                            <StopCircle className="h-3.5 w-3.5 text-[#A32C39]" aria-hidden="true" />
                            <span className="text-[#A32C39]">Stop</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Selected Duty Scope & Linked Runs Inspector */}
          {activeEmployee && (
            <Card
              title={`Scope & recent runs · ${activeEmployee.name}`}
              subtitle="Finite authority inherited from workspace permissions, site scope, and approved workflow version."
              actions={
                <StatusBadge
                  tone={EMPLOYEE_STATUS_TONE[activeEmployee.status]}
                  label={EMPLOYEE_STATUS_LABEL[activeEmployee.status]}
                />
              }
            >
              <div className="space-y-5">
                <p className="text-[13px] text-[#3E5568]">{activeEmployee.goal}</p>

                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-3.5">
                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-[#526779]">
                      Approved site
                    </dt>
                    <dd className="mt-1 font-mono text-[12px] font-medium text-[#14283C] break-all">
                      {activeEmployee.site_origin}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-[#526779]">
                      Workflow version
                    </dt>
                    <dd className="mt-1 text-[13px] font-medium text-[#14283C]">
                      {activeEmployee.workflow_version_label}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-[#526779]">
                      Check budget
                    </dt>
                    <dd className="mt-1 text-[13px] font-medium text-[#14283C] tabular-nums">
                      {activeEmployee.remaining_checks !== null
                        ? `${activeEmployee.remaining_checks} remaining`
                        : 'Bounded per run / schedule'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-[#526779]">
                      Run caps
                    </dt>
                    <dd className="mt-1 text-[13px] font-medium text-[#14283C] tabular-nums">
                      {activeEmployee.max_steps} steps · {activeEmployee.max_items} items
                    </dd>
                  </div>
                </dl>

                {/* Attached reviewed skills */}
                <div>
                  <div className="flex items-center justify-between">
                    <h4 className="text-[13px] font-semibold text-[#14283C]">Assigned reviewed skills</h4>
                    <Link
                      to="/skills"
                      className="text-[12px] font-medium text-[#007C76] hover:underline"
                    >
                      Manage skill versions
                    </Link>
                  </div>
                  {attachedSkills.length === 0 ? (
                    <p className="mt-1.5 text-[12px] text-[#526779]">
                      No custom skills attached. This duty uses the workflow version steps only.
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {attachedSkills.map((sk) => (
                        <Link
                          key={sk.id}
                          to={`/skills/${sk.id}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9E3E9] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[#14283C] hover:border-[#007C76]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#18794E]" aria-hidden="true" />
                          <span>{sk.name}</span>
                          <span className="text-[#526779]">v{sk.latest_version_number}</span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Linked runs */}
                <div>
                  <h4 className="text-[13px] font-semibold text-[#14283C] mb-2">
                    Recent linked runs
                  </h4>
                  {employeeRunsQuery.isLoading ? (
                    <SkeletonBlock className="h-24" />
                  ) : employeeRuns.length === 0 ? (
                    <p className="rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] px-3.5 py-3 text-[12px] text-[#526779]">
                      No runs recorded for this duty profile yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-[10px] border border-[#D9E3E9]">
                      <table className="w-full text-left text-[13px]">
                        <thead className="border-b border-[#E5EDF2] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wide text-[#526779]">
                          <tr>
                            <th className="px-3.5 py-2.5">Task</th>
                            <th className="px-3.5 py-2.5">Status</th>
                            <th className="px-3.5 py-2.5">Verification</th>
                            <th className="px-3.5 py-2.5">Updated</th>
                            <th className="px-3.5 py-2.5 text-right">Inspect</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EDF2F6]">
                          {employeeRuns.map((run) => (
                            <tr key={run.id} className="hover:bg-[#F8FAFC]">
                              <td className="px-3.5 py-2.5 font-medium text-[#14283C]">
                                {run.task_title}
                              </td>
                              <td className="px-3.5 py-2.5">
                                <StatusBadge
                                  tone={
                                    run.status === 'completed'
                                      ? 'success'
                                      : run.status === 'failed'
                                        ? 'danger'
                                        : run.status === 'running'
                                          ? 'info'
                                          : 'warning'
                                  }
                                  label={run.status}
                                />
                              </td>
                              <td className="px-3.5 py-2.5">
                                <StatusBadge
                                  tone={
                                    run.verification === 'pass'
                                      ? 'success'
                                      : run.verification === 'fail'
                                        ? 'danger'
                                        : 'neutral'
                                  }
                                  label={run.verification}
                                />
                              </td>
                              <td className="px-3.5 py-2.5 text-[12px] text-[#526779] tabular-nums">
                                {formatTimestamp(run.updated_at)}
                              </td>
                              <td className="px-3.5 py-2.5 text-right">
                                <Link
                                  to={`/history/${run.id}`}
                                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#007C76] hover:underline"
                                >
                                  <span>Replay</span>
                                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}
        </div>

        {/* Right: Approved Skill Library Summary Card (Frame M17 right column) */}
        <Card
          title="Approved skill library"
          subtitle="Versioned rules · no foundation-model retraining"
        >
          {skillsQuery.isLoading ? (
            <SkeletonBlock className="h-48" />
          ) : skills.length === 0 ? (
            <p className="text-[13px] text-[#526779]">
              No scoped skills registered in this workspace yet.
            </p>
          ) : (
            <div className="space-y-3">
              {skills.map((skill) => (
                <Link
                  key={skill.id}
                  to={`/skills/${skill.id}`}
                  className="block rounded-[10px] border border-[#E5EDF2] bg-[#F8FAFC] p-3.5 hover:border-[#007C76] hover:bg-[#F4FBF9] transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[14px] font-semibold text-[#14283C]">{skill.name}</p>
                  </div>
                  <p className="mt-0.5 text-[12px] text-[#526779]">{skill.subtitle}</p>
                  <div className="mt-2.5">
                    <StatusBadge
                      tone={
                        skill.status === 'approved'
                          ? 'success'
                          : skill.status === 'draft'
                            ? 'warning'
                            : 'neutral'
                      }
                      label={
                        skill.status === 'approved'
                          ? 'Approved'
                          : skill.status === 'draft'
                            ? 'Draft'
                            : skill.status === 'disabled'
                              ? 'Disabled'
                              : 'Archived'
                      }
                    />
                  </div>
                </Link>
              ))}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-[#E8EFF3] space-y-3">
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => navigate('/skills')}
            >
              Review versions
            </Button>
            <p className="flex items-start gap-2 text-[12px] text-[#526779]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#007C76] mt-0.5" aria-hidden="true" />
              <span>Each duty inherits current permissions, site scope and finite limits.</span>
            </p>
          </div>
        </Card>
      </div>

      {/* Create Digital Employee Modal */}
      <Modal
        open={createOpen}
        title="New digital employee"
        description="Define a finite recurring duty linked to an authorized workflow version. New duties start as draft."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateEmployee} noValidate className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          {!workflowsQuery.isLoading && publishedVersionOptions.length === 0 && (
            <Banner
              tone="warning"
              title="Published workflow version required"
              description="Create and publish a workflow version before binding a digital employee duty."
            />
          )}
          <Input
            label="Duty name"
            required
            placeholder="e.g., Weekly enquiry reconciliation assistant"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Textarea
            label="Scoped objective"
            required
            rows={3}
            placeholder="Describe what this duty checks and which outputs it prepares."
            value={newGoal}
            onChange={(e) => setNewGoal(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Workflow version"
              value={
                publishedVersionOptions.find((opt) => opt.value === newWorkflowVersionId)?.value ??
                publishedVersionOptions[0]?.value ??
                ''
              }
              onChange={(e) => setNewWorkflowVersionId(e.target.value)}
              options={
                publishedVersionOptions.length > 0
                  ? publishedVersionOptions
                  : [{ value: '', label: 'No published workflows available' }]
              }
            />
            <Select
              label="Approved site origin"
              value={newSiteOrigin || sites[0]?.origin || ''}
              onChange={(e) => setNewSiteOrigin(e.target.value)}
              options={
                sites.length > 0
                  ? sites.map((s) => ({ value: s.origin, label: s.origin }))
                  : isPreviewMode
                    ? [{ value: 'crm.example.test', label: 'crm.example.test' }]
                    : [{ value: '', label: 'No approved site origins configured' }]
              }
            />
          </div>
          {!isPreviewMode && <p className="text-sm">These limits apply to each run. Set the number of runs in Schedules.</p>}
          <div className={isPreviewMode ? 'grid gap-4 sm:grid-cols-3' : 'grid gap-4 sm:grid-cols-2'}>
            {isPreviewMode && <Input
              label="Check budget"
              type="number"
              min={1}
              max={100}
              value={newRemainingChecks}
              onChange={(e) => setNewRemainingChecks(e.target.value)}
            />}
            <Input
              label="Max steps"
              type="number"
              min={1}
              max={60}
              value={newMaxSteps}
              onChange={(e) => setNewMaxSteps(e.target.value)}
            />
            <Input
              label="Max items"
              type="number"
              min={1}
              max={500}
              value={newMaxItems}
              onChange={(e) => setNewMaxItems(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={creating || workflowsQuery.isLoading || sitesQuery.isLoading}
              disabled={!publishedVersionOptions.length || (!sites.length && !isPreviewMode)}>
              Create draft duty
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Duty Modal */}
      <Modal
        open={Boolean(editingEmployee)}
        title="Edit duty profile"
        description="Update objective or finite run limits. Permissions remain bounded by workspace policy."
        onClose={() => setEditingEmployee(null)}
      >
        <form onSubmit={handleSaveEdit} noValidate className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <Input
            label="Duty name"
            required
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
          />
          <Textarea
            label="Scoped objective"
            required
            rows={3}
            value={editGoal}
            onChange={(e) => setEditGoal(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Max steps"
              type="number"
              min={1}
              max={60}
              value={editMaxSteps}
              onChange={(e) => setEditMaxSteps(e.target.value)}
            />
            <Input
              label="Max items"
              type="number"
              min={1}
              max={500}
              value={editMaxItems}
              onChange={(e) => setEditMaxItems(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setEditingEmployee(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={savingEdit}>
              Save duty
            </Button>
          </div>
        </form>
      </Modal>

      {/* Stop Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(stopTarget)}
        tone="danger"
        title={`Stop "${stopTarget?.name ?? 'duty'}"?`}
        description="Stopping this digital employee halts future scheduled duty checks. Historical runs and verified evidence remain intact."
        confirmLabel="Stop duty"
        loading={Boolean(stopTarget && busyId === stopTarget.id)}
        onCancel={() => setStopTarget(null)}
        onConfirm={() => {
          if (stopTarget) {
            void handleStatusChange(stopTarget, 'stopped');
          }
        }}
      />
    </div>
  );
};
