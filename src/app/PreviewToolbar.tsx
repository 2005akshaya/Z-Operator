import React from 'react';
import { Link } from 'react-router-dom';
import { FlaskConical, ShieldAlert, WifiOff, ArrowRightLeft } from 'lucide-react';
import { useApp } from './appContext';
import { isProductionApiMode } from '../shared/api/adapterFactory';
import { PREVIEW_PERSONAS, type PreviewPersonaId } from '../shared/security/rbac';
import type { PreviewScenarioId } from '../shared/api/client';

const SCENARIO_OPTIONS: { id: PreviewScenarioId; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'offline', label: 'Offline (503)' },
  { id: 'stale_revision', label: 'Stale revision (409)' },
  { id: 'quota_blocked', label: 'Quota exhausted' },
  { id: 'session_expired', label: 'Session expired (401)' },
  { id: 'cross_tenant_denied', label: 'Cross-tenant (404)' },
];

/**
 * Inline disclosure badge rendered ONLY in fixture preview mode so synthetic data is always clearly labelled.
 */
export const SyntheticDataNotice: React.FC<{ label?: string; className?: string }> = ({
  label = 'Synthetic preview data',
  className = '',
}) => {
  const { isPreviewMode } = useApp();
  if (!isPreviewMode || isProductionApiMode()) {
    return null;
  }
  return (
    <span
      data-testid="synthetic-data-label"
      className={`inline-flex items-center gap-1 rounded-md border border-[#C7DCE4] bg-[#EEF5F8] px-2 py-0.5 text-[11px] font-medium text-[#365368] whitespace-nowrap shrink-0 ${className}`}
    >
      <FlaskConical className="h-3 w-3 text-[#007C76]" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};

/**
 * Development Preview Toolbar.
 * Rendered EXCLUSIVELY when apiMode === 'fixture' AND NOT in production HTTP API mode.
 * Role simulation controls only adjust the local FixtureApiClient preview persona and NEVER grant real backend permissions.
 */
export const PreviewToolbar: React.FC = () => {
  const {
    isPreviewMode,
    canTogglePreviewMode,
    previewPersona,
    previewScenario,
    setPreviewPersona,
    setPreviewScenario,
    switchApiMode,
  } = useApp();

  if (!isPreviewMode || isProductionApiMode()) {
    return null;
  }

  return (
    <div
      data-testid="dev-preview-toolbar"
      role="region"
      aria-label="Development preview controls"
      className="border-b border-[#D9E3E9] bg-[#EEF4F7] px-3 py-1.5 text-[12px] text-[#14283C]"
    >
      <div className="mx-auto flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#00645F]">
            <FlaskConical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Dev preview · Synthetic fixture data (no backend permissions granted)</span>
          </span>
          <span className="hidden sm:inline text-[#8699A8]" aria-hidden="true">
            |
          </span>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-[#526779]">Role:</span>
            <select
              aria-label="Preview role persona"
              value={previewPersona}
              onChange={(e) => setPreviewPersona(e.target.value as PreviewPersonaId)}
              className="rounded border border-[#C6D5DF] bg-white px-2 py-0.5 text-[12px] font-medium text-[#14283C]"
            >
              {Object.values(PREVIEW_PERSONAS).map((persona) => (
                <option key={persona.id} value={persona.id}>
                  {persona.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-[#526779]">Scenario:</span>
            <select
              aria-label="Preview API scenario"
              value={previewScenario}
              onChange={(e) => setPreviewScenario(e.target.value as PreviewScenarioId)}
              className="rounded border border-[#C6D5DF] bg-white px-2 py-0.5 text-[12px] font-medium text-[#14283C]"
            >
              {SCENARIO_OPTIONS.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
          <Link
            to="/offline"
            className="inline-flex items-center gap-1 text-[#526779] hover:text-[#14283C] hover:underline"
          >
            <WifiOff className="h-3 w-3" aria-hidden="true" />
            <span>Offline state</span>
          </Link>
          <Link
            to="/403"
            className="inline-flex items-center gap-1 text-[#526779] hover:text-[#14283C] hover:underline"
          >
            <ShieldAlert className="h-3 w-3" aria-hidden="true" />
            <span>403</span>
          </Link>
          <Link to="/unsupported" className="text-[#526779] hover:text-[#14283C] hover:underline">
            Unsupported
          </Link>
          {canTogglePreviewMode && (
            <button
              type="button"
              onClick={() => void switchApiMode('http')}
              className="inline-flex items-center gap-1 rounded border border-[#C6D5DF] bg-white px-2 py-0.5 text-[11px] font-medium text-[#14283C] hover:bg-[#F4F7FA] cursor-pointer"
              title="Switch to strict HttpApiClient (no fixture fallback)"
            >
              <ArrowRightLeft className="h-3 w-3" aria-hidden="true" />
              <span>Test HTTP adapter</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
