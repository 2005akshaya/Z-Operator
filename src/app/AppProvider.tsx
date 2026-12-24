import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createApiAdapterBundle,
  isProductionApiMode,
  resolveInitialApiMode,
  type ApiAdapterBundle,
} from '../shared/api/adapterFactory';
import {
  isApiError,
  type ApiClient,
  type ApiMode,
  type LoginPayload,
  type PreviewScenarioId,
} from '../shared/api/client';
import type { EventStreamClient } from '../shared/events/eventStream';
import {
  PREVIEW_PERSONAS,
  type ActorRoleKey,
  type CapabilityCode,
  type PreviewPersonaId,
} from '../shared/security/rbac';
import { type Problem, type User, type Workspace, type WorkspaceMembership } from '../shared/types/contracts';
import { ToastProvider } from '../shared/ui/Surfaces';
import { AppContext, type AppContextValue } from './appContext';

function deriveActorRolesFromMembership(membership: WorkspaceMembership): ActorRoleKey[] {
  const roles = new Set<ActorRoleKey>(['user']);
  const caps = new Set(membership.capabilities);
  if (
    caps.has('task.read') ||
    caps.has('run.read') ||
    caps.has('data.read') ||
    caps.has('workflow.read') ||
    caps.has('roi.read')
  ) {
    roles.add('read');
  }
  if (caps.has('task.write') || caps.has('run.start') || caps.has('run.control')) {
    roles.add('operator');
  }
  if (caps.has('workflow.write') || caps.has('workflow.publish') || caps.has('recording.manage')) {
    roles.add('editor');
  }
  if (caps.has('approval.read') || caps.has('approval.decide')) {
    roles.add('approver');
  }
  if (caps.has('workspace.manage') || caps.has('members.manage') || caps.has('policy.manage')) {
    roles.add('admin');
  }
  if (caps.has('audit.read')) {
    roles.add('auditor');
  }
  return Array.from(roles);
}

function computeInitials(name: string | null | undefined): string {
  if (!name) return 'ZO';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ZO';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => {
          if (isApiError(error) && [400, 401, 403, 404, 409, 422].includes(error.status)) {
            return false;
          }
          return failureCount < 1;
        },
        refetchOnWindowFocus: false,
        staleTime: 15_000,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

interface AppProviderProps {
  children: React.ReactNode;
  initialMode?: ApiMode;
  initialBundle?: ApiAdapterBundle;
}

