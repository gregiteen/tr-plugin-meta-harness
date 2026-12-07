import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { retryPolicy } from '../src/configuration.mjs';
import { applyRetryCap, retryBackoffMs, eligibleRetries, retryIncludedJob, finishOrchestrationJob } from '../src/usage-queue.mjs';

const workspace = process.cwd();
const queue = () => new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
new PluginStateStore(path.join(configDir(), 'included-usage.json'), 'meta-harness').write({ version: 1, enabled: true, claude: null });
const NOW = Date.now();
const policy = { maxAttempts: 3, baseMs: 60_000, maxMs: 300_000 };
const dispatchJob = (id, extra = {}) => ({ id, task: `task ${id}`, workspace, role: 'Capacity', status: 'waiting', attempts: 0,
  needsReview: false, reason: 'host-capacity', queuedAt: new Date(NOW - 3_600_000).toISOString(),
  finishedAt: new Date(NOW - 3_600_000).toISOString(),
  replay: { kind: 'host-dispatch', request: { agent: 'claude', cwd: workspace, prompt: id, permissions: { read: true, write: false } } }, ...extra });
const alerts = () => { const sent = []; return { sent, notify: async alert => { sent.push(alert); return { ok: true }; } }; };

test('the retry cap and backoff come from configuration with validation', () => {
  assert.deepEqual(retryPolicy({ retryMaxAttempts: 4, retryBackoffBaseMinutes: 2, retryBackoffMaxMinutes: 30 }),
    { maxAttempts: 4, baseMs: 120_000, maxMs: 1_800_000 });
  assert.throws(() => retryPolicy({ retryMaxAttempts: 0, retryBackoffBaseMinutes: 1, retryBackoffMaxMinutes: 2 }), /positive/);
  assert.throws(() => retryPolicy({ retryMaxAttempts: 2, retryBackoffBaseMinutes: 5, retryBackoffMaxMinutes: 1 }), /maximum/);
});

test('backoff doubles per consecutive failure and stops at the configured maximum', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(count => retryBackoffMs(count, policy)), [60_000, 120_000, 240_000, 300_000, 300_000]);
  assert.equal(retryBackoffMs(500, policy), 300_000);
});

test('each non-quota failure kind waits with a backoff and then stops at the cap', () => {
  for (const kind of ['retained-attempt-check', 'retained-attempt-unavailable', 'execution', 'landing', 'auth', 'gate', 'review-unavailable']) {
    let job = dispatchJob(kind);
    const result = { ok: false, failureKind: kind, error: `${kind} broke` };
    for (let failure = 1; failure < policy.maxAttempts; failure += 1) {
      job = applyRetryCap({ ...job, status: 'waiting' }, job, result, policy, NOW);
      assert.equal(job.status, 'waiting', `${kind} failure ${failure}`);
      assert.equal(job.failureCount, failure);
      assert.equal(Date.parse(job.nextRetryAt), NOW + retryBackoffMs(failure, policy));
      assert.equal(job.terminalFailure, undefined);
    }
    job = applyRetryCap({ ...job, status: 'waiting' }, job, result, policy, NOW);
    assert.equal(job.status, 'failed');
    assert.equal(job.nextRetryAt, null);
    assert.equal(job.terminalFailure.kind, kind);
    assert.equal(job.terminalFailure.capped, true);
    assert.match(job.lastError, new RegExp(`${kind} broke \\(stopped after 3 consecutive`));
  }
});

test('a capped job with saved work needs review and keeps its replay; one without fails cleanly', () => {
  const result = { ok: false, failureKind: 'landing', error: 'merge conflict' };
  const prior = dispatchJob('saved', { failureCount: 2, replay: { kind: 'orchestrate', checkpoint: { outcomes: [{ id: 'a', branch: 'meta-harness/a' }] } } });
  const review = applyRetryCap({ ...prior }, prior, result, policy, NOW);
  assert.equal(review.status, 'failed');
  assert.equal(review.needsReview, true);
  assert.equal(review.replay, prior.replay);
  const bare = dispatchJob('bare', { failureCount: 2 });
  const failed = applyRetryCap({ ...bare }, bare, result, policy, NOW);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.needsReview, false);
  assert.equal(failed.replay, null);
});

test('quota and capacity holds are not counted, keep waiting and clear earlier failures', () => {
  for (const kind of ['quota', 'included-usage-exhausted', 'shared-capacity', 'circuit-breaker', 'host-capacity', 'billing-policy']) {
    const prior = dispatchJob(kind, { failureCount: 2, nextRetryAt: new Date(NOW + 1000).toISOString() });
    const next = applyRetryCap({ ...prior, status: 'waiting' }, prior, { ok: false, failureKind: kind, error: 'wall' }, policy, NOW);
    assert.equal(next.status, 'waiting');
    assert.equal(next.failureCount, 0);
    assert.equal(next.nextRetryAt, null);
    assert.equal(next.terminalFailure, undefined);
  }
});

