import { dispatchAgent } from './probe-session.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindClaudeIncludedKey, bindClaudeMaxPlan, bindOpenRouter, enforceIncludedUsage, evaluateCodexAllowance, includedAdmission, openRouterAdmission, readIncludedPolicy } from '../src/included-usage.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { resolvePool } from '../src/pool.mjs';
import { archiveUnreplayableReasoning, cancelIncludedJob, listIncludedJobs, retryIncludedJob, queueIncludedJob, nextPipelineRetry, recoverLegacyQuota } from '../src/usage-queue.mjs';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { classifyFailure, INCLUDED_BILLING } from '../src/worker.mjs';
import { jobSuccessors, startJob } from '../src/jobs.mjs';

test('legacy native quota evidence queues the original job once and resumes its saved session', async () => {
  await enforceIncludedUsage();
  const workspace = process.cwd();
  const job = startJob('dispatch', { id: 'legacy-native-quota', cwd: workspace });
  const sessionId = 'native-claude-session';
  const file = job.log.replace(/\.log$/, '.events.jsonl');
  const writeSession = (directory, request = {}) => fs.writeFileSync(file.replace('.events.jsonl', '.session.json'),
    JSON.stringify({ workspace: directory, request: { agent: 'claude', ...request } }));
  writeSession(workspace);
  const failure = { ok: false, failureKind: 'agent', error: "You've hit your session limit · resets 10:10pm (UTC)" };
  job.finish(failure);
  fs.writeFileSync(file.replace('.events.jsonl', '.status.json'), JSON.stringify({ state: 'failed', session_id: sessionId }));
  const time = '2026-12-03T21:24:39.000Z';
  const events = [{ kind: 'session', text: `Claude session ${sessionId}`, sessionId },
    { kind: 'error', text: 'rate_limit' }, { kind: 'finish', ...failure }];
  const writeEvents = () => fs.writeFileSync(file, events.map(event => JSON.stringify({ ...event, t: time })).join('\n'));
  writeEvents();
  const resetsAt = '2026-12-03T22:10:00.000Z';
  await assert.rejects(recoverLegacyQuota(job.job, { resetsAt: '2026-12-03T17:10:00.000Z' }), /explicit UTC reset/);
  fs.appendFileSync(file, '\n{interrupted');
  await assert.rejects(recoverLegacyQuota(job.job, { resetsAt, apply: true }), /incomplete journal evidence/);
  writeEvents();
  events.splice(1, 0, { kind: 'step-start', tool: 'Bash' });
  writeEvents();
  assert.match((await recoverLegacyQuota(job.job, { resetsAt, apply: true })).error, /Prior tool use/);
  events.splice(1, 1);
  writeEvents();
  writeSession(workspace, { maxTurns: 1, maxTokens: 24_000 });
  assert.match((await recoverLegacyQuota(job.job, { resetsAt, apply: true })).error, /explicit cap/);
  writeSession(path.join(configDir(), 'missing-publisher-workspace'));
  assert.match((await recoverLegacyQuota(job.job, { resetsAt, apply: true })).error, /no longer exists/);
  writeSession(workspace);
  assert.equal((await recoverLegacyQuota(job.job, { resetsAt })).registered, false);
  const registrations = await Promise.all([recoverLegacyQuota(job.job, { resetsAt, apply: true }),
    recoverLegacyQuota(job.job, { resetsAt, apply: true })]);
  assert.equal(registrations.filter(receipt => receipt.registered).length, 1);
  const held = await retryIncludedJob(job.job, { now: Date.parse(time), resume: async (origin, _text, options) => {
    assert.equal(origin, job.job);
    assert.equal(options.includedUsageOnly, true);
    return { ok: false, failureKind: 'quota', resetsAt, launchPrevented: true };
  } });
  assert.equal(held.job.status, 'waiting');
  assert.equal(held.job.resetsAt, resetsAt);
  assert.equal(held.job.successorJobId, null);
  const result = await retryIncludedJob(job.job, { now: Date.parse(resetsAt) - 1, resume: async (origin, text, options) => {
    assert.equal(origin, job.job);
    assert.match(text, /saved session/);
    assert.equal(options.includedUsageOnly, true);
    return { ok: true, parentJob: origin, job: 'verified-successor' };
  } });
  assert.equal(result.job.status, 'completed');
  assert.equal(result.job.recovery.sessionId, sessionId);
  assert.equal(result.job.successorJobId, 'verified-successor');
  const continuation = startJob('resume', { id: 'verified-successor', cwd: workspace, parentJob: job.job });
  continuation.finish({ ok: true, parentJob: job.job });
  assert.deepEqual(jobSuccessors(job.job, job.startedAt, sessionId).map(row => row.id), ['verified-successor']);
});

