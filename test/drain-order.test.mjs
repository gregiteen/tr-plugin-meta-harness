import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { eligibleRetries, reconcileQueueJobs, retryPriority, isolatedReplay, setIncludedJobPriority, offloadableRetries, readOnlyRetries, retryIncludedJob, listIncludedJobs, holdHostRetry } from '../src/usage-queue.mjs';
import { readManagedJobCount, registerExternalLoad } from '../src/capacity.mjs';
import { recoverReadOnlyDispatch } from '../src/orchestrator.mjs';

test('quota recovery keeps the same claim, schema and bounds across included and approved metered routes', async () => {
  const request = { agent: 'codex', cwd: process.cwd(), prompt: 'Read the project', permissions: { read: true },
    internalReasoning: true, maxTurns: 1, maxTokens: 500, timeoutMs: 2100, resultSchema: { type: 'object' } };
  const quota = { ok: false, failureKind: 'quota', launchPrevented: true, resetsAt: '2026-12-11T08:16:24Z' };
  const attempts = [];
  const dependencies = {
    retryId: 'original-job', jobId: 'retry-attempt',
    route: async (_task, options) => {
      assert.equal(options.includedUsageOnly, true);
      assert.equal(options.stageContext.previousAttempt.resetsAt, quota.resetsAt);
      return options.excludeHarnesses.includes('claude') ? { ok: false, failureKind: 'not-ready' }
        : { ok: true, selected: 'claude', harness: 'claude', model: 'claude-sonnet-5' };
    },
    metered: async (_request, excluded) => {
      assert.deepEqual([...excluded], ['codex', 'claude']);
      return { ok: true, selected: 'dsh', harness: 'dsh', model: 'deepseek/deepseek-v4.1-flash', billing: { mode: 'openrouter' } };
    },
    launch: async (replay, options) => {
      assert.equal(options.retryId, 'original-job');
      assert.equal(replay.jobId, 'retry-attempt');
      assert.equal(replay.resultSchema, request.resultSchema);
      assert.equal(replay.timeoutMs, 2100);
      assert.equal(replay.maxTokens, 500);
      assert.equal(replay.maxTurns, 1);
      attempts.push(replay.agent);
      if (options.includedUsageOnly) return quota;
      return { ok: true, structured: {} };
    },
  };
  const result = await recoverReadOnlyDispatch(request, quota, dependencies);
  assert.equal(result.ok, true);
  assert.deepEqual(attempts, ['claude', 'dsh']);
  assert.equal(result.recoveryDecisions.at(-1).billing.mode, 'openrouter');
  const includedOnly = await recoverReadOnlyDispatch({ ...request, includedPlanOnly: true }, quota, {
    ...dependencies, metered: () => assert.fail('An included-only job cannot use metered fallback'),
  });
  assert.equal(includedOnly.failureKind, 'quota');
  const declined = await recoverReadOnlyDispatch(request, quota, {
    ...dependencies, route: async () => ({ ok: false, failureKind: 'not-ready', candidates: [{ harness: 'claude' }] }),
    metered: () => assert.fail('A live subscription candidate keeps DSH out of this decision'),
  });
  assert.equal(declined.failureKind, 'quota');
  const wrongHarness = await recoverReadOnlyDispatch(request, quota, {
    ...dependencies, route: async () => ({ ok: false, failureKind: 'not-ready' }),
    metered: async () => ({ ok: true, selected: 'pi', model: 'deepseek/deepseek-v4.1-flash' }),
    launch: () => assert.fail('Only DSH can launch an OpenRouter model'),
  });
  assert.equal(wrongHarness.failureKind, 'quota');
});

const workspace = process.cwd();
const queue = () => new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
const orchestration = (id, extra = {}) => ({ id, task: `task ${id}`, workspace, role: 'Orchestrator', status: 'waiting',
  attempts: 0, needsReview: false, reason: 'host-capacity', queuedAt: new Date().toISOString(),
  replay: { kind: 'host-command', operation: 'orchestrate', argv: ['orchestrate', `task ${id}`] }, ...extra });
