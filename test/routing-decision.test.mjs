import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { routeTask } from '../src/router.mjs';
import { executeRoutedTask } from '../src/cascade.mjs';
import { dispatchAgent } from '../src/worker.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { readReceipts } from '../src/learner.mjs';
import { choosePair, decisionFixture, readyAgent } from './decision-fixture.mjs';
import { requestRoutingSelection } from '../src/routing-decision.mjs';

test('selection requires a configured admitted pair regardless of inventory order', async () => {
  const state = { harnesses: [
    { harness: 'dsh', billing: { mode: 'openrouter' }, eligibleModels: [
      { id: 'deepseek/deepseek-v4.1-flash', performance: { total: 10, passRatePercent: 100 } },
    ] },
    { harness: 'codex', billing: { mode: 'subscription' }, usage: { usedPercent: 80 }, eligibleModels: [{ id: 'codex-exact' }] },
    { harness: 'claude', billing: { mode: 'subscription' }, usage: { usedPercent: 30 }, eligibleModels: [{ id: 'claude-exact' }] },
  ] };
  assert.equal((await requestRoutingSelection(state)).ok, false);
  const empty = await requestRoutingSelection({ harnesses: [] });
  assert.equal(empty.failureKind, 'not-ready');
  assert.equal(empty.launchPrevented, true);
  const result = await requestRoutingSelection(state, { policySelection: { harness: 'claude', model: 'claude-exact' } });
  assert.deepEqual([result.ok, result.harness, result.model, result.decisionModel], [true, 'claude', 'claude-exact', null]);
});

test('an injected selection must still identify an admitted exact pair', async () => {
  const state = { harnesses: [{ harness: 'codex', eligibleModels: [{ id: 'codex-exact' }] },
    { harness: 'claude', eligibleModels: [{ id: 'claude-exact' }] }] };
  const selected = await requestRoutingSelection(state, {
    requestDecision: ({ questions }) => choosePair(questions, 'claude', 'claude-exact'),
  });
  assert.equal(selected.ok, true);
  assert.equal(selected.harness, 'claude');
  assert.equal(selected.model, 'claude-exact');
});
import { createAlertRecorder } from './alert-fixture.mjs';

const brief = 'Implement the approved cache migration. Preserve existing grants, then verify the old and new checkout paths.';
const fetchedAt = '2026-11-15T03:00:00.000Z';
const reset = '2026-12-04T03:00:00.000Z';

const pairs = (harness, ...models) => models.map(model => ({ harness, model }));
const configuration = profiles => ({ routingProfiles: JSON.stringify(profiles) });

test('automatic routing follows the configured order and fails before probing without a profile', async () => {
  const fable = 'claude-fable-5-2', sonnet = 'claude-sonnet-5-5';
  const fixture = decisionFixture(['claude']);
  const withModels = (...ids) => ({
    ...fixture, policy: { enabled: false },
    configuration: configuration({ default: pairs('claude', sonnet, fable) }),
    requestDecision: undefined,
    claudeModels: async () => ({ ids, source: 'account test inventory' }),
  });

  const first = await routeTask(brief, withModels(fable, sonnet));
  assert.equal(first.model, sonnet);
  assert.equal(first.candidates.length, 2);

  const fableOnly = withModels(fable);
  const refused = await routeTask(brief, {
    ...fableOnly, configuration: {}, inspect: () => assert.fail('Unconfigured routing must not probe a harness'),
  });
  assert.equal(refused.failureKind, 'configuration');
  assert.deepEqual(refused.candidates, []);

  const alternate = await routeTask(brief, { ...fableOnly, stageContext: { previousAttempt: { model: sonnet } } });
  assert.equal(alternate.model, fable);
  assert.equal((await routeTask(brief, { ...withModels(fable, sonnet), model: fable })).model, fable);
});

