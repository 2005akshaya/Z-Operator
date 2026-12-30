const badgeEl = document.getElementById('host-badge');
const wsEl = document.getElementById('ws-id');
const devEl = document.getElementById('dev-id');
const originEl = document.getElementById('tab-origin');
const statusEl = document.getElementById('status-msg');

function render(res) {
  if (!res || !res.ok) {
    badgeEl.classList.remove('ok');
    badgeEl.textContent = 'Connection unknown';
    wsEl.textContent = devEl.textContent = originEl.textContent = 'Unknown';
    return;
  }
  const hostOk = Boolean(res.host && res.host.ok);
  badgeEl.textContent = hostOk ? 'Companion connected' : 'Companion unavailable';
  badgeEl.classList.toggle('ok', hostOk);
  const st = res.state || {};
  wsEl.textContent = st.workspaceId || res.host?.workspace_id || 'Not paired';
  devEl.textContent = st.fingerprint || res.host?.fingerprint || '—';
  originEl.textContent = st.attachedOrigin || 'None (no tab attached)';
  document.getElementById('record-attached').disabled = Boolean(st.recordingId);
  document.getElementById('capture-state').textContent = st.recordingId
    ? 'Capture enabled. Detach to end capture, then stop the recording on the website.'
    : 'Attach the approved page first. Open the pilot Recordings page and select a fresh recording.';
}

const retry = document.getElementById('retry-status');
let generation = 0;

async function refresh() {
  const current = ++generation;
  retry.hidden = true;
  // A suspended MV3 worker can lose the first message. Only retry a status read.
  for (const delay of [0, 250, 750]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (current !== generation) return;
    let timer;
    let response;
    try {
      response = await Promise.race([
        chrome.runtime.sendMessage({ type: 'popup.status' }),
        new Promise(resolve => { timer = setTimeout(resolve, 3000); }),
      ]);
    } catch {
      // A missing receiver during worker startup is transient.
    } finally {
      clearTimeout(timer);
    }
    if (current !== generation) return;
    if (response) {
      render(response);
      retry.hidden = Boolean(response.ok && response.host?.ok);
      return;
    }
  }
  render(null);
  retry.hidden = false;
}

retry.onclick = () => {
  badgeEl.textContent = 'Checking…';
  void refresh();
};

const pilot = 'https://z-operator-pilot-c9bh.onrender.com';
const result = document.getElementById('pair-result');
const host = 'com.z3connect.zoperator.companion';
document.getElementById('record-attached').onclick = async (event) => {
  const button = event.currentTarget;
  const note = document.getElementById('capture-state');
  button.disabled = true;
  note.textContent = 'Checking device, site and consent…';
  try {
    const session = await nativePair('pairing.check');
    const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
    if (!session.paired || !tab?.url || new URL(tab.url).origin !== pilot) throw new Error();
    const [{result: binding}] = await chrome.scripting.executeScript({
      target: {tabId:tab.id}, args:[pilot,session.workspace_id,session.device_id],
      func: async (expected, workspace, device) => {
        if (location.origin !== expected || !/^\/recordings(?:\/|$)/.test(location.pathname)) return null;
        const selected = document.querySelector('[data-active-recording]')?.dataset.activeRecording;
        if (!selected) return null;
        const read = async path => {
          const r = await fetch('/api/v1/workspaces/'+workspace+'/'+path,{cache:'no-store',redirect:'error'});
          if (!r.ok) throw new Error();
          return r.json();
        };
        const [me, recordings, sites, grants, events] = await Promise.all([
          read('me'),read('recordings?status=recording'),read('sites?enabled=true&limit=100'),
          read('consents?kind=recording&limit=1'),read('recordings/'+encodeURIComponent(selected)+'/events?limit=1'),
        ]);
        const rec = recordings.items.find(r => r.id === selected && r.owner_id === me.member_id && r.device_id === device);
        const site = sites.items.find(s => s.id === rec?.site_id && s.enabled);
        const grant = grants.items[0];
        if (!site || !grant || events.items.length || grant.decision !== 'grant' ||
            grant.created_at !== rec.consent_at || (grant.expires_at && Date.parse(grant.expires_at) <= Date.now()) ||
            (grant.scope.site_ids?.length && !grant.scope.site_ids.includes(site.id))) return null;
        return {workspace,device,recording:selected,consent:grant.id,origin:site.origin,paths:site.restrictions.allowed_paths};
      },
    });
    if (!binding || !(await chrome.runtime.sendMessage({...binding,type:'popup.record_attached',v:1})).ok) throw new Error();
    await refresh();
  } catch {
    button.disabled = false;
    note.textContent = 'Capture blocked. Check the attached page, paired device, consent and selected new recording on the pilot.';
  }
};
const errors = {
  ALREADY_PAIRED: 'Revoke the previous device in Connections and forget it locally before pairing again.',
  PAIRING_MISMATCH: 'Workspace or fingerprint changed. Close the dialog and start a new pairing.',
  EXCHANGE_FAILED: 'Check Connections. If the device is pending or expired, revoke it and start again.',
  SESSION_ENDED: 'Device session expired or revoked. Revoke in Connections and forget locally before pairing again.',
  CHECK_CONNECTION: 'Cannot confirm the session. Check your connection and the device in Connections.',
};

