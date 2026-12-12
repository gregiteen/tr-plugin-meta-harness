import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { submitPublisherRead } from '../src/reasoning.mjs';
import { publisherInputs, releasePublisherInputs } from '../src/publisher-inputs.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { isOrchestratorContext } from '../src/submission-guard.mjs';

test('Publisher uses exact local read-only admission and preserves its private input contract', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-agy-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'publisher-request.txt'), 'fixture evidence', { mode: 0o600 });
  const result = { ok: true, response: '{}' };
  const body = { agent: 'agy', model: 'fixture-model', cwd, prompt: 'Read publisher-request.txt', maxTurns: 8, timeoutMs: 420000 };
  const deps = { manualRefusal: async () => null, launch: async (request, options) => {
    assert.equal(isOrchestratorContext(), true);
    assert.equal(request.includedPlanOnly, true);
    assert.equal(request.queueIfExhausted, false);
    assert.equal(request.permissions.write, false);
    assert.equal(options.selection.exactModel, body.model);
    assert.equal(options.selection.publisherScratch, true);
    assert.equal(options.selection.publisherOwnedScratch, true);
    assert.notEqual(request.cwd, fs.realpathSync(cwd));
    assert.equal(options.selection.cwd, request.cwd);
    assert.equal(fs.readFileSync(path.join(request.cwd, 'publisher-request.txt'), 'utf8'), 'fixture evidence');
    releasePublisherInputs(request.cwd, request.agent);
    return { ok: true, job: 'publisher-fixture' };
  }, lookup: () => ({ result }) };
  assert.deepEqual(await submitPublisherRead(body, deps), result);
  assert.equal((await submitPublisherRead({ ...body, maxTurns: 9 }, deps)).failureKind, 'submission-bypass');
  assert.equal((await submitPublisherRead({ ...body, permissions: { write: true } }, deps)).failureKind, 'submission-bypass');
  fs.symlinkSync('/dev/null', path.join(cwd, 'image.png'));
  assert.equal((await submitPublisherRead(body, deps)).failureKind, 'request');
  fs.unlinkSync(path.join(cwd, 'image.png'));
  let isolated;
  const reply = await dispatchWithReceipt({ ...body, includedPlanOnly: true, permissions: { read: true, write: false } }, {
    exactModel: body.model, publisherScratch: true, usagePolicy: async () => ({ enabled: true }),
    validateModel: () => ({ ok: true, source: 'fixture' }), admit: async () => ({ ok: true }), record: async () => {},
    dispatchFn: async request => {
      isolated = request.cwd;
      assert.notEqual(isolated, cwd);
      assert.equal(fs.readFileSync(path.join(isolated, 'publisher-request.txt'), 'utf8'), 'fixture evidence');
      return result;
    },
  });
  assert.equal(reply.ok, true);
  assert.equal(fs.existsSync(isolated), false);
  assert.equal(publisherInputs(cwd, 'agy'), fs.realpathSync(cwd));
});


test('Publisher timeout preserves detached input ownership after caller cleanup', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-codex-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'publisher-request.txt'), 'fixture snapshot');
  let staged, clock = 0;
  const result = await submitPublisherRead({ agent: 'codex', model: 'fixture-model', cwd,
    prompt: 'Read publisher-request.txt', maxTurns: 1, timeoutMs: 1 }, {
    manualRefusal: async () => null,
    launch: async request => { staged = request.cwd; return { ok: true, job: 'publisher-owned-fixture' }; },
    lookup: () => null, now: () => clock, pause: async () => { clock += 120000; },
  });
  t.after(() => { if (staged) releasePublisherInputs(staged, 'codex'); });
  assert.equal(result.failureKind, 'observation-timeout');
  assert.equal(result.recoverable, true);
  fs.rmSync(cwd, { recursive: true, force: true });
  assert.equal(fs.readFileSync(path.join(staged, 'publisher-request.txt'), 'utf8'), 'fixture snapshot');
  assert.equal(releasePublisherInputs(staged, 'codex'), true);
  assert.equal(fs.existsSync(staged), false);
  assert.equal(releasePublisherInputs(staged, 'codex'), false);
});

test('Publisher never treats the caller workspace as its owned snapshot', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-claude-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  assert.throws(() => releasePublisherInputs(cwd, 'claude'), /Not a Metaharness-owned/);
  assert.equal(fs.existsSync(cwd), true);
});

test('the real detached owner releases transferred inputs after a local billing refusal without provider execution', async t => {
  const { launchBackgroundDispatch } = await import('../src/background-dispatch.mjs');
  const { readIncludedPolicy } = await import('../src/included-usage.mjs');
  const { setTimeout: delay } = await import('node:timers/promises');
  assert.equal((await readIncludedPolicy()).enabled, false, 'isolated policy must refuse before a provider call');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-claude-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'publisher-request.txt'), 'fixture evidence');
  let staged;
  const result = await submitPublisherRead({ agent: 'claude', model: 'fixture-model', cwd,
    prompt: 'Read publisher-request.txt', maxTurns: 1, timeoutMs: 1000 }, {
    manualRefusal: async () => null,
    launch: (request, options) => { staged = request.cwd; return launchBackgroundDispatch(request, options); },
  });
  assert.equal(result.failureKind, 'billing-policy', JSON.stringify(result));
  assert.equal(result.launchPrevented, true);
  assert.ok(staged);
  for (let i = 0; i < 100 && fs.existsSync(staged); i++) await delay(20);
  assert.equal(fs.existsSync(staged), false, 'authenticated owner disposes snapshot after terminal receipt');
  assert.equal(fs.existsSync(path.join(cwd, 'publisher-request.txt')), true);
});
