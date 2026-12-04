import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { loadRuntimeConfig, checkRuntimeHealth, callLocalRuntime, callLocalRuntimeRaw, reasoningConfig } from '../src/reasoning.mjs';
import { codexWindowsByLength } from '../src/telemetry.mjs';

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
    readPolicy: async () => ({ enabled: true }),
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
  await assert.rejects(callLocalRuntime('task', '', config, { readPolicy: async () => ({ enabled: true }), resolvePool: async () => ({ ready: [], excluded: [{ harness: 'codex', reason: 'not signed in' }] }) }), /not signed in/);
  await assert.rejects(callLocalRuntime('task', '', config, { readPolicy: async () => ({ enabled: true }), resolvePool: async () => ({ ready: [{ id: 'codex' }] }), dispatch: async () => ({ ok: false, error: 'bootstrap unavailable' }) }), /bootstrap unavailable/);
});

test('the durable caller gets a quota deferral both before selection and at dispatch', async () => {
  const config = { agents: [{ name: 'codex' }] };
  const resetsAt = new Date(Date.now() + 2 * 60_000).toISOString();
  const quota = { harness: 'codex', reason: 'provider quota exhausted', failureKind: 'quota', resetsAt };
  const verify = error => error.code === 'REASONING_DEFERRED' &&
    /quota exhausted/.test(error.message) && error.retryAfterMs >= 60_000 && error.retryAfterMs <= 120_000;
  const readPolicy = async () => ({ enabled: true });
  await assert.rejects(callLocalRuntime('task', '', config, {
    readPolicy, resolvePool: async () => ({ ready: [], excluded: [quota] }),
    dispatch: () => assert.fail('quota-walled harness launched'),
  }), verify);
  await assert.rejects(callLocalRuntime('task', '', config, {
    readPolicy, resolvePool: async () => ({ ready: [{ id: 'codex' }] }),
    dispatch: async () => ({ ok: false, ...quota, error: quota.reason }),
  }), verify);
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
  const dependencies = { readPolicy: async () => ({ enabled: true }), resolvePool: async () => ({ ready: [{ id: 'codex' }] }), dispatch: async (id, prompt, opts) => { sent.push(opts.maxTokens); return { ok: true, response: 'ok' }; } };
  await callLocalRuntime('task', null, { agents: [{ name: 'codex', priority: 0 }] }, dependencies);
  await callLocalRuntime('task', null, { agents: [{ name: 'codex', priority: 0 }], maxTokens: 9000 }, dependencies);
  assert.deepEqual(sent, [64000, 9000]);
});

test('with no reasoning configuration, background reasoning is refused instead of using adapter order', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-reasoning-none-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = loadRuntimeConfig(undefined, { brainDir: root, env: {}, argv: [] });
  assert.deepEqual(config.agents, []);
  let dispatched = false;
  await assert.rejects(callLocalRuntime('task', null, config, { readPolicy: async () => ({ enabled: true }),
    resolvePool: async () => ({ ready: [{ id: 'claude' }, { id: 'codex' }] }), dispatch: async () => { dispatched = true; return { ok: true }; } }),
  /No background reasoning harness is configured/);
  assert.equal(dispatched, false);
});

test('a Codex usage threshold holds reasoning without a model call; unknown usage still runs', async () => {
  const config = { agents: [{ name: 'codex', priority: 1, model: 'model-fixture' }], maxUsagePercent: 80 };
  const sent = [];
  const base = { readPolicy: async () => ({ enabled: true }), resolvePool: async () => ({ ready: [{ id: 'codex' }] }),
    dispatch: async (id, prompt, options) => { sent.push(options.model); return { ok: true, response: 'ok' }; } };
  const weekly = used => ({ primary: { used_percent: used, window_minutes: 10080, resets_at: 9e9 }, secondary: null });
  await assert.rejects(callLocalRuntime('task', null, config, { ...base, readCodexRateLimits: () => weekly(85) }),
    error => error.code === 'REASONING_DEFERRED' && error.retryAfterMs > 0 && /85%.*80%/.test(error.message));
  assert.deepEqual(sent, []);
  assert.equal(await callLocalRuntime('task', null, config, { ...base, readCodexRateLimits: () => weekly(44) }), 'ok');
  assert.equal(await callLocalRuntime('task', null, config, { ...base, readCodexRateLimits: () => null }), 'ok');
  assert.deepEqual(sent, ['model-fixture', 'model-fixture']);
});

test('an operator OpenRouter binding admits a metered harness the included pool excludes', async () => {
  const attempts = [];
  const result = await callLocalRuntime('task', null, { agents: [{ name: 'dsh', priority: 1 }] }, {
    readPolicy: async () => ({ enabled: true, openRouter: { dsh: { keyName: 'KEY_FIXTURE', model: 'vendor/model-fixture' } } }),
    resolvePool: async () => ({ ready: [{ id: 'codex' }], excluded: [{ harness: 'dsh', reason: 'outside the included usage route' }] }),
    dispatch: async id => { attempts.push(id); return { ok: true, response: 'bound' }; } });
  assert.equal(result, 'bound');
  assert.deepEqual(attempts, ['dsh']);
  await assert.rejects(callLocalRuntime('task', null, { agents: [{ name: 'dsh', priority: 1 }] }, {
    readPolicy: async () => ({ enabled: true }), resolvePool: async () => ({ ready: [], excluded: [{ harness: 'dsh', reason: 'outside the included usage route' }] }),
    dispatch: async () => ({ ok: true }) }), /outside the included usage route/);
});

