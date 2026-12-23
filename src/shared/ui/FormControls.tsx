import React, { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface TextFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  helperText?: string;
  error?: string;
  rightAction?: React.ReactNode;
}

export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(
  ({ label, helperText, error, rightAction, id, type = 'text', className = '', required, ...rest }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const helperId = `${inputId}-helper`;
    const errorId = `${inputId}-error`;
    const [showPassword, setShowPassword] = useState(false);

    const isPassword = type === 'password';
    const effectiveType = isPassword ? (showPassword ? 'text' : 'password') : type;
    const describedBy = [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

    return (
      <div className="w-full">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label htmlFor={inputId} className="block text-[13px] font-medium text-[#14283C]">
            {label}
            {required && (
              <span className="text-[#A32C39] ml-0.5" aria-hidden="true">
                *
              </span>
            )}
          </label>
          {rightAction}
        </div>
        <div className="relative">
          <input
            ref={ref}
            id={inputId}
            type={effectiveType}
            required={required}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={`w-full min-h-[40px] max-sm:min-h-[44px] rounded-lg border px-3 text-[14px] text-[#14283C] placeholder:text-[#8699A8] transition-colors ${
              error
                ? 'border-[#A32C39] bg-[#FFFBFB]'
                : 'border-[#D9E3E9] bg-white hover:border-[#B5C6D0] focus:border-[#007C76]'
            } disabled:bg-[#F4F7FA] disabled:text-[#526779] read-only:bg-[#F8FAFC] ${
              isPassword ? 'pr-11' : ''
            } ${className}`}
            {...rest}
          />
          {isPassword && (
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-[#526779] hover:text-[#14283C] hover:bg-[#F4F7FA] cursor-pointer"
            >
              {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="mt-1.5 text-[12px] text-[#A32C39]">
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="mt-1.5 text-[12px] text-[#526779]">
            {helperText}
          </p>
        )}
      </div>
    );
  },
);
TextField.displayName = 'TextField';

export interface TextAreaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  helperText?: string;
  error?: string;
}

export const TextArea = React.forwardRef<HTMLTextAreaElement, TextAreaProps>(
  ({ label, helperText, error, id, className = '', required, ...rest }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const helperId = `${inputId}-helper`;
    const errorId = `${inputId}-error`;
    const describedBy = [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

    return (
      <div className="w-full">
        <label htmlFor={inputId} className="block text-[13px] font-medium text-[#14283C] mb-1.5">
          {label}
          {required && (
            <span className="text-[#A32C39] ml-0.5" aria-hidden="true">
              *
            </span>
          )}
        </label>
        <textarea
          ref={ref}
          id={inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`w-full rounded-lg border px-3 py-2.5 text-[14px] leading-[22px] text-[#14283C] placeholder:text-[#8699A8] transition-colors ${
            error
              ? 'border-[#A32C39] bg-[#FFFBFB]'
              : 'border-[#D9E3E9] bg-white hover:border-[#B5C6D0] focus:border-[#007C76]'
          } disabled:bg-[#F4F7FA] disabled:text-[#526779] ${className}`}
          {...rest}
        />
        {error && (
          <p id={errorId} role="alert" className="mt-1.5 text-[12px] text-[#A32C39]">
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="mt-1.5 text-[12px] text-[#526779]">
            {helperText}
          </p>
        )}
      </div>
    );
  },
);
TextArea.displayName = 'TextArea';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
  helperText?: string;
  error?: string;
  hideLabel?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, options, helperText, error, hideLabel = false, id, className = '', required, ...rest }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const helperId = `${inputId}-helper`;
    const errorId = `${inputId}-error`;
    const describedBy = [error ? errorId : null, helperText ? helperId : null].filter(Boolean).join(' ') || undefined;

    return (
      <div className="w-full">
        <label
          htmlFor={inputId}
          className={hideLabel ? 'sr-only' : 'block text-[13px] font-medium text-[#14283C] mb-1.5'}
        >
          {label}
          {required && (
            <span className="text-[#A32C39] ml-0.5" aria-hidden="true">
              *
            </span>
          )}
        </label>
        <select
          ref={ref}
          id={inputId}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={`w-full min-h-[40px] max-sm:min-h-[44px] rounded-lg border px-3 text-[14px] text-[#14283C] bg-white transition-colors ${
            error
              ? 'border-[#A32C39]'
              : 'border-[#D9E3E9] hover:border-[#B5C6D0] focus:border-[#007C76]'
          } disabled:bg-[#F4F7FA] disabled:text-[#526779] ${className}`}
          {...rest}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
        {error && (
          <p id={errorId} role="alert" className="mt-1.5 text-[12px] text-[#A32C39]">
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="mt-1.5 text-[12px] text-[#526779]">
            {helperText}
          </p>
        )}
      </div>
    );
  },
);
Select.displayName = 'Select';

export interface RadioCardOption<T extends string> {
  value: T;
  title: string;
  description: string;
  disabled?: boolean;
}

interface RadioCardGroupProps<T extends string> {
  name: string;
  legend: string;
  value: T;
  onChange: (value: T) => void;
  options: RadioCardOption<T>[];
  columns?: 1 | 2;
}

export function RadioCardGroup<T extends string>({
  name,
  legend,
  value,
  onChange,
  options,
  columns = 2,
}: RadioCardGroupProps<T>) {
  return (
    <fieldset className="w-full">
      <legend className="text-[13px] font-medium text-[#14283C] mb-2">{legend}</legend>
      <div className={`grid gap-3 ${columns === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
        {options.map((opt) => {
          const selected = value === opt.value;
          return (
            <label
              key={opt.value}
              className={`flex items-start gap-3 rounded-[10px] border p-3.5 transition-colors cursor-pointer ${
                opt.disabled ? 'opacity-50 cursor-not-allowed bg-[#F4F7FA]' : ''
              } ${
                selected
                  ? 'border-[#007C76] bg-[#DBF4EF]/60'
                  : 'border-[#D9E3E9] bg-white hover:border-[#B5C6D0]'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={opt.value}
                checked={selected}
                disabled={opt.disabled}
                onChange={() => onChange(opt.value)}
                className="mt-0.5 h-4 w-4 accent-[#007C76] shrink-0"
              />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium text-[#14283C]">{opt.title}</span>
                <span className="block text-[12px] leading-[18px] text-[#526779] mt-0.5">
                  {opt.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export const Input = TextField;
export const Textarea = TextArea;

