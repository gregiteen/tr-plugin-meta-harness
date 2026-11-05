import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchTask, resolveHarnessEnv, HARNESS_SPECS, queryHarnessUsage, buildHarnessArgs } from '../src/compat-harness.mjs';

test('compatibility dispatch uses the common boundary with read-only and verified-auth defaults', async () => {
  let request, metadata;
  const result = await dispatchTask('codex', 'inspect the fixture', { cwd: process.cwd(), model: 'configured-fixture' }, {
    dispatch: async (value, options) => { request = value; metadata = options; return { ok: true, response: 'fixture answer' }; },
  });
  assert.equal(result.success, true);
  assert.deepEqual(request.permissions, { read: true, write: false });
  assert.equal(request.allowUnknownAuth, false);
  assert.equal(request.model, 'configured-fixture');
  assert.equal(metadata.role, 'Dispatch');
});

test('unsupported restrictions fail before the common dispatch and auth opt-in stays explicit', async () => {
  let called = false;
  await assert.rejects(dispatchTask('codex', 'inspect', { tools: 'none' }, { dispatch: async () => { called = true; } }), /does not support/);
  assert.equal(called, false);
  await dispatchTask('claude', 'inspect', { tools: 'none', settingSources: 'local', allowUnknownAuth: true }, {
    dispatch: async request => { assert.equal(request.allowUnknownAuth, true); assert.equal(request.tools, 'none'); assert.equal(request.settingSources, 'local'); return { ok: false, error: 'fixture failure' }; },
  });
  assert.throws(() => buildHarnessArgs(HARNESS_SPECS.claude, { settingSources: 'arbitrary' }), /Invalid/);
});

test('remote compatibility dispatch requires an explicit workspace and preserves its target spelling', async () => {
  await assert.rejects(dispatchTask('codex', 'fixture', { node: 'remote-fixture' }), /explicit absolute workspace/);
  await dispatchTask('codex', 'fixture', { node: 'remote-fixture', cwd: 'C:\\fixture\\workspace' }, { dispatch: async request => {
    assert.equal(request.cwd, 'C:\\fixture\\workspace');
    assert.equal(request.node, 'remote-fixture');
    return { ok: true };
  } });
});

test('environment compatibility resolves only this adapter credentials and strips ambient keys', async () => {
  const asked = [];
  const native = await resolveHarnessEnv(HARNESS_SPECS.codex, { PATH: '/bin', OPENAI_API_KEY: 'unrelated', TR_SECRETS_PASSWORD: 'never-forward' }, { readSecret: async key => { asked.push(key); return 'fixture'; } });
  assert.deepEqual(native, { PATH: '/bin' });
  assert.deepEqual(asked, []);
  const scoped = await resolveHarnessEnv(HARNESS_SPECS.dsh, { PATH: '/bin', ANTHROPIC_API_KEY: 'unrelated' }, { readSecret: async key => { asked.push(key); return 'fixture-router'; } });
  assert.deepEqual(asked, ['DEVELOPER_OPENROUTER_API_KEY']);
  assert.equal(scoped.OPENROUTER_API_KEY, 'fixture-router');
  assert.equal(scoped.ANTHROPIC_API_KEY, undefined);
});

test('usage compatibility preserves unknown measurements and reports owner failures', async () => {
  const result = await queryHarnessUsage({ inspectQuotas: async () => ({ ok: true, quotas: { codex: { installed: true, status: 'unverified', version: 'fixture', rolling5hUsedPercent: null, weeklyUsedPercent: null }, metered: {} } }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].authed, false);
  assert.equal(result[0].rolling5hRemainingPct, '—');
  assert.equal(result[0].isCurrent, null);
  await assert.rejects(queryHarnessUsage({ inspectQuotas: async () => ({ ok: false, error: 'fixture owner unavailable' }) }), /owner unavailable/);
});
