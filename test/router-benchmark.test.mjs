import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runRouterBenchmark, scoreRetrieval, checkThresholds, validateCorpus, loadCapabilityRouter, readInstalledCatalog, catalogCases, resolveLabels } from '../src/router-benchmark.mjs';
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
  const checkedAdapter = { ...adapter, shortlist: async (_intent, options) => {
    assert.equal(options.queryEmbedding, null);
    return verbs;
  } };
  const report = await runRouterBenchmark({ catalog, corpus, adapter: checkedAdapter, catalogSamples: 0, repeats: 2 });
  assert.equal(report.capability.recallAtK, 1);
  assert.equal(report.calls.capabilityRouter, 2);
  assert.equal(report.calls.actionableRouter, 2);
  assert.equal(report.calls.dispatch, 0);
  const failed = await runRouterBenchmark({ catalog, corpus, adapter: { ...adapter, shortlist: async () => [] }, catalogSamples: 0, minRecall: .9 });
  assert.equal(failed.ok, false);
  assert.equal(failed.thresholdFailures[0].metric, 'recallAtK');
  assert.throws(() => checkThresholds(report, { baseline: { ...report, corpus: { hash: 'different' } } }), /Incompatible/);
  assert.throws(() => checkThresholds(report, { minRecall: NaN }), /Invalid/);
  assert.equal(checkThresholds({ ...report, capability: { ...report.capability, recallAtK: null } }, { minRecall: 0 }).length, 1);
});

test('real host retrieval integration uses lexical ranking and reports missing-label coverage', async () => {
  const real = await loadCapabilityRouter();
  const report = await runRouterBenchmark({ catalog, corpus: { ...corpus, cases: [{ ...corpus.cases[0], groups: [['plugin:does-not-exist:missing']] }] }, adapter: real, catalogSamples: 0, repeats: 2 });
  assert.equal(report.capability.labelCoverage, 0);
  assert.equal(report.capability.recallAtK, 0);
  assert.equal(report.capability.warm.samples, 1);
  assert.equal(report.missingMetrics.costUSD, null);
  assert.equal(report.configuration.retrieval, 'lexical');
  assert.equal(report.calls.provider, 0);
  assert.match(report.source.capability.retrievalHash, /^[a-f0-9]{64}$/);
});

test('save-capable benchmark persists native SSSS and is exposed to host bridges as write', async () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url)));
  const command = manifest.cli.subcommands.find(c => c.name === 'router-benchmark');
  assert.equal(command.args.find(arg => arg.name === 'save')?.flag, '--save');
  assert.equal(command.effect, 'write', 'Canonical report saving must not be admitted as read');
  const real = await loadCapabilityRouter();
  const { pathToFileURL } = await import('node:url');
  const { buildPluginCatalog } = await import(pathToFileURL(path.join(real.source.root, 'src/core/plugin-catalog.mjs')));
  const exposed = buildPluginCatalog(process.cwd(), { discover: () => [{ id: manifest.id, dir: process.cwd(), scope: 'global', valid: true, manifest }] });
  const hostCommand = exposed.commands.find(c => c.plugin === manifest.id && c.name === command.name);
  const hostCapability = exposed.capabilities.find(c => c.plugin === manifest.id && c.kind === 'cli' && c.name === command.name);
  assert.equal(hostCommand?.effect, 'write', 'Generic host command consumers must see the write effect');
  assert.equal(hostCapability?.effect, 'write', 'Generic capability/UI/auth consumers must see the write effect');
  const report = await runRouterBenchmark({ catalog, corpus, adapter, catalogSamples: 0, repeats: 1, save: true });
  const store = new PluginStateStore(path.join(configDir(), 'router-benchmarks.jsonl'), 'meta-harness');
  assert.equal(store.read([])[0].id, report.id);
  assert.match(fs.readFileSync(store.documentPath, 'utf8'), /plugin-store:ledger/);
  assert.ok(fs.existsSync(path.join(store.location.root, '.events')));
  assert.equal(report.calls.provider, 0);
  assert.equal(report.calls.dispatch, 0);
});

test('CLI rejects execution flags and exposes command in composable manifest', () => {
  const code = 'import {run} from "./cli.mjs"; await run(["node","cli","meta-harness","router-benchmark","--execute","--json"]);';
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Unsupported router-benchmark flag/);
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url)));
  assert.equal(manifest.cli.subcommands.find(c => c.name === 'router-benchmark').effect, 'write');
});


test('new and legacy schema labels resolve only from declared capability records', () => {
  const modern = [{ id: 'plugin:auth:cli:status', plugin: 'auth', kind: 'cli', name: 'status', description: 'Status' }];
  assert.deepEqual(resolveLabels(corpus.cases[0], modern).groups, [['plugin:auth:cli:status']]);
  assert.deepEqual(resolveLabels({ groups: [['plugin:auth:cli:status']] }, verbs).groups, [['plugin:auth:status']]);
  assert.equal(catalogCases({ ...catalog, capabilities: modern }, 1)[0].groups[0][0], modern[0].id);
  assert.equal(catalogCases(catalog, 1)[0].groups[0][0], verbs[0].id);
  assert.equal(scoreRetrieval({ groups: [['unavailable']] }, [{ id: 'unavailable' }], new Set()).topOneCorrect, 0);
});

