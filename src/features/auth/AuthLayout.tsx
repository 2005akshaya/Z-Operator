import React from 'react';
import { BrandMark } from '../../shared/ui/BrandMark';
import { PreviewToolbar } from '../../app/PreviewToolbar';
import { useApp } from '../../app/appContext';
import { Banner } from '../../shared/ui/StatusIndicators';

interface AuthLayoutProps {
  children: React.ReactNode;
}

const HIGHLIGHTS = [
  {
    title: 'Scope first',
    description: 'Select the site, data location and permitted operations.',
  },
  {
    title: 'Review sensitive effects',
    description: 'Approve exact changes, not unrestricted access.',
  },
  {
    title: 'Evidence and recovery',
    description: 'Inspect the outcome and supported compensation.',
  },
];

/**
 * Split-screen authentication & account access shell matching Document 08 Frame M01.
 */
export const AuthLayout: React.FC<AuthLayoutProps> = ({ children }) => {
  const { isPreviewMode, canTogglePreviewMode, switchApiMode } = useApp();

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7FA]">
      <PreviewToolbar />

      <div className="flex flex-1 flex-col lg:flex-row">
        {/* Left dark-ink oversight panel (Frame M01) */}
        <section
          aria-label="Z-Operator overview"
          className="bg-[#11263A] text-white px-6 py-10 sm:px-10 lg:w-[44%] lg:min-w-[420px] lg:max-w-[560px] lg:px-12 lg:py-12 flex flex-col justify-between"
        >
          <div>
            <BrandMark tone="light" showAffiliation />

            <div className="mt-10 lg:mt-16 max-w-md">
              <h1 className="text-[28px] leading-[36px] sm:text-[34px] sm:leading-[42px] font-semibold tracking-tight text-white text-balance">
                Your browser work, with oversight.
              </h1>
              <p className="mt-4 text-[15px] leading-[24px] text-[#C4D7E4]">
                Plan authorized tasks, review actions and verify the results from one workspace.
              </p>

              <div className="mt-8 space-y-3.5">
                {HIGHLIGHTS.map((item) => (
                  <div
                    key={item.title}
                    className="rounded-[12px] border border-white/10 bg-[#18334C]/90 px-4 py-3.5"
                  >
                    <p className="flex items-center gap-2 text-[14px] font-semibold text-white">
                      <span
                        className="h-2 w-2 rounded-full bg-[#3BB5AD] shrink-0"
                        aria-hidden="true"
                      />
                      <span>{item.title}</span>
                    </p>
                    <p className="mt-1 pl-4 text-[13px] leading-[20px] text-[#B8CEDD]">
                      {item.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <p className="mt-10 text-[12px] text-[#8CA8BC]">
            z3Connect · Local-first browser automation with human oversight
          </p>
        </section>

        {/* Right card surface */}
        <main
          id="main-content"
          className="flex flex-1 flex-col items-center justify-center px-4 py-8 sm:px-8 lg:px-12"
        >
          {!isPreviewMode && canTogglePreviewMode && (
            <div className="w-full max-w-[440px] mb-4">
              <Banner
                tone="info"
                title="HTTP API adapter active"
                description="Sign-in requests go directly to POST /api/v1/auth/login with zero fixture fallback."
                action={
                  <button
                    type="button"
                    onClick={() => void switchApiMode('fixture')}
                    className="rounded-lg border border-[#245B9B]/30 bg-white px-2.5 py-1 text-[12px] font-medium text-[#245B9B] hover:bg-[#E7F0FC] cursor-pointer"
                  >
                    Dev preview
                  </button>
                }
              />
            </div>
          )}

          <div className="w-full max-w-[440px] rounded-[16px] border border-[#D9E3E9] bg-white p-6 sm:p-8 shadow-xs">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
};
