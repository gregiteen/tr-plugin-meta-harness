import test from 'node:test';
import assert from 'node:assert/strict';
import { createThread, listThreads, getThread, appendThreadTurn, updateThread, closeThread, deleteThread, threadDocumentPath } from '../src/threads.mjs';

test('threads manager: lifecycle across platforms', () => {
  const thread = createThread({
    title: 'Implement Multi-Platform Threads',
    platform: 'claude',
    model: 'claude-3-7-sonnet',
    branch: 'feat/threads',
    task: 'Add cross-platform thread store'
  });

  assert.ok(thread.id.startsWith('thread-'), 'Creates valid thread ID');
  assert.equal(thread.platform, 'claude');
  assert.equal(thread.status, 'active');

  // Append turns from different roles
  appendThreadTurn(thread.id, {
    role: 'explorer',
    agent: 'ollama',
    content: 'Found relevant files in src/threads.mjs'
  });

  appendThreadTurn(thread.id, {
    role: 'implementer',
    agent: 'claude',
    content: 'Authored thread persistence and test cases'
  });

  const updated = getThread(thread.id);
  assert.equal(updated.turns.length, 2);
  assert.equal(updated.turns[0].agent, 'ollama');
  assert.equal(updated.turns[1].agent, 'claude');

  // Update status with review
  updateThread(thread.id, {
    status: 'review_pending',
    review: { verdict: 'APPROVE', reviewer: 'agy', riskScore: 2 }
  });

  const reviewed = getThread(thread.id);
  assert.equal(reviewed.status, 'review_pending');
  assert.equal(reviewed.review.verdict, 'APPROVE');

  // Close thread
  closeThread(thread.id, 'completed');
  assert.equal(getThread(thread.id).status, 'completed');

  // List threads with filter
  const claudeThreads = listThreads({ platform: 'claude' });
  assert.ok(claudeThreads.some(t => t.id === thread.id));

  // Clean up
  assert.equal(deleteThread(thread.id), true);
  assert.equal(getThread(thread.id), null);
});

test('a corrupt thread store is reported and never overwritten', async () => {
  const fs = (await import('node:fs')).default;
  const file = threadDocumentPath();
  const before = fs.readFileSync(file);
  fs.writeFileSync(file, '{ not SSSS');
  assert.throws(() => createThread({ title: 'x' }), /corrupt/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not SSSS');
  fs.writeFileSync(file, before);
});

test('thread state is canonical SSSS and invalid mutations leave it untouched', async () => {
  const fs = (await import('node:fs')).default;
  const thread = createThread({ title: 'Canonical state' });
  const file = threadDocumentPath();
  const before = fs.readFileSync(file, 'utf8');
  assert.match(before, /type: "?plugin-store:state"?/);
  assert.match(before, /plugin: meta-harness/);
  assert.throws(() => updateThread(thread.id, { status: 'invented' }), /invalid thread/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('concurrent processes preserve every thread update through native CAS', async () => {
  const { spawn } = await import('node:child_process');
  const entry = new URL('../src/threads.mjs', import.meta.url).href;
  const ids = [0, 1, 2, 3].map(index => `parallel-${index}`);
  await Promise.all(ids.map(id => new Promise((resolve, reject) => {
    const script = `import {createThread} from ${JSON.stringify(entry)};createThread({id:${JSON.stringify(id)},title:'concurrent'});`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: process.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.on('data', chunk => { error += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(error)));
  })));
  for (const id of ids) assert.equal(getThread(id)?.title, 'concurrent');
});

test('an aged native mutation guard with a live owner is never stolen or removed', async () => {
  const fs = (await import('node:fs')).default;
  const path = await import('node:path');
  const guard = path.join(path.dirname(path.dirname(threadDocumentPath())), '.mutation-lock');
  fs.mkdirSync(guard);
  fs.writeFileSync(path.join(guard, 'owner'), String(process.pid));
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(guard, old, old);
  try {
    assert.throws(() => createThread({ title: 'blocked' }), /busy|guard/);
    assert.equal(fs.statSync(guard).isDirectory(), true);
  } finally { fs.rmSync(guard, { recursive: true, force: true }); }
});
