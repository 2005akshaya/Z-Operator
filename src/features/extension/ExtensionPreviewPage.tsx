import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  Fingerprint,
  PlayCircle,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { hasCapability } from '../../shared/security/rbac';
import { generateIdempotencyKey, type DeviceSession, type Pairing } from '../../shared/types/contracts';
import { BrandMark } from '../../shared/ui/BrandMark';
import { Button } from '../../shared/ui/Button';
import { Select, TextArea, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, RunStateChip, StatusChip } from '../../shared/ui/StatusIndicators';
import { PageHeader } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export type ExtensionPanelKind = 'popup' | 'task' | 'run' | 'record' | 'pair';

interface ExtensionPreviewPageProps {
  panel: ExtensionPanelKind;
}

const PANEL_TABS: { id: ExtensionPanelKind; to: string; label: string; code: string }[] = [
  { id: 'popup', to: '/extension-preview/popup', label: 'Popup & Gallery', code: 'X01' },
  { id: 'pair', to: '/extension-preview/pair', label: 'Pair & Tab', code: 'X05' },
  { id: 'task', to: '/extension-preview/task', label: 'Quick Task', code: 'X02' },
  { id: 'run', to: '/extension-preview/run', label: 'Live Run', code: 'X03' },
  { id: 'record', to: '/extension-preview/record', label: 'Record Tab', code: 'X04' },
];

const ExtensionChrome: React.FC<{
  badge: string;
  children: React.ReactNode;
  widthClass?: string;
}> = ({ badge, children, widthClass = 'w-full max-w-[400px]' }) => (
  <div
    className={`${widthClass} rounded-[16px] border border-[#D9E3E9] bg-white shadow-sm overflow-hidden flex flex-col`}
  >
    <div className="bg-[#11263A] px-4 py-3 flex items-center justify-between gap-2 text-white">
      <BrandMark tone="light" />
      <span className="text-[12px] font-medium text-[#CFE0EA]">{badge}</span>
    </div>
    <div className="p-5 flex-1 space-y-4">{children}</div>
  </div>
);

export const ExtensionPreviewPage: React.FC<ExtensionPreviewPageProps> = ({ panel }) => {
  const { isPreviewMode } = useApp();
  return isPreviewMode ? <PreviewPanels panel={panel} /> : <CompanionPanels panel={panel} />;
};

const CompanionPanels: React.FC<ExtensionPreviewPageProps> = ({ panel }) => {
  const { apiClient, activeWorkspaceId, capabilities } = useApp();
  const allowed = {
    pair: hasCapability(capabilities, 'device.manage'),
    task: hasCapability(capabilities, 'task.write'),
    run: hasCapability(capabilities, 'run.read'),
    record: hasCapability(capabilities, 'recording.manage'),
  };
  const visible = (key: keyof typeof allowed) => panel === 'popup' || panel === key;
  const devices = useQuery({
    queryKey: ['devices', activeWorkspaceId, 'companion'],
    enabled: !!activeWorkspaceId && visible('pair') && allowed.pair,
    queryFn: ({ signal }) => apiClient.listDevices(activeWorkspaceId!, undefined, { signal }),
  });
  const runs = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'companion'],
    enabled: !!activeWorkspaceId && visible('run') && allowed.run,
    queryFn: ({ signal }) => apiClient.listRuns(activeWorkspaceId!, { limit: 1 }, { signal }),
  });
  const recordings = useQuery({
    queryKey: ['recordings', activeWorkspaceId, 'companion'],
    enabled: !!activeWorkspaceId && visible('record') && allowed.record,
    queryFn: ({ signal }) => apiClient.listRecordings(activeWorkspaceId!, { signal }),
  });
  const run = runs.data?.items[0];
  const recording = recordings.data?.items[0];
  const linkStyle = 'inline-block text-sm font-semibold text-[#00645F] underline underline-offset-4';
  return (
    <div className="space-y-6">
      <PageHeader title="Browser extension · side panel"
        subtitle="To attach or detach a tab, open Z-Operator Companion in the browser toolbar on that tab." />
      <nav aria-label="Extension panels" className="flex flex-wrap gap-3">
        {PANEL_TABS.map(tab => (
          <NavLink key={tab.id} to={tab.to} className={linkStyle}>
            {tab.id === 'popup' ? 'Overview' : tab.label}
          </NavLink>
        ))}
      </nav>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {visible('pair') && allowed.pair && <ExtensionChrome badge="Pair">
          <h2 className="font-semibold">Workspace devices</h2>
          {devices.isLoading ? 'Loading devices…' : devices.isError ? 'Could not load devices.' :
            devices.data?.items.length ? devices.data.items.map(device => (
              <p key={device.id} className="break-words">{device.name} · {device.status}</p>
            )) : 'No devices paired.'}
          <Link className={linkStyle} to="/connections">Pair or manage devices</Link>
        </ExtensionChrome>}
        {visible('task') && allowed.task && <ExtensionChrome badge="Quick task">
          <h2 className="font-semibold">Create a task</h2>
          <p>Choose an approved site and review the plan before you run it.</p>
          <Link className={linkStyle} to="/tasks/new">New task</Link>
        </ExtensionChrome>}
        {visible('run') && allowed.run && <ExtensionChrome badge="Run">
          <h2 className="font-semibold">Latest run</h2>
          {runs.isLoading ? 'Loading run…' : runs.isError ? 'Could not load runs.' :
            run ? <RunStateChip status={run.status} /> : 'No runs yet.'}
          <Link className={linkStyle} to={run ? '/runs/' + run.id : '/runs'}>View runs</Link>
        </ExtensionChrome>}
        {visible('record') && allowed.record && <ExtensionChrome badge="Recording">
          <h2 className="font-semibold">Recordings</h2>
          {recordings.isLoading ? 'Loading recordings…' : recordings.isError ? 'Could not load recordings.' :
            recording ? <p className="break-words">{recording.name} · {recording.status}</p> : 'No recordings yet.'}
          <Link className={linkStyle} to="/recordings">Review consent and recordings</Link>
        </ExtensionChrome>}
      </div>
      {((panel !== 'popup' && !allowed[panel]) || !Object.values(allowed).some(Boolean)) &&
        <p>Your workspace role does not include access to these actions.</p>}
    </div>
  );
};

