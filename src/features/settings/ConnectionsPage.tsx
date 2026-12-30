import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Fingerprint, Laptop, Plus, Puzzle, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { formatTimestamp, type Device, type DeviceSession, type Pairing } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmationDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const ConnectionsPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canManageDevices = hasCapability(capabilities, 'device.manage') || hasCapability(capabilities, 'workspace.manage');
  const canReadRuns = capabilities.includes('run.read') || capabilities.includes('audit.read');

  const [pairOpen, setPairOpen] = useState(false);
  const [deviceName, setDeviceName] = useState('Local desktop companion');
  const [deviceKind, setDeviceKind] = useState<'companion' | 'extension'>('companion');
  const [companionPublicKey, setCompanionPublicKey] = useState('');
  const validKey = /^ed25519:[0-9a-f]{64}$/.test(companionPublicKey.trim());
  const [activePairing, setActivePairing] = useState<Pairing | null>(null);
  const [deviceSession, setDeviceSession] = useState<DeviceSession | null>(null);
  const [fingerprintConfirmed, setFingerprintConfirmed] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<Device | null>(null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const devicesQuery = useQuery<Awaited<ReturnType<typeof apiClient.listDevices>>>({
    queryKey: ['devices', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && (canManageDevices || capabilities.includes('run.read')),
    refetchInterval: (query) =>
      !isPreviewMode && pairOpen && activePairing?.status === 'approved' &&
      activePairing.workspace_id === activeWorkspaceId && Date.parse(activePairing.expires_at) > Date.now() &&
      !query.state.data?.items.some(d => d.id === activePairing.device_id && d.status === 'active')
        ? 5000 : false,
    queryFn: ({ signal }) => apiClient.listDevices(activeWorkspaceId!, undefined, { signal }),
  });

  const runsQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'connections-sessions'],
    enabled: Boolean(activeWorkspaceId) && canReadRuns,
    queryFn: ({ signal }) => apiClient.listRuns(activeWorkspaceId!, { limit: 1 }, { signal }),
  });

  const activeRunId = runsQuery.data?.items[0]?.id ?? null;

  const sessionsQuery = useQuery({
    queryKey: ['run-sessions', activeWorkspaceId, activeRunId],
    enabled: Boolean(activeWorkspaceId) && canReadRuns && Boolean(activeRunId),
    queryFn: ({ signal }) => apiClient.listRunSessions(activeWorkspaceId!, activeRunId!, { signal }),
  });

  const startPairingMutation = useMutation({
    mutationFn: () => {
      const publicKey = isPreviewMode ? `ed25519-${deviceKind}-pub` : companionPublicKey.trim();
      return apiClient.createDevicePairing(activeWorkspaceId!, {
        kind: deviceKind,
        name: deviceName,
        public_key: publicKey,
        protocol_version: '1.0',
        capabilities: deviceKind === 'companion' ? ['local_browser', 'vault_keyring'] : ['active_tab', 'record_opt_in'],
      });
    },
    onSuccess: (pairing) => {
      setActionProblem(null);
      setActivePairing(pairing);
      setDeviceSession(null);
      setFingerprintConfirmed(false);
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const approvePairingMutation = useMutation({
    mutationFn: async (pairing: Pairing) => {
      if (!pairing.fingerprint?.trim() || !fingerprintConfirmed || pairing.workspace_id !== activeWorkspaceId) {
        throw new Error('Verify the device fingerprint in the current workspace before approving.');
      }
      return apiClient.approveDevicePairing(activeWorkspaceId, pairing.id, {
        challenge: pairing.challenge,
        fingerprint: pairing.fingerprint,
      });
    },
    onSuccess: (approved, requested) => {
      setActionProblem(null);
      setActivePairing({ ...approved, challenge: requested.challenge });
      void queryClient.invalidateQueries({ queryKey: ['devices', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Pairing challenge approved',
        description: 'Verify and complete device key exchange from the local companion or extension.',
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const exchangeMutation = useMutation({
    mutationFn: (pairing: Pairing) => {
      if (!isPreviewMode) {
        return Promise.reject(
          new ApiError({
            type: 'https://z-operator.invalid/problems/native-exchange-required',
            title: 'Native companion exchange required',
            status: 400,
            detail:
              'Signed pairing key exchange must be executed by the installed native companion using its OS keyring private key.',
            instance: `/api/v1/workspaces/${activeWorkspaceId}/devices/pairings/${pairing.id}/exchange`,
            code: 'BAD_REQUEST',
            correlation_id: pairing.id,
          }),
        );
      }
      return apiClient.exchangeDevicePairing(activeWorkspaceId!, pairing.id, {
        challenge: pairing.challenge,
        public_key: 'ed25519-preview-pub-9A723E',
        signature: 'sig-preview-verified',
        client_nonce: `nonce-${Date.now()}`,
      });
    },
    onSuccess: (session) => {
      setActionProblem(null);
      setDeviceSession(session);
      void queryClient.invalidateQueries({ queryKey: ['devices', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Device session bound',
        description: `${session.device.name} received scoped runner capabilities.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (device: Device) => apiClient.revokeDevice(activeWorkspaceId!, device.id),
    onSuccess: () => {
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['devices', activeWorkspaceId] });
      pushToast({ tone: 'warning', title: 'Device access revoked' });
    },
    onError: (err) => {
      setRevokeTarget(null);
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const authHandoffMutation = useMutation({
    mutationFn: (sessionId: string) => apiClient.triggerAuthHandoff(activeWorkspaceId!, sessionId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['run-sessions', activeWorkspaceId, activeRunId] });
      pushToast({
        tone: 'info',
        title: 'Manual auth handoff requested',
        description: 'Complete browser login or MFA directly in your authorized tab.',
      });
    },
  });

  const errorProblem =
    actionProblem?.problem ?? (devicesQuery.error instanceof ApiError ? devicesQuery.error.problem : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Connections & paired devices"
        subtitle="Pair local browser companions via signed fingerprint verification and monitor active sessions."
        meta={<SyntheticDataNotice />}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Link to="/extension-preview/pair">
              <Button variant="secondary" leftIcon={<Puzzle className="h-4 w-4" />}>
                {isPreviewMode ? 'MV3 extension scaffold' : 'Browser extension'}
              </Button>
            </Link>
            <Button
              variant="primary"
              leftIcon={<Plus className="h-4 w-4" />}
              disabled={!canManageDevices}
              disabledReason="Requires workspace or device management access"
              onClick={() => {
                setActionProblem(null);
                setActivePairing(null);
                setCompanionPublicKey('');
                setDeviceSession(null);
                setFingerprintConfirmed(false);
                setPairOpen(true);
              }}
            >
              Pair new device
            </Button>
          </div>
        }
      />

      <Banner
        tone="warning"
        title="Browser tab permissions and workspace site grants are separate"
        description="Pairing a local companion does not grant blanket browsing access. Never approve an unrecognized device fingerprint."
      />

      {errorProblem && (
        <InlineProblem
          problem={errorProblem}
          onRetry={() => {
            setActionProblem(null);
            void devicesQuery.refetch();
          }}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7">
          <Card title="Paired devices" subtitle="Local companions, MV3 extensions, and runner status">
            {devicesQuery.isLoading ? (
              <SkeletonBlock className="h-32 w-full" />
            ) : (devicesQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                icon={<Laptop className="h-5 w-5" />}
                title="No paired devices"
                description="Pair your local desktop companion or Chrome extension to run approved tasks on authorized tabs."
              />
            ) : (
              <div className="space-y-3">
                {(devicesQuery.data?.items ?? []).map((device) => {
                  const isCloudUnavailable = device.kind === 'cloud_runner';
                  return (
                    <div
                      key={device.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[10px] border border-[#E2EBF0] bg-[#F8FAFC] p-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-semibold text-[#14283C]">{device.name}</span>
                          <StatusChip
                            tone={
                              isCloudUnavailable
                                ? 'neutral'
                                : device.status === 'active'
                                  ? 'success'
                                  : device.status === 'revoked'
                                    ? 'danger'
                                    : 'warning'
                            }
                            label={
                              isCloudUnavailable
                                ? 'Unavailable in free pilot'
                                : device.status === 'active'
                                  ? 'Paired'
                                  : device.status
                            }
                            icon={
                              device.status === 'active' && !isCloudUnavailable ? (
                                <ShieldCheck className="h-3.5 w-3.5" />
                              ) : (
                                <ShieldAlert className="h-3.5 w-3.5" />
                              )
                            }
                          />
                        </div>
                        <p className="text-[12px] font-mono text-[#526779]">
                          {device.fingerprint === 'Unavailable' ? `Device ID: ${device.id}` : `Fingerprint: ${device.fingerprint}`} · Protocol {device.protocol_version}
                        </p>
                        <p className="text-[12px] text-[#6E8293]">
                          {device.last_seen_at
                            ? `Last seen ${formatTimestamp(device.last_seen_at)}`
                            : 'No heartbeat observed'}
                        </p>
                      </div>
                      <Button
                        variant="danger-outline"
                        size="sm"
                        disabled={!canManageDevices || device.status === 'revoked' || isCloudUnavailable}
                        onClick={() => setRevokeTarget(device)}
                      >
                        Revoke
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        <div className="lg:col-span-5">
          <Card title="Active browser sessions" subtitle="Authorized tabs bound to live runs">
            {sessionsQuery.isLoading ? (
              <SkeletonBlock className="h-24 w-full" />
            ) : (sessionsQuery.data ?? []).length === 0 ? (
              <p className="text-[13px] text-[#526779]">
                No live browser sessions are active. Start a reviewed task to attach an authorized tab.
              </p>
            ) : (
              <div className="space-y-3">
                {(sessionsQuery.data ?? []).map((sess) => (
                  <div
                    key={sess.id}
                    className="rounded-[10px] border border-[#E2EBF0] bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold font-mono text-[#14283C] truncate">
                        {sess.current_url}
                      </span>
                      <StatusChip
                        tone={sess.control_owner === 'agent' ? 'primary' : 'warning'}
                        label={sess.control_owner === 'agent' ? 'Agent control' : 'Manual control'}
                      />
                    </div>
                    <p className="text-[12px] text-[#526779]">
                      Device: {sess.device_name} · Frame {formatTimestamp(sess.last_frame_at)}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={authHandoffMutation.isPending && authHandoffMutation.variables === sess.id}
                        onClick={() => authHandoffMutation.mutate(sess.id)}
                      >
                        Manual auth handoff
                      </Button>
                      {activeRunId && (
                        <Link to={`/runs/${activeRunId}`}>
                          <Button variant="ghost" size="sm">
                            Open run
                          </Button>
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={pairOpen}
        onClose={() => setPairOpen(false)}
        title="Pair local device"
        description="Generate a time-limited challenge, verify the fingerprint locally, and approve binding."
      >
        <div className="space-y-4" data-pair-workspace={isPreviewMode ? undefined : activeWorkspaceId}>
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          {!activePairing ? (
            <>
              <TextField
                label="Device name"
                required
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
              />
              <Select
                label="Device type"
                value={deviceKind}
                onChange={(e) => setDeviceKind(e.target.value as 'companion' | 'extension')}
                options={[
                  { value: 'companion', label: 'Desktop companion (local browser host)' },
                  { value: 'extension', label: 'Chrome MV3 extension (active tab)' },
                ]}
              />
              {!isPreviewMode && (
                <>
                <p className="text-sm">
                  On Windows, <a className="underline" href="/z-operator-reader.zip" download>download companion 0.6.3</a>,
                  load its extension and run setup.cmd. Open the extension here and choose <strong>Pair workspace</strong>.
                  Note the fingerprint before closing the popup.
                </p>
                <TextField
                  id="pair-public-key"
                  label="Companion public key"
                  required
                  value={companionPublicKey}
                  onChange={(e) => setCompanionPublicKey(e.target.value)}
                  placeholder="Paste Ed25519 public key from installed companion"
                  helperText="The extension fills this in. Never paste a private key."
                  error={companionPublicKey && !validKey ? 'Use Pair workspace in the extension to generate a valid public key.' : undefined}
                />
                </>
              )}
              <Button
                variant="primary"
                fullWidth
                disabled={!isPreviewMode && (!validKey || !deviceName.trim())}
                disabledReason="Provide a real companion-generated public key in HTTP mode."
                loading={startPairingMutation.isPending}
                onClick={() => startPairingMutation.mutate()}
              >
                Create pairing challenge
              </Button>
            </>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#14283C]">
                    <Fingerprint className="h-4 w-4 text-[#007C76]" />
                    Local device fingerprint
                  </span>
                  <StatusChip
                    tone={activePairing.status === 'approved' || activePairing.status === 'consumed' ? 'success' : 'warning'}
                    label={activePairing.status}
                  />
                </div>
                <p className="font-mono text-[15px] font-semibold text-[#14283C]">
                  {activePairing.fingerprint?.trim() || 'Fingerprint unavailable. Start a new pairing.'}
                </p>
                <p className="font-mono text-[12px] text-[#526779] break-all">
                  Challenge: {activePairing.challenge}
                </p>
              </div>

              {activePairing.status === 'pending' && (
                <>
                  <label className="flex items-start gap-2.5 text-[13px] text-[#14283C] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fingerprintConfirmed}
                      onChange={(e) => setFingerprintConfirmed(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#007C76]"
                    />
                    <span>I verified this exact fingerprint locally on the target device.</span>
                  </label>
                  <Button
                    variant="primary"
                    fullWidth
                    disabled={!fingerprintConfirmed || !activePairing.fingerprint?.trim() || activePairing.workspace_id !== activeWorkspaceId}
                    loading={approvePairingMutation.isPending}
                    onClick={() => approvePairingMutation.mutate(activePairing)}
                  >
                    Approve pairing
                  </Button>
                </>
              )}

              {activePairing.status === 'approved' && (
                isPreviewMode ? (
                  <Button
                    variant="primary"
                    fullWidth
                    loading={exchangeMutation.isPending}
                    onClick={() => exchangeMutation.mutate(activePairing)}
                  >
                    Complete signed key exchange
                  </Button>
                ) : (
                  devicesQuery.data?.items.some(d => d.id === activePairing.device_id && d.status === 'active') ? (
                    <Banner tone="success" title="Device paired" description="The server confirmed this device. You can close this dialog." />
                  ) : (
                    <div data-pair-approved={JSON.stringify({
                      workspace_id: activePairing.workspace_id, pairing_id: activePairing.id,
                      device_id: activePairing.device_id, challenge: activePairing.challenge,
                      fingerprint: activePairing.fingerprint,
                    })}>
                      <Banner tone="info" title="Finish pairing in the extension"
                        description="Reopen the extension and click Finish pairing before the challenge expires. Keep this dialog open until the server confirms the device." />
                    </div>
                  )
                )
              )}

              {deviceSession && (
                <div className="rounded-lg border border-[#BCE6CE] bg-[#E2F5EA] p-3.5 text-[13px] text-[#166B47] space-y-1">
                  <p className="font-semibold inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    Device paired and bound
                  </p>
                  <p>Scopes: {deviceSession.scopes.join(', ')}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      <ConfirmationDialog
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => revokeTarget && revokeMutation.mutate(revokeTarget)}
        title={`Revoke "${revokeTarget?.name ?? ''}"?`}
        description="Revocation invalidates the device bearer session immediately. Re-pairing requires a fresh fingerprint verification."
        confirmLabel="Revoke device"
        destructive
        loading={revokeMutation.isPending}
      />
    </div>
  );
};
