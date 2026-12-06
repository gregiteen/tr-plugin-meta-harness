import test from 'node:test';
import assert from 'node:assert/strict';
import { coordinateTask } from '../src/coordinator.mjs';
import { executeRoutedTask } from '../src/cascade.mjs';
import { executeCodeReview } from '../src/review.mjs';
import { forwardRemoteOperation } from '../src/remote-operation.mjs';

const task = 'Implement literal $() `text` and quoted "arguments"';
const workspace = '/explicit/remote/workspace';
const forbidden = async () => { throw new Error('Local dispatch must never run for a remote job'); };

for (const operation of ['coordinate', 'route', 'review']) test(`${operation} transports the whole job and preserves remote outcome/provenance`, async () => {
  const exchanges = [];
  const options = { node: 'remote-node', cwd: workspace, timeoutMs: 45000, execute: true, gate: true, allowUnknownAuth: true,
    mode: 'race', reviewer: 'codex', author: 'agy', threadId: 'remote-thread', target: 'main...HEAD',
    dispatchFn: forbidden, inspect: forbidden,
    executeOnNodeFn: async (node, request) => {
      exchanges.push({ node, request });
      const argv = exchanges[0].request.argv;
      const job = `request-${argv[argv.indexOf('--background-key') + 1]}`;
      const payload = exchanges.length === 1 ? { ok: true, background: true, job }
        : { ok: true, job: { id: job }, outcome: { ok: true, threadId: 'remote-thread', branch: 'meta-harness/result', commit: 'abc123', ...(operation === 'review' ? { review: { verdict: 'APPROVE' } } : {}) } };
      return { ok: true, exitCode: 0, output: JSON.stringify(payload) };
    },
  };
  const result = operation === 'coordinate' ? await coordinateTask(task, options) : operation === 'route' ? await executeRoutedTask(task, options) : await executeCodeReview(options);
  assert.equal(result.ok, true);
  const [observed, watched] = exchanges;
  assert.equal(observed.node, 'remote-node');
  assert.equal(observed.request.operation, 'direct');
  assert.equal(observed.request.cwd, workspace);
  assert.equal(observed.request.timeoutMs, 30_000);
  const argv = observed.request.argv;
  assert.deepEqual(argv.slice(0, 3), ['total-recall', 'meta-harness', operation]);
  assert.equal(argv[argv.indexOf('--node') + 1], 'local', 'destination cannot forward again');
  assert.equal(argv[argv.indexOf('--cwd') + 1], workspace);
  assert.ok(argv.includes('--allow-unknown-auth'));
  assert.ok(argv.includes('--json'));
  assert.ok(argv.includes('--background'));
  assert.equal(argv[argv.indexOf('--timeout-ms') + 1], '45000');
  assert.deepEqual(watched.request.argv.slice(2, 4), ['watch', result.execution.remoteJob]);
  if (operation !== 'review') { assert.equal(argv[3], task); assert.ok(argv.includes('--execute')); assert.ok(argv.includes('--gate')); }
  else { assert.equal(argv[3], 'main...HEAD'); assert.equal(argv[argv.indexOf('--thread') + 1], 'remote-thread'); assert.equal(result.review.node, 'remote-node'); }
  assert.deepEqual(result.deliverable, { node: 'remote-node', workspace, branch: 'meta-harness/result', commit: 'abc123' });
  assert.deepEqual(result.threadRef, { node: 'remote-node', workspace, id: 'remote-thread' });
});

test('remote jobs require explicit absolute workspace before transport and never infer local cwd', async () => {
  for (const cwd of [undefined, '', 'relative/workspace']) {
    await assert.rejects(forwardRemoteOperation('route', task, { node: 'remote-node', cwd, executeOnNodeFn: forbidden }), /explicit absolute workspace/);
  }
  assert.equal(await forwardRemoteOperation('route', task, { node: 'local', executeOnNodeFn: forbidden }), null);
});

