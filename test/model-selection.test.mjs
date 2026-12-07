import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ADAPTERS, EXTENDED_ADAPTERS, MODEL_SELECTION, modelRefusal, applyModel, dispatchAgent } from '../src/worker.mjs';
import { createModelValidator, filterPoolByModel, queryAiModels } from '../src/model-selection.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { coordinateTask } from '../src/coordinator.mjs';
import { executeRoutedTask } from '../src/cascade.mjs';
import { forwardRemoteOperation } from '../src/remote-operation.mjs';
import { choosePair, readyAgent } from './decision-fixture.mjs';
import { parseArguments } from '../cli.mjs';

function scratch(t, prefix = 'model-selection-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const noOwner = () => null;
const noCatalog = () => ({ harnessModels: {} });

test('agy refuses models matching configured TR_AGY_EXCLUDED_PATTERN by policy and accepts all models by default', () => {
  const env = { TR_AGY_EXCLUDED_PATTERN: 'tier-x' };
  for (const model of ['model-tier-x-high', 'Model-TIER-X-5', 'vendor/tier-x']) assert.match(modelRefusal('agy', model, { env }), /excludes .* by configuration/);
  for (const model of ['model-a-high', 'model-b-medium', 'model-tier-x-high']) assert.equal(modelRefusal('agy', model, { env: {} }), null);
  assert.equal(modelRefusal('claude', 'model-tier-x', { env }), null);
});

test('model shape, unsupported harnesses and DSH are refused before launch', () => {
  for (const model of ['', ' ', '--dangerously-skip-permissions', 'two words', 'line\nbreak', 'x'.repeat(201), 42]) assert.equal(modelRefusal('claude', model), 'Invalid requested model');
  assert.match(modelRefusal('dsh', 'deepseek-v4'), /dsh model/);
  assert.match(modelRefusal('custom-tool', 'm'), /does not declare/);
});

test('every built-in harness except DSH declares how it takes a model', () => {
  const ids = [...ADAPTERS, ...EXTENDED_ADAPTERS].map(adapter => adapter.id).filter(id => id !== 'dsh');
  assert.deepEqual(ids.filter(id => !Object.hasOwn(MODEL_SELECTION, id)), []);
});

test('each harness gets the model where its official CLI reads it, before the prompt flag', () => {
  const launch = id => {
    const args = [...[...ADAPTERS, ...EXTENDED_ADAPTERS].find(adapter => adapter.id === id).args];
    return { env: applyModel(id, 'm-1', args), args };
  };
  assert.deepEqual(launch('claude').args.slice(0, 3), ['--model', 'm-1', '--output-format']);
  assert.deepEqual(launch('codex').args.slice(0, 3), ['exec', '--model', 'm-1']);
  assert.deepEqual(launch('agy').args.slice(0, 2), ['--model', 'm-1']);
  assert.deepEqual(launch('cursor').args.slice(0, 2), ['--model', 'm-1']);
  assert.deepEqual(launch('grok').args, ['--model', 'm-1', '--output-format', 'json', '-p']);
  assert.deepEqual(launch('muse').args, ['exec', '--model', 'm-1', '--json']);
  assert.deepEqual(launch('pi').args.slice(0, 2), ['--model', 'm-1']);
  assert.deepEqual(launch('hermes').args.slice(0, 3), ['chat', '--model', 'm-1']);
  assert.deepEqual(launch('openclaw').args, ['agent', '--model', 'm-1', '--message']);
  assert.deepEqual(launch('aider').args, ['--model', 'm-1', '--yes', '--message']);
  assert.deepEqual(launch('cline').args, ['--model', 'm-1', '--json']);
  assert.deepEqual(launch('goose'), { env: { GOOSE_MODEL: 'm-1' }, args: ['run', '--text'] });
  assert.deepEqual(launch('openhands'), { env: { LLM_MODEL: 'm-1' }, args: ['--override-with-envs', '--headless', '--json', '--task'] });
  assert.deepEqual(launch('ollama'), { env: {}, args: ['run'] });
});

test('the worker launches the harness with its model flag or variable and refuses configured agy exclusions', async t => {
  const cwd = scratch(t);
  for (const name of ['agy', 'aider', 'goose', 'openhands']) fs.writeFileSync(path.join(cwd, name), '', { mode: 0o700 });
  // OpenHands is recognised only by its own version line.
  const probe = async binary => ({ exitCode: 0, stdout: path.basename(binary) === 'openhands' ? 'OpenHands CLI 1.2.3' : '1.2.3' });
  const launches = [];
  const sessionRunner = async ({ args, env }) => { launches.push({ args, env }); return { ok: true, response: 'done' }; };
  const run = (agent, model, extraEnv = {}) => dispatchAgent({ agent, cwd, prompt: 'Inspect', model, permissions: { write: true }, allowUnknownAuth: true },
    { env: { HOME: cwd, PATH: cwd, ...extraEnv }, bootstrap: async () => 'Context', probe, sessionRunner });

  await assert.rejects(run('agy', 'model-tier-x-high', { TR_AGY_EXCLUDED_PATTERN: 'tier-x' }), error => error.code === 'NOT_READY' && /excludes .* by configuration/.test(error.message));
  assert.equal(launches.length, 0);
  assert.equal((await run('agy', 'gemini-4-argon-high')).ok, true);
  assert.deepEqual(launches.at(-1).args.slice(0, 2), ['--model', 'gemini-4-argon-high']);
  await run('aider', 'sonnet');
  assert.deepEqual(launches.at(-1).args.slice(0, 4), ['--model', 'sonnet', '--yes', '--message']);
  await run('goose', 'glm-5.3');
  assert.equal(launches.at(-1).env.GOOSE_MODEL, 'glm-5.3');
  await run('openhands', 'openhands/claude-sonnet');
  assert.equal(launches.at(-1).env.LLM_MODEL, 'openhands/claude-sonnet');
  assert.ok(launches.at(-1).args.includes('--override-with-envs'));
});

test('the AI Models owner decides when it answers, and is asked once when it cannot', () => {
  let asked = 0;
  const owner = (harness, model) => { asked += 1; return harness === 'codex' ? { ok: false, reason: `${model} is not a Codex model` } : { ok: true }; };
  const validate = createModelValidator({ aiModels: owner, catalog: noCatalog });
  assert.deepEqual(validate('codex', 'claude-opus-5-5'), { ok: false, harness: 'codex', model: 'claude-opus-5-5', source: 'ai-models', reason: 'claude-opus-5-5 is not a Codex model' });
  assert.equal(validate('claude', 'claude-opus-5-5').source, 'ai-models');
  // Configured policy wins over any owner answer.
  const prev = process.env.TR_AGY_EXCLUDED_PATTERN;
  process.env.TR_AGY_EXCLUDED_PATTERN = 'tier-x';
  try {
    assert.equal(validate('agy', 'model-tier-x-high').source, 'policy');
  } finally {
    if (prev === undefined) delete process.env.TR_AGY_EXCLUDED_PATTERN;
    else process.env.TR_AGY_EXCLUDED_PATTERN = prev;
  }
  assert.equal(asked, 2);

  let silent = 0;
  const fallback = createModelValidator({ aiModels: () => { silent += 1; return null; }, catalog: () => ({ harnessModels: { codex: [{ id: 'gpt-6.1-sol' }] } }) });
  assert.equal(fallback('codex', 'gpt-6.1-sol').source, 'catalog');
  const unlisted = fallback('codex', 'gpt-0');
  assert.equal(unlisted.ok, false);
  assert.match(unlisted.reason, /does not list gpt-0\. Listed: gpt-6\.1-sol/);
  assert.equal(fallback('claude', 'claude-opus-5-5').source, 'unverified');
  assert.equal(silent, 1);
  assert.equal(createModelValidator({ aiModels: noOwner, local: false })('codex', 'gpt-0').source, 'unverified');
});

test('queryAiModels reads a verdict from the owner CLI and treats a missing command as no verdict', t => {
  const root = scratch(t);
  const bin = path.join(root, 'total-recall');
  fs.writeFileSync(bin, `#!/bin/sh\necho '{"level":"info"}'\nif [ "$6" = "bad" ]; then echo '{"ok":false,"reason":"unknown model"}'; exit 1; fi\necho '{"ok":true}'\n`, { mode: 0o700 });
  assert.deepEqual(queryAiModels('codex', 'good', { bin }), { ok: true });
  assert.deepEqual(queryAiModels('codex', 'bad', { bin }), { ok: false, reason: 'unknown model' });
  assert.equal(queryAiModels('codex', 'good', { bin: path.join(root, 'missing') }), null);
});

test('queryAiModels treats an error reply from an older ai-models as no verdict, not a refusal', t => {
  const root = scratch(t);
  const errorObject = path.join(root, 'error-object');
  fs.writeFileSync(errorObject, `#!/bin/sh\necho '{"ok":false,"error":{"code":"invalid_arguments","message":"\\"validate\\" is not an ai-models subcommand."}}'\nexit 2\n`, { mode: 0o700 });
  const errorCode = path.join(root, 'error-code');
  fs.writeFileSync(errorCode, `#!/bin/sh\necho '{"ok":false,"code":"invalid_arguments","message":"unknown subcommand"}'\nexit 2\n`, { mode: 0o700 });
  assert.equal(queryAiModels('codex', 'gpt-6.1-sol', { bin: errorObject }), null);
  assert.equal(queryAiModels('codex', 'gpt-6.1-sol', { bin: errorCode }), null);

  // The validator then falls back to this machine's lists instead of refusing every model.
  const validate = createModelValidator({ aiModels: (harness, model) => queryAiModels(harness, model, { bin: errorObject }), catalog: () => ({ harnessModels: { codex: [{ id: 'gpt-6.1-sol' }] } }) });
  assert.deepEqual(validate('codex', 'gpt-6.1-sol'), { ok: true, harness: 'codex', model: 'gpt-6.1-sol', source: 'catalog' });
  assert.equal(validate('claude', 'claude-opus-5-5').source, 'unverified');
});

test('filterPoolByModel excludes harnesses that cannot run the model and says why', () => {
  const pool = { ready: [{ id: 'claude' }, { id: 'agy' }], excluded: [{ harness: 'cursor', reason: 'not signed in' }] };
  const validator = createModelValidator({ aiModels: (h) => ({ ok: h === 'claude', reason: 'excluded' }), catalog: noCatalog });
  const { pool: narrowed, selection } = filterPoolByModel(pool, 'model-a', validator);
  assert.deepEqual(narrowed.ready, [{ id: 'claude' }]);
  assert.deepEqual(selection.compatible, ['claude']);
  assert.equal(narrowed.excluded.at(-1).harness, 'agy');
  assert.equal(narrowed.excluded.at(-1).failureKind, 'model');
});

test('dispatch refuses excluded models before launch and writes no receipt', async () => {
  const validator = createModelValidator({ aiModels: () => ({ ok: false, reason: 'excluded by ai-models' }), catalog: noCatalog });
  const result = await dispatchWithReceipt({ agent: 'agy', cwd: os.tmpdir(), prompt: 'x', model: 'model-tier-x', permissions: { write: true } }, {
    validateModel: validator,
    dispatchFn: () => assert.fail('must not launch'), record: () => assert.fail('must not record'), usagePolicy: () => assert.fail('must not admit'),
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'model');
  assert.equal(result.launchPrevented, true);
  assert.match(result.error, /excluded by ai-models/);

  const seen = [];
  const accepted = await dispatchWithReceipt({ agent: 'claude', cwd: os.tmpdir(), prompt: 'x', model: 'claude-opus-5-5', permissions: { write: true } }, {
    validateModel: createModelValidator({ aiModels: noOwner, catalog: noCatalog }), usagePolicy: async () => ({ enabled: false }),
    dispatchFn: async req => { seen.push(req.model); return { ok: true, response: 'done' }; }, record: async () => ({ id: 'r' }),
  });
  assert.equal(accepted.ok, true);
  assert.deepEqual(seen, ['claude-opus-5-5']);
});

test('coordinate gives the model to an Implementer that can run it, and narrows council seats', async () => {
  const validator = createModelValidator({ aiModels: (h) => ({ ok: h !== 'agy', reason: 'not listed on agy' }), catalog: noCatalog });
  const configuration = { routingProfiles: JSON.stringify({
    default: [{ harness: 'codex', model: 'codex-fixture-model' }, { harness: 'claude', model: 'claude-opus-5-5' }],
    review: [{ harness: 'codex', model: 'codex-fixture-model' }],
  }) };
  const plan = await coordinateTask('Plan with Opus', { availableHarnesses: ['agy', 'claude', 'codex'], implementer: undefined, model: 'claude-opus-5-5', modelValidator: validator, configuration });
  const implementer = plan.stages.find(stage => stage.role === 'Implementer');
  assert.notEqual(implementer.harness, 'agy');
  assert.equal(implementer.model, 'claude-opus-5-5');
  assert.equal(plan.model, 'claude-opus-5-5');
  assert.ok(!plan.modelSelection.compatible.includes('agy'));
  await assert.rejects(coordinateTask('Opus on agy', { availableHarnesses: ['agy', 'claude', 'codex'], implementer: 'agy', model: 'claude-opus-5-5', modelValidator: validator, configuration }), /cannot run model/);

  const councilOptions = { mode: 'council', availableHarnesses: ['agy', 'claude'], model: 'claude-opus-5-5',
    modelValidator: validator, policy: { enabled: false },
    inspect: async () => ({ agents: ['agy', 'claude'].map(readyAgent) }),
    claudeModels: async () => ({ ids: ['claude-opus-5-5'], source: 'Claude Code account model list' }),
    modelCatalog: noCatalog,
    configuration: { routingProfiles: JSON.stringify({ council: [
      { harness: 'agy', model: 'other-model' }, { harness: 'claude', model: 'claude-opus-5-5' },
    ] }) },
  };
  const council = await coordinateTask('Opus council', councilOptions);
  assert.deepEqual(council.votes.map(vote => vote.harness), ['claude']);
  const seen = [];
  const executed = await coordinateTask('Opus council', { ...councilOptions, execute: true, cwd: process.cwd(),
    dispatchFn: async req => { seen.push([req.agent, req.model]); return { ok: true, response: '{"vote":"APPROVE","reason":"ok"}' }; } });
  assert.equal(executed.ok, true);
  assert.deepEqual(seen, [['claude', 'claude-opus-5-5']]);
});

test('routed execution runs the model and escalates only to harnesses that can run it', async t => {
  const prev = process.env.TR_AGY_EXCLUDED_PATTERN;
  process.env.TR_AGY_EXCLUDED_PATTERN = 'tier-x';
  t.after(() => { if (prev === undefined) delete process.env.TR_AGY_EXCLUDED_PATTERN; else process.env.TR_AGY_EXCLUDED_PATTERN = prev; });
  const cwd = scratch(t, 'model-route-');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'one\n'); git('add', '.'); git('commit', '-qm', 'init');
  const seen = [];
  const result = await executeRoutedTask('task', { cwd, model: 'model-tier-x-5', push: false, progressDir: false,
    inspect: async () => ({ agents: ['claude', 'agy', 'cursor'].map(readyAgent) }),
    claudeModels: async () => ({ ids: ['model-tier-x-5'], source: 'Claude Code account model list' }),
    modelCatalog: () => ({ harnessModels: { claude: [{ id: 'model-tier-x-5' }], cursor: [{ id: 'model-tier-x-5' }], agy: [{ id: 'model-tier-x-5' }] } }),
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    requestDecision: ({ state, questions }) => {
      assert.equal(state.harnesses.find(row => row.harness === 'agy').eligibleModels.length, 0);
      return choosePair(questions, seen.length ? 'cursor' : 'claude', 'model-tier-x-5');
    },
    pool: ['claude', 'agy', 'cursor'], reviewFn: async () => ({ ok: true, review: { verdict: 'APPROVE', findings: [] } }),
    dispatchFn: async req => { seen.push([req.agent, req.model]); return seen.length === 1 ? { ok: false, error: 'boom' } : { ok: true, response: 'done' }; } });
  assert.equal(result.ok, true);
  assert.deepEqual(seen, [['claude', 'model-tier-x-5'], ['cursor', 'model-tier-x-5']]);
});

test('a remote route or coordination forwards --model, and the CLI parses it as a value', async () => {
  let argv;
  await forwardRemoteOperation('route', 'task', { node: 'another-mesh-node', cwd: '/srv/work', model: 'gpt-6.1-sol', executeOnNodeFn: async (_node, request) => { argv = request.argv; return { ok: true, output: '{"ok":true}' }; } });
  assert.deepEqual(argv.slice(argv.indexOf('--model'), argv.indexOf('--model') + 2), ['--model', 'gpt-6.1-sol']);
  await forwardRemoteOperation('coordinate', 'task', { node: 'another-mesh-node', cwd: '/srv/work', model: 'gpt-6.1-sol', executeOnNodeFn: async (_node, request) => { argv = request.argv; return { ok: true, output: '{"ok":true}' }; } });
  assert.ok(argv.includes('--model'));
  const parsed = parseArguments(['route', 'fix', 'the', 'bug', '--model', 'gpt-6.1-sol']);
  assert.deepEqual(parsed.positional, ['fix', 'the', 'bug']);
  assert.equal(parsed.value('--model'), 'gpt-6.1-sol');
});
