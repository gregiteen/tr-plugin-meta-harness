import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createThread, getThread, cleanupFixtureThreads, threadDocumentPath } from '../src/threads.mjs';
import { threadsFile } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';

test('fixture cleanup previews, removes only exact fixture titles and stores the record atomically once', () => {
  const fixtures = ['Canonical state', 'concurrent', 'Implement token bucket', 'task one', 'task two', 'task three', 'task four', 'failed verification', 'Implement Multi-Platform Threads'];
  const removed = fixtures.map(title => createThread({ title }));
  const title = 'Add a multiply(a, b) function to math.mjs with a node:test test in math.test.mjs';
  const real = createThread({ title, status: 'completed', turns: [{ role: 'verifier', content: 'Real end-to-end PASS' }] });
  const failedReal = createThread({ title, status: 'failed' });
  const unrelated = createThread({ title: 'task one in production' });
  const before = fs.readFileSync(threadDocumentPath(), 'utf8');
  const preview = cleanupFixtureThreads({ dryRun: true });
  assert.deepEqual(preview.record.removed.map(row => row.id).sort(), removed.map(row => row.id).sort());
  assert.equal(fs.readFileSync(threadDocumentPath(), 'utf8'), before);
  const applied = cleanupFixtureThreads();
  for (const thread of removed) assert.equal(getThread(thread.id), null);
  for (const thread of [real, failedReal, unrelated]) assert.deepEqual(getThread(thread.id), thread);
  const state = new PluginStateStore(threadsFile(), 'meta-harness').read(null);
  assert.deepEqual(state.cleanups, [applied.record]);
  assert.ok(state.cleanups[0].kept.includes(real.id));
  assert.deepEqual(state.cleanups[0].sources, ['test/threads.test.mjs', 'test/coordinator.test.mjs']);
  const after = fs.readFileSync(threadDocumentPath(), 'utf8');
  assert.equal(cleanupFixtureThreads().alreadyApplied, true);
  assert.equal(fs.readFileSync(threadDocumentPath(), 'utf8'), after);
});

test('invalid thread state cannot be partially cleaned or receive a false cleanup record', () => {
  const file = threadDocumentPath(), before = fs.readFileSync(file);
  fs.writeFileSync(file, 'invalid SSSS');
  try {
    assert.throws(() => cleanupFixtureThreads(), /corrupt/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'invalid SSSS');
  } finally { fs.writeFileSync(file, before); }
});

test('the CLI exposes cleanup preview, its stored record and the independent review ledger', () => {
  const entry = new URL('../cli.mjs', import.meta.url).href;
  const invoke = args => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import {run} from ${JSON.stringify(entry)};await run(${JSON.stringify(['node','tr','meta-harness',...args,'--json'])});`], { env: process.env, encoding: 'utf8' }));
  const cleanup = invoke(['threads','cleanup-fixtures','--dry-run']);
  assert.equal(cleanup.alreadyApplied, true);
  assert.equal(cleanup.dryRun, true);
  assert.ok(cleanup.record.removed.length);
  assert.deepEqual(invoke(['reviews']), { ok: true, reviews: [] });
});
