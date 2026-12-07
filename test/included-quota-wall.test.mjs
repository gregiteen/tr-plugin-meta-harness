import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindClaudeMaxPlan, includedAdmission, readIncludedPolicy } from '../src/included-usage.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { listIncludedJobs } from '../src/usage-queue.mjs';
import { activeQuotaWalls, includedBillingReceipts, readReceipts, recordRunReceipt, STORED_QUOTA_MESSAGE } from '../src/learner.mjs';
import { resolvePool } from '../src/pool.mjs';
import { decisionFixture } from './decision-fixture.mjs';
import { inspectQuotas, routeTask } from '../src/router.mjs';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-quota-wall-'));
test.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
const TASK = 'Refactor the encryption and authentication layer across every module';
// A task the router gives codex when both included harnesses are ready, so the route-time probe runs.
const fixture = decisionFixture();
const CODEX_TASK = 'Rename the config loader helper';
const fleet = () => ({ ok: true, nodes: [] });
const inspect = async () => ({ agents: ['codex', 'claude'].map(id => ({ id, installed: true, authenticated: true, version: '1', versionVerified: true })) });
const reset = () => new Date(Date.now() + 6 * 3600_000).toISOString();
const quotaRefusal = extra => ({ id: `run-${Math.random().toString(36).slice(2)}`, timestamp: new Date().toISOString(), harness: 'codex',
  success: false, failureKind: 'quota', error: 'Codex has reached an included usage limit.', resetsAt: reset(), ...extra });

async function enabledPolicy() {
  const organization = 'fixture-max-organization';
  await bindClaudeMaxPlan({ organization, usageCreditsEnabled: false }, { readOrganization: async () => organization });
  return readIncludedPolicy();
}

/** Every included route reader agrees: codex is exhausted, out of the pool, refused at admission, and claude is chosen. */
async function assertCodexWalled(policy, receipts) {
  const { quotas } = await inspectQuotas({ policy, inspect, fleet, receipts });
  assert.equal(quotas.codex.status, 'exhausted');
  assert.equal(quotas.claude.status, 'ready');
  const pool = await resolvePool({ policy, inspect, receipts });
  assert.deepEqual(pool.ready.map(agent => agent.id), ['claude']);
  const excluded = pool.excluded.find(row => row.harness === 'codex');
  assert.equal(excluded.failureKind, 'quota');
  assert.match(excluded.reason, /out of quota/);
  const admission = await includedAdmission('codex', cwd, policy, { receipts, codex: () => assert.fail('a walled harness was probed') });
  assert.equal(admission.failureKind, 'quota');
  const route = await routeTask(TASK, { ...fixture, inspect, fleet, receipts });
  assert.equal(route.selected, 'claude');
}

test('included receipts keep included runs and legacy quota refusals, never other billing', () => {
  const included = { harness: 'codex', success: true, billingMode: 'included' };
  const legacy = { harness: 'codex', success: false, failureKind: 'quota' };
  const openRouter = { harness: 'pi', success: false, failureKind: 'quota', billingMode: 'openrouter' };
  const unbilled = { harness: 'codex', success: true };
  assert.deepEqual(includedBillingReceipts([included, legacy, openRouter, unbilled]), [included, legacy]);
});

test('a refused included launch records its billing, and that wall routes away from codex until a success clears it', async () => {
  const policy = await enabledPolicy();
  const result = await dispatchWithReceipt({ agent: 'codex', cwd, prompt: 'build the plugin', permissions: { read: true } }, {
    role: 'Dispatch', record: recordRunReceipt, usagePolicy: async () => policy,
    admit: async () => ({ ok: false, failureKind: 'quota', error: 'Codex has reached an included usage limit.', resetsAt: reset() }),
    dispatchFn: () => assert.fail('quota-blocked request launched'),
  });
  assert.equal(result.launchPrevented, true);
  const wall = (await readReceipts()).findLast(run => run.harness === 'codex');
  assert.equal(wall.failureKind, 'quota');
  assert.equal(wall.billingMode, 'included');
  await assertCodexWalled(policy, readReceipts);

  await recordRunReceipt({ harness: 'codex', task: 'x', success: true, billingMode: 'included' });
  const { quotas } = await inspectQuotas({ policy, inspect, fleet });
  assert.equal(quotas.codex.status, 'ready');
  assert.ok((await resolvePool({ policy, inspect })).ready.some(agent => agent.id === 'codex'));
});

test('a quota refusal recorded before refusals carried billing still walls the included harness', async () => {
  const policy = await enabledPolicy();
  await assertCodexWalled(policy, async () => [quotaRefusal()]);
});

