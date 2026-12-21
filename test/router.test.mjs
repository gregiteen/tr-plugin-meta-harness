import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decisionFixture } from './decision-fixture.mjs';
import { readCodexRateLimits, measuredWalls } from '../src/telemetry.mjs';
import { inspectQuotas, getBenchmarks, routeTask, placeLocalWork } from '../src/router.mjs';

test('inspectQuotas returns honest system memory and never fabricates subscription percentages', async () => {
  const result = await inspectQuotas({ openRouterKey: '', agyUsage: null });
  assert.equal(result.ok, true);
  assert.ok(result.quotas.system.totalMemGB > 0);
  assert.ok(result.quotas.system.freeMemGB >= 0);
  // Subscription runners report null percentages when no local telemetry file is present (never fake numbers)
  assert.equal(result.quotas.agy.billingModel, 'subscription');
  assert.equal(result.quotas.agy.rolling5hUsedPercent, null);
  assert.equal(result.quotas.metered.status, 'unconfigured');
});

test('getBenchmarks reports no figures until a sync, and local pass rates only from receipts', async () => {
  const result = await getBenchmarks({ ledger: [{ harness: 'agy', success: true, durationMs: 400 }, { harness: 'agy', success: false, failureKind: 'quota' }] });
  assert.equal(result.synced, false);
  assert.deepEqual(result.models, []);
  assert.equal(result.local.agy.total, 1);
  assert.equal(result.local.agy.passRate, 100);
});

test('quota for a remote node reports that node, or fails rather than mislabelling this machine', async () => {
  const fleet = () => ({ ok: true, nodes: [{ hostname: 'build.mesh', freeMemGB: 3.5, totalMemGB: 8, online: true }] });
  const inspectNodeFn = async () => ({ agents: [{ id: 'codex', installed: true, authenticated: true, version: '1.0.0', versionVerified: true }] });
  const report = await inspectQuotas({ node: 'build', fleet, inspectNodeFn, openRouterKey: '' });
  assert.equal(report.quotas.system.freeMemGB, 3.5);
  assert.equal(report.quotas.codex.status, 'ready');
  await assert.rejects(inspectQuotas({ node: 'absent', fleet, inspectNodeFn, openRouterKey: '' }), /No telemetry/);
});

test('Codex limits come from its session log, and an expired window no longer applies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-log-'));
  const now = 1000 * 1000;
  const line = { timestamp: 't', payload: { rate_limits: { primary: { used_percent: 100, window_minutes: 300, resets_at: 2000 }, secondary: { used_percent: 16, resets_at: 500 } } } };
  fs.mkdirSync(path.join(dir, '2026/11/05'), { recursive: true });
  fs.writeFileSync(path.join(dir, '2026/11/05/r.jsonl'), `{"type":"other"}\n${JSON.stringify(line)}\n`);
  const limits = readCodexRateLimits({ sessionsDir: dir, now });
  assert.equal(limits.primary.used_percent, 100);
  assert.equal(limits.secondary, null);
  assert.equal(measuredWalls(limits).codex.until, new Date(2000 * 1000).toISOString());
  assert.deepEqual(measuredWalls(readCodexRateLimits({ sessionsDir: dir, now: 3000 * 1000 })), {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an empty OpenRouter account blocks every harness that bills it, whatever the key shows', async () => {
  const fleet = () => ({ ok: true, nodes: [] });
  const inspect = async () => ({ agents: [{ id: 'hermes', installed: true, authenticated: 'unknown', version: '1', versionVerified: true }, { id: 'codex', installed: true, authenticated: true, version: '1', versionVerified: true }] });
  const fetchImpl = async url => new Response(JSON.stringify({ data: String(url).endsWith('/credits') ? { total_credits: 100, total_usage: 100.25 } : { usage: 1, limit: null } }));
  const { quotas } = await inspectQuotas({ fleet, inspect, fetchImpl, openRouterKey: 'k', openRouterManagementKey: 'm' });
  assert.equal(quotas.metered.creditRemainingUSD, -0.25);
  assert.equal(quotas.metered.status, 'exhausted');
  assert.equal(quotas.hermes.status, 'exhausted');
  assert.notEqual(quotas.codex.status, 'exhausted');
});

