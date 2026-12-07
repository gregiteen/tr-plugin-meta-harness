import { dispatchAgent } from './probe-session.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyPlanProblems, bindAgyPlan, includedAdmission, readIncludedPolicy, INCLUDED_AGENTS } from '../src/included-usage.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { resolvePool } from '../src/pool.mjs';
import { AGY_PAID_ENV, AGY_PLAN_ARGS, INCLUDED_BILLING } from '../src/worker.mjs';

const cwd = process.cwd();
const bound = { enabled: true, claude: null, agy: { plan: 'google-personal', boundAt: new Date().toISOString() } };
const settings = value => ({ read: () => JSON.stringify(value) });
const missing = { read: () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); } };

test('Antigravity settings on defaults select the personal Google plan', () => {
  assert.deepEqual(agyPlanProblems(missing), []);
  assert.deepEqual(agyPlanProblems(settings({ agentMode: 'auto', modelProvider: '', useG1Credits: false })), []);
});

test('each paid Antigravity route is named, and an unreadable file is not trusted', () => {
  assert.match(agyPlanProblems(settings({ modelProvider: 'gemini' }))[0], /model provider, which bills an API key/);
  assert.match(agyPlanProblems(settings({ useG1Credits: true }))[0], /paid AI credits/);
  assert.match(agyPlanProblems(settings({ gcp: { project: 'p' } }))[0], /Google Cloud project/);
  assert.equal(agyPlanProblems(settings({ modelProvider: 'gemini', useG1Credits: true, gcp: { project: 'p' } })).length, 3);
  assert.match(agyPlanProblems({ read: () => 'not json' })[0], /billing route is unknown/);
  assert.match(agyPlanProblems(settings([]))[0], /billing route is unknown/);
});

test('an unbound Antigravity is refused with the command that binds it', async () => {
  assert.ok(INCLUDED_AGENTS.includes('agy'));
  const admission = await includedAdmission('agy', cwd, { enabled: true, claude: null }, { receipts: async () => [] });
  assert.equal(admission.ok, false);
  assert.equal(admission.failureKind, 'billing-policy');
  assert.match(admission.error, /included-bind-agy/);
  const direct = await dispatchWithReceipt({ agent: 'agy', cwd, prompt: 'do not run' }, {
    usagePolicy: async () => ({ enabled: true, claude: null }), dispatchFn: () => assert.fail('unbound Antigravity launched'),
  });
  assert.equal(direct.launchPrevented, true);
  assert.equal(direct.failureKind, 'billing-policy');
});

test('a bound Antigravity is admitted, and refused again when its settings turn to a paid route', async () => {
  const receipts = async () => [];
  assert.deepEqual(await includedAdmission('agy', cwd, bound, { receipts, agy: () => [] }), { ok: true, agy: { plan: 'google-personal' } });
  const paid = await includedAdmission('agy', cwd, bound, { receipts, agy: () => agyPlanProblems(settings({ useG1Credits: true })) });
  assert.equal(paid.ok, false);
  assert.equal(paid.failureKind, 'billing-policy');
  assert.match(paid.error, /paid AI credits/);
});

test('dispatch carries the plan binding to the launch', async () => {
  const result = await dispatchWithReceipt({ agent: 'agy', cwd, prompt: 'plan probe', permissions: { write: false }, isolated: true }, {
    usagePolicy: async () => bound,
    admit: (agent, directory, policy) => includedAdmission(agent, directory, policy, { receipts: async () => [], agy: () => [] }),
    dispatchFn: async request => { assert.deepEqual(request[INCLUDED_BILLING].agy, { plan: 'google-personal' }); return { ok: true, exitCode: 0 }; },
    record: async receipt => { assert.equal(receipt.billingMode, 'included'); assert.equal(receipt.harness, 'agy'); return { id: 'agy-receipt' }; },
  });
  assert.equal(result.ok, true);
  assert.equal(result.billingMode, 'included');
});

test('binding refuses a paid setting and a missing CLI, then records the plan', async () => {
  await assert.rejects(bindAgyPlan({ find: () => null, problems: () => [] }), /not installed/);
  await assert.rejects(bindAgyPlan({ find: () => '/bin/agy', problems: () => agyPlanProblems(settings({ modelProvider: 'gemini' })) }), /bills an API key/);
  assert.equal((await readIncludedPolicy()).agy, undefined);
  const status = await bindAgyPlan({ find: () => '/bin/agy', problems: () => [], now: Date.parse('2026-12-01T08:00:00Z') });
  assert.deepEqual(status.agy, { plan: 'google-personal', boundAt: '2026-12-01T08:00:00.000Z' });
  assert.equal(status.enabled, true);
  assert.deepEqual((await readIncludedPolicy()).agy, status.agy);
});

test('routing offers a bound Antigravity and names why an unbound one is left out', async () => {
  const inspect = async () => ({ agents: [{ id: 'agy', installed: true, authenticated: 'unknown', versionVerified: true }] });
  const ready = await resolvePool({ policy: bound, receipts: async () => [], inspect });
  assert.deepEqual(ready.ready.map(agent => agent.id), ['agy']);
  const unbound = await resolvePool({ policy: { enabled: true, claude: null }, receipts: async () => [], inspect });
  assert.deepEqual(unbound.ready, []);
  assert.match(unbound.excluded[0].reason, /included-bind-agy/);
});

test('a plan run forces the plan settings and has no key or project to fall back on', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-agy-plan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['agy', 'total-recall']) fs.writeFileSync(path.join(root, name), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const paid = Object.fromEntries(AGY_PAID_ENV.map(name => [name, 'must-not-reach-the-agent']));
  let launch;
  const probe = async (binary, args, options = {}) => {
    if (path.basename(binary) === 'agy' && args[0] === '--version') return { exitCode: 0, stdout: 'agy 1.5.20', stderr: '' };
    if (path.basename(binary) === 'agy') { launch = { args, env: options.env }; return { exitCode: 0, stdout: JSON.stringify({ response: 'done' }), stderr: '' }; }
    return { exitCode: 0, stdout: '{}', stderr: '' };
  };
  const result = await dispatchAgent({ agent: 'agy', cwd: root, prompt: 'plan probe', permissions: { write: true }, [INCLUDED_BILLING]: { agy: { plan: 'google-personal' } } },
    { probe, env: { PATH: root, HOME: root, ...paid }, bootstrap: async request => request.prompt });
  assert.ok(launch, JSON.stringify(result));
  assert.deepEqual(launch.args.slice(0, 2), AGY_PLAN_ARGS);
  assert.deepEqual(JSON.parse(launch.args[1]), { modelProvider: '', useG1Credits: false });
  for (const name of AGY_PAID_ENV) assert.equal(launch.env[name], undefined, `${name} reached the agent`);
  assert.equal(launch.env.TR_META_HARNESS_RUN, '1');
});

test('an included route without the plan binding does not launch Antigravity', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-agy-unbound-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'agy'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await assert.rejects(dispatchAgent({ agent: 'agy', cwd: root, prompt: 'no', [INCLUDED_BILLING]: {} },
    { probe: () => assert.fail('launched'), env: { PATH: root, HOME: root }, bootstrap: async request => request.prompt }), /not bound to a Google plan/);
});