test('explicit OpenRouter binding is scoped and its quota cannot enter the subscription queue', async () => {
  const keyName = 'TEST_OPENROUTER_API_KEY';
  const model = 'deepseek/deepseek-v4.1-flash';
  const key = 'sk-or-v1-test';
  await assert.rejects(bindOpenRouter('pi', keyName, model, { verify: () => assert.fail('unexpected key read') }), /requires DSH/);
  await assert.rejects(bindOpenRouter('dsh', keyName, 'missing-provider', { verify: () => assert.fail('unexpected key read') }), /requires DSH/);
  await bindOpenRouter('dsh', keyName, model, { verify: async name => name === keyName });
  const policy = await readIncludedPolicy();
  assert.deepEqual(policy.openRouter.dsh, { keyName, model });
  assert.equal((await openRouterAdmission('hermes', policy, { readKey: () => assert.fail('unexpected key read') })).ok, false);
  const result = await dispatchWithReceipt({ agent: 'dsh', cwd: process.cwd(), prompt: 'OpenRouter probe', permissions: { write: false } }, {
    usagePolicy: async () => policy,
    includedRoute: async () => ({ ok: false, failureKind: 'not-ready', candidates: [] }),
    admit: () => assert.fail('must not use subscription admission'),
    admitOpenRouter: (agent, state) => openRouterAdmission(agent, state, { readKey: async name => name === keyName ? key : '' }),
    dispatchFn: async request => {
      assert.deepEqual(request[INCLUDED_BILLING].openRouter, { key, keyName, model });
      return { ok: false, failureKind: 'quota', exitCode: 1 };
    },
    record: async receipt => {
      assert.equal(receipt.billingMode, 'openrouter');
      return { id: 'test-receipt' };
    },
  });
  assert.equal(result.billingMode, 'openrouter');
  assert.equal(result.queued, undefined);
});

const cwd = process.cwd();

test('reconciliation archives unreplayable reasoning and preserves replayable or unexpired jobs', async () => {
  const now = Date.now();
  const expired = { resetsAt: new Date(now - 1000).toISOString() };
  const future = { resetsAt: new Date(now + 60_000).toISOString() };
  const request = { agent: 'codex', cwd, prompt: 'original recorded task', permissions: { read: true } };
  const old = await queueIncludedJob(request, expired, { role: 'Reasoning' });
  const untouched = await queueIncludedJob(request, future, { role: 'Reasoning' });
  const replayable = await queueIncludedJob(request, expired, { role: 'Dispatch' });
  const archive = new PluginStateStore(path.join(configDir(), 'unreplayable-reasoning.json'), 'meta-harness');

  assert.deepEqual(await archiveUnreplayableReasoning({ now }), { ok: true, eligible: 1, archived: 0 });
  assert.deepEqual(archive.read([]), []);
  assert.deepEqual(await archiveUnreplayableReasoning({ apply: true, now }), { ok: true, eligible: 1, archived: 1 });
  assert.equal(archive.read([])[0].task, request.prompt);
  const jobs = await listIncludedJobs();
  assert.equal(jobs.find(job => job.id === old.id).status, 'failed');
  assert.equal(jobs.find(job => job.id === untouched.id).status, 'waiting');
  assert.equal(jobs.find(job => job.id === replayable.id).canRetry, true);
  assert.deepEqual(await archiveUnreplayableReasoning({ apply: true, now }), { ok: true, eligible: 0, archived: 0 });
  assert.equal(await nextPipelineRetry(now), replayable.id);
  await cancelIncludedJob(replayable.id);
});
const validAccount = { account: { type: 'chatgpt', planType: 'prolite' } };
const noPaid = { hasCredits: false, unlimited: false, balance: '0.00' };
const accountReport = (usedPercent, credits = noPaid) => ({
  account: validAccount,
  limits: { rateLimits: { primary: { usedPercent, resetsAt: 2000000000 }, credits } },
});

