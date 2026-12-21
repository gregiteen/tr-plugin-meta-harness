import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { executeRoutedTask as runRoutedTask } from '../src/cascade.mjs';
import { readReceipts } from '../src/learner.mjs';
import { listIncludedJobs } from '../src/usage-queue.mjs';
import { evaluateCodexAllowance, readCodexAllowance } from '../src/included-usage.mjs';
import { choosePair, decisionFixture } from './decision-fixture.mjs';
import { attachTestRemote, approveReview } from './git-remote-fixture.mjs';
import { createAlertRecorder } from './alert-fixture.mjs';

const execute = (task, options = {}) => runRoutedTask(task, { notify: createAlertRecorder().notify, ...options });

function repo(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'cascade-repo-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'one\n'); git('add', '.'); git('commit', '-qm', 'init');
  return { cwd, git, ...attachTestRemote(t, cwd) };
}
const chooseRemaining = (_task, { pool, excludeHarnesses }) =>
  ({ selected: pool?.find(harness => !excludeHarnesses.includes(harness)) ?? null });
const executeRoutedTask = (task, options) => execute(task, { reviewFn: approveReview, routeFn: chooseRemaining, ...options });
const route = { selected: 'dsh', complexity: { score: 40 } };
const write = async req => { fs.writeFileSync(path.join(req.cwd, `${req.agent}.txt`), 'x'); return { ok: true, response: 'done' }; };

test('capped retries share usage and leave only the remainder for review', async t => {
  const { cwd } = repo(t);
  const limits = [];
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh', 'codex'], orchestration: true,
    maxTokens: 1000, dispatchFn: async req => {
      limits.push(req.maxTokens);
      const usage = { inputTokens: 150, outputTokens: 50 };
      if (limits.length === 1) return { ok: false, failureKind: 'agent', usage };
      return { ...await write(req), usage };
    }, reviewFn: async opts => {
      limits.push(opts.allowance.remaining);
      return approveReview(opts);
    } });
  assert.deepEqual(limits, [1000, 800, 600], result.error);
});

test('unknown worker usage prevents another launch', async t => {
  const { cwd } = repo(t);
  let calls = 0;
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh', 'codex'], maxTokens: 1000,
    dispatchFn: async () => { calls++; return { ok: false, failureKind: 'agent' }; } });
  assert.equal(result.failureKind, 'limit');
  assert.equal(calls, 1);
});

test('a route awaiting capacity on replay retains its existing quota hold without launching', async t => {
  const { cwd } = repo(t);
  const before = await listIncludedJobs();
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  const held = await executeRoutedTask('task', { cwd, retryId: 'existing-hold',
    route: { selected: null, deferred: { harness: 'codex', resetsAt } },
    dispatchFn: () => assert.fail('quota-held route cannot launch'),
  });
  assert.equal(held.queueId, 'existing-hold');
  assert.equal(held.failureKind, 'quota');
  assert.equal(held.resetsAt, resetsAt);
  assert.equal(held.launchPrevented, true);
  assert.deepEqual(await listIncludedJobs(), before);
});

test('an unused quota-blocked route does not replace a launched worker failure', async t => {
  const { cwd } = repo(t);
  const diagnostic = 'Project documents are missing from the checkout.';
  const result = await executeRoutedTask('Consolidate project documents', {
    cwd, retryId: 'existing-job', route: { selected: 'codex', model: 'codex-fixture-model' },
    routeFn: () => ({
      selected: null, failureKind: 'not-ready', error: 'No admitted harness has an exact runnable model.',
      deferred: { harness: 'claude', resetsAt: new Date(Date.now() + 3600_000).toISOString() },
    }),
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => ({ ok: false, error: diagnostic, failureKind: 'agent' }),
  });
  assert.equal(result.queued, undefined);
  assert.equal(result.failureKind, 'agent');
  assert.equal(result.error, diagnostic);
  assert.equal(result.attempts[0].launchPrevented, false);
});

