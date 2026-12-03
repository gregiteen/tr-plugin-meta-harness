import assert from 'node:assert/strict';
import test from 'node:test';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { allowedLessonCommand } from '../src/evaluation-cases.mjs';
import { chooseSetting, readProfileEvaluation, reviewProfileEvaluation } from '../src/model-profile-evaluation.mjs';
import { configDir } from '../src/paths.mjs';
import path from 'node:path';

const row = (effort, passed, tokens, status = 'measured') => ({ effort, passed, tokens, status });

test('recommendations require complete evidence and prioritize case accuracy before usage', () => {
  assert.deepEqual(chooseSetting([row('low', 3, 12), row('medium', 4, 20)]),
    { status: 'preferred', effort: 'medium', basis: 'accuracy' });
  assert.deepEqual(chooseSetting([row('low', 4, 12), row('medium', 4, 20)]),
    { status: 'preferred', effort: 'low', basis: 'tokens-at-equal-accuracy' });
  assert.deepEqual(chooseSetting([row('low', 4, null), row('medium', 4, 20)]), { status: 'tie', efforts: ['low', 'medium'] });
  assert.deepEqual(chooseSetting([row('low', 3, 12), row('medium', 0, null, 'unavailable')]), { status: 'incomplete' });
  assert.deepEqual(chooseSetting([row('low', 0, 12), row('medium', 0, 20)]), { status: 'no-pass' });
});

test('model plans only supply literal Lesson Review fixture commands', () => {
  assert.equal(allowedLessonCommand(['replay', '--limit', '0']), true);
  assert.equal(allowedLessonCommand(['replay', '--apply', '--limit', '1']), true);
  assert.equal(allowedLessonCommand(['status', '--unexpected']), true);
  assert.equal(allowedLessonCommand(['replay', '--limit', '9007199254740992']), true);
  assert.equal(allowedLessonCommand(['replay', '--limit', '+2']), true);
  assert.equal(allowedLessonCommand(['replay', '--limit', '2', '--apply', '--limit', '01']), true);
  for (const invalid of [['pause'], ['status', '--global'], ['status', '--project'], ['status', '--help extra'], ['replay', '--apply;'],
    ['replay', '--limit', '../../vault'], ['replay', '--limit', '--apply', '2'], ['replay', '--apply', '--apply']]) {
    assert.equal(allowedLessonCommand(invalid), false);
  }
});

test('a localized human choice is stored independently and is scoped to the current batch', async () => {
  const id = '12345678-abcd-4abc-abcd-abcdef123456';
  const ledger = new PluginStateStore(path.join(configDir(), 'profile-evaluations.jsonl'), 'meta-harness');
  await ledger.appendAsync({ id, locale: 'es', reviewOptions: [{ id: 'confirm', label: 'Confirmar' }, { id: 'check', label: 'Revisar' }] });
  await assert.rejects(reviewProfileEvaluation(id, 'not-an-option'), /no longer available/);
  assert.equal((await readProfileEvaluation()).batch.review, null);
  assert.equal((await reviewProfileEvaluation(id, 'check')).review.option, 'check');
  const batch = (await readProfileEvaluation()).batch;
  assert.equal(batch.reviewOptions[1].label, 'Revisar');
  assert.deepEqual(Object.keys(batch.review).sort(), ['batchId', 'observedAt', 'option']);
});