const inPlace = (id, extra = {}) => ({ ...orchestration(id), role: 'Capacity',
  replay: { kind: 'host-dispatch', request: { agent: 'codex', cwd: workspace, prompt: id, permissions: { read: true, write: true } } }, ...extra });
const readOnly = (id, extra = {}) => ({ ...orchestration(id), role: 'Capacity',
  replay: { kind: 'host-dispatch', request: { agent: 'claude', cwd: workspace, prompt: id, permissions: { read: true, write: false } } }, ...extra });

function writeQueue(rows) {
  const store = queue();
  store.write(rows);
}

test('a running orchestration does not block other isolated orchestrations in the same workspace', async () => {
  writeQueue([
    orchestration('parent', { status: 'running', attempts: 1, ownerPid: process.pid }),
    orchestration('lesson-a', { lesson: { id: 'lesson-fix-a' } }),
    orchestration('lesson-b'),
  ]);
  assert.deepEqual(await eligibleRetries(), ['lesson-a', 'lesson-b']);
});

test('waiting Lessons expire from their first submission and cannot be claimed for retry', async () => {
  const now = Date.parse('2026-12-05T02:00:00Z');
  const queuedAt = '2026-12-04T20:00:00.000Z';
  const lesson = { fingerprint: 'a'.repeat(64) };
  const stale = orchestration('stale', { queuedAt, lesson, needsReview: true, attempts: 1, attemptJobId: 'old-attempt' });
  const active = orchestration('active', { queuedAt, lesson, status: 'running', ownerPid: process.pid });
  writeQueue([
    stale, active,
    orchestration('fresh', { lesson, queuedAt: '2026-12-04T20:00:00.001Z' }),
    orchestration('unrelated', { queuedAt }),
  ]);
  assert.deepEqual(await eligibleRetries(now), ['fresh', 'unrelated']);
  let stored = queue().read([]);
  assert.deepEqual(stored.find(row => row.id === 'active'), active);
  assert.deepEqual(stored.find(row => row.id === 'stale'), { ...stale, status: 'cancelled', ownerPid: null,
    reason: 'lesson-expired', lastError: 'Lesson follow-up exceeded its configured queue age.', needsReview: false,
    replay: null, hostCapacityPending: false, resetsAt: null, finishedAt: new Date(now).toISOString() });

  writeQueue([stale]);
  const result = await retryIncludedJob(stale.id, { now, replayHostCommand: () => assert.fail('Expired Lesson launched') });
  assert.equal(result.cancelled, true);
  assert.equal(result.failureKind, 'lesson-expired');
  assert.equal(result.job.canRetry, false);
  stored = queue().read([]);
  assert.equal(stored[0].attempts, stale.attempts);
  assert.equal(stored[0].replay, null);

  writeQueue([stale]);
  const blocked = await holdHostRetry(stale.id, { verdict: 'hold', reasons: ['managed-job-limit'] }, now);
  assert.equal(blocked.cancelled, true);
  assert.equal(blocked.job.reason, 'lesson-expired');
});

test('a preflight failure keeps the complete read-only replay under its original job ID', async () => {
  const original = readOnly('held-preflight');
  writeQueue([original]);
  const error = { ok: false, failureKind: 'not-ready', launchPrevented: true, bootstrapFailed: true,
    error: 'Total Recall context timed out' };
  const result = await retryIncludedJob(original.id, { replayHostDispatch: async () => error });
  assert.equal(result.job.id, original.id);
  assert.equal(result.job.status, 'waiting');
  assert.equal(result.job.needsReview, false);
  assert.deepEqual(queue().read([])[0].replay, original.replay);
});

