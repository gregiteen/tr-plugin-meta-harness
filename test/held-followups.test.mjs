import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { addQueuedFollowUp, holdHostJob, retryIncludedJob, cancelIncludedJob } from '../src/usage-queue.mjs';
import { withFollowUps } from '../src/orchestrator.mjs';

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
