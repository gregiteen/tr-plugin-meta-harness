import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectAlertResponseOwner, bindAlertResponseReservation, inspectAlertResponseRequest, claimAlertResponseIntake, consumeDetachedAlertIntake, takeConsumedAlertIntake } from '../src/alert-response-owner.mjs';

const identity = { conditionKey: 'a'.repeat(64), attemptId: 'b'.repeat(32), agent: 'codex' };
const reservation = { ...identity, priority: 'critical', permissions: { read: true, write: false, send: false, destructive: false }, pressure: true };

test('manual hold refuses inspection before calling the installed owner', async () => {
  const refusal = { ok: false, failureKind: 'manual-orchestration-only', launchPrevented: true };
  assert.deepEqual(await inspectAlertResponseOwner(identity, {
    manualRefusal: async () => refusal, loadOwner: () => assert.fail('owner must not be loaded'),
  }), refusal);
});

test('owner inspection rejects old or mismatched owner responses without execution', async () => {
  const inspect = value => inspectAlertResponseOwner(identity, {
    manualRefusal: async () => null, loadOwner: async () => ({ readReservedAlertResponse: async () => value }),
  });
  assert.deepEqual(await inspect(reservation), { ok: true, inspectionOnly: true, reservation });
  for (const value of [null, { ...reservation, agent: 'claude' }, { ...reservation, priority: 'normal' },
    { ...reservation, permissions: { ...reservation.permissions, write: true } },
    { ...reservation, permissions: { ...reservation.permissions, send: true } }]) {
    assert.equal((await inspect(value)).launchPrevented, true);
  }
  assert.equal((await inspectAlertResponseOwner(identity, {
    manualRefusal: async () => null, loadOwner: async () => ({}),
  })).launchPrevented, true);
});


const key = createHash('sha256').update(identity.attemptId + ':' + identity.agent).digest('hex').slice(0, 32);
const full = { ...reservation, backgroundKey: key, job: 'request-' + key, workspace: '/fixture',
  ownerProject: 'fixture', model: 'fixture-model', taskDigest: 'c'.repeat(64), maxTurns: 5, role: 'repair', decisionReply: false };
const ownerDependencies = value => ({
  manualRefusal: async () => null,
  loadOwner: async () => ({ readReservedAlertResponse: async () => value }),
  jobExists: () => false,
});

test('durable alert binding is idempotent and refuses a different model or task at the same job key', async () => {
  const first = await bindAlertResponseReservation(identity, ownerDependencies(full));
  assert.equal(first.ok, true);
  assert.equal(first.inspectionOnly, true);
  assert.equal(first.reused, false);
  const next = await bindAlertResponseReservation(identity, ownerDependencies({ ...full, permissions: { ...full.permissions } }));
  assert.deepEqual(next, { ...first, reused: true });
  for (const change of [{ model: 'changed' }, { taskDigest: 'd'.repeat(64) }, { workspace: '/different' }]) {
    assert.equal((await bindAlertResponseReservation(identity, ownerDependencies({ ...full, ...change }))).failureKind,
      'alert-reservation-conflict');
  }
});

test('reservation binding rechecks a competing CAS write and never overwrites it', async () => {
  let written = null, writes = 0;
  const deps = { ...ownerDependencies(full), storeFactory: async () => ({
    read: () => written,
    write: value => { writes++; written = { ...value, digest: 'f'.repeat(64) }; throw new Error('version conflict'); },
  }) };
  const result = await bindAlertResponseReservation(identity, deps);
  assert.equal(result.failureKind, 'alert-reservation-conflict');
  assert.equal(writes, 1);
  assert.equal(written.digest, 'f'.repeat(64));
});

