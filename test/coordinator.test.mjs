import test from 'node:test';
import { readReceipts } from '../src/learner.mjs';
import { latestNativeCompletions } from '../src/execution-proof.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { choosePair, decisionFixture } from './decision-fixture.mjs';
import { coordinateTask as runCoordinate } from '../src/coordinator.mjs';
import { getThread, listThreads } from '../src/threads.mjs';
import { cancelIncludedJob } from '../src/usage-queue.mjs';
import { notReady } from '../src/worker.mjs';
import { resolvePool } from '../src/pool.mjs';
import { attachTestRemote, approveReview } from './git-remote-fixture.mjs';

const coordinateTask = (task, options) => runCoordinate(task, {
  ...decisionFixture(options.availableHarnesses || ['claude', 'agy', 'codex']),
  modelValidator: () => ({ ok: true, source: 'catalog' }),
  requestDecision: ({ state, questions }) => {
    const preferred = { Explorer: 'agy', Architect: 'codex', Implementer: 'claude', Verifier: 'codex' }[state.stage.role];
    const ready = state.harnesses.filter(row => row.eligibleModels.length);
    const row = ready.find(row => row.harness === preferred) || ready[0];
    return choosePair(questions, row.harness, row.eligibleModels[0].id);
  },
  notify: async alert => ({ ok: true, recorded: true, testSink: true, eventId: alert.eventId }),
  ...options,
});

test('coordinateTask pipeline plans and executes Explorer -> Architect -> Implementer -> Verifier across distinct families', async (t) => {
  const configuration = { routingProfiles: JSON.stringify({
    default: [{ harness: 'agy', model: 'agy-fixture-model' }],
    review: [{ harness: 'codex', model: 'codex-fixture-model' }],
  }) };
  const planned = await coordinateTask('Build distributed rate limiter', {
    mode: 'pipeline', configuration,
    availableHarnesses: ['claude', 'agy', 'codex']
  });
  assert.equal(planned.ok, true);
  assert.equal(planned.mode, 'pipeline');
  assert.equal(planned.executedLive, false);
  assert.equal(planned.stages.length, 4);
  assert.equal(planned.stages[0].role, 'Explorer');
  assert.equal(planned.stages[1].role, 'Architect');
  assert.equal(planned.stages[2].role, 'Implementer');
  assert.equal(planned.stages[3].role, 'Verifier');
  assert.equal(planned.stages[2].model, 'agy-fixture-model');
  assert.equal(planned.stages[3].model, 'codex-fixture-model');
  assert.notEqual(planned.stages[2].modelFamily, planned.stages[3].modelFamily);
  assert.equal(planned.heterogeneousFamiliesVerified, true);
  const blank = await coordinateTask('Build distributed rate limiter', { mode: 'pipeline', configuration: {} });
  assert.equal(blank.ok, false);
  assert.deepEqual(blank.stages, []);
});

function gitFixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-repo-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'one\n'); git('add', '.'); git('commit', '-qm', 'init');
  return { cwd, git, ...attachTestRemote(t, cwd) };
}
const pool = ['claude', 'agy', 'codex'];
const scripted = (verdict, calls = []) => async req => {
  calls.push(req);
  if (req.prompt.startsWith('[ROLE: IMPLEMENTER]')) fs.writeFileSync(path.join(req.cwd, 'b.txt'), 'made\n');
  if (req.prompt.startsWith('[ROLE: INDEPENDENT VERIFIER]')) return { ok: true, response: `Checked.\n${JSON.stringify({ verdict, findings: [] })}` };
  return { ok: true, response: `Completed stage for ${req.agent}` };
};

test('pipeline writes on its own branch, and the Verifier sees that commit from another family', async t => {
  const { cwd, git } = gitFixture(t);
  const calls = [];
  const result = await coordinateTask('Implement token bucket', { execute: true, cwd, availableHarnesses: pool, dispatchFn: scripted('PASS', calls) });
  assert.equal(result.ok, true);
  assert.equal(result.alert.testSink, true, 'synthetic pipeline completion is recorded by the fixture sink');
  assert.deepEqual(calls.map(call => call.permissions.write), [false, false, true, false]);
  assert.equal(result.stages.at(-1).commit, result.landing.commit, 'the final orchestrator reviewed the pushed candidate');
  const implementerDir = calls[2].cwd, verifierDir = calls[3].cwd;
  assert.notEqual(implementerDir, cwd);
  assert.notEqual(verifierDir, cwd);
  assert.equal(calls[2].contextCwd, cwd);
  assert.ok(calls[3].prompt.includes('b.txt'), 'the Verifier receives the implementation diff');
  assert.ok(!fs.existsSync(path.join(cwd, 'b.txt')), 'the operator checkout is untouched');
  assert.equal(git('show', `${result.landing.commit}:b.txt`), 'made\n');
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1, 'worktrees are cleaned up');
  assert.notEqual(result.stages[2].modelFamily, result.stages[3].modelFamily);
  assert.equal(getThread(result.threadId).status, 'completed');
  assert.ok(calls.every(call => call.allowUnknownAuth === false));
  assert.deepEqual(result.stages.map((stage, index) => [stage.harness, stage.model, calls[index].model]),
    [['agy', 'agy-fixture-model', 'agy-fixture-model'], ['codex', 'codex-fixture-model', 'codex-fixture-model'],
      ['claude', 'claude-fixture-model', 'claude-fixture-model'], ['agy', 'agy-fixture-model', 'agy-fixture-model']]);
  assert.ok(result.stages.every(stage => stage.attempts[0].receiptId));
  assert.equal(result.stages.at(-1).attempts[0].decisionId, null);
});

