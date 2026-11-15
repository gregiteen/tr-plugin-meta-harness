import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runRouterBenchmark, scoreRetrieval, checkThresholds, validateCorpus, loadCapabilityRouter, readInstalledCatalog } from '../src/router-benchmark.mjs';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';

const corpus = { schemaVersion: 1, id: 'fixture', version: '1', cases: [{ id: 'first', layer: 'capability', surface: 'cli', provenance: 'human', intent: 'Inspect auth status', groups: [['plugin:auth:status']] }] };
const catalog = { schemaVersion: 1, fingerprint: 'fixture', plugins: [{ id: 'auth' }], commands: [{ plugin: 'auth', name: 'status', description: 'Inspect auth status' }] };
const verbs = [{ id: 'plugin:auth:status', verb: 'total-recall auth status', description: 'Inspect auth status' }];
const adapter = { source: { implementation: 'test-double:aggregation-only' }, harvest: () => verbs, shortlist: async () => verbs, questions: candidates => ({ candidates }) };

test('ranking metrics use independent groups, include missing labels, and never invent refusal', () => {
  const c = { groups: [['x', 'y'], ['absent']] };
  const result = scoreRetrieval(c, [{ id: 'noise' }, { id: 'y' }], new Set(['y']));
  assert.equal(result.recallAtK, .5);
  assert.equal(result.reciprocalRank, .25);
  assert.equal(result.labelCoverage, .5);
  assert.equal(result.allStepsCovered, false);
  assert.equal(result.refusalCorrect, null);
  assert.equal(scoreRetrieval({ groups: [] }, [], new Set()).recallAtK, null);
});

test('reject malformed corpus and invalid numeric configuration before routing', async () => {
  assert.throws(() => validateCorpus({ ...corpus, cases: [...corpus.cases, ...corpus.cases] }), /Invalid/);
  assert.throws(() => validateCorpus({ ...corpus, cases: [{ ...corpus.cases[0], groups: [[]] }] }), /Invalid/);
  await assert.rejects(runRouterBenchmark({ catalog, corpus, adapter, repeats: 0 }), /Invalid repeats/);
});

test('unavailable and empty catalogs fail rather than generating success', async () => {
  assert.throws(readInstalledCatalog, /catalog unavailable/);
  await assert.rejects(runRouterBenchmark({ catalog: { plugins: [], commands: [] }, adapter, corpus }), /catalog missing/);
});

test('regression thresholds fail on low recall and incompatible baseline; null cannot pass', async () => {
  const report = await runRouterBenchmark({ catalog, corpus, adapter, catalogSamples: 0, repeats: 2 });
  assert.equal(report.capability.recallAtK, 1);
  assert.equal(report.calls.capabilityRouter, 2);
  assert.equal(report.calls.dispatch, 0);
  const failed = await runRouterBenchmark({ catalog, corpus, adapter: { ...adapter, shortlist: async () => [] }, catalogSamples: 0, minRecall: .9 });
  assert.equal(failed.ok, false);
  assert.equal(failed.thresholdFailures[0].metric, 'recallAtK');
  assert.throws(() => checkThresholds(report, { baseline: { ...report, corpus: { hash: 'different' } } }), /Incompatible/);
  assert.throws(() => checkThresholds(report, { minRecall: NaN }), /Invalid/);
  assert.equal(checkThresholds({ ...report, capability: { ...report.capability, recallAtK: null } }, { minRecall: 0 }).length, 1);
});

test('real host retrieval integration, missing-label coverage and environment restoration', async () => {
  const real = await loadCapabilityRouter();
  const before = process.env.TR_EMBEDDINGS_DISABLED;
  const report = await runRouterBenchmark({ catalog, corpus: { ...corpus, cases: [{ ...corpus.cases[0], groups: [['plugin:does-not-exist:missing']] }] }, adapter: real, catalogSamples: 0, repeats: 2 });
  assert.equal(report.capability.labelCoverage, 0);
  assert.equal(report.capability.recallAtK, 0);
  assert.equal(report.capability.warm.samples, 1);
  assert.equal(report.missingMetrics.costUSD, null);
  assert.equal(process.env.TR_EMBEDDINGS_DISABLED, before);
  assert.match(report.source.capability.retrievalHash, /^[a-f0-9]{64}$/);
});

test('explicit persistence round-trips through validated owner SSSS with native events', async () => {
  const report = await runRouterBenchmark({ catalog, corpus, adapter, catalogSamples: 0, repeats: 1, save: true });
  const store = new PluginStateStore(path.join(configDir(), 'router-benchmarks.jsonl'), 'meta-harness');
  assert.equal(store.read([])[0].id, report.id);
  assert.match(fs.readFileSync(store.documentPath, 'utf8'), /plugin-store:ledger/);
  assert.ok(fs.existsSync(path.join(store.location.root, '.events')));
});

test('CLI rejects execution flags and exposes command in composable manifest', () => {
  const code = 'import {run} from "./cli.mjs"; await run(["node","cli","meta-harness","router-benchmark","--execute","--json"]);';
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Unsupported router-benchmark flag/);
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url)));
  assert.equal(manifest.cli.subcommands.find(c => c.name === 'router-benchmark').effect, 'read');
});
