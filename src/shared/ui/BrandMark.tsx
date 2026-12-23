import React from 'react';

interface BrandMarkProps {
  compact?: boolean;
  tone?: 'light' | 'dark';
  showAffiliation?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  compact = false,
  tone = 'light',
  showAffiliation = false,
}) => {
  return (
    <div className="inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0">
      <span
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#007C76] text-white font-bold text-base tracking-tight"
        aria-hidden="true"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M5 6.5H19L6.5 17.5H19"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={`text-[15px] font-semibold tracking-tight ${
              tone === 'light' ? 'text-white' : 'text-[#14283C]'
            }`}
          >
            Z-Operator
          </span>
          {showAffiliation && (
            <span
              className={`text-[11px] mt-0.5 ${
                tone === 'light' ? 'text-[#9CB6C9]' : 'text-[#526779]'
              }`}
            >
              by z3Connect
            </span>
          )}
        </span>
      )}
    </div>
  );
};
