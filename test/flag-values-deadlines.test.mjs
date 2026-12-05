import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { parseArguments, flagOn, withoutFlag } from '../cli.mjs';
import { validateDispatchRequest, continuationTimeoutMs, FOREGROUND_TIMEOUT_MAX_MS } from '../src/dispatch-request.mjs';

test('managed workers can discover Metaharness and cannot submit jobs', () => {
  const cli = new URL('../cli.mjs', import.meta.url).href;
  const workerCli = args => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { run } from ${JSON.stringify(cli)}; await run(['node', 'total-recall', 'meta-harness', ...${JSON.stringify(args)}]);`],
  { env: { ...process.env, TR_META_HARNESS_RUN: '1' }, encoding: 'utf8' });
  for (const args of [['orchestrate', 'work', '--execute'], ['usage-drain'], ['dispatch', '--stdin', '--background'],
    ['process', 'spawn', 'codex', 'work']]) {
    const result = workerCli(args);
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).failureKind, 'worker-submission');
  }
  const help = workerCli(['dispatch', '--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Every agent receives Total Recall bootstrap/);
});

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

test('managed dispatch has no implicit execution deadline', () => {
  assert.equal(validateDispatchRequest(request, { background: true }).timeoutMs, undefined);
  assert.equal(validateDispatchRequest(request).timeoutMs, undefined);
  assert.equal(validateDispatchRequest({ ...request, node: 'cloud' }, { background: true }).timeoutMs, undefined);
  assert.equal(validateDispatchRequest({ ...request, timeoutMs: 1234 }).timeoutMs, 1234);
});

test('a continuation inherits the saved deadline, accepts an override and stays within its limit', () => {
  assert.equal(continuationTimeoutMs({ saved: 1800000, background: true }), 1800000);
  assert.equal(continuationTimeoutMs({ override: 600000, saved: 1800000, background: true }), 600000);
  assert.equal(continuationTimeoutMs({ background: true }), undefined);
  assert.equal(continuationTimeoutMs({ saved: 1800000 }), FOREGROUND_TIMEOUT_MAX_MS);
  assert.equal(continuationTimeoutMs({}), undefined);
  assert.throws(() => continuationTimeoutMs({ override: 0 }), /whole number/);
});
