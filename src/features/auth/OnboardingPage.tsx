import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Cpu, Globe, Laptop, ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { formatQuotedEtag, generateIdempotencyKey, type Pairing, type Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { RadioCardGroup, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, PlaneBadge, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, PageHeader, ProgressBar, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

type StepNumber = 1 | 2 | 3 | 4;

/**
 * Screen A03: Setup & pairing (/onboarding) — Visual references M01 & M22.
 * Covers workspace setup, free-only model availability check, local companion device pairing,
 * and approved site scope review.
 */
export const OnboardingPage: React.FC = () => {
  const {
    apiClient,
    activeWorkspace,
    activeWorkspaceId,
    capabilities,
    isPreviewMode,
    selectWorkspace,
    refreshWorkspaces,
    refreshWorkspaceMembership,
  } = useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [step, setStep] = useState<StepNumber>(1);
  const [assigningOpsRoles, setAssigningOpsRoles] = useState(false);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceNameError, setWorkspaceNameError] = useState<string | undefined>();
  const [workspaceKind, setWorkspaceKind] = useState<'individual' | 'organization'>('organization');
  const [creatingWs, setCreatingWs] = useState(false);

  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [confirmFingerprint, setConfirmFingerprint] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingSkipped, setPairingSkipped] = useState(false);

  const [problem, setProblem] = useState<Problem | null>(null);

  const modelsQuery = useQuery({
    queryKey: ['models', 'availability', activeWorkspaceId],
    queryFn: () => apiClient.listModelAvailability(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId) && step >= 2,
  });

  const quotaQuery = useQuery({
    queryKey: ['quota', activeWorkspaceId],
    queryFn: () => apiClient.getQuota(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId) && step >= 2,
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    queryFn: () => apiClient.listSites(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId) && step >= 4,
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', activeWorkspaceId],
    queryFn: () => apiClient.listDevices(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId) && step >= 3 &&
      (capabilities.includes('workspace.manage') || capabilities.includes('device.manage') || capabilities.includes('run.read')),
  });

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    const trimmed = workspaceName.trim();
    if (!trimmed) {
      if (!activeWorkspace) {
        setWorkspaceNameError('Enter a workspace name (at least 2 characters) to begin setup.');
        return;
      }
      setWorkspaceNameError(undefined);
      setStep(2);
      return;
    }
    if (trimmed.length < 2) {
      setWorkspaceNameError('Enter a workspace name of at least 2 characters.');
      return;
    }
    setWorkspaceNameError(undefined);
    setCreatingWs(true);
    try {
      const created = await apiClient.createWorkspace(
        { name: workspaceName.trim(), kind: workspaceKind },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await refreshWorkspaces();
      await selectWorkspace(created.id);
      pushToast({
        tone: 'success',
        title: 'Workspace created',
        description: `${created.name} is now active on the local plane.`,
      });
      setStep(2);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setCreatingWs(false);
    }
  };

  const handleStartPairing = async () => {
    if (!activeWorkspaceId) return;
    if (!isPreviewMode) return;
    const publicKey = 'ed25519:local-pilot-demo-public-key';
    setProblem(null);
    setPairingBusy(true);
    try {
      const created = await apiClient.createDevicePairing(
        activeWorkspaceId,
        {
          kind: 'companion',
          name: 'Desktop companion',
          public_key: publicKey,
          protocol_version: '1.0',
          capabilities: ['playwright_local', 'os_keyring', 'redacted_frames', 'manual_takeover'],
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      setPairing(created);
      setConfirmFingerprint(created.fingerprint ?? '');
      setPairingSkipped(false);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setPairingBusy(false);
    }
  };

  const handleApprovePairing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !pairing) return;
    setProblem(null);
    setPairingBusy(true);
    try {
      const approved = await apiClient.approveDevicePairing(activeWorkspaceId, pairing.id, {
        fingerprint: confirmFingerprint.trim(),
        challenge: pairing.challenge,
      });
      setPairing(approved);
      await queryClient.invalidateQueries({ queryKey: ['devices', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Companion device paired',
        description: `Fingerprint ${confirmFingerprint.trim()} authorized for ${activeWorkspace?.name}.`,
      });
      setStep(4);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setPairingBusy(false);
    }
  };

  const handleEnableOperationalRoles = async () => {
    if (!activeWorkspaceId || assigningOpsRoles) return;
    setProblem(null);
    setAssigningOpsRoles(true);
    try {
      const [me, rolesPage, membersPage] = await Promise.all([
        apiClient.getWorkspaceMembership(activeWorkspaceId),
        apiClient.listRoles(activeWorkspaceId),
        apiClient.listMembers(activeWorkspaceId),
      ]);
      const selfMember = membersPage.items.find((m) => m.id === me.member_id);
      const roleIdByKey = new Map(rolesPage.items.map((r) => [r.key, r.id]));
      const nextRoleIds = Array.from(
        new Set(
          [
            ...(selfMember?.role_ids ?? me.roles.map((r) => r.id)),
            roleIdByKey.get('operator'),
            roleIdByKey.get('workflow_editor'),
          ].filter((rid): rid is string => Boolean(rid)),
        ),
      );
      await apiClient.setMemberRoles(
        activeWorkspaceId,
        me.member_id,
        { role_ids: nextRoleIds },
        { ifMatch: formatQuotedEtag(selfMember?.revision ?? me.revision) },
      );
      await refreshWorkspaceMembership();
      await queryClient.invalidateQueries({ queryKey: ['members', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Operational roles enabled',
        description: 'Operator and Workflow Editor roles assigned (Approver kept separate for two-person review).',
      });
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setAssigningOpsRoles(false);
    }
  };

  const canManageMembers = hasCapability(capabilities, 'members.manage');
  const hasOperationalCapabilities =
    hasCapability(capabilities, 'task.write') &&
    hasCapability(capabilities, 'workflow.write') &&
    hasCapability(capabilities, 'schedule.manage');

  const steps: { id: StepNumber; label: string; icon: React.ReactNode }[] = [
    { id: 1, label: 'Workspace', icon: <ShieldCheck className="h-4 w-4" /> },
    { id: 2, label: 'Free models', icon: <Cpu className="h-4 w-4" /> },
    { id: 3, label: 'Device pairing', icon: <Laptop className="h-4 w-4" /> },
    { id: 4, label: 'Site scope', icon: <Globe className="h-4 w-4" /> },
  ];

  return (
    <div>
      <PageHeader
        title="Workspace setup & device pairing"
        subtitle="Configure your local-first workspace, verify free-only model eligibility, and pair an authorized browser companion."
        meta={
          activeWorkspace ? (
            <>
              <PlaneBadge plane={activeWorkspace.plane} />
              <StatusChip tone="neutral" label={`Active: ${activeWorkspace.name}`} />
            </>
          ) : undefined
        }
      />

      {/* Stepper indicator */}
      <ol className="mb-6 grid grid-cols-2 sm:grid-cols-4 gap-2.5" aria-label="Onboarding steps">
        {steps.map((s) => {
          const isCurrent = s.id === step;
          const isDone = s.id < step;
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => setStep(s.id)}
                className={`flex w-full items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                  isCurrent
                    ? 'border-[#007C76] bg-[#DBF4EF]/60 text-[#00645F]'
                    : isDone
                      ? 'border-[#BCE6CE] bg-[#E2F5EA]/60 text-[#166B47]'
                      : 'border-[#D9E3E9] bg-white text-[#526779] hover:border-[#B5C6D0]'
                }`}
              >
                <span className="shrink-0">
                  {isDone ? <CheckCircle2 className="h-4 w-4" /> : s.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-[11px] font-medium opacity-80">Step {s.id}</span>
                  <span className="block truncate text-[13px] font-semibold">{s.label}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {problem && (
        <div className="mb-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      {/* Step 1: Workspace */}
      {step === 1 && (
        <Card padding="lg">
          <h2 className="text-[18px] font-semibold text-[#14283C]">1. Confirm or create workspace</h2>
          <p className="mt-1 text-[14px] text-[#526779]">
            Workspaces isolate sites, credentials, paired devices, and runs. All pilot workspaces default to the Local plane.
          </p>

          {activeWorkspace && (
            <div className="mt-4">
              <Banner
                tone="info"
                title={`Current workspace: ${activeWorkspace.name}`}
                description="Leave the name empty to continue setup on your current workspace, or enter a new name below to create an isolated workspace."
              />
            </div>
          )}

          <form onSubmit={(e) => void handleCreateWorkspace(e)} className="mt-5 space-y-5 max-w-xl">
            <TextField
              label={activeWorkspace ? 'New workspace name (optional)' : 'Workspace name'}
              required={!activeWorkspace}
              value={workspaceName}
              onChange={(e) => {
                setWorkspaceName(e.target.value);
                setWorkspaceNameError(undefined);
              }}
              placeholder="e.g. Northstar Operations"
              helperText={
                activeWorkspace
                  ? 'Leave blank to keep using your current active workspace.'
                  : 'Create your first isolated workspace on the local execution plane.'
              }
              error={workspaceNameError}
            />

            <RadioCardGroup
              name="workspace_kind"
              legend="Workspace type"
              value={workspaceKind}
              onChange={setWorkspaceKind}
              options={[
                {
                  value: 'organization',
                  title: 'Organization',
                  description: 'Separate operator, editor, approver, and auditor roles.',
                },
                {
                  value: 'individual',
                  title: 'Individual',
                  description: 'Single-user local workspace with explicit approval checkpoints.',
                },
              ]}
            />

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button type="submit" variant="primary" loading={creatingWs}>
                {workspaceName.trim() || !activeWorkspace
                  ? 'Create workspace & continue'
                  : 'Continue with current workspace'}
              </Button>
              <Button variant="secondary" onClick={() => navigate('/workspaces')}>
                Manage all workspaces
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Step 2: Free-only model availability */}
      {step === 2 && (
        <Card padding="lg">
          <h2 className="text-[18px] font-semibold text-[#14283C]">
            2. Free-only model eligibility & quota
          </h2>
          <p className="mt-1 text-[14px] text-[#526779]">
            Z-Operator enforces strict free-only mode. Unavailable or exhausted models block execution with zero silent paid fallback.
          </p>

          <div className="mt-4">
            <Banner
              tone="success"
              title="Free-only mode is active"
              description="Unavailable or exhausted models block execution. No automatic paid fallback or cloud egress."
            />
          </div>

          <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2">
              <h3 className="text-[14px] font-semibold text-[#14283C] mb-3">Eligible catalog</h3>
              {modelsQuery.isLoading ? (
                <div className="space-y-2.5">
                  <SkeletonBlock className="h-12" />
                  <SkeletonBlock className="h-12" />
                </div>
              ) : modelsQuery.error && isApiError(modelsQuery.error) ? (
                <InlineProblem problem={modelsQuery.error.problem} onRetry={() => void modelsQuery.refetch()} />
              ) : (
                <div className="overflow-x-auto rounded-[10px] border border-[#D9E3E9]">
                  <table className="w-full text-left text-[13px]">
                    <thead className="bg-[#F4F7FA] text-[#526779] border-b border-[#D9E3E9]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Model</th>
                        <th className="px-4 py-2.5 font-medium">Location</th>
                        <th className="px-4 py-2.5 font-medium">Availability</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E8EFF3]">
                      {(modelsQuery.data?.items ?? []).map((m) => (
                        <tr key={m.id}>
                          <td className="px-4 py-3 font-medium text-[#14283C]">
                            {m.model_key}
                            <span className="block text-[11px] font-normal text-[#526779]">
                              {m.capabilities.join(' / ')}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-[#526779]">{m.provider}</td>
                          <td className="px-4 py-3">
                            <StatusChip
                              tone={
                                m.availability === 'ready'
                                  ? 'success'
                                  : m.availability === 'blocked'
                                    ? 'warning'
                                    : 'neutral'
                              }
                              label={
                                m.availability === 'ready'
                                  ? 'Ready'
                                  : m.availability === 'blocked'
                                    ? 'Policy blocked'
                                    : 'Unverified'
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-[10px] border border-[#D9E3E9] bg-[#F8FAFC] p-4 space-y-4">
              <h3 className="text-[14px] font-semibold text-[#14283C]">Free resource windows</h3>
              {quotaQuery.isLoading ? (
                <SkeletonBlock className="h-24" />
              ) : (
                (quotaQuery.data ?? []).map((q) => {
                  const consumedNum = Number(q.consumed);
                  const limitNum = Number(q.hard_limit);
                  const label =
                    q.resource === 'local_model_calls'
                      ? 'Local model calls'
                      : q.resource === 'cloud_free_quota'
                        ? 'Cloud free quota'
                        : q.resource === 'browser_seconds'
                          ? 'Browser seconds'
                          : `${q.provider} · ${q.resource}`;
                  return (
                    <ProgressBar
                      key={`${q.provider}-${q.resource}`}
                      label={label}
                      value={Number.isFinite(consumedNum) ? consumedNum : null}
                      max={Number.isFinite(limitNum) ? limitNum : null}
                      valueText={`${q.consumed} / ${q.hard_limit} ${q.unit}`}
                    />
                  );
                })
              )}
            </div>
          </div>

          {!isPreviewMode && canManageMembers && !hasOperationalCapabilities && (
            <div className="mt-4">
              <Banner
                tone="info"
                title="Separation of duties: assign operational roles"
                description="Creating a workspace grants the Owner governance role only. Enable Operator and Workflow Editor roles on your account to create tasks, workflows, and schedules (keep Approver assigned to a second teammate)."
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    loading={assigningOpsRoles}
                    onClick={() => void handleEnableOperationalRoles()}
                  >
                    Enable Operator &amp; Editor roles
                  </Button>
                }
              />
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button variant="primary" onClick={() => setStep(3)}>
              Continue to device pairing
            </Button>
          </div>
        </Card>
      )}

      {/* Step 3: Companion Device Pairing (Frame M22) */}
      {step === 3 && (
        <Card padding="lg">
          <h2 className="text-[18px] font-semibold text-[#14283C]">
            3. Pair your local browser companion
          </h2>
          <p className="mt-1 text-[14px] text-[#526779]">
            Generate a short-lived challenge, verify the local device fingerprint, and explicitly authorize only trusted devices.
          </p>

          <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-4">
              {!pairing ? (
                <div className="rounded-[12px] border border-[#D9E3E9] bg-[#F8FAFC] p-5 space-y-3">
                  <p className="text-[14px] font-semibold text-[#14283C]">Start a local pairing challenge</p>
                  <p className="text-[13px] leading-[20px] text-[#526779]">
                    Browser tab permissions and workspace site grants remain separate. You can revoke any device immediately from Connections.
                  </p>
                  {!isPreviewMode && (
                    <p className="text-sm">In Connections select Pair new device. Use the Windows extension to generate the public key and finish pairing.</p>
                  )}
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <Button
                      variant="primary"
                      onClick={() => isPreviewMode ? void handleStartPairing() : navigate('/connections')}
                      loading={pairingBusy}
                      disabled={!isPreviewMode && !capabilities.includes('workspace.manage') && !capabilities.includes('device.manage')}
                      disabledReason="Requires workspace or device management access."
                    >
                      {isPreviewMode ? 'Generate pairing challenge' : 'Pair in Connections'}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setPairingSkipped(true);
                        setStep(4);
                      }}
                    >
                      Skip pairing for now
                    </Button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={(e) => void handleApprovePairing(e)}
                  className="rounded-[12px] border border-[#007C76]/40 bg-[#DBF4EF]/30 p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[14px] font-semibold text-[#14283C]">Verify local fingerprint</p>
                    <StatusChip
                      tone={pairing.status === 'approved' ? 'success' : 'warning'}
                      label={pairing.status === 'approved' ? 'Approved' : 'Expires in 5m'}
                    />
                  </div>
                  <div className="rounded-lg border border-[#D9E3E9] bg-white p-3.5 text-[13px] space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#526779]">Challenge</span>
                      <span className="font-mono font-semibold text-[#14283C]">{pairing.challenge}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#526779]">Expected fingerprint</span>
                      <span className="font-mono font-semibold text-[#14283C]">{pairing.fingerprint}</span>
                    </div>
                  </div>
                  <TextField
                    label="Confirm displayed device fingerprint"
                    required
                    value={confirmFingerprint}
                    onChange={(e) => setConfirmFingerprint(e.target.value)}
                    helperText="Do not approve an unknown fingerprint. Enter a different value to test 409 conflict protection."
                  />
                  <div className="flex flex-wrap gap-2.5">
                    <Button type="submit" variant="primary" loading={pairingBusy}>
                      Approve pairing
                    </Button>
                    <Button variant="secondary" onClick={() => setPairing(null)}>
                      Cancel challenge
                    </Button>
                  </div>
                </form>
              )}
            </div>

            <div>
              <h3 className="text-[14px] font-semibold text-[#14283C] mb-3">Paired devices in workspace</h3>
              {devicesQuery.isLoading ? (
                <SkeletonBlock className="h-32" />
              ) : (
                <div className="space-y-2.5">
                  {(devicesQuery.data?.items ?? []).map((dev) => (
                    <div
                      key={dev.id}
                      className="rounded-[10px] border border-[#D9E3E9] bg-white p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[14px] font-medium text-[#14283C] truncate">{dev.name}</p>
                        <p className="text-[12px] text-[#526779] font-mono mt-0.5">
                          Fingerprint: {dev.fingerprint}
                        </p>
                      </div>
                      <StatusChip
                        tone={dev.status === 'active' ? 'success' : 'neutral'}
                        label={dev.status === 'active' ? 'Paired' : dev.status}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {!isPreviewMode && canManageMembers && !hasOperationalCapabilities && (
            <div className="mt-4">
              <Banner
                tone="info"
                title="Separation of duties: assign operational roles"
                description="Creating a workspace grants the Owner governance role only. Enable Operator and Workflow Editor roles on your account to create tasks, workflows, and schedules (keep Approver assigned to a second teammate)."
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    loading={assigningOpsRoles}
                    onClick={() => void handleEnableOperationalRoles()}
                  >
                    Enable Operator &amp; Editor roles
                  </Button>
                }
              />
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button variant="secondary" onClick={() => setStep(4)}>
              Review site scope
            </Button>
          </div>
        </Card>
      )}

      {/* Step 4: Approved site scope & enter workspace */}
      {step === 4 && (
        <Card padding="lg">
          <h2 className="text-[18px] font-semibold text-[#14283C]">4. Approved site scope</h2>
          <p className="mt-1 text-[14px] text-[#526779]">
            Z-Operator operates exclusively on explicitly approved origins. Sensitive writes always require separate human approval.
          </p>

          {pairingSkipped && (
            <div className="mt-4">
              <Banner
                tone="warning"
                title="Companion pairing skipped"
                description="You can review plans, history, and approvals now. Pair a local device in Connections before launching live browser runs."
              />
            </div>
          )}

          <div className="mt-5 space-y-2.5">
            {sitesQuery.isLoading ? (
              <SkeletonBlock className="h-24" />
            ) : (sitesQuery.data?.items ?? []).length === 0 ? (
              <Banner
                tone="info"
                title="No approved origins yet"
                description="Add an allowed site origin under Settings → Site scopes & security before starting browser automation."
              />
            ) : (
              (sitesQuery.data?.items ?? []).map((site) => (
                <div
                  key={site.id}
                  className="rounded-[10px] border border-[#D9E3E9] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-[14px] font-semibold text-[#14283C]">{site.label}</p>
                    <p className="text-[12px] font-mono text-[#526779] mt-0.5">{site.origin}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip
                      tone="info"
                      label={`Capabilities: ${site.capabilities.slice(0, 4).join(', ')}${site.capabilities.length > 4 ? ` +${site.capabilities.length - 4}` : ''}`}
                    />
                    <StatusChip
                      tone={site.enabled ? 'success' : 'neutral'}
                      label={site.enabled ? 'Enabled' : 'Disabled'}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          {!isPreviewMode && canManageMembers && !hasOperationalCapabilities && (
            <div className="mt-4">
              <Banner
                tone="info"
                title="Separation of duties: assign operational roles"
                description="Creating a workspace grants the Owner governance role only. Enable Operator and Workflow Editor roles on your account to create tasks, workflows, and schedules (keep Approver assigned to a second teammate)."
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    loading={assigningOpsRoles}
                    onClick={() => void handleEnableOperationalRoles()}
                  >
                    Enable Operator &amp; Editor roles
                  </Button>
                }
              />
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={() => setStep(3)}>
              Back
            </Button>
            <Button variant="primary" size="lg" onClick={() => navigate('/dashboard')}>
              Enter workspace
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
};