test('a Codex quota fallback receives the saved Git work and its own exact model', async t => {
  const { cwd, git } = repo(t);
  const baseCommit = git('rev-parse', 'HEAD').trim();
  const branch = 'meta-harness/earlier-claude';
  git('switch', '-c', branch);
  fs.writeFileSync(path.join(cwd, 'previous.txt'), 'retained work\n');
  git('add', 'previous.txt');
  git('commit', '-m', 'previous work');
  const commit = git('rev-parse', 'HEAD').trim();
  git('switch', 'main');
  const quotaCheckpoint = { branch, commit, baseCommit, harness: 'claude', model: 'claude-sonnet-5-5' };
  const calls = [];
  const options = {
    ...decisionFixture(['codex']), cwd, progressDir: false, reviewFn: approveReview,
    quotaCheckpoint, excludeHarnesses: ['claude'],
    stageContext: { previousAttempt: { harness: 'claude', model: quotaCheckpoint.model, failureKind: 'quota' } },
    codexModels: () => ['gpt-6.2-sol', 'gpt-6-luna'],
    configuration: { routingProfiles: JSON.stringify({ quota: [
      { harness: 'codex', model: 'gpt-6-luna' },
      { harness: 'codex', model: 'gpt-6.2-sol' },
    ] }) },
    policy: { enabled: true }, admit: async () => ({ ok: true, plan: 'pro' }),
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async request => {
      calls.push([request.agent, request.model, request.exactModel]);
      assert.equal(fs.readFileSync(path.join(request.cwd, 'previous.txt'), 'utf8'), 'retained work\n');
      fs.writeFileSync(path.join(request.cwd, 'new.txt'), 'new work\n');
      return { ok: true, response: 'done', model: request.model };
    },
  };
  const stale = await execute('Continue the existing work', { ...options, quotaCheckpoint: { ...quotaCheckpoint, commit: baseCommit } });
  assert.equal(stale.failureKind, 'continuation-needs-review');
  assert.deepEqual(calls, []);
  const result = await execute('Continue the existing work', options);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.baseCommit, baseCommit);
  assert.equal(result.attempts[0].startCommit, commit);
  assert.deepEqual(calls, [['codex', 'gpt-6-luna', 'gpt-6-luna']]);
});

