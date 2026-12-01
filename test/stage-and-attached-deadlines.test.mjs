import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stageTimeoutMs, IMPLEMENTER_TIMEOUT_MS, STAGE_TIMEOUT_MS } from '../src/coordinator.mjs';
import { attachedTimeoutMaxMs, continuationTimeoutMs, validateDispatchRequest, FOREGROUND_TIMEOUT_MAX_MS, BACKGROUND_TIMEOUT_MAX_MS } from '../src/dispatch-request.mjs';

test('the implementer stage gets the long deadline; other stages keep fifteen minutes; an override wins', () => {
  assert.equal(stageTimeoutMs('Implementer'), IMPLEMENTER_TIMEOUT_MS);
  assert.equal(stageTimeoutMs('Explorer'), STAGE_TIMEOUT_MS);
  assert.equal(stageTimeoutMs('Verifier'), STAGE_TIMEOUT_MS);
  assert.equal(stageTimeoutMs('Implementer', 120000), 120000);
});

test('an attached run is limited by the host timer it actually runs under', () => {
  assert.equal(attachedTimeoutMaxMs({}), FOREGROUND_TIMEOUT_MAX_MS);
  assert.equal(attachedTimeoutMaxMs({ TR_PLUGIN_TIMEOUT_MS: '600000' }), FOREGROUND_TIMEOUT_MAX_MS);
  assert.equal(attachedTimeoutMaxMs({ TR_PLUGIN_TIMEOUT_MS: '5400000' }), 5340000);
  assert.ok(attachedTimeoutMaxMs({ TR_PLUGIN_TIMEOUT_MS: '99999999' }) <= BACKGROUND_TIMEOUT_MAX_MS);
});

test('a long attached dispatch and resume are accepted under a ninety-minute host timer', t => {
  const previous = process.env.TR_PLUGIN_TIMEOUT_MS;
  process.env.TR_PLUGIN_TIMEOUT_MS = '5400000';
  t.after(() => { if (previous === undefined) delete process.env.TR_PLUGIN_TIMEOUT_MS; else process.env.TR_PLUGIN_TIMEOUT_MS = previous; });
  assert.equal(validateDispatchRequest({ agent: 'codex', cwd: '/tmp', prompt: 'x', timeoutMs: 3600000 }).timeoutMs, 3600000);
  assert.equal(continuationTimeoutMs({ override: 3600000 }), 3600000);
  assert.throws(() => validateDispatchRequest({ agent: 'codex', cwd: '/tmp', prompt: 'x', node: 'peer', timeoutMs: 3600000 }), /Dispatch timeout/);
});
