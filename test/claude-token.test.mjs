import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { bindClaudeToken, claudeTokenCurrent, includedAdmission, includedUsageStatus, readIncludedPolicy } from '../src/included-usage.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { resolvePool } from '../src/pool.mjs';
import { decisionFixture } from './decision-fixture.mjs';
import { routeTask } from '../src/router.mjs';
import { claudeTokenAccepted, INCLUDED_BILLING, inspectAgents } from '../src/worker.mjs';

// A fixture value shaped like a claude setup-token, never a real credential.
const TOKEN = 'sk-ant-oat01-fixture_token-not-real';
const ORG = 'fixture-org';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const subscription = { loggedIn: true, apiProvider: 'firstParty', authMethod: 'oauth_token', orgId: ORG, subscriptionType: 'max' };
const reset = () => new Date(Date.now() + 6 * 3600_000).toISOString();

test('Claude accepts a subscription login and refuses an API key, a sign-out and another provider', () => {
  assert.equal(claudeTokenAccepted(subscription), true);
  assert.equal(claudeTokenAccepted({ loggedIn: true, apiProvider: 'firstParty', authMethod: 'claude.ai' }), true);
  assert.equal(claudeTokenAccepted({ ...subscription, authMethod: 'api_key' }), false);
  assert.equal(claudeTokenAccepted({ ...subscription, apiKeySource: 'ANTHROPIC_API_KEY' }), false);
  assert.equal(claudeTokenAccepted({ ...subscription, loggedIn: false }), false);
  assert.equal(claudeTokenAccepted({ ...subscription, apiProvider: 'bedrock' }), false);
  assert.equal(claudeTokenAccepted(null), false);
});

test('binding keeps only the token fingerprint, and refuses what Claude does not accept as Max', async () => {
  const readKey = async name => (name === 'CLAUDE_CODE_OAUTH_TOKEN' ? TOKEN : assert.fail(`read ${name}`));
  await assert.rejects(bindClaudeToken({}, { readKey, readAccount: async () => ({ ...subscription, authMethod: 'api_key' }) }), /did not accept/);
  await assert.rejects(bindClaudeToken({}, { readKey, readAccount: async () => ({ ...subscription, subscriptionType: 'pro' }) }), /pro plan, not Max/);
  await assert.rejects(bindClaudeToken({}, { readKey, readAccount: async () => null }), /did not accept/);
  assert.equal(claudeTokenCurrent(await readIncludedPolicy()), false);

  const status = await bindClaudeToken({}, { readKey, readAccount: async token => (token === TOKEN ? subscription : null) });
  assert.deepEqual({ ...status.claudeToken, verifiedAt: undefined }, { keyName: 'CLAUDE_CODE_OAUTH_TOKEN', organization: ORG, verifiedAt: undefined });
  const policy = await readIncludedPolicy();
  assert.equal(policy.enabled, true);
  assert.equal(policy.claudeToken.fingerprint, sha256(TOKEN));
  assert.ok(!JSON.stringify(policy).includes(TOKEN), 'the policy never stores the token');
  assert.ok(!JSON.stringify(await includedUsageStatus()).includes(sha256(TOKEN)), 'status never shows the fingerprint');
});

test('admission hands a run the bound token, and refuses a token that changed in Auth', async () => {
  const policy = await readIncludedPolicy();
  const receipts = async () => [];
  const admitted = await includedAdmission('claude', process.cwd(), policy, { receipts, readToken: async () => TOKEN });
  assert.deepEqual(admitted, { ok: true, claudeToken: TOKEN });
  const changed = await includedAdmission('claude', process.cwd(), policy, { receipts, readToken: async () => `${TOKEN}-rotated` });
  assert.equal(changed.ok, false);
  assert.equal(changed.failureKind, 'auth');
  assert.match(changed.error, /changed in Total Recall Auth/);

  const result = await dispatchWithReceipt({ agent: 'claude', cwd: process.cwd(), prompt: 'token probe', permissions: { write: false }, isolated: true }, {
    usagePolicy: async () => policy,
    admit: (agent, cwd, state) => includedAdmission(agent, cwd, state, { receipts, readToken: async () => TOKEN }),
    dispatchFn: async request => {
      assert.equal(request[INCLUDED_BILLING].claudeToken, TOKEN);
      assert.equal(request[INCLUDED_BILLING].claudePlan, undefined);
      return { ok: true, exitCode: 0, response: 'ok' };
    },
    record: async receipt => ({ id: 'token-receipt', ...receipt }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.billingMode, 'included');
});

test('a node with the bound token routes to Claude with no login on the machine', async () => {
  // Claude reports no native login here; the bound token in Auth is what makes it ready.
  const inspect = async () => ({ agents: [
    { id: 'claude', installed: true, authenticated: false, version: '1', versionVerified: true },
    { id: 'codex', installed: true, authenticated: true, version: '1', versionVerified: true },
  ] });
  const pool = await resolvePool({ inspect, receipts: async () => [] });
  assert.ok(pool.ready.some(agent => agent.id === 'claude'));
  const walledCodex = async () => [{ id: 'r', timestamp: new Date().toISOString(), harness: 'codex', success: false, failureKind: 'quota', billingMode: 'included', resetsAt: reset() }];
  const route = await routeTask('Rename the config loader helper', { ...decisionFixture(), inspect, fleet: () => ({ ok: true, nodes: [] }), receipts: walledCodex,
    admit: (agent, at, policy) => includedAdmission(agent, at, policy, { receipts: walledCodex, readToken: async () => TOKEN }),
    codexAllowance: () => assert.fail('a walled harness was asked') });
  assert.equal(route.selected, 'claude');
});

test('a Claude run with the token gets it from Auth and every other credential stays blank', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-token-bin-'));
  try {
    fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    const calls = [];
    const probe = async (binary, args, options = {}) => {
      calls.push({ args, env: options.env || {} });
      if (args.includes('--version')) return { exitCode: 0, stdout: '2.1.0 (Claude Code)' };
      return { exitCode: 0, stdout: JSON.stringify(subscription) };
    };
    const { agents } = await inspectAgents({ probe, env: { PATH: bin, HOME: os.tmpdir(), CLAUDE_CODE_OAUTH_TOKEN: 'ambient-must-not-leak' }, ids: ['claude'], claudeToken: TOKEN });
    assert.equal(agents[0].authenticated, true);
    const status = calls.find(call => call.args.includes('status'));
    assert.equal(status.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN, 'the token comes from Auth, not the ambient environment');
    const settings = JSON.parse(status.args[status.args.indexOf('--settings') + 1]);
    assert.equal(settings.env.ANTHROPIC_API_KEY, '');
    assert.equal(settings.env.ANTHROPIC_AUTH_TOKEN, '');
    assert.ok(!Object.hasOwn(settings.env, 'CLAUDE_CODE_OAUTH_TOKEN'), 'the token is the one credential left in place');
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
});
