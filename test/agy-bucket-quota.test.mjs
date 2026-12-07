import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyModelBucket, parseAgyUsage } from '../src/telemetry.mjs';
import { activeAgyBucketWalls, activeQuotaWalls } from '../src/learner.mjs';
import { evaluateAgyAllowance, includedAdmission } from '../src/included-usage.mjs';
import { inspectQuotas, routeTask } from '../src/router.mjs';
import { checkAlerts } from '../src/alerts.mjs';

const NOW = Date.parse('2026-12-07T17:15:00.000Z');
const BOUND_POLICY = { enabled: true, claude: null, agy: { plan: 'google-personal', boundAt: '2026-12-01T00:00:00.000Z' } };

const LIVE_PARTIAL_USAGE_JSON = {
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.1129, reset_time: '2026-12-13T23:48:38Z' },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 0.4844, reset_time: '2026-12-07T19:48:38Z' },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-11T17:36:31Z' },
            { id: '3p-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-07T18:38:59Z' },
          ],
        },
      ],
    },
  },
};

const ALL_EXHAUSTED_USAGE_JSON = {
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.11, reset_time: '2026-12-13T23:48:38Z' },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-07T19:48:38Z' },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-11T17:36:31Z' },
            { id: '3p-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-07T18:38:59Z' },
          ],
        },
      ],
    },
  },
};

test('agyModelBucket and parseAgyUsage track Gemini and Claude/GPT buckets independently', () => {
  assert.equal(agyModelBucket('gemini-4-neon'), 'gemini');
  assert.equal(agyModelBucket('gemini-4-carbon'), 'gemini');
  assert.equal(agyModelBucket('claude-opus-5.5'), 'claudeGpt');
  assert.equal(agyModelBucket('claude-sonnet-5.5'), 'claudeGpt');
  assert.equal(agyModelBucket('gpt-6'), 'claudeGpt');

  const parsed = parseAgyUsage(JSON.stringify(LIVE_PARTIAL_USAGE_JSON), { now: NOW });
  assert.ok(parsed);
  assert.equal(parsed.buckets.gemini.exhausted, false);
  assert.equal(parsed.buckets.gemini.fiveHourRemainingPercent, 48);
  assert.equal(parsed.buckets.gemini.weeklyRemainingPercent, 11);
  assert.equal(parsed.buckets.claudeGpt.exhausted, true);
  assert.equal(parsed.buckets.claudeGpt.fiveHourRemainingPercent, 0);
  assert.equal(parsed.buckets.claudeGpt.resetsAt, '2026-12-07T18:38:59.000Z');
});

test('a third-party/claudeGpt quota receipt walls only claudeGpt, never agy globally', () => {
  const entries = [
    {
      id: 'run-3p-wall',
      timestamp: '2026-12-07T17:04:00.000Z',
      harness: 'agy',
      model: 'claude-opus-5.5',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Third-party quota reached. Please switch to Gemini models or upgrade your subscription to increase your limits.',
      resetsAt: '2026-12-07T18:38:59.000Z',
    },
  ];
  const bucketWalls = activeAgyBucketWalls(entries, NOW);
  assert.ok(bucketWalls.claudeGpt, 'claudeGpt bucket should be walled');
  assert.equal(bucketWalls.gemini, undefined, 'gemini bucket must not be walled');

  const globalWalls = activeQuotaWalls(entries, NOW);
  assert.equal(globalWalls.agy, undefined, 'agy must not be marked globally walled when gemini is still available');

  const bothWalled = [
    ...entries,
    {
      id: 'run-gemini-wall',
      timestamp: '2026-12-07T17:10:00.000Z',
      harness: 'agy',
      model: 'gemini-4-neon',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Gemini quota reached',
      resetsAt: '2026-12-07T19:48:38.000Z',
    },
  ];
  const bothGlobal = activeQuotaWalls(bothWalled, NOW);
  assert.ok(bothGlobal.agy, 'agy should be globally walled when gemini bucket is walled');
  assert.equal(bothGlobal.agy.until, '2026-12-07T19:48:38.000Z');
});

test('inspectQuotas reports agy as ready when Gemini has quota and only claudeGpt is at 0%', async () => {
  const agyUsage = parseAgyUsage(LIVE_PARTIAL_USAGE_JSON, { now: NOW });
  const stale3pReceipt = [{
    id: 'run-3p-stale',
    timestamp: '2026-12-07T17:04:00.000Z',
    harness: 'agy',
    success: false,
    failureKind: 'quota',
    billingMode: 'included',
    error: 'Third-party quota reached. Please switch to Gemini models or upgrade your subscription.',
    resetsAt: '2026-12-07T18:38:59.000Z',
  }];
  const report = await inspectQuotas({
    policy: BOUND_POLICY,
    inspect: async () => ({ agents: [{ id: 'agy', installed: true, version: '1.5.25', authenticated: true, versionVerified: true }] }),
    receipts: async () => stale3pReceipt,
    fleet: () => ({ ok: false, nodes: [] }),
    agyUsage,
    skipMetered: true,
  });
  assert.equal(report.quotas.agy.status, 'ready');
  assert.deepEqual(report.quotas.agy.availableBuckets, ['gemini']);
  assert.deepEqual(report.quotas.agy.exhaustedBuckets, ['claudeGpt']);
  assert.equal(report.quotas.agy.buckets.gemini.exhausted, false);
  assert.equal(report.quotas.agy.buckets.claudeGpt.exhausted, true);
  assert.match(report.summary, /agy: ready/);

  const exhaustedReport = await inspectQuotas({
    policy: BOUND_POLICY,
    inspect: async () => ({ agents: [{ id: 'agy', installed: true, version: '1.5.25', authenticated: true, versionVerified: true }] }),
    receipts: async () => [],
    fleet: () => ({ ok: false, nodes: [] }),
    agyUsage: parseAgyUsage(ALL_EXHAUSTED_USAGE_JSON, { now: NOW }),
    skipMetered: true,
  });
  assert.equal(exhaustedReport.quotas.agy.status, 'exhausted');
});

