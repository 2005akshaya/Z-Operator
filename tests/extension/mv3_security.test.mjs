import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sanitizeRecordingEvent,
  shouldRevokeAttachmentOnUrlChange,
  validateContentSender,
} from '../../apps/extension/sanitizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(__dirname, '../../apps/extension/manifest.json');

test('MV3 manifest enforces strictly minimal least-privilege permissions', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'nativeMessaging', 'scripting', 'storage']);

  const forbidden = ['<all_urls>', 'cookies', 'webRequest', 'webRequestBlocking', 'history', 'tabs', 'debugger', 'proxy'];
  for (const perm of forbidden) {
    assert.ok(!manifest.permissions.includes(perm), `Forbidden permission present: ${perm}`);
  }
  assert.equal(manifest.host_permissions, undefined, 'No permanent host_permissions allowed');
  assert.equal(manifest.content_scripts, undefined, 'No permanent wildcard content_scripts allowed');
  assert.deepEqual(manifest.optional_host_permissions, ['http://127.0.0.1/*', 'http://localhost/*']);
});

test('Hostile content-script messages are rejected across sender, tab, and origin boundaries', () => {
  const ownId = 'abcdefghijklmnopabcdefghijklmnop';
  const attachedState = { attachedTabId: 42, attachedOrigin: 'http://127.0.0.1:8765' };

  assert.equal(validateContentSender(null, attachedState, ownId).code, 'HOSTILE_SENDER_MISSING');
  assert.equal(
    validateContentSender({ id: 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', tab: { id: 42 }, origin: 'http://127.0.0.1:8765' }, attachedState, ownId).code,
    'HOSTILE_FOREIGN_EXTENSION',
  );
  assert.equal(
    validateContentSender({ id: ownId, tab: { id: 99 }, origin: 'http://127.0.0.1:8765' }, attachedState, ownId).code,
    'HOSTILE_UNATTACHED_TAB',
  );
  assert.equal(
    validateContentSender({ id: ownId, tab: { id: 42 }, origin: 'https://evil.example' }, attachedState, ownId).code,
    'HOSTILE_ORIGIN_MISMATCH',
  );
  assert.equal(
    validateContentSender({ id: ownId, tab: { id: 42 }, origin: 'http://127.0.0.1:8765' }, { attachedTabId: null, attachedOrigin: null }, ownId).code,
    'TAB_NOT_ATTACHED',
  );

  const valid = validateContentSender({ id: ownId, tab: { id: 42 }, origin: 'http://127.0.0.1:8765' }, attachedState, ownId);
  assert.equal(valid.ok, true);
  assert.equal(valid.origin, 'http://127.0.0.1:8765');
});

test('Sanitizer rejects secret fields and raw input values while allowing parameterized placeholders', () => {
  assert.equal(
    sanitizeRecordingEvent({ action_kind: 'type', target: { label: 'Account Password' }, value_placeholder: '{{pwd}}' }).code,
    'SECRET_FIELD_EXCLUDED',
  );
  assert.equal(
    sanitizeRecordingEvent({ action_kind: 'type', input_type: 'password', target: { label: 'Field' } }).code,
    'SECRET_FIELD_EXCLUDED',
  );
  assert.equal(
    sanitizeRecordingEvent({ action_kind: 'type', target: { label: 'Customer', raw_value: 'Alice' } }).code,
    'RAW_VALUE_FORBIDDEN',
  );
  assert.equal(
    sanitizeRecordingEvent({ action_kind: 'type', target: { label: 'Customer' }, value_placeholder: 'raw-secret-text' }).code,
    'RAW_VALUE_FORBIDDEN',
  );
  assert.equal(
    sanitizeRecordingEvent({ action_kind: 'eval_js', target: { label: 'x' } }).code,
    'DISALLOWED_ACTION_KIND',
  );

  const ok = sanitizeRecordingEvent({
    action_kind: 'type',
    target: { role: 'textbox', label: 'Customer Name', path: '/enquiries' },
    value_placeholder: '{{customer_name}}',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.event.value_placeholder, '{{customer_name}}');
});

test('Origin change or restricted page URL revokes tab attachment immediately', () => {
  assert.equal(shouldRevokeAttachmentOnUrlChange('http://127.0.0.1:8765', 'http://127.0.0.1:8765/page-2.html'), false);
  assert.equal(shouldRevokeAttachmentOnUrlChange('http://127.0.0.1:8765', 'https://other.example/index.html'), true);
  assert.equal(shouldRevokeAttachmentOnUrlChange('http://127.0.0.1:8765', 'chrome://settings'), true);
});