test('a FAIL or unreadable verdict is not a pass', async t => {
  const { cwd } = gitFixture(t);
  const failed = await coordinateTask('task one', { execute: true, cwd, availableHarnesses: pool, dispatchFn: scripted('FAIL') });
  assert.equal(failed.ok, false);
  assert.equal(failed.stages[3].passed, false);
  assert.equal(getThread(failed.threadId).status, 'failed');
  const prose = await coordinateTask('task two', { execute: true, cwd, availableHarnesses: pool, dispatchFn: async req => {
    if (req.prompt.startsWith('[ROLE: IMPLEMENTER]')) fs.writeFileSync(path.join(req.cwd, 'c.txt'), 'x');
    return { ok: true, response: 'Looks fine to me.' };
  } });
  assert.equal(prose.ok, false);
  assert.equal(prose.stages[3].verdict, 'UNREADABLE');
});

test('provider refusals advance the stage and the next verifier is independent of the actual author', async t => {
  const { cwd, git } = gitFixture(t);
  const calls = [];
  const result = await coordinateTask('Implement with provider failover', {
    execute: true, cwd, availableHarnesses: pool, explorer: 'agy', implementer: 'claude', verifier: 'codex',
    notify: async () => ({ ok: true }),
    dispatchFn: async req => {
      calls.push(req);
      if (req.prompt.startsWith('[ROLE: EXPLORER]') && req.agent === 'agy') throw notReady('Provider could not sign in');
      if (req.prompt.startsWith('[ROLE: IMPLEMENTER]') && req.agent === 'claude') {
        fs.writeFileSync(path.join(req.cwd, 'partial.txt'), 'kept');
        return { ok: false, failureKind: 'quota', error: 'subscription limit' };
      }
      if (req.prompt.startsWith('[ROLE: IMPLEMENTER]')) assert.equal(fs.readFileSync(path.join(req.cwd, 'partial.txt'), 'utf8'), 'kept');
      return scripted('PASS')(req);
    },
  });
  assert.equal(result.stages[0].attempts[0].harness, 'agy');
  assert.equal(result.stages[0].attempts[1].ok, true);
  assert.notEqual(result.stages[0].attempts[1].harness, 'agy');
  // With only Codex available after both refusals, a same-family verifier must never run.
  assert.equal(result.ok, false);
  assert.equal(result.stages[3].status, 'skipped');
  assert.equal(result.stages[2].attempts.length, 1);
  assert.equal(git('show', `${result.branch}:partial.txt`), 'kept');
});

