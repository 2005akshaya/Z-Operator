/**
 * Isolated MV3 content script injected ONLY into an explicitly attached tab.
 * Captures structural interaction metadata without keylogging, raw values, or cookie/storage access.
 */
(() => {
  if (globalThis.__zoperatorContentAttached) return;
  globalThis.__zoperatorContentAttached = true;

  const SECRET_RE = /(password|passwd|pwd|secret|token|otp|cvv|cvc|ssn|api[_-]?key|cookie|authorization|bearer|pin|credit[_-]?card)/i;

  function isSecretElement(el) {
    if (!el || !(el instanceof HTMLElement)) return false;
    if (el instanceof HTMLInputElement) {
      const t = (el.type || '').toLowerCase();
      if (t === 'password' || t === 'hidden') return true;
    }
    const attrs = [
      el.getAttribute('name'),
      el.getAttribute('id'),
      el.getAttribute('autocomplete'),
      el.getAttribute('aria-label'),
    ].filter(Boolean);
    return attrs.some((a) => SECRET_RE.test(a));
  }

  function buildSafeTarget(el) {
    const label = (el.getAttribute('aria-label') || el.getAttribute('name') || el.innerText || '').trim().slice(0, 80);
    return {
      tag: el.tagName.toLowerCase(),
      role: (el.getAttribute('role') || el.tagName.toLowerCase()).slice(0, 40),
      label,
      path: window.location.pathname.slice(0, 160),
    };
  }

  document.addEventListener(
    'click',
    (ev) => {
      const targetEl = ev.target instanceof HTMLElement ? ev.target.closest('button,a,input,select,[role="button"]') : null;
      if (!targetEl || isSecretElement(targetEl)) return;
      chrome.runtime.sendMessage({
        type: 'content.recording_event',
        event: {
          action_kind: 'click',
          target: buildSafeTarget(targetEl),
        },
      });
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    'change',
    (ev) => {
      const el = ev.target;
      if (!(el instanceof HTMLElement) || isSecretElement(el)) return;
      const fieldKey = (el.getAttribute('name') || el.getAttribute('id') || 'field').replace(/[^a-zA-Z0-9_.-]/g, '_');
      if (SECRET_RE.test(fieldKey)) return;
      chrome.runtime.sendMessage({
        type: 'content.recording_event',
        event: {
          action_kind: el instanceof HTMLSelectElement ? 'select' : 'type',
          target: buildSafeTarget(el),
          // Never capture raw user input values; emit parameterized placeholder only
          value_placeholder: `{{${fieldKey}}}`,
        },
      });
    },
    { capture: true, passive: true },
  );
})();