test('Lesson expiry uses the installed plugin queue age', async t => {
  const originalConfig = process.env.TR_PLUGIN_CONFIG;
  const originalPlugin = process.env.TR_PLUGIN_ID;
  t.after(() => {
    if (originalConfig === undefined) delete process.env.TR_PLUGIN_CONFIG;
    else process.env.TR_PLUGIN_CONFIG = originalConfig;
    if (originalPlugin === undefined) delete process.env.TR_PLUGIN_ID;
    else process.env.TR_PLUGIN_ID = originalPlugin;
  });
  process.env.TR_PLUGIN_CONFIG = JSON.stringify({ lessonQueueMaxAgeHours: 1 });
  process.env.TR_PLUGIN_ID = 'meta-harness';
  const now = Date.parse('2026-12-05T02:00:00Z');
  const lesson = { fingerprint: 'a'.repeat(64) };
  writeQueue([
    orchestration('expired', { lesson, queuedAt: '2026-12-05T01:00:00.000Z' }),
    orchestration('recent', { lesson, queuedAt: '2026-12-05T01:00:00.001Z' }),
  ]);
  assert.deepEqual(await eligibleRetries(now), ['recent']);
  assert.equal(queue().read([])[0].reason, 'lesson-expired');
});

test('in-place jobs stay one per workspace and are not blocked by an isolated orchestration', async () => {
  writeQueue([
    orchestration('parent', { status: 'running', attempts: 1, ownerPid: process.pid }),
    inPlace('direct-1'),
    inPlace('direct-2'),
  ]);
  assert.deepEqual(await eligibleRetries(), ['direct-1']);
  writeQueue([
    inPlace('running-direct', { status: 'running', attempts: 1, ownerPid: process.pid }),
    inPlace('direct-1'),
    orchestration('iso'),
  ]);
  assert.deepEqual(await eligibleRetries(), ['iso']);
});

test('the drain orders alert responses first, then Lesson Review and high, then normal, then background', async () => {
  writeQueue([
    orchestration('pm', { priority: 'background' }),
    orchestration('plain'),
    orchestration('high', { priority: 'high' }),
    orchestration('lesson', { lesson: { id: 'lesson-fix-x' }, startedAt: '2026-12-04T19:00:00.000Z' }),
    orchestration('controls', { replay: { kind: 'orchestrate', controls: { priority: 'background' } }, startedAt: '2026-12-04T10:00:00.000Z' }),
    inPlace('alert', { priority: 'critical', startedAt: '2026-12-04T20:00:00.000Z' }),
    orchestration('alert-lesson', { lesson: { id: 'lesson-fix-y' }, priority: 'critical', startedAt: '2026-12-04T20:30:00.000Z' }),
  ]);
  assert.deepEqual(await eligibleRetries(), ['alert', 'alert-lesson', 'high', 'lesson', 'plain', 'pm', 'controls']);
  assert.equal(retryPriority({ replay: { kind: 'host-dispatch', request: { priority: 'mission' } } }), 0);
  assert.equal(retryPriority({ replay: { kind: 'host-dispatch', request: { priority: 'critical' } } }), 1);
  assert.equal(retryPriority({ priority: 'mission', lesson: { id: 'lesson-fix-m' } }), 0);
  assert.equal(retryPriority({ priority: 'unknown' }), 3);
  assert.equal(isolatedReplay({ replay: { kind: 'dispatch', request: { permissions: { write: true } } } }), false);
  assert.equal(isolatedReplay({ replay: { kind: 'route' } }), false);
});

test('a waiting job moved to critical drains ahead of everything else', async () => {
  writeQueue([
    orchestration('high', { priority: 'high' }),
    orchestration('lesson', { lesson: { id: 'lesson-fix-z' } }),
    inPlace('held-alert'),
  ]);
  assert.deepEqual(await eligibleRetries(), ['high', 'lesson', 'held-alert']);
  assert.equal((await setIncludedJobPriority('held-alert', 'critical')).priority, 'critical');
  assert.deepEqual(await eligibleRetries(), ['held-alert', 'high', 'lesson']);
  await assert.rejects(setIncludedJobPriority('held-alert', 'urgent'), /Priority must be/);
  writeQueue([inPlace('done', { status: 'completed' })]);
  await assert.rejects(setIncludedJobPriority('done', 'critical'), /Only a waiting job/);
});

