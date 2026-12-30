/**
 * Z-Operator MV3 Service Worker (background.js).
 * - Keeps attachments in session storage across worker suspension only.
 * - Never stores bearer tokens, signing keys, cookies, or secrets.
 * - Connects exclusively to the per-user native messaging host `com.z3connect.zoperator.companion`.
 * - Enforces strict sender/tab/origin validation and revokes attachment on tab close or origin change.
 */

import {
  sanitizeRecordingEvent,
  shouldRevokeAttachmentOnUrlChange,
  validateContentSender,
} from './sanitizer.js';

import { taskMessage } from './task_worker.js';

export const NATIVE_HOST_NAME = 'com.z3connect.zoperator.companion';
const STATE_KEY = 'zoperator_r2_state_v1';

const DEFAULT_STATE = {
  workspaceId: null,
  deviceId: null,
  fingerprint: null,
  attachedTabId: null,
  attachedOrigin: null,
  recordingId: null,
  recordingConsentId: null,
  discoveryConsentId: null,
  recordingSeq: 0,
};

let nativePort = null;

async function loadState() {
  const stored = await chrome.storage.session.get(STATE_KEY);
  return { ...DEFAULT_STATE, ...(stored[STATE_KEY] || {}) };
}

async function saveState(patch) {
  const next = { ...(await loadState()), ...patch };
  await chrome.storage.session.set({ [STATE_KEY]: next });
  return next;
}

function sendNative(request) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, request, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, code: 'NATIVE_HOST_UNAVAILABLE', detail: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false, code: 'NATIVE_HOST_EMPTY_RESPONSE' });
      });
    } catch (err) {
      resolve({ ok: false, code: 'NATIVE_HOST_ERROR', detail: String(err) });
    }
  });
}

async function detachTab(reason) {
  const state = await loadState();
  if (state.attachedTabId === null) return state;
  const next = await saveState({
    attachedTabId: null,
    attachedOrigin: null,
    recordingId: null,
    recordingConsentId: null,
    documentId: null,
    allowedPaths: [],
    recordingSeq: 0,
  });
  await chrome.action.setBadgeText({ text: '' });
  await sendNative({ type: 'tab.detach', reason });
  return next;
}

// Revoke tab attachment immediately when the attached tab closes
chrome.tabs.onRemoved.addListener((tabId) => {
  void loadState().then((st) => {
    if (st.attachedTabId === tabId) {
      return detachTab('TAB_CLOSED');
    }
    return undefined;
  });
});

// Revoke tab attachment immediately if the attached tab navigates to a different origin
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Chrome can hide both URL fields after activeTab access expires.
  // At navigation completion an unreadable origin must also revoke attachment.
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  const nextUrl = changeInfo.url || tab?.url;
  void loadState().then((st) => {
    if (st.attachedTabId === tabId && (st.recordingId || shouldRevokeAttachmentOnUrlChange(st.attachedOrigin, nextUrl))) {
      return detachTab('ORIGIN_CHANGED');
    }
    return undefined;
  });
});

