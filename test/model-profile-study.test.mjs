import assert from 'node:assert/strict';
import test from 'node:test';
import { forecastMetrics, readStudyInteractions, summarizeStudy } from '../src/model-profile-study.mjs';
import { profileStore } from '../src/model-profile-evaluation.mjs';

test('scores only paired probabilities and outcomes and preserves the failure count', () => {
  const actual = forecastMetrics([
    { probability: .8, outcome: 1 }, { probability: .75, outcome: 0 },
    { probability: null, outcome: 1 }, { probability: .2, outcome: null },
  ]);
  assert.equal(actual.count, 2);
  assert.equal(actual.correct, 1);
  assert.equal(actual.failures, 1);
  assert.equal(actual.caught, 0);
  assert.equal(actual.missed, 1);
  assert.deepEqual(actual.alwaysPass, { correct: 1, caught: 0, missed: 1, falseAlerts: 0, failureRecall: 0, brier: .5 });
  assert.ok(Math.abs(actual.brier - .30125) < 1e-9);
  assert.deepEqual(actual.bins.map(bin => bin.count), [1, 1]);
});

test('compares failure detection only on shared observed outcomes and separates fixed responses', () => {
  const model = { model: 'model', harness: 'codex', settings: ['low', 'medium'] };
  const study = { id: 'study', configurations: [{ locale: 'en', models: [model], candidate: 'sha', suite: 'challenge' }],
    rounds: [{ index: 1, locale: 'en' }] };
  const id = 'safe-integer-boundary';
  const report = { study: { id: 'study', index: 1 }, candidate: 'sha', locale: 'en',
    comparisons: [{ model: 'model', rows: [
      { effort: 'low', status: 'measured', cases: [{ id, state: 'passed' }] },
      { effort: 'medium', status: 'unavailable', cases: [{ id, state: 'infrastructure' }] },
    ] }], prediction: { rows: [{ model: 'model', effort: 'low', probabilities: { [id]: .4 } }] },
    controls: { cases: [{ id, state: 'failed' }], prediction: { rows: [{ probabilities: { [id]: .1 } }] } } };
  const actual = summarizeStudy(study, [report]);
  assert.equal(actual.measuredCases, 1);
  assert.equal(actual.prediction.failures, 0);
  assert.equal(actual.prediction.failureRecall, null);
  assert.equal(actual.prediction.falseAlerts, 1);
  assert.equal(actual.challenge.model.count, 1);
  assert.equal(actual.challenge.controls.caught, 1);
  assert.equal(actual.challenge.controls.failureRecall, 1);
  assert.equal(actual.challenge.controls.alwaysPass.missed, 1);
});

test('study joins runs by round and locale without treating unavailable attempts as failures', () => {
  const models = [{ model: 'model', harness: 'codex', settings: ['low', 'medium'] }];
  const study = { id: 'study', configurations: ['en', 'es'].map(locale => ({ locale, models, candidate: 'sha' })),
    rounds: [{ index: 1, locale: 'en' }, { index: 2, locale: 'es' }] };
  const report = { study: { id: 'study', index: 1 }, candidate: 'sha', locale: 'en',
    comparisons: [{ model: 'model', rows: [
      { effort: 'low', status: 'measured', cases: [{ id: 'case', state: 'passed' }] },
      { effort: 'medium', status: 'unavailable' },
    ] }], prediction: { rows: [{ model: 'model', effort: 'low', probabilities: { case: .9 } }] } };
  const actual = summarizeStudy(study, [report, { ...report, locale: 'es' }]);
  assert.equal(actual.roundsRecorded, 1);
  assert.equal(actual.measuredCases, 1);
  assert.equal(actual.prediction.count, 1);
  assert.equal(actual.prediction.byLocale[1].count, 0);
  assert.equal(actual.comparisons[0].rows[1].measured, 0);
  assert.equal(actual.comparisons[0].recommendation.status, 'incomplete');
});

test('a retried round keeps prior measured responses in the tally and exposes attempted rows once', async () => {
  const id = '11111111-2222-4333-8444-555555555555';
  const round = { index: 1, locale: 'en', repeat: 1 };
  const model = { model: 'model', harness: 'codex', settings: ['low', 'medium'] };
  const study = { id, configurations: [{ locale: 'en', candidate: 'sha', models: [model] }], rounds: [round] };
  const row = (effort, status) => ({ effort, status, cases: status === 'measured' ? [{ id: 'case', state: 'passed' }] : [] });
  const common = { candidate: 'sha', locale: 'en', study: { id, ...round }, grader: { node: 'node' },
    prediction: { forecastAt: '2026-12-01T00:00:00Z', rows: [] } };
  const first = { ...common, id: 'initial', comparisons: [{ ...model, rows: [row('low', 'measured'), row('medium', 'unavailable')] }] };
  const retry = { ...common, id: 'retry', comparisons: [{ ...model,
    rows: [{ ...row('low', 'measured'), carriedFrom: 'initial' }, row('medium', 'measured')] }] };
  await (await profileStore('lesson-profile-studies.jsonl')).appendAsync(study);
  const ledger = await profileStore('profile-evaluations.jsonl');
  await ledger.appendAsync(first);
  await ledger.appendAsync(retry);
  const audit = await readStudyInteractions(id);
  assert.deepEqual(audit.interactions.map(({ batch, effort, selected }) => [batch, effort, selected]), [
    ['initial', 'low', true], ['initial', 'medium', false], ['retry', 'medium', true],
  ]);
  assert.equal(summarizeStudy(study, [first, retry]).measuredCases, 2);
});
