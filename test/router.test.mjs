import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCodexRateLimits, measuredWalls } from '../src/telemetry.mjs';
import { inspectQuotas, getBenchmarks, routeTask, placeLocalWork, classifyWithDecision } from '../src/router.mjs';

test('inspectQuotas returns honest system memory and never fabricates subscription percentages', async () => {
  const result = await inspectQuotas({ openRouterKey: '' });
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

test('placeLocalWork chooses the online machine with the most free memory', () => {
  const placement = placeLocalWork({ nodes: [{ hostname: 'a', freeMemGB: 2, online: true }, { hostname: 'b', freeMemGB: 9, online: false }, { hostname: 'c', freeMemGB: 6, online: true }, { hostname: 'd', freeMemGB: null, online: true }] });
  assert.deepEqual(placement, { node: 'c', freeMemGB: 6 });
});

test('Jev classification is used when it answers, and its failure is reported', async () => {
  const answered = classifyWithDecision('x', () => JSON.stringify({ answers: { complexity: { choice: 'frontier', confidence: 0.9 } } }));
  assert.deepEqual(answered, { tier: 'frontier', confidence: 0.9 });
  assert.throws(() => classifyWithDecision('x', () => null), /did not answer/);
  const fleet = () => ({ ok: true, nodes: [] });
  const route = await routeTask('x', { jev: true, decisionRun: () => null, availableHarnesses: ['codex'], fleet, inspect: async () => ({ agents: [] }), openRouterKey: '' });
  assert.equal(route.classifier.source, 'heuristic');
  assert.match(route.classifier.decisionError, /did not answer/);
});

test('routeTask evaluates complexity and recommends optimal harness from available pool', async () => {
  const route = await routeTask('Refactor encryption and authentication layer', {
    availableHarnesses: ['claude', 'agy', 'ollama']
  });
  assert.equal(route.ok, true);
  assert.equal(route.tier, 'frontier');
  assert.ok(['claude', 'agy'].includes(route.selected));
  assert.ok(route.candidates.length === 3);
  assert.ok(route.quotaSnapshot.freeMemGB >= 0);
});

test('route inspects once and reads no fleet or balance it does not use', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-route-'));
  t.after(() => { delete process.env.TOTAL_RECALL_BIN; fs.rmSync(dir, { recursive: true, force: true }); });
  const calls = path.join(dir, 'calls');
  const bin = path.join(dir, 'total-recall');
  fs.writeFileSync(bin, `#!/bin/sh\necho "$*" >> "${calls}"\n`, { mode: 0o755 });
  process.env.TOTAL_RECALL_BIN = bin;
  let inspections = 0;
  const inspect = async () => { inspections++; return { agents: [{ id: 'codex', installed: true, authenticated: true, version: '1', versionVerified: true }] }; };
  const route = await routeTask('Refactor the billing module into two files and update every caller', { availableHarnesses: ['codex'], inspect });
  assert.notEqual(route.tier, 'local');
  assert.equal(route.selected, 'codex');
  assert.equal(inspections, 1);
  assert.equal(fs.existsSync(calls), false, 'route must not run system-monitor or read secrets for this decision');
});