test('a mission-critical job drains ahead of operator alerts and Lesson Review', async () => {
  writeQueue([
    orchestration('lesson', { lesson: { id: 'lesson-fix-m' }, priority: 'high' }),
    readOnly('alert', { priority: 'critical' }),
    orchestration('chat-mission'),
  ]);
  assert.deepEqual(await eligibleRetries(), ['alert', 'lesson', 'chat-mission']);
  assert.equal((await setIncludedJobPriority('chat-mission', 'mission')).priority, 'mission');
  assert.deepEqual(await eligibleRetries(), ['chat-mission', 'alert', 'lesson']);
});

test('read-only alert responses in one workspace all lead the drain together', async () => {
  writeQueue([
    inPlace('writer', { status: 'running', attempts: 1, ownerPid: process.pid }),
    orchestration('normal'),
    readOnly('alert-1', { priority: 'critical' }),
    readOnly('alert-2', { priority: 'critical' }),
    readOnly('alert-3', { priority: 'critical' }),
  ]);
  assert.deepEqual(await eligibleRetries(), ['alert-1', 'alert-2', 'alert-3', 'normal']);
  assert.equal(isolatedReplay({ replay: { kind: 'host-dispatch', request: { permissions: { write: true } } } }), false);
});

test('external load counts as a managed job until released', async () => {
  const before = (await readManagedJobCount()).runningManagedJobs;
  const gate = await registerExternalLoad('code-quality-gate-test');
  assert.equal((await readManagedJobCount()).runningManagedJobs, before + 1);
  await gate.release();
  assert.equal((await readManagedJobCount()).runningManagedJobs, before);
  await assert.rejects(registerExternalLoad('bad id with spaces'), /stable ID/);
});

test('legacy host holds can retry read-only dispatches under their original IDs', async () => {
  writeQueue([
    readOnly('reader'),
    inPlace('writer'),
    readOnly('remote', { replay: { kind: 'host-dispatch', request: { agent: 'codex', cwd: workspace, prompt: 'x', node: 'macbook',
      permissions: { read: true, write: false } } } }),
    readOnly('provider', { replay: { kind: 'dispatch', request: { agent: 'codex', cwd: workspace, prompt: 'x',
      permissions: { read: false, write: false, send: false, destructive: false } } } }),
    orchestration('orchestration'),
  ]);
  const ids = ['reader', 'writer', 'remote', 'provider', 'orchestration'];
  assert.deepEqual([...await offloadableRetries(ids)], ['reader']);
  assert.deepEqual([...await readOnlyRetries(ids)], ['reader', 'provider']);
  const result = await retryIncludedJob('reader', { replayHostDispatch: async (request, { retryId }) => {
    assert.equal(request.permissions.write, false);
    assert.equal(retryId, 'reader');
    return { ok: true, response: 'Completed the read-only dispatch.' };
  } });
  assert.equal(result.ok, true);
  const row = (await listIncludedJobs()).find(job => job.id === 'reader');
  assert.deepEqual([row.status, row.reason, row.needsReview, row.canRetry], ['completed', null, false, false]);
  assert.equal(row.attempts, 1);
});

test('reconcileQueueJobs clears dead-PID running jobs while preserving live owners', async () => {
  const deadPid = 99999999;
  writeQueue([
    orchestration('dead-owner', { status: 'running', ownerPid: deadPid }),
    orchestration('live-owner', { status: 'running', ownerPid: process.pid }),
  ]);
  await reconcileQueueJobs();
  const rows = await listIncludedJobs();
  const dead = rows.find(job => job.id === 'dead-owner');
  const live = rows.find(job => job.id === 'live-owner');
  assert.equal(dead.status, 'waiting');
  assert.equal(dead.ownerPid, null);
  assert.equal(dead.reason, 'lost');
  assert.equal(live.status, 'running');
  assert.equal(live.ownerPid, process.pid);
});
