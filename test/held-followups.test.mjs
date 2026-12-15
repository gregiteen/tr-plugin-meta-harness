import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { addQueuedFollowUp, allowSameFamilyReview, checkpointOrchestrationJob,
  finishOrchestrationJob, holdHostJob, retryIncludedJob, cancelIncludedJob, startOrchestrationJob } from '../src/usage-queue.mjs';
import { withFollowUps } from '../src/orchestrator.mjs';
import { enforceIncludedUsage } from '../src/included-usage.mjs';

const capacity = { ok: true, schemaVersion: 1, observedAt: new Date().toISOString(), loadPerCore: 2, saturated: true,
  runningManagedJobs: 0, verdict: 'hold', reasons: ['load-per-core-limit'], limits: { maxLoadPerCore: 0.85, maxManagedJobs: 4 } };

test('a follow-up sent to a held orchestration reaches its resumed run (AH-14)', async () => {
  const id = `held-${randomUUID()}`;
  await holdHostJob({ id, task: 'Release the fixture plugin', workspace: os.tmpdir(),
    replay: { kind: 'orchestrate', controls: {}, checkpoint: { phase: 'planning' } } }, capacity);
  const job = await addQueuedFollowUp(id, { type: 'reply', text: 'Fix the overload monitor before releasing.' });
  assert.equal(job.followUps.length, 1);
  let seen;
  await retryIncludedJob(id, { orchestrate: async (task, options) => { seen = { task, options }; return { ok: true }; } });
  assert.equal(seen.task, 'Release the fixture plugin');
  assert.deepEqual(seen.options.followUps.map(entry => entry.text), ['Fix the overload monitor before releasing.']);
  const goal = withFollowUps(seen.task, seen.options.followUps);
  assert.match(goal, /Follow-ups from Chat/);
  assert.match(goal, /Fix the overload monitor before releasing\./);
});

test('a follow-up is refused for a job that is no longer waiting, and for a non-orchestration hold', async () => {
  const id = `held-${randomUUID()}`;
  await holdHostJob({ id, task: 'Cancelled fixture', workspace: os.tmpdir(),
    replay: { kind: 'orchestrate', controls: {}, checkpoint: { phase: 'planning' } } }, capacity);
  await cancelIncludedJob(id);
  await assert.rejects(addQueuedFollowUp(id, { type: 'reply', text: 'too late' }), /has finished/);

  const dispatchId = `held-${randomUUID()}`;
  await holdHostJob({ id: dispatchId, task: 'Dispatch fixture', workspace: os.tmpdir(),
    replay: { kind: 'host-dispatch', request: { prompt: 'x', permissions: { read: true } } } }, capacity);
  await assert.rejects(addQueuedFollowUp(dispatchId, { type: 'reply', text: 'no planner to receive it' }), /has finished/);
  await cancelIncludedJob(dispatchId);
});

test('withFollowUps leaves a task without follow-ups unchanged', () => {
  assert.equal(withFollowUps('task', []), 'task');
  assert.equal(withFollowUps('task', undefined), 'task');
});

test('operator approval re-arms a pre-dispatch hold with its original plan and ID', async () => {
  await enforceIncludedUsage();
  const id = `held-${randomUUID()}`;
  const checkpoint = {
    phase: 'between-steps', plan: { subtasks: [{ id: 'audit' }] }, inFlight: [],
    outcomes: [{ id: 'audit', ok: false, failureKind: 'not-ready', branch: null }],
  };
  await startOrchestrationJob(id, 'Release the fixture plugin after approval', os.tmpdir(), {});
  await checkpointOrchestrationJob(id, checkpoint);
  const held = await finishOrchestrationJob(id, { ok: false, failureKind: 'not-ready' });
  assert.equal(held.canRetry, false);
  const approved = await allowSameFamilyReview(id);
  assert.equal(approved.id, id);
  assert.equal(approved.canRetry, true);
  await retryIncludedJob(id, { orchestrate: async (_task, options) => {
    assert.equal(options.orchestrationId, id);
    assert.equal(options.allowSameFamily, true);
    assert.deepEqual(options.checkpoint, {
      ...checkpoint, outcomes: [{ ...checkpoint.outcomes[0], recoverable: true }],
    });
    return finishOrchestrationJob(id, { ok: true });
  } });
});

test('a same-family approval preserves an existing review hold on uncertain work', async () => {
  const id = `held-${randomUUID()}`;
  await startOrchestrationJob(id, 'Inspect the fixture branch', os.tmpdir(), {});
  await checkpointOrchestrationJob(id, {
    plan: { subtasks: [{ id: 'write' }] }, inFlight: [],
    outcomes: [{ id: 'write', ok: false, failureKind: 'not-ready', branch: 'meta-harness/fixture' }],
  });
  await finishOrchestrationJob(id, { ok: false, failureKind: 'not-ready' });
  const approved = await allowSameFamilyReview(id);
  assert.equal(approved.needsReview, true);
  assert.equal(approved.canRetry, false);
  await cancelIncludedJob(id);
});

test('the exact legacy model-admission refusal retries under the same plan and controls', async () => {
  await enforceIncludedUsage();
  const id = `held-${randomUUID()}`;
  const refused = { id: 'first', ok: false, failureKind: 'not-ready',
    error: 'No admitted harness has an exact runnable model for this task.', branch: null, commit: null };
  const skipped = { id: 'later', ok: false, skipped: true };
  const plan = { subtasks: [{ id: 'first' }, { id: 'later', dependsOn: ['first'] }] };
  const checkpoint = { phase: 'between-steps', plan, inFlight: [], outcomes: [refused, skipped] };
  for (const extra of [{ branch: 'meta-harness/retained' }, { commit: 'retained' }, { error: 'Some other failure' }]) {
    const uncertain = `held-${randomUUID()}`;
    await startOrchestrationJob(uncertain, 'Recover retained work', os.tmpdir(), { allowSameFamily: false });
    await checkpointOrchestrationJob(uncertain, { ...checkpoint, outcomes: [{ ...refused, ...extra }, skipped] });
    await finishOrchestrationJob(uncertain, { ok: false, failureKind: 'not-ready' });
    await assert.rejects(retryIncludedJob(uncertain, { orchestrate: () => assert.fail('Uncertain work relaunched') }), /Review the prior attempt/);
    await cancelIncludedJob(uncertain);
  }
  await startOrchestrationJob(id, 'Recover first launch', os.tmpdir(), { allowSameFamily: false });
  await checkpointOrchestrationJob(id, checkpoint);
  await finishOrchestrationJob(id, { ok: false, failureKind: 'not-ready' });
  await retryIncludedJob(id, { orchestrate: async (task, options) => {
    assert.equal(task, 'Recover first launch');
    assert.equal(options.orchestrationId, id);
    assert.equal(options.allowSameFamily, false);
    assert.deepEqual(options.checkpoint, { ...checkpoint,
      outcomes: [{ ...refused, launchPrevented: true, recoverable: true }, skipped] });
    return finishOrchestrationJob(id, { ok: true });
  } });
});