test('review routing admits Opus when Haiku is absent and refuses Fable before dispatch', async () => {
  const fable = 'claude-fable-5-2', opus = 'claude-opus-5-5', haiku = 'claude-haiku-5-5';
  const options = {
    ...decisionFixture(['claude']), policy: { enabled: false }, role: 'Verifier',
    configuration: configuration({ review: pairs('claude', haiku, opus) }),
    claudeModels: async () => ({ ids: [fable, opus], source: 'account test inventory' }),
  };
  const route = await routeTask(brief, options);
  assert.deepEqual(route.candidates, [{ harness: 'claude', model: opus }]);
  assert.equal(route.model, opus);
  const explicitOpus = await routeTask(brief, {
    ...options, model: opus, claudeModels: async () => ({ ids: [fable, opus, haiku], source: 'account test inventory' }),
  });
  assert.equal(explicitOpus.model, opus);
  const forbidden = await routeTask(brief, {
    ...options, model: fable, requestDecision: () => assert.fail('Fable cannot be sent to Decision for review'),
  });
  assert.equal(forbidden.ok, false);
  assert.deepEqual(forbidden.candidates, []);

  const lesson = await routeTask(brief, { ...options, role: 'Lesson Review',
    approvedPairs: pairs('claude', haiku, opus),
    claudeModels: async () => ({ ids: [fable, opus, haiku], source: 'account test inventory' }),
    requestDecision: () => assert.fail('the approved lesson profile already orders the admitted choice'),
  });
  assert.equal(lesson.candidates.length, 2);
  assert.equal(lesson.model, haiku);

  for (const request of [{ model: fable }, { model: opus, fallbackModel: fable }]) {
    const result = await dispatchWithReceipt({ agent: 'claude', cwd: process.cwd(), ...request }, {
      configuration: options.configuration, role: 'Reviewer', dispatchFn: () => assert.fail('An unconfigured review model cannot reach the worker'),
    });
    assert.equal(result.launchPrevented, true);
    assert.match(result.error, /outside the configured review routing profile/);
  }
});

test('System Monitor repair routing offers only Claude Opus and Codex gpt-6.2-sol', async () => {
  const opus = 'claude-opus-5-5';
  const options = {
    ...decisionFixture(['claude', 'codex']), policy: { enabled: false }, role: 'repair',
    configuration: configuration({ repair: [...pairs('claude', opus), ...pairs('codex', 'gpt-6.2-sol')] }),
    claudeModels: async () => ({ ids: ['claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5', opus], source: 'account test inventory' }),
    codexModels: () => ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.6-luna'],
  };
  const route = await routeTask(brief, options);
  assert.equal(route.ok, true);
  const offered = route.candidates.map(pair => `${pair.harness}:${pair.model}`).sort();
  assert.deepEqual(offered, ['claude:claude-opus-5-5', 'codex:gpt-6.2-sol']);
  assert.ok(offered.includes(`${route.selected}:${route.model}`));

  const pinned = await routeTask(brief, { ...options, agent: 'codex', model: 'gpt-6-luna' });
  assert.equal(pinned.ok, false);
  assert.equal(pinned.failureKind, 'model');

  const result = await dispatchWithReceipt({ agent: 'codex', model: 'gpt-6-luna', cwd: process.cwd() }, {
    configuration: options.configuration, role: 'repair', dispatchFn: () => assert.fail('a non-repair model cannot reach the worker'),
  });
  assert.equal(result.launchPrevented, true);
  assert.match(result.error, /outside the configured repair routing profile/);
});

