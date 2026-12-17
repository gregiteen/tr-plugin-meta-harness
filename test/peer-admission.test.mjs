import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { issuePeerAdmission, verifyPeerAdmission, issuePeerJobAdmission, verifyPeerJobAdmission } from '../src/peer-admission.mjs';
import { runInOrchestratorContext, SUBMISSION } from '../src/submission-guard.mjs';
import { launchDetachedJob } from '../src/background-dispatch.mjs';
import { spawnSync } from 'node:child_process';
import { exactJob } from '../src/jobs.mjs';
import { fileURLToPath } from 'node:url';
import { run } from '../cli.mjs';

const cwd = process.cwd(), argv = ['total-recall', 'meta-harness', 'dispatch', '--stdin', '--json'];
const input = JSON.stringify({ agent: 'codex', cwd, prompt: 'fixture' });
const request = { target: 'peer', argv, input, cwd };
const source = async () => ({ secret: 'fixture-only', self: 'origin', known: n => n === 'peer' });
const target = async () => ({ secret: 'fixture-only', self: 'peer', known: n => n === 'origin' });
const issue = () => runInOrchestratorContext(() => issuePeerAdmission(request, { trust: source }));
const verify = (packet, changes = {}, extra = {}) => verifyPeerAdmission({ argv, cwd, packet, ...changes }, { trust: target, ...extra });

test('peer admission status shows help and preserves the protocol response', async (t) => {
  const stdout = t.mock.method(console, 'log', () => {});
  const status = ['node', 'total-recall', 'meta-harness', 'peer-admission-status'];
  for (const flag of ['--help', '-h']) {
    stdout.mock.resetCalls();
    await run([...status, flag]);
    assert.match(stdout.mock.calls[0].arguments[0], /^Usage: total-recall meta-harness/);
    assert.ok(stdout.mock.calls.some(({ arguments: [line] }) => line.includes('peer-admission-status')));
  }

  stdout.mock.resetCalls();
  await run(status);
  assert.deepEqual(JSON.parse(stdout.mock.calls[0].arguments[0]), { ok: true, protocol: 1 });
});

test('a Mesh proof cannot be issued outside an active owning scope', async () => {
  await assert.rejects(issuePeerAdmission(request, { trust: source }), { status: 403 });
  let release, pending;
  const trust = () => new Promise(resolve => { release = resolve; });
  await runInOrchestratorContext(() => { pending = issuePeerAdmission(request, { trust }); });
  release(await source());
  await assert.rejects(pending, { status: 403 });
});

test('verified exact request is accepted once; forged, altered, expired and replayed packets are denied', async () => {
  const packet = await issue();
  await assert.rejects(verify({ ...packet, proof: '0'.repeat(64) }), { status: 403 });
  await assert.rejects(verify({ ...packet, input: 'changed' }), { status: 403 });
  await assert.rejects(verify(packet, { argv: [...argv, '--background'] }), { status: 403 });
  await assert.rejects(verify(packet, { cwd: '/unrelated/workspace' }), { status: 403 });
  await assert.rejects(verify(packet, {}, { trust: async () => ({ ...(await target()), self: 'other-peer' }) }), { status: 403 });
  await assert.rejects(verify(packet, {}, { trust: async () => ({ ...(await target()), known: () => false }) }), { status: 403 });
  await assert.rejects(verify(packet, {}, { now: () => Date.now() + 120001 }), { status: 403 });
  assert.equal(await verify(packet), input);
  await assert.rejects(verify(packet), { status: 403 });
});

test('a previously issued peer proof and a detached launch are denied after the shared hold', async t => {
  const file = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'memory-vault', 'system', 'plugins', 'meta-harness.md');
  const original = fs.readFileSync(file, 'utf8');
  t.after(() => fs.writeFileSync(file, original));
  const packet = await issue();
  fs.writeFileSync(file, original.replace('runtime_enabled: true', 'runtime_enabled: false'));
  const refusal = { status: 403, failureKind: 'submission-held' };
  await assert.rejects(issue(), refusal);
  await assert.rejects(verify(packet, {}, { consume: () => assert.fail('held proof must not consume a nonce') }), refusal);
  await runInOrchestratorContext(async () => {
    await assert.rejects(launchDetachedJob(() => assert.fail('held job must not spawn'), {
      admission: { purpose: 'dispatch', request: {}, provenance: SUBMISSION.ORCHESTRATOR },
    }), refusal);
  });
});

test('direct detached worker refuses before creating a receipt or reserving capacity', async () => {
  const id = 'fixture-unowned-detached';
  const script = fileURLToPath(new URL('../src/background-dispatch-worker.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, id], { input: JSON.stringify({ request: JSON.parse(input) }), encoding: 'utf8', env: { ...process.env, TR_META_HARNESS_ORCHESTRATOR_ISSUED: '1' } });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stderr.trim()).failureKind, 'submission-bypass');
  assert.equal(exactJob(id), null);
  await assert.rejects(launchDetachedJob(() => assert.fail('must not launch'), { admission: { purpose: 'dispatch', request: {}, provenance: SUBMISSION.ORCHESTRATOR } }), { status: 403 });
});

test('Mesh job actions bind the action and exact body and reject a direct service call', async () => {
  const args = { prompt: 'fixture', cwd };
  const packet = await runInOrchestratorContext(() => issuePeerJobAdmission('peer', 'create', args, { trust: source }));
  await assert.rejects(verifyPeerJobAdmission('orchestrate-placement', args, packet, { trust: target }), { status: 403 });
  await assert.rejects(verifyPeerJobAdmission('create', { ...args, prompt: 'changed' }, packet, { trust: target }), { status: 403 });
  await verifyPeerJobAdmission('create', args, packet, { trust: target });
  await assert.rejects(verifyPeerJobAdmission('create', args, packet, { trust: target }), { status: 403 });
  const { runJobAction } = await import('../src/jobs-service.mjs');
  await assert.rejects(runJobAction('create', args), { status: 403 });
  await assert.rejects(runJobAction('orchestrate-placement', {}), { status: 403 });
});

test('bounded research admits only a native, read-only included-plan one-turn owner request', async () => {
  const { submitBoundedResearch } = await import('../src/reasoning.mjs');
  const { isOrchestratorContext } = await import('../src/submission-guard.mjs');
  const body = { agent: 'codex', cwd, prompt: 'fixture research', maxTurns: 1, maxTokens: 1000, internalReasoning: true, includedPlanOnly: true,
    permissions: { read: true, write: false } };
  const result = { ok: true, receiptId: 'fixture-research', response: 'structured result' };
  const deps = { manualRefusal: async () => null, launch: async request => {
    assert.equal(isOrchestratorContext(), true);
    assert.equal(request.role, 'Reasoning');
    return { ok: true, job: 'research-fixture' };
  }, lookup: () => ({ result }) };
  assert.deepEqual(await submitBoundedResearch(body, deps), result);
  for (const patch of [{ maxTurns: 2 }, { includedPlanOnly: false }, { permissions: { write: true } }, { node: 'peer' }]) {
    const refusal = await submitBoundedResearch({ ...body, ...patch }, { ...deps, launch: () => assert.fail('no launch') });
    assert.equal(refusal.failureKind, 'submission-bypass');
  }
  const hold = { ok: false, held: true, job: 'research-held' };
  assert.deepEqual(await submitBoundedResearch(body, { ...deps, launch: async () => hold }), hold);
});
