/**
 * A job that cannot reach a terminal receipt, or whose recovery cannot proceed, must surface as failed with
 * its reason and its retained work. It must never stay held with no owner and no trigger, and the only copy
 * of its work must never be an unmerged branch nobody can find.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eligibleRetries, finishOrchestrationJob, orchestrationJob, orchestrationResult, retainedAttempts, retryIncludedJob, startOrchestrationJob } from '../src/usage-queue.mjs';
import { enforceIncludedUsage } from '../src/included-usage.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';
import { decisionFixture } from './decision-fixture.mjs';

const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-terminal-truth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const BRANCH = 'meta-harness/route-mxfixture-1-dsh';
const COMMIT = 'a'.repeat(40);

const unfinished = () => [{ id: 't1', title: 'Enforce the guard', ok: false, failureKind: 'goal',
  error: 'The goal was not met.', continuation: { branch: BRANCH, commit: COMMIT, workspace: process.cwd(),
    sessionId: 'session-fixture', progressFile: '/tmp/fixture.events.jsonl' } }];

test('a recovery that cannot proceed ends the job as failed with its reason and retained work', async () => {
  await enforceIncludedUsage();
  const id = 'mxfixture0001';
  await startOrchestrationJob(id, 'enforce orchestrator-only submission', process.cwd(), {});
  const held = await finishOrchestrationJob(id, { ok: false, failureKind: 'goal', error: 'The goal was not met.',
    recoverable: true, subtasks: unfinished() });
  assert.equal(held.status, 'waiting');
  assert.equal(held.needsReview, false);
  assert.equal(held.subtasks[0].continuation.branch, BRANCH);

  // The saved continuation no longer matches the orchestration attempt: the recovery throws instead of running.
  const result = await retryIncludedJob(id, { orchestrate: async () => {
    throw new Error('The saved session does not match the orchestration attempt.');
  } });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'execution');
  assert.match(result.error, /does not match the orchestration attempt/);
  assert.match(result.error, new RegExp(`Retained work: ${BRANCH}@${COMMIT}`));

  const failed = await orchestrationJob(id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.reason, 'execution');
  assert.match(failed.lastError, /does not match the orchestration attempt/);
  assert.match(failed.lastError, new RegExp(`Retained work: ${BRANCH}@${COMMIT}`));
  assert.equal(failed.replay, undefined);
});

test('a held or failed orchestration keeps its unfinished branches visible on every read', () => {
  const job = { id: 'mxfixture0002', status: 'waiting', reason: 'goal', lastError: 'The goal was not met.',
    needsReview: false, resetsAt: null, subtasks: unfinished() };
  const queued = orchestrationResult(job);
  assert.equal(queued.queued, true);
  assert.deepEqual(queued.retainedWork, [{ branch: BRANCH, commit: COMMIT, workspace: process.cwd(), sessionId: 'session-fixture' }]);
  assert.equal(retainedAttempts(job).length, 1);
  // A terminal failure keeps the same evidence instead of dropping it.
  const failed = orchestrationResult({ ...job, status: 'failed', replay: null });
  assert.deepEqual(failed.retainedWork, queued.retainedWork);
  // An attempt that left no branch is not reported as retained work.
  assert.deepEqual(retainedAttempts({ subtasks: [{ id: 't2', ok: true }] }), []);
});

test('a saved-session recovery that can never match ends the job instead of re-arming the drain', async t => {
  const cwd = tmp(t);
  const id = 'mxrecblocked01';
  const attempt = { branch: BRANCH, commit: COMMIT, sessionId: 'session-fixture', harness: 'codex',
    progressFile: '/fixture/attempt.events.jsonl' };
  const fixtures = {
    ...decisionFixture(['codex']), policy: { enabled: false }, notify: false,
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => ({ ok: true, response: JSON.stringify({ subtasks: [{ id: 't1', task: 'Enforce the guard' }] }) }),
    routeFn: async () => ({ ok: false, failureKind: 'agent', error: 'The worker stopped.', attempts: [attempt],
      baseCommit: COMMIT, commit: COMMIT }),
    resumeFn: async () => { throw new Error('The saved session does not match the orchestration attempt.'); },
  };
  await enforceIncludedUsage();
  const first = await orchestrateGoal('Enforce the guard', { cwd, execute: true, orchestrationId: id, ...fixtures });
  assert.equal(first.ok, false);
  assert.equal(first.recoverable, false, JSON.stringify(first));
  assert.equal(first.recoveryBlocked, true, JSON.stringify(first));
  assert.equal(first.held, undefined, 'a deterministic recovery dead end is never held as automatic resume');

  const row = await orchestrationJob(id);
  assert.equal(row.status, 'failed');
  assert.match(row.lastError, /does not match the orchestration attempt/);
  assert.match(row.lastError, new RegExp(`Retained work: ${BRANCH}@${COMMIT}`));
  // The drain can no longer pick the job up, so the retry loop is closed.
  assert.equal((await eligibleRetries(Date.now() + 86_400_000)).includes(id), false);
  // And the retained branch stays visible on every read of the durable record.
  assert.equal(orchestrationResult(row).retainedWork[0].branch, BRANCH);
});

test('the durable orchestration record carries ok and executed for closure', async () => {
  const id = 'mxexecuted0001';
  await startOrchestrationJob(id, 'prove executed', process.cwd(), {});
  await finishOrchestrationJob(id, { ok: true, executed: true, subtasks: [] });
  const completed = orchestrationResult(await orchestrationJob(id));
  assert.equal(completed.ok, true);
  assert.equal(completed.executed, true);
  // A job the orchestrator never ran does not claim execution.
  const blocked = 'mxexecuted0002';
  await startOrchestrationJob(blocked, 'never executed', process.cwd(), {});
  await finishOrchestrationJob(blocked, { ok: false, failureKind: 'host-capacity', launchPrevented: true, recoverable: false, subtasks: [] });
  const held = orchestrationResult(await orchestrationJob(blocked));
  assert.equal(held.ok, false);
  assert.equal(held.executed, false);
});
