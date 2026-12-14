import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeOutJob, npmRelease } from '../src/closeout.mjs';
import { runQualityGate } from '../src/gate.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { sweepJobBranches } from '../src/job-branches.mjs';
import { attachTestRemote, approveReview, gitAt } from './git-remote-fixture.mjs';

test('lesson closeout reviews the exact local diff without requiring or publishing to a remote', async t => {
  const fixture = repo(t, { remote: false });
  const job = changedJob(fixture);
  const result = await closeOutJob({ ...job, autoLand: false, reviewFn: async ({ target }) => {
    assert.equal(target, `${job.baseCommit}...${job.commit}`);
    return approveReview();
  } });
  assert.equal(result.ok, true);
  assert.equal(result.publication, 'awaiting-authorization');
  assert.equal(fixture.git('rev-parse', job.branch).trim(), job.commit);
  assert.equal(fixture.git('rev-parse', 'HEAD').trim(), job.baseCommit);
});

function repo(t, { remote = true } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-closeout-test-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => gitAt(cwd, ...args);
  git('init', '-q', '-b', 'local');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  fs.writeFileSync(path.join(cwd, 'shared.txt'), 'original\n');
  git('add', 'shared.txt'); git('commit', '-qm', 'initial');
  const origin = remote ? attachTestRemote(t, cwd, 'trunk') : {};
  return { cwd, git, ...origin };
}

function changedJob({ cwd, git }, filename = 'job.txt') {
  const baseCommit = git('rev-parse', 'HEAD').trim();
  const branch = 'meta-harness/fixture';
  git('switch', '-qc', branch);
  fs.writeFileSync(path.join(cwd, filename), 'job work\n');
  git('add', filename); git('commit', '-qm', 'job work');
  const commit = git('rev-parse', 'HEAD').trim();
  git('switch', '-q', 'local');
  return { cwd, branch, baseCommit, commit, author: 'codex', task: 'fixture work' };
}

test('a retained quality repair keeps its exact local branch and never runs publication', async t => {
  const { cwd, git } = repo(t, { remote: false });
  const initial = git('rev-parse', 'HEAD').trim();
  const result = await dispatchWithReceipt({ cwd, agent: 'dsh', prompt: 'repair fixture', permissions: { read: true, write: true } }, {
    manageWrites: true, retainOnly: true, usagePolicy: async () => ({ enabled: false }), record: async () => ({}),
    dispatchFn: async request => {
      fs.writeFileSync(path.join(request.cwd, 'repair.txt'), 'fixture repair');
      return { ok: true };
    },
    reviewFn: async () => assert.fail('A retained repair cannot invoke publication closeout'),
  });
  assert.equal(result.ok, true);
  assert.match(result.branch, /^meta-harness\/dispatch-/);
  assert.equal(result.baseCommit, initial);
  assert.equal(git('rev-parse','HEAD').trim(), initial);
  assert.equal(git('rev-parse',result.branch).trim(), result.commit);
  assert.equal(fs.existsSync(path.join(cwd,'repair.txt')), false);
});

test('managed dispatch publishes only the reviewed patch to the remote default before deleting its branch', async t => {
  const { cwd, git, remoteGit } = repo(t);
  const initial = remoteGit('rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(cwd, 'local.txt'), 'unrelated\n');
  git('add', 'local.txt'); git('commit', '-qm', 'private local commit');
  let candidate;
  const result = await dispatchWithReceipt({ cwd, agent: 'dsh', prompt: 'deliver job work', permissions: { read: true, write: true } }, {
    manageWrites: true, usagePolicy: async () => ({ enabled: false }), record: async () => ({}),
    dispatchFn: async request => {
      fs.writeFileSync(path.join(request.cwd, 'job.txt'), 'job work\n');
      return { ok: true, sessionId: 'session-id' };
    },
    reviewFn: async ({ target }) => {
      const [base, commit] = target.split('...');
      assert.equal(base, initial);
      assert.equal(remoteGit('rev-parse', 'HEAD').trim(), initial);
      assert.deepEqual(git('diff', '--name-only', base, commit).trim().split('\n'), ['job.txt']);
      candidate = commit;
      return approveReview();
    },
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.sessionId, 'session-id');
  assert.equal(result.landing.branch, 'trunk');
  assert.equal(result.landing.verified, true);
  assert.equal(result.landing.branchDeleted, true);
  assert.equal(remoteGit('rev-parse', 'HEAD').trim(), candidate);
  assert.equal(remoteGit('show', 'HEAD:job.txt'), 'job work\n');
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(remoteGit('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(git('show', 'HEAD:local.txt'), 'unrelated\n');
  assert.equal(fs.existsSync(path.join(cwd, 'job.txt')), false);
});

test('closeout passes the original parent ID to automatic reviewer dispatch', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  let seenRetryId;
  const result = await closeOutJob({ ...job, retryId: 'original-orchestration-id', reviewFn: async request => {
    seenRetryId = request.retryId;
    return approveReview();
  } });
  assert.equal(result.ok, true, result.error);
  assert.equal(seenRetryId, 'original-orchestration-id');
});

test('a rejected or absent verdict preserves the recoverable job branch and remote history', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  const before = fixture.remoteGit('rev-parse', 'HEAD').trim();
  for (const [review, failureKind] of [
    [{ ok: true, review: { verdict: 'REQUEST_CHANGES', findings: [] } }, 'review'],
    [{ ok: false, failureKind: 'goal', error: 'Fix silent fail-open in checkBrainAndSsss.' }, 'review'],
    [{ ok: true }, 'review-unavailable'],
    [{ ok: false, review: { verdict: 'APPROVE' }, reviewStoreError: 'Review receipt was not saved.' }, 'review-unavailable'],
  ]) {
    const result = await closeOutJob({ ...job, reviewFn: async () => review });
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, failureKind);
    assert.equal(result.needsLanding, true);
    assert.equal(fixture.git('rev-parse', job.branch).trim(), job.commit);
    assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), before);
  }
});

