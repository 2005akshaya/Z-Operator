const badgeEl = document.getElementById('host-badge');
const wsEl = document.getElementById('ws-id');
const devEl = document.getElementById('dev-id');
const originEl = document.getElementById('tab-origin');
const statusEl = document.getElementById('status-msg');

function render(res) {
  if (!res || !res.ok) {
    badgeEl.textContent = 'Error';
    statusEl.textContent = res?.detail || res?.code || 'Unable to reach extension worker.';
    return;
  }
  const hostOk = Boolean(res.host && res.host.ok);
  badgeEl.textContent = hostOk ? 'Companion connected' : 'Workspace offline';
  badgeEl.classList.toggle('ok', hostOk);
  const st = res.state || {};
  wsEl.textContent = st.workspaceId || res.host?.workspace_id || 'Not paired';
  devEl.textContent = st.fingerprint || res.host?.fingerprint || '—';
  originEl.textContent = st.attachedOrigin || 'None (no tab attached)';
}

function refresh() {
  chrome.runtime.sendMessage({ type: 'popup.status' }, render);
}

document.getElementById('btn-attach')?.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'popup.attach_active_tab' }, (res) => {
    statusEl.textContent = res?.ok ? `Attached to ${res.state.attachedOrigin}` : `Attach blocked: ${res?.code}`;
    refresh();
  });
});

document.getElementById('btn-detach')?.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'popup.detach_tab' }, () => {
    statusEl.textContent = 'Tab detached.';
    refresh();
  });
});

document.getElementById('btn-revoke')?.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'popup.revoke' }, () => {
    statusEl.textContent = 'Device pairing revoked and local state cleared.';
    refresh();
  });
});

refresh();
