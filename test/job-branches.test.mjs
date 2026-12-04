import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sweepJobBranches } from '../src/job-branches.mjs';

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}
function repository() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'job-branches-'));
  git(cwd, 'init', '-q', '-b', 'main');
  git(cwd, 'config', 'user.email', 'test@example.invalid');
  git(cwd, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'one\n');
  git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', 'base');
  return cwd;
}
function commitOn(cwd, branch, file, content, from = 'main') {
  git(cwd, 'checkout', '-q', '-B', branch, from);
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', `${branch} ${file}`);
  const tip = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'checkout', '-q', 'main');
  return tip;
}
const names = rows => rows.map(row => row.branch).sort();

test('a job-end sweep deletes landed, empty and superseded job branches and keeps unlanded work', () => {
  const cwd = repository();
  try {
    git(cwd, 'branch', 'meta-harness/dispatch-empty');
    commitOn(cwd, 'meta-harness/dispatch-merged', 'merged.txt', 'merged\n');
    git(cwd, 'merge', '-q', '--no-ff', '-m', 'land', 'meta-harness/dispatch-merged');
    // Landed as a different commit, the way closeout squashes a job onto the default branch.
    commitOn(cwd, 'meta-harness/dispatch-squashed', 'squashed.txt', 'squashed\n');
    fs.writeFileSync(path.join(cwd, 'squashed.txt'), 'squashed\n');
    git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', 'Metaharness: squashed');
    const first = commitOn(cwd, 'meta-harness/route-x-1-codex', 'work.txt', 'attempt one\n');
    commitOn(cwd, 'meta-harness/route-x-2-claude', 'more.txt', 'attempt two\n', first);
    commitOn(cwd, 'meta-harness/dispatch-unique', 'unique.txt', 'unlanded\n');
    commitOn(cwd, 'meta-harness/dispatch-pinned', 'pinned.txt', 'merged later\n');
    git(cwd, 'merge', '-q', '--no-ff', '-m', 'land pinned', 'meta-harness/dispatch-pinned');
    git(cwd, 'config', '--add', 'totalrecall.keepBranch', 'meta-harness/dispatch-pinned');
    commitOn(cwd, 'feature/not-a-job', 'feature.txt', 'feature\n');

    const preview = sweepJobBranches(cwd, { apply: false });
    assert.equal(git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/heads/meta-harness/').split('\n').length, 7);
    assert.deepEqual(names(preview.deleted), ['meta-harness/dispatch-empty', 'meta-harness/dispatch-merged', 'meta-harness/dispatch-squashed', 'meta-harness/route-x-1-codex']);

    const swept = sweepJobBranches(cwd);
    assert.deepEqual(names(swept.deleted), names(preview.deleted));
    assert.deepEqual(names(swept.kept), ['meta-harness/dispatch-pinned', 'meta-harness/dispatch-unique', 'meta-harness/route-x-2-claude']);
    assert.match(swept.deleted.find(row => row.branch === 'meta-harness/route-x-1-codex').reason, /superseded by meta-harness\/route-x-2-claude/);
    assert.deepEqual(git(cwd, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n').sort(),
      ['feature/not-a-job', 'main', 'meta-harness/dispatch-pinned', 'meta-harness/dispatch-unique', 'meta-harness/route-x-2-claude']);
    assert.deepEqual(sweepJobBranches(cwd).deleted, []);
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('a branch checked out by a running job is never swept', () => {
  const cwd = repository();
  const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'job-branches-wt-'));
  try {
    fs.rmdirSync(checkout);
    git(cwd, 'worktree', 'add', '-q', '-b', 'meta-harness/dispatch-running', checkout, 'main');
    const swept = sweepJobBranches(cwd);
    assert.deepEqual(swept.deleted, []);
    assert.equal(swept.kept[0].reason, 'in use by a running job');
  } finally {
    fs.rmSync(checkout, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
