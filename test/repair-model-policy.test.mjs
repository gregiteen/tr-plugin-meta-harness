import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRepairModel, isRepairRole, repairModelRefusal, roleModelRefusal } from '../src/model-policy.mjs';
import { validateDispatchRequest } from '../src/dispatch-request.mjs';

const REFUSAL = 'Repair jobs run only on Claude Opus or Codex gpt-6.2-sol.';

test('repair role allows only Claude Opus and Codex gpt-6.2-sol', () => {
  assert.equal(isRepairRole('repair'), true);
  assert.equal(isRepairRole('Repair'), true);
  assert.equal(isRepairRole('review'), false);
  assert.equal(isRepairModel('claude', 'claude-opus-5-5'), true);
  assert.equal(isRepairModel('claude', 'opus'), true);
  assert.equal(isRepairModel('codex', 'gpt-6.2-sol'), true);
  assert.equal(isRepairModel('claude', 'claude-haiku-5-5'), false);
  assert.equal(isRepairModel('claude', 'claude-fable-5-2'), false);
  assert.equal(isRepairModel('codex', 'gpt-6-luna'), false);
  assert.equal(isRepairModel('agy', 'claude-opus-5-5'), false);
});

test('repair refusal names the rule; other roles are unaffected', () => {
  assert.equal(repairModelRefusal('claude', 'claude-opus-5-5', 'repair'), null);
  assert.equal(repairModelRefusal('codex', 'gpt-6.2-sol', 'repair'), null);
  assert.equal(repairModelRefusal('claude', 'claude-sonnet-5-5', 'repair'), REFUSAL);
  assert.equal(repairModelRefusal('codex', undefined, 'repair'), REFUSAL, 'a harness default model is not accepted');
  assert.equal(repairModelRefusal('agy', 'claude-opus-5-5', 'repair'), REFUSAL);
  assert.equal(repairModelRefusal(undefined, undefined, 'repair'), null, 'routing without a harness filters instead');
  assert.equal(repairModelRefusal('codex', 'gpt-6-luna', 'Routed'), null);
  assert.equal(roleModelRefusal('claude', 'claude-sonnet-5-5', 'repair'), REFUSAL);
  assert.equal(roleModelRefusal('claude', 'claude-fable-5-2', 'review'), 'Fable is disabled for review.');
});

test('dispatch accepts a repair role only with an allowed model', () => {
  const base = { cwd: '/tmp', prompt: 'Repair the alert' };
  assert.equal(validateDispatchRequest({ ...base, agent: 'claude', model: 'claude-opus-5-5', role: 'repair' }).role, 'repair');
  assert.equal(validateDispatchRequest({ ...base, agent: 'codex', model: 'gpt-6.2-sol', role: 'repair' }).role, 'repair');
  assert.throws(() => validateDispatchRequest({ ...base, agent: 'codex', model: 'gpt-6-luna', role: 'repair' }), { message: REFUSAL });
  assert.throws(() => validateDispatchRequest({ ...base, agent: 'claude', role: 'repair' }), { message: REFUSAL });
  assert.throws(() => validateDispatchRequest({ ...base, agent: 'claude', model: 'claude-opus-5-5', fallbackModel: 'claude-haiku-5-5', role: 'repair' }), { message: REFUSAL });
  assert.throws(() => validateDispatchRequest({ ...base, agent: 'claude', role: 'x; rm' }), { message: 'role must be a short name' });
  assert.equal(validateDispatchRequest({ ...base, agent: 'codex', model: 'gpt-6-luna' }).role, undefined);
});
