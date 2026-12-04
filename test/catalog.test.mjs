import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agyModelEvidence, ensureAgyCatalog, getModelCatalog, syncModelCatalog, normalizeModelName, parseOpenRouter, parseArtificialAnalysis, parseSweBenchPro, parseTerminalBench, joinHarnessModels } from '../src/model-catalog.mjs';
import { findBinary, readClaudeAccountModels } from '../src/worker.mjs';
import { routeTask } from '../src/router.mjs';
import { choosePair, readyAgent } from './decision-fixture.mjs';

const source = fs.readFileSync(new URL('../src/model-catalog.mjs', import.meta.url), 'utf8');

test('no benchmark figure or price is written into the source', () => {
  assert.doesNotMatch(source, /sweBenchPro:\s*\d|promptPer1M:\s*\d|passRatePercent:\s*\d/);
  assert.doesNotMatch(fs.readFileSync(new URL('../src/router.mjs', import.meta.url), 'utf8'), /sweBenchPro:\s*\d|BENCHMARK_MATRIX/);
});

test('names normalize across provider prefixes, punctuation and effort suffixes', () => {
  const same = 'claudeopus55';
  for (const name of ['anthropic/claude-opus-5.5', 'claude-opus-5-5', 'claude-opus-5-5-high', 'Claude Opus 5.5 (High)']) assert.equal(normalizeModelName(name), same);
});