test('existing unbound job and incomplete identity are refused without creating a binding', async () => {
  const deps = { ...ownerDependencies(full), jobExists: () => true,
    storeFactory: async () => ({ read: () => null, write: () => assert.fail('must not write') }) };
  assert.equal((await bindAlertResponseReservation(identity, deps)).launchPrevented, true);
  assert.equal((await bindAlertResponseReservation(identity, {
    ...deps, ...ownerDependencies({ ...full, taskDigest: null }),
  })).launchPrevented, true);
  assert.equal((await bindAlertResponseReservation(identity, {
    ...deps, manualRefusal: async () => ({ ok: false, failureKind: 'manual-orchestration-only', launchPrevented: true }),
    storeFactory: () => assert.fail('must not access store'),
  })).failureKind, 'manual-orchestration-only');
});


test('decision reply token limit is bound and malformed or legacy evidence is refused', async () => {
  const decision = { ...full, decisionReply: true, maxTokens: 96000 };
  let stored = null;
  const storeFactory = async () => ({ read: () => stored, write: value => { stored = value; } });
  const bind = value => bindAlertResponseReservation(identity, { ...ownerDependencies(value), storeFactory });
  assert.equal((await bind(decision)).ok, true);
  assert.equal(stored.schemaVersion, 2);
  assert.equal((await bind({ ...decision, maxTokens: 95000 })).failureKind, 'alert-reservation-conflict');
  for (const patch of [{ maxTokens: 96001 }, { maxTokens: null }, { maxTurns: 9 },
    { decisionReply: false }, { maxBudgetUsd: -1 }, { role: undefined }]) {
    assert.equal((await bind({ ...decision, ...patch })).launchPrevented, true);
  }
  const legacy = { ...stored, schemaVersion: 1 };
  stored = legacy;
  assert.equal((await bind(decision)).launchPrevented, true);
  assert.deepEqual(stored, legacy);
});


test('exact local alert request verification rejects payload changes without exposing the task', async () => {
  const prompt = 'synthetic private alert task';
  const taskDigest = createHash('sha256').update(prompt).digest('hex');
  const r = { ...full, taskDigest, decisionReply: true, maxTokens: 96000, maxBudgetUsd: 2 };
  const request = { agent: r.agent, cwd: r.workspace, prompt, model: r.model,
    backgroundKey: key, priority: 'critical', permissions: r.permissions,
    maxTurns: r.maxTurns, maxTokens: r.maxTokens, maxBudgetUsd: 2, role: 'repair' };
  const verify = (value, owner = r) => inspectAlertResponseRequest(identity, value, ownerDependencies(owner));
  assert.deepEqual(await verify(request), { ok: true, inspectionOnly: true, job: r.job, taskDigest });
  for (const patch of [{ prompt: 'different' }, { model: 'different' }, { cwd: '/other' },
    { agent: 'claude' }, { backgroundKey: 'a'.repeat(32) }, { maxTurns: 9 },
    { maxTokens: 95000 }, { maxBudgetUsd: 3 }, { role: 'review' },
    { permissions: { ...r.permissions, write: true } }, { node: 'remote' }, { allowUnknownAuth: true },
    { fallbackModel: 'other' }, { resultSchema: '/fixture/schema.json' }]) {
    const result = await verify({ ...request, ...patch });
    assert.equal(result.launchPrevented, true);
    assert.equal(JSON.stringify(result).includes(prompt), false);
  }
  assert.equal((await verify(request, { ...r, decisionReply: false })).launchPrevented, true);
  const hold = { ok: false, failureKind: 'manual-orchestration-only', launchPrevented: true };
  assert.deepEqual(await inspectAlertResponseRequest(identity, request, {
    manualRefusal: async () => hold, loadOwner: () => assert.fail('must not load owner'),
  }), hold);
});