test('manual closeout gates the integrated candidate before review or publication', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  const before = fixture.remoteGit('rev-parse', 'HEAD').trim();
  const result = await closeOutJob({ ...job, verifyCandidate: async directory => {
    assert.equal(fs.readFileSync(path.join(directory, 'job.txt'), 'utf8'), 'job work\n');
    assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), before);
    return { passed: false, summary: 'fixture gate failed' };
  }, reviewFn: () => assert.fail('review started after a failed candidate gate') });
  assert.equal(result.failureKind, 'gate');
  assert.equal(result.needsLanding, true);
  assert.equal(fixture.git('rev-parse', job.branch).trim(), job.commit);
  assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), before);
});

test('a package release retries its exact gated and pushed commit before removing its branch and worktree', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture, 'package.json');
  fixture.git('switch', job.branch);
  fs.writeFileSync(path.join(job.cwd, 'package.json'), JSON.stringify({
    name: 'fixture-package', version: '1.0.1', publishConfig: { access: 'public' },
  }));
  fixture.git('add', 'package.json');
  fixture.git('commit', '-qm', 'release version');
  job.commit = fixture.git('rev-parse', 'HEAD').trim();
  fixture.git('switch', 'local');

  const calls = [];
  const worktrees = [];
  let candidate;
  const options = {
    ...job,
    verifyCandidate: async directory => {
      calls.push('gate');
      worktrees.push(directory);
      candidate = gitAt(directory, 'rev-parse', 'HEAD').trim();
      return { passed: true };
    },
    reviewFn: async () => { calls.push('review'); return approveReview(); },
    releaseFn: async (_directory, pkg, commit, { publish = false } = {}) => {
      assert.deepEqual(pkg, { name: 'fixture-package', version: '1.0.1' });
      assert.equal(commit, candidate);
      if (!publish) {
        assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), job.baseCommit);
        calls.push('preflight');
        return;
      }
      assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), candidate);
      assert.equal(fixture.git('rev-parse', job.branch).trim(), job.commit);
      calls.push('release');
      if (calls.filter(call => call === 'release').length === 1) throw new Error('Registry temporarily unavailable');
      return { ...pkg, commit, verified: true };
    },
  };
  const first = await closeOutJob(options);
  assert.equal(first.failureKind, 'release');
  assert.equal(first.needsLanding, true);
  const sweep = sweepJobBranches(job.cwd);
  assert.ok(sweep.kept.some(entry => entry.branch === job.branch && entry.reason === 'has a pending package release'));

  const second = await closeOutJob(options);
  assert.equal(second.ok, true, second.error);
  assert.equal(second.release.commit, first.landing.commit);
  assert.deepEqual(calls, ['gate', 'review', 'preflight', 'release', 'gate', 'release']);
  assert.equal(fixture.git('branch', '--list', job.branch).trim(), '');
  assert.ok(worktrees.every(directory => !fs.existsSync(directory)));
});