export const AppProvider: React.FC<AppProviderProps> = ({
  children,
  initialMode,
  initialBundle,
}) => {
  const [queryClient] = useState<QueryClient>(() => createAppQueryClient());
  const [bundle, setBundle] = useState<ApiAdapterBundle>(
    () => initialBundle ?? createApiAdapterBundle(initialMode ?? resolveInitialApiMode()),
  );

  const [authStatus, setAuthStatus] = useState<'loading' | 'authenticated' | 'unauthenticated'>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [lastAuthProblem, setLastAuthProblem] = useState<Problem | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [serverMembership, setServerMembership] = useState<WorkspaceMembership | null>(null);

  // Preview-only states (ignored when bundle.mode === 'http')
  const [previewPersona, setPreviewPersonaState] = useState<PreviewPersonaId>(
    () => bundle.apiClient.getPreviewState?.().persona ?? 'owner_operator',
  );
  const [previewScenario, setPreviewScenarioState] = useState<PreviewScenarioId>(
    () => bundle.apiClient.getPreviewState?.().scenario ?? 'normal',
  );

  const productionHttpLocked = isProductionApiMode();
  const isPreviewMode = !productionHttpLocked && bundle.mode === 'fixture';
  // Allow toggling to HTTP mode ONLY in dev/test when not locked to production HTTP mode.
  const canTogglePreviewMode =
    !productionHttpLocked && Boolean(import.meta.env.DEV || import.meta.env.MODE === 'test');

  const bundleRef = useRef(bundle);
  useEffect(() => {
    bundleRef.current = bundle;
  }, [bundle]);

  const purgeWorkspaceState = useCallback(async () => {
    bundleRef.current.eventStream.closeAll();
    await queryClient.cancelQueries();
    queryClient.clear();
  }, [queryClient]);

  const loadHttpSession = useCallback(async (activeBundle: ApiAdapterBundle) => {
    try {
      const session = await activeBundle.apiClient.getAuthSession();
      return {
        user: session.user,
        workspaces: session.workspaces,
        expiresAt: session.expires_at,
      };
    } catch (err) {
      // Fallback for v1.0 servers that do not yet expose GET /api/v1/auth/session
      if (isApiError(err) && (err.status === 404 || err.status === 405)) {
        const me = await activeBundle.apiClient.getMe();
        const wsPage = await activeBundle.apiClient.listWorkspaces({ limit: 50 });
        return {
          user: me,
          workspaces: wsPage.items,
          expiresAt: null,
        };
      }
      throw err;
    }
  }, []);

  const bootstrapSession = useCallback(
    async (activeBundle: ApiAdapterBundle) => {
      setAuthStatus('loading');
      setLastAuthProblem(null);
      try {
        let nextUser: User;
        let nextWorkspaces: Workspace[];
        let nextExpiresAt: string | null = null;

        if (activeBundle.mode === 'http') {
          const restored = await loadHttpSession(activeBundle);
          nextUser = restored.user;
          nextWorkspaces = restored.workspaces;
          nextExpiresAt = restored.expiresAt;
        } else {
          const me = await activeBundle.apiClient.getMe();
          const wsPage = await activeBundle.apiClient.listWorkspaces({ limit: 50 });
          nextUser = me;
          nextWorkspaces = wsPage.items;
        }

        const firstActive = nextWorkspaces.find((w) => w.status === 'active') ?? nextWorkspaces[0] ?? null;
        let nextMembership: WorkspaceMembership | null = null;
        if (activeBundle.mode === 'http' && firstActive) {
          try {
            nextMembership = await activeBundle.apiClient.getWorkspaceMembership(firstActive.id);
          } catch {
            nextMembership = null;
          }
        }

        setUser(nextUser);
        setSessionExpiresAt(nextExpiresAt);
        setWorkspaces(nextWorkspaces);
        setActiveWorkspaceId(firstActive?.id ?? null);
        setServerMembership(nextMembership);
        setAuthStatus('authenticated');
      } catch (err) {
        setUser(null);
        setSessionExpiresAt(null);
        setWorkspaces([]);
        setActiveWorkspaceId(null);
        setServerMembership(null);
        setAuthStatus('unauthenticated');
        if (isApiError(err) && !(activeBundle.mode === 'http' && err.status === 401 && err.problem.code === 'SESSION_EXPIRED')) {
          setLastAuthProblem(err.problem);
        }
      }
    },
    [loadHttpSession],
  );

  // Register 401 unauthorized lifecycle handler on HTTP client to cleanly purge state and redirect to sign-in.
  useEffect(() => {
    if (bundle.mode !== 'http' || !bundle.apiClient.setOnUnauthorized) return;
    bundle.apiClient.setOnUnauthorized((problem) => {
      void purgeWorkspaceState();
      setUser(null);
      setSessionExpiresAt(null);
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setServerMembership(null);
      setLastAuthProblem(problem);
      setAuthStatus('unauthenticated');
    });
    return () => {
      bundle.apiClient.setOnUnauthorized?.(null);
    };
  }, [bundle, purgeWorkspaceState]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let nextUser: User;
        let nextWorkspaces: Workspace[];
        let nextExpiresAt: string | null = null;

        if (bundle.mode === 'http') {
          const restored = await loadHttpSession(bundle);
          nextUser = restored.user;
          nextWorkspaces = restored.workspaces;
          nextExpiresAt = restored.expiresAt;
        } else {
          const me = await bundle.apiClient.getMe();
          const wsPage = await bundle.apiClient.listWorkspaces({ limit: 50 });
          nextUser = me;
          nextWorkspaces = wsPage.items;
        }

        const firstActive = nextWorkspaces.find((w) => w.status === 'active') ?? nextWorkspaces[0] ?? null;
        let nextMembership: WorkspaceMembership | null = null;
        if (bundle.mode === 'http' && firstActive) {
          try {
            nextMembership = await bundle.apiClient.getWorkspaceMembership(firstActive.id);
          } catch {
            nextMembership = null;
          }
        }

        if (cancelled) return;
        setUser(nextUser);
        setSessionExpiresAt(nextExpiresAt);
        setWorkspaces(nextWorkspaces);
        setActiveWorkspaceId(firstActive?.id ?? null);
        setServerMembership(nextMembership);
        setLastAuthProblem(null);
        setAuthStatus('authenticated');
      } catch (err) {
        if (cancelled) return;
        setUser(null);
        setSessionExpiresAt(null);
        setWorkspaces([]);
        setActiveWorkspaceId(null);
        setServerMembership(null);
        setAuthStatus('unauthenticated');
        const problem = isApiError(err) ? err.problem : null;
        // A first visit can have no session cookie. Keep the sign-in screen clear.
        setLastAuthProblem(bundle.mode === 'http' && problem?.status === 401 && problem.code === 'SESSION_EXPIRED'
          ? null
          : problem);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bundle, loadHttpSession]);

  const signIn = useCallback(
    async (payload: LoginPayload) => {
      setLastAuthProblem(null);
      await purgeWorkspaceState();
      const session = await bundleRef.current.apiClient.login(payload);
      const firstActive = session.workspaces.find((w) => w.status === 'active') ?? session.workspaces[0] ?? null;
      let nextMembership: WorkspaceMembership | null = null;
      if (bundleRef.current.mode === 'http' && firstActive) {
        try {
          nextMembership = await bundleRef.current.apiClient.getWorkspaceMembership(firstActive.id);
        } catch {
          nextMembership = null;
        }
      }
      setUser(session.user);
      setSessionExpiresAt(session.expires_at);
      setWorkspaces(session.workspaces);
      setActiveWorkspaceId(firstActive?.id ?? null);
      setServerMembership(nextMembership);
      if (bundleRef.current.mode === 'fixture' && bundleRef.current.apiClient.getPreviewState) {
        const state = bundleRef.current.apiClient.getPreviewState();
        setPreviewPersonaState(state.persona);
      }
      setAuthStatus('authenticated');
    },
    [purgeWorkspaceState],
  );

  const signOut = useCallback(async () => {
    try {
      await bundleRef.current.apiClient.logout();
    } catch {
      // Clear local session state even if server returns 401/503
    } finally {
      await purgeWorkspaceState();
      setUser(null);
      setSessionExpiresAt(null);
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setServerMembership(null);
      setAuthStatus('unauthenticated');
    }
  }, [purgeWorkspaceState]);

  const refreshSession = useCallback(async () => {
    await bootstrapSession(bundleRef.current);
  }, [bootstrapSession]);

  const refreshWorkspaces = useCallback(async (): Promise<Workspace[]> => {
    const page = await bundleRef.current.apiClient.listWorkspaces({ limit: 50 });
    setWorkspaces(page.items);
    return page.items;
  }, []);

  const selectWorkspace = useCallback(
    async (workspaceId: string) => {
      // Verify access against the authoritative adapter BEFORE switching active tenant context.
      const verified = await bundleRef.current.apiClient.getWorkspace(workspaceId);
      let nextMembership: WorkspaceMembership | null = null;
      if (bundleRef.current.mode === 'http') {
        try {
          nextMembership = await bundleRef.current.apiClient.getWorkspaceMembership(verified.id);
        } catch {
          nextMembership = null;
        }
      }
      await purgeWorkspaceState();
      setWorkspaces((prev) => {
        const exists = prev.some((w) => w.id === verified.id);
        return exists ? prev.map((w) => (w.id === verified.id ? verified : w)) : [verified, ...prev];
      });
      setActiveWorkspaceId(verified.id);
      setServerMembership(nextMembership);
    },
    [purgeWorkspaceState],
  );

  const switchApiMode = useCallback(
    async (nextMode: ApiMode) => {
      if (productionHttpLocked && nextMode === 'fixture') {
        return;
      }
      await purgeWorkspaceState();
      const nextBundle = createApiAdapterBundle(nextMode);
      if (nextBundle.mode === 'fixture') {
        setPreviewPersonaState('owner_operator');
        setPreviewScenarioState('normal');
      }
      setBundle(nextBundle);
    },
    [productionHttpLocked, purgeWorkspaceState],
  );

  const setPreviewPersona = useCallback(
    (persona: PreviewPersonaId) => {
      if (bundleRef.current.mode !== 'fixture') return;
      bundleRef.current.apiClient.setPreviewPersona?.(persona);
      setPreviewPersonaState(persona);
      const profile = PREVIEW_PERSONAS[persona];
      setUser((prev) =>
        prev
          ? {
              ...prev,
              name: profile.name,
              email: profile.email,
            }
          : prev,
      );
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const setPreviewScenario = useCallback(
    (scenario: PreviewScenarioId) => {
      if (bundleRef.current.mode !== 'fixture') return;
      bundleRef.current.apiClient.setPreviewScenario?.(scenario);
      setPreviewScenarioState(scenario);
      if (scenario === 'session_expired') {
        setLastAuthProblem({
          type: 'https://z-operator.invalid/problems/session-expired',
          title: 'Session expired',
          status: 401,
          detail: 'Simulated session expiry. Sign in again or reset preview scenario to Normal.',
          instance: '/api/v1/auth/me',
          code: 'SESSION_EXPIRED',
          correlation_id: '00000000-0000-4000-8000-000000000401',
        });
      } else {
        setLastAuthProblem(null);
      }
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId],
  );

  // Derive RBAC roles/capabilities strictly from preview persona in fixture mode,
  // or backend-authoritative GET /workspaces/{id}/me projection in HTTP mode.
  const rbac = useMemo(() => {
    if (isPreviewMode) {
      const profile = PREVIEW_PERSONAS[previewPersona];
      return {
        roles: profile.roles as ActorRoleKey[],
        capabilities: profile.capabilities,
        roleSummary: profile.roleSummary,
        initials: profile.initials,
      };
    }
    if (authStatus === 'authenticated') {
      if (serverMembership && serverMembership.status === 'active') {
        return {
          roles: deriveActorRolesFromMembership(serverMembership),
          capabilities: serverMembership.capabilities as CapabilityCode[],
          roleSummary:
            serverMembership.roles.map((r) => r.label).join(' · ') || 'Authenticated member',
          initials: computeInitials(user?.name),
        };
      }
      // Conservative least-privilege fallback if membership projection is unavailable
      return {
        roles: ['user'] as ActorRoleKey[],
        capabilities: [] as CapabilityCode[],
        roleSummary: 'Authenticated member',
        initials: computeInitials(user?.name),
      };
    }
    return {
      roles: ['public'] as ActorRoleKey[],
      capabilities: [] as CapabilityCode[],
      roleSummary: 'Signed out',
      initials: 'ZO',
    };
  }, [isPreviewMode, previewPersona, authStatus, serverMembership, user?.name]);

  const value = useMemo<AppContextValue>(
    () => ({
      apiMode: bundle.mode,
      isPreviewMode,
      canTogglePreviewMode,
      apiClient: bundle.apiClient,
      eventStream: bundle.eventStream,
      queryClient,
      switchApiMode,
      authStatus,
      user,
      sessionExpiresAt,
      lastAuthProblem,
      signIn,
      signOut,
      refreshSession,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      selectWorkspace,
      refreshWorkspaces,
      roles: rbac.roles,
      capabilities: rbac.capabilities,
      roleSummary: rbac.roleSummary,
      userInitials: rbac.initials,
      previewPersona,
      previewScenario,
      setPreviewPersona,
      setPreviewScenario,
    }),
    [
      bundle,
      isPreviewMode,
      canTogglePreviewMode,
      queryClient,
      switchApiMode,
      authStatus,
      user,
      sessionExpiresAt,
      lastAuthProblem,
      signIn,
      signOut,
      refreshSession,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      selectWorkspace,
      refreshWorkspaces,
      rbac,
      previewPersona,
      previewScenario,
      setPreviewPersona,
      setPreviewScenario,
    ],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AppContext.Provider value={value}>{children}</AppContext.Provider>
      </ToastProvider>
    </QueryClientProvider>
  );
};