test('structured alert response accepts only the fixed result schema', async () => {
  const prompt = 'synthetic structured task';
  const r = { ...full, taskDigest: createHash('sha256').update(prompt).digest('hex') };
  const schema = { type: 'object', additionalProperties: false, required: ['resolution', 'summary', 'evidence'],
    properties: { resolution: { type: 'string', enum: ['resolved', 'blocked', 'retry'] },
      summary: { type: 'string', minLength: 1, maxLength: 500 },
      evidence: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 500 } } } };
  const request = { agent: r.agent, cwd: r.workspace, prompt, model: r.model,
    backgroundKey: key, priority: 'critical', permissions: r.permissions, maxTurns: r.maxTurns,
    role: 'repair', resultSchema: schema };
  const verify = value => inspectAlertResponseRequest(identity, value, ownerDependencies(r));
  assert.equal((await verify(request)).ok, true);
  for (const value of [true, '/fixture/schema.json', { ...schema, additionalProperties: true }]) {
    assert.equal((await verify({ ...request, resultSchema: value })).launchPrevented, true);
  }
});


const claimFixture = () => {
  const prompt = 'synthetic one-time intake claim';
  const owner = { ...full, decisionReply: true, maxTokens: 96000,
    taskDigest: createHash('sha256').update(prompt).digest('hex') };
  const request = { agent: owner.agent, cwd: owner.workspace, prompt, model: owner.model,
    backgroundKey: key, priority: 'critical', permissions: owner.permissions,
    maxTurns: owner.maxTurns, maxTokens: owner.maxTokens, role: 'repair' };
  return { owner, request };
};

test('one owner snapshot is used for exact verification and one-shot claim', async () => {
  const { owner, request } = claimFixture();
  let reads = 0, stored = null, writes = 0;
  const deps = { ...ownerDependencies(owner),
    loadOwner: async () => ({ readReservedAlertResponse: async () => { reads++; return owner; } }),
    storeFactory: async () => ({ read: () => stored, write: value => { writes++; stored = value; } }) };
  const first = await claimAlertResponseIntake(identity, request, deps);
  assert.equal(first.ok, true);
  assert.equal(first.claimed, true);
  assert.equal(first.inspectionOnly, true);
  assert.equal(reads, 1);
  assert.equal(writes, 1);
  assert.ok(stored.claimedAt);
  assert.equal(JSON.stringify(stored).includes(request.prompt), false);
  const again = await claimAlertResponseIntake(identity, request, deps);
  assert.equal(again.claimed, false);
  assert.equal(again.reused, true);
  assert.equal(writes, 1);
  assert.equal((await claimAlertResponseIntake(identity, { ...request, prompt: 'tampered' }, deps)).launchPrevented, true);
  assert.equal(writes, 1);
});

test('competing claims and preexisting unclaimed jobs never create a second first claim', async () => {
  const { owner, request } = claimFixture();
  let stored = null, writes = 0;
  const deps = { ...ownerDependencies(owner),
    storeFactory: async () => ({
      read: () => stored,
      write: value => { writes++; stored = value; throw new Error('version conflict'); },
    }) };
  const raced = await claimAlertResponseIntake(identity, request, deps);
  assert.equal(raced.ok, true);
  assert.equal(raced.claimed, false);
  assert.equal(raced.reused, true);
  assert.equal(writes, 1);
  const before = { ...stored };
  delete before.claimedAt;
  stored = before;
  assert.equal((await claimAlertResponseIntake(identity, request, { ...deps, jobExists: () => true })).launchPrevented, true);
  assert.equal(writes, 1);
  stored = { ...before, claimedAt: false };
  assert.equal((await claimAlertResponseIntake(identity, request, deps)).launchPrevented, true);
  assert.equal(writes, 1);
});

test('manual hold is rechecked before intake persistence', async () => {
  const { owner, request } = claimFixture();
  let checks = 0;
  const hold = { ok: false, failureKind: 'manual-orchestration-only', launchPrevented: true };
  const deps = { ...ownerDependencies(owner),
    manualRefusal: async () => ++checks === 1 ? null : hold,
    storeFactory: () => assert.fail('must not access store after hold') };
  assert.deepEqual(await claimAlertResponseIntake(identity, request, deps), hold);
  assert.equal(checks, 2);
});


