import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { eligibleRetries, retryPriority, isolatedReplay, setIncludedJobPriority } from '../src/usage-queue.mjs';
import { readManagedJobCount, registerExternalLoad } from '../src/capacity.mjs';

const workspace = process.cwd();
const queue = () => new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
const orchestration = (id, extra = {}) => ({ id, task: `task ${id}`, workspace, role: 'Orchestrator', status: 'waiting',
  attempts: 0, needsReview: false, reason: 'host-capacity', queuedAt: '2026-12-04T13:00:00.000Z',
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
