import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Plus, ShieldAlert } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import { generateIdempotencyKey, type Problem, type Workspace } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { RadioCardGroup, TextField } from '../../shared/ui/FormControls';
import { InlineProblem, PlaneBadge, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, Modal, PageHeader } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

/**
 * Screen A04: Workspace switcher (/workspaces) — Visual reference M16.
 * Enforces strict tenant isolation: switching workspaces verifies backend authorization,
 * cancels in-flight queries, purges TanStack Query cache, and closes all EventStream subscriptions.
 */
export const WorkspacesPage: React.FC = () => {
  const {
    apiClient,
    workspaces,
    activeWorkspaceId,
    selectWorkspace,
    refreshWorkspaces,
  } = useApp();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<'individual' | 'organization'>('organization');
  const [creating, setCreating] = useState(false);

  const handleSwitch = async (ws: Workspace) => {
    setProblem(null);
    setSwitchingId(ws.id);
    try {
      await selectWorkspace(ws.id);
      pushToast({
        tone: 'success',
        title: `Switched to ${ws.name}`,
        description: 'Previous workspace cache and live streams were cleared.',
      });
      navigate('/dashboard');
    } catch (err) {
      if (isApiError(err)) {
        setProblem(err.problem);
      }
    } finally {
      setSwitchingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setCreating(true);
    try {
      const created = await apiClient.createWorkspace(
        { name: newName.trim(), kind: newKind },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await refreshWorkspaces();
      await selectWorkspace(created.id);
      setModalOpen(false);
      setNewName('');
      pushToast({
        tone: 'success',
        title: 'Workspace created',
        description: `${created.name} is now active.`,
      });
      navigate('/dashboard');
    } catch (err) {
      if (isApiError(err)) {
        setProblem(err.problem);
      }
    } finally {
      setCreating(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Workspaces"
        subtitle="Switch between authorized workspaces. Changing workspaces clears cached queries and active live streams."
        actions={
          <Button
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => {
              setProblem(null);
              setModalOpen(true);
            }}
          >
            Create workspace
          </Button>
        }
      />

      {problem && (
        <div className="mb-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {workspaces.map((ws) => {
          const isActive = ws.id === activeWorkspaceId;
          const isRevoked = ws.status === 'revoked';

          return (
            <Card key={ws.id} className="flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-[16px] font-semibold text-[#14283C] truncate">{ws.name}</h2>
                    <p className="text-[12px] font-mono text-[#526779] mt-0.5 truncate">
                      {ws.slug} · rev {ws.revision}
                    </p>
                  </div>
                  <StatusChip
                    tone={isRevoked ? 'danger' : isActive ? 'success' : 'neutral'}
                    label={isRevoked ? 'Revoked' : isActive ? 'Active' : ws.status}
                    icon={
                      isRevoked ? (
                        <ShieldAlert className="h-3.5 w-3.5" />
                      ) : isActive ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : undefined
                    }
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <PlaneBadge plane={ws.plane} />
                  <StatusChip
                    tone="neutral"
                    label={ws.kind === 'organization' ? 'Organization' : 'Individual'}
                  />
                </div>

                {isRevoked && (
                  <p className="mt-3 text-[12px] leading-[18px] text-[#A32C39]">
                    Membership revoked. Selecting this workspace tests server-enforced 403 access denial without exposing tenant records.
                  </p>
                )}
              </div>

              <div className="pt-2 border-t border-[#E8EFF3] flex items-center justify-between gap-2">
                {isActive ? (
                  <Button variant="secondary" size="sm" fullWidth onClick={() => navigate('/dashboard')}>
                    Open active workspace
                  </Button>
                ) : (
                  <Button
                    variant={isRevoked ? 'danger-outline' : 'primary'}
                    size="sm"
                    fullWidth
                    loading={switchingId === ws.id}
                    onClick={() => void handleSwitch(ws)}
                  >
                    {isRevoked ? 'Attempt access (403 check)' : 'Switch workspace'}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Create a new workspace"
        description="New workspaces start isolated on the local execution plane with zero shared credentials."
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={creating}
              onClick={(e) => void handleCreate(e)}
              disabled={newName.trim().length < 2}
            >
              Create workspace
            </Button>
          </>
        }
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <TextField
            label="Workspace name"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Northstar Finance Ops"
            helperText="Minimum 2 characters. Uses an Idempotency-Key to prevent duplicate creation."
          />
          <RadioCardGroup
            name="create_ws_kind"
            legend="Workspace type"
            value={newKind}
            onChange={setNewKind}
            options={[
              {
                value: 'organization',
                title: 'Organization',
                description: 'Team RBAC with separated operator and approver roles.',
              },
              {
                value: 'individual',
                title: 'Individual',
                description: 'Personal local workspace.',
              },
            ]}
          />
        </form>
      </Modal>
    </div>
  );
};