test('npm publication stages the gated commit in a regular checkout and verifies its registry gitHead', async t => {
  const fixture = repo(t);
  const { cwd, commit } = changedJob(fixture);
  let staged;
  let published = false;
  const result = await npmRelease(cwd, { name: 'fixture-package', version: '1.0.1' }, commit, {
    publish: true,
    run: async (_binary, args, options) => {
      if (args[0] === 'view') return published ? { exitCode: 0, stdout: JSON.stringify({ version: '1.0.1', gitHead: commit }) }
        : { exitCode: 1, stdout: '', stderr: 'E404' };
      if (args[1] === 'publish') {
        staged = options.cwd;
        assert.notEqual(staged, cwd);
        assert.ok(fs.statSync(path.join(staged, '.git')).isDirectory());
        assert.equal(gitAt(staged, 'rev-parse', 'HEAD').trim(), commit);
        published = true;
      }
      return { exitCode: 0, stdout: '' };
    },
  });
  assert.equal(result.verified, true);
  assert.equal(fs.existsSync(staged), false);
});

test('manual closeout returns the passing candidate gate and gives it to independent review', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  const gate = { passed: true, tier: 'full' };
  let checked;
  const result = await closeOutJob({ ...job, verifyCandidate: async directory => {
    checked = gitAt(directory, 'rev-parse', 'HEAD').trim();
    return gate;
  }, reviewFn: async ({ evidence, target }) => {
    assert.deepEqual(evidence.gate, gate);
    assert.equal(target.split('...')[1], checked);
    return approveReview();
  } });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.gate, gate);
  assert.equal(result.landing.commit, checked);
  assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), checked);
});

test('a stale remote branch cannot be overwritten after the review', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  let otherCommit;
  const result = await closeOutJob({ ...job, reviewFn: async () => {
    fs.writeFileSync(path.join(fixture.cwd, 'peer.txt'), 'peer\n');
    fixture.git('add', 'peer.txt'); fixture.git('commit', '-qm', 'another job');
    otherCommit = fixture.git('rev-parse', 'HEAD').trim();
    fixture.git('push', 'origin', 'HEAD:refs/heads/trunk');
    return approveReview();
  } });
  assert.equal(result.ok, false);
  assert.match(result.error, /changed during review/);
  assert.equal(result.failureKind, 'landing-advanced');
  assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), otherCommit);
  assert.equal(fixture.git('rev-parse', job.branch).trim(), job.commit);
});

test('closeout drops an empty job branch without needing a remote or a review', async t => {
  const { cwd, git } = repo(t, { remote: false });
  const baseCommit = git('rev-parse', 'HEAD').trim();
  git('branch', 'meta-harness/no-op');
  const result = await closeOutJob({ cwd, branch: 'meta-harness/no-op', baseCommit,
    reviewFn: () => assert.fail('empty patch must not go to a reviewer') });
  assert.deepEqual(result, { ok: true, landing: { commit: baseCommit, noChanges: true, branchDeleted: true } });
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
});