test('parsers read real source shapes and skip rows without figures', () => {
  const pricing = parseOpenRouter({ data: [{ id: 'a/m-1', context_length: 100, pricing: { prompt: '0.000002', completion: '0.00001' } }, { id: 'a/no-price', pricing: {} }] });
  assert.deepEqual(pricing.m1, { id: 'a/m-1', promptPer1M: 2, completionPer1M: 10, contextWindow: 100 });
  assert.equal(pricing.noprice, undefined);
  const index = parseArtificialAnalysis({ data: [{ slug: 'm-1', name: 'M 1', evaluations: { artificial_analysis_intelligence_index: 61.2, artificial_analysis_coding_index: null } }, { slug: 'x', evaluations: { artificial_analysis_coding_index: null } }] });
  assert.equal(index.m1.intelligenceIndex, 61.2);
  assert.equal(index.m1.codingIndex, null);
  assert.equal(index.x, undefined);
  const rows = parseSweBenchPro('<tr><td>1</td><td>model-a*</td><td>NEW</td><td>61.50</td><td>±</td><td>3.10</td></tr><tr><td>2</td><td>model-b</td><td>9.67</td><td>±</td><td>2.15</td></tr>');
  assert.deepEqual(rows[0], { rank: 1, model: 'model-a', score: 61.5, ci95: 3.1 });
  assert.equal(rows.length, 2);
  const board = JSON.stringify({ leaderboard: { name: '4-0-0' }, rows: [{ rank: 1, metadata: { model_display: 'M 1', agent_display: 'Codex', reasoning_effort: 'high' }, metrics: { accuracy: 82, accuracy_ci95_half_width: 2, total_cost_usd: 5 } }, { rank: 2, metadata: {}, metrics: {} }] }).replace(/"/g, '\\"');
  assert.deepEqual(parseTerminalBench(`<script>${board}</script>`), { benchmark: '4.0', rows: [{ rank: 1, model: 'M 1', agent: 'Codex', effort: 'high', score: 82, ci95: 2, costUSD: 5 }] });
});

test('a model takes its best board row, and a board name without its vendor still matches', () => {
  const rows = joinHarnessModels({ harnessModels: { claude: [{ id: 'claude-opus-5-5', name: 'Opus' }], codex: [{ id: 'gpt-6-astra', name: 'Astra' }] }, leaderboards: { terminalBench: [{ model: 'Opus 5.5', score: 64.85 }, { model: 'GPT-6 Astra', score: 58.18 }, { model: 'GPT-6 Astra', score: 50.61 }] } });
  assert.equal(rows[0].terminalBench, 64.85);
  assert.equal(rows[1].terminalBench, 58.18);
});

test('an unsynced catalog is empty, a failed source reports its error and keeps its last good data', async () => {
  assert.equal(getModelCatalog().updatedAt, null);
  const responses = {
    'https://openrouter.ai/api/v1/models': { data: [{ id: 'g/gem-1', context_length: 10, pricing: { prompt: '0.000001', completion: '0.000002' } }] },
  };
  const fetchImpl = async url => {
    if (responses[url]) return new Response(JSON.stringify(responses[url]));
    return new Response('down', { status: 503 });
  };
  const run = async (_bin, args) => {
    if (args[0] !== 'ai-models') return { reason: 'timeout' };
    const provider = args[3];
    return { exitCode: 0, stdout: JSON.stringify({ ok: true, providers: { [provider]: {
      ok: true, models: [{ id: provider === 'agy' ? 'gem-1-high' : 'anthropic-fixture', name: 'Fixture' }],
    } } }) };
  };
  const options = { fetchImpl, secret: () => null, run, find: bin => bin, checkAgy: () => [] };
  const first = await syncModelCatalog(options);
  assert.equal(first.ok, false);
  assert.ok(first.failed.some(row => row.source === 'artificialAnalysis' && /No Artificial Analysis key/.test(row.error)));
  assert.ok(first.failed.some(row => row.source === 'sweBenchPro' && /503/.test(row.error)));
  assert.equal(first.sources.artificialAnalysis.attribution.includes('Artificial Analysis'), true);
  const catalog = getModelCatalog();
  assert.equal(first.readBackVerified, true);
  assert.equal(first.harnessSources.codex.code, 'timeout');
  assert.deepEqual(catalog.harnessModels.claude.map(row => row.id), ['anthropic-fixture']);
  assert.equal(catalog.pricing.gem1.promptPer1M, 1);
  const models = joinHarnessModels(catalog).filter(row => row.id === 'gem-1-high');
  assert.equal(models[0].pricing.promptPer1M, 1);
  assert.equal(models[0].sweBenchPro, null);
  delete responses['https://openrouter.ai/api/v1/models'];
  await syncModelCatalog(options);
  const after = getModelCatalog();
  assert.equal(after.sources.openrouter.ok, false);
  assert.equal(after.pricing.gem1.promptPer1M, 1);
});

test('absolute runner paths are checked directly and require an executable file', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-binary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'total-recall');
  fs.writeFileSync(bin, '', { mode: 0o600 });
  assert.equal(findBinary(bin, { PATH: '/usr/bin' }), null);
  fs.chmodSync(bin, 0o700);
  assert.equal(findBinary(bin, { PATH: '/usr/bin' }), bin);
  assert.equal(findBinary(dir, { PATH: '/usr/bin' }), null);
});

test('Claude SDK initialization reports resolved account IDs without sending a turn or including credit-only rows', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-claude-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'claude'), '', { mode: 0o700 });
  const options = {
    env: { PATH: dir, HOME: dir, ANTHROPIC_API_KEY: 'not-included' },
    admission: { claudeToken: 'included-fixture' },
    probe: async (_bin, args, { input, env }) => {
      assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'included-fixture');
      assert.equal(env.ANTHROPIC_API_KEY, undefined);
      assert.equal(JSON.parse(args[args.indexOf('--settings') + 1]).disableAllHooks, true);
      assert.ok(args.includes('--no-session-persistence'));
      const { type, request_id, request } = JSON.parse(input);
      assert.equal(type, 'control_request');
      assert.deepEqual(request, { subtype: 'initialize' });
      const models = [
        { value: 'alias', resolvedModel: 'exact-model' },
        { value: 'default', resolvedModel: 'exact-model' },
        { value: 'unresolved-alias' },
        { value: 'credits', resolvedModel: 'paid-model', description: 'Requires usage credits' },
      ];
      return { exitCode: 0, stdout: JSON.stringify({ response: { request_id, subtype: 'success', response: { models } } }) };
    },
  };
  const inventory = await readClaudeAccountModels(options);
  assert.equal(inventory.ok, true);
  assert.deepEqual(inventory.ids, ['exact-model']);
  const failed = await readClaudeAccountModels({ ...options, probe: async () => ({ reason: 'timeout' }) });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /timeout/);
});

