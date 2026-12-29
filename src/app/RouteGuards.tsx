import React, { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useApp } from './appContext';
import { hasRoleAccess, resolveDefaultLandingPath, type ActorRoleKey } from '../shared/security/rbac';
import { Button } from '../shared/ui/Button';
import { SkeletonBlock } from '../shared/ui/Surfaces';

function isSafeInternalPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('://');
}

const SLOW_BOOTSTRAP_THRESHOLD_MS = 2200;

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authStatus, refreshSession, cancelBootstrapToSignIn } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [slowTick, setSlowTick] = useState(0);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (authStatus !== 'loading') {
      return;
    }
    const targetTick = retryCount + 1;
    const timer = setTimeout(() => {
      setSlowTick(targetTick);
    }, SLOW_BOOTSTRAP_THRESHOLD_MS);
    return () => clearTimeout(timer);
  }, [authStatus, retryCount]);

  const isSlowBootstrap = authStatus === 'loading' && slowTick === retryCount + 1;

  const rawTarget = `${location.pathname}${location.search}`;
  const safeNext = isSafeInternalPath(rawTarget) ? rawTarget : '/dashboard';
  const loginUrl = `/auth/login?next=${encodeURIComponent(safeNext)}`;

  if (authStatus === 'loading') {
    return (
      <div className="min-h-screen bg-[#F4F7FA] flex items-center justify-center p-6">
        <div
          role="status"
          aria-live="polite"
          className="w-full max-w-md space-y-4 rounded-[12px] border border-[#D9E3E9] bg-white p-6 shadow-xs"
        >
          <div>
            <p className="text-[15px] font-semibold text-[#14283C]">Restoring workspace session…</p>
            <p className="mt-1 text-[13px] text-[#526779]">
              {isSlowBootstrap
                ? 'Session verification is taking longer than expected. You can retry the connection check or proceed directly to sign in.'
                : 'Verifying your local session cookie and workspace permissions.'}
            </p>
          </div>

          <div className="space-y-2.5" aria-hidden="true">
            <SkeletonBlock className="h-4 w-44" />
            <SkeletonBlock className="h-10 w-full" />
          </div>

          {isSlowBootstrap && (
            <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => {
                  setRetryCount((c) => c + 1);
                  void refreshSession();
                }}
              >
                Retry session check
              </Button>
              <Button
                variant="primary"
                size="sm"
                fullWidth
                onClick={() => {
                  cancelBootstrapToSignIn();
                  navigate(loginUrl, { replace: true });
                }}
              >
                Continue to sign in
              </Button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (authStatus === 'unauthenticated') {
    return <Navigate to={loginUrl} replace />;
  }

  return <>{children}</>;
};

export const RoleGuard: React.FC<{
  allowedRoles: ActorRoleKey[];
  children: React.ReactNode;
}> = ({ allowedRoles, children }) => {
  const { authStatus, isPreviewMode, activeWorkspaceId, roles } = useApp();
  const { pathname } = useLocation();

  if (authStatus === 'authenticated' && !isPreviewMode && !activeWorkspaceId) {
    return <Navigate to="/workspaces" replace />;
  }

  if (!hasRoleAccess(roles, allowedRoles)) {
    if (pathname === '/dashboard') {
      const landing = resolveDefaultLandingPath(roles, activeWorkspaceId, isPreviewMode);
      if (landing !== '/dashboard') return <Navigate to={landing} replace />;
    }
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
};

export const DefaultLandingRedirect: React.FC = () => {
  const { roles, activeWorkspaceId, isPreviewMode } = useApp();
  const target = resolveDefaultLandingPath(roles, activeWorkspaceId, isPreviewMode);
  return <Navigate to={target} replace />;
};