test('retry recognizes a patch already on the remote and removes both copies of the job branch', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  fixture.git('push', 'origin', `${job.branch}:refs/heads/trunk`, `${job.branch}:refs/heads/${job.branch}`);
  const result = await closeOutJob({ ...job, reviewFn: () => assert.fail('already-published patch needs only proof and cleanup') });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.landing.alreadyLanded, true);
  assert.equal(fixture.git('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(fixture.remoteGit('branch', '--list', 'meta-harness/*').trim(), '');
});

test('a job commit the worker pushed itself counts as landed after later commits edit the same file', async t => {
  const fixture = repo(t);
  const job = changedJob(fixture);
  fixture.git('switch', '-q', '--detach', job.commit);
  fs.writeFileSync(path.join(fixture.cwd, 'job.txt'), 'verified follow-up\n');
  fixture.git('commit', '-qam', 'record verification');
  const later = fixture.git('rev-parse', 'HEAD').trim();
  fixture.git('push', 'origin', 'HEAD:refs/heads/trunk');
  fixture.git('switch', '-q', 'local');
  const result = await closeOutJob({ ...job, reviewFn: () => assert.fail('a landed job needs only proof and cleanup') });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.landing.alreadyLanded, true);
  assert.equal(result.landing.commit, later);
  assert.equal(fixture.remoteGit('rev-parse', 'HEAD').trim(), later);
  assert.equal(fixture.git('branch', '--list', 'meta-harness/*').trim(), '');
});

test('closeout defers grouped release/deploy while sibling jobs are in progress and ships once drained', async t => {
  const fixture = repo(t);
  const job1 = changedJob(fixture, 'part1.txt');
  const deploys = [];
  const first = await closeOutJob({
    ...job1,
    reviewFn: async () => approveReview(),
    siblingJobsFn: async () => [{ job: 'sibling-running', repo: path.basename(fixture.cwd) }],
    deployFn: async (_dir, commit, opts) => { deploys.push({ commit, opts }); return { ok: true }; },
  });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.release?.grouped, true);
  assert.equal(first.release?.deferred, true);
  assert.equal(deploys.length, 0);

  const job2 = changedJob(fixture, 'part2.txt');
  const second = await closeOutJob({
    ...job2,
    reviewFn: async () => approveReview(),
    siblingJobsFn: async () => [],
    deployFn: async (_dir, commit, opts) => { deploys.push({ commit, opts }); return { ok: true }; },
  });
  assert.equal(second.ok, true, second.error);
  assert.equal(deploys.length, 1);
  assert.equal(deploys[0].opts.grouped, true);
  assert.equal(second.deployment?.ok, true);
});


test('pinned repair refuses a changed base during asynchronous admission without a worker or new branch', async t => {
  const { cwd, git } = repo(t, { remote: false });
  const base = git('rev-parse', 'HEAD').trim();
  const result = await dispatchWithReceipt({ cwd, agent: 'dsh', prompt: 'repair fixture', permissions: { read: true, write: true } }, {
    manageWrites: true, retainOnly: true, expectedBase: base, verifyReservation: async () => true,
    usagePolicy: async () => {
      fs.writeFileSync(path.join(cwd, 'later.txt'), 'operator change');
      git('add', 'later.txt'); git('commit', '-qm', 'operator moved reservation');
      return { enabled: false };
    },
    record: async () => assert.fail('No worker receipt for workspace refusal'),
    dispatchFn: async () => assert.fail('Changed reservation cannot run'),
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'workspace');
  assert.equal(result.launchPrevented, true);
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
  assert.notEqual(git('rev-parse', 'HEAD').trim(), base);
});

test('pinned repair rechecks owner after isolation and never launches a revoked repair', async t => {
  const { cwd, git } = repo(t, { remote: false });
  const base = git('rev-parse', 'HEAD').trim();
  let checks = 0;
  const result = await dispatchWithReceipt({ cwd, agent: 'dsh', prompt: 'repair fixture', permissions: { read: true, write: true } }, {
    manageWrites: true, retainOnly: true, expectedBase: base, verifyReservation: async () => ++checks === 1,
    usagePolicy: async () => ({ enabled: false }),
    record: async () => assert.fail('No worker receipt for reservation refusal'),
    dispatchFn: async () => assert.fail('Revoked reservation cannot run'),
  });
  assert.equal(checks, 2);
  assert.equal(result.failureKind, 'workspace');
  assert.equal(result.launchPrevented, true);
  assert.equal(git('rev-parse', 'HEAD').trim(), base);
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
});

test('verified pinned repair launches only from its exact revision and retains changes for the gate owner', async t => {
  const { cwd, git } = repo(t, { remote: false });
  const base = git('rev-parse', 'HEAD').trim();
  let checks = 0;
  const result = await dispatchWithReceipt({ cwd, agent: 'dsh', prompt: 'repair fixture', permissions: { read: true, write: true } }, {
    manageWrites: true, retainOnly: true, expectedBase: base, verifyReservation: async () => { checks++; return true; },
    usagePolicy: async () => ({ enabled: false }), record: async () => ({}),
    dispatchFn: async request => {
      assert.equal(gitAt(request.cwd, 'rev-parse', 'HEAD').trim(), base);
      fs.writeFileSync(path.join(request.cwd, 'repair.txt'), 'fixture repair');
      return { ok: true };
    },
    reviewFn: async () => assert.fail('No automatic publication for gate repairs'),
  });
  assert.equal(checks, 2);
  assert.equal(result.ok, true);
  assert.equal(result.baseCommit, base);
  assert.notEqual(result.commit, base);
  assert.equal(git('rev-parse', 'HEAD').trim(), base);
  assert.equal(git('rev-parse', result.branch).trim(), result.commit);
});

test('runQualityGate waits and retries on code-quality machine-wide lock contention (exit_code 3)', async () => {
  let calls = 0;
  let sleeps = 0;
  const result = await runQualityGate(process.cwd(), {
    tier: 'fast',
    lockWaitMs: 5000,
    lockPollMs: 1,
    sleep: async () => { sleeps += 1; },
    runner: async () => {
      calls += 1;
      if (calls < 3) {
        return {
          status: 3,
          stdout: JSON.stringify({ ok: false, exit_code: 3 }),
          stderr: '[code-quality] A check is already running (machine-wide lock, pid 6201, state=alive).',
        };
      }
      return { status: 0, stdout: JSON.stringify({ ok: true, exit_code: 0 }), stderr: '' };
    },
  });
  assert.equal(result.passed, true);
  assert.equal(result.status, 'passed');
  assert.equal(calls, 3);
  assert.equal(sleeps, 2);
});
