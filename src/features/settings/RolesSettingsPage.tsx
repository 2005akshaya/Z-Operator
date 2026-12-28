import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Plus, ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import type { CapabilityCode } from '../../shared/security/rbac';
import { formatQuotedEtag, generateIdempotencyKey, type RoleDefinition } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';
import { GovernanceNav } from './GovernanceNav';

const AVAILABLE_PERMISSIONS: CapabilityCode[] = [
  'task.read',
  'task.write',
  'plan.confirm',
  'run.start',
  'run.read',
  'run.control',
  'data.read',
  'report.create',
  'workflow.read',
  'workflow.write',
  'workflow.publish',
  'template.manage',
  'recording.manage',
  'skill.manage',
  'schedule.manage',
  'employee.manage',
  'goal.manage',
  'discovery.manage',
  'simulation.create',
  'recovery.request',
  'correction.create',
  'correction.read',
  'exception.resolve',
  'roi.read',
  'roi.write',
  'device.manage',
  'approval.read',
  'approval.decide',
  'audit.read',
];

export const RolesSettingsPage: React.FC = () => {
  const { apiClient, activeWorkspaceId } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleDefinition | null>(null);
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [selectedPerms, setSelectedPerms] = useState<string[]>(['task.read', 'run.read']);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const rolesQuery = useQuery({
    queryKey: ['roles', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listRoles(activeWorkspaceId!, { signal }),
  });

  const createRoleMutation = useMutation({
    mutationFn: async () => {
      if (!label.trim()) throw inputProblem('Enter a role label.');
      if (selectedPerms.length === 0) throw inputProblem('Select at least one explicit capability.');
      const keyBase = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      return apiClient.createRole(
        activeWorkspaceId!,
        {
          key: keyBase.length >= 2 ? keyBase : `role_${keyBase || 'custom'}`,
          label: label.trim(),
          description: description.trim(),
          permissions: selectedPerms,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
    },
    onSuccess: (role) => {
      setActionProblem(null);
      setCreateOpen(false);
      setLabel('');
      setDescription('');
      void queryClient.invalidateQueries({ queryKey: ['roles', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Custom role created',
        description: `"${role.label}" created with ${role.permissions.length} explicit capabilities.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: (role: RoleDefinition) =>
      apiClient.updateRole(
        activeWorkspaceId!,
        role.id,
        { label, description, permissions: selectedPerms },
        { ifMatch: formatQuotedEtag(role.revision) },
      ),
    onSuccess: (updated) => {
      setActionProblem(null);
      setEditingRole(null);
      void queryClient.invalidateQueries({ queryKey: ['roles', activeWorkspaceId] });
      pushToast({ tone: 'success', title: `Updated "${updated.label}"` });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const togglePerm = (perm: string) => {
    setSelectedPerms((prev) => (prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]));
  };

  const errorProblem =
    actionProblem?.problem ?? (rolesQuery.error instanceof ApiError ? rolesQuery.error.problem : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & permissions"
        subtitle="Least-privilege role catalog and separation-of-duties matrix"
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => {
              setActionProblem(null);
              setLabel('');
              setDescription('');
              setSelectedPerms(['task.read', 'run.read']);
              setCreateOpen(true);
            }}
          >
            New custom role
          </Button>
        }
      />

      <GovernanceNav />

      <Banner
        tone="info"
        title="Separation of duties is enforced by default"
        description="Workspace administrators cannot implicitly execute tasks or bypass sensitive-write approvals. Built-in roles are immutable."
      />

      {errorProblem && <InlineProblem problem={errorProblem} onRetry={() => void rolesQuery.refetch()} />}

      {rolesQuery.isLoading ? (
        <Card>
          <SkeletonBlock className="h-40 w-full" />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(rolesQuery.data?.items ?? []).map((role) => (
            <Card key={role.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[#14283C]">{role.label}</h2>
                    {role.builtin ? (
                      <StatusChip tone="neutral" label="Built-in · Immutable" icon={<Lock className="h-3 w-3" />} />
                    ) : (
                      <StatusChip tone="primary" label="Custom" icon={<ShieldCheck className="h-3 w-3" />} />
                    )}
                  </div>
                  <p className="mt-1 text-[13px] text-[#526779]">{role.description}</p>
                </div>
                {!role.builtin && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setActionProblem(null);
                      setEditingRole(role);
                      setLabel(role.label);
                      setDescription(role.description);
                      setSelectedPerms(role.permissions);
                    }}
                  >
                    Edit
                  </Button>
                )}
              </div>
              <div className="mt-4 pt-3 border-t border-[#EEF3F6] flex flex-wrap gap-1.5">
                {role.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded border border-[#D9E3E9] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[11px] text-[#3E5263]"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={createOpen || Boolean(editingRole)}
        onClose={() => {
          setCreateOpen(false);
          setEditingRole(null);
        }}
        title={editingRole ? `Edit custom role · ${editingRole.label}` : 'Create custom role'}
        description="Select only the explicit capabilities needed for this role."
        size="lg"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setCreateOpen(false);
                setEditingRole(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createRoleMutation.isPending || updateRoleMutation.isPending}
              onClick={() =>
                editingRole ? updateRoleMutation.mutate(editingRole) : createRoleMutation.mutate()
              }
            >
              {editingRole ? 'Save changes' : 'Create role'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <TextField
            label="Role label"
            required
            placeholder="e.g. Finance report reviewer"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <TextField
            label="Description"
            placeholder="Scoped purpose and review boundaries"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div>
            <p className="text-[13px] font-medium text-[#14283C] mb-2">Explicit capabilities</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {AVAILABLE_PERMISSIONS.map((perm) => (
                <label
                  key={perm}
                  className="flex items-center gap-2 rounded border border-[#D9E3E9] px-3 py-2 text-[12px] font-mono text-[#14283C] cursor-pointer hover:bg-[#F8FAFC]"
                >
                  <input
                    type="checkbox"
                    checked={selectedPerms.includes(perm)}
                    onChange={() => togglePerm(perm)}
                    className="h-4 w-4 accent-[#007C76]"
                  />
                  <span>{perm}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
};
