import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectAlertResponseOwner, bindAlertResponseReservation } from '../src/alert-response-owner.mjs';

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
  ownerProject: 'fixture', model: 'fixture-model', taskDigest: 'c'.repeat(64), maxTurns: 5 };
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