test('an implementer quota can fall back while preserving separate-family verification', async t => {
  const { cwd, git } = gitFixture(t);
  const result = await coordinateTask('Implement with an independent verifier', {
    execute: true, cwd, availableHarnesses: pool, implementer: 'claude', verifier: 'codex',
    notify: async () => ({ ok: true }),
    dispatchFn: async req => {
      if (req.prompt.startsWith('[ROLE: IMPLEMENTER]') && req.agent === 'claude') {
        fs.writeFileSync(path.join(req.cwd, 'partial.txt'), 'kept');
        return { ok: false, failureKind: 'quota', error: 'subscription limit' };
      }
      if (req.prompt.startsWith('[ROLE: IMPLEMENTER]')) assert.equal(fs.readFileSync(path.join(req.cwd, 'partial.txt'), 'utf8'), 'kept');
      const completed = await scripted('PASS')(req);
      return { ...completed, exitCode: 0, sessionId: 'native-' + req.agent };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.stages[2].attempts.map(({ harness }) => harness), ['claude', 'agy']);
  assert.equal(result.stages[3].harness, 'codex');
  const attempts = result.stages[2].attempts;
  const receipts = await readReceipts();
  const implementerReceipts = attempts.map(attempt => receipts.find(row => row.id === attempt.receiptId));
  assert.ok(implementerReceipts.every(Boolean), 'both attempts retain their own receipt');
  assert.equal(implementerReceipts[0].harness, 'claude');
  assert.equal(implementerReceipts[0].success, false);
  assert.equal(implementerReceipts[0].failureKind, 'quota');
  const verified = latestNativeCompletions(implementerReceipts);
  assert.deepEqual([...verified.keys()], ['agy']);
  assert.equal(verified.get('agy').id, attempts[1].receiptId);
  assert.equal(verified.get('agy').sessionId, 'native-agy');
  assert.equal(verified.get('agy').node, 'local');
  assert.match(git('log', '-1', '--format=%B', result.commit), /Implementer: agy/);
});

test('terminal failures stop the run and report the failed stage through Operator Alerts', async t => {
  const { cwd } = gitFixture(t);
  const calls = [], alerts = [];
  const result = await coordinateTask('task three', {
    execute: true, cwd, availableHarnesses: pool,
    dispatchFn: async req => { calls.push(req); return { ok: false, failureKind: 'agent', error: 'agent interrupted unexpectedly' }; },
    notify: async alert => { alerts.push(alert); return { ok: false, error: 'notification unavailable' }; },
  });
  assert.equal(result.ok, false);
  assert.equal(calls.length, 1);
  assert.equal(result.stages[0].status, 'failed');
  assert.equal(result.failureKind, 'agent');
  assert.equal(result.failedStage, 'Explorer');
  assert.equal(result.error, 'agent interrupted unexpectedly');
  assert.equal(result.alert.ok, false);
  assert.equal(alerts[0].severity, 'critical');
  assert.equal(alerts[0].respond, false);
  assert.equal(alerts[0].eventId, `meta-harness-pipeline-${result.threadId}-failed`);
  assert.equal(getThread(result.threadId).status, 'failed');
});

test('a newly queued pipeline hold leaves follow-up to Metaharness without sending an alert', async t => {
  const { cwd } = gitFixture(t);
  const alerts = [];
  const result = await coordinateTask('hold until usage is available', {
    execute: true, cwd, availableHarnesses: pool,
    dispatchFn: async () => ({ ok: false, failureKind: 'quota', error: 'included usage exhausted', launchPrevented: true }),
    notify: async alert => { alerts.push(alert); return { ok: true }; },
  });
  if (result.queueId) t.after(() => cancelIncludedJob(result.queueId));
  assert.equal(result.queued, true);
  assert.equal(result.alert, null);
  assert.deepEqual(alerts, []);
});

test('an operational implementation proceeds to verification without file changes', async t => {
  const { cwd } = gitFixture(t);
  const idle = await coordinateTask('task four', { execute: true, cwd, availableHarnesses: pool, dispatchFn: async () => ({ ok: true, response: 'done' }) });
  assert.equal(idle.ok, false);
  assert.equal(idle.stages[2].status, 'completed');
  assert.equal(idle.stages[3].verdict, 'UNREADABLE');
  await assert.rejects(coordinateTask('task five', { execute: true, cwd, availableHarnesses: ['codex'], dispatchFn: async () => ({ ok: true, response: 'x' }) }), /only one model family/);
  const plan = await coordinateTask('task six', { availableHarnesses: ['codex'] });
  assert.equal(plan.ok, false);
  assert.equal(plan.heterogeneousFamiliesVerified, false);
});

test('pipeline refuses to execute outside a git repository', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-plain-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  await assert.rejects(coordinateTask('task', { execute: true, cwd, availableHarnesses: pool, dispatchFn: async () => ({ ok: true, response: 'x' }) }), /git repository/);
});

test('council counts stated votes, not responses', async t => {
  const reply = vote => async () => ({ ok: true, response: JSON.stringify({ vote, reason: 'because' }) });
  const rejected = await coordinateTask('plan', { mode: 'council', execute: true, cwd: process.cwd(), availableHarnesses: pool, dispatchFn: reply('REJECT') });
  assert.equal(rejected.consensus, 'rejected');
  const prose = await coordinateTask('plan', { mode: 'council', execute: true, cwd: process.cwd(), availableHarnesses: pool, dispatchFn: async () => ({ ok: true, response: 'Sounds good' }) });
  assert.equal(prose.consensus, 'no-consensus');
});

test('race runs candidates on separate branches and names a real winner', async t => {
  const { cwd, git } = gitFixture(t);
  const result = await coordinateTask('race task', { mode: 'race', execute: true, gate: true, gateFn: () => ({ passed: true, status: 'passed' }), cwd, availableHarnesses: ['claude', 'codex'], reviewFn: approveReview, dispatchFn: async req => {
    if (req.agent === 'codex') return { ok: false, error: 'boom' };
    fs.writeFileSync(path.join(req.cwd, 'r.txt'), req.agent);
    return { ok: true, response: 'done' };
  } });
  assert.equal(result.ok, true);
  assert.equal(result.winner, 'claude');
  assert.equal(git('show', `${result.landing.commit}:r.txt`), 'claude');
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(result.candidates.find(entry => entry.harness === 'codex').ok, false);
  assert.equal(result.verification, 'passed');
});

test('a rejected final review keeps the job branch and stops publication', async t => {
  const { cwd, git } = gitFixture(t);
  const calls = [];
  const result = await coordinateTask('failed verification', { execute: true, autoReview: true, cwd, availableHarnesses: pool, dispatchFn: scripted('FAIL', calls) });
  assert.equal(calls.length, 4);
  assert.equal(result.ok, false);
  assert.equal(git('rev-parse', result.branch).trim(), result.commit);
  assert.equal(result.needsLanding, true);
  assert.equal(getThread(result.threadId).status, 'failed');
});

test('an unborn repository creates no active thread', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-unborn-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  const before = listThreads().length;
  await assert.rejects(coordinateTask('unborn', { execute: true, cwd, availableHarnesses: pool }), /Reading HEAD/);
  assert.equal(listThreads().length, before);
});

