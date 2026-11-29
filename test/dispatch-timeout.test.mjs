import test from 'node:test';
import assert from 'node:assert/strict';

import { validateDispatchRequest, FOREGROUND_TIMEOUT_MAX_MS, BACKGROUND_TIMEOUT_MAX_MS } from '../src/dispatch-request.mjs';

const base = { agent: 'claude', cwd: '/tmp/repo', prompt: 'Update the wiki.' };

test('a foreground dispatch keeps the plugin-host limit', () => {
  assert.equal(validateDispatchRequest({ ...base, timeoutMs: FOREGROUND_TIMEOUT_MAX_MS }).timeoutMs, FOREGROUND_TIMEOUT_MAX_MS);
  assert.throws(() => validateDispatchRequest({ ...base, timeoutMs: FOREGROUND_TIMEOUT_MAX_MS + 1 }), /local --background job/);
});

test('a local background dispatch may run up to 90 minutes', () => {
  const request = validateDispatchRequest({ ...base, timeoutMs: 1800000 }, { background: true });
  assert.equal(request.timeoutMs, 1800000);
  assert.equal(validateDispatchRequest({ ...base, node: 'local', timeoutMs: BACKGROUND_TIMEOUT_MAX_MS }, { background: true }).timeoutMs, BACKGROUND_TIMEOUT_MAX_MS);
  assert.throws(() => validateDispatchRequest({ ...base, timeoutMs: BACKGROUND_TIMEOUT_MAX_MS + 1 }, { background: true }), /Dispatch timeout/);
});

test('a background dispatch to another node keeps the foreground limit, because that node runs it in the foreground', () => {
  assert.throws(() => validateDispatchRequest({ ...base, node: 'peer', timeoutMs: 1800000 }, { background: true }), /Dispatch timeout/);
});

test('the default timeout is unchanged', () => {
  assert.equal(validateDispatchRequest(base, { background: true }).timeoutMs, 300000);
});
