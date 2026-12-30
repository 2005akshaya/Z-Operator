import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Lock, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import {
  formatQuotedEtag,
  formatTimestamp,
  generateIdempotencyKey,
  type ConsentRecord,
  type PrivacyClass,
  type Site,
} from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmationDialog, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';
import { hasCapability } from '../../shared/security/rbac';
import { GovernanceNav } from './GovernanceNav';

export function parseApprovedPage(input: string) {
  const raw = input.trim();
  if (!raw || /[?#@\\\s]/.test(raw) || /\/\.{1,2}(\/|$)/.test(raw) || raw.includes('%')) return null;
  try {
    const page = new URL(raw);
    const local = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(raw);
    if (!local && (!/^https:\/\//i.test(raw) || page.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(page.hostname))) return null;
    if (!/^\/[A-Za-z0-9._~/-]{0,511}$/.test(page.pathname) || page.pathname.includes('//')) return null;
    return page;
  } catch {
    return null;
  }
}

export const SecurityPrivacyPage: React.FC = () => {
  const { apiClient, activeWorkspaceId, capabilities } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canManagePolicy = hasCapability(capabilities, 'policy.manage');
  const canManageSettingsOrSites =
    canManagePolicy ||
    hasCapability(capabilities, 'workspace.manage');
  const canReadPolicies =
    canManagePolicy ||
    hasCapability(capabilities, 'approval.read') ||
    hasCapability(capabilities, 'audit.read');
  const canManageRetention = hasCapability(capabilities, 'retention.manage');

  const [siteModalOpen, setSiteModalOpen] = useState(false);
  const [siteOrigin, setSiteOrigin] = useState('');
  const siteUrl = parseApprovedPage(siteOrigin);
  const [siteLabel, setSiteLabel] = useState('');
  const [siteCaps, setSiteCaps] = useState<string[]>([
    'navigate',
    'observe',
    'read',
    'extract',
    'screenshot',
  ]);

  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [sensitiveWriteRule, setSensitiveWriteRule] = useState('Separate reviewer required');
  const [siteScopeRule, setSiteScopeRule] = useState('Approved workspace sites only');
  const [retentionRule, setRetentionRule] = useState('Workspace policy (30 days)');
  const [cloudEgressRule, setCloudEgressRule] = useState('Denied by default');

  const [draftPrivacyDefault, setDraftPrivacyDefault] = useState<PrivacyClass | null>(null);
  const [draftRetentionDays, setDraftRetentionDays] = useState<string | null>(null);
  const [draftTimezone, setDraftTimezone] = useState<string | null>(null);
  const [draftMaxRunsPerDay, setDraftMaxRunsPerDay] = useState<string | null>(null);

  const [erasureTarget, setErasureTarget] = useState<string | null>(null);
  const [erasureReason, setErasureReason] = useState('User-requested privacy purge');
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, undefined, { signal }),
  });

  const policiesQuery = useQuery({
    queryKey: ['policies', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && canReadPolicies,
    queryFn: ({ signal }) => apiClient.listPolicies(activeWorkspaceId!, { signal }),
  });

  const settingsQuery = useQuery({
    queryKey: ['workspace-settings', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId) && canManageSettingsOrSites,
    queryFn: ({ signal }) => apiClient.getWorkspaceSettings(activeWorkspaceId!, { signal }),
  });

  const consentsQuery = useQuery({
    queryKey: ['consents', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listConsents(activeWorkspaceId!, { signal }),
  });

  const deletionsQuery = useQuery({
    queryKey: ['deletions', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listDeletions(activeWorkspaceId!, { signal }),
  });

  const privacyDefault: PrivacyClass = draftPrivacyDefault ?? settingsQuery.data?.privacy_default ?? 'internal';
  const retentionDays: string = draftRetentionDays ?? String(settingsQuery.data?.retention_days ?? 30);
  const timezone: string = draftTimezone ?? settingsQuery.data?.timezone ?? 'Asia/Kolkata';
  const maxRunsPerDay: string = draftMaxRunsPerDay ?? String(settingsQuery.data?.max_runs_per_day ?? 25);

  const addSiteMutation = useMutation({
    mutationFn: () =>
      apiClient.createSite(
        activeWorkspaceId!,
        {
          origin: siteUrl!.origin,
          restrictions: { allowed_paths: [siteUrl!.pathname] },
          label: siteLabel.trim() || siteOrigin.trim(),
          capabilities: siteCaps.length > 0 ? siteCaps : ['navigate', 'observe', 'read', 'extract'],
        },
        { idempotencyKey: generateIdempotencyKey() },
      ),
    onSuccess: (created) => {
      setActionProblem(null);
      setSiteModalOpen(false);
      setSiteOrigin('');
      void queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'sites'] });
      setSiteLabel('');
      void queryClient.invalidateQueries({ queryKey: ['sites', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Approved site added',
        description: `${created.origin} is now authorized for read/extract operations.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const toggleSiteMutation = useMutation({
    mutationFn: (site: Site) =>
      apiClient.updateSite(
        activeWorkspaceId!,
        site.id,
        { enabled: !site.enabled },
        { ifMatch: formatQuotedEtag(site.revision) },
      ),
    onSuccess: (updated) => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['sites', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: `${updated.label} ${updated.enabled ? 'enabled' : 'disabled'}`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const publishPolicyMutation = useMutation({
    mutationFn: () => {
      const active = (policiesQuery.data?.items ?? []).find((p) => p.active);
      return apiClient.createPolicy(activeWorkspaceId!, {
        expected_policy_id: active?.id ?? '00000000-0000-4000-8508-000000000002',
        sensitive_write_rule: sensitiveWriteRule,
        site_scope_rule: siteScopeRule,
        retention_rule: retentionRule,
        cloud_egress_rule: cloudEgressRule,
        separate_approver_required: true,
      });
    },
    onSuccess: (snap) => {
      setActionProblem(null);
      setPolicyModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['policies', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: `Policy snapshot v${snap.version} published`,
        description: 'Previous snapshots remain immutable for historical run provenance.',
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const saveSettingsMutation = useMutation({
    mutationFn: () =>
      apiClient.updateWorkspaceSettings(
        activeWorkspaceId!,
        {
          privacy_default: privacyDefault,
          retention_days: Math.max(1, Number.parseInt(retentionDays, 10) || 30),
          timezone,
          max_runs_per_day: Math.max(1, Number.parseInt(maxRunsPerDay, 10) || 25),
        },
        settingsQuery.data ? { ifMatch: formatQuotedEtag(settingsQuery.data.revision) } : undefined,
      ),
    onSuccess: (updated) => {
      setActionProblem(null);
      setDraftPrivacyDefault(null);
      setDraftRetentionDays(null);
      setDraftTimezone(null);
      setDraftMaxRunsPerDay(null);
      void queryClient.invalidateQueries({ queryKey: ['workspace-settings', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Workspace settings saved',
        description: `Retention: ${updated.retention_days} days · Privacy default: ${updated.privacy_default}.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const consentMutation = useMutation({
    mutationFn: (consent: ConsentRecord) =>
      apiClient.recordConsent(activeWorkspaceId!, {
        kind: consent.kind,
        granted: !consent.granted,
      }),
    onSuccess: (_, consent) => {
      void queryClient.invalidateQueries({ queryKey: ['consents', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: `${consent.kind.replace(/_/g, ' ')} consent ${consent.granted ? 'withdrawn' : 'granted'}`,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (resourceKind: string) =>
      apiClient.requestDeletion(activeWorkspaceId!, {
        resource_kind: resourceKind,
        reason: erasureReason,
      }),
    onSuccess: (job) => {
      setErasureTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['deletions', activeWorkspaceId] });
      pushToast({
        tone: 'warning',
        title: 'Erasure job recorded',
        description: `Removed ${job.removed_count} records for ${job.resource_kind}.`,
      });
    },
    onError: (err) => {
      setErasureTarget(null);
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const errorProblem =
    actionProblem?.problem ??
    (settingsQuery.error instanceof ApiError
      ? settingsQuery.error.problem
      : policiesQuery.error instanceof ApiError
        ? policiesQuery.error.problem
        : null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security, policies & privacy"
        subtitle="Approved site origins, immutable policy snapshots, retention windows, consents, and erasure jobs"
        meta={<SyntheticDataNotice />}
      />

      <GovernanceNav />

      {errorProblem && (
        <InlineProblem
          problem={errorProblem}
          onRetry={() => {
            setActionProblem(null);
            void sitesQuery.refetch();
            void policiesQuery.refetch();
            void settingsQuery.refetch();
          }}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-5">
          <Card
            title="Approved sites"
            subtitle="Only explicitly listed origins may be accessed by browser runners"
            actions={
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                disabled={!canManageSettingsOrSites}
                disabledReason="Requires workspace.manage or policy.manage capability"
                onClick={() => {
                  setActionProblem(null);
                  setSiteModalOpen(true);
                }}
              >
                Add site
              </Button>
            }
          >
            {sitesQuery.isLoading ? (
              <SkeletonBlock className="h-24 w-full" />
            ) : (
              <div className="space-y-2.5">
                {(sitesQuery.data?.items ?? []).map((site) => (
                  <div
                    key={site.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[10px] border border-[#E2EBF0] bg-[#F8FAFC] p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Globe className="h-4 w-4 text-[#007C76]" aria-hidden="true" />
                        <span className="text-[14px] font-semibold text-[#14283C]">{site.label}</span>
                        <StatusChip
                          tone={site.enabled ? 'success' : 'neutral'}
                          label={site.enabled ? 'Authorized' : 'Disabled'}
                        />
                      </div>
                      <p className="text-[12px] font-mono text-[#526779] mt-0.5">{site.origin}{site.restrictions.allowed_paths.join(', ')}</p>
                      <p className="text-[12px] text-[#6E8293] mt-0.5">
                        Capabilities: {site.capabilities.join(', ')}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!canManageSettingsOrSites}
                      disabledReason="Requires workspace.manage or policy.manage capability"
                      loading={toggleSiteMutation.isPending && toggleSiteMutation.variables?.id === site.id}
                      onClick={() => toggleSiteMutation.mutate(site)}
                    >
                      {site.enabled ? 'Disable' : 'Enable'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card
            title="Immutable policy snapshots"
            subtitle="Each run records the exact policy version active at start"
            actions={
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                disabled={!canManagePolicy}
                disabledReason="Requires workspace policy.manage capability"
                onClick={() => {
                  setActionProblem(null);
                  setPolicyModalOpen(true);
                }}
              >
                New snapshot
              </Button>
            }
          >
            <div className="space-y-3">
              {!canReadPolicies && (
                <p className="text-[13px] text-[#526779]">
                  Policy snapshots are visible to members with policy, approval, or audit read access.
                </p>
              )}
              {(policiesQuery.data?.items ?? []).map((policy) => (
                <div
                  key={policy.id}
                  className="rounded-[10px] border border-[#E2EBF0] bg-white p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14px] font-semibold text-[#14283C]">
                      Policy v{policy.version}
                    </span>
                    <StatusChip
                      tone={policy.active ? 'success' : 'neutral'}
                      label={policy.active ? 'Active' : 'Archived'}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px] text-[#526779]">
                    <p>Sensitive write: <strong className="text-[#14283C]">{policy.sensitive_write_rule}</strong></p>
                    <p>Site scope: <strong className="text-[#14283C]">{policy.site_scope_rule}</strong></p>
                    <p>Retention: <strong className="text-[#14283C]">{policy.retention_rule}</strong></p>
                    <p>Cloud egress: <strong className="text-[#14283C]">{policy.cloud_egress_rule}</strong></p>
                  </div>
                  <p className="text-[11px] text-[#6E8293]">
                    Published by {policy.created_by} · {formatTimestamp(policy.created_at)}
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="lg:col-span-5 space-y-5">
          <Card title="Workspace retention & privacy">
            <div className="space-y-4">
              <Banner
                tone="success"
                title="Free-only mode is locked on"
                description="Automatic paid fallback and paid upgrades are permanently disabled for this pilot workspace."
              />
              <Select
                label="Default data classification"
                value={privacyDefault}
                onChange={(e) => setDraftPrivacyDefault(e.target.value as PrivacyClass)}
                options={[
                  { value: 'public', label: 'Public' },
                  { value: 'internal', label: 'Internal (recommended)' },
                  { value: 'confidential', label: 'Confidential' },
                  { value: 'restricted', label: 'Restricted (local-only)' },
                ]}
              />
              <div className="grid grid-cols-2 gap-3">
                <TextField
                  label="Retention (days)"
                  type="number"
                  min="1"
                  max="365"
                  value={retentionDays}
                  onChange={(e) => setDraftRetentionDays(e.target.value)}
                />
                <TextField
                  label="Max runs / day"
                  type="number"
                  min="1"
                  max="500"
                  value={maxRunsPerDay}
                  onChange={(e) => setDraftMaxRunsPerDay(e.target.value)}
                />
              </div>
              <TextField
                label="Workspace timezone"
                value={timezone}
                onChange={(e) => setDraftTimezone(e.target.value)}
              />
              <div className="flex items-center justify-between rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] px-3.5 py-2.5 text-[13px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#14283C]">
                  <Lock className="h-3.5 w-3.5 text-[#007C76]" />
                  Free-only enforcement
                </span>
                <StatusChip tone="success" label="Immutable · On" icon={<ShieldCheck className="h-3.5 w-3.5" />} />
              </div>
              <Button
                variant="primary"
                fullWidth
                disabled={!canManageSettingsOrSites}
                disabledReason="Requires workspace.manage or policy.manage capability"
                loading={saveSettingsMutation.isPending}
                onClick={() => saveSettingsMutation.mutate()}
              >
                Save workspace settings
              </Button>
            </div>
          </Card>

          <Card title="Privacy consents" subtitle="Explicit opt-in controls">
            <div className="space-y-2.5">
              {(consentsQuery.data ?? []).map((consent) => (
                <div
                  key={consent.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#E2EBF0] p-3"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#14283C] capitalize">
                      {consent.kind.replace(/_/g, ' ')}
                    </p>
                    <p className="text-[12px] text-[#526779]">{consent.scope_label}</p>
                  </div>
                  <Button
                    variant={consent.granted ? 'danger-outline' : 'secondary'}
                    size="sm"
                    onClick={() => consentMutation.mutate(consent)}
                  >
                    {consent.granted ? 'Withdraw' : 'Grant'}
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          <Card
            title="Data erasure jobs"
            subtitle="Purge ephemeral frames or opt-in discovery signals"
            actions={
              <Button
                variant="danger-outline"
                size="sm"
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                disabled={!canManageRetention}
                disabledReason="Requires workspace retention.manage capability"
                onClick={() => setErasureTarget('ephemeral_frames')}
              >
                Purge frames
              </Button>
            }
          >
            <div className="space-y-2.5">
              {(deletionsQuery.data ?? []).map((job) => (
                <div key={job.id} className="rounded-lg border border-[#E2EBF0] bg-[#F8FAFC] p-3 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#14283C]">{job.resource_kind}</span>
                    <StatusChip tone="success" label={`${job.state} · ${job.removed_count} removed`} />
                  </div>
                  <p className="text-[#526779] mt-1">{job.reason}</p>
                  <p className="text-[#6E8293] mt-0.5 tabular-nums">{formatTimestamp(job.created_at)}</p>
                </div>
              ))}
              {(deletionsQuery.data ?? []).length === 0 && (
                <p className="text-[13px] text-[#526779]">No erasure jobs recorded yet.</p>
              )}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={siteModalOpen}
        onClose={() => setSiteModalOpen(false)}
        title="Add approved site origin"
        description="Browser runners will refuse navigation to any origin not authorized here."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSiteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!siteUrl || !siteCaps.length}
              loading={addSiteMutation.isPending}
              onClick={() => addSiteMutation.mutate()}
            >
              Authorize site
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <TextField
            label="Site origin or approved page URL"
            required
            placeholder="https://portal.company.com"
            value={siteOrigin}
            onChange={(e) => setSiteOrigin(e.target.value)}
          />
          <p className="text-sm text-[#526779] break-all">
            {siteUrl ? 'Approve ' + siteUrl.origin + siteUrl.pathname
              : 'Enter the final HTTPS page URL, such as https://portal.company.com/news. Omit credentials, query strings and fragments.'}
          </p>
          <TextField
            label="Display label"
            placeholder="Supplier portal"
            value={siteLabel}
            onChange={(e) => setSiteLabel(e.target.value)}
          />
          <div>
            <p className="text-[13px] font-medium text-[#14283C] mb-2">Permitted browser capabilities</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(['navigate', 'observe', 'read', 'extract', 'screenshot', 'click', 'type', 'select', 'submit'] as const).map(
                (cap) => (
                  <label
                    key={cap}
                    className="flex items-center gap-2 rounded border border-[#D9E3E9] px-2.5 py-1.5 text-[12px] font-mono text-[#14283C] cursor-pointer hover:bg-[#F8FAFC]"
                  >
                    <input
                      type="checkbox"
                      checked={siteCaps.includes(cap)}
                      onChange={() =>
                        setSiteCaps((prev) =>
                          prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap],
                        )
                      }
                      className="h-4 w-4 accent-[#007C76]"
                    />
                    <span>{cap}</span>
                  </label>
                ),
              )}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title="Publish new immutable policy snapshot"
        description="Creates the next policy version while preserving prior versions for audit history."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPolicyModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={publishPolicyMutation.isPending}
              onClick={() => publishPolicyMutation.mutate()}
            >
              Publish snapshot
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          {actionProblem && <InlineProblem problem={actionProblem.problem} />}
          <TextField
            label="Sensitive write rule"
            value={sensitiveWriteRule}
            onChange={(e) => setSensitiveWriteRule(e.target.value)}
          />
          <TextField
            label="Site scope rule"
            value={siteScopeRule}
            onChange={(e) => setSiteScopeRule(e.target.value)}
          />
          <TextField
            label="Retention rule"
            value={retentionRule}
            onChange={(e) => setRetentionRule(e.target.value)}
          />
          <TextField
            label="Cloud egress rule"
            value={cloudEgressRule}
            onChange={(e) => setCloudEgressRule(e.target.value)}
          />
        </div>
      </Modal>

      <ConfirmationDialog
        open={Boolean(erasureTarget)}
        onClose={() => setErasureTarget(null)}
        onConfirm={() => erasureTarget && deleteMutation.mutate(erasureTarget)}
        title="Request data erasure?"
        description="This creates an audited deletion job for ephemeral preview frames while keeping immutable audit logs intact."
        confirmLabel="Confirm erasure"
        destructive
        loading={deleteMutation.isPending}
      >
        <div className="mt-3">
          <TextField
            label="Erasure reason"
            value={erasureReason}
            onChange={(e) => setErasureReason(e.target.value)}
          />
        </div>
      </ConfirmationDialog>
    </div>
  );
};
