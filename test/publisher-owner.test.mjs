import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { submitPublisherRead } from '../src/reasoning.mjs';
import { publisherInputs } from '../src/publisher-inputs.mjs';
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
