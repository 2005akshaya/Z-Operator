/**
 * Pure R2 MV3 security sanitizer & hostile content-message validator.
 * Shared by background.js (service worker) and automated negative security tests.
 * Never allows raw secret values, keylogging, cross-origin spoofing, or foreign extension senders.
 */

export const SECRET_KEY_RE =
  /(password|passwd|pwd|secret|token|otp|cvv|cvc|ssn|api[_-]?key|cookie|authorization|bearer|pin|credit[_-]?card)/i;

export const PLACEHOLDER_RE = /^\{\{[a-zA-Z0-9_.-]+\}\}$/;

export const ALLOWED_CAPTURE_KINDS = new Set([
  'navigate',
  'observe',
  'click',
  'type',
  'select',
  'submit',
]);

/**
 * Validate that an incoming runtime message originates from our own extension,
 * from the currently attached tab, and from the exact attached origin.
 */
export function validateContentSender(sender, state, ownExtensionId) {
  if (!sender || typeof sender !== 'object') {
    return { ok: false, code: 'HOSTILE_SENDER_MISSING' };
  }
  if (!ownExtensionId || sender.id !== ownExtensionId) {
    return { ok: false, code: 'HOSTILE_FOREIGN_EXTENSION' };
  }
  if (!state || state.attachedTabId === null || state.attachedTabId === undefined) {
    return { ok: false, code: 'TAB_NOT_ATTACHED' };
  }
  if (!sender.tab || sender.tab.id !== state.attachedTabId) {
    return { ok: false, code: 'HOSTILE_UNATTACHED_TAB' };
  }
  let senderOrigin = null;
  try {
    senderOrigin = sender.origin || (sender.url ? new URL(sender.url).origin : null);
  } catch {
    senderOrigin = null;
  }
  if (!senderOrigin || senderOrigin !== state.attachedOrigin) {
    return { ok: false, code: 'HOSTILE_ORIGIN_MISMATCH' };
  }
  return { ok: true, origin: senderOrigin };
}

/**
 * Validate and sanitize a captured recording event before forwarding to the native host.
 * Rejects secret fields, raw input values, and unsupported action kinds.
 */
export function sanitizeRecordingEvent(rawEvent) {
  if (!rawEvent || typeof rawEvent !== 'object') {
    return { ok: false, code: 'INVALID_EVENT' };
  }
  const kind = String(rawEvent.action_kind || '');
  if (!ALLOWED_CAPTURE_KINDS.has(kind)) {
    return { ok: false, code: 'DISALLOWED_ACTION_KIND' };
  }
  const rawTarget = rawEvent.target && typeof rawEvent.target === 'object' ? rawEvent.target : {};
  const target = {};
  for (const [k, v] of Object.entries(rawTarget)) {
    if (SECRET_KEY_RE.test(k)) {
      return { ok: false, code: 'SECRET_FIELD_EXCLUDED' };
    }
    if (typeof v === 'string' && SECRET_KEY_RE.test(v)) {
      return { ok: false, code: 'SECRET_FIELD_EXCLUDED' };
    }
    if (k === 'raw_value' || k === 'value' || k === 'cookies' || k === 'html') {
      return { ok: false, code: 'RAW_VALUE_FORBIDDEN' };
    }
    if (['role', 'name', 'label', 'tag', 'path', 'field_key', 'testid'].includes(k) && typeof v === 'string') {
      target[k] = v.slice(0, 160);
    }
  }
  if (rawEvent.input_type && String(rawEvent.input_type).toLowerCase() === 'password') {
    return { ok: false, code: 'SECRET_FIELD_EXCLUDED' };
  }
  let placeholder = null;
  if (rawEvent.value_placeholder !== undefined && rawEvent.value_placeholder !== null) {
    const p = String(rawEvent.value_placeholder);
    if (!PLACEHOLDER_RE.test(p)) {
      return { ok: false, code: 'RAW_VALUE_FORBIDDEN' };
    }
    placeholder = p;
  }
  return {
    ok: true,
    event: {
      action_kind: kind,
      target,
      value_placeholder: placeholder,
    },
  };
}

/**
 * Determine whether a tab URL navigation must immediately revoke active tab attachment.
 */
export function shouldRevokeAttachmentOnUrlChange(attachedOrigin, nextUrl) {
  if (!attachedOrigin || !nextUrl) return true;
  try {
    const parsed = new URL(nextUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    return parsed.origin !== attachedOrigin;
  } catch {
    return true;
  }
}
