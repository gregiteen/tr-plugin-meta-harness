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

test('a detached local dispatch defaults to 60 minutes; an attached one keeps 5', () => {
  assert.equal(validateDispatchRequest(base, { background: true }).timeoutMs, 3600000);
  assert.equal(validateDispatchRequest(base).timeoutMs, 300000);
});

import { GOAL_SCHEMA, validateSchema } from '../src/session/result.mjs';
import { strictOutputSchema } from '../src/session/codex.mjs';

const strict = schema => schema?.type !== 'object' || (schema.additionalProperties === false
  && Object.keys(schema.properties || {}).every(key => schema.required?.includes(key))
  && Object.values(schema.properties || {}).every(strict));

test('Codex receives a strict copy of the goal-check schema, and a strict reply still validates', () => {
  assert.equal(strict(GOAL_SCHEMA), false, 'notes is optional for harnesses that need no strict schema');
  const sent = strictOutputSchema(GOAL_SCHEMA);
  assert.equal(strict(sent), true);
  assert.deepEqual(sent.required, ['met', 'evidence', 'remaining', 'notes']);
  assert.deepEqual(GOAL_SCHEMA.required, ['met', 'evidence', 'remaining'], 'the caller schema is not changed');
  assert.deepEqual(validateSchema(GOAL_SCHEMA, { met: true, evidence: ['x'], remaining: [], notes: [] }), []);
});

test('nested objects in a caller schema become strict too', () => {
  const sent = strictOutputSchema({ type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'string' } } }, c: { type: 'array', items: { type: 'object', properties: { d: { type: 'number' } } } } } });
  assert.equal(strict(sent), true);
  assert.deepEqual(sent.properties.c.items.required, ['d']);
});
