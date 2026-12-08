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

// A check that re-derived its own paths read the owning repository and reported an isolated job's
// finished files missing (route mxdpixk1, 2026-12-07). The prompt must name the checkout and name the
// owning repository as a place not to look.
test('an isolated job is told which checkout holds its work and which path not to test', () => {
  const prompt = goalCheckPrompt('Enforce the guard', { cwd: '/tmp/job/worktree', contextCwd: '/tmp/owner' });
  assert.match(prompt, /Your changes are in this checkout: \/tmp\/job\/worktree\./);
  assert.match(prompt, /The task brief names \/tmp\/owner\./);
  assert.match(prompt, /does NOT hold this job's changes, so never test for your files there/);
});

test('a job in the caller checkout is told its checkout and given no second path to avoid', () => {
  const prompt = goalCheckPrompt('Implement it', { cwd: '/tmp/job', contextCwd: '/tmp/job' });
  assert.match(prompt, /Your changes are in this checkout: \/tmp\/job\./);
  assert.doesNotMatch(prompt, /The task brief names/);
});

test('a goal check without a checkout stays location-free rather than guessing one', () => {
  const prompt = goalCheckPrompt('Implement it');
  assert.doesNotMatch(prompt, /Your changes are in this checkout/);
  assert.doesNotMatch(prompt, /The task brief names/);
});
