import { createContext, useContext } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type {
  ApiClient,
  ApiMode,
  LoginPayload,
  PreviewScenarioId,
} from '../shared/api/client';
import type { EventStreamClient } from '../shared/events/eventStream';
import type {
  ActorRoleKey,
  CapabilityCode,
  PreviewPersonaId,
} from '../shared/security/rbac';
import type { Problem, User, Workspace } from '../shared/types/contracts';

export interface AppContextValue {
  // Adapter & strict mode separation
  apiMode: ApiMode;
  isPreviewMode: boolean;
  canTogglePreviewMode: boolean;
  apiClient: ApiClient;
  eventStream: EventStreamClient;
  queryClient: QueryClient;
  switchApiMode: (nextMode: ApiMode) => Promise<void>;

  // Auth & session
  authStatus: 'loading' | 'authenticated' | 'unauthenticated';
  user: User | null;
  sessionExpiresAt: string | null;
  lastAuthProblem: Problem | null;
  clearLastAuthProblem: () => void;
  signIn: (payload: LoginPayload) => Promise<{ defaultLandingPath: string }>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
  renewSession: () => Promise<void>;
  cancelBootstrapToSignIn: () => void;

  // Workspace context & isolation
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  activeWorkspace: Workspace | null;
  selectWorkspace: (workspaceId: string) => Promise<void>;
  refreshWorkspaces: () => Promise<Workspace[]>;
  refreshWorkspaceMembership: () => Promise<void>;

  // Effective RBAC context (preview persona in fixture mode; conservative baseline in HTTP mode until backend claims load)
  roles: ActorRoleKey[];
  capabilities: CapabilityCode[];
  roleSummary: string;
  userInitials: string;

  // Dev preview-only controls (never active when apiMode === 'http')
  previewPersona: PreviewPersonaId;
  previewScenario: PreviewScenarioId;
  setPreviewPersona: (persona: PreviewPersonaId) => void;
  setPreviewScenario: (scenario: PreviewScenarioId) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider');
  }
  return ctx;
}
