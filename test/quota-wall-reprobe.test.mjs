import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bindAgyPlan,
  bindClaudeMaxPlan,
  evaluateAgyAllowance,
  includedAdmission,
  includedUsageStatus,
  readIncludedPolicy,
  reprobeQuotaWalls,
} from '../src/included-usage.mjs';
import {
  activeQuotaWalls,
  includedBillingReceipts,
  QUOTA_RECHECK_MS,
  quotaWallCanRecheck,
  readReceipts,
  recordRunReceipt,
  REPORTED_WALL_REPROBE_MS,
} from '../src/learner.mjs';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-wall-reprobe-'));
test.after(() => fs.rmSync(cwd, { recursive: true, force: true }));

function memoryStore(initial = {}) {
  let value = structuredClone(initial);
  return {
    read: fallback => (value === undefined ? fallback : structuredClone(value)),
    write: next => { value = structuredClone(next); },
  };
}

async function bindIncludedFixtures() {
  const organization = 'fixture-max-organization';
  await bindClaudeMaxPlan({ organization, usageCreditsEnabled: false }, { readOrganization: async () => organization });
  await bindAgyPlan({ problems: () => [], find: () => '/usr/local/bin/agy' });
  return readIncludedPolicy();
}

test('evaluateAgyAllowance parses zero-token agy usage JSON for available and exhausted states', () => {
  const now = Date.parse('2026-12-07T11:00:00.000Z');
  const available = evaluateAgyAllowance({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.34, reset_time: '2026-12-13T23:48:38Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.37, reset_time: '2026-12-07T14:48:38Z' },
            ],
          },
        ],
      },
    },
  }, now);
  assert.equal(available.ok, true);
  assert.equal(available.plan, 'google-personal');
  assert.equal(available.usagePercent, 66);

  const exhausted = evaluateAgyAllowance({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0, reset_time: '2026-12-10T00:00:00Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0, reset_time: '2026-12-07T15:00:00Z' },
            ],
          },
        ],
      },
    },
  }, now);
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.failureKind, 'quota');
  assert.equal(exhausted.resetsAt, '2026-12-07T15:00:00.000Z');

  const malformed = evaluateAgyAllowance({ status: 'ERROR' }, now);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.failureKind, 'admission-unavailable');
});

test('quotaWallCanRecheck rechecks reported agy/codex walls after 30m and reported claude walls after 60m', () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const multiDayReset = '2026-12-10T00:00:00.000Z';
  const wallAt = ageMs => ({
    until: multiDayReset,
    resetReported: true,
    observedAt: new Date(now - ageMs).toISOString(),
    message: 'Quota exceeded',
  });

  assert.equal(quotaWallCanRecheck('agy', wallAt(QUOTA_RECHECK_MS - 1000), now), false);
  assert.equal(quotaWallCanRecheck('agy', wallAt(QUOTA_RECHECK_MS + 1000), now), true);
  assert.equal(quotaWallCanRecheck('codex', wallAt(QUOTA_RECHECK_MS + 1000), now), true);

  assert.equal(quotaWallCanRecheck('claude', wallAt(31 * 60_000), now), false);
  assert.equal(quotaWallCanRecheck('claude', wallAt(REPORTED_WALL_REPROBE_MS + 1000), now), true);
});

