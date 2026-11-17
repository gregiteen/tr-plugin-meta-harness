import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadRuntimeConfig, checkRuntimeHealth, callLocalRuntime, callLocalRuntimeRaw } from '../src/reasoning.mjs';

test('reasoning config honors operator preferences without native flags or model defaults', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reasoning-config-'));
  try {
    fs.mkdirSync(path.join(root, 'config'), { recursive: true });
    fs.writeFileSync(path.join(root, 'config/brain.json'), JSON.stringify({ preferred_agent: 'codex' }));
    const options = { brainDir: root, env: {}, argv: [], embedding: { model: 'embedding-fixture' } };
    const config = loadRuntimeConfig(undefined, options);
    assert.equal(config.agents[0].name, 'codex');
    assert.equal(config.agents.some(agent => agent.name === 'gemini'), false);
    assert.equal(config.agents.some(agent => agent.model), false);
    assert.deepEqual(config.embedding, options.embedding);
    assert.equal(loadRuntimeConfig(undefined, { ...options, env: { TR_CLI_AGENT: 'claude' } }).agents[0].name, 'claude');
    assert.equal(loadRuntimeConfig(undefined, { ...options, env: { TR_CLI_AGENT: 'codex' }, argv: ['--agent=claude'] }).agents[0].name, 'claude');
    fs.mkdirSync(path.join(root, 'config/meta-harness'));
    fs.writeFileSync(path.join(root, 'config/meta-harness/reasoning.json'), JSON.stringify({ agents: [{ name: 'codex', flags: '--unsafe' }] }));
    assert.throws(() => loadRuntimeConfig(undefined, options), /flags belong/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('reasoning health requires measured readiness rather than binary presence', async () => {
  const report = await checkRuntimeHealth({ agents: [{ name: 'codex', binary: 'codex' }] }, {
    inspect: async () => ({ agents: [{ id: 'codex', installed: true, authenticated: 'unknown', versionVerified: true }] }),
  });
  assert.equal(report.status, 'degraded');
  assert.deepEqual(report.available, []);
});

test('reasoning filters the readiness pool and uses common receipt dispatch for every attempt', async () => {
  const attempts = [];
  const config = { timeout: 5, agents: [{ name: 'agy', priority: 0 }, { name: 'claude', priority: 1 }, { name: 'codex', priority: 2 }] };
  const dependencies = {
    resolvePool: async options => { assert.equal(options.allowUnknownAuth, false); return { ready: [{ id: 'claude' }, { id: 'codex' }] }; },
    dispatch: async (id, prompt, options) => { attempts.push({ id, prompt, options }); return id === 'claude' ? { ok: false, error: 'fixture timeout' } : { ok: true, response: 'fixture answer' }; },
  };
  assert.equal(await callLocalRuntime('task', 'context', config, dependencies), 'fixture answer');
  assert.deepEqual(attempts.map(attempt => attempt.id), ['claude', 'codex']);
  assert.equal(attempts[0].options.write, false);
  assert.equal(attempts[0].options.timeoutMs, 5000);
  assert.equal(attempts[0].options.role, 'Reasoning');
  assert.equal(attempts[0].prompt, '[total-recall:internal-job]\ncontext\n\n---\n\ntask');
  // Internal reasoning: one bounded, unsaved generation with no goal check.
  assert.equal(attempts[0].options.internalReasoning, true);
  assert.equal(attempts[0].options.maxTurns, 1);
  assert.equal(attempts[0].options.maxTokens, 64000);
  assert.deepEqual(await callLocalRuntimeRaw([{ role: 'system', content: 'context' }, { role: 'user', content: 'task' }], config, undefined, dependencies), { role: 'assistant', content: 'fixture answer' });
});

test('no ready harness and failed attempts are explicit failures, not provider text', async () => {
  const config = { agents: [{ name: 'codex' }] };
  await assert.rejects(callLocalRuntime('task', '', config, { resolvePool: async () => ({ ready: [], excluded: [{ harness: 'codex', reason: 'not signed in' }] }) }), /not signed in/);
  await assert.rejects(callLocalRuntime('task', '', config, { resolvePool: async () => ({ ready: [{ id: 'codex' }] }), dispatch: async () => ({ ok: false, error: 'bootstrap unavailable' }) }), /bootstrap unavailable/);
});

test('reasoning token bound defaults to 64000 and keeps an explicit positive override', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-reasoning-tokens-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { brainDir: root, env: {}, argv: [] };
  assert.equal(loadRuntimeConfig(undefined, options).maxTokens, 64000);
  fs.mkdirSync(path.join(root, 'config', 'meta-harness'), { recursive: true });
  const file = path.join(root, 'config', 'meta-harness', 'reasoning.json');
  fs.writeFileSync(file, JSON.stringify({ maxTokens: 120000 }));
  assert.equal(loadRuntimeConfig(undefined, options).maxTokens, 120000);
  for (const bad of [0, -1, 1.5, '64000']) {
    fs.writeFileSync(file, JSON.stringify({ maxTokens: bad }));
    assert.throws(() => loadRuntimeConfig(undefined, options), /maxTokens must be a positive integer/);
  }
  const sent = [];
  const dependencies = { resolvePool: async () => ({ ready: [{ id: 'codex' }] }), dispatch: async (id, prompt, opts) => { sent.push(opts.maxTokens); return { ok: true, response: 'ok' }; } };
  await callLocalRuntime('task', null, { agents: [{ name: 'codex', priority: 0 }] }, dependencies);
  await callLocalRuntime('task', null, { agents: [{ name: 'codex', priority: 0 }], maxTokens: 9000 }, dependencies);
  assert.deepEqual(sent, [64000, 9000]);
});
