import React, { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CircleDot, ShieldCheck, Square, Trash2, Video, Wand2 } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import { hasCapability } from '../../shared/security/rbac';
import { formatQuotedEtag, generateIdempotencyKey, type Recording } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Input, Select } from '../../shared/ui/FormControls';
import { Banner, InlineProblem, StatusBadge } from '../../shared/ui/StatusIndicators';
import { Card, ConfirmDialog, EmptyState, Modal, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

export const RecordingsPage: React.FC = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const { apiClient, activeWorkspaceId, capabilities, queryClient } = useApp();
  const { pushToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(id ?? null);
  const [newOpen, setNewOpen] = useState(false);
  const [recName, setRecName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [convertName, setConvertName] = useState('');
  const [paramFields, setParamFields] = useState('status_filter');
  const [discardTarget, setDiscardTarget] = useState<Recording | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionProblem, setActionProblem] = useState<unknown>(null);

  const canManage = hasCapability(capabilities, 'recording.manage');

  const consentsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'consents'],
    queryFn: ({ signal }) => apiClient.listConsents(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const recordingsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'recordings'],
    queryFn: ({ signal }) => apiClient.listRecordings(activeWorkspaceId!, { signal }),
    enabled: Boolean(activeWorkspaceId && canManage),
  });

  const sitesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'sites'],
    queryFn: ({ signal }) => apiClient.listSites(activeWorkspaceId!, { enabled: true }, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const devicesQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'devices'],
    queryFn: ({ signal }) => apiClient.listDevices(activeWorkspaceId!, undefined, { signal }),
    enabled: Boolean(activeWorkspaceId),
  });

  const recordings = useMemo(() => recordingsQuery.data?.items ?? [], [recordingsQuery.data]);
  const availableDevices = (devicesQuery.data?.items ?? []).filter(d => d.status === 'active' && d.kind !== 'cloud_runner');
  const activeRecording = useMemo(() => {
    if (recordings.length === 0) return null;
    if (selectedId) {
      const found = recordings.find((r) => r.id === selectedId);
      if (found) return found;
    }
    return recordings[0];
  }, [recordings, selectedId]);

  const eventsQuery = useQuery({
    queryKey: ['workspace', activeWorkspaceId, 'recording-events', activeRecording?.id],
    queryFn: ({ signal }) => apiClient.listRecordingEvents(activeWorkspaceId!, activeRecording!.id, { signal }),
    enabled: Boolean(activeWorkspaceId && activeRecording?.id && canManage),
  });

  const recordingConsent = (consentsQuery.data ?? []).find((c) => c.kind === 'tab_recording')?.granted ?? false;

  const activeProblem = isApiError(actionProblem)
    ? actionProblem.problem
    : isApiError(recordingsQuery.error)
      ? recordingsQuery.error.problem
      : null;

  async function handleToggleConsent(granted: boolean) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.recordConsent(
        activeWorkspaceId,
        { kind: 'tab_recording', granted },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'consents'] });
      pushToast({
        tone: granted ? 'success' : 'info',
        title: granted ? 'Opt-in tab recording consent granted' : 'Tab recording consent withdrawn',
      });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleStartRecording(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    if (!recName.trim()) {
      setActionProblem(inputProblem('Enter a recording name.'));
      return;
    }
    const chosenSite = siteId || sitesQuery.data?.items[0]?.id;
    const chosenDevice = availableDevices.find(d => d.id === deviceId)?.id ?? availableDevices[0]?.id;
    if (!chosenSite) {
      setActionProblem(
        inputProblem('Authorize at least one site origin in Settings -> Site scopes & security before starting a recording.'),
      );
      return;
    }
    if (!chosenDevice) {
      setActionProblem(
        inputProblem('Pair a browser extension or desktop companion in Connections before recording active tab events.'),
      );
      return;
    }
    setBusy(true);
    setActionProblem(null);
    try {
      const rec = await apiClient.createRecording(
        activeWorkspaceId,
        { device_id: chosenDevice, site_id: chosenSite, name: recName.trim() },
        { idempotencyKey: generateIdempotencyKey() },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'recordings'] });
      setSelectedId(rec.id);
      setNewOpen(false);
      setRecName('');
      pushToast({ tone: 'info', title: 'Recording created. Start capture in the extension.' });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleStopRecording(rec: Recording) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.stopRecording(activeWorkspaceId, rec.id, {
        idempotencyKey: generateIdempotencyKey(),
        ifMatch: formatQuotedEtag(rec.revision),
      });
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'recordings'] });
      pushToast({ tone: 'success', title: `Stopped recording "${rec.name}"` });
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleConvert(rec: Recording) {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setActionProblem(null);
    try {
      const fields = paramFields
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiClient.convertRecording(
        activeWorkspaceId,
        rec.id,
        { name: convertName.trim() || `${rec.name} draft`, parameter_fields: fields },
        { idempotencyKey: generateIdempotencyKey(), ifMatch: formatQuotedEtag(rec.revision) },
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'recordings'] });
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'workflows'] });
      pushToast({ tone: 'success', title: `Converted into draft workflow "${res.workflow.name}"` });
      navigate(`/workflows/${res.workflow.id}/edit`);
    } catch (err) {
      setActionProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscard() {
    if (!activeWorkspaceId || !discardTarget) return;
    setBusy(true);
    setActionProblem(null);
    try {
      await apiClient.deleteRecording(activeWorkspaceId, discardTarget.id, {
        ifMatch: formatQuotedEtag(discardTarget.revision),
      });
      await queryClient.invalidateQueries({ queryKey: ['workspace', activeWorkspaceId, 'recordings'] });
      pushToast({ tone: 'info', title: `Purged recording "${discardTarget.name}"` });
      setDiscardTarget(null);
      setSelectedId(null);
    } catch (err) {
      setActionProblem(err);
      setDiscardTarget(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Record & review"
        subtitle="Capture permitted tab actions with secret fields excluded and convert into parameterized draft workflows."
        actions={
          <Button
            variant="primary"
            disabled={!canManage || !recordingConsent}
            onClick={() => setNewOpen(true)}
          >
            <CircleDot className="h-4 w-4" aria-hidden="true" />
            New recording
          </Button>
        }
      />

      <SyntheticDataNotice />

      <Banner
        tone={recordingConsent ? 'success' : 'warning'}
        title={recordingConsent ? 'Recording consent: active' : 'Recording consent: disabled'}
        body="Opt-in active-tab capture only. Password inputs, MFA fields, and unrelated browser tabs are never recorded."
        action={
          <Button
            size="sm"
            variant={recordingConsent ? 'secondary' : 'primary'}
            disabled={!canManage || busy}
            onClick={() => void handleToggleConsent(!recordingConsent)}
          >
            {recordingConsent ? 'Withdraw consent' : 'Grant tab recording consent'}
          </Button>
        }
      />

      {activeProblem && (
        <InlineProblem
          problem={activeProblem}
          onRetry={() => {
            setActionProblem(null);
            void recordingsQuery.refetch();
          }}
        />
      )}

      {recordingsQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <SkeletonBlock className="lg:col-span-5 h-80" />
          <SkeletonBlock className="lg:col-span-7 h-80" />
        </div>
      ) : recordings.length === 0 ? (
        <EmptyState
          icon={<Video className="h-5 w-5" />}
          title="No captured recordings"
          description="Grant active-tab recording consent and start a new recording on an approved workspace origin."
          action={
            recordingConsent && canManage ? (
              <Button variant="primary" onClick={() => setNewOpen(true)}>
                New recording
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Recordings inbox */}
          <Card padding="md" className="lg:col-span-5 space-y-3">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Captured sessions</h2>
            <div className="space-y-2.5">
              {recordings.map((rec) => {
                const selected = activeRecording?.id === rec.id;
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(rec.id);
                      setConvertName(`${rec.name} draft`);
                    }}
                    className={`w-full rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#007C76] bg-[#DBF4EF]/60'
                        : 'border-[#D9E3E9] bg-white hover:border-[#B5C6D0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[14px] font-semibold text-[#14283C]">{rec.name}</span>
                      <StatusBadge
                        tone={
                          rec.status === 'recording'
                            ? 'danger'
                            : rec.status === 'converted'
                              ? 'success'
                              : 'neutral'
                        }
                        label={rec.status.charAt(0).toUpperCase() + rec.status.slice(1)}
                      />
                    </div>
                    <p className="text-[12px] text-[#526779] mt-1">
                      Permitted tab · <span className="font-mono">{sitesQuery.data?.items.find(s => s.id === rec.site_origin)?.origin ?? rec.site_origin}</span>
                      {rec.event_count !== null
                        ? ` · ${rec.event_count} events`
                        : selected && eventsQuery.data
                          ? ` · ${eventsQuery.data.length} events`
                          : ''}
                    </p>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Right: Recording review & parameterization (Frame M11) */}
          {activeRecording && (
            <Card padding="lg" className="lg:col-span-7 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-semibold text-[#14283C]">Recording review</h2>
                  <p className="text-[13px] text-[#526779] mt-0.5">
                    {activeRecording.name} · Permitted tab ·{' '}
                    <span className="font-mono">{sitesQuery.data?.items.find(s => s.id === activeRecording.site_origin)?.origin ?? activeRecording.site_origin}</span>
                  </p>
                  {recordingConsent && activeRecording.status === 'recording' && (
                    <p data-active-recording={activeRecording.id} className="text-sm mt-2">
                      Use Attach current tab on the approved page. Return here and choose Record attached tab
                      in the extension. Detach the tab before stopping. Only interaction types and tags are captured.
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {activeRecording.status === 'recording' && (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busy}
                      onClick={() => void handleStopRecording(activeRecording)}
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      Stop recording
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setDiscardTarget(activeRecording)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Discard
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-[#C6DCF7] bg-[#E7F0FC]/70 p-3 text-[13px] text-[#245B9B]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Redacted recording</span>
                </div>
                <p className="mt-0.5 text-[12px]">{activeRecording.redacted_notice}</p>
              </div>

              <div className="space-y-3">
                <h3 className="text-[14px] font-semibold text-[#14283C] tabular-nums">
                  {(eventsQuery.data ?? []).length} captured interactions
                </h3>
                {eventsQuery.isLoading ? (
                  <SkeletonBlock className="h-40" />
                ) : (
                  <ol className="space-y-2.5">
                    {(eventsQuery.data ?? []).map((ev) => (
                      <li
                        key={ev.id}
                        className="rounded-lg border border-[#E6EEF2] bg-[#F8FAFC] px-3.5 py-2.5 flex items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-1.5 h-2 w-2 rounded-full bg-[#166B47] shrink-0" aria-hidden="true" />
                          <div>
                            <p className="text-[13px] font-semibold text-[#14283C]">{ev.title}</p>
                            <p className="text-[12px] text-[#526779]">{ev.target_summary}</p>
                          </div>
                        </div>
                        {ev.value_placeholder && (
                          <span className="rounded border border-[#C6D5DF] bg-white px-2 py-0.5 text-[11px] font-mono text-[#00645F]">
                            {ev.value_placeholder}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <div className="border-t border-[#E6EEF2] pt-4 space-y-3">
                <h3 className="text-[14px] font-semibold text-[#14283C]">Convert to parameterized draft</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Draft workflow name"
                    value={convertName || `${activeRecording.name} draft`}
                    onChange={(e) => setConvertName(e.target.value)}
                  />
                  <Input
                    label="Parameter fields (comma-separated)"
                    value={paramFields}
                    onChange={(e) => setParamFields(e.target.value)}
                  />
                </div>
                <Button
                  variant="primary"
                  className="w-full sm:w-auto"
                  disabled={busy || activeRecording.status === 'recording'}
                  onClick={() => void handleConvert(activeRecording)}
                >
                  <Wand2 className="h-4 w-4" aria-hidden="true" />
                  Convert to draft
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="Start opt-in tab recording">
        <form onSubmit={(e) => void handleStartRecording(e)} noValidate className="space-y-4">
          {isApiError(actionProblem) && <InlineProblem problem={actionProblem.problem} />}
          {!sitesQuery.isLoading && (sitesQuery.data?.items.length ?? 0) === 0 && (
            <Banner
              tone="warning"
              title="Approved site origin required"
              body="Tab recordings only capture events on explicitly authorized workspace site origins."
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    setNewOpen(false);
                    navigate('/settings/security');
                  }}
                >
                  Authorize site
                </Button>
              }
            />
          )}
          {!devicesQuery.isLoading && (devicesQuery.data?.items.length ?? 0) === 0 && (
            <Banner
              tone="warning"
              title="Paired browser device required"
              body="Pair an MV3 browser extension or desktop companion in Connections to capture active-tab interactions."
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    setNewOpen(false);
                    navigate('/connections');
                  }}
                >
                  Pair device
                </Button>
              }
            />
          )}
          <Input
            label="Recording name"
            required
            value={recName}
            onChange={(e) => setRecName(e.target.value)}
            placeholder="e.g. CRM status filter demo"
          />
          <Select
            label="Your paired device"
            value={availableDevices.find(d => d.id === deviceId)?.id ?? availableDevices[0]?.id ?? ''}
            onChange={(e) => setDeviceId(e.target.value)}
            options={availableDevices.map(d => ({ value: d.id, label: `${d.name} · ${d.fingerprint}` }))}
          />
          <Select
            label="Permitted site origin"
            value={siteId || sitesQuery.data?.items[0]?.id || ''}
            onChange={(e) => setSiteId(e.target.value)}
            options={(sitesQuery.data?.items ?? []).map((s) => ({
              value: s.id,
              label: `${s.origin} (${s.label})`,
            }))}
          />
          <p className="text-[12px] text-[#526779]">
            Visible recording indicator remains active until stopped. Login fields, passwords, and unrelated tabs are automatically excluded.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setNewOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={busy}>
              Start recording
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(discardTarget)}
        onClose={() => setDiscardTarget(null)}
        onConfirm={() => void handleDiscard()}
        title="Discard and purge recording?"
        description={`Purging "${discardTarget?.name ?? ''}" removes all captured redacted events permanently.`}
        confirmLabel="Discard recording"
        destructive
        loading={busy}
      />
    </div>
  );
};