test('reprobeQuotaWalls automatically clears stale multi-day agy, claude, and codex walls without manual void', async () => {
  const policy = await bindIncludedFixtures();
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const multiDayReset = '2026-12-10T08:00:00.000Z';
  const rows = [
    {
      id: 'run-agy-stale',
      timestamp: new Date(now - 45 * 60_000).toISOString(),
      harness: 'agy',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Antigravity quota exhausted until Dec 10',
      resetsAt: multiDayReset,
    },
    {
      id: 'run-claude-stale',
      timestamp: new Date(now - 65 * 60_000).toISOString(),
      harness: 'claude',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Claude quota exhausted until Dec 10',
      resetsAt: multiDayReset,
    },
    {
      id: 'run-codex-stale',
      timestamp: new Date(now - 40 * 60_000).toISOString(),
      harness: 'codex',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Codex quota exhausted until Dec 10',
      resetsAt: multiDayReset,
    },
  ];
  const probeStore = memoryStore();
  const result = await reprobeQuotaWalls({
    cwd,
    now,
    policy,
    receipts: async () => rows,
    record: async entry => {
      const saved = { id: `probe-${rows.length}`, timestamp: new Date(now).toISOString(), ...entry };
      rows.push(saved);
      return saved;
    },
    agy: async () => ({ ok: true, plan: 'google-personal', usagePercent: 10 }),
    claude: async () => ({ ok: true }),
    codex: async () => ({ ok: true, plan: 'pro', usagePercent: 5 }),
    probeStore,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.cleared.sort(), ['agy', 'claude', 'codex']);
  assert.deepEqual(result.stillWalled, []);
  assert.deepEqual(activeQuotaWalls(includedBillingReceipts(rows), now), {});
});

test('reprobeQuotaWalls refreshes quota refusals and throttles transient probe errors between drain ticks', async () => {
  const policy = await bindIncludedFixtures();
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const multiDayReset = '2026-12-10T08:00:00.000Z';
  const rows = [
    {
      id: 'run-agy-still-out',
      timestamp: new Date(now - 45 * 60_000).toISOString(),
      harness: 'agy',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Antigravity quota exhausted',
      resetsAt: multiDayReset,
    },
    {
      id: 'run-claude-transient',
      timestamp: new Date(now - 65 * 60_000).toISOString(),
      harness: 'claude',
      success: false,
      failureKind: 'quota',
      billingMode: 'included',
      error: 'Claude quota exhausted',
      resetsAt: multiDayReset,
    },
  ];
  const probeStore = memoryStore();
  let agyCalls = 0;
  let claudeCalls = 0;

  const first = await reprobeQuotaWalls({
    cwd,
    now,
    policy,
    receipts: async () => rows,
    record: async entry => {
      const saved = { id: `probe-${rows.length}`, timestamp: new Date(now).toISOString(), ...entry };
      rows.push(saved);
      return saved;
    },
    agy: async () => {
      agyCalls += 1;
      return { ok: false, failureKind: 'quota', error: 'Still exhausted', resetsAt: '2026-12-09T00:00:00.000Z' };
    },
    claude: async () => {
      claudeCalls += 1;
      return { ok: false, failureKind: 'admission-unavailable', error: 'Network timeout' };
    },
    probeStore,
  });

  assert.deepEqual(first.stillWalled, ['agy']);
  assert.equal(first.probed.claude.cleared, false);
  assert.equal(agyCalls, 1);
  assert.equal(claudeCalls, 1);

  // Five minutes later (next usage-drain tick), neither harness is re-probed.
  const second = await reprobeQuotaWalls({
    cwd,
    now: now + 5 * 60_000,
    policy,
    receipts: async () => rows,
    record: () => assert.fail('throttled drain tick should not write receipts'),
    agy: () => assert.fail('agy should be throttled after refreshed quota refusal'),
    claude: () => assert.fail('claude should be throttled after transient probe error'),
    probeStore,
  });

  assert.equal(second.probed.agy.skipped, true);
  assert.equal(second.probed.claude.skipped, true);
  const walls = activeQuotaWalls(includedBillingReceipts(rows), now + 5 * 60_000);
  assert.equal(walls.agy.until, '2026-12-09T00:00:00.000Z');
  assert.equal(walls.claude.until, multiDayReset);
});

test('includedUsageStatus --probe probes codex, bound agy, and walled claude, clearing recovered walls', async () => {
  await bindIncludedFixtures();
  const now = Date.now();
  await recordRunReceipt({
    harness: 'agy',
    task: 'prior agy run',
    success: false,
    failureKind: 'quota',
    billingMode: 'included',
    error: 'Antigravity quota exhausted',
    resetsAt: new Date(now + 48 * 3600_000).toISOString(),
  });
  assert.ok(activeQuotaWalls(includedBillingReceipts(await readReceipts()), now).agy);

  const probeStore = memoryStore();
  let agyProbeCalls = 0;
  const status = await includedUsageStatus({
    probe: true,
    cwd,
    now,
    codex: async () => ({ ok: true, plan: 'pro', usagePercent: 12 }),
    agy: async () => {
      agyProbeCalls += 1;
      return { ok: true, plan: 'google-personal', usagePercent: 20 };
    },
    claude: () => assert.fail('unwalled claude should not be turn-probed'),
    probeStore,
  });

  assert.equal(agyProbeCalls, 1, 'preloaded agy probe should not run twice');
  assert.equal(status.codex.ok, true);
  assert.equal(status.agyProbe.ok, true);
  assert.deepEqual(status.wallReprobe.cleared, ['agy']);
  assert.equal(activeQuotaWalls(includedBillingReceipts(await readReceipts()), now).agy, undefined);
});

test('includedAdmission probes agy live allowance when a stale wall becomes recheckable', async () => {
  const policy = await bindIncludedFixtures();
  const staleAgyWall = async () => [{
    id: 'run-agy-old',
    timestamp: new Date(Date.now() - 35 * 60_000).toISOString(),
    harness: 'agy',
    success: false,
    failureKind: 'quota',
    billingMode: 'included',
    error: 'Antigravity quota exhausted',
    resetsAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
  }];

  const recovered = await includedAdmission('agy', cwd, policy, {
    receipts: staleAgyWall,
    agy: () => [],
    agyAllowance: async () => ({ ok: true, plan: 'google-personal', usagePercent: 30 }),
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.agy.plan, 'google-personal');

  const stillOut = await includedAdmission('agy', cwd, policy, {
    receipts: staleAgyWall,
    agy: () => [],
    agyAllowance: async () => ({ ok: false, failureKind: 'quota', error: 'Still exhausted', resetsAt: null }),
  });
  assert.equal(stillOut.ok, false);
  assert.equal(stillOut.failureKind, 'quota');
  assert.equal(stillOut.fromWall, undefined);
});