test('Codex uses an included ChatGPT window and refuses unknown or funded paid credit', () => {
  assert.equal(evaluateCodexAllowance(accountReport(40)).ok, true);
  assert.deepEqual(evaluateCodexAllowance(accountReport(100), 0), {
    observedAt: new Date(0).toISOString(), usagePercent: 100,
    windows: [{ usedPercent: 100, windowMinutes: null, resetsAt: new Date(2000000000000).toISOString() }],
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

test('bound Max dispatch verifies the same native account and clears paid credentials', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-claude-auth-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const organization = 'fixture-max-organization';
  const readOrganization = async () => organization;
  await assert.rejects(bindClaudeMaxPlan({ organization, usageCreditsEnabled: true }, { readOrganization }), /Usage credits are off/);
  await assert.rejects(bindClaudeMaxPlan({ organization: 'other', usageCreditsEnabled: false }, { readOrganization }), /does not match/);
  await bindClaudeMaxPlan({ organization, usageCreditsEnabled: false }, { readOrganization });
  const policy = await readIncludedPolicy();
  const attempts = [];
  let active = organization;
  const probe = async (_binary, args, options) => {
    if (args[0] === '--version') return { exitCode: 0, stdout: '2.1.285' };
    const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
    assert.equal(settings.env.ANTHROPIC_API_KEY, '');
    assert.equal(settings.env.ANTHROPIC_AUTH_TOKEN, '');
    assert.equal(settings.env.CLAUDE_CODE_OAUTH_TOKEN, '');
    assert.equal(settings.env.ANTHROPIC_BASE_URL, 'https://api.anthropic.com');
    assert.equal(settings.apiKeyHelper, '');
    assert.equal(options.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(options.cwd, root);
    assert.equal(args.includes('--setting-sources'), false);
    assert.equal(args.includes('--tools'), false);
    if (args.includes('auth')) return { exitCode: 0, stdout: JSON.stringify({
      loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', orgId: active,
    }) };
    attempts.push(args);
    return { exitCode: 0, stdout: '{"type":"result","subtype":"success","result":"ready"}' };
  };
  const dispatch = () => dispatchWithReceipt({ agent: 'claude', cwd: root, prompt: 'verify plan', tools: 'none', settingSources: 'project' }, {
    usagePolicy: async () => policy,
    admit: (agent, directory, selected) => includedAdmission(agent, directory, selected, {
      readKey: () => assert.fail('a subscription run read an API key'), receipts: async () => [],
    }),
    dispatchFn: request => dispatchAgent(request, { probe, env: { PATH: root, ANTHROPIC_API_KEY: 'ambient' }, bootstrap: async () => 'verify plan' }),
    record: async () => {},
  });
  const result = await dispatch();
  assert.equal(result.response, 'ready', result.error);
  active = 'different-native-account';
  assert.equal((await dispatch()).failureKind, 'auth');
  assert.equal(attempts.length, 1);
  const pool = await resolvePool({ policy, receipts: async () => [], inspect: async options => {
    assert.equal(options.claudePlan, organization);
    return { agents: [{ id: 'claude', installed: true, authenticated: true, versionVerified: true }] };
  } });
  assert.deepEqual(pool.ready.map(agent => agent.id), ['claude']);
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

test('an exhausted job is durable, rechecks live admission before reset, and has a single retry claim', async () => {
  const reset = Date.now() + 60000;
  const request = { agent: 'codex', cwd, prompt: 'inspect the CLI contract', permissions: { read: true } };
  const result = await dispatchWithReceipt(request, { role: 'Dispatch',
    admit: async () => ({ ok: false, failureKind: 'quota', resetsAt: new Date(reset).toISOString() }),
    dispatchFn: () => assert.fail('quota-blocked request launched'),
  });
  assert.equal(result.queued, true);
  assert.equal(result.launchPrevented, true);
  assert.ok((await listIncludedJobs()).some(job => job.id === result.queueId && job.status === 'waiting'));
  let launches = 0;
  const dispatch = async replay => { assert.equal(replay.prompt, request.prompt); launches++; return { ok: true }; };
  const attempts = await Promise.allSettled([
    retryIncludedJob(result.queueId, { now: reset - 1, dispatch }),
    retryIncludedJob(result.queueId, { now: reset - 1, dispatch }),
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

test('a deferred route retains its goal, limits and result schema on retry', async () => {
  await enforceIncludedUsage();
  const controls = { goal: 'verify the operation', maxTurns: 4, maxTokens: 100, maxBudgetUsd: 1, resultSchema: { type: 'object' } };
  const queued = await queueIncludedJob({ agent: 'codex', cwd, prompt: 'operation' }, { failureKind: 'quota' }, {
    role: 'Routed', launchPrevented: true, replay: { kind: 'route', controls, gate: true },
  });
  const result = await retryIncludedJob(queued.id, { route: async (task, options) => {
    assert.equal(task, 'operation');
    for (const [key, value] of Object.entries(controls)) assert.deepEqual(options[key], value);
    return { ok: true };
  } });
  assert.equal(result.ok, true);
});

test('a timed Claude subscription limit is a quota refusal in the provider timezone', () => {
  assert.deepEqual(classifyFailure("You've hit your 5-hour limit · resets 10pm (America/Denver)", new Date('2026-12-02T01:40:00Z')), {
    failureKind: 'quota', resetsAt: '2026-12-02T05:00:00.000Z',
  });
});

test('a capacity-held pipeline is retried by live admission without losing its controls', async () => {
  await enforceIncludedUsage();
  const controls = { execute: true, mode: 'pipeline', maxTokens: 1000 };
  const reset = Date.now() + 60000;
  const queued = await queueIncludedJob({ agent: 'codex', cwd, prompt: 'pipeline task' }, {
    failureKind: 'circuit-breaker', resetsAt: new Date(reset).toISOString(),
  }, { role: 'Coordinate', launchPrevented: true, replay: { kind: 'coordinate', controls } });
  assert.equal(await nextPipelineRetry(reset - 1), queued.id);
  assert.equal(await nextPipelineRetry(reset + 1), queued.id);
  const first = await retryIncludedJob(queued.id, { now: reset + 1, coordinate: async (task, options) => {
    assert.equal(task, 'pipeline task');
    assert.deepEqual(options, { ...controls, cwd, retryId: queued.id });
    return { ok: false, queued: true, failureKind: 'circuit-breaker' };
  } });
  assert.equal(first.usageJob.status, 'waiting');
  assert.equal(first.usageJob.reason, 'shared-capacity');
  assert.equal(await nextPipelineRetry(Date.parse(first.usageJob.finishedAt) + 120000), null);
  assert.equal(await nextPipelineRetry(Date.parse(first.usageJob.finishedAt) + 300001), queued.id);
});

test('a launch refused for quota records a quota wall, so routing sees the harness as exhausted (A-124)', async () => {
  const { activeQuotaWalls } = await import('../src/learner.mjs');
  const reset = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const records = [];
  const result = await dispatchWithReceipt({ agent: 'codex', cwd, prompt: 'build the plugin', permissions: { read: true } }, {
    role: 'Dispatch', record: async receipt => { records.push(receipt); return receipt; },
    admit: async () => ({ ok: false, failureKind: 'quota', error: 'Codex has reached an included usage limit.', resetsAt: reset }),
    dispatchFn: () => assert.fail('quota-blocked request launched'),
  });
  assert.equal(result.launchPrevented, true);
  const wall = records.find(r => r.failureKind === 'quota');
  assert.ok(wall, 'a quota receipt is written for a prevented launch');
  assert.equal(wall.harness, 'codex');
  assert.equal(wall.resetsAt, reset);
  assert.equal(wall.billingMode, 'included');
  const walls = activeQuotaWalls([{ ...wall, timestamp: new Date().toISOString() }]);
  assert.equal(walls.codex.until, reset);
});