const PreviewPanels: React.FC<ExtensionPreviewPageProps> = ({ panel }) => {
  const { apiClient, activeWorkspaceId, activeWorkspace, capabilities, isPreviewMode } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const canManageDevices = isPreviewMode && hasCapability(capabilities, 'device.manage');
  const canControlRuns = isPreviewMode && hasCapability(capabilities, 'run.control');
  const canWriteTasks = isPreviewMode && hasCapability(capabilities, 'task.write');
  const canRecord = isPreviewMode && hasCapability(capabilities, 'recording.manage');

  const [tabGranted, setTabGranted] = useState(false);
  const [activePairing, setActivePairing] = useState<Pairing | null>(null);
  const [pairedSession, setPairedSession] = useState<DeviceSession | null>(null);
  const [quickTitle, setQuickTitle] = useState('Pending CRM enquiries');
  const [quickPrompt, setQuickPrompt] = useState('Collect pending enquiries on crm.example.test and prepare an Excel report.');
  const [selectedSiteId, setSelectedSiteId] = useState('');
  const [createdTaskId, setCreatedTaskId] = useState<string | null>(null);
  const [actionProblem, setActionProblem] = useState<ApiError | null>(null);

  const runsQuery = useQuery({
    queryKey: ['runs', activeWorkspaceId, 'extension-preview'],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listRuns(activeWorkspaceId!, { limit: 1 }, { signal }),
  });

  const activeRun = runsQuery.data?.items[0] ?? null;

  const stepsQuery = useQuery({
    queryKey: ['run-steps', activeWorkspaceId, activeRun?.id],
    enabled: Boolean(activeWorkspaceId) && Boolean(activeRun?.id),
    queryFn: ({ signal }) => apiClient.listRunSteps(activeWorkspaceId!, activeRun!.id, { signal }),
  });

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, undefined, { signal }),
  });

  const recordingsQuery = useQuery({
    queryKey: ['recordings', activeWorkspaceId],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listRecordings(activeWorkspaceId!, { signal }),
  });

  const activeRecording = recordingsQuery.data?.items[0] ?? null;

  const recEventsQuery = useQuery({
    queryKey: ['recording-events', activeWorkspaceId, activeRecording?.id],
    enabled: Boolean(activeWorkspaceId) && Boolean(activeRecording?.id),
    queryFn: ({ signal }) => apiClient.listRecordingEvents(activeWorkspaceId!, activeRecording!.id, { signal }),
  });

  const devicesQuery = useQuery({
    queryKey: ['devices', activeWorkspaceId, 'extension-preview'],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) => apiClient.listDevices(activeWorkspaceId!, undefined, { signal }),
  });

  const pairCompanionMutation = useMutation({
    mutationFn: async () => {
      if (!isPreviewMode) {
        throw new ApiError({
          type: 'https://z-operator.invalid/problems/extension-preview-only',
          title: 'Extension preview action disabled in HTTP mode',
          status: 400,
          detail:
            'Extension UI scaffold actions are restricted to fixture preview mode and cannot send mock keys or signatures to production HTTP endpoints.',
          instance: '/extension-preview/pair',
          code: 'BAD_REQUEST',
          correlation_id: generateIdempotencyKey(),
        });
      }
      const pairing = await apiClient.createDevicePairing(activeWorkspaceId!, {
        kind: 'extension',
        name: 'Chrome extension · side panel',
        public_key: 'ed25519-extension-pub',
        protocol_version: '1.0',
        capabilities: ['active_tab', 'record_opt_in'],
      });
      const approved = await apiClient.approveDevicePairing(activeWorkspaceId!, pairing.id, {
        challenge: pairing.challenge,
        fingerprint: pairing.fingerprint ?? '4C:18:F1',
      });
      const session = await apiClient.exchangeDevicePairing(activeWorkspaceId!, approved.id, {
        challenge: approved.challenge,
        public_key: 'ed25519-extension-pub',
        signature: 'sig-verified-local',
        client_nonce: `ext-${Date.now()}`,
      });
      return { approved, session };
    },
    onSuccess: ({ approved, session }) => {
      setActionProblem(null);
      setActivePairing(approved);
      setPairedSession(session);
      void queryClient.invalidateQueries({ queryKey: ['devices', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Companion paired (scaffold)',
        description: `Verified fingerprint ${approved.fingerprint ?? '9A:72:3E'} and bound scoped extension session.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const runCmdMutation = useMutation({
    mutationFn: (cmd: 'pause' | 'takeover' | 'cancel' | 'resume') => {
      if (!isPreviewMode) {
        return Promise.reject(
          new ApiError({
            type: 'https://z-operator.invalid/problems/extension-preview-only',
            title: 'Extension preview action disabled in HTTP mode',
            status: 400,
            detail: 'Use the Live Run Command Center or installed MV3 extension for live run controls.',
            instance: '/extension-preview/run',
            code: 'BAD_REQUEST',
            correlation_id: generateIdempotencyKey(),
          }),
        );
      }
      return apiClient.sendRunCommand(activeWorkspaceId!, activeRun!.id, cmd);
    },
    onSuccess: (updated) => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['runs', activeWorkspaceId] });
      pushToast({
        tone: 'info',
        title: `Run ${updated.status.replace(/_/g, ' ')}`,
        description: 'Command dispatched through the authorized control plane.',
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const createQuickTaskMutation = useMutation({
    mutationFn: () => {
      if (!isPreviewMode) {
        return Promise.reject(
          new ApiError({
            type: 'https://z-operator.invalid/problems/extension-preview-only',
            title: 'Extension preview action disabled in HTTP mode',
            status: 400,
            detail: 'Create live tasks in the web Task Composer or installed MV3 extension.',
            instance: '/extension-preview/task',
            code: 'BAD_REQUEST',
            correlation_id: generateIdempotencyKey(),
          }),
        );
      }
      return apiClient.createTask(
        activeWorkspaceId!,
        {
          title: quickTitle,
          prompt: quickPrompt,
          language: 'en',
          site_id: selectedSiteId || sitesQuery.data?.items[0]?.id || '',
          browser_mode: 'local',
          inference_mode: 'local',
          privacy_class: 'internal',
          output_format: 'xlsx',
          output_filter: 'status = pending',
          output_fields: [
            { name: 'enquiry_id', type: 'text', required: true },
            { name: 'status', type: 'text', required: true },
          ],
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
    },
    onSuccess: (task) => {
      setActionProblem(null);
      setCreatedTaskId(task.id);
      void queryClient.invalidateQueries({ queryKey: ['tasks', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Task draft created',
        description: 'Open full plan review in the web console before executing any browser action.',
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const stopRecordingMutation = useMutation({
    mutationFn: () => {
      if (!isPreviewMode) {
        return Promise.reject(
          new ApiError({
            type: 'https://z-operator.invalid/problems/extension-preview-only',
            title: 'Extension preview action disabled in HTTP mode',
            status: 400,
            detail: 'Stop live recordings from the installed MV3 extension or Recordings view.',
            instance: '/extension-preview/record',
            code: 'BAD_REQUEST',
            correlation_id: generateIdempotencyKey(),
          }),
        );
      }
      return apiClient.stopRecording(activeWorkspaceId!, activeRecording!.id);
    },
    onSuccess: () => {
      setActionProblem(null);
      void queryClient.invalidateQueries({ queryKey: ['recordings', activeWorkspaceId] });
      pushToast({ tone: 'info', title: 'Recording stopped', description: 'Review captured steps before converting to a draft.' });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const startRecordingMutation = useMutation({
    mutationFn: () => {
      if (!isPreviewMode) {
        return Promise.reject(
          new ApiError({
            type: 'https://z-operator.invalid/problems/extension-preview-only',
            title: 'Extension preview action disabled in HTTP mode',
            status: 400,
            detail: 'Start live recordings from the installed MV3 extension.',
            instance: '/extension-preview/record',
            code: 'BAD_REQUEST',
            correlation_id: generateIdempotencyKey(),
          }),
        );
      }
      return apiClient.createRecording(
        activeWorkspaceId!,
        {
          site_id: sitesQuery.data?.items[0]?.id ?? '',
          device_id:
            pairedSession?.device.id ??
            devicesQuery.data?.items.find((d) => d.kind === 'extension' && d.status === 'active')?.id ??
            devicesQuery.data?.items[0]?.id ??
            '',
          name: 'CRM workflow demo',
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
    },
    onSuccess: () => {
      setActionProblem(null);
      setTabGranted(true);
      void queryClient.invalidateQueries({ queryKey: ['recordings', activeWorkspaceId] });
      pushToast({ tone: 'success', title: 'Opt-in recording started', description: 'Secret fields and unrelated tabs remain excluded.' });
    },
    onError: (err) => {
      if (err instanceof ApiError) setActionProblem(err);
    },
  });

  const renderPairCard = () => (
    <ExtensionChrome badge="Pair">
      <div>
        <h2 className="text-[18px] font-semibold text-[#14283C]">Connect your device</h2>
        <p className="text-[13px] text-[#526779] mt-1">
          Pair the local companion and allow only the current authorized tab.
        </p>
      </div>

      <div className="space-y-3">
        <div>
          <p className="text-[12px] font-medium text-[#526779] mb-1">Workspace</p>
          <div className="rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] px-3 py-2 text-[13px] font-medium text-[#14283C]">
            {activeWorkspace?.name ?? 'Northstar'} · {activeWorkspace?.plane ?? 'local'} plane
          </div>
        </div>
        <div>
          <p className="text-[12px] font-medium text-[#526779] mb-1">Device fingerprint</p>
          <div className="rounded-lg border border-[#D9E3E9] bg-[#F8FAFC] px-3 py-2 text-[13px] font-mono text-[#14283C] flex items-center gap-2">
            <Fingerprint className="h-4 w-4 text-[#007C76] shrink-0" />
            <span>{activePairing?.fingerprint ?? '9A:72:3E'} · verify locally</span>
          </div>
        </div>
      </div>

      <Banner
        tone={tabGranted ? 'success' : 'warning'}
        title={tabGranted ? 'Current authorized tab granted' : 'Tab permission required'}
        description={
          tabGranted
            ? 'Active tab crm.example.test is explicitly permitted for this session.'
            : 'Browser and app site grants are separate.'
        }
      />

      {pairedSession && (
        <div className="rounded-lg border border-[#BCE6CE] bg-[#E2F5EA] px-3 py-2 text-[12px] text-[#166B47]">
          Paired session bound ({pairedSession.scopes.join(', ')})
        </div>
      )}

      <div className="space-y-2">
        <Button
          variant="primary"
          fullWidth
          disabled={!canManageDevices}
          loading={pairCompanionMutation.isPending}
          onClick={() => pairCompanionMutation.mutate()}
        >
          Pair companion
        </Button>
        <Button
          variant="secondary"
          fullWidth
          onClick={() => {
            setTabGranted((prev) => !prev);
            pushToast({
              tone: 'info',
              title: tabGranted ? 'Tab permission revoked' : 'Current tab granted',
              description: tabGranted
                ? 'Active tab access removed from this extension session.'
                : 'Granted single-tab access for crm.example.test only.',
            });
          }}
        >
          {tabGranted ? 'Revoke current tab' : 'Grant current tab'}
        </Button>
      </div>

      <p className="text-[11px] text-[#6E8293]">
        Expires in 4:30. Do not approve an unknown fingerprint.
      </p>
    </ExtensionChrome>
  );

  const renderRunCard = () => (
    <ExtensionChrome badge={activeRun ? activeRun.status : 'Idle'}>
      {activeRun ? (
        <>
          <div className="space-y-1.5">
            <RunStateChip status={activeRun.status} />
            <h2 className="text-[18px] font-semibold text-[#14283C]">Pending CRM enquiries</h2>
            <p className="text-[12px] text-[#526779]">
              Allowed origin: <span className="font-mono">crm.example.test</span>
            </p>
            <p className="text-[12px] font-medium text-[#00645F]">
              {activeRun.status === 'manual_takeover' ? 'Manual control' : 'Agent control'} · Local browser
            </p>
          </div>

          <div className="h-1.5 w-full rounded-full bg-[#E8EFF3] overflow-hidden">
            <div className="h-full w-3/5 rounded-full bg-[#007C76]" />
          </div>

          <ul className="space-y-2.5 text-[13px]">
            {(stepsQuery.data ?? []).slice(0, 3).map((step) => (
              <li key={step.id} className="flex items-start gap-2.5">
                {step.status === 'completed' ? (
                  <CheckCircle2 className="h-4 w-4 text-[#166B47] shrink-0 mt-0.5" />
                ) : step.status === 'running' ? (
                  <PlayCircle className="h-4 w-4 text-[#245B9B] shrink-0 mt-0.5" />
                ) : (
                  <Circle className="h-4 w-4 text-[#8699A8] shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="font-semibold text-[#14283C]">{step.title}</p>
                  <p className="text-[12px] text-[#526779] capitalize">{step.status}</p>
                </div>
              </li>
            ))}
          </ul>

          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={!canControlRuns || activeRun.status === 'cancelled'}
                loading={runCmdMutation.isPending && runCmdMutation.variables === 'pause'}
                onClick={() => runCmdMutation.mutate(activeRun.status === 'paused' ? 'resume' : 'pause')}
              >
                {activeRun.status === 'paused' ? 'Resume' : 'Pause'}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!canControlRuns || activeRun.status === 'cancelled'}
                loading={runCmdMutation.isPending && runCmdMutation.variables === 'takeover'}
                onClick={() => runCmdMutation.mutate('takeover')}
              >
                Take over
              </Button>
            </div>
            <Button
              variant="danger-outline"
              size="sm"
              fullWidth
              disabled={!canControlRuns || activeRun.status === 'cancelled'}
              loading={runCmdMutation.isPending && runCmdMutation.variables === 'cancel'}
              onClick={() => runCmdMutation.mutate('cancel')}
            >
              Cancel run
            </Button>
            <Link to={`/runs/${activeRun.id}`} className="block">
              <Button variant="secondary" size="sm" fullWidth rightIcon={<ExternalLink className="h-3.5 w-3.5" />}>
                Open full run
              </Button>
            </Link>
          </div>
          <p className="text-[11px] text-[#6E8293]">Last updated 2s ago</p>
        </>
      ) : (
        <p className="text-[13px] text-[#526779]">No active runs in this workspace.</p>
      )}
    </ExtensionChrome>
  );

  const renderRecordCard = () => {
    const isActivelyRecording = activeRecording?.status === 'recording';
    return (
      <ExtensionChrome badge="Record">
        <div className="space-y-1.5">
          <StatusChip
            tone={isActivelyRecording ? 'danger' : 'neutral'}
            label={isActivelyRecording ? 'Recording' : activeRecording?.status ?? 'Stopped'}
            icon={<Radio className="h-3.5 w-3.5" />}
          />
          <h2 className="text-[18px] font-semibold text-[#14283C]">
            {activeRecording?.name ?? 'CRM workflow demo'}
          </h2>
          <p className="text-[12px] text-[#526779]">
            Approved tab · <span className="font-mono">{activeRecording?.site_origin ?? 'crm.example.test'}</span>
          </p>
        </div>

        <Banner
          tone="info"
          title="Recording consent active"
          description="Secret fields and other tabs excluded."
        />

        <ul className="space-y-2.5 text-[13px]">
          {(recEventsQuery.data ?? []).slice(0, 3).map((ev) => (
            <li key={ev.id} className="flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-[#166B47] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-[#14283C]">{ev.title}</p>
                <p className="text-[12px] text-[#526779]">{ev.target_summary}</p>
              </div>
            </li>
          ))}
        </ul>

        <div className="space-y-2 pt-1">
          {isActivelyRecording ? (
            <Button
              variant="danger-outline"
              size="sm"
              fullWidth
              disabled={!canRecord}
              loading={stopRecordingMutation.isPending}
              onClick={() => stopRecordingMutation.mutate()}
            >
              Stop recording
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              fullWidth
              disabled={!canRecord}
              loading={startRecordingMutation.isPending}
              onClick={() => startRecordingMutation.mutate()}
            >
              Start opt-in recording
            </Button>
          )}
          <Link to="/recordings" className="block">
            <Button variant="secondary" size="sm" fullWidth>
              Review captured steps
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            fullWidth
            onClick={() => {
              setTabGranted(false);
              pushToast({
                tone: 'warning',
                title: 'Tab permission revoked',
                description: 'Browser tab capture permission cleared immediately.',
              });
            }}
          >
            Revoke tab permission
          </Button>
        </div>
      </ExtensionChrome>
    );
  };

  const renderQuickTaskCard = () => (
    <ExtensionChrome badge="Quick task">
      <div>
        <h2 className="text-[18px] font-semibold text-[#14283C]">Create scoped task</h2>
        <p className="text-[13px] text-[#526779] mt-1">
          Tasks drafted in the extension still require full plan review before execution.
        </p>
      </div>
      <div className="space-y-3">
        <TextField
          label="Task name"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
        />
        <Select
          label="Approved site"
          value={selectedSiteId || sitesQuery.data?.items[0]?.id || ''}
          onChange={(e) => setSelectedSiteId(e.target.value)}
          options={(sitesQuery.data?.items ?? []).map((s) => ({
            value: s.id,
            label: s.origin.replace(/^https?:\/\//, ''),
          }))}
        />
        <TextArea
          label="Goal instructions"
          rows={3}
          value={quickPrompt}
          onChange={(e) => setQuickPrompt(e.target.value)}
        />
        <Button
          variant="primary"
          fullWidth
          disabled={!canWriteTasks}
          loading={createQuickTaskMutation.isPending}
          onClick={() => createQuickTaskMutation.mutate()}
        >
          Save draft task
        </Button>
        {createdTaskId && (
          <Link to={`/tasks/${createdTaskId}/plan`} className="block">
            <Button variant="secondary" fullWidth rightIcon={<ExternalLink className="h-3.5 w-3.5" />}>
              Review plan in web console
            </Button>
          </Link>
        )}
      </div>
    </ExtensionChrome>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Browser extension · side panel"
        subtitle="Three representative states at 400px width. The native host is not implemented in this design phase."
        meta={
          <>
            <StatusChip
              tone="warning"
              label="MV3 UI Scaffold · No native host"
              icon={<ShieldAlert className="h-3.5 w-3.5" />}
            />
            <SyntheticDataNotice />
          </>
        }
      />

      <nav aria-label="Extension UI scaffold surfaces" className="flex flex-wrap items-center gap-2">
        {PANEL_TABS.map((tab) => (
          <NavLink
            key={tab.id}
            to={tab.to}
            className={({ isActive }) =>
              `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium transition-colors ${
                isActive || (panel === 'popup' && tab.id === 'popup')
                  ? 'border-[#007C76] bg-[#DBF4EF] text-[#00645F]'
                  : 'border-[#D9E3E9] bg-white text-[#526779] hover:text-[#14283C]'
              }`
            }
          >
            <span className="font-mono text-[11px]">{tab.code}</span>
            <span>{tab.label}</span>
          </NavLink>
        ))}
      </nav>

      {actionProblem && <InlineProblem problem={actionProblem.problem} />}

      {panel === 'popup' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6 items-start">
          {renderPairCard()}
          {renderRunCard()}
          {renderRecordCard()}
        </div>
      ) : panel === 'pair' ? (
        <div className="flex justify-center">{renderPairCard()}</div>
      ) : panel === 'run' ? (
        <div className="flex justify-center">{renderRunCard()}</div>
      ) : panel === 'record' ? (
        <div className="flex justify-center">{renderRecordCard()}</div>
      ) : (
        <div className="flex justify-center">{renderQuickTaskCard()}</div>
      )}
    </div>
  );
};
