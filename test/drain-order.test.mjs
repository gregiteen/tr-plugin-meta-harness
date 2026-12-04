import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { eligibleRetries, retryPriority, isolatedReplay } from '../src/usage-queue.mjs';
import { readManagedJobCount, registerExternalLoad } from '../src/capacity.mjs';

const workspace = process.cwd();
const queue = () => new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
const orchestration = (id, extra = {}) => ({ id, task: `task ${id}`, workspace, role: 'Orchestrator', status: 'waiting',
  attempts: 0, needsReview: false, reason: 'host-capacity', queuedAt: '2026-12-04T13:00:00.000Z',
  replay: { kind: 'host-command', operation: 'orchestrate', argv: ['orchestrate', `task ${id}`] }, ...extra });
const inPlace = (id, extra = {}) => ({ ...orchestration(id), role: 'Capacity',
  replay: { kind: 'host-dispatch', request: { agent: 'codex', cwd: workspace, prompt: id } }, ...extra });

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
  assert.equal(retryPriority({ replay: { kind: 'host-dispatch', request: { priority: 'critical' } } }), 0);
  assert.equal(retryPriority({ priority: 'unknown' }), 2);
  assert.equal(isolatedReplay({ replay: { kind: 'dispatch' } }), false);
});

test('external load counts as a managed job until released', async () => {
  const before = (await readManagedJobCount()).runningManagedJobs;
  const gate = await registerExternalLoad('code-quality-gate-test');
  assert.equal((await readManagedJobCount()).runningManagedJobs, before + 1);
  await gate.release();
  assert.equal((await readManagedJobCount()).runningManagedJobs, before);
  await assert.rejects(registerExternalLoad('bad id with spaces'), /stable ID/);
});
