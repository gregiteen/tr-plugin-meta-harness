import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { classifyFailure } from '../src/failure-classification.mjs';
import { activeAuthWalls, includedBillingReceipts } from '../src/learner.mjs';
import {
  activeIncludedAuthWalls,
  bindClaudeToken,
  evaluateAgyAllowance,
  includedAdmission,
  includedUsageStatus,
  readIncludedPolicy,
  reprobeQuotaWalls,
} from '../src/included-usage.mjs';
import { resolvePool } from '../src/pool.mjs';
import { inspectQuotas, routeTask } from '../src/router.mjs';
import { placeSandboxJob } from '../src/sandbox-placement.mjs';
import { isAgyForbiddenModel, modelRefusal } from '../src/worker.mjs';
import { parseAgyUsage } from '../src/telemetry.mjs';
import { checkAlerts } from '../src/alerts.mjs';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-auth-agy-'));
test.after(() => fs.rmSync(cwd, { recursive: true, force: true }));

const ORG_DISABLED_ERROR = 'Your organization has disabled Claude subscription access for Claude Code';
const EXPIRED_OAUTH_ERROR = 'OAuth token has expired and could not be refreshed';
const TOKEN = 'sk-ant-oat01-fixture-subscription-token-1234567890';
const sha256 = v => createHash('sha256').update(v).digest('hex');

const CLAUDE_TOKEN_POLICY = {
  enabled: true,
  claude: null,
  claudeToken: {
    keyName: 'CLAUDE_CODE_OAUTH_TOKEN',
    organization: 'fixture-org',
    verifiedAt: '2026-12-01T00:00:00.000Z',
    fingerprint: sha256(TOKEN),
  },
  agy: { plan: 'google-personal', boundAt: '2026-12-01T00:00:00.000Z' },
};

const inspect = async () => ({
  agents: [
    { id: 'claude', installed: true, authenticated: true, version: '2.1.0', versionVerified: true },
    { id: 'codex', installed: true, authenticated: true, version: '1.0.0', versionVerified: true },
    { id: 'agy', installed: true, authenticated: true, version: '1.5.25', versionVerified: true },
  ],
});

const fleet = () => ({ ok: true, nodes: [] });

test('classifyFailure classifies org-disabled Claude subscription and expired OAuth errors as auth', () => {
  assert.equal(classifyFailure(ORG_DISABLED_ERROR).failureKind, 'auth');
  assert.equal(classifyFailure(EXPIRED_OAUTH_ERROR).failureKind, 'auth');
});

test('durable auth wall persists past 1 hour, reports needs_auth with exact error, and blocks routing and includedAdmission', async () => {
  // Receipt from 5 hours ago (older than the legacy 1h credential block window)
  const failedAt = '2026-12-07T06:00:00.000Z';
  const receipts = [
    {
      id: 'run-claude-org-disabled',
      timestamp: failedAt,
      harness: 'claude',
      success: false,
      failureKind: 'auth',
      billingMode: 'included',
      error: ORG_DISABLED_ERROR,
    },
  ];

  // Durable wall stays active regardless of age
  const authWalls = activeAuthWalls(receipts);
  assert.equal(authWalls.claude.message, ORG_DISABLED_ERROR);
  assert.equal(activeIncludedAuthWalls(receipts, CLAUDE_TOKEN_POLICY).claude.message, ORG_DISABLED_ERROR);

  // inspectQuotas reports status='needs_auth' with exact error (never 'ready')
  const { quotas, summary } = await inspectQuotas({
    policy: CLAUDE_TOKEN_POLICY,
    inspect,
    fleet,
    receipts: async () => receipts,
    agyUsage: null,
    skipMetered: true,
  });
  assert.equal(quotas.claude.status, 'needs_auth');
  assert.equal(quotas.claude.authError, ORG_DISABLED_ERROR);
  assert.equal(quotas.claude.quotaNote, ORG_DISABLED_ERROR);
  assert.match(summary, /claude: needs_auth/);

  // resolvePool excludes claude with failureKind='auth' and exact error
  const pool = await resolvePool({ policy: CLAUDE_TOKEN_POLICY, inspect, receipts: async () => receipts });
  assert.equal(pool.ready.some(a => a.id === 'claude'), false);
  const claudeExcluded = pool.excluded.find(e => e.harness === 'claude');
  assert.equal(claudeExcluded.failureKind, 'auth');
  assert.equal(claudeExcluded.reason, ORG_DISABLED_ERROR);

  // includedAdmission refuses claude even though local token fingerprint still matches
  const admission = await includedAdmission('claude', cwd, CLAUDE_TOKEN_POLICY, {
    receipts: async () => receipts,
    readToken: async () => TOKEN,
  });
  assert.equal(admission.ok, false);
  assert.equal(admission.failureKind, 'auth');
  assert.equal(admission.fromWall, true);
  assert.equal(admission.error, ORG_DISABLED_ERROR);

  // routeTask excludes claude and never selects it
  const route = await routeTask('Fix a bug', {
    cwd,
    policy: CLAUDE_TOKEN_POLICY,
    inspect,
    fleet,
    receipts: async () => receipts,
    agyUsage: null,
    configuration: {
      routingProfiles: JSON.stringify({
        default: [{ harness: 'claude', model: 'claude-sonnet-5-5' }],
      }),
    },
  });
  assert.equal(route.ok, false);
  assert.equal(route.selected, null);
  assert.equal(route.excluded.find(e => e.harness === 'claude')?.failureKind, 'auth');
  assert.equal(route.excluded.find(e => e.harness === 'claude')?.reason, ORG_DISABLED_ERROR);
});