test('routing refreshes cold and stale account models and retains last-good evidence only within its maximum age', async t => {
  const prior = process.env.AGENT_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-account-models-'));
  process.env.AGENT_DIR = dir;
  t.after(() => { process.env.AGENT_DIR = prior; fs.rmSync(dir, { recursive: true, force: true }); });
  const hour = 60 * 60_000;
  const now = () => clock;
  let clock = Date.parse('2026-12-04T01:00:00Z');
  let ids = ['model-exact-low', 'model-exact-high'], calls = 0, reject;
  const options = { now, checkAgy: () => [], find: bin => bin, env: { TOTAL_RECALL_BIN: '/fixture/total-recall', GOOGLE_API_KEY: 'removed' },
    run: async (bin, args, child) => {
      calls++;
      assert.equal(bin, '/fixture/total-recall');
      assert.deepEqual(args, ['ai-models', 'models', '--provider', 'agy', '--json']);
      assert.equal(Object.hasOwn(child.env, 'GOOGLE_API_KEY'), false);
      const agy = reject ? { ok: false, error: { code: reject } }
        : { ok: true, models: ids.map(id => ({ id })) };
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, providers: { agy } }) };
    },
  };
  const select = () => routeTask('Read-only test', {
    policy: { enabled: true, agy: { plan: 'google-personal' } }, admit: async () => ({ ok: true }),
    receipts: async () => [], inspect: async () => ({ agents: [readyAgent('agy')] }),
    ensureAgyCatalog: () => ensureAgyCatalog(options), catalogNow: now,
    requestDecision: ({ state, questions }) => choosePair(questions, 'agy', state.harnesses[0].eligibleModels[0].id),
  });
  assert.equal(getModelCatalog().harnessModels.agy, undefined);
  reject = 'oauth_required';
  const unavailable = await select();
  assert.equal(unavailable.ok, false);
  assert.match(unavailable.excluded[0].reason, /oauth_required/);
  assert.equal(getModelCatalog().harnessSources.agy.fetchedAt, undefined);

  reject = null;
  const cold = await select();
  assert.deepEqual(cold.candidates.map(row => row.model), ids);
  assert.deepEqual(getModelCatalog().harnessModels.agy.map(row => row.id), ids);
  await select();
  assert.equal(calls, 2);

  clock += hour;
  ids = ['model-account-new'];
  const refreshed = await select();
  assert.deepEqual(refreshed.candidates.map(row => row.model), ids);
  const lastGood = getModelCatalog().harnessSources.agy.fetchedAt;
  assert.equal(lastGood, new Date(clock).toISOString());

  clock += hour;
  reject = 'provider_unreachable';
  const retained = await select();
  assert.deepEqual(retained.candidates.map(row => row.model), ids);
  const { inventory } = retained.decisionReceipt.candidates[0];
  assert.equal(inventory.fetchedAt, lastGood);
  assert.equal(inventory.attemptedAt, new Date(clock).toISOString());
  assert.equal(inventory.stale, true);
  assert.equal(inventory.ok, false);
  assert.equal(inventory.code, 'provider_unreachable');
  assert.equal(getModelCatalog().harnessSources.agy.code, inventory.code);

  reject = 'oauth_required';
  const signedOut = await select();
  assert.deepEqual(signedOut.candidates, []);
  assert.equal(getModelCatalog().harnessSources.agy.fetchedAt, lastGood);

  clock += 7 * 24 * hour;
  reject = 'provider_unreachable';
  const expired = await select();
  assert.equal(expired.ok, false);
  assert.deepEqual(expired.candidates, []);
  assert.deepEqual(agyModelEvidence(getModelCatalog(), now()).models, []);
  assert.deepEqual(getModelCatalog().harnessModels.agy.map(row => row.id), ids);
});
