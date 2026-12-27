import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileQuestion, Laptop, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import { resolveDefaultLandingPath } from '../../shared/security/rbac';
import type { Problem } from '../../shared/types/contracts';
import { BrandMark } from '../../shared/ui/BrandMark';
import { Button } from '../../shared/ui/Button';
import { Banner, InlineProblem, PlaneBadge, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card } from '../../shared/ui/Surfaces';

const SystemShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { activeWorkspace } = useApp();
  return (
    <div className="min-h-screen bg-[#F4F7FA] flex flex-col">
      <header className="h-16 bg-[#11263A] text-white px-4 sm:px-6 flex items-center justify-between">
        <Link to="/dashboard">
          <BrandMark tone="light" />
        </Link>
        <PlaneBadge plane={activeWorkspace?.plane ?? 'local'} />
      </header>
      <main id="main-content" className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[520px]">{children}</div>
      </main>
    </div>
  );
};

/**
 * Screen SYS: 403 Permission Denied (/403) — Generic, never discloses hidden resource metadata.
 */
export const ForbiddenPage: React.FC = () => {
  const { roleSummary, roles, activeWorkspaceId, isPreviewMode } = useApp();
  const navigate = useNavigate();
  const homePath = resolveDefaultLandingPath(roles, activeWorkspaceId, isPreviewMode);

  return (
    <SystemShell>
      <Card padding="lg">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#FDE9EA] text-[#A32C39]">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-[24px] leading-[32px] font-semibold text-[#14283C]">
          Permission required
        </h1>
        <p className="mt-2 text-[14px] leading-[22px] text-[#526779]">
          Your current workspace role (<span className="font-medium text-[#14283C]">{roleSummary}</span>) does not include access to this view. Separate roles are enforced for execution, editing, approval, and administration.
        </p>
        <div className="mt-6 flex flex-wrap gap-2.5">
          <Button variant="primary" onClick={() => navigate(homePath)}>
            {homePath === '/dashboard' ? 'Go to overview' : 'Go to authorized view'}
          </Button>
          <Button variant="secondary" onClick={() => navigate('/workspaces')}>
            Switch workspace
          </Button>
        </div>
      </Card>
    </SystemShell>
  );
};

/**
 * Screen SYS: 404 Not Found (/404) — Generic, never confirms existence of cross-tenant resources.
 */
export const NotFoundPage: React.FC = () => {
  const { roles, activeWorkspaceId, isPreviewMode } = useApp();
  const navigate = useNavigate();
  const homePath = resolveDefaultLandingPath(roles, activeWorkspaceId, isPreviewMode);
  return (
    <SystemShell>
      <Card padding="lg">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#E7F0FC] text-[#245B9B]">
          <FileQuestion className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-[24px] leading-[32px] font-semibold text-[#14283C]">
          Page not found
        </h1>
        <p className="mt-2 text-[14px] leading-[22px] text-[#526779]">
          The requested page or resource is not available in your active workspace.
        </p>
        <div className="mt-6 flex flex-wrap gap-2.5">
          <Button variant="primary" onClick={() => navigate(homePath)}>
            {homePath === '/dashboard' ? 'Go to overview' : 'Go to authorized view'}
          </Button>
          <Button variant="secondary" onClick={() => navigate('/workspaces')}>
            View workspaces
          </Button>
        </div>
      </Card>
    </SystemShell>
  );
};

/**
 * Screen SYS: Connection lost / Offline stale state (/offline) — Visual reference Frame M23.
 */
export const OfflinePage: React.FC = () => {
  const { apiClient, isPreviewMode, previewScenario, setPreviewScenario } = useApp();
  const navigate = useNavigate();

  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [reconnected, setReconnected] = useState(false);

  const handleReconnect = async () => {
    setProblem(null);
    setChecking(true);
    try {
      if (isPreviewMode && previewScenario === 'offline') {
        setPreviewScenario('normal');
      }
      const health = await apiClient.getHealthLive();
      if (health.ok) {
        setReconnected(true);
      }
    } catch (err) {
      if (isApiError(err)) {
        setProblem(err.problem);
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <SystemShell>
      <Card padding="lg" className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-[24px] leading-[32px] font-semibold text-[#14283C]">
              Connection lost
            </h1>
            <p className="mt-1 text-[13px] text-[#526779]">
              Control plane health check failed or stream disconnected.
            </p>
          </div>
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#FFF1D9] text-[#895213] shrink-0">
            <WifiOff className="h-5 w-5" aria-hidden="true" />
          </span>
        </div>

        {reconnected ? (
          <Banner
            tone="success"
            title="Connection restored"
            description="Control plane health check succeeded. Refresh your workspace view to load the latest authoritative snapshot."
          />
        ) : (
          <Banner
            tone="warning"
            title="Stale view · 12s ago"
            description="No new action is authorized while offline."
          />
        )}

        <div className="rounded-[12px] border border-[#D9E3E9] bg-[#F4F7FA] p-4 space-y-2.5">
          <p className="text-[14px] font-semibold text-[#14283C]">Last-known run state</p>
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip tone="info" label="Running (stale)" />
            <StatusChip tone="neutral" label="Verification: unknown" />
          </div>
        </div>

        <p className="text-[14px] leading-[22px] text-[#526779]">
          Reconnect and refresh the authorized snapshot before issuing any new command. Existing external effects may need reconciliation.
        </p>

        {problem && <InlineProblem problem={problem} />}

        <div className="flex flex-col gap-2.5 pt-1">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            loading={checking}
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void handleReconnect()}
          >
            Reconnect
          </Button>
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            onClick={() => navigate('/dashboard')}
          >
            Go to overview
          </Button>
        </div>
      </Card>
    </SystemShell>
  );
};

/**
 * Screen SYS: Unsupported browser / local extension host guidance (/unsupported).
 */
export const UnsupportedPage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <SystemShell>
      <Card padding="lg" className="space-y-4">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#E7F0FC] text-[#245B9B]">
          <Laptop className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-[24px] leading-[32px] font-semibold text-[#14283C]">
          Local extension host unavailable on this device
        </h1>
        <p className="text-[14px] leading-[22px] text-[#526779]">
          Mobile web browsers cannot host the local Chromium Manifest V3 extension or desktop companion runner. You can still review runs, inspect verification evidence, and approve sensitive writes from this browser.
        </p>
        <div className="flex flex-wrap gap-2.5 pt-2">
          <Button variant="primary" onClick={() => navigate('/dashboard')}>
            Continue in web workspace
          </Button>
          <Button variant="secondary" onClick={() => navigate('/connections')}>
            View paired desktop devices
          </Button>
        </div>
      </Card>
    </SystemShell>
  );
};