test('verified re-probe or operator re-bind clears durable auth wall; failed probe refreshes it', async () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const rows = [
    {
      id: 'run-claude-auth-fail',
      timestamp: '2026-12-07T10:00:00.000Z',
      harness: 'claude',
      success: false,
      failureKind: 'auth',
      billingMode: 'included',
      error: ORG_DISABLED_ERROR,
    },
  ];
  const probeStore = { read: f => f, write: () => {} };

  // Failed re-probe records a new auth failure receipt and keeps claude walled
  const stillBroken = await reprobeQuotaWalls({
    cwd,
    force: true,
    now,
    policy: CLAUDE_TOKEN_POLICY,
    receipts: async () => rows,
    record: async entry => {
      const saved = { id: `probe-${rows.length}`, timestamp: new Date(now).toISOString(), ...entry };
      rows.push(saved);
      return saved;
    },
    claude: async () => ({ ok: false, failureKind: 'auth', error: EXPIRED_OAUTH_ERROR }),
    probeStore,
  });
  assert.deepEqual(stillBroken.stillWalled, ['claude']);
  assert.equal(activeIncludedAuthWalls(includedBillingReceipts(rows), CLAUDE_TOKEN_POLICY).claude.message, EXPIRED_OAUTH_ERROR);

  // Verified re-probe success clears the auth wall
  const recovered = await reprobeQuotaWalls({
    cwd,
    force: true,
    now: now + 60_000,
    policy: CLAUDE_TOKEN_POLICY,
    receipts: async () => rows,
    record: async entry => {
      const saved = { id: `probe-${rows.length}`, timestamp: new Date(now + 60_000).toISOString(), ...entry };
      rows.push(saved);
      return saved;
    },
    claude: async () => ({ ok: true }),
    probeStore,
  });
  assert.deepEqual(recovered.cleared, ['claude']);
  assert.equal(activeIncludedAuthWalls(includedBillingReceipts(rows), CLAUDE_TOKEN_POLICY).claude, undefined);

  // Operator re-bind (newer verifiedAt) also clears an older auth wall
  const rebindPolicy = {
    ...CLAUDE_TOKEN_POLICY,
    claudeToken: { ...CLAUDE_TOKEN_POLICY.claudeToken, verifiedAt: '2026-12-07T13:00:00.000Z' },
  };
  const olderFailure = [{
    id: 'run-old-fail',
    timestamp: '2026-12-07T10:00:00.000Z',
    harness: 'claude',
    success: false,
    failureKind: 'auth',
    billingMode: 'included',
    error: ORG_DISABLED_ERROR,
  }];
  assert.equal(activeIncludedAuthWalls(olderFailure, rebindPolicy).claude, undefined);
  const admitted = await includedAdmission('claude', cwd, rebindPolicy, {
    receipts: async () => olderFailure,
    readToken: async () => TOKEN,
  });
  assert.equal(admitted.ok, true);
  assert.equal(admitted.claudeToken, TOKEN);
});