test('selected source is strict and mismatched injected host is refused', async () => {
  await assert.rejects(loadCapabilityRouter({ coreRoot: '/nonexistent-selected-core' }), /invalid selected/);
  await assert.rejects(runRouterBenchmark({ coreRoot: process.cwd(), catalog, corpus, adapter }), /Host-source identity mismatch/);
});

test('nonCLI declarations use actual core retrieval, actionable unsupported labels are misses', async () => {
  const real = await loadCapabilityRouter();
  const { pathToFileURL } = await import('node:url');
  const root = real.source.root;
  const { buildPluginCatalog } = await import(pathToFileURL(path.join(root, 'src/core/plugin-catalog.mjs')));
  const { queryCliSemanticIndex, hashVerb } = await import(pathToFileURL(path.join(root, 'src/core/cli-semantic-index.mjs')));
  fs.mkdirSync(configDir(), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(configDir(), 'declaration-fixture-'));
  try {
    fs.writeFileSync(path.join(scratch, 'router.mjs'), "throw new Error('Must not execute fixture module');");
    const manifest = { id: 'benchmark-fixture', version: '1.0.0', description: 'Fixture declarations',
      api: { endpoints: [{ id: 'weather', method: 'GET', path: '/weather', description: 'Read atmospheric weather measurements' }] },
      mcp: { servers: { science: { tools: [{ name: 'telescope', description: 'Inspect distant telescope observations', inputSchema: { type: 'object' } }] } } },
      runtime: { routers: [{ module: 'router.mjs', description: 'Route geological earthquake records' }] } };
    const declared = buildPluginCatalog(scratch, { discover: () => [{ id: manifest.id, dir: scratch, scope: 'global', valid: true, manifest }] });
    assert.ok(declared.capabilities, 'Selected core must expose unified declarations');
    const cases = [
      ['api', 'Show weather measurements', 'plugin:benchmark-fixture:api:weather'],
      ['mcp', 'Inspect telescope observations', 'plugin:benchmark-fixture:mcp-tool:science%2Ftelescope'],
      ['router', 'Route earthquake records', 'plugin:benchmark-fixture:api-router:router.mjs'],
    ].map(([surface, intent, id]) => ({ id: surface, layer: 'capability', surface, intent, groups: [[id]], kind: 'semantic', provenance: 'independent:fixture-contract' }));
    const harvested = declared.capabilities.map(c => ({ ...c, verb: c.usage || c.id, category: 'plugin', hash: hashVerb(c) }));
    const fixtureAdapter = { ...real, source: { ...real.source, mode: 'fixture-correctness:real-core-query' }, harvest: () => harvested,
      query: (intent, options) => queryCliSemanticIndex(intent, { ...options, minScore: 0, harvest: () => harvested }),
      shortlist: (intent, options) => queryCliSemanticIndex(intent, { ...options, minScore: 0, actionableOnly: true, harvest: () => harvested }) };
    const report = await runRouterBenchmark({ catalog: declared, adapter: fixtureAdapter, corpus: { ...corpus, id: 'nonCLI-fixture', cases }, catalogSamples: 0, repeats: 1 });
    assert.equal(report.capability.labelCoverage, 1);
    assert.equal(report.capability.topOneAccuracy, 1);
    assert.equal(report.capability.recallAtK, 1);
    assert.equal(report.actionable.labelCoverage, 0);
    assert.equal(report.actionable.recallAtK, 0);
    assert.equal(report.calls.dispatch, 0);
    assert.equal(report.unsupported.length, 0);
    assert.equal(report.capability.surfaces.api.samples, 1);
    assert.equal(checkThresholds({ ...report, capability: { ...report.capability, recallAtK: NaN } }, { minRecall: 0 }).length, 1);
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
});


test('catalog and harvest identity mismatch fails and changed-catalog comparisons require fixed mappings', async () => {
  await assert.rejects(runRouterBenchmark({ catalog: { ...catalog, capabilities: [{ id: 'other-source' }] }, corpus, adapter }), /Host-source identity mismatch/);
  const report = await runRouterBenchmark({ catalog, corpus, adapter, repeats: 1, catalogSamples: 0 });
  const baseline = { ...report, catalog: { ...report.catalog, hash: 'changed' } };
  assert.throws(() => checkThresholds(report, { baseline }), /Incompatible/);
  assert.deepEqual(checkThresholds(report, { baseline, allowCatalogChange: true }), []);
  assert.throws(() => checkThresholds(report, { baseline: { ...baseline, corpus: { ...baseline.corpus, resolvedLabelsHash: 'different' } }, allowCatalogChange: true }), /label mappings/);
});