let recordingQueue = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  void (async () => {
    if (!msg || typeof msg !== 'object') {
      sendResponse({ ok: false, code: 'INVALID_MESSAGE' });
      return;
    }

    if (typeof msg.type === 'string' && msg.type.startsWith('task.')) {
      sendResponse(await taskMessage(msg, sender).catch(() => ({state:'blocked', reason:'Task unavailable.'})));
      return;
    }

    // 1. Content-script recording events: strict hostile-message validation + consent gate
    if (msg.type === 'content.recording_event') {
      const state = await loadState();
      const check = validateContentSender(sender, state, chrome.runtime.id);
      if (!check.ok) {
        sendResponse(check);
        return;
      }
      if (!state.recordingId || !state.recordingConsentId || sender.frameId !== 0 ||
          !sender.documentId || sender.documentId !== state.documentId ||
          !state.allowedPaths.includes(new URL(sender.url).pathname)) {
        sendResponse({ ok: false, code: 'CONSENT_REQUIRED' });
        return;
      }
      const clean = sanitizeRecordingEvent(msg.event);
      if (!clean.ok) {
        sendResponse(clean);
        return;
      }
      recordingQueue = recordingQueue.then(async () => {
        const current = await loadState();
        if (current.recordingId !== state.recordingId || current.documentId !== sender.documentId) {
          sendResponse({ ok: false, code: 'RECORDING_CLOSED' });
          return;
        }
        const nextSeq = current.recordingSeq + 1;
        const res = await sendNative({
          type: 'recording.event', recording_id: current.recordingId, seq: nextSeq,
          origin: check.origin, event: clean.event,
        });
        const latest = await loadState();
        if (latest.recordingId === current.recordingId) {
          if (res.ok) await saveState({ recordingSeq: nextSeq });
          else await detachTab('RECORDING_REJECTED');
        }
        sendResponse(res);
      }).catch(() => sendResponse({ ok: false, code: 'CAPTURE_FAILED' }));
      await recordingQueue;
      return;
    }

    // 2. Popup control messages (must come from our own extension page, never a content script)
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) {
      sendResponse({ ok: false, code: 'HOSTILE_CONTROL_SENDER' });
      return;
    }

    if (msg.type === 'popup.status') {
      const state = await loadState();
      const host = await sendNative({ type: 'status' });
      sendResponse({ ok: true, state, host });
      return;
    }

    if (msg.type === 'popup.record_attached' && msg.v === 1) {
      const st = await loadState();
      const host = await sendNative({ type: 'status' });
      const tab = st.attachedTabId && await chrome.tabs.get(st.attachedTabId);
      if (!host.paired || host.workspace_id !== msg.workspace || host.device_id !== msg.device ||
          !st.documentId || st.recordingId || !msg.consent || !msg.recording ||
          st.attachedOrigin !== msg.origin || !tab?.url || new URL(tab.url).origin !== msg.origin ||
          !msg.paths.includes(new URL(tab.url).pathname)) {
        sendResponse({ ok: false, code: 'SCOPE_MISMATCH' });
        return;
      }
      await saveState({ recordingId: msg.recording, recordingConsentId: msg.consent,
        allowedPaths: msg.paths, recordingSeq: 0 });
      await chrome.action.setBadgeText({ text: 'REC' });
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'popup.attach_active_tab') {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.id || !tab.url) {
        sendResponse({ ok: false, code: 'NO_ACTIVE_TAB' });
        return;
      }
      let origin;
      try {
        const u = new URL(tab.url);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          sendResponse({ ok: false, code: 'RESTRICTED_PAGE_UNSUPPORTED' });
          return;
        }
        origin = u.origin;
      } catch {
        sendResponse({ ok: false, code: 'RESTRICTED_PAGE_UNSUPPORTED' });
        return;
      }
      await detachTab('REATTACH');
      const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      const next = await saveState({ attachedTabId: tab.id, attachedOrigin: origin, documentId: injection.documentId });
      await sendNative({ type: 'tab.attach', tab_id: tab.id, origin });
      sendResponse({ ok: true, state: next });
      return;
    }

    if (msg.type === 'popup.detach_tab') {
      const next = await detachTab('USER_DETACHED');
      sendResponse({ ok: true, state: next });
      return;
    }

    if (msg.type === 'popup.revoke') {
      await detachTab('DEVICE_REVOKED');
      const res = await sendNative({ type: 'device.revoke' });
      await chrome.storage.session.remove(STATE_KEY);
      if (nativePort) {
        nativePort.disconnect();
        nativePort = null;
      }
      sendResponse({ ok: true, host: res });
      return;
    }

    sendResponse({ ok: false, code: 'UNKNOWN_MESSAGE_TYPE' });
  })().catch(() => sendResponse({ok: false, code: 'TAB_UNAVAILABLE'}));
  return true;
});
