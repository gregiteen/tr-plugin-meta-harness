import test from 'node:test';
import assert from 'node:assert/strict';
import { recordRunReceipt, learnFromHistory, activeQuotaWalls, activeCredentialBlocks, proposalsFrom } from '../src/learner.mjs';

test('receipts are SSSS ledger rows that fold into a scorecard; infrastructure failures do not count against a harness', async () => {
  await recordRunReceipt({ harness: 'agy', task: 'a', success: true, durationMs: 450 });
  await recordRunReceipt({ harness: 'agy', task: 'b', success: false, failureKind: 'agent', durationMs: 100 });
  await recordRunReceipt({ harness: 'agy', task: 'c', success: false, failureKind: 'quota', error: 'Individual quota reached.' });
  const learned = await learnFromHistory();
  assert.equal(learned.totalHistoryRuns, 3);
  assert.equal(learned.scorecard.agy.total, 2);
  assert.equal(learned.scorecard.agy.passRate, 50);
  await assert.rejects(recordRunReceipt({ task: 'no harness' }), /must name/);
});

test('a failure once logged as agent is read as the quota wall it was', async () => {
  await recordRunReceipt({ harness: 'gemma', task: 't', success: false, failureKind: 'agent', error: "You've hit your session limit · resets 10:30pm" });
  const learned = await learnFromHistory();
  assert.equal(learned.scorecard.gemma, undefined);
  assert.ok(learned.walls.gemma);
});

test('a previously misclassified OAuth expiry blocks routing without lowering the harness score', async () => {
  const message = 'Failed to authenticate: OAuth session expired and could not be refreshed';
  await recordRunReceipt({ harness: 'claude', task: 't', success: false, failureKind: 'agent', error: message });
  const learned = await learnFromHistory();
  assert.equal(learned.scorecard.claude, undefined);
  assert.equal(learned.credentialBlocks.claude?.message, message);
});

test('quota walls hold until the reset and clear on a later success', () => {
  const at = '2026-11-05T00:00:00.000Z', now = Date.parse(at);
  const wall = { harness: 'agy', timestamp: at, success: false, failureKind: 'quota', resetsAt: '2026-11-05T10:00:00.000Z', error: 'limit' };
  assert.equal(activeQuotaWalls([wall], now).agy.until, wall.resetsAt);
  assert.deepEqual(activeQuotaWalls([wall], Date.parse('2026-11-05T11:00:00.000Z')), {});
  assert.deepEqual(activeQuotaWalls([wall, { harness: 'agy', timestamp: at, success: true }], now), {});
  const unknown = activeQuotaWalls([{ harness: 'codex', timestamp: at, success: false, failureKind: 'quota' }], now);
  assert.equal(unknown.codex.resetReported, false);
  assert.deepEqual(activeQuotaWalls([{ harness: 'codex', timestamp: at, success: false, failureKind: 'agent' }], now), {});
});

test('a missing credential holds a harness out for an hour and clears on success', () => {
  const at = '2026-11-05T00:00:00.000Z', now = Date.parse(at);
  const failed = { harness: 'dsh', timestamp: at, success: false, failureKind: 'auth', error: 'no API key' };
  assert.equal(activeCredentialBlocks([failed], now).dsh.message, 'no API key');
  assert.deepEqual(activeCredentialBlocks([failed], now + 2 * 60 * 60 * 1000), {});
  assert.deepEqual(activeCredentialBlocks([failed, { harness: 'dsh', timestamp: at, success: true }], now), {});
});

test('learn reports proposals without writing them to memory', async () => {
  const proposals = proposalsFrom({ dsh: { total: 4, passRate: 25 } }, []);
  assert.equal(proposals[0].targetHarness, 'dsh');
  for (let index = 0; index < 4; index += 1) await recordRunReceipt({ harness: 'pi', task: 't', success: false, failureKind: 'agent' });
  const learned = await learnFromHistory();
  assert.equal(learned.ok, true);
  assert.ok(learned.proposals.some(row => row.targetHarness === 'pi'));
  assert.equal(learned.emitted, undefined);
});

test('a voided receipt leaves scorecards and walls but stays on record, and voiding is explicit', async () => {
  const { recordRunReceipt, readReceipts, voidReceipts, activeQuotaWalls } = await import('../src/learner.mjs');
  const wrong = await recordRunReceipt({ harness: 'void-probe', task: 'x', success: false, failureKind: 'quota' });
  assert.ok(activeQuotaWalls(await readReceipts())['void-probe']);
  await assert.rejects(voidReceipts({ ids: [wrong.id] }), /--reason/);
  await assert.rejects(voidReceipts({ ids: ['missing'], reason: 'r' }), /No live receipt/);
  assert.equal((await voidReceipts({ ids: [wrong.id], reason: 'test row' })).voided, 1);
  assert.equal((await readReceipts()).some(row => row.id === wrong.id), false);
  assert.equal(activeQuotaWalls(await readReceipts())['void-probe'], undefined);
  await assert.rejects(voidReceipts({ ids: [wrong.id], reason: 'again' }), /No live receipt/);
});

test('switching signed-in accounts immediately clears prior account quota, bucket and auth walls', async () => {
  const { activeQuotaWalls, activeAgyBucketWalls, activeAuthWalls, activeCredentialBlocks } = await import('../src/learner.mjs');
  const wallTime = '2026-12-21T10:30:00.000Z';
  const switchTime = Date.parse('2026-12-21T11:00:00.000Z');
  const now = Date.parse('2026-12-21T11:05:00.000Z');
  const entries = [
    { harness: 'agy', model: 'gemini-4-carbon-high', timestamp: wallTime, success: false, failureKind: 'quota', resetsAt: '2026-12-27T00:00:00.000Z', error: 'quota wall' },
    { harness: 'codex', timestamp: wallTime, success: false, failureKind: 'auth', error: 'not logged in' },
  ];
  assert.ok(activeQuotaWalls(entries, now, 3600_000, { authChangedAt: () => 0 }).agy);
  assert.ok(activeAgyBucketWalls(entries, now, 3600_000, { authChangedAt: () => 0 }).gemini);
  assert.ok(activeAuthWalls(entries, { now, authChangedAt: () => 0 }).codex);
  assert.ok(activeCredentialBlocks(entries, now, 3600_000, { authChangedAt: () => 0 }).codex);

  assert.deepEqual(activeQuotaWalls(entries, now, 3600_000, { authChangedAt: () => switchTime }), {});
  assert.deepEqual(activeAgyBucketWalls(entries, now, 3600_000, { authChangedAt: () => switchTime }), {});
  assert.deepEqual(activeAuthWalls(entries, { now, authChangedAt: () => switchTime }), {});
  assert.deepEqual(activeCredentialBlocks(entries, now, 3600_000, { authChangedAt: () => switchTime }), {});
});