test('unknown auth requires opt-in and selected remote nodes never run locally', async () => {
  const inspect = async () => ({ agents: [
    { id: 'agy', installed: true, versionVerified: true, authenticated: 'unknown' },
    { id: 'codex', installed: true, versionVerified: true, authenticated: true },
  ] });
  const receipts = async () => [];
  const closed = await resolvePool({ inspect, receipts });
  assert.deepEqual(closed.ready.map(agent => agent.id), ['codex']);
  assert.match(closed.excluded[0].reason, /allow-unknown-auth/);
  const optedIn = await resolvePool({ inspect, receipts, allowUnknownAuth: true });
  assert.deepEqual(optedIn.ready.map(agent => agent.id), ['agy', 'codex']);
  await assert.rejects(coordinateTask('remote', { node: 'another-mesh-node', availableHarnesses: pool }), /explicit absolute workspace/);
});

test('a race never dispatches or claims verified success without a gate', async t => {
  const { cwd } = gitFixture(t);
  const result = await coordinateTask('ungated race', { mode: 'race', execute: true, cwd, availableHarnesses: pool, dispatchFn: async () => { throw new Error('must not dispatch'); } });
  assert.equal(result.ok, false);
  assert.equal(result.executedLive, false);
  assert.equal(result.verification, 'unverified');
});

test('coordinateTask council plans and executes consensus across models', async () => {
  const result = await coordinateTask('Evaluate database migration plan', {
    mode: 'council',
    availableHarnesses: ['agy', 'claude', 'codex']
  });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'council');
  assert.equal(result.consensus, 'planned');
  assert.ok(result.votes.length === 3);
});

test('a pipeline caps task-derived goals and keeps the complete task in each prompt', async t => {
  const { cwd } = gitFixture(t);
  const calls = [];
  const task = 'x'.repeat(5000);
  const result = await coordinateTask(task, { execute: true, cwd, availableHarnesses: pool, dispatchFn: scripted('PASS', calls) });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 4);
  assert.equal(calls[2].goal, task.slice(0, 4000));
  assert.ok(calls.every(req => req.goal.length <= 4000));
  assert.ok(calls.every(req => req.prompt.includes(task)));
});

test('a race caps the task-derived goal for every candidate', async t => {
  const { cwd } = gitFixture(t);
  const calls = [];
  const task = 'x'.repeat(5000);
  const result = await coordinateTask(task, { mode: 'race', execute: true, gate: true,
    gateFn: () => ({ passed: true, status: 'passed' }), cwd, availableHarnesses: ['claude', 'codex'],
    dispatchFn: async req => { calls.push(req); return { ok: true, response: 'done' }; } });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(req => req.goal === task.slice(0, 4000)));
  assert.ok(calls.every(req => req.prompt.includes(task)));
});

test('a failed Implementer keeps its edits on the job branch instead of discarding them', async t => {
  const { cwd, git } = gitFixture(t);
  const result = await coordinateTask('Implement and fail the goal check', { execute: true, cwd, availableHarnesses: pool, dispatchFn: async req => {
    if (req.prompt.startsWith('[ROLE: IMPLEMENTER]')) {
      fs.writeFileSync(path.join(req.cwd, 'work.txt'), 'kept\n');
      return { ok: false, error: 'failed to submit turn input', failureKind: 'agent' };
    }
    return { ok: true, response: 'Completed stage.' };
  } });
  assert.equal(result.ok, false);
  assert.equal(result.wip, true);
  assert.ok(result.branch, 'the branch is reported');
  assert.equal(git('show', `${result.branch}:work.txt`), 'kept\n');
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1, 'the worktree is still removed');
});
