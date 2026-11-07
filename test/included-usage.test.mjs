import test from 'node:test';
import assert from 'node:assert/strict';
import { bindClaudeIncludedKey, enforceIncludedUsage, evaluateCodexAllowance, includedAdmission, readIncludedPolicy } from '../src/included-usage.mjs';
import { dispatchWithReceipt } from '../src/dispatch.mjs';
import { resolvePool } from '../src/pool.mjs';
import { listIncludedJobs, retryIncludedJob } from '../src/usage-queue.mjs';
import { classifyFailure, INCLUDED_BILLING } from '../src/worker.mjs';

const cwd = process.cwd();
const validAccount = { account: { type: 'chatgpt', planType: 'prolite' } };
const noPaid = { hasCredits: false, unlimited: false, balance: '0.00' };
const accountReport = (usedPercent, credits = noPaid) => ({
  account: validAccount,
  limits: { rateLimits: { primary: { usedPercent, resetsAt: 2000000000 }, credits } },
});

test('Codex uses an included ChatGPT window and refuses unknown or funded paid credit', () => {
  assert.equal(evaluateCodexAllowance(accountReport(40)).ok, true);
  assert.deepEqual(evaluateCodexAllowance(accountReport(100)), {
    ok: false, plan: 'prolite', failureKind: 'quota', error: 'Codex has reached an included usage limit.',
    resetsAt: new Date(2000000000000).toISOString(),
  });
  for (const credits of [null, { ...noPaid, hasCredits: true }, { ...noPaid, unlimited: true }, { ...noPaid, balance: '2' }]) {
    assert.equal(evaluateCodexAllowance(accountReport(40, credits)).failureKind, 'billing-policy');
  }
  assert.equal(evaluateCodexAllowance({ ...accountReport(40), account: { account: { type: 'apiKey' } } }).failureKind, 'auth');
});

test('the Max key is blocked until a safe Console binding and after a key changes', async () => {
  await enforceIncludedUsage();
  const unavailable = await includedAdmission('claude', cwd, await readIncludedPolicy(), { readKey: () => assert.fail('unverified key was read') });
  assert.equal(unavailable.failureKind, 'billing-policy');
  const key = 'sk-ant-api03-TestCredentialOnly-WXYZ';
  const evidence = { keyName: 'TEST_CLAUDE_KEY', organization: 'fixture-org', keyHint: 'sk-ant-api03-Test…WXYZ',
    expiresAt: new Date(Date.now() + 86400000).toISOString(), creditSource: 'claude-max', paidBalanceCents: 0,
    autoReload: false, paymentMethod: false, invoiced: false };
  await assert.rejects(bindClaudeIncludedKey({ ...evidence, autoReload: true }, { readKey: () => assert.fail('paid configuration read a key') }), /prepaid organization/);
  await assert.rejects(bindClaudeIncludedKey(evidence, { readKey: async () => key + 'changed' }), /does not match/);
  const bound = await bindClaudeIncludedKey(evidence, { readKey: async () => key });
  assert.equal(bound.claude.current, true);
  assert.doesNotMatch(JSON.stringify(bound), /TestCredentialOnly|fingerprint/);
  const policy = await readIncludedPolicy();
  const run = await dispatchWithReceipt({ agent: 'claude', cwd, prompt: 'a bounded fixture' }, {
    admit: (agent, directory, selected) => includedAdmission(agent, directory, selected, { readKey: async () => key, receipts: async () => [] }),
    dispatchFn: async request => {
      assert.equal(request[INCLUDED_BILLING].key, key);
      assert.doesNotMatch(JSON.stringify(request), /TestCredentialOnly/);
      return { ok: true };
    },
    record: async receipt => assert.equal(receipt.billingMode, 'included'),
  });
  assert.equal(run.ok, true);
  const rotated = await includedAdmission('claude', cwd, policy, { readKey: async () => key + 'changed', receipts: async () => [] });
  assert.equal(rotated.failureKind, 'auth');
});

test('included usage rejects a paid route even when explicitly requested', async () => {
  const pool = await resolvePool({ policy: { enabled: true, claude: null },
    availableHarnesses: ['codex', 'dsh'], receipts: async () => [],
    inspect: async () => ({ agents: ['codex', 'dsh'].map(id => ({ id, installed: true, authenticated: true, versionVerified: true })) }),
  });
  assert.deepEqual(pool.ready.map(agent => agent.id), ['codex']);
  const direct = await dispatchWithReceipt({ agent: 'dsh', cwd, prompt: 'do not run' }, {
    usagePolicy: async () => ({ enabled: true, claude: null }),
    dispatchFn: () => assert.fail('paid provider dispatched'),
  });
  assert.equal(direct.failureKind, 'billing-policy');
  assert.equal(direct.launchPrevented, true);
});

test('an exhausted job is durable, waits for reset, and has a single retry claim', async () => {
  const reset = Date.now() + 60000;
  const request = { agent: 'codex', cwd, prompt: 'inspect the CLI contract', permissions: { read: true } };
  const result = await dispatchWithReceipt(request, { role: 'Dispatch',
    admit: async () => ({ ok: false, failureKind: 'quota', resetsAt: new Date(reset).toISOString() }),
    dispatchFn: () => assert.fail('quota-blocked request launched'),
  });
  assert.equal(result.queued, true);
  assert.equal(result.launchPrevented, true);
  assert.ok((await listIncludedJobs()).some(job => job.id === result.queueId && job.status === 'waiting'));
  await assert.rejects(retryIncludedJob(result.queueId), /reset time has not arrived/);
  let launches = 0;
  const dispatch = async replay => { assert.equal(replay.prompt, request.prompt); launches++; return { ok: true }; };
  const attempts = await Promise.allSettled([
    retryIncludedJob(result.queueId, { now: reset + 1, dispatch }),
    retryIncludedJob(result.queueId, { now: reset + 1, dispatch }),
  ]);
  assert.equal(launches, 1);
  assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
  assert.equal((await listIncludedJobs()).find(job => job.id === result.queueId).status, 'completed');
});

test('a Claude credit error queues a started write for review without replaying it', async () => {
  const error = 'Your credit balance is too low to access the Anthropic API.';
  assert.equal(classifyFailure(error).failureKind, 'quota');
  const result = await dispatchWithReceipt({ agent: 'claude', cwd, prompt: 'a potentially partial edit', permissions: { write: true } }, {
    role: 'Dispatch', admit: async () => ({ ok: true, key: 'fixture' }),
    dispatchFn: async () => ({ ok: false, error, failureKind: 'quota' }), record: async () => {},
  });
  assert.equal(result.queued, true);
  assert.equal(result.needsReview, true);
  await assert.rejects(retryIncludedJob(result.queueId), /Review the prior attempt/);
});
