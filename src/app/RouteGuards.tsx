import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useApp } from './appContext';
import { hasRoleAccess, type ActorRoleKey } from '../shared/security/rbac';
import { SkeletonBlock } from '../shared/ui/Surfaces';

function isSafeInternalPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('://');
}

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authStatus } = useApp();
  const location = useLocation();

  if (authStatus === 'loading') {
    return (
      <div className="min-h-screen bg-[#F4F7FA] flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-3 rounded-[12px] border border-[#D9E3E9] bg-white p-6">
          <SkeletonBlock className="h-6 w-40" />
          <SkeletonBlock className="h-4 w-64" />
          <SkeletonBlock className="h-10 w-full mt-4" />
        </div>
      </div>
    );
  }

  if (authStatus === 'unauthenticated') {
    const rawTarget = `${location.pathname}${location.search}`;
    const safeNext = isSafeInternalPath(rawTarget) ? rawTarget : '/dashboard';
    return <Navigate to={`/auth/login?next=${encodeURIComponent(safeNext)}`} replace />;
  }

  return <>{children}</>;
};

export const RoleGuard: React.FC<{
  allowedRoles: ActorRoleKey[];
  children: React.ReactNode;
}> = ({ allowedRoles, children }) => {
  const { authStatus, isPreviewMode, activeWorkspaceId, roles } = useApp();

  if (authStatus === 'authenticated' && !isPreviewMode && !activeWorkspaceId) {
    return <Navigate to="/workspaces" replace />;
  }

  if (!hasRoleAccess(roles, allowedRoles)) {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
};
