import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createHttpAdapterBundle,
  isProductionApiMode,
  loadApiAdapterBundle,
  resolveInitialApiMode,
  type ApiAdapterBundle,
} from '../shared/api/adapterFactory';
import {
  isApiError,
  type ApiMode,
  type LoginPayload,
  type PreviewScenarioId,
} from '../shared/api/client';
import {
  PREVIEW_PERSONAS,
  resolveDefaultLandingPath,
  type ActorRoleKey,
  type CapabilityCode,
  type PreviewPersonaId,
} from '../shared/security/rbac';
import { type Problem, type User, type Workspace, type WorkspaceMembership } from '../shared/types/contracts';
import { ToastProvider } from '../shared/ui/Surfaces';
import { AppContext, type AppContextValue } from './appContext';

const AUTH_BROADCAST_CHANNEL = 'z-operator-auth-lifecycle';

function deriveActorRolesFromMembership(membership: WorkspaceMembership): ActorRoleKey[] {
  const roles = new Set<ActorRoleKey>(['user']);
  const caps = new Set(membership.capabilities);
  if (
    caps.has('task.read') ||
    caps.has('run.read') ||
    caps.has('data.read') ||
    caps.has('roi.read')
  ) {
    roles.add('read');
  }
  if (caps.has('task.write') || caps.has('run.start') || caps.has('run.control')) {
    roles.add('operator');
  }
  if (caps.has('workflow.read')) roles.add('workflow_reader');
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
          if (isApiError(error) && [400, 401, 403, 404, 409, 422, 499].includes(error.status)) {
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
  const requestedInitialMode = isProductionApiMode() ? 'http' : (initialMode ?? resolveInitialApiMode());

  const [bundle, setBundle] = useState<ApiAdapterBundle | null>(() => {
    if (initialBundle) return initialBundle;
    if (requestedInitialMode === 'http') return createHttpAdapterBundle();
    return null;
  });

  const [authStatus, setAuthStatus] = useState<'loading' | 'authenticated' | 'unauthenticated'>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [lastAuthProblem, setLastAuthProblem] = useState<Problem | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [serverMembership, setServerMembership] = useState<WorkspaceMembership | null>(null);

  // Preview-only states (ignored when bundle.mode === 'http')
  const [previewPersona, setPreviewPersonaState] = useState<PreviewPersonaId>(
    () => initialBundle?.apiClient.getPreviewState?.().persona ?? 'owner_operator',
  );
  const [previewScenario, setPreviewScenarioState] = useState<PreviewScenarioId>(
    () => initialBundle?.apiClient.getPreviewState?.().scenario ?? 'normal',
  );

  // Lazily load fixture bundle ONLY when dev preview mode is active and no initialBundle was supplied.
  useEffect(() => {
    if (bundle !== null) return;
    let cancelled = false;
    void loadApiAdapterBundle(requestedInitialMode).then((loaded) => {
      if (cancelled) return;
      const previewState = loaded.apiClient.getPreviewState?.();
      if (previewState) {
        setPreviewPersonaState(previewState.persona);
        setPreviewScenarioState(previewState.scenario);
      }
      setBundle(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [bundle, requestedInitialMode]);

  const productionHttpLocked = isProductionApiMode();
  const effectiveMode: ApiMode = bundle?.mode ?? requestedInitialMode;
  const isPreviewMode = !productionHttpLocked && effectiveMode === 'fixture';
  const canTogglePreviewMode =
    !productionHttpLocked && Boolean(import.meta.env.DEV || import.meta.env.MODE === 'test');

  const bundleRef = useRef<ApiAdapterBundle | null>(bundle);
  useEffect(() => {
    bundleRef.current = bundle;
  }, [bundle]);

  const activeWorkspaceIdRef = useRef<string | null>(activeWorkspaceId);
  useEffect(() => {
    activeWorkspaceIdRef.current = activeWorkspaceId;
    if (bundle?.mode !== 'http') return;
    try {
      if (authStatus === 'authenticated' && activeWorkspaceId) {
        if (user) {
          // Preference only. Restore only after checking the authenticated membership list.
          const key = 'zo.workspace.' + user.id;
          sessionStorage.setItem(key, activeWorkspaceId);
          localStorage.setItem(key, activeWorkspaceId);
        }
      } else if (authStatus === 'unauthenticated') {
        if (user) sessionStorage.removeItem('zo.workspace.' + user.id);
      }
    } catch {
      // Storage can be disabled. Membership is always checked on the server.
    }
  }, [activeWorkspaceId, authStatus, bundle, user]);

  const bootstrapAbortRef = useRef<AbortController | null>(null);
  const bootstrapSeqRef = useRef(0);
  const authChannelRef = useRef<BroadcastChannel | null>(null);

  const purgeWorkspaceState = useCallback(async () => {
    bundleRef.current?.eventStream.closeAll();
    await queryClient.cancelQueries();
    queryClient.clear();
  }, [queryClient]);

  const clearLocalSessionState = useCallback(
    async (problem: Problem | null = null) => {
      bootstrapAbortRef.current?.abort();
      bootstrapAbortRef.current = null;
      bundleRef.current?.apiClient.setCsrfToken?.(null);
      await purgeWorkspaceState();
      setUser(null);
      setSessionExpiresAt(null);
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setServerMembership(null);
      setLastAuthProblem(problem);
      setAuthStatus('unauthenticated');
    },
    [purgeWorkspaceState],
  );

  // Tabs share an HTTP session cookie. Never leave the previous account's UI
  // active after a different tab replaces the session.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      authChannelRef.current = channel;
      channel.onmessage = (ev: MessageEvent) => {
        const data = ev.data as { type?: string } | null;
        if (data?.type === 'signed_in' && bundleRef.current?.mode === 'http' && authStatus === 'authenticated') {
          void clearLocalSessionState({
            type: 'urn:z-operator:session-replaced', status: 401, code: 'SESSION_EXPIRED',
            title: 'Sign-in changed in another tab',
            detail: 'Continue in the other tab. Use separate browser profiles for different accounts.',
            instance: '/auth/login', correlation_id: crypto.randomUUID(),
          });
        } else if (data?.type === 'signed_out') {
          void clearLocalSessionState(null);
        }
      };
    } catch {
      authChannelRef.current = null;
    }
    return () => {
      authChannelRef.current = null;
      channel?.close();
    };
  }, [authStatus, clearLocalSessionState]);

  const loadHttpSession = useCallback(
    async (activeBundle: ApiAdapterBundle, signal?: AbortSignal) => {
      try {
        const session = await activeBundle.apiClient.getAuthSession({ signal });
        return {
          user: session.user,
          workspaces: session.workspaces,
          expiresAt: session.expires_at,
        };
      } catch (err) {
        // Fallback for v1.0 servers that do not yet expose GET /api/v1/auth/session
        if (isApiError(err) && (err.status === 404 || err.status === 405)) {
          const [me, wsPage] = await Promise.all([
            activeBundle.apiClient.getMe({ signal }),
            activeBundle.apiClient.listWorkspaces({ limit: 50 }, { signal }),
          ]);
          return {
            user: me,
            workspaces: wsPage.items,
            expiresAt: null,
          };
        }
        throw err;
      }
    },
    [],
  );

  const [bootstrapTrigger, setBootstrapTrigger] = useState(0);

  // Register 401 unauthorized & 403 membership-revocation lifecycle handlers on HTTP client.
  useEffect(() => {
    if (!bundle || bundle.mode !== 'http') return;
    bundle.apiClient.setOnUnauthorized?.((problem) => {
      void clearLocalSessionState(problem);
    });
    bundle.apiClient.setOnWorkspaceAccessRevoked?.((revokedWsId, problem) => {
      setWorkspaces((prev) =>
        prev.map((w) => (w.id === revokedWsId ? { ...w, status: 'revoked' } : w)),
      );
      if (activeWorkspaceIdRef.current === revokedWsId) {
        void purgeWorkspaceState();
        setServerMembership(null);
        setActiveWorkspaceId(null);
        setLastAuthProblem(problem);
      }
    });
    return () => {
      bundle.apiClient.setOnUnauthorized?.(null);
      bundle.apiClient.setOnWorkspaceAccessRevoked?.(null);
    };
  }, [bundle, clearLocalSessionState, purgeWorkspaceState]);

  useEffect(() => {
    if (!bundle) return;
    bootstrapAbortRef.current?.abort();
    const controller = new AbortController();
    bootstrapAbortRef.current = controller;
    const seq = ++bootstrapSeqRef.current;

    (async () => {
      try {
        let nextUser: User;
        let nextWorkspaces: Workspace[];
        let nextExpiresAt: string | null = null;

        if (bundle.mode === 'http') {
          const restored = await loadHttpSession(bundle, controller.signal);
          nextUser = restored.user;
          nextWorkspaces = restored.workspaces;
          nextExpiresAt = restored.expiresAt;
        } else {
          const [me, wsPage] = await Promise.all([
            bundle.apiClient.getMe({ signal: controller.signal }),
            bundle.apiClient.listWorkspaces({ limit: 50 }, { signal: controller.signal }),
          ]);
          nextUser = me;
          nextWorkspaces = wsPage.items;
        }

        if (controller.signal.aborted || seq !== bootstrapSeqRef.current) return;

        let currentActiveId = activeWorkspaceIdRef.current;
        if (!currentActiveId && bundle.mode === 'http') {
          try {
            const key = 'zo.workspace.' + nextUser.id;
            currentActiveId = sessionStorage.getItem(key) ?? localStorage.getItem(key);
          } catch {
            // Use the first accessible workspace when tab storage is unavailable.
          }
        }
        const retainedActive =
          currentActiveId != null
            ? nextWorkspaces.find((w) => w.id === currentActiveId && w.status === 'active')
            : undefined;
        const firstActive =
          retainedActive ?? nextWorkspaces.find((w) => w.status === 'active') ?? nextWorkspaces[0] ?? null;

        let nextMembership: WorkspaceMembership | null = null;
        if (bundle.mode === 'http' && firstActive) {
          try {
            nextMembership = await bundle.apiClient.getWorkspaceMembership(firstActive.id, {
              signal: controller.signal,
            });
          } catch {
            nextMembership = null;
          }
        }

        if (controller.signal.aborted || seq !== bootstrapSeqRef.current) return;

        setUser(nextUser);
        setSessionExpiresAt(nextExpiresAt);
        setWorkspaces(nextWorkspaces);
        setActiveWorkspaceId(firstActive?.id ?? null);
        setServerMembership(nextMembership);
        setLastAuthProblem(null);
        setAuthStatus('authenticated');
      } catch (err) {
        if (controller.signal.aborted || seq !== bootstrapSeqRef.current) return;
        setUser(null);
        setSessionExpiresAt(null);
        setWorkspaces([]);
        setActiveWorkspaceId(null);
        setServerMembership(null);
        setAuthStatus('unauthenticated');
        const problem = isApiError(err) ? err.problem : null;
        setLastAuthProblem(
          bundle.mode === 'http' && problem?.status === 401 && problem.code === 'SESSION_EXPIRED'
            ? null
            : problem,
        );
      } finally {
        if (bootstrapAbortRef.current === controller) {
          bootstrapAbortRef.current = null;
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [bundle, bootstrapTrigger, loadHttpSession]);

  const clearLastAuthProblem = useCallback(() => {
    setLastAuthProblem(null);
  }, []);

  const cancelBootstrapToSignIn = useCallback(() => {
    bootstrapSeqRef.current += 1;
    bootstrapAbortRef.current?.abort();
    bootstrapAbortRef.current = null;
    setUser(null);
    setSessionExpiresAt(null);
    setWorkspaces([]);
    setActiveWorkspaceId(null);
    setServerMembership(null);
    setAuthStatus('unauthenticated');
  }, []);

  const signIn = useCallback(
    async (payload: LoginPayload): Promise<{ defaultLandingPath: string }> => {
      const currentBundle = bundleRef.current;
      if (!currentBundle) {
        throw new Error('API adapter is still initializing.');
      }
      bootstrapSeqRef.current += 1;
      bootstrapAbortRef.current?.abort();
      bootstrapAbortRef.current = null;

      setLastAuthProblem(null);
      await purgeWorkspaceState();
      const session = await currentBundle.apiClient.login(payload);
      if (currentBundle.mode === 'http') {
        try {
          authChannelRef.current?.postMessage({ type: 'signed_in' });
        } catch {
          // Broadcast may be unavailable in restricted browser contexts.
        }
      }
      let preferred: string | null = null;
      if (currentBundle.mode === 'http') {
        try {
          preferred = localStorage.getItem('zo.workspace.' + session.user.id);
        } catch {
          // Storage is optional.
        }
      }
      const firstActive = session.workspaces.find((w) => w.id === preferred && w.status === 'active')
        ?? session.workspaces.find((w) => w.status === 'active') ?? null;
      let nextMembership: WorkspaceMembership | null = null;
      if (currentBundle.mode === 'http' && firstActive) {
        try {
          nextMembership = await currentBundle.apiClient.getWorkspaceMembership(firstActive.id);
        } catch {
          nextMembership = null;
        }
      }
      setUser(session.user);
      setSessionExpiresAt(session.expires_at);
      setWorkspaces(session.workspaces);
      setActiveWorkspaceId(firstActive?.id ?? null);
      setServerMembership(nextMembership);

      let nextPersona = previewPersona;
      if (currentBundle.mode === 'fixture' && currentBundle.apiClient.getPreviewState) {
        const state = currentBundle.apiClient.getPreviewState();
        nextPersona = state.persona;
        setPreviewPersonaState(state.persona);
      }
      setAuthStatus('authenticated');

      const previewActive = !productionHttpLocked && currentBundle.mode === 'fixture';
      const effectiveRoles: ActorRoleKey[] = previewActive
        ? (PREVIEW_PERSONAS[nextPersona].roles as ActorRoleKey[])
        : nextMembership && nextMembership.status === 'active'
          ? deriveActorRolesFromMembership(nextMembership)
          : ['user'];

      return {
        defaultLandingPath: resolveDefaultLandingPath(
          effectiveRoles,
          firstActive?.id ?? null,
          previewActive,
        ),
      };
    },
    [previewPersona, productionHttpLocked, purgeWorkspaceState],
  );

  const signOut = useCallback(async () => {
    bootstrapSeqRef.current += 1;
    bootstrapAbortRef.current?.abort();
    bootstrapAbortRef.current = null;
    try {
      await bundleRef.current?.apiClient.logout();
    } catch {
      // Clear local session state even if server returns 401/503
    } finally {
      await clearLocalSessionState(null);
      try {
        authChannelRef.current?.postMessage({ type: 'signed_out' });
      } catch {
        // Ignore cross-tab post errors
      }
    }
  }, [clearLocalSessionState]);

  const refreshSession = useCallback(async () => {
    if (!bundleRef.current) return;
    setAuthStatus('loading');
    setLastAuthProblem(null);
    setBootstrapTrigger((t) => t + 1);
  }, []);

  const renewSession = useCallback(async () => {
    if (!bundleRef.current) return;
    const renewed = await bundleRef.current.apiClient.renewSession();
    setUser(renewed.user);
    setSessionExpiresAt(renewed.expires_at);
    setWorkspaces(renewed.workspaces);
    const currentId = activeWorkspaceIdRef.current;
    if (currentId && !renewed.workspaces.some((w) => w.id === currentId && w.status === 'active')) {
      const fallback = renewed.workspaces.find((w) => w.status === 'active') ?? null;
      setActiveWorkspaceId(fallback?.id ?? null);
      if (!fallback) {
        setServerMembership(null);
      }
    }
  }, []);

  const refreshWorkspaces = useCallback(async (): Promise<Workspace[]> => {
    if (!bundleRef.current) return [];
    const page = await bundleRef.current.apiClient.listWorkspaces({ limit: 50 });
    setWorkspaces(page.items);
    return page.items;
  }, []);

  const refreshWorkspaceMembership = useCallback(async (): Promise<void> => {
    const currentBundle = bundleRef.current;
    const wsId = activeWorkspaceIdRef.current;
    if (!currentBundle || currentBundle.mode !== 'http' || !wsId) return;
    try {
      const nextMembership = await currentBundle.apiClient.getWorkspaceMembership(wsId);
      setServerMembership(nextMembership);
    } catch (err) {
      if (isApiError(err) && (err.status === 403 || err.status === 404)) {
        setServerMembership(null);
      }
    }
  }, []);

  const selectWorkspace = useCallback(
    async (workspaceId: string) => {
      const currentBundle = bundleRef.current;
      if (!currentBundle) return;
      // Verify access against the authoritative adapter BEFORE switching active tenant context.
      const verified = await currentBundle.apiClient.getWorkspace(workspaceId);
      let nextMembership: WorkspaceMembership | null = null;
      if (currentBundle.mode === 'http') {
        try {
          nextMembership = await currentBundle.apiClient.getWorkspaceMembership(verified.id);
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
      setLastAuthProblem(null);
    },
    [purgeWorkspaceState],
  );

  const switchApiMode = useCallback(
    async (nextMode: ApiMode) => {
      if (productionHttpLocked && nextMode === 'fixture') {
        return;
      }
      bootstrapSeqRef.current += 1;
      bootstrapAbortRef.current?.abort();
      await purgeWorkspaceState();
      setAuthStatus('loading');
      const nextBundle =
        nextMode === 'http' ? createHttpAdapterBundle() : await loadApiAdapterBundle('fixture');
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
      if (bundleRef.current?.mode !== 'fixture') return;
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
      if (bundleRef.current?.mode !== 'fixture') return;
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

  // Fallback HTTP adapter stub ONLY while lazy dev-preview fixture chunk loads (<10ms in dev)
  const fallbackBundle = useMemo<ApiAdapterBundle>(
    () => bundle ?? createHttpAdapterBundle(),
    [bundle],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      apiMode: effectiveMode,
      isPreviewMode,
      canTogglePreviewMode,
      apiClient: fallbackBundle.apiClient,
      eventStream: fallbackBundle.eventStream,
      queryClient,
      switchApiMode,
      authStatus: bundle ? authStatus : 'loading',
      user,
      sessionExpiresAt,
      lastAuthProblem,
      clearLastAuthProblem,
      signIn,
      signOut,
      refreshSession,
      renewSession,
      cancelBootstrapToSignIn,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      selectWorkspace,
      refreshWorkspaces,
      refreshWorkspaceMembership,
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
      effectiveMode,
      isPreviewMode,
      canTogglePreviewMode,
      fallbackBundle,
      bundle,
      queryClient,
      switchApiMode,
      authStatus,
      user,
      sessionExpiresAt,
      lastAuthProblem,
      clearLastAuthProblem,
      signIn,
      signOut,
      refreshSession,
      renewSession,
      cancelBootstrapToSignIn,
      workspaces,
      activeWorkspaceId,
      activeWorkspace,
      selectWorkspace,
      refreshWorkspaces,
      refreshWorkspaceMembership,
      rbac,
      previewPersona,
      previewScenario,
      setPreviewPersona,
      setPreviewScenario,
    ],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider accountId={user?.id}>
        <AppContext.Provider value={value}>{children}</AppContext.Provider>
      </ToastProvider>
    </QueryClientProvider>
  );
};
