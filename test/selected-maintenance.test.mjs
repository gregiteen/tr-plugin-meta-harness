import test from 'node:test';
import assert from 'node:assert/strict';
import { selectLessonFixTarget, submitSelectedMaintenance } from '../src/reasoning.mjs';
import { isOrchestratorContext } from '../src/submission-guard.mjs';
import { inspectOwnedBackgroundDispatch } from '../src/jobs.mjs';
const cwd = process.cwd(), pairs = [{ harness: 'codex', model: 'fixture-model' }];
const body = { agent: 'codex', model: 'fixture-model', cwd, prompt: 'fixture', backgroundKey: 'a'.repeat(32),
  includedPlanOnly: true, queueIfExhausted: false, permissions: { read: true, write: true } };
const issue = () => selectLessonFixTarget('fixture', { cwd, approvedPairs: pairs }, { manualRefusal: async () => null, route: async () => ({ ok: true, selected: 'codex', model: 'fixture-model' }) });
const deps = { manualRefusal: async () => null, launch: async (request, options) => {
  assert.equal(isOrchestratorContext(), true);
  assert.equal(request.backgroundKey, body.backgroundKey);
  assert.equal(request.includedPlanOnly, true);
  assert.equal(request.queueIfExhausted, false);
  assert.equal(options.selection.exactModel, body.model);
  return { ok: true, job: 'request-' + body.backgroundKey };
} };

test('native selection is one-use, exact, and cannot be reconstructed as JSON', async () => {
  const selection = await issue();
  for (const [request, owner] of [[body, { ...selection }], [{ ...body, model: 'different' }, selection],
    [{ ...body, cwd: '/other' }, selection], [{ ...body, includedPlanOnly: false }, selection],
    [{ ...body, permissions: { read: true, write: true, send: true } }, selection]]) {
    assert.equal((await submitSelectedMaintenance(request, owner, deps)).failureKind, 'submission-bypass');
  }
  assert.deepEqual(await submitSelectedMaintenance(body, selection, deps), { ok: true, job: 'request-' + body.backgroundKey });
  assert.equal((await submitSelectedMaintenance(body, selection, deps)).failureKind, 'submission-bypass');
});

test('manual hold refuses a selected maintenance launch before any side effect', async () => {
  const selection = await issue();
  const hold = { ok: false, failureKind: 'manual-orchestration-only' };
  assert.equal(await submitSelectedMaintenance(body, selection, { ...deps, manualRefusal: async () => hold, launch: () => assert.fail() }), hold);
});

test('initial held log follows the same durable owner to terminal state', async () => {
  const inspect = () => ({ state: 'finished', result: { held: true } });
  for (const status of ['waiting','running']) assert.deepEqual(await inspectOwnedBackgroundDispatch('id', { inspect, lookup: async () => ({status}) }), {state:'running'});
  assert.deepEqual(await inspectOwnedBackgroundDispatch('id', { inspect, lookup: async () => null }), {state:'orphaned'});
  assert.deepEqual(await inspectOwnedBackgroundDispatch('id', { inspect, lookup: async () => ({id:'id',status:'completed'}) }), {state:'finished',result:{ok:true,job:'id',error:null,failureKind:null}});
});

test('manual hold refuses maintenance selection before routing or provider probes', async () => {
  const hold = { ok: false, failureKind: 'manual-orchestration-only', launchPrevented: true };
  const result = await selectLessonFixTarget('fixture', { cwd, approvedPairs: pairs }, { manualRefusal: async () => hold, route: () => assert.fail('routing must not occur on hold') });
  assert.deepEqual(result, { ...hold, selected: null, model: null, deferred: null });
});