test('sandbox-placement reports Cloudroom limited state as quota-limited instead of account-not-connected', async () => {
  const result = await placeSandboxJob('Summarize notes.', { sandbox: 'review' }, {
    client: {
      getReady: async () => ({ ready: true }),
      getCapabilities: async () => ({
        direct_workspaces: true,
        command_guard: true,
        codex_auth: true,
        claude_auth: true,
        harnesses: [
          { id: 'codex', models: [{ model: 'gpt-5-codex' }] },
          { id: 'claude-code', models: [{ model: 'claude-sonnet-5-5' }] },
        ],
      }),
      getAccountStatus: async harness => (
        harness === 'codex'
          ? { state: 'limited', plan: 'pro' }
          : { state: 'disconnected', plan: null }
      ),
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'quota');
  assert.equal(result.launchPrevented, true);
  const codexAccount = result.accounts.find(a => a.harness === 'codex');
  const claudeAccount = result.accounts.find(a => a.harness === 'claude');
  assert.equal(codexAccount.state, 'limited');
  assert.equal(codexAccount.reason, 'quota-limited');
  assert.equal(claudeAccount.reason, 'account-not-connected');
});

test('agy never admits or routes Claude or GPT models even when claudeGpt has 100% quota, and never holds for claudeGpt exhaustion', async () => {
  const now = Date.parse('2026-12-07T17:15:00.000Z');
  assert.equal(isAgyForbiddenModel('claude-opus-5.5'), true);
  assert.equal(isAgyForbiddenModel('claude-sonnet-5.5'), true);
  assert.equal(isAgyForbiddenModel('anthropic/claude-fable-5-2'), true);
  assert.equal(isAgyForbiddenModel('gpt-6'), true);
  assert.equal(isAgyForbiddenModel('openai/gpt-5.4'), true);
  assert.equal(isAgyForbiddenModel('gemini-4-neon'), false);
  assert.equal(isAgyForbiddenModel('gemini-4-carbon'), false);

  assert.match(modelRefusal('agy', 'claude-opus-5.5'), /only admits Gemini models/i);
  assert.match(modelRefusal('agy', 'gpt-6'), /only admits Gemini models/i);
  assert.equal(modelRefusal('agy', 'gemini-4-neon'), null);

  // Full claudeGpt quota, exhausted Gemini quota -> agy MUST be exhausted (not ready via claudeGpt)
  const geminiExhaustedClaudeFull = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.5, reset_time: '2026-12-13T23:48:38Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-07T19:48:38Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '2026-12-11T17:36:31Z' },
              { id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '2026-12-07T18:38:59Z' },
            ],
          },
        ],
      },
    },
  };
  const evalGeminiOut = evaluateAgyAllowance(geminiExhaustedClaudeFull, now);
  assert.equal(evalGeminiOut.ok, false);
  assert.equal(evalGeminiOut.failureKind, 'quota');
  assert.equal(evalGeminiOut.bucket, 'gemini');

  const evalClaudeOnAgy = evaluateAgyAllowance(geminiExhaustedClaudeFull, now, { model: 'claude-opus-5.5' });
  assert.equal(evalClaudeOnAgy.ok, false);
  assert.equal(evalClaudeOnAgy.failureKind, 'model');

  const evalGptOnAgy = evaluateAgyAllowance(geminiExhaustedClaudeFull, now, { model: 'gpt-6' });
  assert.equal(evalGptOnAgy.ok, false);
  assert.equal(evalGptOnAgy.failureKind, 'model');

  const quotaGeminiOut = await inspectQuotas({
    policy: CLAUDE_TOKEN_POLICY,
    inspect: async () => ({ agents: [{ id: 'agy', installed: true, version: '1.5.25', authenticated: true, versionVerified: true }] }),
    receipts: async () => [],
    fleet,
    agyUsage: parseAgyUsage(geminiExhaustedClaudeFull, { now }),
    skipMetered: true,
  });
  assert.equal(quotaGeminiOut.quotas.agy.status, 'exhausted');

  // Full Gemini quota, 99% used claudeGpt -> checkAlerts must not alert on claudeGpt
  const claudeHighUsage = parseAgyUsage({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.9, reset_time: '2026-12-13T23:48:38Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.9, reset_time: '2026-12-07T19:48:38Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 0.01, reset_time: '2026-12-11T17:36:31Z' },
              { id: '3p-5h', window: '5h', remaining_fraction: 0.01, reset_time: '2026-12-07T18:38:59Z' },
            ],
          },
        ],
      },
    },
  }, { now });
  const alertResult = await checkAlerts({
    quotas: { agy: { status: 'ready', billingModel: 'subscription', buckets: claudeHighUsage.buckets, usagePercent: 10 } },
    threshold: 85,
    dryRun: true,
    analytics: { observedAt: new Date(now).toISOString(), jobs: [], rolling: { sessions: [], backgroundTokens: 0, interactiveTokens: 0 } },
  });
  assert.equal(alertResult.alerts.length, 0);

  // routeTask never admits Claude or GPT models on agy even when claudeGpt has 100% quota
  const allFull = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.8, reset_time: '2026-12-13T23:48:38Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.8, reset_time: '2026-12-07T19:48:38Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 1, reset_time: '2026-12-11T17:36:31Z' },
              { id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: '2026-12-07T18:38:59Z' },
            ],
          },
        ],
      },
    },
  };
  const models = ['claude-opus-5.5', 'gpt-6', 'gemini-4-neon'];
  const routed = await routeTask('Implement a change', {
    cwd,
    policy: CLAUDE_TOKEN_POLICY,
    inspect: async () => ({ agents: [{ id: 'agy', installed: true, version: '1.5.25', authenticated: true, versionVerified: true }] }),
    receipts: async () => [],
    fleet,
    agyUsage: parseAgyUsage(allFull, { now }),
    agyAllowance: async (_cwd, { model } = {}) => evaluateAgyAllowance(allFull, now, { model }),
    admit: (agent, dir, policy) => includedAdmission(agent, dir, policy, {
      receipts: async () => [],
      agy: () => [],
      agyAllowance: async (_cwd, { model } = {}) => evaluateAgyAllowance(allFull, now, { model }),
    }),
    modelCatalog: () => ({
      updatedAt: new Date(now).toISOString(),
      sources: {},
      harnessModels: { agy: models.map(id => ({ id })) },
      harnessSources: { agy: { ok: true, fetchedAt: new Date(now).toISOString(), count: models.length, source: 'test' } },
    }),
    catalogNow: () => now,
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
  assert.deepEqual(routed.candidates, [{ harness: 'agy', model: 'gemini-4-neon' }]);
});


test('unattended auth recovery observes both receipt and attempted-probe cooldowns', async () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const receipt = { harness: 'claude', timestamp: new Date(now - 2 * 3600000).toISOString(), success: false, failureKind: 'auth', billingMode: 'included', error: ORG_DISABLED_ERROR };
  let calls = 0, state = {};
  const opts = { cwd, now, policy: CLAUDE_TOKEN_POLICY, receipts: async () => [receipt], record: async () => {},
    claude: async () => { calls++; return { ok: false, failureKind: 'admission-unavailable' }; },
    probeStore: { read: () => state, write: value => { state = value; } } };
  await reprobeQuotaWalls(opts);
  assert.equal(calls, 1);
  assert.equal((await reprobeQuotaWalls({ ...opts, now: now + 60000 })).probed.claude.skipped, true);
  assert.equal(calls, 1);
  await reprobeQuotaWalls({ ...opts, now: now + 3600000 + 1 });
  assert.equal(calls, 2);
  const fresh = { ...receipt, timestamp: new Date(now).toISOString() };
  await reprobeQuotaWalls({ ...opts, receipts: async () => [fresh] });
  assert.equal(calls, 2);
});
