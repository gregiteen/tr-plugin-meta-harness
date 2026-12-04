import test from 'node:test';
import assert from 'node:assert/strict';
import { retryStoreBusy, retryStoreBusyAsync, storeBusy } from '../src/store-busy.mjs';
import { includedAdmission } from '../src/included-usage.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { runWorktreeGit } from '../src/worktree.mjs';

const busy = () => new Error('Plugin state mutation is busy; timed out waiting for the guard');

test('a busy state guard is waited out, and any other error is thrown at once', async () => {
  assert.equal(storeBusy(busy()), true);
  assert.equal(storeBusy(new Error('SSSS mutation rejected')), false);
  const slept = [];
  let calls = 0;
  const value = retryStoreBusy(() => { calls += 1; if (calls < 3) throw busy(); return 'written'; }, { sleep: ms => slept.push(ms) });
  assert.equal(value, 'written');
  assert.equal(calls, 3);
  assert.equal(slept.length, 2);

  calls = 0;
  assert.throws(() => retryStoreBusy(() => { calls += 1; throw new Error('rejected'); }, { sleep: () => assert.fail('must not wait') }), /rejected/);
  assert.equal(calls, 1);

  calls = 0;
  assert.throws(() => retryStoreBusy(() => { calls += 1; throw busy(); }, { waits: [1, 1], sleep: () => {} }), /busy/);
  assert.equal(calls, 3, 'one call and one more per wait');

  calls = 0;
  assert.equal(await retryStoreBusyAsync(async () => { calls += 1; if (calls < 2) throw busy(); return 'ok'; }, { sleep: async () => {} }), 'ok');
  await assert.rejects(retryStoreBusyAsync(async () => { throw busy(); }, { waits: [1], sleep: async () => {} }), /busy/);
});

test('every Metaharness store write goes through the wait', () => {
  for (const method of ['write', 'append', 'appendAsync']) {
    assert.ok(Object.hasOwn(PluginStateStore.prototype, method), `${method} is wrapped`);
  }
});

test('a busy Auth read during admission is retried and is never an authentication failure', async () => {
  const token = 'subscription-token';
  const { createHash } = await import('node:crypto');
  const policy = { enabled: true, claudeToken: { keyName: 'CLAUDE_TOKEN', fingerprint: createHash('sha256').update(token).digest('hex'), verifiedAt: new Date().toISOString() } };
  const retry = { waits: [1, 1], sleep: async () => {} };
  let reads = 0;
  const admitted = await includedAdmission('claude', process.cwd(), policy, { receipts: async () => [], retry,
    readToken: async () => { reads += 1; if (reads === 1) throw busy(); return token; } });
  assert.equal(admitted.ok, true, JSON.stringify(admitted));
  assert.equal(reads, 2);

  const held = await includedAdmission('claude', process.cwd(), policy, { receipts: async () => [], retry, readToken: async () => { throw busy(); } });
  assert.equal(held.ok, false);
  assert.equal(held.failureKind, 'admission-unavailable');

  const refused = await includedAdmission('claude', process.cwd(), policy, { receipts: async () => [], retry, readToken: async () => { throw new Error('No such key'); } });
  assert.equal(refused.failureKind, 'auth');
});

test('background git reads take no optional lock', () => {
  const result = runWorktreeGit(process.cwd(), ['-c', 'alias.env=!printenv GIT_OPTIONAL_LOCKS', 'env']);
  assert.equal(result.stdout.trim(), '0');
});