test('native isolated reservation store retains exactly one first intake claim', async () => {
  const { owner, request } = claimFixture();
  const unique = { ...identity, attemptId: 'e'.repeat(32) };
  const uniqueKey = createHash('sha256').update(unique.attemptId + ':' + unique.agent).digest('hex').slice(0, 32);
  const uniqueOwner = { ...owner, ...unique, backgroundKey: uniqueKey, job: 'request-' + uniqueKey };
  const uniqueRequest = { ...request, backgroundKey: uniqueKey };
  const claim = () => claimAlertResponseIntake(unique, uniqueRequest, ownerDependencies(uniqueOwner));
  const results = await Promise.all([claim(), claim(), claim()]);
  assert.equal(results.filter(r => r.ok && r.claimed).length, 1);
  assert.equal(results.filter(r => r.ok && !r.claimed && r.reused).length, 2);
  assert.ok(results.every(r => r.inspectionOnly && r.job === uniqueOwner.job));
});


function detachedFixture() {
  const { owner, request } = claimFixture();
  let stored = null;
  const deps = { ...ownerDependencies(owner),
    storeFactory: async () => ({ read: () => stored, write: value => { stored = value; } }) };
  return { owner, request, deps, stored: () => stored };
}

test('detached alert handoff consumes a claim once and binds the normalized local dispatch', async () => {
  const { owner, request, deps, stored } = detachedFixture();
  const claim = await claimAlertResponseIntake(identity, request, deps);
  const selection = { cwd: request.cwd, exactModel: request.model, alertResponse: { identity, digest: claim.digest } };
  const payload = { request, controls: {}, selection };
  const consumed = await consumeDetachedAlertIntake(payload, owner.job, deps);
  assert.equal(consumed.ok, true);
  assert.equal(consumed.dispatch.includedPlanOnly, true);
  assert.equal(consumed.dispatch.queueIfExhausted, false);
  assert.ok(stored().consumedAt);
  assert.equal(JSON.stringify(stored()).includes(request.prompt), false);
  assert.equal(takeConsumedAlertIntake({ ...consumed.receipt }, owner.job, selection, consumed.dispatch), false);
  assert.equal(takeConsumedAlertIntake(consumed.receipt, owner.job, selection, { ...consumed.dispatch, model: 'changed' }), false);
  assert.equal(takeConsumedAlertIntake(consumed.receipt, owner.job, selection, consumed.dispatch), true);
  assert.equal(takeConsumedAlertIntake(consumed.receipt, owner.job, selection, consumed.dispatch), false);
  assert.equal((await consumeDetachedAlertIntake(payload, owner.job, deps)).launchPrevented, true);
});

test('detached alert handoff refuses changed owner, altered payload, missing claim and active hold', async () => {
  const { owner, request, deps, stored } = detachedFixture();
  const claim = await claimAlertResponseIntake(identity, request, deps);
  const selection = { cwd: request.cwd, exactModel: request.model, alertResponse: { identity, digest: claim.digest } };
  const payload = { request, controls: {}, selection };
  for (const changed of [
    { ...payload, controls: { maxTurns: 50 } },
    { ...payload, model: 'other' },
    { ...payload, request: { ...request, node: 'remote' } },
    { ...payload, selection: { ...selection, applicationScratch: true } },
    { ...payload, selection: { ...selection, alertResponse: { ...selection.alertResponse, digest: 'f'.repeat(64) } } },
  ]) {
    assert.equal((await consumeDetachedAlertIntake(changed, owner.job, deps)).launchPrevented, true);
  }
  assert.equal((await consumeDetachedAlertIntake(payload, 'request-' + 'f'.repeat(32), deps)).launchPrevented, true);
  assert.equal((await consumeDetachedAlertIntake(payload, owner.job, {
    ...deps, loadOwner: async () => ({ readReservedAlertResponse: async () => ({ ...owner, ownerProject: 'changed' }) }),
  })).launchPrevented, true);
  assert.equal((await consumeDetachedAlertIntake(payload, owner.job, {
    ...deps, storeFactory: async () => ({ read: () => null, write: () => assert.fail('must not write') }),
  })).launchPrevented, true);
  const hold = { ok: false, failureKind: 'manual-orchestration-only', launchPrevented: true };
  assert.deepEqual(await consumeDetachedAlertIntake(payload, owner.job, {
    ...deps, manualRefusal: async () => hold,
  }), hold);
  assert.equal(stored().consumedAt, undefined);
});

