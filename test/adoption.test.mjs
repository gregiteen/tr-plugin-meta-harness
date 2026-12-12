import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectFleetAdoption, inspectLocalAdoption } from '../src/adoption.mjs';
import { verifiedHarnesses } from '../src/worker.mjs';
import { recordRunReceipt, readReceipts } from '../src/learner.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';

const agent = (id, extra = {}) => ({ id, name: id, installed: true, authenticated: 'unknown', ...extra });
const run = (id, harness, minute, extra = {}) => ({
  id, harness, timestamp: `2026-11-07T07:${minute}:00.000Z`,
  node: 'local', success: true, exitCode: 0, task: 'private prompt', ...extra,
});

test('adoption distinguishes local completed runs, native hook activity and current login', async () => {
  const report = await inspectLocalAdoption({
    inspect: async () => ({ agents: [agent('codex', { authenticated: false }), agent('claude'), agent('cline'), agent('pi', { installed: false })] }),
    receipts: async () => [
      run('remote', 'claude', '14', { node: 'another-host' }),
      run('missing-exit', 'cline', '13', { exitCode: null }),
      run('finished', 'codex', '12'),
      run('auth-failed', 'codex', '15', { success: false, exitCode: 1, failureKind: 'auth', error: 'private failure text' }),
      run('older', 'codex', '10'),
    ],
    preflight: async ([op]) => op !== 'report' ? assert.fail(`unexpected preflight ${op}`) : {
      adapters: [
        { id: 'codex', verification: { installed: true, exercised: true, level: 'enforced' } },
        { id: 'claude', verification: { installed: true, exercised: true, level: 'enforced' } },
        { id: 'cline', verification: { installed: false, exercised: true, level: 'not wired' } },
      ],
      compliance: { byHarness: { claude: { total: 3 } } },
    },
  });
  assert.equal(report.ok, true);
  assert.equal('routerMode' in report, false);
  const [codex, claude, cline] = report.agents;
  assert.equal(codex.authenticated, false);
  assert.equal(codex.managedRun.lastAttempt.id, 'auth-failed');
  assert.equal(codex.managedRun.lastCompleted.id, 'finished');
  assert.deepEqual(codex.nativeGate, { status: 'configured', recentDecisions: 0 });
  assert.equal(claude.managedRun.lastAttempt, null);
  assert.equal(claude.nativeGate.recentDecisions, 3);
  assert.equal(cline.nativeGate.status, 'unsupported');
  assert.equal(cline.managedRun.lastCompleted, null);
  assert.deepEqual(report.summary, { installed: 3, managedCompletions: 1, liveHookActivity: 1 });
  assert.doesNotMatch(JSON.stringify(report), /private/);
});

test('fleet adoption queries only accessible peers and requires a report from their installed owner', async () => {
  const visited = [];
  const nodes = [
    { id: 'here', self: true }, { id: 'ready', online: true, accessConfigured: true },
    { id: 'old', online: true, accessConfigured: true }, { id: 'gone', online: false },
    { id: 'phone', online: true, accessConfigured: false },
  ];
  const report = await inspectFleetAdoption({
    inventory: async () => ({ nodes }),
    readLocal: async () => ({ ok: true, pluginVersion: '0.0.2', agents: [] }),
    execute: async (node, request) => {
      visited.push(node);
      assert.deepEqual(request.argv, ['total-recall', 'meta-harness', 'adoption', '--json']);
      return node === 'ready'
        ? { ok: true, output: '{"ok":true,"pluginVersion":"0.0.1","agents":[]}' }
        : { ok: false, output: '{"ok":false,"error":"Unknown operation: adoption"}' };
    },
  });
  assert.deepEqual(visited, ['ready', 'old']);
  assert.deepEqual(report.nodes.map(row => row.status), ['inspected', 'inspected', 'update-required', 'offline', 'no-cli-access']);
  assert.equal(report.nodes[1].report.pluginVersion, '0.0.1');
  assert.equal(report.ok, false);
});


test('only the successful native attempt verifies execution; plans, gates, voids, other nodes and legacy aggregate rows do not', async () => {
  const rows = [
    run('refused', 'codex', '10', { success: false, exitCode: null, failureKind: 'quota', launchPrevented: true }),
    run('planner', 'claude', '11', { role: 'Orchestrator' }),
    run('gate', 'codex', '12', { role: 'Gate' }),
    run('remote', 'hermes', '13', { node: 'cloud' }),
    run('native', 'agy', '14', { role: 'Routed', sessionId: 'session-proof', jobId: 'job-proof' }),
    run('legacy-incomplete', 'pi', '15', { exitCode: null }),
    { harness: 'codex', orchestrator: 'claude', ok: true },
    run('voided', 'cline', '16'),
    { id: 'void-row', voids: ['voided'] },
  ];
  const verified = await verifiedHarnesses({ receipts: async () => rows });
  assert.deepEqual([...verified.keys()], ['agy']);
  assert.equal(verified.get('agy').sessionId, 'session-proof');
  const report = await inspectLocalAdoption({
    inspect: async () => ({ agents: ['codex','claude','hermes','agy','pi','cline'].map(id => agent(id)) }),
    receipts: async () => rows,
    preflight: async () => ({ adapters: [], compliance: { byHarness: {} } }),
  });
  assert.equal(report.summary.managedCompletions, 1);
  assert.equal(report.agents[0].managedRun.lastCompleted, null);
  assert.equal(report.agents[1].managedRun.lastCompleted, null);
  assert.equal(report.agents[3].managedRun.lastCompleted.id, 'native');
  assert.equal(report.agents[3].managedRun.lastCompleted.node, 'local');
  assert.equal(report.agents[3].managedRun.lastCompleted.sessionId, 'session-proof');
  assert.equal(report.agents[3].managedRun.lastCompleted.jobId, 'job-proof');
  assert.equal((await verifiedHarnesses({ receipts: async () => { throw new Error('ledger unavailable'); } })).size, 0);
});

test('native ledger persists exact session and job identity; voided receipts cannot prove execution', async () => {
  const receipt = await recordRunReceipt({ harness: 'adoption-fixture', node: 'local', role: 'Dispatch', success: true,
    exitCode: 0, sessionId: 'session-native', jobId: 'job-native' });
  const row = (await readReceipts()).find(row => row.id === receipt.id);
  assert.equal(row.sessionId, 'session-native');
  assert.equal(row.jobId, 'job-native');
  assert.equal((await verifiedHarnesses()).get('adoption-fixture').id, receipt.id);
  const { voidReceipts } = await import('../src/learner.mjs');
  await voidReceipts({ ids: [receipt.id], reason: 'fixture' });
  assert.equal((await verifiedHarnesses()).has('adoption-fixture'), false);
});

test('a direct completed dispatch persists the actual session and job identity', async () => {
  const result = await dispatchWithReceipt({ agent: 'codex', cwd: process.cwd(), prompt: 'fixture',
    jobId: 'direct-proof-job', permissions: { read: true, write: false } }, {
    role: 'Dispatch', usagePolicy: async () => ({ enabled: false }),
    dispatchFn: async () => ({ ok: true, agent: 'codex', exitCode: 0, sessionId: 'direct-proof-session' }),
  });
  assert.equal(result.ok, true);
  const receipt = (await readReceipts()).find(row => row.id === result.receiptId);
  assert.equal(receipt.jobId, 'direct-proof-job');
  assert.equal(receipt.sessionId, 'direct-proof-session');
  assert.equal(receipt.node, 'local');
});