test('quota-held internal reasoning records the wall without creating a second waiting job', async () => {
  const policy = await enabledPolicy();
  const before = await listIncludedJobs();
  const result = await dispatchWithReceipt({
    agent: 'codex', cwd, prompt: 'review the transcript', permissions: { read: true }, internalReasoning: true,
  }, {
    role: 'Reasoning', record: recordRunReceipt, usagePolicy: async () => policy,
    admit: async () => ({ ok: false, failureKind: 'quota', error: 'Codex has reached an included usage limit.', resetsAt: reset() }),
    dispatchFn: () => assert.fail('quota-blocked reasoning launched'),
  });
  assert.equal(result.failureKind, 'quota');
  assert.equal(result.queued, undefined);
  assert.deepEqual(await listIncludedJobs(), before);
  const receipt = (await readReceipts()).at(-1);
  assert.equal(receipt.failureKind, 'quota');
  assert.equal(receipt.billingMode, 'included');
});

test('an OpenRouter-billed quota refusal does not wall an included harness', async () => {
  const policy = await enabledPolicy();
  const receipts = async () => [quotaRefusal({ billingMode: 'openrouter' })];
  const { quotas } = await inspectQuotas({ policy, inspect, fleet, receipts });
  assert.equal(quotas.codex.status, 'ready');
  const pool = await resolvePool({ policy, inspect, receipts });
  assert.deepEqual(pool.ready.map(agent => agent.id).sort(), ['claude', 'codex']);
  const admission = await includedAdmission('codex', cwd, policy, { receipts, codex: async () => ({ ok: true }) });
  assert.equal(admission.ok, true);
});

test('a route about to choose codex asks for its allowance, and a quota answer walls it for later routes', async () => {
  await enabledPolicy();
  const recorded = [];
  const receipts = async () => recorded.map(row => ({ id: `run-${recorded.indexOf(row)}`, timestamp: new Date().toISOString(), ...row }));
  const resetsAt = reset();
  const answer = { ok: false, failureKind: 'quota', error: 'Codex has reached an included usage limit.', resetsAt };
  const route = await routeTask(CODEX_TASK, { ...fixture, inspect, fleet, receipts, codexAllowance: async () => answer,
    recordReceipt: async row => { recorded.push(row); return row; } });
  assert.equal(route.selected, 'claude');
  assert.deepEqual(route.excluded.find(row => row.harness === 'codex'),
    { harness: 'codex', reason: answer.error, failureKind: 'quota', resetsAt });
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].billingMode, 'included');
  assert.equal(recorded[0].resetsAt, resetsAt);
  const next = await routeTask(CODEX_TASK, { ...fixture, inspect, fleet, receipts, codexAllowance: () => assert.fail('a walled harness was asked again') });
  assert.equal(next.selected, 'claude');
});

test('a route admits Codex only when its probe verifies allowance', async () => {
  await enabledPolicy();
  for (const answer of [{ ok: true }, { ok: false, failureKind: 'billing-policy', error: 'The Codex account could not be read.' }]) {
    const route = await routeTask(CODEX_TASK, { ...fixture, inspect, fleet, receipts: async () => [], codexAllowance: async () => answer,
      recordReceipt: () => assert.fail('a wall was recorded without a quota answer') });
    assert.equal(route.selected, answer.ok ? 'codex' : 'claude');
  }
});

test('a route never probes or defers to a harness outside the current profile or stage', async () => {
  const resetsAt = reset();
  const configuration = { routingProfiles: JSON.stringify({ default: [
    { harness: 'codex', model: 'codex-fixture-model' },
  ] }) };
  const policy = { enabled: true, claudePlan: { organization: 'fixture-max-organization' } };
  const base = { ...fixture, configuration, policy, inspect, fleet };
  const admit = async harness => {
    assert.equal(harness, 'codex');
    return { ok: true };
  };

  const initial = await routeTask(CODEX_TASK, { ...base, admit });
  assert.equal(initial.selected, 'codex');
  assert.deepEqual(initial.candidates, [{ harness: 'codex', model: 'codex-fixture-model' }]);

  const stage = { ...base, excludeHarnesses: ['codex'], admit: () => assert.fail('a harness outside the stage was probed') };
  const quotaReceipts = [
    quotaRefusal({ harness: 'claude', billingMode: 'included', resetsAt }),
    quotaRefusal({ billingMode: 'included', resetsAt }),
  ];
  for (const receipts of [async () => [], async () => quotaReceipts]) {
    const route = await routeTask(CODEX_TASK, { ...stage, receipts });
    assert.equal(route.selected, null);
    assert.equal(route.failureKind, 'not-ready');
    assert.equal(route.deferred, null);
  }
});

