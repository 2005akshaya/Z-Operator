// One personal task at a time. The native port keeps the MV3 worker alive after popup close.
let host;
let state = {state: 'idle'};
let timer;
const key = 'formTaskStatus';

function update(next) {
  state = next;
  // Losing a receipt during submission must never be presented as a safe retry.
  const saved = ['login', 'handoff', 'review', 'navigating', 'filling', 'starting'].includes(next.state)
    ? 'interrupted' : next.state === 'submitting' ? 'unknown' : next.state;
  void chrome.storage.local.set({[key]: saved});
  const badge = {login: 'ID', handoff: '?', review: '?', confirmed: 'OK', blocked: '!', unknown: '!', cancelled: ''};
  void chrome.action.setBadgeText({text: badge[next.state] ?? '…'});
}

function finish(next) {
  clearTimeout(timer);
  const old = host;
  host = null;
  old?.disconnect();
  update(next);
}

function start(msg) {
  if (host || state.state === 'unknown') return;
  const port = chrome.runtime.connectNative('com.z3connect.zoperator.planner');
  host = port;
  update({state: 'starting'});
  timer = setTimeout(() => finish({state: 'blocked', reason: 'Navigation timed out.'}), 110000);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (host === port) finish(state.state === 'submitting' ? {state: 'unknown'} :
      {state: 'blocked', reason: 'Companion disconnected. Run setup.cmd and install-browser.cmd.'});
  });
  port.onMessage.addListener(next => {
    if (host !== port) return;
    if (next.state === 'login') {
      clearTimeout(timer);
      timer = setTimeout(() => finish({state:'cancelled'}), 180000);
      update(next);
    } else if (next.state === 'handoff') update(next);
    else if (next.state === 'review') {
      clearTimeout(timer);
      timer = setTimeout(() => finish({state: 'cancelled'}), 120000);
      update(next);
    } else if (['navigating', 'filling', 'submitting'].includes(next.state)) update(next);
    else finish(next.state ? next : {state: 'blocked', reason: 'Update the companion installation.'});
  });
  port.postMessage(msg);
}

export async function taskMessage(msg, sender) {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html'))
    return {state: 'forbidden'};
  if (state.state === 'idle') {
    const last = await chrome.storage.local.get(key);
    if (state.state === 'idle' && last[key]) state = {state: last[key]};
  }
  if (msg.type === 'task.resume.v3' && state.state === 'handoff') {
    clearTimeout(timer);
    timer = setTimeout(() => finish({state:'blocked', reason:'Task timed out.'}), 110000);
    update({state:'navigating'});
    host.postMessage({type:'task.resume.v3'});
  } else if (msg.type === 'task.start.v2' || msg.type === 'task.start.v3') {
    const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
    if (!tab?.url || new URL(tab.url).origin !== msg.origin || !msg.origin.startsWith('https://'))
      return {state:'blocked', reason:'Reopen on the authorized HTTPS site.'};
    start(msg);
  } else if (msg.type === 'task.approve.v2' && state.state === 'review' && msg.digest === state.digest) {
    clearTimeout(timer);
    timer = setTimeout(() => finish({state:'unknown'}), 45000);
    update({state:'submitting'});
    await chrome.storage.local.set({[key]:'unknown'});
    host?.postMessage(msg);
  } else if (msg.type === 'task.cancel.v2' && host && state.state !== 'submitting') {
    finish({state:'cancelled'});
  } else if (msg.type === 'task.reconciled.v2' && state.state === 'unknown') {
    update({state:'idle'});
  }
  return state;
}
