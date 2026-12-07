import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleModelRefusal, routingProfileName } from '../src/model-policy.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { routingProfiles } from '../src/configuration.mjs';

const profiles = { repair: [{ harness: 'codex', model: 'operator-selected-repair' }],
  review: [{ harness: 'claude', model: 'operator-selected-review' }] };

test('restricted roles use only the installed profile for that role', () => {
  assert.equal(routingProfileName('Repair'), 'repair');
  assert.equal(routingProfileName('Verifier'), 'review');
  assert.equal(roleModelRefusal('codex', 'operator-selected-repair', 'repair', profiles), null);
  assert.match(roleModelRefusal('codex', 'other-repair', 'repair', profiles), /outside the configured repair routing profile/);
  assert.match(roleModelRefusal('codex', 'operator-selected-repair', 'repair', {}), /Configure the repair routing profile/);
  assert.match(roleModelRefusal('codex', 'operator-selected-repair', 'review', profiles), /outside the configured review routing profile/);
  assert.equal(roleModelRefusal('codex', 'operator-selected-repair', 'Routed', {}), null);
});

test('the native dispatch boundary enforces the destination repair configuration', async () => {
  const configuration = { routingProfiles: JSON.stringify(profiles) };
  const request = { cwd: process.cwd(), prompt: 'Repair the alert', agent: 'codex', model: 'operator-selected-repair', role: 'repair' };
  for (const override of [{ model: undefined }, { model: 'outside-scope' }, { fallbackModel: 'outside-scope' }]) {
    const result = await dispatchWithReceipt({ ...request, ...override }, { configuration,
      dispatchFn: () => assert.fail('A model outside the repair profile cannot launch') });
    assert.equal(result.launchPrevented, true);
    assert.match(result.error, /outside the configured repair routing profile/);
  }
});

test('routing configuration rejects duplicates, unknown roles and non-exact IDs', () => {
  assert.deepEqual(routingProfiles(JSON.stringify(profiles)), profiles);
  assert.deepEqual(routingProfiles(), {});
  assert.throws(() => routingProfiles(JSON.stringify({ repair: [...profiles.repair, ...profiles.repair] })), /duplicate pair/);
  assert.throws(() => routingProfiles(JSON.stringify({ example: profiles.repair })), /exact harness and model/);
  assert.throws(() => routingProfiles(JSON.stringify({ repair: [{ harness: 'codex', model: '' }] })), /exact harness and model/);
});