test('a serialized alert receipt cannot enter the generic dispatch or replay path', async () => {
  const { runDispatch } = await import('../src/background-dispatch.mjs');
  const { owner, request } = claimFixture();
  const selection = { cwd: request.cwd, exactModel: request.model, alertResponse: { identity, digest: 'f'.repeat(64) } };
  const result = await runDispatch(request, { jobId: owner.job, selection, alertIntake: { ok: true, job: owner.job } });
  assert.equal(result.failureKind, 'alert-intake-unavailable');
  assert.equal(result.launchPrevented, true);
  assert.equal((await runDispatch(request, { jobId: owner.job, selection, retryId: owner.job })).launchPrevented, true);
});


test('native alert submission launches only a fresh exact owner claim and reuses only a matching worker receipt', async () => {
  const { submitAlertResponse } = await import('../src/jobs-service.mjs');
  const { isOrchestratorContext } = await import('../src/submission-guard.mjs');
  const { owner, request, deps } = detachedFixture();
  let receipt = null, launches = 0;
  const options = { manualRefusal: async () => null, claimDependencies: deps,
    loadOwner: async () => ({ buildReservedAlertRequest: async () => request, readReservedAlertResponse: async () => owner }),
    lookup: () => receipt, launch: async (body, { selection }) => {
      launches++;
      assert.equal(isOrchestratorContext(), true);
      assert.deepEqual(body, request);
      assert.equal(selection.exactModel, request.model);
      const consumed = await consumeDetachedAlertIntake({ request: body, controls: {}, selection }, owner.job, deps);
      assert.equal(consumed.ok, true);
      receipt = { record: { job: owner.job, alertIntakeDigest: selection.alertResponse.digest }, log: '/fixture/job.log' };
      return { ok: true, job: owner.job };
    } };
  const first = await submitAlertResponse(identity, options);
  assert.deepEqual(first, { ok: true, job: owner.job, log: '/fixture/job.log' });
  assert.equal((await submitAlertResponse(identity, options)).reused, true);
  receipt.record.alertIntakeDigest = 'f'.repeat(64);
  assert.equal((await submitAlertResponse(identity, options)).unconfirmed, true);
  assert.equal(launches, 1);
  const hold = { ok: false, launchPrevented: true, failureKind: 'manual-orchestration-only' };
  assert.deepEqual(await submitAlertResponse(identity, { ...options, manualRefusal: async () => hold,
    loadOwner: () => assert.fail('must not read owner under hold') }), hold);
});

test('an uncertain native launch retains the exact claimed job and cannot submit a second worker', async () => {
  const { submitAlertResponse } = await import('../src/jobs-service.mjs');
  const { owner, request, deps } = detachedFixture();
  let launches = 0;
  const options = { manualRefusal: async () => null, claimDependencies: deps,
    loadOwner: async () => ({ buildReservedAlertRequest: async () => request, readReservedAlertResponse: async () => owner }),
    lookup: () => null, launch: async () => { launches++; throw new Error('synthetic transport failure'); } };
  for (let i = 0; i < 2; i++) {
    const result = await submitAlertResponse(identity, options);
    assert.equal(result.unconfirmed, true);
    assert.equal(result.job, owner.job);
    assert.equal(result.launchPrevented, undefined);
  }
  assert.equal(launches, 1);
});
