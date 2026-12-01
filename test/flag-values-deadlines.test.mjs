import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArguments, flagOn, withoutFlag } from '../cli.mjs';
import { validateDispatchRequest, continuationTimeoutMs, BACKGROUND_TIMEOUT_DEFAULT_MS, BACKGROUND_TIMEOUT_MAX_MS,
  FOREGROUND_TIMEOUT_DEFAULT_MS, FOREGROUND_TIMEOUT_MAX_MS } from '../src/dispatch-request.mjs';

test('an explicit boolean value is the flag value, never a positional, in either order', () => {
  for (const args of [
    ['resume', 'mx3xa01b', 'Continue the work', '--background', 'true'],
    ['resume', '--background', 'true', 'mx3xa01b', 'Continue the work'],
    ['resume', 'mx3xa01b', '--background', 'Continue the work'],
  ]) {
    const { positional, has } = parseArguments(args);
    assert.deepEqual(positional, ['mx3xa01b', 'Continue the work'], args.join(' '));
    assert.equal(has('--background'), true);
  }
});

test('--background false stays attached and is removed with its value', () => {
  const args = ['resume', 'job', 'text', '--background', 'false'];
  assert.equal(flagOn(args, '--background'), false);
  assert.deepEqual(parseArguments(args).positional, ['job', 'text']);
  assert.deepEqual(withoutFlag(['x', 'y', 'resume', 'job', '--background', 'true', 'text'], '--background'), ['x', 'y', 'resume', 'job', 'text']);
  assert.deepEqual(withoutFlag(['resume', 'job', 'true'], '--background'), ['resume', 'job', 'true']);
});

const request = { agent: 'codex', cwd: '/tmp', prompt: 'work' };

test('a local detached dispatch defaults to the long deadline; attached and remote keep five minutes', () => {
  assert.equal(validateDispatchRequest(request, { background: true }).timeoutMs, BACKGROUND_TIMEOUT_DEFAULT_MS);
  assert.equal(validateDispatchRequest(request).timeoutMs, FOREGROUND_TIMEOUT_DEFAULT_MS);
  assert.equal(validateDispatchRequest({ ...request, node: 'cloud' }, { background: true }).timeoutMs, FOREGROUND_TIMEOUT_DEFAULT_MS);
  assert.ok(BACKGROUND_TIMEOUT_DEFAULT_MS <= BACKGROUND_TIMEOUT_MAX_MS);
});

test('a continuation inherits the saved deadline, accepts an override and stays within its limit', () => {
  assert.equal(continuationTimeoutMs({ saved: 1800000, background: true }), 1800000);
  assert.equal(continuationTimeoutMs({ override: 600000, saved: 1800000, background: true }), 600000);
  assert.equal(continuationTimeoutMs({ background: true }), BACKGROUND_TIMEOUT_DEFAULT_MS);
  assert.equal(continuationTimeoutMs({ saved: 1800000 }), FOREGROUND_TIMEOUT_MAX_MS);
  assert.equal(continuationTimeoutMs({}), FOREGROUND_TIMEOUT_DEFAULT_MS);
  assert.throws(() => continuationTimeoutMs({ override: 0 }), /whole number/);
});
