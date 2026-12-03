import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeEvaluation } from '../src/evaluation-batch.mjs';

const comparison = (surface, baseline, candidate) => ({ surface, baseline: { state: baseline }, candidate: { state: candidate } });

test('credits new passes while preserving already-passing cases', () => {
  const result = summarizeEvaluation([{ cases: [comparison('cli', 'passed', 'passed')] },
    { cases: [comparison('lessons', 'failed', 'passed')] }]);
  assert.equal(result.verdict, 'verified');
  assert.equal(result.summary[1].fixes, 1);
  assert.equal(result.summary[0].regressions, 0);
});

test('any regression rejects a candidate even when another surface improves', () => {
  const result = summarizeEvaluation([{ cases: [comparison('cli', 'passed', 'failed')] },
    { cases: [comparison('lessons', 'failed', 'passed')] }]);
  assert.equal(result.verdict, 'rejected');
  assert.equal(result.summary[0].regressions, 1);
});

test('missing evidence and infrastructure failures are never credited as fixes', () => {
  const result = summarizeEvaluation([{ cases: [], error: 'Node unavailable' },
    { cases: [comparison('lessons', 'infrastructure', 'passed')] }]);
  assert.equal(result.verdict, 'incomplete');
  assert.equal(result.infrastructureFailures, 2);
  assert.equal(result.summary[1].fixes, 0);
});

test('an unchanged passing comparison does not verify an improvement', () => {
  const result = summarizeEvaluation([{ cases: [comparison('cli', 'passed', 'passed')] },
    { cases: [comparison('lessons', 'passed', 'passed')] }]);
  assert.equal(result.verdict, 'no-improvement');
});