test('with no included harness ready, a route selects none and defers to the quota reset, never the catalog', async () => {
  await enabledPolicy();
  // Claude is not signed in; Codex is the only ready harness, and it is out of quota.
  const codexOnly = async () => ({ agents: [
    { id: 'codex', installed: true, authenticated: true, version: '1', versionVerified: true },
    { id: 'claude', installed: true, authenticated: false, version: '1', versionVerified: true },
    { id: 'pi', installed: true, authenticated: true, version: '1', versionVerified: true },
  ] });
  const resetsAt = reset();
  const configuration = { routingProfiles: JSON.stringify({ default: [{ harness: 'codex', model: 'codex-fixture-model' }] }) };
  const probed = await routeTask(CODEX_TASK, { configuration, inspect: codexOnly, fleet, receipts: async () => [],
    codexAllowance: async () => ({ ok: false, failureKind: 'quota', error: 'Codex has reached an included usage limit.', resetsAt }),
    recordReceipt: async row => row });
  const walled = await routeTask(TASK, { configuration, inspect: codexOnly, fleet, receipts: async () => [quotaRefusal({ billingMode: 'included', resetsAt })],
    codexAllowance: () => assert.fail('a walled harness was asked again') });
  for (const route of [probed, walled]) {
    assert.equal(route.ok, false);
    assert.equal(route.selected, null);
    assert.deepEqual(route.candidates, []);
    assert.equal(route.deferred?.harness, 'codex');
    assert.equal(route.deferred?.failureKind, 'quota');
  }
});

test('stored quota refusals cannot renew a provider wall', async () => {
  const policy = await enabledPolicy();
  const now = Date.now();
  const observed = quotaRefusal({ timestamp: new Date(now - 20 * 60_000).toISOString(), resetsAt: null });
  const echo = quotaRefusal({ error: STORED_QUOTA_MESSAGE, resetsAt: null });
  const receipts = async () => [observed, echo];
  assert.equal(activeQuotaWalls(await receipts(), now).codex.observedAt, observed.timestamp);
  assert.deepEqual(activeQuotaWalls(await receipts(), now + 60 * 60_000), {});
  const admission = await includedAdmission('codex', cwd, policy, { receipts, codex: () => assert.fail('fresh wall was probed') });
  assert.equal(admission.fromWall, true);
  const result = await dispatchWithReceipt({ agent: 'codex', cwd, prompt: CODEX_TASK, permissions: { read: true }, internalReasoning: true }, {
    role: 'Reasoning', record: () => assert.fail('stored refusal was recorded'), usagePolicy: async () => policy,
    enforceBreaker: async () => {}, admit: async () => admission, dispatchFn: () => assert.fail('walled request launched'),
  });
  assert.equal(result.launchPrevented, true);
});

test('stale quota evidence permits new admission without claiming the provider recovered', async () => {
  const policy = await enabledPolicy();
  const receipts = async () => [quotaRefusal({ timestamp: new Date(Date.now() - 31 * 60_000).toISOString() })];
  const { quotas } = await inspectQuotas({ policy, inspect, fleet, receipts });
  assert.equal(quotas.codex.status, 'unverified');
  assert.match(quotas.codex.quotaNote, /admission recheck/);
  assert.ok((await resolvePool({ policy, inspect, receipts })).ready.some(agent => agent.id === 'codex'));
  const allowed = await includedAdmission('codex', cwd, policy, { receipts, codex: async () => ({ ok: true }) });
  assert.equal(allowed.ok, true);
  const newRefusal = { ok: false, failureKind: 'quota', resetsAt: reset(), error: 'Verified quota is still exhausted.' };
  assert.equal(await includedAdmission('codex', cwd, policy, { receipts, codex: async () => newRefusal }), newRefusal);
});

test('a reported Claude reset stays in force after the allowance recheck window', async () => {
  const policy = await enabledPolicy();
  const resetsAt = reset();
  const receipts = async () => [quotaRefusal({
    harness: 'claude', timestamp: new Date(Date.now() - 31 * 60_000).toISOString(), resetsAt,
  })];
  const { quotas } = await inspectQuotas({ policy, inspect, fleet, receipts });
  assert.equal(quotas.claude.status, 'exhausted');
  assert.equal(quotas.claude.resetsAt, resetsAt);
  const pool = await resolvePool({ policy, inspect, receipts });
  assert.equal(pool.ready.some(row => row.id === 'claude'), false);
  const refused = await includedAdmission('claude', cwd, policy, { receipts });
  assert.equal(refused.fromWall, true);
  assert.equal(refused.resetsAt, resetsAt);
});

test('a later successful included run clears a legacy wall', async () => {
  const policy = await enabledPolicy();
  const receipts = async () => [quotaRefusal(), { harness: 'codex', timestamp: new Date().toISOString(), success: true, billingMode: 'included' }];
  const { quotas } = await inspectQuotas({ policy, inspect, fleet, receipts });
  assert.equal(quotas.codex.status, 'ready');
  assert.ok((await resolvePool({ policy, inspect, receipts })).ready.some(agent => agent.id === 'codex'));
});
