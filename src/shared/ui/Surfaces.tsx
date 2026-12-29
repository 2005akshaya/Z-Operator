import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Info, X, AlertTriangle, AlertCircle } from 'lucide-react';
import { Button, IconButton } from './Button';
import { ToastContext, type ToastItem } from './toastContext';

// --- Card / Panel ---

interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export const Card: React.FC<CardProps> = ({
  children,
  className = '',
  padding = 'md',
  title,
  subtitle,
  actions,
}) => {
  const padMap = { none: '', sm: 'p-4', md: 'p-5', lg: 'p-6' };
  return (
    <div className={`rounded-[12px] border border-[#D9E3E9] bg-white ${padMap[padding]} ${className}`}>
      {(title || subtitle || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[16px] leading-[24px] font-semibold text-[#14283C]">{title}</h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-[12px] leading-[18px] text-[#526779]">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
};

// --- Page Header ---

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, actions, meta }) => (
  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
    <div className="min-w-0">
      <h1 className="text-[24px] leading-[32px] sm:text-[28px] sm:leading-[36px] font-semibold tracking-tight text-[#14283C] text-balance">
        {title}
      </h1>
      {subtitle && <p className="text-[14px] leading-[22px] text-[#526779] mt-1">{subtitle}</p>}
      {meta && <div className="mt-2.5 flex flex-wrap items-center gap-2">{meta}</div>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
  </div>
);

// --- Metric Card ---

interface MetricCardProps {
  label: string;
  value: string | number | null;
  detail?: string;
  unavailableLabel?: string;
  onClick?: () => void;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  detail,
  unavailableLabel = 'Unavailable',
  onClick,
}) => {
  const content = (
    <>
      <p className="text-[13px] leading-[18px] font-medium text-[#526779]">{label}</p>
      <p className="mt-2 text-[32px] leading-[40px] font-semibold tracking-tight text-[#14283C] tabular-nums">
        {value === null ? (
          <span className="text-[22px] font-medium text-[#526779]">{unavailableLabel}</span>
        ) : (
          value
        )}
      </p>
      {detail && <p className="mt-1.5 text-[12px] leading-[18px] text-[#526779] tabular-nums">{detail}</p>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left rounded-[12px] border border-[#D9E3E9] bg-white p-5 hover:border-[#007C76] transition-colors cursor-pointer"
      >
        {content}
      </button>
    );
  }

  return <div className="rounded-[12px] border border-[#D9E3E9] bg-white p-5">{content}</div>;
};

// --- Progress Bar ---

interface ProgressBarProps {
  label: string;
  value?: number | null;
  max?: number | null;
  valueText?: string;
}

export const ProgressBar: React.FC<ProgressBarProps> = ({ label, value, max, valueText }) => {
  const isDeterminate = value !== null && value !== undefined && max !== null && max !== undefined && max > 0;
  const pct = isDeterminate ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  return (
    <div className="w-full">
      <div className="flex items-center justify-between gap-2 text-[13px] mb-1.5">
        <span className="font-medium text-[#14283C]">{label}</span>
        <span className="text-[#526779] tabular-nums">
          {valueText ?? (isDeterminate ? `${value} / ${max}` : 'In progress')}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={isDeterminate ? value : undefined}
        aria-valuemin={isDeterminate ? 0 : undefined}
        aria-valuemax={isDeterminate ? max : undefined}
        className="h-2 w-full overflow-hidden rounded-full bg-[#E8EFF3]"
      >
        {isDeterminate ? (
          <div
            className="h-full rounded-full bg-[#007C76] transition-all duration-200"
            style={{ width: `${pct}%` }}
          />
        ) : (
          <div className="h-full w-1/3 rounded-full bg-[#245B9B] animate-pulse" />
        )}
      </div>
    </div>
  );
};

// --- Empty State & Skeleton ---

interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description, icon, action }) => (
  <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[#C7D6DF] bg-white px-6 py-12 text-center">
    {icon && (
      <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#F4F7FA] text-[#526779]">
        {icon}
      </div>
    )}
    <h3 className="text-[16px] font-semibold text-[#14283C]">{title}</h3>
    <p className="mt-1 max-w-md text-[14px] leading-[22px] text-[#526779]">{description}</p>
    {action && <div className="mt-5">{action}</div>}
  </div>
);

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`animate-pulse rounded-md bg-[#E4ECF1] ${className}`} />
);

