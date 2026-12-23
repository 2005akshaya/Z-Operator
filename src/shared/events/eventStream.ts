import {
  compareRevision,
  generateIdempotencyKey,
  nextSeq,
  RunEventSchema,
  type RunEvent,
} from '../types/contracts';
import { isApiError, type ApiClient } from '../api/client';

export type StreamConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'stale';

export interface RunStreamHandlers {
  onEvent: (event: RunEvent) => void;
  onStateChange: (state: StreamConnectionState) => void;
  onGapDetected?: (expectedSeq: string, receivedSeq: string) => void;
  onResyncRequired?: (reason: 'cursor_expired' | 'buffer_overflow') => void;
  onRestFallbackChange?: (active: boolean) => void;
}

export interface EventStreamClient {
  subscribeRun(
    workspaceId: string,
    runId: string,
    afterSeq: string,
    handlers: RunStreamHandlers,
  ): () => void;
  closeAll(): void;
}

/**
 * Deduplicating, monotonic BigInt sequence tracker enforcing Document 05 §5 invariants.
 */
export class SequenceGuard {
  private lastSeq: string;
  private seenIds = new Set<string>();

  constructor(initialAfterSeq: string) {
    this.lastSeq = initialAfterSeq;
  }

  public evaluate(event: RunEvent): 'accept' | 'duplicate' | 'gap' {
    if (this.seenIds.has(event.event_id)) {
      return 'duplicate';
    }
    const cmp = compareRevision(event.seq, this.lastSeq);
    if (cmp <= 0) {
      return 'duplicate';
    }
    const expected = nextSeq(this.lastSeq);
    if (compareRevision(event.seq, expected) > 0) {
      return 'gap';
    }
    this.seenIds.add(event.event_id);
    this.lastSeq = event.seq;
    return 'accept';
  }

  public reset(newAfterSeq: string): void {
    this.lastSeq = newAfterSeq;
    this.seenIds.clear();
  }

  public getLastSeq(): string {
    return this.lastSeq;
  }
}

/**
 * Preview-only simulated EventStreamClient. Never opens live network sockets.
 */
export class FixtureEventStream implements EventStreamClient {
  private activeClosers = new Set<() => void>();

  public subscribeRun(
    _workspaceId: string,
    _runId: string,
    _afterSeq: string,
    handlers: RunStreamHandlers,
  ): () => void {
    handlers.onStateChange('connected');
    handlers.onRestFallbackChange?.(false);
    const close = () => {
      handlers.onStateChange('disconnected');
      handlers.onRestFallbackChange?.(false);
      this.activeClosers.delete(close);
    };
    this.activeClosers.add(close);
    return close;
  }

  public closeAll(): void {
    for (const close of Array.from(this.activeClosers)) {
      close();
    }
    this.activeClosers.clear();
  }
}

export interface HttpWebSocketStreamOptions {
  wsBaseUrl?: string;
  restFallbackIntervalMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

/**
 * Production WSS EventStreamClient following Document 05 §5:
 * - Requests one-use stream ticket via POST /stream-tickets (never passes ticket in URL).
 * - Authenticates via first JSON frame {v:1, type:"auth", ticket}.
 * - Enforces BigInt monotonic sequence dedupe, gap recovery via GET /runs/{id}/events, and 410 resync.
 * - Sends 20s ping frames, exponential backoff with jitter capped at 30s, and REST replay fallback when WS is unavailable.
 * - Follows Document 05 WebSocket protocol exclusively (no SSE).
 */
export class HttpWebSocketEventStream implements EventStreamClient {
  private readonly apiClient: ApiClient;
  private readonly wsBaseUrl: string;
  private readonly restFallbackIntervalMs: number;
  private readonly baseReconnectDelayMs: number;
  private readonly maxReconnectDelayMs: number;
  private activeClosers = new Set<() => void>();

  constructor(apiClient: ApiClient, wsBaseUrlOrOpts?: string | HttpWebSocketStreamOptions) {
    this.apiClient = apiClient;
    const opts: HttpWebSocketStreamOptions =
      typeof wsBaseUrlOrOpts === 'string' ? { wsBaseUrl: wsBaseUrlOrOpts } : (wsBaseUrlOrOpts ?? {});
    const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
    this.wsBaseUrl = (opts.wsBaseUrl ?? `${protocol}//${host}`).replace(/\/+$/, '');
    this.restFallbackIntervalMs = opts.restFallbackIntervalMs ?? 3_000;
    this.baseReconnectDelayMs = opts.baseReconnectDelayMs ?? 1_000;
    this.maxReconnectDelayMs = opts.maxReconnectDelayMs ?? 30_000;
  }

