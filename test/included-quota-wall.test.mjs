import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindClaudeMaxPlan, includedAdmission, readIncludedPolicy } from '../src/included-usage.mjs';
import { dispatchWithReceipt } from '../src/dispatch.mjs';
import { includedBillingReceipts, readReceipts, recordRunReceipt } from '../src/learner.mjs';
import { resolvePool } from '../src/pool.mjs';
import { inspectQuotas, routeTask } from '../src/router.mjs';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-quota-wall-'));
test.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
const TASK = 'Refactor the encryption and authentication layer across every module';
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
  const route = await routeTask(TASK, { inspect, fleet, receipts });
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

test('a later successful included run clears a legacy wall', async () => {
  const policy = await enabledPolicy();
  const receipts = async () => [quotaRefusal(), { harness: 'codex', timestamp: new Date().toISOString(), success: true, billingMode: 'included' }];
  const { quotas } = await inspectQuotas({ policy, inspect, fleet, receipts });
  assert.equal(quotas.codex.status, 'ready');
  assert.ok((await resolvePool({ policy, inspect, receipts })).ready.some(agent => agent.id === 'codex'));
});