test('includedAdmission and evaluateAgyAllowance enforce per-bucket quota for agy models', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-agy-bucket-'));
  try {
    const agyAllowance = async (_cwd, { model } = {}) => evaluateAgyAllowance(LIVE_PARTIAL_USAGE_JSON, NOW, { model });

    const claudeResult = await includedAdmission('agy', cwd, BOUND_POLICY, {
      receipts: async () => [],
      agy: () => [],
      agyAllowance,
      model: 'claude-opus-5.5',
    });
    assert.equal(claudeResult.ok, false);
    assert.equal(claudeResult.failureKind, 'model');
    assert.match(claudeResult.error, /only admits Gemini models/i);

    const geminiResult = await includedAdmission('agy', cwd, BOUND_POLICY, {
      receipts: async () => [],
      agy: () => [],
      agyAllowance,
      model: 'gemini-4-neon',
    });
    assert.equal(geminiResult.ok, true);
    assert.equal(geminiResult.agy.plan, 'google-personal');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('routeTask skips exhausted agy claudeGpt models and automatically selects an available Gemini model', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-agy-route-'));
  try {
    const agyUsage = parseAgyUsage(LIVE_PARTIAL_USAGE_JSON, { now: NOW });
    const agyAllowance = async (_cwd, { model } = {}) => evaluateAgyAllowance(LIVE_PARTIAL_USAGE_JSON, NOW, { model });
    const models = ['claude-opus-5.5', 'claude-sonnet-5.5', 'gpt-6', 'gemini-4-neon', 'gemini-4-carbon'];
    const baseOptions = {
      cwd,
      policy: BOUND_POLICY,
      inspect: async () => ({ agents: [{ id: 'agy', installed: true, version: '1.5.25', authenticated: true, versionVerified: true }] }),
      receipts: async () => [{
        id: 'run-3p-wall',
        timestamp: '2026-12-07T17:04:00.000Z',
        harness: 'agy',
        model: 'claude-opus-5.5',
        success: false,
        failureKind: 'quota',
        billingMode: 'included',
        error: 'Third-party quota reached. Please switch to Gemini models.',
        resetsAt: '2026-12-07T18:38:59.000Z',
      }],
      fleet: () => ({ ok: false, nodes: [] }),
      agyUsage,
      agyAllowance,
      admit: (agent, dir, policy) => includedAdmission(agent, dir, policy, { receipts: async () => [], agy: () => [], agyAllowance }),
      modelCatalog: () => ({
        updatedAt: new Date(NOW).toISOString(),
        sources: {},
        harnessModels: { agy: models.map(id => ({ id })) },
        harnessSources: { agy: { ok: true, fetchedAt: new Date(NOW).toISOString(), count: models.length, source: 'test' } },
      }),
      catalogNow: () => NOW,
    };

    const routed = await routeTask('Implement a bug fix', {
      ...baseOptions,
      configuration: {
        routingProfiles: JSON.stringify({
          default: [
            { harness: 'agy', model: 'claude-opus-5.5' },
            { harness: 'agy', model: 'gpt-6' },
            { harness: 'agy', model: 'gemini-4-neon' },
          ],
        }),
      },
    });
    assert.equal(routed.ok, true, JSON.stringify(routed));
    assert.equal(routed.selected, 'agy');
    assert.equal(routed.model, 'gemini-4-neon');
    assert.ok(!routed.candidates.some(c => c.model.startsWith('claude') || c.model.startsWith('gpt')),
      `exhausted claudeGpt models must not be candidates: ${JSON.stringify(routed.candidates)}`);

    // If profile ONLY allows claude/gpt models on agy, agy is rejected for model policy (never held for claudeGpt quota).
    const blocked = await routeTask('Implement a bug fix', {
      ...baseOptions,
      configuration: {
        routingProfiles: JSON.stringify({
          default: [
            { harness: 'agy', model: 'claude-opus-5.5' },
            { harness: 'agy', model: 'claude-sonnet-5.5' },
          ],
        }),
      },
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.selected, null);
    assert.equal(blocked.candidates.length, 0);
    assert.ok(blocked.excluded.some(e => e.harness === 'agy' && e.failureKind === 'model'),
      `expected model exclusion (not claudeGpt quota hold): ${JSON.stringify(blocked.excluded)}`);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('checkAlerts does not alert agy as globally out of quota when Gemini bucket is ready', async () => {
  const agyUsage = parseAgyUsage(LIVE_PARTIAL_USAGE_JSON, { now: NOW });
  const result = await checkAlerts({
    quotas: {
      agy: {
        status: 'ready',
        billingModel: 'subscription',
        buckets: agyUsage.buckets,
        usagePercent: 52,
      },
    },
    threshold: 95,
    dryRun: true,
    analytics: { observedAt: new Date(NOW).toISOString(), jobs: [], rolling: { sessions: [], backgroundTokens: 0, interactiveTokens: 0 } },
  });
  assert.ok(!result.alerts.some(a => /agy is out of quota/i.test(a.title)),
    `must not alert agy globally out of quota: ${JSON.stringify(result.alerts)}`);
});
