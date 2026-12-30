import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Laptop, Plus, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { generateIdempotencyKey, type CredentialRef, type Device } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip, type SemanticTone } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmationDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function credStatusTone(status: CredentialRef['status']): SemanticTone {
  if (status === 'active') return 'success';
  if (status === 'missing') return 'warning';
  return 'danger';
}

function deviceStatusTone(status: Device['status']): SemanticTone {
  if (status === 'active') return 'success';
  if (status === 'pending') return 'warning';
  return 'neutral';
}

export const VaultPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities, isPreviewMode } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canManageVault = hasCapability(capabilities, 'vault.manage');
  const canManageDevices = hasCapability(capabilities, 'device.manage');

  const [selectedCredId, setSelectedCredId] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [newAlias, setNewAlias] = useState('');
  const [newSiteId, setNewSiteId] = useState('');
  const [newStorageMode, setNewStorageMode] = useState<'local_keyring' | 'cloud_vault'>('local_keyring');

  const [grantsOpen, setGrantsOpen] = useState(false);
  const [grantMemberId, setGrantMemberId] = useState('');
  const [grantOps, setGrantOps] = useState('navigate, read, extract');

  const [revokeCredTarget, setRevokeCredTarget] = useState<CredentialRef | null>(null);
  const [revokeDeviceTarget, setRevokeDeviceTarget] = useState<Device | null>(null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const credsQuery = useQuery({
    queryKey: ['credentials', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listCredentials(activeWorkspaceId!, undefined, { signal }),
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listDevices(activeWorkspaceId!, undefined, { signal }),
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, undefined, { signal }),
  });

  const membersQuery = useQuery({
    queryKey: ['members', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && grantsOpen && hasCapability(capabilities, 'members.manage'),
    queryFn: ({ signal }) => apiClient.listMembers(activeWorkspaceId!, undefined, { signal }),
  });

  const credentials = useMemo(() => credsQuery.data?.items ?? [], [credsQuery.data]);
  const selectedCred = useMemo(
    () => credentials.find((c) => c.id === selectedCredId) ?? credentials[0] ?? null,
    [credentials, selectedCredId],
  );

  const devices = useMemo(() => devicesQuery.data?.items ?? [], [devicesQuery.data]);
  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) ?? devices[0] ?? null,
    [devices, selectedDeviceId],
  );

  const grantsQuery = useQuery({
    queryKey: ['credential-grants', activeWorkspaceId, selectedCred?.id],
    enabled: Boolean(activeWorkspaceId) && Boolean(selectedCred?.id) && grantsOpen,
    queryFn: ({ signal }) => apiClient.listCredentialGrants(activeWorkspaceId!, selectedCred!.id, { signal }),
  });

  const createCredMutation = useMutation({
    mutationFn: () =>
      apiClient.createCredential(
        activeWorkspaceId!,
        {
          site_id: newSiteId || sitesQuery.data?.items[0]?.id || '',
          alias: newAlias.trim(),
          storage_mode: newStorageMode,
        },
        { idempotencyKey: generateIdempotencyKey() },
      ),
    onSuccess: (created) => {
      setActionProblem(null);
      setAddOpen(false);
      setNewAlias('');
      setSelectedCredId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['credentials', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Credential reference registered',
        description: `Enroll "${created.alias}" out-of-band in your local keyring before running tasks.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const enrollMutation = useMutation({
    mutationFn: (cred: CredentialRef) =>
      apiClient.enrollCredential(activeWorkspaceId!, cred.id, { device_id: cred.device_id ?? undefined }, {
        ifMatch: cred.revision,
      }),
    onSuccess: (updated) => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['credentials', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: isPreviewMode ? 'Local keyring enrolled' : 'Credential reference active',
        description: `The workspace marked "${updated.alias}" active. Verify local keyring access on your device.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const revokeCredMutation = useMutation({
    mutationFn: (cred: CredentialRef) =>
      apiClient.revokeCredential(activeWorkspaceId!, cred.id, { ifMatch: cred.revision }),
    onSuccess: () => {
      setActionProblem(null);
      setRevokeCredTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['credentials', activeWorkspaceId] });
      pushToast({
        tone: 'warning',
        title: 'Credential access revoked',
        description: 'All future grants for this reference have been invalidated.',
      });
    },
    onError: (err) => {
      setRevokeCredTarget(null);
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const addGrantMutation = useMutation({
    mutationFn: () =>
      apiClient.createCredentialGrant(activeWorkspaceId!, selectedCred!.id, {
        member_id: grantMemberId || membersQuery.data?.items[0]?.id || '',
        allowed_ops: grantOps
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['credential-grants', activeWorkspaceId, selectedCred?.id] });
      pushToast({ tone: 'success', title: 'Scoped credential grant added' });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const revokeGrantMutation = useMutation({
    mutationFn: (grantId: string) =>
      apiClient.revokeCredentialGrant(activeWorkspaceId!, selectedCred!.id, grantId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['credential-grants', activeWorkspaceId, selectedCred?.id] });
      pushToast({ tone: 'info', title: 'Grant revoked' });
    },
  });

  const revokeDeviceMutation = useMutation({
    mutationFn: (device: Device) => apiClient.revokeDevice(activeWorkspaceId!, device.id),
    onSuccess: () => {
      setRevokeDeviceTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['devices', activeWorkspaceId] });
      pushToast({
        tone: 'warning',
        title: 'Device revoked',
        description: 'The paired device token has been invalidated immediately.',
      });
    },
    onError: (err) => {
      setRevokeDeviceTarget(null);
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const errorProblem =
    actionProblem?.problem ?? (credsQuery.error instanceof ApiError ? credsQuery.error.problem : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credential vault"
        subtitle="Manage authorized references and device scopes. No secret can be revealed."
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            disabled={!canManageVault}
            disabledReason="Requires vault.manage capability"
            onClick={() => {
              setActionProblem(null);
              setNewSiteId(sitesQuery.data?.items[0]?.id ?? '');
              setAddOpen(true);
            }}
          >
            Add credential
          </Button>
        }
      />

      <Banner
        tone="info"
        title="Local keyring is selected"
        description="Secrets stay in the approved vault. Browser login and MFA are manual when required."
      />

      {errorProblem && (
        <InlineProblem
          problem={errorProblem}
          onRetry={() => {
            setActionProblem(null);
            void credsQuery.refetch();
            void devicesQuery.refetch();
          }}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-5">
          <Card title="Credential references">
            {credsQuery.isLoading ? (
              <SkeletonBlock className="h-32 w-full" />
            ) : credentials.length === 0 ? (
              <EmptyState
                icon={<KeyRound className="h-5 w-5" />}
                title="No credential references registered"
                description="Register an opaque alias linked to an approved site, then enroll it out-of-band in your local keyring."
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E8EFF3] text-[12px] font-medium text-[#526779]">
                        <th className="py-2 pr-4">Alias</th>
                        <th className="py-2 pr-4">Site</th>
                        <th className="py-2 pr-4">Storage</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                      {credentials.map((cred) => {
                        const isSelected = selectedCred?.id === cred.id;
                        return (
                          <tr
                            key={cred.id}
                            onClick={() => setSelectedCredId(cred.id)}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-[#EEF8F6]' : 'hover:bg-[#F8FAFC]'
                            }`}
                          >
                            <td className="py-3 pr-4 font-semibold text-[#14283C]">{cred.alias}</td>
                            <td className="py-3 pr-4 font-mono text-[12px] text-[#526779]">{cred.site_origin}</td>
                            <td className="py-3 pr-4 text-[#526779]">{cred.storage_label}</td>
                            <td className="py-3">
                              <StatusChip
                                tone={credStatusTone(cred.status)}
                                label={
                                  cred.status === 'active'
                                    ? 'Active'
                                    : cred.status === 'missing'
                                      ? 'Missing'
                                      : 'Revoked'
                                }
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {selectedCred && (
                  <div className="mt-5 pt-4 border-t border-[#E8EFF3] space-y-3">
                    <div>
                      <h3 className="text-[15px] font-semibold text-[#14283C]">
                        Selected: {selectedCred.alias}
                      </h3>
                      <p className="text-[13px] text-[#526779] mt-0.5">
                        Grants: {selectedCred.grants_summary}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={selectedCred.status === 'revoked'}
                        disabledReason="This reference was revoked."
                        onClick={() => setGrantsOpen(true)}
                      >
                        Manage grants
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canManageVault || selectedCred.status === 'revoked'}
                        disabledReason={selectedCred.status === 'revoked' ? 'This reference was revoked.' : 'Requires vault.manage capability'}
                        loading={enrollMutation.isPending && enrollMutation.variables?.id === selectedCred.id}
                        onClick={() => enrollMutation.mutate(selectedCred)}
                      >
                        {selectedCred.status === 'missing'
                          ? isPreviewMode ? 'Enroll in local keyring' : 'Confirm local enrollment'
                          : 'Reconnect'}
                      </Button>
                      <Button
                        variant="danger-outline"
                        size="sm"
                        disabled={!canManageVault || selectedCred.status === 'revoked'}
                        onClick={() => setRevokeCredTarget(selectedCred)}
                      >
                        Revoke access
                      </Button>
                    </div>
                    <p className="text-[12px] text-[#526779]">
                      Credentials do not synchronize between local and cloud. Revoking access invalidates future grants.
                    </p>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>

        <div className="lg:col-span-5">
          <Card title="Paired devices">
            <div className="space-y-3">
              {devices.map((device) => {
                const isSelected = selectedDevice?.id === device.id;
                const isCloudUnavailable = device.kind === 'cloud_runner';
                return (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => setSelectedDeviceId(device.id)}
                    className={`w-full text-left rounded-[10px] border p-3.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#007C76] bg-[#EEF8F6]/70'
                        : 'border-[#E2EBF0] bg-[#F8FAFC] hover:border-[#B5C6D0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-[#14283C]">{device.name}</p>
                        <p className="text-[12px] text-[#526779] mt-0.5 font-mono">
                          {isCloudUnavailable
                            ? 'Not available in free pilot'
                            : `Fingerprint: ${device.fingerprint} · ${device.kind === 'companion' ? 'Local' : 'Allowed tab'}`}
                        </p>
                      </div>
                      <Laptop className="h-4 w-4 text-[#526779] shrink-0 mt-0.5" aria-hidden="true" />
                    </div>
                    <div className="mt-2">
                      <StatusChip
                        tone={isCloudUnavailable ? 'neutral' : deviceStatusTone(device.status)}
                        label={
                          isCloudUnavailable
                            ? 'Unavailable'
                            : device.status === 'active'
                              ? 'Paired'
                              : device.status === 'revoked'
                                ? 'Revoked'
                                : 'Offline'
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
                  </button>
                );
              })}

              <div className="pt-2 space-y-2.5">
                <Link to="/connections" className="block">
                  <Button variant="secondary" fullWidth>
                    Pair new device
                  </Button>
                </Link>
                <Button
                  variant="danger-outline"
                  fullWidth
                  disabled={
                    !canManageDevices ||
                    !selectedDevice ||
                    selectedDevice.status === 'revoked' ||
                    selectedDevice.kind === 'cloud_runner'
                  }
                  onClick={() => selectedDevice && setRevokeDeviceTarget(selectedDevice)}
                >
                  Revoke selected device
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Register credential reference"
        description="Only an opaque alias and site scope are stored here. Never enter passwords, cookies, or tokens in this form."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createCredMutation.isPending}
              disabled={!newAlias.trim() || newAlias.trim().length > 160 || !sitesQuery.data?.items.length}
              disabledReason="Choose an approved site and enter an alias of 1–160 characters."
              onClick={() => createCredMutation.mutate()}
            >
              Register reference
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <TextField
            label="Credential alias"
            required
            placeholder="e.g. Support portal session"
            value={newAlias}
            onChange={(e) => setNewAlias(e.target.value)}
            helperText="Opaque display label only — secrets are enrolled out-of-band in the local keyring."
          />
          <Select
            label="Approved site"
            value={newSiteId || sitesQuery.data?.items[0]?.id || ''}
            onChange={(e) => setNewSiteId(e.target.value)}
            options={(sitesQuery.data?.items ?? []).map((s) => ({
              value: s.id,
              label: `${s.label} (${s.origin.replace(/^https?:\/\//, '')})`,
            }))}
          />
          <Select
            label="Storage plane"
            value={newStorageMode}
            onChange={(e) => setNewStorageMode(e.target.value as 'local_keyring' | 'cloud_vault')}
            options={[
              { value: 'local_keyring', label: 'Local keyring (recommended)' },
              { value: 'cloud_vault', label: 'Cloud vault (disabled under local-only policy)' },
            ]}
          />
        </div>
      </Modal>

      <Modal
        open={grantsOpen && Boolean(selectedCred)}
        onClose={() => setGrantsOpen(false)}
        title={`Scoped grants · ${selectedCred?.alias ?? ''}`}
        description="Explicit least-privilege operations permitted for this opaque credential reference."
        size="lg"
      >
        <div className="space-y-5">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          {grantsQuery.isLoading ? (
            <SkeletonBlock className="h-16 w-full" />
          ) : (grantsQuery.data?.items ?? []).length === 0 ? (
            <p className="text-[13px] text-[#526779]">No active member grants for this reference.</p>
          ) : (
            <ul className="divide-y divide-[#E8EFF3] border border-[#E8EFF3] rounded-lg">
              {(grantsQuery.data?.items ?? []).map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
                  <div>
                    <p className="font-semibold text-[#14283C]">
                      {g.member_name} <span className="font-normal text-[#526779]">({g.member_role})</span>
                    </p>
                    <p className="text-[12px] text-[#526779]">
                      Allowed operations: <span className="font-mono">{g.allowed_ops.join(', ')}</span>
                    </p>
                  </div>
                  {canManageVault && (
                    <Button
                      variant="ghost"
                      size="sm"
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => revokeGrantMutation.mutate(g.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canManageVault && selectedCred?.status !== 'revoked' && (
            <div className="rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] p-4 space-y-3">
              <p className="text-[13px] font-semibold text-[#14283C]">Add least-privilege grant</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Workspace member"
                  value={grantMemberId}
                  onChange={(e) => setGrantMemberId(e.target.value)}
                  options={(membersQuery.data?.items ?? []).map((m) => ({
                    value: m.id,
                    label: `${m.name} (${m.role_label})`,
                  }))}
                />
                <TextField
                  label="Allowed operations"
                  value={grantOps}
                  onChange={(e) => setGrantOps(e.target.value)}
                  helperText="Comma-separated action kinds (e.g. navigate, read, extract)"
                />
              </div>
              <Button
                variant="primary"
                size="sm"
                loading={addGrantMutation.isPending}
                disabled={!(grantMemberId || membersQuery.data?.items[0]?.id)}
                onClick={() => addGrantMutation.mutate()}
              >
                Grant scoped access
              </Button>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmationDialog
        open={Boolean(revokeCredTarget)}
        onClose={() => setRevokeCredTarget(null)}
        onConfirm={() => revokeCredTarget && revokeCredMutation.mutate(revokeCredTarget)}
        title={`Revoke "${revokeCredTarget?.alias ?? ''}"?`}
        description="Revoking this credential reference invalidates all active and future grants immediately. Active browser logins must be re-enrolled out-of-band."
        confirmLabel="Revoke access"
        destructive
        loading={revokeCredMutation.isPending}
      />

      <ConfirmationDialog
        open={Boolean(revokeDeviceTarget)}
        onClose={() => setRevokeDeviceTarget(null)}
        onConfirm={() => revokeDeviceTarget && revokeDeviceMutation.mutate(revokeDeviceTarget)}
        title={`Revoke device "${revokeDeviceTarget?.name ?? ''}"?`}
        description="The device will immediately lose access to run commands and local keyring references until re-paired."
        confirmLabel="Revoke device"
        destructive
        loading={revokeDeviceMutation.isPending}
      />
    </div>
  );
};