async function nativePair(type, fields = {}) {
  const response = await chrome.runtime.sendNativeMessage(host, { ...fields, type, v: 4 }).catch(() => null);
  if (!response?.ok) throw new Error(errors[response?.code] || `Run setup.cmd from companion ${chrome.runtime.getManifest().version} with this extension ID.`);
  return response;
}

async function pair(finish) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || new URL(tab.url).origin !== pilot || new URL(tab.url).pathname !== '/connections') {
    throw new Error('Open the pilot Connections page and choose Pair new device.');
  }
  const [{ result: state }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, args: [pilot],
    func: (expected) => {
      if (location.origin !== expected || location.pathname !== '/connections') return null;
      const dialog = document.querySelector('[data-pair-workspace]');
      if (!dialog) return null;
      return {
        workspace: dialog.dataset.pairWorkspace,
        ready: Boolean(dialog.querySelector('#pair-public-key')),
        approved: dialog.querySelector('[data-pair-approved]')?.dataset.pairApproved,
      };
    },
  });
  if (!state?.workspace) throw new Error('Select Pair new device first.');
  if (finish) {
    if (!state.approved) throw new Error('Compare the fingerprint and approve on the website first.');
    const data = JSON.parse(state.approved);
    if (data.workspace_id !== state.workspace) throw new Error('Workspace changed. Start over.');
    const session = await nativePair('pairing.exchange', {
      workspace_id: state.workspace, pairing_id: data.pairing_id, device_id: data.device_id,
      challenge: data.challenge, fingerprint: data.fingerprint,
    });
    wsEl.textContent = session.workspace_id;
    devEl.textContent = session.fingerprint;
    return 'Paired. Reopen the popup to check the session. Revoke in Connections before forgetting locally.';
  }
  if (!state.ready) throw new Error('A challenge already exists. Approve and finish, or close it and start over.');
  const key = await nativePair('pairing.start', { workspace_id: state.workspace });
  const [{ result: filled }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, args: [pilot, state.workspace, key.public_key],
    func: (expected, workspace, publicKey) => {
      const field = document.getElementById('pair-public-key');
      if (location.origin !== expected || location.pathname !== '/connections' ||
          field?.closest('[data-pair-workspace]')?.dataset.pairWorkspace !== workspace) return false;
      field.value = publicKey;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
  });
  if (!filled) throw new Error('The pairing dialog changed. Start again.');
  devEl.textContent = key.fingerprint;
  return 'Fingerprint ' + key.fingerprint + '. Note this value. Create the challenge on the site and approve only if it matches. Then reopen and click Finish pairing.';
}

const pairButtons = ['pair-workspace', 'finish-pairing'].map(id => document.getElementById(id));
for (const button of pairButtons) {
  button.onclick = async () => {
    ++generation;
    pairButtons.forEach(b => { b.disabled = true; });
    result.textContent = 'Checking device…';
    try {
      result.textContent = await pair(button.id === 'finish-pairing');
    } catch (error) {
      result.textContent = error.message;
    } finally {
      pairButtons.forEach(b => { b.disabled = false; });
      if (button.id === 'finish-pairing' || badgeEl.textContent === 'Checking…') void refresh();
    }
  };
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
  ++generation;
  chrome.runtime.sendMessage({ type: 'popup.revoke' }, res => {
    result.textContent = res?.host?.ok ? 'Local identity removed. Revoke the device in Connections too.' : 'Could not remove the local identity.';
    refresh();
  });
});

refresh();
nativePair('pairing.check').then(session => {
  if (session.paired && !result.textContent) result.textContent = 'Session confirmed by server. Revoke in Connections before forgetting locally.';
}).catch(error => { if (!result.textContent) result.textContent = error.message; });