test('reasoning-config sets the primary, keeps an option disabled, validates the model and refuses agents', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-reasoning-set-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const options = { brainDir: root, env: {}, validateModel: (harness, model) => model === 'bad' ? { ok: false, reason: `${harness} does not list bad` } : { ok: true } };
  const empty = await reasoningConfig({}, options);
  assert.equal(empty.configured, false); assert.match(empty.note, /refused until a harness is configured/);
  const set = await reasoningConfig({ agent: 'codex', model: 'model-fixture', maxUsagePercent: 80 }, options);
  assert.deepEqual(set.order, [{ harness: 'codex', model: 'model-fixture' }]);
  const option = await reasoningConfig({ disable: 'dsh' }, options);
  assert.deepEqual(option.order, [{ harness: 'codex', model: 'model-fixture' }]);
  assert.deepEqual(option.config.agents.map(item => [item.name, item.enabled]), [['codex', true], ['dsh', false]]);
  assert.equal(option.maxUsagePercent, 80);
  await assert.rejects(reasoningConfig({ agent: 'codex', model: 'bad' }, options), /does not list bad/);
  await assert.rejects(reasoningConfig({ maxUsagePercent: 150 }, options), /maxUsagePercent/);
  // A refused change leaves the saved file as it was.
  assert.equal(JSON.parse(fs.readFileSync(set.path, 'utf8')).maxUsagePercent, 80);
  await assert.rejects(reasoningConfig({ agent: 'codex' }, { ...options, env: { TR_META_HARNESS_RUN: '1' } }), /Only the operator/);
  await assert.rejects(reasoningConfig({ agent: 'no-such-harness' }, options), /Unknown reasoning harness/);
});

test('Codex limit windows are named by their length, not their slot', () => {
  assert.deepEqual(codexWindowsByLength({ primary: { used_percent: 44, window_minutes: 10080 }, secondary: null }),
    { fiveHour: null, weekly: { used_percent: 44, window_minutes: 10080 } });
  assert.deepEqual(codexWindowsByLength({ primary: { used_percent: 10, window_minutes: 300 }, secondary: { used_percent: 20, window_minutes: 10080 } }),
    { fiveHour: { used_percent: 10, window_minutes: 300 }, weekly: { used_percent: 20, window_minutes: 10080 } });
  assert.deepEqual(codexWindowsByLength({ primary: { used_percent: 5 }, secondary: { used_percent: 6 } }),
    { fiveHour: { used_percent: 5 }, weekly: { used_percent: 6 } });
});

test('Lesson Review fails over from an exhausted harness to the next approved pair', async () => {
  const routed = [], attempts = [];
  const resetsAt = new Date(Date.now() + 2 * 3600_000).toISOString();
  const config = { lessonReview: true, timeout: 5, agents: [{ name: 'codex', model: 'codex-fixture' }, { name: 'claude', model: 'claude-fixture' }] };
  const dependencies = {
    enforceBreaker: async () => {},
    readPolicy: async () => ({ enabled: true }),
    route: async (goal, options) => {
      routed.push(options.availableHarnesses.slice());
      const pair = options.approvedPairs[0];
      return { ok: true, selected: pair.harness, model: pair.model };
    },
    dispatch: async (id, prompt, options) => {
      attempts.push({ id, model: options.model, role: options.role });
      return id === 'codex' ? { ok: false, failureKind: 'quota', error: "You've hit your 5-hour limit", resetsAt }
        : { ok: true, response: 'lesson review analysis' };
    },
  };
  assert.equal(await callLocalRuntime('session transcript', 'context', config, dependencies), 'lesson review analysis');
  assert.deepEqual(attempts.map(attempt => attempt.id), ['codex', 'claude']);
  assert.equal(attempts[1].model, 'claude-fixture');
  assert.equal(attempts[1].role, 'Lesson Review');
  assert.deepEqual(routed, [['codex', 'claude'], ['claude']]);
});

test('Lesson Review defers to the earliest reset only when every approved harness is exhausted', async () => {
  const attempts = [];
  const config = { lessonReview: true, timeout: 5, agents: [{ name: 'codex', model: 'codex-fixture' }, { name: 'claude', model: 'claude-fixture' }] };
  const dependencies = {
    enforceBreaker: async () => {},
    readPolicy: async () => ({ enabled: true }),
    route: async (goal, options) => ({ ok: true, selected: options.approvedPairs[0].harness, model: options.approvedPairs[0].model }),
    dispatch: async (id) => {
      attempts.push(id);
      const hours = id === 'codex' ? 2 : 1;
      return { ok: false, failureKind: 'quota', error: `${id} limit`, resetsAt: new Date(Date.now() + hours * 3600_000).toISOString() };
    },
  };
  await assert.rejects(callLocalRuntime('session transcript', '', config, dependencies), error => {
    assert.equal(error.code, 'REASONING_DEFERRED');
    assert.ok(error.retryAfterMs > 55 * 60_000 && error.retryAfterMs <= 60 * 60_000, `retryAfterMs ${error.retryAfterMs}`);
    assert.match(error.message, /codex limit/);
    assert.match(error.message, /claude limit/);
    return true;
  });
  assert.deepEqual(attempts, ['codex', 'claude']);
});
