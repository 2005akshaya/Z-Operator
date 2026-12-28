import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

export function applyPgPortOverride(url) {
  const port = (process.env.ZO_PG_PORT_OVERRIDE || '').trim();
  if (!url || !/^\d+$/.test(port)) return url;
  return url.replace('@127.0.0.1:5432/', `@127.0.0.1:${port}/`);
}

export function startPreview(root, port, apiOrigin) {
  const vite = fileURLToPath(new URL('./bin/vite.js', import.meta.resolve('vite/package.json')));
  return spawn(process.execPath, [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    // Vite otherwise listens for EOF on stdin as a parent shutdown signal.
    env: { ...process.env, CI: 'true', DISABLE_HMR: 'true', VITE_API_PROXY_TARGET: apiOrigin },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

export async function waitForUrl(child, url, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response';
  let failure;
  const onError = (err) => { failure = err; };
  child.once('error', onError);
  try {
    while (Date.now() < deadline) {
      if (failure) throw failure;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Server for ${url} exited before readiness (${child.signalCode ?? child.exitCode})`);
      }
      try {
        const signal = AbortSignal.timeout(Math.max(1, Math.min(3000, deadline - Date.now())));
        const res = await fetch(url, { signal, redirect: 'manual' });
        await res.body?.cancel();
        if (res.ok) return;
        last = `HTTP ${res.status}`;
      } catch (err) {
        last = err.cause?.code ?? err.message;
      }
      await delay(300);
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for ${url} (${last})`);
  } finally {
    child.off('error', onError);
  }
}