test('a Codex allowance timeout before launch permits one fresh Decision for another included pair', async t => {
  const { cwd, git } = repo(t);
  const model = 'codex-fixture-model';
  let decisions = 0;
  const launched = [];
  const result = await execute('Inspect public documentation without changing files.', {
    ...decisionFixture(['codex', 'agy']), cwd, progressDir: false,
    policy: { enabled: true, agy: { plan: 'google-personal' } },
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    admit: async (agent, directory) => {
      if (agent === 'agy') return { ok: true, agy: { plan: 'google-personal' } };
      if (directory === cwd) return { ok: true, plan: 'pro' };
      return readCodexAllowance(directory, { query: async () => { throw new Error('Codex account read timed out.'); } });
    },
    requestDecision: ({ state, questions }) => {
      decisions += 1;
      if (decisions === 1) {
        assert.equal(Object.keys(questions.selection.criteria).length, 2);
        return choosePair(questions, 'codex', model);
      }
      assert.equal(decisions, 2);
      assert.equal(state.stage.context.previousAttempt.failureKind, 'admission-unavailable');
      assert.equal(state.stage.context.previousAttempt.diagnostic, 'Codex account read timed out.');
      assert.equal(state.constraints.includedUsageOnly, true);
      assert.ok(state.harnesses.find(row => row.harness === 'codex').exclusion);
      assert.deepEqual(Object.values(questions.selection.criteria), ['agy with exact model agy-fixture-model']);
      return choosePair(questions, 'agy', 'agy-fixture-model');
    },
    dispatchFn: async ({ agent, model }) => {
      launched.push([agent, model]);
      return { ok: true, model, response: 'done' };
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(decisions, 2);
  assert.deepEqual(launched, [['agy', 'agy-fixture-model']]);
  assert.deepEqual(result.attempts.map(({ harness, launchPrevented, failureKind }) => [harness, launchPrevented, failureKind]),
    [['codex', true, 'admission-unavailable'], ['agy', false, undefined]]);
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
});

test('a hard billing denial or an allowance failure after worker launch stops without reselection', async t => {
  const { cwd } = repo(t);
  for (const launch of [false, true]) {
    let decisions = 0, launches = 0;
    const result = await execute('Inspect the documentation.', {
      ...decisionFixture(['codex', 'agy']), cwd, progressDir: false,
      policy: { enabled: true, agy: { plan: 'google-personal' } },
      modelValidator: () => ({ ok: true, source: 'catalog' }),
      admit: async (agent, directory) => {
        if (agent === 'agy') return { ok: true, agy: { plan: 'google-personal' } };
        if (directory === cwd || launch) return { ok: true, plan: 'pro' };
        return evaluateCodexAllowance({ account: { account: { type: 'chatgpt', planType: 'pro' } },
          limits: { rateLimits: { primary: { usedPercent: 20 }, credits: { hasCredits: true, unlimited: false } } } });
      },
      requestDecision: ({ questions }) => {
        decisions += 1;
        assert.equal(decisions, 1);
        return choosePair(questions, 'codex', 'codex-fixture-model');
      },
      dispatchFn: async () => {
        launches += 1;
        return { ok: false, failureKind: 'admission-unavailable', error: 'Affected running worker' };
      },
    });
    assert.equal(result.failureKind, launch ? 'admission-unavailable' : 'billing-policy');
    assert.equal(result.attempts[0].launchPrevented, !launch);
    assert.equal(launches, Number(launch));
    assert.equal(decisions, 1);
  }
});

test('a gate failure escalates, carries edits, and retires both branches after landing', async t => {
  const { cwd, git } = repo(t);
  const seen = [];
  const gates = [{ status: 'failed', passed: false, summary: 'lint: 3 errors' }, { status: 'passed', passed: true, summary: 'ok' }];
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh', 'codex', 'agy'], gate: true, gateFn: () => gates.shift(), dispatchFn: async req => { seen.push(req); return write(req); } });
  assert.equal(result.ok, true);
  assert.equal(seen.length, 2);
  assert.ok(seen[1].prompt.includes('lint: 3 errors'));
  assert.notEqual(seen[1].agent, 'dsh');
  assert.equal(result.attempts[1].escalatedFrom, 'dsh');
  assert.equal(git('show', `${result.landing.commit}:${result.harness}.txt`), 'x');
  assert.ok(!fs.existsSync(path.join(cwd, 'dsh.txt')));
  assert.ok((await readReceipts()).some(run => run.failureKind === 'gate' && run.harness === 'dsh'));
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(git('show', `${result.attempts[0].commit}:dsh.txt`), 'x');
  assert.equal(git('show', `${result.landing.commit}:dsh.txt`), 'x', 'the escalation started from the failed attempt');
});

test('an orchestrated subtask records a harness handoff without notifying the operator', async t => {
  const { cwd } = repo(t);
  const result = await executeRoutedTask('task', {
    cwd, route, pool: ['dsh', 'codex'], orchestration: true,
    dispatchFn: req => req.agent === 'dsh' ? { ok: false, failureKind: 'agent', error: 'first attempt failed' } : write(req),
  });
  assert.equal(result.ok, true);
  assert.equal(result.attempts[1].escalatedFrom, 'dsh');
  assert.deepEqual(result.alerts, []);
});

test('a timed-out attempt keeps its unfinished work and output, and the next attempt continues it (A-101..A-103)', async t => {
  const { cwd, git } = repo(t);
  const seen = [];
  const result = await executeRoutedTask('long task', { cwd, route: { ...route, tier: 'frontier' }, pool: ['dsh', 'codex'], dispatchFn: async req => {
    seen.push(req);
    fs.writeFileSync(path.join(req.cwd, `${req.agent}.txt`), 'partial');
    return req.agent === 'dsh' ? { ok: false, error: 'timeout', failureKind: 'process', partialOutput: 'wrote dsh.txt, running tests', stderr: 'still running' } : { ok: true, response: 'done' };
  } });
  assert.equal(seen[0].timeoutMs, undefined, 'a route uses stall monitoring unless the operator sets a deadline');
  const [first] = result.attempts;
  assert.equal(first.ok, false);
  assert.ok(first.wip, 'the unfinished work is committed');
  assert.equal(git('show', `${first.wip}:dsh.txt`), 'partial');
  assert.equal(first.output, 'wrote dsh.txt, running tests');
  assert.equal(first.stderr, 'still running');
  assert.equal(result.ok, true);
  assert.equal(git('show', `${result.landing.commit}:dsh.txt`), 'partial', 'the escalation continued the unfinished work');
});

test('an explicit timeout wins, and an attempt that changed nothing leaves no branch', async t => {
  const { cwd, git } = repo(t);
  const seen = [];
  const result = await executeRoutedTask('task', { cwd, route, timeoutMs: 1234, pool: ['dsh'], maxAttempts: 1,
    dispatchFn: async req => { seen.push(req); return { ok: false, error: 'boom', failureKind: 'agent' }; } });
  assert.equal(seen[0].timeoutMs, 1234);
  assert.equal(result.ok, false);
  assert.equal(result.attempts[0].branch, null);
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
});

test('an operational task can meet its goal without file changes (A-106)', async t => {
  const { cwd } = repo(t);
  const result = await executeRoutedTask('idle task', { cwd, route, pool: ['dsh', 'codex'], dispatchFn: async req => {
    assert.equal(req.goal, 'idle task');
    return { ok: true, response: 'done', goalCheck: { met: true, evidence: ['operation verified'], remaining: [] } };
  } });
  assert.equal(result.ok, true);
  assert.equal(result.attempts.length, 1);
  assert.equal(result.goalCheck.met, true);
});

test('a gate that cannot run stops the cascade instead of blaming the agent', async t => {
  const { cwd, git } = repo(t);
  let dispatches = 0;
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh', 'codex'], gate: true, gateFn: () => ({ status: 'unconfigured', passed: false, summary: 'no config' }), dispatchFn: async req => { dispatches += 1; return write(req); } });
  assert.equal(result.ok, false);
  assert.equal(dispatches, 1);
  assert.match(result.error, /unconfigured/);
  assert.equal(result.attempts[0].ok, false);
  // The agent's committed work is kept for review; only the gate could not judge it (A-102).
  assert.ok(result.attempts[0].commit);
  assert.equal(git('show', `${result.attempts[0].branch}:dsh.txt`), 'x');
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
});

test('routed remote placement fails explicitly before a local candidate runs', async t => {
  const { cwd, git } = repo(t);
  await assert.rejects(executeRoutedTask('remote task', { cwd, route: { ...route, placement: { node: 'remote-mesh-node' } }, pool: ['dsh'], dispatchFn: async () => { throw new Error('must not dispatch'); } }), /no explicit remote workspace/);
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
});

test('every attempt failing reports failure; no harness reports failure without running', async t => {
  const { cwd } = repo(t);
  const failed = await executeRoutedTask('task', { cwd, route, pool: ['dsh', 'codex'], dispatchFn: async ({ agent }) => ({ ok: false, error: `${agent} timed out`, failureKind: 'process' }) });
  assert.equal(failed.ok, false);
  assert.equal(failed.attempts.length, 2);
  assert.equal(failed.error, 'codex timed out');
  assert.equal(failed.failureKind, 'process');
  const none = await executeRoutedTask('task', { cwd, route: { selected: null }, pool: [], dispatchFn: write });
  assert.equal(none.ok, false);
  assert.equal(none.attempts.length, 0);
});

test('a credential file is never committed, and the failure is reported', async t => {
  const { cwd, git } = repo(t);
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh'], dispatchFn: async req => { fs.writeFileSync(path.join(req.cwd, '.env'), 'K=V'); return { ok: true, response: 'done' }; } });
  assert.equal(result.ok, false);
  assert.match(result.attempts[0].error, /credentials/);
  // Nothing is committed, and the uncommitted edits are kept for recovery, never deleted (A-114).
  const kept = result.attempts[0].keptWorktree;
  assert.ok(kept && fs.existsSync(path.join(kept, '.env')));
  assert.equal(git('log', '--oneline', result.attempts[0].branch).trim().split('\n').length, 1);
  git('worktree', 'remove', '--force', kept);
});

test('the gate reads an unconfigured repository as unconfigured, and text like "initial" as a real failure', async () => {
  const { runQualityGate } = await import('../src/gate.mjs');
  assert.equal((await runQualityGate('/tmp', { runner: () => ({ status: 2, stdout: '{"ok":false,"error":"No code-quality state in this repository"}', stderr: '' }) })).status, 'unconfigured');
  assert.equal((await runQualityGate('/tmp', { runner: () => ({ status: 1, stdout: 'initial test failed', stderr: '' }) })).status, 'failed');
  assert.equal((await runQualityGate('/tmp', { runner: () => ({ status: 1, stdout: '{"ok":false}', stderr: '[code-quality] No checks at tier "fast" or below.' }) })).status, 'unconfigured');
});

test('a checkout carries the mandatory skills for the agent preflight, and they stay out of the commit', async t => {
  const { cwd, git } = repo(t);
  for (const name of ['total-recall', 'ssss']) { fs.mkdirSync(path.join(cwd, `.agent/skills/${name}`), { recursive: true }); fs.writeFileSync(path.join(cwd, `.agent/skills/${name}/SKILL.md`), name); }
  fs.writeFileSync(path.join(cwd, '.gitignore'), '.agent/\n'); git('add', '.gitignore'); git('commit', '-qm', 'Ignore generated hooks');
  git('push', 'origin', 'main');
  let seen = false;
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh'], dispatchFn: async req => { seen = fs.existsSync(path.join(req.cwd, '.agent/skills/ssss/SKILL.md')); return write(req); } });
  assert.equal(seen, true);
  assert.equal(result.ok, true, result.error);
  assert.ok(!git('show', '--name-only', '--format=', result.landing.commit).includes('SKILL.md'));
});

test('the gate configuration reaches the checkout only for the gate, not the agent', async t => {
  const { cwd, git } = repo(t);
  fs.mkdirSync(path.join(cwd, '.agent/skills/code-quality'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.agent/skills/code-quality/config.json'), '{}');
  fs.writeFileSync(path.join(cwd, '.gitignore'), '.agent/\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'Ignore generated gate files');
  git('push', 'origin', 'main');
  let duringAgent, duringGate;
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh'], gate: true,
    dispatchFn: async req => { duringAgent = fs.existsSync(path.join(req.cwd, '.agent/skills/code-quality/config.json')); return write(req); },
    gateFn: directory => { duringGate = fs.existsSync(path.join(directory, '.agent/skills/code-quality/config.json')); return { status: 'passed', passed: true, summary: 'ok' }; } });
  assert.equal(result.ok, true, result.error);
  assert.equal(duringAgent, false);
  assert.equal(duringGate, true);
});

test('a task over 4,000 characters with no goal dispatches with a goal capped at 4,000', async t => {
  const { cwd } = repo(t);
  const seen = [];
  const task = 'x'.repeat(5000);
  const result = await executeRoutedTask(task, { cwd, route, pool: ['dsh'], dispatchFn: async req => { seen.push(req); return write(req); } });
  assert.equal(result.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].goal.length, 4000);
  assert.equal(seen[0].goal, task.slice(0, 4000));
  assert.ok(seen[0].prompt.includes(task), 'the complete task stays in the prompt');
});

test('an explicit goal over 4,000 characters is still refused', async t => {
  const { cwd } = repo(t);
  let dispatches = 0;
  await assert.rejects(executeRoutedTask('task', { cwd, route, pool: ['dsh'], goal: 'g'.repeat(4001),
    dispatchFn: async req => { dispatches += 1; return write(req); } }), { message: 'goal must have 1..4000 characters.' });
  assert.equal(dispatches, 0);
});

test('an explicit valid goal is preserved for a long routed task', async t => {
  const { cwd } = repo(t);
  const goal = 'g'.repeat(4000);
  const result = await executeRoutedTask('x'.repeat(5000), { cwd, route, pool: ['dsh'], goal,
    dispatchFn: async req => { assert.equal(req.goal, goal); return { ok: true, response: 'done' }; } });
  assert.equal(result.ok, true);
});

// Routes mx78jltr..mx78jonz (2026-12-03): the reviewer returned nothing, the finished author was
// blamed, and the escalation left a second identical branch.
for (const [name, reviewFn, pattern] of [
  ['a reviewer that fails to run', async () => ({ ok: false, reviewer: 'agy', error: 'Agent returned no completed result.', failureKind: 'agent' }), /Agent returned no completed result/],
  ['a review that throws', async () => { throw new Error('No independent reviewer can take work right now'); }, /No independent reviewer/],
  ['an unreadable review', async () => ({ ok: true, review: { verdict: 'NEEDS_DISCUSSION', parsed: false, summary: 'garbled', findings: [], reviewer: 'agy' } }), /garbled/],
]) {
  test(`${name} stops the route with the finished work on one branch, and never escalates`, async t => {
    const { cwd, git } = repo(t);
    let dispatches = 0;
    const result = await execute('task', { cwd, route, pool: ['dsh', 'codex', 'agy'], reviewFn,
      dispatchFn: async req => { dispatches += 1; return { ...(await write(req)), goalCheck: { met: true, evidence: ['wrote the file'], remaining: [] } }; } });
    assert.equal(dispatches, 1, 'no other harness redoes finished work');
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, 'review-unavailable');
    assert.equal(result.needsLanding, true);
    assert.match(result.error, pattern);
    assert.equal(result.harness, 'dsh');
    assert.equal(result.goalCheck.met, true);
    assert.equal(result.attempts.length, 1);
    assert.equal(result.attempts[0].needsLanding, true);
    assert.deepEqual(result.alerts, []);
    assert.deepEqual(git('branch', '--list', 'meta-harness/*').trim().split('\n').map(line => line.trim()), [result.branch]);
    assert.equal(git('rev-parse', result.branch).trim(), result.commit);
    assert.equal(git('show', `${result.branch}:dsh.txt`), 'x');
    assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
  });
}

test('a blocking review finding still escalates to another harness', async t => {
  const { cwd } = repo(t);
  const reviews = [{ ok: true, review: { verdict: 'REQUEST_CHANGES', parsed: true, findings: [{ severity: 'critical', issue: 'drops the lock' }] } },
    { ok: true, review: { verdict: 'APPROVE', parsed: true, findings: [] } }];
  const seen = [];
  const result = await execute('task', { cwd, route, routeFn: chooseRemaining, pool: ['dsh', 'codex'], reviewFn: async () => reviews.shift(),
    dispatchFn: async req => { seen.push(req); return write(req); } });
  assert.equal(seen.length, 2);
  assert.ok(seen[1].prompt.includes('drops the lock'));
  assert.equal(result.ok, true);
  assert.equal(result.attempts[0].failureKind, 'review');
});

test('a usage limit on one harness moves the route to another, and the route holds only when none remains', async t => {
  const { cwd } = repo(t);
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  const limit = { ok: false, failureKind: 'quota', error: 'Session limit.', resetsAt };
  const launched = [];
  const options = { cwd, retryId: 'held-job', progressDir: false, pool: ['claude', 'codex'], excludeHarnesses: [], policy: { enabled: false } };
  const done = await executeRoutedTask('task', { ...options, dispatchFn: async request => {
    launched.push(request.agent);
    assert.equal(request.queueIfExhausted, false, 'an attempt must not queue a competing replay');
    return request.agent === 'claude' ? limit : write(request);
  } });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual(launched, ['claude', 'codex']);
  assert.deepEqual(done.attempts.map(attempt => attempt.failureKind), ['quota', undefined]);

  const before = await listIncludedJobs();
  const held = await executeRoutedTask('task', { ...options, dispatchFn: async () => limit });
  assert.equal(held.ok, false);
  assert.equal(held.failureKind, 'quota');
  assert.equal(held.queued, true);
  assert.equal(held.queueId, 'held-job');
  assert.equal(held.resetsAt, resetsAt);
  assert.deepEqual(held.attempts.map(attempt => attempt.harness), ['claude', 'codex']);
  assert.deepEqual(await listIncludedJobs(), before, 'the caller owns the hold');
});

test('a verifier at its usage limit does not stop the other family from doing the work', async t => {
  const { cwd } = repo(t);
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  const launched = [];
  const result = await execute('Change one file.', {
    ...decisionFixture(['codex', 'agy']), cwd, progressDir: false, retryId: 'held-job', requireIndependentVerifier: true,
    policy: { enabled: true, agy: { plan: 'google-personal' } }, modelValidator: () => ({ ok: true, source: 'catalog' }), recordReceipt: async () => {},
    admit: async agent => agent === 'agy'
      ? { ok: false, failureKind: 'quota', error: 'This harness is waiting for included usage.', resetsAt }
      : { ok: true, plan: 'pro' },
    dispatchFn: async request => { launched.push(request.agent); return { ...await write(request), model: request.model }; },
    reviewFn: async () => ({ ok: false, failureKind: 'quota', error: 'The independent reviewer is waiting for included usage.', resetsAt }),
  });
  assert.deepEqual(launched, ['codex'], JSON.stringify(result).slice(0, 1500));
  assert.equal(result.failureKind, 'review-unavailable', JSON.stringify(result));
  assert.equal(result.needsLanding, true);
  assert.equal(result.resetsAt, resetsAt);
  assert.equal(result.harness, 'codex');
  assert.match(result.branch, /^meta-harness\//);
  assert.ok(result.commit && result.baseCommit);
});


test('quota fallback refused before launch retains the earlier saved session and branch', async t => {
  const { cwd, git } = repo(t);
  const result = await executeRoutedTask('task', { cwd, route, pool: ['dsh', 'codex'], retryId: 'original-hold',
    dispatchFn: async ({ agent, cwd }) => {
      if (agent === 'dsh') {
        fs.writeFileSync(path.join(cwd, 'work.txt'), 'retained');
        return { ok: false, failureKind: 'goal', error: 'verification pending', sessionId: 'saved-session' };
      }
      assert.equal(fs.readFileSync(path.join(cwd, 'work.txt'), 'utf8'), 'retained');
      return { ok: false, failureKind: 'quota', error: 'quota', launchPrevented: true };
    },
  });
  const [saved, fallback] = result.attempts;
  assert.equal(fallback.branch, null);
  assert.equal(result.queueId, 'original-hold');
  assert.equal(result.branch, saved.branch);
  assert.equal(result.sessionId, saved.sessionId);
  assert.equal(result.progressFile, saved.progressFile);
  assert.equal(git('show', `${result.commit}:work.txt`), 'retained');
});
