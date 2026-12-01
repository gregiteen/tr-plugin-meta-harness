import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goalCheckPrompt } from '../src/session/run.mjs';

test('a job in its own checkout is told the harness commits, so committing is never remaining work', () => {
  assert.match(goalCheckPrompt('Implement it', { cwd: '/tmp/job/worktree', contextCwd: '/tmp/job' }), /Metaharness commits your changes on the job branch after this check/);
  assert.match(goalCheckPrompt('Implement it', { cwd: '/tmp/job', contextCwd: '/tmp/job', isolated: true }), /Metaharness commits/);
});

test('a job working in the caller checkout gets the plain goal check', () => {
  assert.doesNotMatch(goalCheckPrompt('Implement it', { cwd: '/tmp/job', contextCwd: '/tmp/job' }), /Metaharness commits/);
  assert.doesNotMatch(goalCheckPrompt('Implement it', { cwd: '/tmp/job' }), /Metaharness commits/);
  assert.match(goalCheckPrompt('Implement it'), /^Check the goal against what you did\. Goal: Implement it/);
});
