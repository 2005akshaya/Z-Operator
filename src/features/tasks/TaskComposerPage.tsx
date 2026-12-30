import { DeviceDictation } from './DeviceDictation';
import React, { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mic, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { isApiError } from '../../shared/api/client';
import { inputProblem } from '../../shared/api/wireRequests';
import {
  generateIdempotencyKey,
  type BrowserMode,
  type InferenceMode,
  type PrivacyClass,
  type Problem,
  type Task,
  type TaskOutputField,
  type VoiceTranscription,
} from '../../shared/types/contracts';
import { Button, IconButton } from '../../shared/ui/Button';
import { Select, TextArea, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem } from '../../shared/ui/StatusIndicators';
import { Card, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

/**
 * Screen T02: Task composer & multilingual voice (/tasks/new, /tasks/:id/edit) — Visual reference Frame M03.
 */
export const TaskComposerPage: React.FC = () => {
  const { id: editingTaskId } = useParams<{ id?: string }>();
  const isEditing = Boolean(editingTaskId);
  const { apiClient, activeWorkspaceId } = useApp();

  const existingTaskQuery = useQuery({
    queryKey: ['task', activeWorkspaceId, editingTaskId],
    queryFn: () => apiClient.getTask(activeWorkspaceId!, editingTaskId!),
    enabled: Boolean(activeWorkspaceId && editingTaskId),
  });

  if (isEditing && existingTaskQuery.isLoading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-10 w-64" />
        <SkeletonBlock className="h-64 w-full" />
      </div>
    );
  }

  return (
    <TaskComposerForm
      key={`${activeWorkspaceId}:${existingTaskQuery.data?.id ?? 'new-task'}:${existingTaskQuery.data?.revision ?? ''}`}
      editingTaskId={editingTaskId}
      initialTask={existingTaskQuery.data}
      onRefetchTask={() => void existingTaskQuery.refetch()}
    />
  );
};

interface TaskComposerFormProps {
  editingTaskId?: string;
  initialTask?: Task;
  onRefetchTask: () => void;
}

const TaskComposerForm: React.FC<TaskComposerFormProps> = ({
  editingTaskId,
  initialTask,
  onRefetchTask,
}) => {
  const isEditing = Boolean(editingTaskId);

  const { apiClient, activeWorkspaceId, isPreviewMode } = useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState(
    initialTask?.title ?? (isPreviewMode ? 'Pending CRM enquiries' : ''),
  );
  const [prompt, setPrompt] = useState(
    initialTask?.prompt ??
      (isPreviewMode
        ? 'Open Northstar CRM, retrieve all pending enquiries, and generate an Excel report.'
        : ''),
  );
  const [siteId, setSiteId] = useState(initialTask?.site_id ?? '');
  const [browserMode, setBrowserMode] = useState<BrowserMode>(initialTask?.browser_mode ?? 'local');
  const [inferenceMode, setInferenceMode] = useState<InferenceMode>(initialTask?.inference_mode ?? 'local');
  const [privacyClass, setPrivacyClass] = useState<PrivacyClass>(initialTask?.privacy_class ?? 'internal');
  const [outputFormat, setOutputFormat] = useState<'xlsx' | 'csv' | 'pdf' | 'json'>(
    initialTask?.output_format ?? 'xlsx',
  );
  const [outputFilter, setOutputFilter] = useState(initialTask?.output_filter ?? 'status = pending');
  const [fields, setFields] = useState<TaskOutputField[]>(
    initialTask?.output_fields ?? [
      { name: 'enquiry_id', type: 'text', required: true },
      { name: 'status', type: 'text', required: true },
    ],
  );
  const [newFieldName, setNewFieldName] = useState('');
  const [attachments, setAttachments] = useState<string[]>(initialTask?.attachment_names ?? []);
  const [artifactRefs, setArtifactRefs] = useState<{ id: string; name: string }[]>([]);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState<string>();
  const [revision, setRevision] = useState<string>(initialTask?.revision ?? '1');

  // Voice consent & transcript state (opt-in only; never auto-starts)
  const [voiceLang, setVoiceLang] = useState<'en' | 'ta' | 'hi'>(initialTask?.language ?? 'en');
  const [micConsent, setMicConsent] = useState(false);
  const [activeTranscript, setActiveTranscript] = useState<VoiceTranscription | null>(null);
  const [transcriptDraft, setTranscriptDraft] = useState('');
  const [voiceBusy, setVoiceBusy] = useState(false);

  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const sitesQuery = useQuery({
    queryKey: ['sites', activeWorkspaceId],
    queryFn: () => apiClient.listSites(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const modelsQuery = useQuery({
    queryKey: ['models', 'availability', activeWorkspaceId],
    queryFn: () => apiClient.listModelAvailability(activeWorkspaceId!),
    enabled: Boolean(activeWorkspaceId),
  });

  const effectiveSiteId = siteId || sitesQuery.data?.items[0]?.id || '';

  const approvedOrigin = sitesQuery.data?.items.find((s) => s.id === effectiveSiteId)?.origin;
  const supportsPublicRead = approvedOrigin === 'https://ztransit-chennai.vercel.app'
    || approvedOrigin === 'https://z-operator-pilot-c9bh.onrender.com';

  const handleToggleConsent = async (checked: boolean) => {
    setProblem(null);
    setMicConsent(checked);
    if (!activeWorkspaceId) return;
    try {
      await apiClient.recordConsent(
        activeWorkspaceId,
        { kind: 'voice_capture', granted: checked },
        { idempotencyKey: generateIdempotencyKey() },
      );
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    }
  };

  const handleCaptureVoice = async () => {
    if (!activeWorkspaceId || !micConsent) return;
    setProblem(null);
    setVoiceBusy(true);
    try {
      const created = await apiClient.createVoiceTranscription(
        activeWorkspaceId,
        { language: voiceLang },
        { idempotencyKey: generateIdempotencyKey() },
      );
      setActiveTranscript(created);
      setTranscriptDraft(created.transcript);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleConfirmTranscript = async () => {
    if (!activeWorkspaceId || !activeTranscript) return;
    setProblem(null);
    setVoiceBusy(true);
    try {
      const updated = await apiClient.updateVoiceTranscription(activeWorkspaceId, activeTranscript.id, {
        transcript: transcriptDraft.trim(),
        confirmed: true,
      });
      setActiveTranscript(updated);
      setPrompt(updated.transcript);
      pushToast({
        tone: 'success',
        title: 'Voice transcript confirmed',
        description: 'Reviewed transcript copied into task instructions.',
      });
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleDiscardTranscript = async () => {
    if (!activeWorkspaceId || !activeTranscript) return;
    setVoiceBusy(true);
    try {
      await apiClient.deleteVoiceTranscription(activeWorkspaceId, activeTranscript.id);
      setActiveTranscript(null);
      setTranscriptDraft('');
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleAddField = () => {
    const clean = newFieldName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!clean || fields.some((f) => f.name === clean)) return;
    setFields((prev) => [...prev, { name: clean, type: 'text', required: true }]);
    setNewFieldName('');
  };

  const handleAttachSyntheticFile = () => {
    if (!isPreviewMode) return;
    const candidate = attachments.length === 0 ? 'intake_batch_dec23.csv' : `reference_sheet_${attachments.length + 1}.xlsx`;
    setAttachments((prev) => [...prev, candidate]);
    pushToast({
      tone: 'info',
      title: 'File metadata attached (preview)',
      description: `${candidate} scoped to this task draft (synthetic fixture reference).`,
    });
  };

  const handleRealFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeWorkspaceId) return;
    setProblem(null);
    setUploadingFile(true);
    try {
      const artifact = await apiClient.uploadArtifact(
        activeWorkspaceId,
        {
          file,
          filename: file.name,
          kind: 'task_input',
          privacy: privacyClass,
        },
        { idempotencyKey: generateIdempotencyKey() },
      );
      setAttachments((prev) => [...prev, file.name]);
      setArtifactRefs((prev) => [...prev, { id: artifact.id, name: file.name }]);
      pushToast({
        tone: 'success',
        title: 'Attachment uploaded',
        description: `${file.name} staged privately (${artifact.bytes} bytes).`,
      });
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setUploadingFile(false);
    }
  };

  const persistTask = async () => {
    if (!activeWorkspaceId) return null;
    setProblem(null);
    if (!title.trim() || Array.from(title.trim()).length > 200)
      throw inputProblem('Enter a task name between 1 and 200 characters.');
    if (!prompt.trim() || Array.from(prompt.trim()).length > 16384)
      throw inputProblem('Enter task instructions between 1 and 16,384 characters.');
    if (browserMode === 'cloud' && (!supportsPublicRead || privacyClass !== 'public' || outputFilter.trim()
        || attachments.length || fields.map((field) => field.name).join(',') !== 'title,headings,links')) {
      throw inputProblem('Choose an approved public page, use the public page preset and remove filters and attachments.');
    }
    const payload = {
      title: title.trim(),
      prompt: prompt.trim(),
      language: voiceLang,
      site_id: effectiveSiteId,
      browser_mode: browserMode,
      inference_mode: inferenceMode,
      privacy_class: privacyClass,
      output_format: outputFormat,
      output_filter: outputFilter.trim(),
      output_fields: fields,
      attachment_names: attachments,
      artifact_refs: artifactRefs,
    };

    const draftId = editingTaskId ?? savedDraftId;
    if (draftId) {
      const updated = await apiClient.updateTask(activeWorkspaceId, draftId, payload, {
        ifMatch: revision,
      });
      setRevision(updated.revision);
      await queryClient.invalidateQueries({ queryKey: ['tasks', activeWorkspaceId] });
      return updated;
    }

    const created = await apiClient.createTask(activeWorkspaceId, payload, {
      idempotencyKey: generateIdempotencyKey(),
    });
    await queryClient.invalidateQueries({ queryKey: ['tasks', activeWorkspaceId] });
    setSavedDraftId(created.id);
    setRevision(created.revision);
    return created;
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      const saved = await persistTask();
      const taskId = saved?.id;
      if (taskId) {
        pushToast({
          tone: 'success',
          title: 'Draft saved',
          description: 'Task instructions and scope saved without touching the browser.',
        });
        if (!isEditing) {
          navigate(`/tasks/${taskId}/edit`, { replace: true });
        }
      }
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setSaving(false);
    }
  };

  const handleGeneratePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setGenerating(true);
    let navigatingTaskId: string | null = null;
    try {
      const saved = await persistTask();
      const taskId = saved?.id;
      if (!saved || !taskId) return;
      navigatingTaskId = taskId;
      await apiClient.generatePlan(activeWorkspaceId, taskId, {
        expectedIntentRevision: saved.revision,
        idempotencyKey: generateIdempotencyKey(),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['plans', activeWorkspaceId, taskId] }),
        queryClient.invalidateQueries({ queryKey: ['task', activeWorkspaceId, taskId] }),
      ]);
      navigate(`/tasks/${taskId}/plan`);
    } catch (err) {
      if (isApiError(err) && err.status === 404 && navigatingTaskId) {
        const clarifications = await apiClient.listClarifications(activeWorkspaceId, navigatingTaskId);
        if (clarifications.length > 0) {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['clarifications', activeWorkspaceId, navigatingTaskId] }),
            queryClient.invalidateQueries({ queryKey: ['task', activeWorkspaceId, navigatingTaskId] }),
          ]);
          navigate(`/tasks/${navigatingTaskId}/plan`);
          return;
        }
      }
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setGenerating(false);
      void queryClient.invalidateQueries({ queryKey: ['tasks', activeWorkspaceId] });
    }
  };

  const readyModels = (modelsQuery.data?.items ?? []).filter((m) => m.availability === 'ready' && (isPreviewMode || m.provider !== 'ollama'));

  return (
    <form onSubmit={(e) => void handleGeneratePlan(e)} className="space-y-6">
      <PageHeader
        title={isEditing ? 'Edit task draft' : 'Create a task'}
        subtitle="Describe your goal. Review scope before the browser is used."
        meta={<SyntheticDataNotice />}
        actions={
          <Button
            variant="primary"
            loading={saving}
            disabled={generating}
            onClick={() => void handleSaveDraft()}
          >
            Save draft
          </Button>
        }
      />

      {problem && (
        <InlineProblem
          problem={problem}
          onRetry={() => {
            setProblem(null);
            if (isEditing) onRefetchTask();
          }}
        />
      )}

      {readyModels.length === 0 && !modelsQuery.isLoading && (
        <Banner
          tone="warning"
          title="No eligible free model currently ready"
          description="Free-only mode blocks plan generation when local/free quota is exhausted. No automatic paid fallback is allowed."
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Left main column (2/3) matching Frame M03 */}
        <div className="lg:col-span-2 space-y-6">
          <Card padding="lg" className="space-y-4">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Task instructions</h2>

            <TextField
              label="Task name"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Pending CRM enquiries"
            />

            <TextArea
              label="What should Z-Operator do?"
              required
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Open Northstar CRM, retrieve all pending enquiries, and generate an Excel report."
            />

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Mic className="h-4 w-4" />}
                onClick={() => {
                  if (isPreviewMode && !micConsent) {
                    void handleToggleConsent(true);
                  }
                  const el = document.getElementById('voice-panel-section');
                  if (typeof el?.scrollIntoView === 'function') {
                    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }
                }}
              >
                Voice input
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                aria-label="Upload task attachment"
                onChange={(e) => void handleRealFileSelected(e)}
              />
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Paperclip className="h-4 w-4" />}
                loading={uploadingFile}
                onClick={() => {
                  if (isPreviewMode) {
                    handleAttachSyntheticFile();
                  } else {
                    fileInputRef.current?.click();
                  }
                }}
              >
                Attach file
              </Button>
              {attachments.length === 0 ? (
                <span className="text-[12px] text-[#526779]">No files attached</span>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {attachments.map((file) => (
                    <span
                      key={file}
                      className="inline-flex items-center gap-1 rounded-md border border-[#D9E3E9] bg-[#F4F7FA] px-2 py-1 text-[12px] font-mono text-[#14283C]"
                    >
                      <span>{file}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${file}`}
                        onClick={() => setAttachments((prev) => prev.filter((f) => f !== file))}
                        className="text-[#526779] hover:text-[#A32C39] cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[#E8EFF3] pt-5 mt-4 space-y-4">
              <h3 className="text-[15px] font-semibold text-[#14283C]">Expected output</h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Select
                  label="Format"
                  value={outputFormat}
                  onChange={(e) => setOutputFormat(e.target.value as 'xlsx' | 'csv' | 'pdf' | 'json')}
                  options={[
                    { value: 'xlsx', label: 'Excel (.xlsx)' },
                    { value: 'csv', label: 'CSV (.csv)' },
                    { value: 'pdf', label: 'PDF (.pdf)' },
                    { value: 'json', label: 'JSON (.json)' },
                  ]}
                />
                <TextField
                  label="Filter"
                  value={outputFilter}
                  onChange={(e) => setOutputFilter(e.target.value)}
                  placeholder="status = pending"
                />
              </div>

              <div className="overflow-x-auto rounded-[10px] border border-[#D9E3E9]">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-[#F4F7FA] text-[#526779] border-b border-[#D9E3E9]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Field</th>
                      <th className="px-4 py-2.5 font-medium">Type</th>
                      <th className="px-4 py-2.5 font-medium">Required</th>
                      <th className="px-3 py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8EFF3]">
                    {fields.map((field) => (
                      <tr key={field.name}>
                        <td className="px-4 py-2.5 font-mono font-medium text-[#14283C]">{field.name}</td>
                        <td className="px-4 py-2.5 text-[#526779] capitalize">{field.type}</td>
                        <td className="px-4 py-2.5 text-[#14283C]">{field.required ? 'Yes' : 'No'}</td>
                        <td className="px-3 py-2.5 text-right">
                          <IconButton
                            label={`Remove field ${field.name}`}
                            onClick={() => setFields((prev) => prev.filter((f) => f.name !== field.name))}
                            className="h-8 w-8"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newFieldName}
                    onChange={(e) => setNewFieldName(e.target.value)}
                    placeholder="Add field (e.g. created_date)"
                    aria-label="New output field name"
                    className="min-h-[38px] rounded-lg border border-[#D9E3E9] bg-white px-3 text-[13px] text-[#14283C] placeholder:text-[#8699A8]"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                    onClick={handleAddField}
                  >
                    Add field
                  </Button>
                </div>

                <Button type="submit" variant="primary" size="lg" loading={generating} disabled={saving}>
                  Generate plan
                </Button>
              </div>
            </div>
          </Card>
        </div>

        {/* Right Scope & Multilingual Voice column (1/3) matching Frame M03 */}
        <div className="space-y-5">
          <Card padding="lg" className="space-y-4">
            <h2 className="text-[16px] font-semibold text-[#14283C]">Execution scope</h2>

            <Select
              label="Approved site"
              value={effectiveSiteId}
              onChange={(e) => { setSiteId(e.target.value); setBrowserMode('local'); }}
              options={
                (sitesQuery.data?.items ?? []).length > 0
                  ? (sitesQuery.data?.items ?? []).map((s) => ({
                      value: s.id,
                      label: s.origin.replace(/^https?:\/\//, ''),
                    }))
                  : [{ value: '', label: 'No approved site configured' }]
              }
            />

            {supportsPublicRead && !isPreviewMode && (
              <div className="space-y-2">
                <p className="text-sm">Read the signed-out {approvedOrigin?.includes('ztransit') ? 'ZTransit homepage' : 'Z-Operator login page'}.
                  This replaces the output fields and filter. Only use public instructions. Groq receives your title and instructions.</p>
                <Button type="button" variant="secondary" onClick={() => {
                  setBrowserMode('cloud');
                  setPrivacyClass('public');
                  setInferenceMode('auto');
                  setOutputFilter('');
                  setFields(['title', 'headings', 'links'].map((name) => ({ name, type: 'text', required: true })));
                }}>Use public page preset</Button>
              </div>
            )}
            <Select
              label="Browser execution"
              value={browserMode}
              onChange={(e) => setBrowserMode(e.target.value as BrowserMode)}
              options={[
                { value: 'local', label: 'Local · paired device' },
                { value: 'cloud', label: 'Cloud · approved public pages only', disabled: !supportsPublicRead },
              ]}
            />

            <Select
              label="AI inference"
              value={inferenceMode}
              onChange={(e) => setInferenceMode(e.target.value as InferenceMode)}
              options={[
                { value: 'local', label: isPreviewMode ? 'Local · eligible model' : 'Cloud blocked · manual only' },
                { value: 'auto', label: 'Intelligent auto (free-only)' },
              ]}
            />

            <Select
              label="Data classification"
              value={privacyClass}
              onChange={(e) => setPrivacyClass(e.target.value as PrivacyClass)}
              options={[
                { value: 'internal', label: 'Internal' },
                { value: 'public', label: 'Public' },
                { value: 'confidential', label: 'Confidential (local only)' },
                { value: 'restricted', label: 'Restricted (local only)' },
              ]}
            />

            {!isPreviewMode ? (
              <DeviceDictation
                key={activeWorkspaceId}
                language={voiceLang}
                changeLanguage={setVoiceLang}
                consent={async granted => {
                  if (!activeWorkspaceId) throw Error();
                  const saved = await apiClient.recordConsent(activeWorkspaceId,
                    { kind: 'voice_capture', granted }, { idempotencyKey: generateIdempotencyKey() });
                  return saved.granted;
                }}
                apply={text => setPrompt(previous => [previous.trimEnd(), text].filter(Boolean).join(' '))}
              />
            ) : (
            <div
              id="voice-panel-section"
              className="rounded-[10px] border border-[#B4E6DD] bg-[#DBF4EF]/55 p-4 space-y-3"
            >
              <div>
                <p className="text-[13px] font-semibold text-[#00645F]">Voice transcript preview</p>
                <p className="text-[12px] text-[#165A55] mt-0.5">
                  Language: Tamil / Hindi / English. Microphone consent required. Edit and confirm transcript before task submission.
                </p>
              </div>

              <Select
                label="Voice language"
                value={voiceLang}
                onChange={(e) => setVoiceLang(e.target.value as 'en' | 'ta' | 'hi')}
                options={[
                  { value: 'en', label: 'English (en)' },
                  { value: 'ta', label: 'Tamil (தமிழ் · ta)' },
                  { value: 'hi', label: 'Hindi (हिन्दी · hi)' },
                ]}
              />

              <label className="flex items-start gap-2 text-[12px] text-[#14283C] cursor-pointer">
                <input
                  type="checkbox"
                  checked={micConsent}
                  onChange={(e) => void handleToggleConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#007C76]"
                />
                <span>I grant opt-in microphone consent for this task draft.</span>
              </label>

              {!activeTranscript ? (
                <Button
                  variant="secondary"
                  size="sm"
                  fullWidth
                  disabled={!micConsent}
                  disabledReason="Enable opt-in microphone consent before recording."
                  loading={voiceBusy}
                  leftIcon={<Mic className="h-3.5 w-3.5" />}
                  onClick={() => void handleCaptureVoice()}
                >
                  Capture voice transcript
                </Button>
              ) : (
                <div className="space-y-2.5">
                  <TextArea
                    label="Editable transcript"
                    rows={3}
                    value={transcriptDraft}
                    onChange={(e) => setTranscriptDraft(e.target.value)}
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      fullWidth
                      loading={voiceBusy}
                      onClick={() => void handleConfirmTranscript()}
                    >
                      Confirm transcript
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleDiscardTranscript()}
                    >
                      Discard
                    </Button>
                  </div>
                </div>
              )}
            </div>
            )}

            <p className="text-[12px] leading-[18px] text-[#526779]">
              Limits: 40 steps, 10 pages, 500 items. Edit before generating plan.
            </p>
          </Card>
        </div>
      </div>
    </form>
  );
};