test('transport failures and malformed results fail without local execution', async () => {
  const base = { node: 'remote-node', cwd: workspace };
  const offline = await forwardRemoteOperation('coordinate', task, { ...base, executeOnNodeFn: async () => { throw new Error('node offline'); } });
  assert.equal(offline.ok, false); assert.equal(offline.failureKind, 'transport'); assert.match(offline.error, /offline/);
  const malformed = await forwardRemoteOperation('coordinate', task, { ...base, executeOnNodeFn: async () => ({ ok: true, exitCode: 0, output: 'not JSON' }) });
  assert.equal(malformed.ok, false); assert.match(malformed.error, /structured result/);
  const detached = await forwardRemoteOperation('coordinate', task, { ...base, execute: true,
    executeOnNodeFn: async () => ({ ok: true, exitCode: 0, output: '{"ok":true,"background":true,"job":"detached-123"}' }) });
  assert.equal(detached.ok, false); assert.equal(detached.failureKind, 'transport');
});

test('remote job failure is retained and transport exit cannot approve an unsuccessful payload', async () => {
  const base = { node: 'remote-node', cwd: workspace };
  const failed = await forwardRemoteOperation('coordinate', task, { ...base, executeOnNodeFn: async () => ({ ok: false, exitCode: 1, output: '{"ok":false,"error":"Verifier failed","threadId":"failed-thread"}' }) });
  assert.equal(failed.ok, false); assert.equal(failed.error, 'Verifier failed'); assert.equal(failed.threadRef.node, 'remote-node');
  const exitOnly = await forwardRemoteOperation('route', task, { ...base, executeOnNodeFn: async () => ({ ok: true, exitCode: 0, output: '{"ok":false,"error":"gate failed"}' }) });
  assert.equal(exitOnly.ok, false);
  const timeout = await forwardRemoteOperation('route', task, { ...base, executeOnNodeFn: async () => ({ ok: false, exitCode: null, error: 'timeout', output: '{"ok":true,"branch":"unconfirmed"}' }) });
  assert.equal(timeout.ok, false); assert.equal(timeout.deliverable, undefined);
});

test('remote timeout bounds reject before any transport', async () => {
  for (const timeoutMs of [0, -1, 3600001, '45000']) await assert.rejects(forwardRemoteOperation('route', task, { node: 'remote-node', cwd: workspace, timeoutMs, executeOnNodeFn: forbidden }), /timeout/);
});

test('persistent read failures return the known job receipt after bounded reconnect attempts', async () => {
  let launches = 0, reads = 0, job;
  const waits = [];
  const result = await forwardRemoteOperation('coordinate', task, {
    node: 'remote-node', cwd: workspace, execute: true,
    pause: async ms => { waits.push(ms); },
    executeOnNodeFn: async (_node, { argv }) => {
      if (argv[2] === 'watch') {
        reads++;
        assert.equal(argv[3], job);
        throw Object.assign(new Error('SSH transport disconnected'), { code: 'NOT_READY' });
      }
      launches++;
      job = `request-${argv[argv.indexOf('--background-key') + 1]}`;
      return { ok: true, output: JSON.stringify({ ok: true, background: true, job }) };
    },
  });
  assert.equal(launches, 1);
  assert.equal(reads, 4);
  assert.deepEqual(waits, [1000, 2000, 4000]);
  assert.equal(result.failureKind, 'transport');
  assert.equal(result.recoverable, true);
  assert.equal(result.execution.remoteJob, job);
  assert.ok(result.follow.includes(job));
});

test('wrong job identity ends observation immediately even if the response reports success', async () => {
  let reads = 0;
  const result = await forwardRemoteOperation('route', task, {
    node: 'remote-node', cwd: workspace, execute: true, pause: forbidden,
    executeOnNodeFn: async (_node, { argv }) => {
      if (argv[2] === 'watch') {
        reads++;
        return { ok: true, output: JSON.stringify({ ok: true, job: { id: 'another' }, outcome: { ok: true } }) };
      }
      const job = `request-${argv[argv.indexOf('--background-key') + 1]}`;
      return { ok: true, output: JSON.stringify({ ok: true, background: true, job }) };
    },
  });
  assert.equal(reads, 1);
  assert.equal(result.ok, false);
  assert.match(result.error, /no matching job record/);
});