  public subscribeRun(
    workspaceId: string,
    runId: string,
    afterSeq: string,
    handlers: RunStreamHandlers,
  ): () => void {
    let closed = false;
    let socket: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let restPollTimer: ReturnType<typeof setInterval> | null = null;
    let recoveringGap = false;
    let attempt = 0;

    const guard = new SequenceGuard(afterSeq);
    const subscriptionId = generateIdempotencyKey();

    const stopRestFallback = () => {
      if (restPollTimer) {
        clearInterval(restPollTimer);
        restPollTimer = null;
        handlers.onRestFallbackChange?.(false);
      }
    };

    const pollRestEventsOnce = async () => {
      if (closed) return;
      try {
        const page = await this.apiClient.getRunEventsPage(workspaceId, runId, {
          after_seq: guard.getLastSeq(),
          limit: 500,
        });
        for (const ev of page.items) {
          if (closed) return;
          const verdict = guard.evaluate(ev);
          if (verdict === 'accept') {
            handlers.onEvent(ev);
          }
        }
      } catch (err) {
        if (isApiError(err) && err.status === 410) {
          handlers.onResyncRequired?.('cursor_expired');
        }
      }
    };

    const startRestFallback = () => {
      if (closed || restPollTimer) return;
      handlers.onRestFallbackChange?.(true);
      void pollRestEventsOnce();
      restPollTimer = setInterval(() => {
        void pollRestEventsOnce();
      }, this.restFallbackIntervalMs);
    };

    const recoverGapViaRest = async (expectedSeq: string, receivedEvent: RunEvent) => {
      if (closed || recoveringGap) return;
      recoveringGap = true;
      handlers.onGapDetected?.(expectedSeq, receivedEvent.seq);
      try {
        const page = await this.apiClient.getRunEventsPage(workspaceId, runId, {
          after_seq: guard.getLastSeq(),
          limit: 500,
        });
        for (const ev of page.items) {
          if (closed) return;
          if (guard.evaluate(ev) === 'accept') {
            handlers.onEvent(ev);
          }
        }
        // Try applying the triggering event if REST replay did not already include it
        if (!closed && guard.evaluate(receivedEvent) === 'accept') {
          handlers.onEvent(receivedEvent);
        }
      } catch (err) {
        if (isApiError(err) && err.status === 410) {
          handlers.onResyncRequired?.('cursor_expired');
        }
      } finally {
        recoveringGap = false;
      }
    };

    const cleanupSocket = (sendUnsubscribe = false) => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (socket) {
        if (sendUnsubscribe && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ v: 1, type: 'unsubscribe', subscription_id: subscriptionId }));
          } catch {
            // Ignore send failure during teardown
          }
        }
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close(1000, 'client_unsubscribe');
        }
        socket = null;
      }
    };

    const scheduleReconnect = () => {
      if (closed) return;
      attempt += 1;
      handlers.onStateChange('stale');
      startRestFallback();
      const expDelay = Math.min(this.maxReconnectDelayMs, this.baseReconnectDelayMs * 2 ** Math.min(attempt - 1, 5));
      const jitter = Math.floor(Math.random() * Math.min(500, Math.max(50, expDelay * 0.2)));
      const delayMs = Math.min(this.maxReconnectDelayMs, expDelay + jitter);
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delayMs);
    };

    const connect = async () => {
      if (closed) return;
      handlers.onStateChange(attempt === 0 ? 'connecting' : 'reconnecting');

      try {
        const { ticket } = await this.apiClient.createStreamTicket(workspaceId, {
          audience: 'web_events',
          run_id: runId,
        });
        if (closed) return;

        const wsUrl = `${this.wsBaseUrl}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/ws/events`;
        socket = new WebSocket(wsUrl);

        socket.onopen = () => {
          if (!socket || closed) return;
          attempt = 0;
          stopRestFallback();
          socket.send(JSON.stringify({ v: 1, type: 'auth', ticket }));
          socket.send(
            JSON.stringify({
              v: 1,
              type: 'subscribe',
              subscription_id: subscriptionId,
              run_id: runId,
              after_seq: guard.getLastSeq(),
            }),
          );
          handlers.onStateChange('connected');
          pingTimer = setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ v: 1, type: 'ping', nonce: generateIdempotencyKey() }));
            }
          }, 20_000);
        };

        socket.onmessage = (msg) => {
          try {
            const frame = JSON.parse(String(msg.data)) as Record<string, unknown>;
            if (frame.type === 'event' && frame.event) {
              const parsed = RunEventSchema.safeParse(frame.event);
              if (!parsed.success) return;
              const verdict = guard.evaluate(parsed.data);
              if (verdict === 'accept') {
                handlers.onEvent(parsed.data);
                if (socket?.readyState === WebSocket.OPEN) {
                  socket.send(
                    JSON.stringify({
                      v: 1,
                      type: 'ack',
                      subscription_id: subscriptionId,
                      last_seq: parsed.data.seq,
                    }),
                  );
                }
              } else if (verdict === 'gap') {
                void recoverGapViaRest(nextSeq(guard.getLastSeq()), parsed.data);
              }
            } else if (frame.type === 'resync_required') {
              const reason = frame.reason === 'buffer_overflow' ? 'buffer_overflow' : 'cursor_expired';
              handlers.onResyncRequired?.(reason);
            }
          } catch {
            // Ignore malformed non-JSON control frames
          }
        };

        socket.onclose = () => {
          cleanupSocket(false);
          scheduleReconnect();
        };

        socket.onerror = () => {
          handlers.onStateChange('stale');
          startRestFallback();
        };
      } catch {
        scheduleReconnect();
      }
    };

    void connect();

    const close = () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopRestFallback();
      cleanupSocket(true);
      handlers.onStateChange('disconnected');
      this.activeClosers.delete(close);
    };

    this.activeClosers.add(close);
    return close;
  }

  public closeAll(): void {
    for (const close of Array.from(this.activeClosers)) {
      close();
    }
    this.activeClosers.clear();
  }
}
