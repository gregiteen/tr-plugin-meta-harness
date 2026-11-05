import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getModelCatalog, syncModelCatalog, normalizeModelName, parseOpenRouter, parseArtificialAnalysis, parseSweBenchPro, parseTerminalBench, joinHarnessModels } from '../src/model-catalog.mjs';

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
  const run = () => 'Fetching available models...\ngem-1-high\tGem 1 (High)\n';
  const first = await syncModelCatalog({ fetchImpl, secret: () => null, run });
  assert.equal(first.ok, false);
  assert.ok(first.failed.some(row => row.source === 'artificialAnalysis' && /No Artificial Analysis key/.test(row.error)));
  assert.ok(first.failed.some(row => row.source === 'sweBenchPro' && /503/.test(row.error)));
  assert.equal(first.sources.artificialAnalysis.attribution.includes('Artificial Analysis'), true);
  const catalog = getModelCatalog();
  assert.equal(catalog.pricing.gem1.promptPer1M, 1);
  const models = joinHarnessModels(catalog).filter(row => row.id === 'gem-1-high');
  assert.equal(models[0].pricing.promptPer1M, 1);
  assert.equal(models[0].sweBenchPro, null);
  delete responses['https://openrouter.ai/api/v1/models'];
  await syncModelCatalog({ fetchImpl, secret: () => null, run });
  const after = getModelCatalog();
  assert.equal(after.sources.openrouter.ok, false);
  assert.equal(after.pricing.gem1.promptPer1M, 1);
});
