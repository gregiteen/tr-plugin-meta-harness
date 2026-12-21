import test from 'node:test';
import assert from 'node:assert/strict';
import { measuredTokens, tokenShare, tokenAllowance } from '../src/token-allowance.mjs';

test('subtask reservations cannot multiply the verified remainder', () => {
  assert.equal(tokenShare(1000, 151, 3), 283);
  assert.equal(tokenShare(1000, null, 1), 0);
  assert.equal(tokenShare(1000, 999, 2), 0);
  assert.equal(measuredTokens({ inputTokens: null, outputTokens: 1 }), null);
  assert.equal(measuredTokens({ inputTokens: -1, outputTokens: 50 }), null);
});

test('refusal costs nothing and missing or exhausted usage stops work', () => {
  assert.equal(tokenAllowance(undefined), null);
  assert.throws(() => tokenAllowance(0));
  for (const usage of [undefined, { inputTokens: 99, outputTokens: 1 }]) {
    const a = tokenAllowance(100);
    assert.equal(a.debit('worker', { launchPrevented: true }), true);
    assert.equal(a.remaining, 100);
    assert.equal(a.debit('review', { usage }), false);
    assert.equal(a.remaining, 0);
  }
});
