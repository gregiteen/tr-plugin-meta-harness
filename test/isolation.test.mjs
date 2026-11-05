import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { brainDir, threadsFile, receiptsFile } from '../src/paths.mjs';

test('the test run cannot reach the operator brain', () => {
  const live = path.join(os.homedir(), '.agent');
  for (const file of [brainDir(), threadsFile(), receiptsFile()]) assert.ok(!file.startsWith(live), `${file} is live`);
});

test('a test run without isolation cannot reach the live store', async () => {
  const { brainDir } = await import('../src/paths.mjs');
  assert.throws(() => brainDir({ NODE_TEST_CONTEXT: 'child-v8', HOME: '/Users/someone' }), /npm test/);
  assert.equal(brainDir({ HOME: '/Users/someone' }), '/Users/someone/.agent/skills/total-recall');
});
