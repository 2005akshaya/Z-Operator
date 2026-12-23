import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  HelpCircle,
  Info,
  PauseCircle,
  PlayCircle,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { Problem, RiskClass, RunState, VerificationState } from '../types/contracts';
import { Button } from './Button';

export type SemanticTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'primary';

const TONE_STYLES: Record<SemanticTone, string> = {
  neutral: 'bg-[#F0F4F7] text-[#3E5263] border-[#D9E3E9]',
  info: 'bg-[#E7F0FC] text-[#245B9B] border-[#C6DCF7]',
  success: 'bg-[#E2F5EA] text-[#166B47] border-[#BCE6CE]',
  warning: 'bg-[#FFF1D9] text-[#895213] border-[#F3D8A8]',
  danger: 'bg-[#FDE9EA] text-[#A32C39] border-[#F4C7CB]',
  primary: 'bg-[#DBF4EF] text-[#00645F] border-[#B4E6DD]',
};

interface StatusChipProps {
  tone: SemanticTone;
  label: string;
  icon?: React.ReactNode;
  className?: string;
}

/**
 * Semantic operational status indicator. Always combines an explicit text label
 * and an icon/symbol so critical status is never conveyed by color alone.
 */
export const StatusChip: React.FC<StatusChipProps> = ({ tone, label, icon, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[12px] font-medium leading-[18px] whitespace-nowrap shrink-0 ${TONE_STYLES[tone]} ${className}`}
  >
    {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
    <span>{label}</span>
  </span>
);

export const StatusBadge = StatusChip;

export function RunStateChip({ status }: { status: RunState }) {
  const map: Record<RunState, { tone: SemanticTone; label: string; icon: React.ReactNode }> = {
    queued: { tone: 'neutral', label: 'Queued', icon: <Clock className="h-3.5 w-3.5" /> },
    running: { tone: 'info', label: 'Running', icon: <PlayCircle className="h-3.5 w-3.5" /> },
    awaiting_approval: { tone: 'warning', label: 'Awaiting approval', icon: <ShieldAlert className="h-3.5 w-3.5" /> },
    paused: { tone: 'warning', label: 'Paused', icon: <PauseCircle className="h-3.5 w-3.5" /> },
    manual_takeover: { tone: 'primary', label: 'Manual control', icon: <ShieldAlert className="h-3.5 w-3.5" /> },
    retrying: { tone: 'warning', label: 'Retrying', icon: <Clock className="h-3.5 w-3.5" /> },
    reconciling: { tone: 'warning', label: 'Reconciling', icon: <AlertTriangle className="h-3.5 w-3.5" /> },
    verifying: { tone: 'info', label: 'Verifying', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    completed: { tone: 'success', label: 'Completed', icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
    partial: { tone: 'warning', label: 'Partial', icon: <AlertTriangle className="h-3.5 w-3.5" /> },
    failed: { tone: 'danger', label: 'Failed', icon: <XCircle className="h-3.5 w-3.5" /> },
    blocked: { tone: 'danger', label: 'Blocked', icon: <AlertCircle className="h-3.5 w-3.5" /> },
    cancelled: { tone: 'neutral', label: 'Cancelled', icon: <XCircle className="h-3.5 w-3.5" /> },
    expired: { tone: 'neutral', label: 'Expired', icon: <Clock className="h-3.5 w-3.5" /> },
  };
  const cfg = map[status];
  return <StatusChip tone={cfg.tone} label={cfg.label} icon={cfg.icon} />;
}

export function VerificationChip({ verification }: { verification: VerificationState }) {
  const map: Record<VerificationState, { tone: SemanticTone; label: string; icon: React.ReactNode }> = {
    pass: { tone: 'success', label: 'Verified: Pass', icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
    fail: { tone: 'danger', label: 'Verified: Fail', icon: <XCircle className="h-3.5 w-3.5" /> },
    unknown: { tone: 'neutral', label: 'Verification unknown', icon: <HelpCircle className="h-3.5 w-3.5" /> },
  };
  const cfg = map[verification];
  return <StatusChip tone={cfg.tone} label={cfg.label} icon={cfg.icon} />;
}

export function RiskChip({ risk }: { risk: RiskClass }) {
  const map: Record<RiskClass, { tone: SemanticTone; label: string; icon: React.ReactNode }> = {
    read: { tone: 'info', label: 'Read', icon: <Info className="h-3.5 w-3.5" /> },
    reversible_write: { tone: 'warning', label: 'Reversible write', icon: <AlertTriangle className="h-3.5 w-3.5" /> },
    sensitive_write: { tone: 'danger', label: 'Sensitive write', icon: <ShieldAlert className="h-3.5 w-3.5" /> },
    unknown: { tone: 'neutral', label: 'Unknown risk', icon: <HelpCircle className="h-3.5 w-3.5" /> },
  };
  const cfg = map[risk];
  return <StatusChip tone={cfg.tone} label={cfg.label} icon={cfg.icon} />;
}

export function PlaneBadge({ plane }: { plane: 'local' | 'cloud' }) {
  return (
    <StatusChip
      tone={plane === 'local' ? 'primary' : 'info'}
      label={plane === 'local' ? 'Local plane' : 'Cloud plane'}
      icon={plane === 'local' ? <ShieldCheck className="h-3.5 w-3.5" /> : <Info className="h-3.5 w-3.5" />}
    />
  );
}

interface BannerProps {
  tone: 'info' | 'success' | 'warning' | 'danger';
  title: string;
  description?: string;
  body?: string;
  action?: React.ReactNode;
  role?: 'status' | 'alert';
  className?: string;
}

const BANNER_ICON: Record<BannerProps['tone'], React.ReactNode> = {
  info: <Info className="h-4 w-4 text-[#245B9B] shrink-0 mt-0.5" aria-hidden="true" />,
  success: <CheckCircle2 className="h-4 w-4 text-[#166B47] shrink-0 mt-0.5" aria-hidden="true" />,
  warning: <AlertTriangle className="h-4 w-4 text-[#895213] shrink-0 mt-0.5" aria-hidden="true" />,
  danger: <AlertCircle className="h-4 w-4 text-[#A32C39] shrink-0 mt-0.5" aria-hidden="true" />,
};

export const Banner: React.FC<BannerProps> = ({
  tone,
  title,
  description,
  body,
  action,
  role = tone === 'danger' || tone === 'warning' ? 'alert' : 'status',
  className = '',
}) => {
  const message = description ?? body;
  return (
    <div
      role={role}
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[10px] border px-4 py-3 ${TONE_STYLES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {BANNER_ICON[tone]}
        <div className="min-w-0">
          <p className="text-[13px] font-semibold leading-[19px]">{title}</p>
          {message && <p className="text-[13px] leading-[19px] opacity-90 mt-0.5">{message}</p>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};

interface InlineProblemProps {
  problem?: Problem | null;
  fallbackMessage?: string;
  onRetry?: () => void;
  retryLabel?: string;
}

/**
 * Renders an RFC 9457 Problem Details envelope safely without exposing secrets or stack traces.
 */
export const InlineProblem: React.FC<InlineProblemProps> = ({
  problem: rawProblem,
  fallbackMessage = 'An unexpected request error occurred. Please retry.',
  onRetry,
  retryLabel = 'Refresh state',
}) => {
  const [copied, setCopied] = useState(false);

  const problem: Problem = rawProblem ?? {
    type: 'about:blank',
    title: 'Request failed',
    status: 500,
    code: 'REQUEST_FAILED',
    detail: fallbackMessage,
    instance: '',
    correlation_id: 'unavailable',
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(problem.correlation_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted environment
    }
  };

  const isOffline = problem.code === 'RUNNER_UNAVAILABLE' || problem.status === 503;

  return (
    <div
      role="alert"
      className="rounded-[10px] border border-[#F4C7CB] bg-[#FDE9EA] p-4 text-[#14283C]"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 min-w-0">
          {isOffline ? (
            <WifiOff className="h-4 w-4 text-[#A32C39] shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 text-[#A32C39] shrink-0 mt-0.5" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-[#A32C39]">
              {problem.title}{' '}
              <span className="font-mono text-[12px] font-normal text-[#7E2530]">
                ({problem.status} · {problem.code})
              </span>
            </p>
            <p className="text-[13px] leading-[20px] text-[#4E1A20] mt-1">{problem.detail}</p>
            {problem.field_errors && problem.field_errors.length > 0 && (
              <ul className="mt-2 space-y-1 text-[12px] text-[#7E2530] list-disc list-inside">
                {problem.field_errors.map((fe) => (
                  <li key={`${fe.path}-${fe.code}`}>
                    <span className="font-mono">{fe.path}</span>: {fe.message}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12px] text-[#526779]">
              <span className="font-mono">Correlation ID: {problem.correlation_id.slice(0, 18)}…</span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 text-[#14283C] hover:underline cursor-pointer"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#166B47]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy ID'}</span>
              </button>
              {problem.current_revision && (
                <span className="font-mono">Current revision: {problem.current_revision}</span>
              )}
            </div>
          </div>
        </div>
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {retryLabel}
          </Button>
        )}
      </div>
    </div>
  );
};
