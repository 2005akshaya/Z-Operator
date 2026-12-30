import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { formatQuotedEtag, formatTimestamp, generateIdempotencyKey, type WorkspaceMember } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { InlineProblem, StatusChip, type SemanticTone } from '../../shared/ui/StatusIndicators';
import { Card, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';
import { hasCapability } from '../../shared/security/rbac';
import { GovernanceNav } from './GovernanceNav';

function memberTone(status: WorkspaceMember['status']): SemanticTone {
  if (status === 'active') return 'success';
  if (status === 'invited') return 'warning';
  if (status === 'suspended') return 'neutral';
  return 'danger';
}

export const TeamSettingsPage: React.FC = () => {
  const { apiClient, isPreviewMode, activeWorkspaceId, activeWorkspace, capabilities, refreshWorkspaceMembership } = useApp();
  const canReadWorkflows =
    isPreviewMode ||
    hasCapability(capabilities, 'workflow.read') ||
    hasCapability(capabilities, 'workflow.write') ||
    hasCapability(capabilities, 'audit.read');
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [inviteLink, setInviteLink] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState('');

  const [roleEditTarget, setRoleEditTarget] = useState<WorkspaceMember | null>(null);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);

  const [grantOpen, setGrantOpen] = useState(false);
  const [grantMemberId, setGrantMemberId] = useState('');
  const [grantKind, setGrantKind] = useState<'site' | 'workflow'>('site');
  const [grantResourceId, setGrantResourceId] = useState('');
  const [grantCapability, setGrantCapability] = useState('read_and_extract');

  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const membersQuery = useQuery({
    queryKey: ['members', activeWorkspaceId],
    refetchOnWindowFocus: 'always',
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listMembers(activeWorkspaceId!, undefined, { signal }),
  });

  const rolesQuery = useQuery({
    queryKey: ['roles', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listRoles(activeWorkspaceId!, { signal }),
  });

  const policiesQuery = useQuery({
    queryKey: ['policies', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listPolicies(activeWorkspaceId!, { signal }),
  });

  const grantsQuery = useQuery({
    queryKey: ['resource-grants', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listResourceGrants(activeWorkspaceId!, undefined, { signal }),
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', activeWorkspaceId, 'team-sidebar'],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listNotifications(activeWorkspaceId!, { limit: 4 }, { signal }),
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && grantOpen,
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, undefined, { signal }),
  });

  const workflowsQuery = useQuery({
    queryKey: ['workflows', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && grantOpen && grantKind === 'workflow' && canReadWorkflows,
    queryFn: ({ signal }) => apiClient.listWorkflows(activeWorkspaceId!, undefined, { signal }),
  });

  const inviteMutation = useMutation({
    mutationFn: () =>
      apiClient.createInvitation(
        activeWorkspaceId!,
        {
          email: inviteEmail,
          role_id: inviteRoleId,
        },
        { idempotencyKey: generateIdempotencyKey() },
      ),
    onSuccess: (member) => {
      setActionProblem(null);
      setInviteLink(member.invitation_token ? window.location.origin + '/workspaces#invite=' + encodeURIComponent(member.invitation_token) : '');
      setInviteOpen(false);
      setInviteEmail('');
      void queryClient.invalidateQueries({ queryKey: ['members', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Invitation created',
        description: member.invitation_token ? "Share the private link with the recipient." : `Invitation created for ${member.email}. Delivery requires configured email.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const cancelInviteMutation = useMutation({
    mutationFn: (invitationId: string) => apiClient.deleteInvitation(activeWorkspaceId!, invitationId),
    onSuccess: () => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['members', activeWorkspaceId] });
      pushToast({ tone: 'info', title: 'Invitation cancelled' });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ member, status }: { member: WorkspaceMember; status: 'active' | 'suspended' | 'revoked' }) =>
      apiClient.updateMember(
        activeWorkspaceId!,
        member.id,
        { status },
        { ifMatch: formatQuotedEtag(member.revision) },
      ),
    onSuccess: async (updated) => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['members', activeWorkspaceId] });
      await refreshWorkspaceMembership();
      pushToast({
        tone: 'info',
        title: `Updated ${updated.name}`,
        description: `Status is now ${updated.status}.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const setRolesMutation = useMutation({
    mutationFn: (member: WorkspaceMember) =>
      apiClient.setMemberRoles(
        activeWorkspaceId!,
        member.id,
        { role_ids: selectedRoleIds },
        { ifMatch: formatQuotedEtag(member.revision) },
      ),
    onSuccess: async (updated) => {
      setActionProblem(null);
      setRoleEditTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['members', activeWorkspaceId] });
      await refreshWorkspaceMembership();
      pushToast({
        tone: 'success',
        title: 'Member roles updated',
        description: `${updated.name}: ${updated.role_label}.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const createGrantMutation = useMutation({
    mutationFn: () =>
      apiClient.createResourceGrant(activeWorkspaceId!, {
        member_id: grantMemberId || membersQuery.data?.items[0]?.id || '',
        resource_kind: grantKind,
        resource_id:
          grantResourceId ||
          (grantKind === 'site' ? sitesQuery.data?.items[0]?.id : workflowsQuery.data?.items[0]?.id) ||
          '',
        capability: grantCapability,
      }),
    onSuccess: () => {
      setActionProblem(null);
      setGrantOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['resource-grants', activeWorkspaceId] });
      pushToast({ tone: 'success', title: 'Resource grant created' });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const deleteGrantMutation = useMutation({
    mutationFn: (grantId: string) => apiClient.deleteResourceGrant(activeWorkspaceId!, grantId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['resource-grants', activeWorkspaceId] });
      pushToast({ tone: 'info', title: 'Resource grant removed' });
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () =>
      apiClient.markAllNotificationsRead(activeWorkspaceId!, { through: new Date().toISOString() }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications', activeWorkspaceId] });
      pushToast({ tone: 'success', title: 'All notifications marked read' });
    },
  });

  const activePolicy = (policiesQuery.data?.items ?? []).find((p) => p.active) ?? policiesQuery.data?.items[0] ?? null;
  const notifications = notificationsQuery.data?.items ?? [];
  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const errorProblem =
    actionProblem?.problem ??
    (membersQuery.error instanceof ApiError ? membersQuery.error.problem : null);

  return (
    <div className="space-y-6">
      {inviteLink && <div className="mb-4 space-y-2">
        <p>Share this private link only with the invited user. Ask them to sign in first.</p>
        <input aria-label="Private invitation link" readOnly value={inviteLink} className="w-full" onFocus={e => e.target.select()} />
        <Button variant="secondary" onClick={() => setInviteLink('')}>Dismiss link</Button>
      </div>}
      <PageHeader
        title="Team & permissions"
        subtitle={`${activeWorkspace?.name ?? 'Workspace'} · Scoped roles and protected access`}
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant="primary"
            leftIcon={<UserPlus className="h-4 w-4" />}
            onClick={() => {
              setActionProblem(null);
              const defaultRole = (rolesQuery.data?.items ?? []).find((r) => r.key === 'operator');
              setInviteRoleId(defaultRole?.id ?? rolesQuery.data?.items[0]?.id ?? '');
              setInviteOpen(true);
            }}
          >
            Invite member
          </Button>
        }
      />

      <GovernanceNav />

      {errorProblem && (
        <InlineProblem
          problem={errorProblem}
          onRetry={() => {
            setActionProblem(null);
            void membersQuery.refetch();
          }}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-5">
          <Card title="Workspace members">
            {membersQuery.isLoading ? (
              <SkeletonBlock className="h-36 w-full" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E8EFF3] text-[12px] font-medium text-[#526779]">
                      <th className="py-2 pr-4">Member</th>
                      <th className="py-2 pr-4">Role</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                    {(membersQuery.data?.items ?? []).map((member) => (
                      <tr key={member.id}>
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-[#14283C]">{member.name}</p>
                          <p className="text-[12px] text-[#526779]">{member.email}</p>
                        </td>
                        <td className="py-3 pr-4 text-[#14283C]">{member.role_label}</td>
                        <td className="py-3 pr-4">
                          <StatusChip
                            tone={memberTone(member.status)}
                            label={member.status.charAt(0).toUpperCase() + member.status.slice(1)}
                          />
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {member.status === 'invited' && member.invitation_id ? (
                              <Button
                                variant="danger-outline"
                                size="sm"
                                loading={
                                  cancelInviteMutation.isPending &&
                                  cancelInviteMutation.variables === member.invitation_id
                                }
                                onClick={() => cancelInviteMutation.mutate(member.invitation_id!)}
                              >
                                Cancel invite
                              </Button>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => {
                                    setActionProblem(null);
                                    setRoleEditTarget(member);
                                    setSelectedRoleIds(member.role_ids);
                                  }}
                                >
                                  Roles
                                </Button>
                                {member.status === 'active' ? (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => statusMutation.mutate({ member, status: 'suspended' })}
                                    >
                                      Suspend
                                    </Button>
                                    <Button
                                      variant="danger-outline"
                                      size="sm"
                                      onClick={() => statusMutation.mutate({ member, status: 'revoked' })}
                                    >
                                      Revoke
                                    </Button>
                                  </>
                                ) : member.status === 'suspended' ? (
                                  <>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => statusMutation.mutate({ member, status: 'active' })}
                                    >
                                      Reactivate
                                    </Button>
                                    <Button
                                      variant="danger-outline"
                                      size="sm"
                                      onClick={() => statusMutation.mutate({ member, status: 'revoked' })}
                                    >
                                      Revoke
                                    </Button>
                                  </>
                                ) : null}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card
            title="Policy and scope"
            actions={
              <Link to="/settings/security">
                <Button variant="secondary" size="sm">
                  Manage policies
                </Button>
              </Link>
            }
          >
            {activePolicy ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E8EFF3] text-[12px] font-medium text-[#526779]">
                      <th className="py-2 pr-4">Permission</th>
                      <th className="py-2">Rule</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF3F6] text-[13px]">
                    <tr>
                      <td className="py-2.5 pr-4 font-semibold text-[#14283C]">Sensitive write</td>
                      <td className="py-2.5 text-[#526779]">{activePolicy.sensitive_write_rule}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-4 font-semibold text-[#14283C]">Site scope</td>
                      <td className="py-2.5 font-mono text-[12px] text-[#526779]">{activePolicy.site_scope_rule}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-4 font-semibold text-[#14283C]">Retention</td>
                      <td className="py-2.5 text-[#526779]">{activePolicy.retention_rule}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-4 font-semibold text-[#14283C]">Cloud egress</td>
                      <td className="py-2.5 text-[#526779]">{activePolicy.cloud_egress_rule}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <SkeletonBlock className="h-24 w-full" />
            )}
          </Card>

          <Card
            title="Scoped resource grants"
            subtitle="Explicit per-site and per-workflow permissions"
            actions={
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  setGrantMemberId(membersQuery.data?.items[0]?.id ?? '');
                  setGrantResourceId('');
                  setGrantOpen(true);
                }}
              >
                Add grant
              </Button>
            }
          >
            {(grantsQuery.data?.items ?? []).length === 0 ? (
              <p className="text-[13px] text-[#526779]">No explicit resource grants configured.</p>
            ) : (
              <ul className="divide-y divide-[#EEF3F6]">
                {(grantsQuery.data?.items ?? []).map((grant) => (
                  <li key={grant.id} className="py-3 flex items-center justify-between gap-3 text-[13px]">
                    <div>
                      <p className="font-semibold text-[#14283C]">
                        {grant.member_name}{' '}
                        <span className="font-normal text-[#526779]">
                          → {grant.resource_kind}: {grant.resource_label}
                        </span>
                      </p>
                      <p className="text-[12px] font-mono text-[#526779]">{grant.capability}</p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => deleteGrantMutation.mutate(grant.id)}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="lg:col-span-4">
          <Card title="Notifications" subtitle={`${unreadCount} unread · Recipient-scoped`}>
            <div className="space-y-3">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className="rounded-[10px] border border-[#E2EBF0] bg-[#F8FAFC] p-3.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[#14283C]">{n.title}</span>
                    {!n.read_at && <StatusChip tone="warning" label="Unread" />}
                  </div>
                  <p className="text-[12px] text-[#526779]">{n.body}</p>
                  <p className="text-[11px] text-[#6E8293] tabular-nums">{formatTimestamp(n.created_at)}</p>
                </div>
              ))}
              {notifications.length === 0 && (
                <p className="text-[13px] text-[#526779]">No recent notifications.</p>
              )}

              <div className="pt-2 space-y-2">
                <Button
                  variant="secondary"
                  fullWidth
                  disabled={unreadCount === 0}
                  loading={markAllReadMutation.isPending}
                  onClick={() => markAllReadMutation.mutate()}
                >
                  Mark all read
                </Button>
                <Link to="/settings/notifications" className="block">
                  <Button variant="secondary" fullWidth>
                    Preferences
                  </Button>
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite workspace member"
        description="Assign an explicit least-privilege role. Invitations expire automatically."
        footer={
          <>
            <Button variant="secondary" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!inviteRoleId || !inviteEmail.trim()}
              loading={inviteMutation.isPending}
              onClick={() => inviteMutation.mutate()}
            >
              Send invitation
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <TextField
            label="Email address"
            type="email"
            required
            placeholder={isPreviewMode ? 'teammate@example.test' : 'teammate@company.com'}
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <Select
            label="Initial role"
            value={inviteRoleId}
            onChange={(e) => setInviteRoleId(e.target.value)}
            options={[
              {value: '', label: 'Choose a role'},
              ...(rolesQuery.data?.items ?? []).map((r) => ({value: r.id, label: r.label})),
            ]}
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(roleEditTarget)}
        onClose={() => setRoleEditTarget(null)}
        title={`Assign roles · ${roleEditTarget?.name ?? ''}`}
        description="Separation of duties is enforced: the sole active owner cannot be removed."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRoleEditTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={setRolesMutation.isPending}
              onClick={() => roleEditTarget && setRolesMutation.mutate(roleEditTarget)}
            >
              Save roles
            </Button>
          </>
        }
      >
        <div className="space-y-2.5">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          {(rolesQuery.data?.items ?? []).map((role) => {
            const checked = selectedRoleIds.includes(role.id);
            return (
              <label
                key={role.id}
                className="flex items-start gap-3 rounded-lg border border-[#D9E3E9] p-3 cursor-pointer hover:bg-[#F8FAFC]"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelectedRoleIds((prev) =>
                      prev.includes(role.id) ? prev.filter((id) => id !== role.id) : [...prev, role.id],
                    )
                  }
                  className="mt-0.5 h-4 w-4 accent-[#007C76]"
                />
                <span>
                  <span className="block text-[13px] font-semibold text-[#14283C]">{role.label}</span>
                  <span className="block text-[12px] text-[#526779]">{role.description}</span>
                </span>
              </label>
            );
          })}
        </div>
      </Modal>

      <Modal
        open={grantOpen}
        onClose={() => setGrantOpen(false)}
        title="Add resource grant"
        description="Bind a specific workspace member to an authorized site or workflow capability."
        footer={
          <>
            <Button variant="secondary" onClick={() => setGrantOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createGrantMutation.isPending}
              onClick={() => createGrantMutation.mutate()}
            >
              Create grant
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <Select
            label="Member"
            value={grantMemberId}
            onChange={(e) => setGrantMemberId(e.target.value)}
            options={(membersQuery.data?.items ?? []).map((m) => ({
              value: m.id,
              label: `${m.name} (${m.role_label})`,
            }))}
          />
          <Select
            label="Resource type"
            value={grantKind}
            onChange={(e) => {
              setGrantKind(e.target.value as 'site' | 'workflow');
              setGrantResourceId('');
            }}
            options={[
              { value: 'site', label: 'Approved site' },
              { value: 'workflow', label: 'Workflow' },
            ]}
          />
          <Select
            label="Resource"
            value={grantResourceId}
            onChange={(e) => setGrantResourceId(e.target.value)}
            options={
              grantKind === 'site'
                ? (sitesQuery.data?.items ?? []).map((s) => ({
                    value: s.id,
                    label: s.origin.replace(/^https?:\/\//, ''),
                  }))
                : (workflowsQuery.data?.items ?? []).map((w) => ({
                    value: w.id,
                    label: w.name,
                  }))
            }
          />
          <TextField
            label="Capability scope"
            value={grantCapability}
            onChange={(e) => setGrantCapability(e.target.value)}
            placeholder="e.g. read_and_extract"
          />
        </div>
      </Modal>
    </div>
  );
};