test('a held auth failure backs off, leaves the drain until it is due, then fails with an alert at the cap', async () => {
  queue().write([dispatchJob('auth-job')]);
  const { sent, notify } = alerts();
  const auth = { ok: false, failureKind: 'auth', error: 'token expired' };
  const replayHostDispatch = async () => auth;
  let now = NOW;
  for (let failure = 1; failure <= 4; failure += 1) {
    assert.deepEqual(await eligibleRetries(now, { notify }), ['auth-job'], `drain sees failure ${failure}`);
    const result = await retryIncludedJob('auth-job', { replayHostDispatch, notify, now });
    const [row] = queue().read([]);
    assert.equal(row.failureCount, failure);
    if (failure < 4) {
      assert.equal(result.job.status, 'waiting');
      assert.equal(sent.length, 0);
      const delay = Date.parse(row.nextRetryAt) - now;
      assert.equal(delay, 5 * 60_000 * 2 ** (failure - 1), 'default backoff doubles from five minutes');
      assert.deepEqual(await eligibleRetries(now + delay - 1, { notify }), [], 'not eligible while backing off');
      now += delay + 6 * 60_000;
    }
  }
  const [last] = queue().read([]);
  assert.equal(last.status, 'waiting');
  assert.equal(last.failureCount, 4);
  assert.equal(sent.length, 0);
});

test('the default cap ends an auth loop in failed, alerts once with the exact cause, and leaves the drain empty', async () => {
  queue().write([dispatchJob('loop')]);
  const { sent, notify } = alerts();
  let now = NOW;
  let status;
  for (let round = 0; round < 20 && status !== 'failed'; round += 1) {
    assert.deepEqual(await eligibleRetries(now, { notify }), ['loop']);
    const result = await retryIncludedJob('loop', { notify, now, replayHostDispatch: async () => ({ ok: false, failureKind: 'auth', error: 'token expired' }) });
    status = result.job.status;
    now += 3 * 3_600_000;
  }
  const [row] = queue().read([]);
  assert.equal(row.status, 'failed');
  assert.equal(row.failureCount, 5, 'default cap is five attempts, not 20-55');
  assert.equal(row.attempts, 5);
  assert.equal(row.replay, null);
  assert.match(row.lastError, /token expired \(stopped after 5 consecutive non-quota failures\)/);
  assert.deepEqual(await eligibleRetries(now, { notify }), []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].failure, true);
  assert.equal(sent[0].eventId, 'meta-harness-retry-terminal-loop');
  assert.match(sent[0].message, /stopped with auth: token expired \(stopped after 5/);
});

test('a non-held failure goes straight to failed with an alert naming the exact cause', async () => {
  queue().write([dispatchJob('plain')]);
  const { sent, notify } = alerts();
  const result = await retryIncludedJob('plain', { notify, now: NOW,
    replayHostDispatch: async () => ({ ok: false, failureKind: 'gate', error: 'gate rejected the change' }) });
  assert.equal(result.job.status, 'failed');
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /stopped with gate: gate rejected the change/);
});

test('a recoverable orchestration failure is bounded and a version conflict is counted as non-quota', async () => {
  const running = () => ({ ...dispatchJob('orch'), role: 'Orchestrator', status: 'running', ownerPid: process.pid, attempts: 1,
    reason: null, replay: { kind: 'orchestrate', controls: {}, checkpoint: { phase: 'executing', inFlight: [], outcomes: [] } } });
  const { sent, notify } = alerts();
  const conflict = { ok: false, recoverable: true, failureKind: 'execution', error: 'Plugin state version conflict' };
  queue().write([running()]);
  let last;
  for (let failure = 1; failure <= 5; failure += 1) {
    last = await finishOrchestrationJob('orch', conflict, { notify, now: NOW + failure });
    if (failure < 5) {
      assert.equal(last.status, 'waiting');
      assert.equal(last.failureCount, failure);
      queue().write([{ ...queue().read([])[0], status: 'running', ownerPid: process.pid }]);
    }
  }
  assert.equal(last.status, 'failed');
  assert.equal(last.canRetry, false);
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /Plugin state version conflict \(stopped after 5/);
});

test('quota-queued work still waits in the durable queue and retries automatically', async () => {
  queue().write([dispatchJob('quota-job', { resetsAt: '2026-12-08T00:00:00Z' })]);
  const { sent, notify } = alerts();
  const quota = { ok: false, failureKind: 'quota', launchPrevented: true, resetsAt: '2026-12-08T00:00:00Z' };
  let now = NOW;
  for (let round = 0; round < 12; round += 1) {
    assert.deepEqual(await eligibleRetries(now, { notify }), ['quota-job']);
    const result = await retryIncludedJob('quota-job', { notify, now, replayHostDispatch: async () => quota,
      recoverDispatch: async (_request, held) => held });
    assert.equal(result.job.status, 'waiting');
    now += 3_600_000;
  }
  const [row] = queue().read([]);
  assert.equal(row.status, 'waiting');
  assert.equal(row.failureCount, 0);
  assert.equal(row.nextRetryAt, null);
  assert.equal(row.attempts, 12);
  assert.ok(row.replay);
  assert.equal(sent.length, 0);
});
