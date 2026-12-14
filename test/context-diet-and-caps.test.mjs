import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRetryCap } from '../src/usage-queue.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';

test('applyRetryCap bounds consecutive quota holds at maxQuotaHolds without looping indefinitely', () => {
  const policy = { maxAttempts: 3, maxQuotaHolds: 3, baseMs: 60_000, maxMs: 300_000 };
  const now = Date.parse('2026-12-13T18:00:00.000Z');
  let job = { id: 'job-quota-1', task: 'test', workspace: '/tmp/repo', status: 'waiting', failureCount: 0, quotaHoldCount: 0 };

  const hold1 = applyRetryCap({ ...job, status: 'waiting' }, job, { ok: false, failureKind: 'quota', error: 'quota exhausted' }, policy, now);
  assert.equal(hold1.status, 'waiting');
  assert.equal(hold1.failureCount, 0);
  assert.equal(hold1.quotaHoldCount, 1);

  const hold2 = applyRetryCap({ ...hold1, status: 'waiting' }, hold1, { ok: false, failureKind: 'quota', error: 'quota exhausted' }, policy, now);
  assert.equal(hold2.status, 'waiting');
  assert.equal(hold2.quotaHoldCount, 2);

  const hold3 = applyRetryCap({ ...hold2, status: 'waiting' }, hold2, { ok: false, failureKind: 'quota', error: 'quota exhausted' }, policy, now);
  assert.equal(hold3.status, 'failed');
  assert.equal(hold3.quotaHoldCount, 3);
  assert.equal(hold3.terminalFailure.kind, 'quota');
  assert.equal(hold3.terminalFailure.capped, true);
});

test('orchestrateGoal with direct:true bypasses the LLM planner completely', async () => {
  const roles = [];
  const res = await orchestrateGoal('Fix one single-repo bug directly', {
    cwd: process.cwd(),
    direct: true,
    execute: false,
    dispatchFn: async (req, meta) => {
      roles.push(meta?.role || req?.role || 'unknown');
      return { ok: true, output: 'done' };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.orchestrator, null);
  assert.equal(res.subtasks?.length, 1);
  assert.equal(roles.includes('Orchestrator'), false, 'Planner should not be dispatched when direct:true');
});
