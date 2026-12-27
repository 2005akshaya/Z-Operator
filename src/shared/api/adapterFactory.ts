import type { ApiClient, ApiMode } from './client';
import { HttpApiClient } from './httpClient';
import {
  FixtureEventStream,
  HttpWebSocketEventStream,
  type EventStreamClient,
} from '../events/eventStream';

export interface ApiAdapterBundle {
  mode: ApiMode;
  apiClient: ApiClient;
  eventStream: EventStreamClient;
  apiBaseUrl: string;
}

/**
 * Derives a WebSocket base URL (ws:// or wss://) from an optional HTTP API base URL
 * or the current window origin.
 */
export function resolveWsBaseUrl(apiBaseUrl = ''): string {
  const trimmed = apiBaseUrl.trim().replace(/\/+$/, '');
  if (trimmed) {
    if (trimmed.startsWith('https://')) {
      return `wss://${trimmed.slice('https://'.length)}`;
    }
    if (trimmed.startsWith('http://')) {
      return `ws://${trimmed.slice('http://'.length)}`;
    }
  }
  const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
  return `${protocol}//${host}`;
}

/**
 * Returns true when the app is running in production HTTP API mode.
 * - Explicit VITE_API_MODE=http always locks to HTTP mode.
 * - Production builds (import.meta.env.PROD) default to HTTP mode unless
 *   explicitly opted into VITE_API_MODE=fixture for a design preview build.
 * - In production HTTP mode, development preview controls and fixture switching are disabled.
 */
export function isProductionApiMode(): boolean {
  const explicitMode = (import.meta.env.VITE_API_MODE as string | undefined)?.trim().toLowerCase();
  if (explicitMode === 'http') {
    return true;
  }
  if (import.meta.env.PROD && explicitMode !== 'fixture') {
    return true;
  }
  return false;
}

/**
 * Strictly separates synthetic FixtureApiClient (development preview mode) from
 * HttpApiClient (real Phase 3 FastAPI backend). Never falls back silently.
 */
export function resolveInitialApiMode(): ApiMode {
  if (isProductionApiMode()) {
    return 'http';
  }
  return 'fixture';
}

/**
 * Synchronous HTTP adapter constructor — zero dependency on synthetic fixture bundles.
 */
export function createHttpAdapterBundle(): ApiAdapterBundle {
  const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
  const apiClient = new HttpApiClient(apiBaseUrl);
  const eventStream = new HttpWebSocketEventStream(apiClient, resolveWsBaseUrl(apiBaseUrl));
  return {
    mode: 'http',
    apiClient,
    eventStream,
    apiBaseUrl,
  };
}

/**
 * Lazily loads the synthetic FixtureApiClient chunk only when development preview mode is active,
 * keeping production HTTP startup free of the ~240 kB fixture payload.
 */
export async function loadApiAdapterBundle(mode: ApiMode = resolveInitialApiMode()): Promise<ApiAdapterBundle> {
  const effectiveMode: ApiMode = isProductionApiMode() ? 'http' : mode;
  if (effectiveMode === 'http') {
    return createHttpAdapterBundle();
  }
  const { FixtureApiClient } = await import('./fixtureClient');
  const apiClient = new FixtureApiClient({ latencyMs: 110, initialAuthenticated: true });
  const eventStream = new FixtureEventStream();
  return {
    mode: 'fixture',
    apiClient,
    eventStream,
    apiBaseUrl: '',
  };
}