test('OpenRouter metered usagePercent uses current limit window instead of cumulative all-time usage', async () => {
  const fleet = () => ({ ok: true, nodes: [] });
  const inspect = async () => ({ agents: [] });
  const fetchImpl = async () => new Response(JSON.stringify({
    data: { usage: 47.5648, usage_weekly: 0.0663, limit: 25, limit_remaining: 24.9337, limit_reset: 'weekly' },
  }));
  const { quotas } = await inspectQuotas({ fleet, inspect, fetchImpl, openRouterKey: 'k', openRouterManagementKey: '' });
  assert.equal(quotas.metered.usagePercent, 0);
  assert.equal(quotas.metered.creditRemainingUSD, 24.9337);
});

test('placeLocalWork chooses the online machine with the most free memory', () => {
  const placement = placeLocalWork({ nodes: [{ hostname: 'a', freeMemGB: 2, online: true }, { hostname: 'b', freeMemGB: 9, online: false }, { hostname: 'c', freeMemGB: 6, online: true }, { hostname: 'd', freeMemGB: null, online: true }] });
  assert.deepEqual(placement, { node: 'c', freeMemGB: 6 });
});

test('route inspects once and reads no fleet or balance it does not use', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-route-'));
  const oldBin = process.env.TOTAL_RECALL_BIN;
  t.after(() => { process.env.TOTAL_RECALL_BIN = oldBin; fs.rmSync(dir, { recursive: true, force: true }); });
  const calls = path.join(dir, 'calls');
  const bin = path.join(dir, 'total-recall');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$*" >> "${calls}"\n`, { mode: 0o755 });
  process.env.TOTAL_RECALL_BIN = bin;
  let inspections = 0;
  const fixture = decisionFixture(['codex']);
  const inspect = async () => { inspections++; return fixture.inspect(); };
  const route = await routeTask('Refactor the billing module into two files and update every caller',
    { ...fixture, availableHarnesses: ['codex'], inspect });
  assert.notEqual(route.tier, 'local');
  assert.equal(route.selected, 'codex');
  assert.equal(route.model, 'codex-fixture-model');
  assert.equal(inspections, 1);
  assert.equal(fs.existsSync(calls), false, 'route must not run system-monitor or read secrets for this decision');
});

test('a single-family approved scope keeps the documented same-family review fallback', async () => {
  // The live machine approves one family (operator-bound dsh) and excludes every other harness by
  // config scope, so no independent verifier can ever exist there. requireIndependentVerifier must not
  // turn that into a deadlock: the candidate is still admitted and the review falls back to a fresh
  // same-family read-only session. Only claude is approved below, so codex is out of approved scope.
  const fixture = decisionFixture(['claude', 'codex']);
  const route = await routeTask('Summarize the release state', {
    ...fixture, availableHarnesses: ['claude', 'codex'],
    approvedPairs: [{ harness: 'claude', model: 'claude-fixture-model' }], requireIndependentVerifier: true,
  });
  assert.equal(route.ok, true);
  assert.equal(route.selected, 'claude');
  assert.equal(route.model, 'claude-fixture-model');
  assert.notEqual(route.excluded.find(row => row.harness === 'claude')?.reason,
    'no admitted independent verifier has an exact model');
});

test('a second approved family still refuses the candidate that would leave no independent verifier', async () => {
  // Two families are approved, so an independent verifier is possible in principle. With the author's
  // peer already excluded and the pinned verifier being codex itself, codex cannot be verified by
  // anything and must not be admitted, even though it is the last candidate standing.
  const fixture = decisionFixture(['claude', 'codex']);
  const route = await routeTask('Implement the guarded change', {
    ...fixture, availableHarnesses: ['claude', 'codex'],
    approvedPairs: [{ harness: 'claude', model: 'claude-fixture-model' }, { harness: 'codex', model: 'codex-fixture-model' }],
    requireIndependentVerifier: true, verifierHarness: 'codex', excludeHarnesses: ['claude'],
  });
  assert.equal(route.ok, false);
  assert.equal(route.excluded.find(row => row.harness === 'codex')?.reason,
    'no admitted independent verifier has an exact model');
});