test('a quota fallback follows the configured order of admitted models', async () => {
  let inventoryReady = false;
  const fixture = {
    ...decisionFixture(['codex']),
    policy: { enabled: true },
    configuration: configuration({ default: pairs('codex', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-5.6-luna') }),
    admit: async () => {
      inventoryReady = true;
      return { ok: true };
    },
    codexModels: () => inventoryReady ? ['gpt-6.2-sol', 'gpt-6-luna', 'gpt-5.6-luna'] : null,
    stageContext: { previousAttempt: { harness: 'claude', model: 'claude-haiku-5-5', failureKind: 'quota' } },
    requestDecision: () => assert.fail('the verified included fallback needs no provider Decision'),
  };
  const fallback = await routeTask(brief, fixture);
  assert.equal(fallback.selected, 'codex');
  assert.equal(fallback.model, 'gpt-6-luna');
  assert.ok(fallback.candidates.some(pair => pair.harness === 'codex' && pair.model === fallback.model));

  const outsideScope = await routeTask(brief, { ...fixture, approvedPairs: [{ harness: 'codex', model: 'unavailable' }] });
  assert.equal(outsideScope.ok, false);
  assert.deepEqual(outsideScope.candidates, []);
});

test('the configured Decision client serializes complete evidence and the selected pair reaches native launch', {
  skip: !process.env.MH_DECISION_CLIENT && 'Set MH_DECISION_CLIENT to the installed Decision owner client for the boundary check',
}, async t => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-decision-'));
  const cwd = path.join(scratch, 'repo');
  fs.mkdirSync(cwd);
  const oldBin = process.env.TOTAL_RECALL_BIN;
  const oldHost = process.env.TR_PACKAGE_ROOT;
  t.after(() => {
    process.env.TOTAL_RECALL_BIN = oldBin;
    process.env.TR_PACKAGE_ROOT = oldHost;
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '-qb', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'base');
  const bin = path.join(scratch, 'total-recall');
  fs.writeFileSync(bin, `#!/bin/sh
if [ "$1" = ai-models ]; then
  echo '{"ok":true,"profile":{"primary":{"provider":"openrouter","model":"fixture-engine"}}}'
else
  echo '{"found":true,"value":"fixture-decision-credential"}'
fi
`, { mode: 0o700 });
  fs.writeFileSync(path.join(scratch, 'agy'), '', { mode: 0o700 });
  process.env.TOTAL_RECALL_BIN = bin;
  const { requestConfiguredDecision } = await import(pathToFileURL(process.env.MH_DECISION_CLIENT).href);
  const terminalRows = [
    { model: 'Target Model', agent: 'agy', effort: 'medium', score: 42, ci95: 2 },
    { model: 'Target Model', agent: 'agy', effort: 'high', score: 51, ci95: 3 },
    { model: 'Target Model', agent: 'another harness', effort: 'high', score: 58 },
    { model: 'Different Model', agent: 'agy', effort: 'high', score: 80 },
  ];
  let wire, actualLaunch;
  const seen = [];
  const outcome = await executeRoutedTask(brief, {
    notify: createAlertRecorder().notify,
    cwd, progressDir: false, maxAttempts: 1, availableHarnesses: ['codex', 'agy', 'claude', 'ollama'],
    policy: { enabled: true, agy: { plan: 'fixture-included-plan' } }, role: 'Implementer', priority: 'high',
    stageContext: { verifiedArchitectSummary: 'Preserve existing grants.' },
    inspect: async () => ({ agents: [readyAgent('codex'), readyAgent('agy'),
      { ...readyAgent('claude'), installed: false }, readyAgent('ollama'), readyAgent('cursor')] }),
    codexModels: () => ['other-model'],
    catalogNow: () => Date.parse(fetchedAt),
    receipts: async () => [
      { harness: 'agy', model: 'target-model', success: true, timestamp: fetchedAt },
      { harness: 'agy', model: 'target-model', success: false, failureKind: 'agent' },
      { harness: 'agy', model: 'target-model', success: false, failureKind: 'quota' },
    ],
    modelCatalog: () => ({
      updatedAt: fetchedAt,
      harnessModels: {
        agy: [{ id: 'target-model', name: 'Target Model' }, { id: 'agy-other-model' }],
        cursor: [{ id: 'target-model', name: 'Target Model' }],
        ollama: [{ id: 'different-model', name: 'Different Model' }],
      },
      harnessSources: { agy: { ok: true, fetchedAt, count: 2, source: 'Antigravity account model list' } },
      sources: {
        terminalBench: { url: 'https://www.tbench.ai/', fetchedAt, ok: false, benchmark: '2.0' },
        sweBenchPro: { url: 'https://labs.scale.com/leaderboard/swe_bench_pro_public', fetchedAt, ok: true },
        artificialAnalysis: { url: 'https://artificialanalysis.ai/', fetchedAt, ok: true },
        openrouter: { url: 'https://openrouter.ai/api/v1/models', fetchedAt, ok: true },
      },
      leaderboards: { terminalBench: terminalRows, sweBenchPro: [{ model: 'Target Model', score: 37 }] },
      codingIndex: { targetmodel: { name: 'Target Model', codingIndex: 43 } },
      pricing: { targetmodel: { id: 'provider/target-model', promptPer1M: 5, completionPer1M: 12 } },
    }),
    admit: async (agent, at) => {
      seen.push(['admission', agent, at]);
      return agent === 'codex'
        ? { ok: true, plan: 'fixture-pro', usagePercent: 28, windows: [{ windowMinutes: 300, usedPercent: 28, resetsAt: reset }] }
        : { ok: true, agy: { plan: 'fixture-included-plan' } };
    },
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    requestDecision: async request => {
      delete process.env.TR_PACKAGE_ROOT;
      try {
        return await requestConfiguredDecision({ ...request, provider: 'openrouter', fetchFn: async (_url, init) => {
          wire = JSON.parse(init.body);
          assert.deepEqual(seen.map(([, agent]) => agent).sort(), ['agy', 'codex']);
          const value = choosePair(wire.questions, 'agy', 'target-model').answers.selection.value;
          return new Response(JSON.stringify({ id: 'wire-id', model: 'fixture-engine-version',
            answers: { selection: { type: 'choice', choice: value, confidence: 0.8 } } }));
        } });
      } finally { process.env.TR_PACKAGE_ROOT = oldHost; }
    },
    dispatchFn: request => dispatchAgent(request, {
      env: { HOME: scratch, PATH: scratch }, bootstrap: async () => 'Fixture context',
      probe: async () => ({ exitCode: 0, stdout: '1.2.3' }),
      sessionRunner: async ({ adapter, request: nativeRequest, args }) => {
        actualLaunch = [adapter.id, nativeRequest.model, args[args.indexOf('--model') + 1]];
        return { ok: true, response: 'done', model: 'target-model' };
      },
    }),
  });
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.equal(wire.state.task.brief, brief);
  assert.equal(wire.state.stage.role, 'Implementer');
  assert.equal(wire.state.stage.priority, 'high');
  assert.equal(wire.state.stage.context.verifiedArchitectSummary, 'Preserve existing grants.');
  assert.deepEqual(Object.keys(wire.questions), ['selection']);
  assert.deepEqual(Object.values(wire.questions.selection.criteria), [
    'codex with exact model other-model', 'agy with exact model target-model', 'agy with exact model agy-other-model',
  ]);
  assert.deepEqual(wire.state.harnesses.map(row => row.harness), ['codex', 'agy', 'claude', 'ollama', 'cursor']);
  const [codex, agy, claude, ollama, cursor] = wire.state.harnesses;
  assert.equal(claude.exclusion.reason, 'not installed');
  assert.equal(ollama.exclusion.reason, 'outside the included usage route');
  assert.equal(ollama.ineligibleModels[0].benchmarks.terminalBench[0].score, 80);
  assert.equal(ollama.ineligibleModels[0].pricing, null);
  assert.equal(cursor.exclusion.reason, 'outside the requested harness scope');
  assert.equal(cursor.installed, true);
  assert.deepEqual(cursor.eligibleModels, []);
  const [excludedModel] = cursor.ineligibleModels;
  assert.equal(excludedModel.id, 'target-model');
  assert.equal(excludedModel.reason, cursor.exclusion.reason);
  assert.equal(excludedModel.pricing[0].completionPer1M, 12);
  assert.deepEqual(excludedModel.benchmarks.terminalBench.map(({ source, ...row }) => row), terminalRows.slice(0, 3));
  assert.deepEqual(codex.usage.windows, [{ windowMinutes: 300, usedPercent: 28, resetsAt: reset }]);
  assert.equal(agy.billing.plan, 'fixture-included-plan');
  assert.equal(agy.usage.windows, null);
  const model = agy.eligibleModels[0];
  assert.equal(agy.inventory.fetchedAt, fetchedAt);
  assert.equal(model.support, agy.inventory.source);
  assert.deepEqual(model.benchmarks.terminalBench.map(({ source, ...row }) => row), terminalRows.slice(0, 3));
  assert.equal(model.benchmarks.terminalBench[0].source.lastRefreshSucceeded, false);
  assert.equal(model.benchmarks.terminalBench[0].source.fetchedAt, fetchedAt);
  assert.equal(model.benchmarks.sweBenchPro[0].score, 37);
  assert.equal(model.benchmarks.artificialAnalysis[0].codingIndex, 43);
  assert.equal(model.performance.sampleCount, 2);
  assert.equal(model.performance.passRatePercent, 50);
  assert.equal(model.pricing[0].completionPer1M, 12);
  assert.equal(agy.eligibleModels[1].pricing, null);
  assert.equal(agy.eligibleModels[1].performance.passRatePercent, null);
  assert.deepEqual(actualLaunch, ['agy', 'target-model', 'target-model']);
  assert.equal(outcome.attempts[0].observedModel, 'target-model');
  assert.equal(seen.filter(([, agent]) => agent === 'agy').length, 2);
  const receipt = (await readReceipts()).find(row => row.id === outcome.attempts[0].receiptId);
  assert.equal(receipt.model, 'target-model');
  assert.deepEqual(receipt.selection, { stateHash: outcome.route.stateHash, decisionId: 'wire-id',
    decisionModel: 'fixture-engine-version', harness: 'agy', model: 'target-model', decisionReceipt: outcome.route.decisionReceipt });
  assert.deepEqual(receipt.selection.decisionReceipt.candidates[1], {
    harness: 'agy', inventory: agy.inventory, models: agy.eligibleModels.map(({ id, support }) => ({ id, support })),
  });
});

test('Decision failure, unknown labels and unverified IDs never choose a default', async () => {
  const fixture = decisionFixture(['codex']);
  for (const answer of [null, { answers: { selection: {} } }, { answers: { selection: { value: 'made_up' } } }]) {
    const route = await routeTask(brief, { ...fixture, requestDecision: async () => answer });
    assert.equal(route.selected, null);
    assert.equal(route.failureKind, 'decision');
  }
  const candidate = await routeTask(brief, { ...fixture, requestDecision: ({ questions }) => {
    assert.deepEqual(questions.selection.options, ['option_1']);
    return choosePair(questions, 'codex', 'codex-fixture-model');
  } });
  assert.equal(candidate.model, 'codex-fixture-model');
  const refused = await routeTask(brief, { ...fixture, model: 'unknown-model',
    modelValidator: () => ({ ok: true, source: 'unverified' }), requestDecision: () => assert.fail('no choice to send') });
  assert.equal(refused.selected, null);
  assert.equal(refused.failureKind, 'not-ready');
});

test('provider listings and successful historical runs do not prove current Claude or Codex account support', async () => {
  const fixture = decisionFixture(['codex', 'claude']);
  const result = await routeTask(brief, {
    ...fixture, codexModels: () => null,
    claudeModels: async () => ({ ids: [], ok: false, error: 'picker unavailable' }),
    receipts: async () => [{ harness: 'claude', model: 'claude-fixture-model', success: true }],
    modelValidator: () => assert.fail('generic catalog cannot override account membership'),
    requestDecision: () => assert.fail('unverified candidates must not reach Decision'),
  });
  assert.deepEqual(result.candidates, []);
  assert.equal(result.failureKind, 'not-ready');
  assert.equal(result.excluded.find(row => row.harness === 'claude').reason, 'picker unavailable');
});

test('dispatch refuses a substituted or newly inadmissible pair before native launch', async () => {
  const route = await routeTask(brief, { ...decisionFixture(['codex']), policy: { enabled: true },
    admit: async () => ({ ok: true }) });
  const request = { agent: route.selected, cwd: process.cwd(), model: route.model, prompt: brief };
  const options = { selection: route, dispatchFn: () => assert.fail('refused request reached native launch') };

  const substituted = await dispatchWithReceipt({ ...request, model: 'another-model' }, options);
  assert.equal(substituted.failureKind, 'decision');
  assert.equal(substituted.launchPrevented, true);
  const modelRemoved = await dispatchWithReceipt(request, { ...options,
    validateModel: () => ({ ok: true, source: 'unverified' }) });
  assert.equal(modelRemoved.failureKind, 'model');
  assert.equal(modelRemoved.launchPrevented, true);
  const limit = await dispatchWithReceipt({ ...request, queueIfExhausted: false }, { ...options,
    validateModel: () => ({ ok: true, source: 'catalog' }), usagePolicy: async () => ({ enabled: true }),
    admit: async () => ({ ok: false, failureKind: 'quota', resetsAt: reset, error: 'Quota since selection' }),
    record: async () => {},
  });
  assert.equal(limit.failureKind, 'quota');
  assert.equal(limit.launchPrevented, true);
  assert.equal(limit.resetsAt, reset);
});


test('unavailable independent reviewer produces explicit scoped approval evidence without launching', async () => {
  const result = await requestRoutingSelection({ constraints: { requireIndependentVerifier: true }, harnesses: [{
    harness: 'codex', family: 'openai', eligibleModels: [],
    exclusion: { reason: 'no admitted independent verifier has an exact model' },
  }] }, { requestDecision: () => assert.fail('no eligible models must not call Decision') });
  assert.equal(result.launchPrevented, true);
  assert.equal(result.failureKind, 'not-ready');
  assert.equal(result.reviewConstraint.approval.option, '--allow-same-family');
  assert.equal(result.reviewConstraint.excluded[0].harness, 'codex');
});