// --- Key Value List ---

export const KeyValueList: React.FC<{
  items: { label: string; value: React.ReactNode; mono?: boolean }[];
}> = ({ items }) => (
  <dl className="divide-y divide-[#E9F0F4]">
    {items.map((item) => (
      <div key={item.label} className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
        <dt className="text-[13px] text-[#526779]">{item.label}</dt>
        <dd className={`text-[13px] font-medium text-[#14283C] ${item.mono ? 'font-mono' : ''}`}>
          {item.value}
        </dd>
      </div>
    ))}
  </dl>
);

// --- Modal & Confirmation Dialog ---

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const widthMap = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl' };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#11263A]/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div className={`w-full ${widthMap[size]} rounded-[16px] border border-[#D9E3E9] bg-white shadow-xl`}>
        <div className="flex items-start justify-between gap-4 border-b border-[#E8EFF3] px-6 py-4">
          <div>
            <h2 id="modal-title" className="text-[18px] leading-[26px] font-semibold text-[#14283C]">
              {title}
            </h2>
            {description && <p className="mt-0.5 text-[13px] text-[#526779]">{description}</p>}
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <div className="px-6 py-5 max-h-[70vh] overflow-y-auto">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-[#E8EFF3] px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

interface ConfirmationDialogProps {
  open: boolean;
  onClose?: () => void;
  onCancel?: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  destructive?: boolean;
  loading?: boolean;
  children?: React.ReactNode;
}

export const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  onClose,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel,
  tone = 'danger',
  destructive,
  loading = false,
  children,
}) => {
  const handleClose = onClose ?? onCancel ?? (() => undefined);
  const resolvedTone = destructive ? 'danger' : tone;
  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant={resolvedTone === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-[14px] leading-[22px] text-[#526779]">{description}</p>
      {children}
    </Modal>
  );
};

export const ConfirmDialog = ConfirmationDialog;

// --- Toast Notifications ---

export const ToastProvider: React.FC<{ children: React.ReactNode; accountId?: string }> = ({ children, accountId }) => {
  // An old request can finish after a cross-tab sign-in, even for the same account.
  const scope = React.useMemo(() => Symbol(accountId), [accountId]);
  const [toasts, setToasts] = useState<(ToastItem & { scope: symbol })[]>([]);
  const timers = React.useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach((timer) => clearTimeout(timer));
      pending.clear();
    };
  }, []);

  const dismiss = useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { ...toast, id, scope }]);
    timers.current.set(id, setTimeout(() => dismiss(id), 4500));
  }, [dismiss, scope]);

  const iconMap = {
    info: <Info className="h-4 w-4 text-[#245B9B] shrink-0 mt-0.5" />,
    success: <CheckCircle2 className="h-4 w-4 text-[#166B47] shrink-0 mt-0.5" />,
    warning: <AlertTriangle className="h-4 w-4 text-[#895213] shrink-0 mt-0.5" />,
    danger: <AlertCircle className="h-4 w-4 text-[#A32C39] shrink-0 mt-0.5" />,
  };

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
      >
        {toasts.filter(t => t.scope === scope).map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-[12px] border border-[#D9E3E9] bg-white p-3.5 shadow-lg"
          >
            {iconMap[t.tone]}
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-[#14283C]">{t.title}</p>
              {t.description && <p className="text-[12px] text-[#526779] mt-0.5">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-[#526779] hover:text-[#14283C] p-1 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
