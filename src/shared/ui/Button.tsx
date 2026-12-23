import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-outline';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
  disabledReason?: string;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#007C76] text-white border border-transparent hover:bg-[#00645F] active:bg-[#005551] disabled:bg-[#8BB9B6] disabled:text-white',
  secondary:
    'bg-white text-[#14283C] border border-[#D9E3E9] hover:bg-[#F4F7FA] active:bg-[#EBF0F4] disabled:bg-[#F4F7FA] disabled:text-[#8699A8]',
  ghost:
    'bg-transparent text-[#14283C] border border-transparent hover:bg-[#EBF0F4] active:bg-[#DFE7EC] disabled:text-[#8699A8]',
  danger:
    'bg-[#A32C39] text-white border border-transparent hover:bg-[#8B232F] active:bg-[#741D27] disabled:bg-[#D59AA1]',
  'danger-outline':
    'bg-white text-[#A32C39] border border-[#E5B8BD] hover:bg-[#FDE9EA] active:bg-[#FAD6D8] disabled:text-[#C58E94] disabled:border-[#EED2D5]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[36px] px-3 text-[13px] rounded-lg gap-1.5',
  md: 'min-h-[40px] sm:min-h-[40px] max-sm:min-h-[44px] px-4 text-[14px] rounded-lg gap-2',
  lg: 'min-h-[44px] px-5 text-[14px] rounded-lg gap-2',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'md',
      loading = false,
      leftIcon,
      rightIcon,
      fullWidth = false,
      disabled,
      disabledReason,
      className = '',
      children,
      type = 'button',
      title,
      ...rest
    },
    ref,
  ) => {
    const isDisabled = disabled || loading;
    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        title={isDisabled && disabledReason ? disabledReason : title}
        className={`inline-flex items-center justify-center font-medium whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed ${
          VARIANT_CLASSES[variant]
        } ${SIZE_CLASSES[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
        {...rest}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
        ) : (
          leftIcon && <span className="shrink-0">{leftIcon}</span>
        )}
        <span>{children}</span>
        {!loading && rightIcon && <span className="shrink-0">{rightIcon}</span>}
      </button>
    );
  },
);
Button.displayName = 'Button';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: 'ghost' | 'secondary' | 'nav';
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, variant = 'ghost', className = '', children, type = 'button', ...rest }, ref) => {
    const styles =
      variant === 'secondary'
        ? 'bg-white border border-[#D9E3E9] text-[#14283C] hover:bg-[#F4F7FA]'
        : variant === 'nav'
          ? 'text-[#D8E6ED] hover:bg-white/10 hover:text-white'
          : 'text-[#526779] hover:bg-[#EBF0F4] hover:text-[#14283C]';

    return (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={`inline-flex h-10 w-10 max-sm:h-11 max-sm:w-11 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${styles} ${className}`}
        {...rest}
      >
        {children}
      </button>
    );
  },
);
IconButton.displayName = 'IconButton';
