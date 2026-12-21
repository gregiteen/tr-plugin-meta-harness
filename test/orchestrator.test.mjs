import { test } from 'node:test';
import { decisionFixture } from './decision-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitAt } from './git-remote-fixture.mjs';
import {
  parseOrchestrationPlan,
  buildExecutionWaves,
  buildPlannerPrompt,
  mapWithConcurrency,
  recoverSubtask,
  landReviewedBranch,
  orchestrateGoal,
} from '../src/orchestrator.mjs';
import { activeSessions, recentJobs } from '../src/jobs.mjs';
import { allowSameFamilyReview, cancelIncludedJob, eligibleRetries, nextPipelineRetry, orchestrationJob, recordDrainLaunchFailure, retryIncludedJob } from '../src/usage-queue.mjs';
import { enforceIncludedUsage } from '../src/included-usage.mjs';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { getThread } from '../src/threads.mjs';
import { runJobAction, submitLessonOrchestration } from '../src/jobs-service.mjs';

test('an already queued Lesson goal resumes its attempt and a Decision audit outage retries before dispatch', async () => {
  const cwd = fs.realpathSync(process.cwd());
  for (const failureKind of ['goal', 'decision']) {
    const id = `request-${(failureKind === 'goal' ? 'a1' : 'a2').repeat(16)}`;
    const progressFile = '/fixture/lesson.events.jsonl';
    const branch = 'meta-harness/lesson-branch';
    const sessionId = 'lesson-native-session';
    let calls = 0;
    const options = {
      cwd, execute: true, orchestrationId: id, lesson: { fingerprint: 'ab'.repeat(32) },
      notify: false,
      routeFn: async (_task, routeOptions) => {
        assert.equal(routeOptions.lesson, true);
        if (++calls > 1) return { ok: true, structured: { status: 'no-op' } };
        if (failureKind === 'goal') return {
          ok: false, failureKind, error: 'The goal is still open.', branch, progressFile, sessionId,
        };
        return {
          ok: false, failureKind, error: 'Decision was unavailable.', launchPrevented: true,
          decisionAuth: { code: 'auth_audit_unavailable', stage: 'credential_audit', providerAttempted: false },
        };
      },
      resumeFn: async (target, message, resumeOptions) => {
        assert.equal(target, id);
        assert.equal(resumeOptions.recordedAttempt.sessionId, sessionId);
        assert.equal(resumeOptions.lesson, true);
        assert.match(message, /Verify any prior effects/);
        return { ok: true, structured: { status: 'completed' } };
      },
    };
    const first = await orchestrateGoal('Verify the Lesson objective', options);
    assert.equal(first.held, true);
    assert.equal(first.needsReview, false);
    assert.equal((await runJobAction('get', { id })).state, 'queued');
    if (failureKind === 'decision') {
      const store = new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
      store.write(store.read([]).map(job => job.id === id ? { ...job, needsReview: true } : job));
      assert.ok((await eligibleRetries(Date.now() + 360_000)).includes(id));
      assert.equal((await orchestrationJob(id)).needsReview, false);
    }
    const final = await retryIncludedJob(id, {
      orchestrate: (task, retryOptions) => orchestrateGoal(task, { ...options, ...retryOptions }),
    });
    assert.equal(final.ok, true);
    assert.equal(calls, failureKind === 'goal' ? 1 : 2);
    assert.equal((await orchestrationJob(id)).status, 'completed');
  }
});

test('lesson submission preserves one owner key and rejects a different request under that key', async t => {
  const key = 'cf'.repeat(16);
  const id = `request-${key}`;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-lesson-owner-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  gitAt(cwd, 'init', '-q');
  const request = {
    key, cwd, goal: 'Verify the documented command gap.', commandName: 'workspace-summary',
    includedPlanOnly: true, autoLand: false, permissions: { read: true, write: true }, approvalPolicy: 'operator',
  };
  let saved;
  let launches = 0;
  const dependencies = {
    lookup: async () => saved,
    launch: async (args, { key: reservedKey, input }) => {
      launches++;
      assert.equal(reservedKey, key);
      assert.equal(args(id)[1], id);
      const payload = JSON.parse(input);
      assert.equal(payload.goal, request.goal);
      saved = { workspace: payload.cwd, lesson: payload.lesson };
      return { ok: true, job: id };
    },
  };
  assert.deepEqual(await submitLessonOrchestration(request, dependencies), { ok: true, job: id });
  assert.deepEqual(await submitLessonOrchestration(request, dependencies), { ok: true, job: id, reused: true });
  await assert.rejects(submitLessonOrchestration({ ...request, goal: 'A different goal' }, dependencies), { status: 409 });
  await assert.rejects(submitLessonOrchestration({ ...request, autoLand: true }, dependencies), { status: 403 });
  assert.equal(launches, 1);
});

test('lesson orchestration scopes the routed task and retains its outcome in the durable job receipt', async () => {
  const id = `request-${'87'.repeat(16)}`;
  const cwd = fs.realpathSync(process.cwd());
  const outcome = { status: 'registered', name: 'workspace-summary', version: 2, helpExitCode: 0, testExitCode: 0 };
  const result = await orchestrateGoal('Verify the documented command gap.', {
    cwd, execute: true, orchestrationId: id, lesson: { commandName: outcome.name, fingerprint: 'ab'.repeat(32) },
    approvalPolicy: 'operator',
    routeFn: async (task, options) => {
      assert.match(task, /Verify the documented command gap/);
      assert.equal(options.cwd, cwd);
      assert.equal(Object.hasOwn(options, 'approvalPolicy'), false);
      assert.equal(options.autoLand, false);
      assert.equal(options.includedPlanOnly, true);
      return { ok: true, structured: outcome };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.lessonOutcome, outcome);
  const receipt = await runJobAction('get', { id });
  assert.equal(receipt.operation, 'orchestrate');
  assert.equal(receipt.state, 'finished');
  assert.deepEqual(receipt.result.lessonOutcome, outcome);
});

test('a lesson command without a valid disposition or retained attempt fails without needing review', async () => {
  const id = `request-${'29'.repeat(16)}`;
  const result = await orchestrateGoal('Verify the documented command gap.', {
    cwd: process.cwd(), execute: true, orchestrationId: id,
    lesson: { commandName: 'workspace-summary', fingerprint: 'ef'.repeat(32) },
    routeFn: async () => ({ ok: true, structured: {
      status: 'registered', name: 'workspace-summary', version: 2, helpExitCode: 0, testExitCode: 1,
    } }),
  });
  assert.equal(result.ok, false);
  const receipt = await runJobAction('get', { id });
  assert.equal(receipt.state, 'failed');
  assert.equal(receipt.result.failureKind, 'command-unverified');
  assert.equal((await orchestrationJob(id)).needsReview, false);
  assert.equal((await eligibleRetries(Date.now() + 10 * 60_000)).includes(id), false);
});

test('a held lesson orchestration rechecks admission before the prior provider reset', async t => {
  const id = `request-${'4d'.repeat(16)}`;
  // The held row is real queue state; leaving it would put a lesson job ahead of every later test's retry.
  t.after(() => cancelIncludedJob(id).catch(() => {}));
  const reset = Date.now() + 60 * 60_000;
  const result = await orchestrateGoal('Verify the documented fix.', {
    cwd: process.cwd(), execute: true, orchestrationId: id, lesson: { fingerprint: 'ac'.repeat(32) },
    routeFn: async () => ({
      ok: false, queued: true, launchPrevented: true, failureKind: 'quota', resetsAt: new Date(reset).toISOString(),
    }),
  });
  assert.equal(result.held, true);
  const receipt = await runJobAction('get', { id });
  assert.equal(receipt.recovery.resetsAt, new Date(reset).toISOString());
  assert.equal((await eligibleRetries(reset - 1)).includes(id), true);
  assert.equal((await eligibleRetries(reset)).includes(id), true);
});

const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-orch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('parseOrchestrationPlan parses titled subtasks, filters invalid deps, and falls back on empty output', t => {
  const dir = tmp(t);
  const raw = JSON.stringify({
    title: 'Upgrade plugin Homes',
    subtasks: [
      { id: 'a', title: 'DSH: Upgrade Home console', cwd: dir, task: 'Upgrade DSH Home', dependsOn: ['missing', 'a'] },
      { id: 'b', title: 'Alerts: Add live feed', cwd: dir, task: 'Upgrade Alerts Home', dependsOn: ['a'] },
    ],
  });
  const parsed = parseOrchestrationPlan(`Here is the plan:\n\`\`\`json\n${raw}\n\`\`\``, dir, 'Upgrade Homes');
  assert.equal(parsed.parsed, true);
  assert.equal(parsed.title, 'Upgrade plugin Homes');
  assert.equal(parsed.subtasks.length, 2);
  assert.deepEqual(parsed.subtasks[0].dependsOn, []);
  assert.deepEqual(parsed.subtasks[1].dependsOn, ['a']);

  const fallback = parseOrchestrationPlan('No JSON here', dir, 'Fix login timeout');
  assert.equal(fallback.parsed, false);
  assert.equal(fallback.subtasks.length, 1);
  assert.match(fallback.subtasks[0].title, /Fix login timeout/);
});

test('buildExecutionWaves groups independent subtasks in parallel and breaks cycles safely', () => {
  const waves = buildExecutionWaves([
    { id: 'a', dependsOn: [] },
    { id: 'b', dependsOn: [] },
    { id: 'c', dependsOn: ['a', 'b'] },
  ]);
  assert.deepEqual(waves.map(w => w.map(s => s.id)), [['a', 'b'], ['c']]);

  const cyclic = buildExecutionWaves([
    { id: 'x', dependsOn: ['y'] },
    { id: 'y', dependsOn: ['x'] },
  ]);
  assert.equal(cyclic.length, 1);
  assert.deepEqual(cyclic[0].map(s => s.id), ['x', 'y']);
});

test('recoverSubtask resumes saved session first and fails over on quota without session', async () => {
  const resumedCalls = [];
  const res1 = await recoverSubtask(
    { id: 't1', title: 'DSH: Upgrade Home', cwd: '/tmp', task: 'Upgrade DSH' },
    { ok: false, job: 'job-1', sessionId: 'sess-1', failureKind: 'agent', error: 'Agent returned no completed result.', attempts: [{ harness: 'codex', sessionId: 'sess-1' }] },
    {
      readyHarnesses: ['codex', 'agy'],
      resumeFn: async (job, prompt) => { resumedCalls.push({ job, prompt }); return { ok: true, branch: 'b1' }; },
      routeFn: async () => { throw new Error('should not failover when resume works'); },
    },
  );
  assert.equal(res1.recovered, true);
  assert.equal(res1.strategy, 'resume');
  assert.equal(resumedCalls.length, 1);
  assert.equal(resumedCalls[0].job, 'job-1');

  const routed = [];
  const res2 = await recoverSubtask(
    { id: 't2', title: 'Alerts: Upgrade Home', cwd: '/tmp', task: 'Upgrade Alerts' },
    { ok: false, failureKind: 'quota', error: 'out of quota', attempts: [{ harness: 'claude' }] },
    {
      readyHarnesses: ['claude', 'codex'],
      routeFn: async (task, opts) => { routed.push({ task, excluded: opts.excludeHarnesses }); return { ok: true, branch: 'b2' }; },
    },
  );
  assert.equal(res2.recovered, true);
  assert.equal(res2.strategy, 'failover');
  assert.deepEqual(routed[0].excluded, ['claude']);

  const failoverAfterResume = [];
  const res3 = await recoverSubtask(
    { id: 't3', title: 'Plugin Manager: Audit', cwd: '/tmp', task: 'Add lifecycle audit' },
    { ok: false, job: 'job-3', sessionId: 'sess-3', branch: null, commit: null, failureKind: 'agent', error: 'Agent step failed', attempts: [{ harness: 'agy', sessionId: 'sess-3', branch: null, commit: null }] },
    {
      resumeFn: async () => ({ ok: false, failureKind: 'agent', error: 'Agent returned no completed result.' }),
      routeFn: async (task, opts) => { failoverAfterResume.push({ task, excluded: opts.excludeHarnesses }); return { ok: true, harness: 'codex', branch: 'b3' }; },
    },
  );
  assert.equal(res3.recovered, true);
  assert.equal(res3.strategy, 'failover');
  assert.equal(res3.harness, 'codex');
  assert.deepEqual(failoverAfterResume[0].excluded, ['agy']);
});

test('landReviewedBranch refuses dirty checkouts and blocking reviews, and merges clean branches', () => {
  const dirty = landReviewedBranch('/repo', 'meta-harness/b1', {
    checkRepo: () => true,
    checkDirty: () => true,
  });
  assert.equal(dirty.landed, false);
  assert.match(dirty.reason, /uncommitted changes/);

  const blocked = landReviewedBranch('/repo', 'meta-harness/b1', {
    checkRepo: () => true,
    checkDirty: () => false,
    review: { verdict: 'BLOCK', findings: [{ severity: 'high', message: 'bug' }] },
  });
  assert.equal(blocked.landed, false);
  assert.match(blocked.reason, /blocking findings/);

  const gitCalls = [];
  const clean = landReviewedBranch('/repo', 'meta-harness/b1', {
    checkRepo: () => true,
    checkDirty: () => false,
    execGit: (_cwd, args) => { gitCalls.push(args); return ''; },
    getHead: () => 'abc1234',
  });
  assert.equal(clean.landed, true);
  assert.equal(clean.commit, 'abc1234');
  assert.deepEqual(gitCalls[0], ['merge', '--no-ff', '--no-edit', 'meta-harness/b1']);
});

test('orchestrateGoal decomposes, executes waves in parallel, and recovers failed subtasks', async t => {
  const dir = tmp(t);
  const executed = [];
  const out = await orchestrateGoal('Upgrade two plugins in parallel', {
    cwd: dir,
    execute: true,
    notify: false,
    ...decisionFixture(['codex', 'agy']),
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async request => {
      assert.equal(request.agent, 'codex');
      assert.equal(request.ephemeral, true);
      assert.equal(request.contextTask, 'Upgrade two plugins in parallel');
      return {
        ok: true,
        response: JSON.stringify({
          title: 'Upgrade DSH and Alerts Homes',
          subtasks: [
            { id: 't1', title: 'DSH: Upgrade Home', cwd: dir, task: 'Upgrade DSH', dependsOn: [] },
            { id: 't2', title: 'Alerts: Upgrade Home', cwd: dir, task: 'Upgrade Alerts', dependsOn: [] },
          ],
        }),
      };
    },
    routeFn: async (task, opts) => {
      executed.push({ task, excluded: opts.excludeHarnesses || [] });
      if (task === 'Upgrade Alerts' && !opts.excludeHarnesses?.length) {
        return { ok: false, failureKind: 'quota', error: 'quota hit', attempts: [{ harness: 'codex' }] };
      }
      return { ok: true, branch: `meta-harness/${task.toLowerCase().replace(/\s+/g, '-')}`, commit: 'deadbeef' };
    },
  });

  assert.equal(out.ok, true);
  assert.equal(out.title, 'Upgrade DSH and Alerts Homes');
  assert.equal(out.subtasks.length, 2);
  assert.equal(out.subtasks[0].ok, true);
  assert.equal(out.subtasks[1].ok, true);
  assert.equal(out.subtasks[1].recovery.strategy, 'failover');
  assert.equal(executed.length, 3);
  assert.equal(out.plannerReceipt.model, 'codex-fixture-model');
});

test('the same orchestration job recovers from a planner timeout and a worker quota hold', async t => {
  const cwd = tmp(t);
  const id = 'recover-orchestration';
  const goal = 'Publish three verified changes';
  const work = [];
  let plans = 0;
  const reset = Date.now() + 2 * 60 * 60_000;
  const fixtures = {
    ...decisionFixture(['codex']),
    policy: { enabled: false },
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    notify: false,
    dispatchFn: async request => {
      assert.match(request.goal, /^Return a valid task plan/);
      assert.match(request.prompt, /Publish three verified changes/);
      plans++;
      if (plans === 1) return { ok: false, failureKind: 'process', error: 'Session timeout.' };
      assert.equal(plans, 2, 'a saved plan must survive worker retry');
      return { ok: true, response: JSON.stringify({ subtasks: [
        { id: 'a', task: 'First change' },
        { id: 'b', task: 'Second change', dependsOn: ['a'] },
        { id: 'c', task: 'Third change', dependsOn: ['b'] },
      ] }) };
    },
    routeFn: async (task, options) => {
      assert.equal(options.retryId, id);
      work.push(task);
      if (task === 'Second change') return { ok: false, failureKind: 'quota', error: 'Session limit.',
        resetsAt: new Date(reset).toISOString(), attempts: [{ branch: 'meta-harness/saved', sessionId: 'saved-session',
          progressFile: '/fixture/saved.events.jsonl' }], baseCommit: 'original-base' };
      return { ok: true };
    },
    resumeFn: async (target, _message, { recordedAttempt }) => {
      assert.equal(target, id);
      assert.equal(recordedAttempt.sessionId, 'saved-session');
      assert.equal(recordedAttempt.baseCommit, 'original-base');
      work.push('Resumed second change');
      return { ok: true, landing: { commit: 'verified-commit' } };
    },
  };
  await enforceIncludedUsage();
  const first = await orchestrateGoal(goal, { cwd, execute: true, orchestrationId: id, ...fixtures });
  assert.equal(first.queueId, id);
  assert.equal(first.failureKind, 'process');
  assert.equal((await orchestrationJob(id)).status, 'waiting');
  const retry = now => retryIncludedJob(id, { now, orchestrate: (task, options) => orchestrateGoal(task, { ...options, ...fixtures }) });
  const second = await retry(Date.now());
  assert.equal(second.queueId, id);
  assert.equal(second.failureKind, 'quota');
  assert.deepEqual(work, ['First change', 'Second change']);
  assert.equal(getThread(second.threadId).status, 'active', 'a recoverable hold remains an open thread');
  const afterHold = Date.parse((await orchestrationJob(id)).finishedAt) + 300_001;
  assert.equal(await nextPipelineRetry(afterHold), id);
  assert.ok(afterHold < reset, 'the retry is eligible before the old provider reset');
  const completed = await retry(afterHold);
  assert.equal(completed.ok, true);
  assert.equal(completed.job, id);
  assert.equal((await orchestrationJob(id)).status, 'completed');
  assert.equal(completed.subtasks[1].landing.commit, 'verified-commit');
  assert.deepEqual(work, ['First change', 'Second change', 'Resumed second change', 'Third change']);
});

test('a saved Claude quota checkpoint continues through Codex under the original parent', async t => {
  const cwd = tmp(t);
  const id = 'saved-claude-to-codex';
  const reset = new Date(Date.now() + 60_000).toISOString();
  const attempt = { branch: 'meta-harness/previous-claude', sessionId: 'claude-session',
    progressFile: '/fixture/previous-claude.events.jsonl' };
  const checkpoint = { branch: attempt.branch, commit: 'checkpoint-tip', baseCommit: 'original-base',
    harness: 'claude', model: 'claude-haiku-5-5' };
  const calls = [];
  const fixtures = {
    ...decisionFixture(['codex']), policy: { enabled: false }, notify: false,
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => ({ ok: true, response: JSON.stringify({ subtasks: [
      { id: 'completed', task: 'Completed step' },
      { id: 'remaining', task: 'Carry forward this work', dependsOn: ['completed'] },
    ] }) }),
    routeFn: async (task, options) => {
      calls.push([task, options.quotaCheckpoint ? 'fallback' : 'initial']);
      assert.equal(options.retryId, id);
      if (task === 'Completed step') return { ok: true };
      if (!options.quotaCheckpoint) return { ok: false, failureKind: 'quota', error: 'Claude quota', resetsAt: reset,
        attempts: [attempt], baseCommit: checkpoint.baseCommit };
      assert.deepEqual(options.quotaCheckpoint, checkpoint);
      assert.deepEqual(options.excludeHarnesses, ['claude']);
      assert.deepEqual(options.stageContext.previousAttempt, { harness: 'claude', model: checkpoint.model, failureKind: 'quota' });
      assert.equal(options.model, undefined);
      return { ok: true, harness: 'codex', branch: 'meta-harness/codex-continuation', commit: 'verified-codex-commit' };
    },
    resumeFn: async (target, _message, { recordedAttempt }) => {
      assert.equal(target, id);
      assert.equal(recordedAttempt.sessionId, attempt.sessionId);
      return { ok: false, failureKind: 'quota', error: 'Claude quota', quotaCheckpoint: checkpoint };
    },
  };
  await enforceIncludedUsage();
  const held = await orchestrateGoal('Complete the work', { cwd, execute: true, orchestrationId: id, ...fixtures });
  assert.equal(held.queueId, id);
  const result = await retryIncludedJob(id, { orchestrate: (task, options) => orchestrateGoal(task, { ...options, ...fixtures }) });
  assert.equal(result.ok, true);
  assert.equal(result.job, id);
  assert.equal(result.subtasks[1].recovery.strategy, 'quota-failover');
  assert.equal(result.subtasks[1].commit, 'verified-codex-commit');
  assert.equal((await orchestrationJob(id)).status, 'completed');
  assert.deepEqual(calls, [['Completed step', 'initial'], ['Carry forward this work', 'initial'], ['Carry forward this work', 'fallback']]);
});

test('direct objective skips planning and preserves the worker allowance and gate', async t => {
  const cwd = tmp(t);
  let calls = 0;
  const result = await orchestrateGoal('One change', {
    cwd, execute: true, direct: true, gate: true, gateOptions: { tier: 'full' }, maxTokens: 12000,
    dispatchFn: () => assert.fail('direct jobs must skip the planner'),
    routeFn: async (_task, options) => {
      calls++;
      assert.equal(options.maxTokens, 12000);
      assert.equal(options.gate, true);
      assert.equal(options.gateOptions.tier, 'full');
      return { ok: true };
    },
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(calls, 1);
});

test('planner quota failover preserves explicit caps using measured usage', async t => {
  const cwd = tmp(t);
  let plannerCalls = 0;
  const out = await orchestrateGoal('Plan and execute a bounded task', {
    cwd, execute: true, orchestrationId: 'planner-explicit-budget', maxBudgetUsd: 10, maxTokens: 1000,
    policy: { enabled: false }, notify: false, ...decisionFixture(['codex', 'claude']),
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async request => {
      plannerCalls += 1;
      if (plannerCalls === 1) {
        assert.equal(request.agent, 'codex');
        assert.equal(request.ephemeral, true);
        assert.equal(request.maxBudgetUsd, 10);
        assert.equal(request.maxTokens, 1000);
        return { ok: false, failureKind: 'quota', error: 'Session limit', resetsAt: '2026-12-04T05:00:00Z',
          usage: { costUsd: 2, inputTokens: 100, outputTokens: 50 } };
      }
      assert.equal(request.agent, 'claude');
      assert.equal(request.ephemeral, undefined);
      assert.equal(request.maxBudgetUsd, 8);
      assert.equal(request.maxTokens, 850);
      return { ok: true, response: JSON.stringify({ subtasks: [{ id: 't1', task: 'Bounded implementation' }] }),
        usage: { costUsd: 1, inputTokens: 40, outputTokens: 10 } };
    },
    routeFn: async (_task, options) => {
      assert.equal(options.maxTokens, 800, 'both planning attempts count against the objective');
      return { ok: true };
    },
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(plannerCalls, 2);
});

test('a confirmed closed sandbox keeps its original job through a quota retry', async t => {
  const cwd = tmp(t);
  const id = 'sandbox-hold-retry';
  const task = 'Summarize the notes';
  const placement = { node: 'cloudroom', sandbox: 'notes' };
  const resetsAt = new Date(Date.now() + 600_000).toISOString();
  let attempts = 0;
  const placeJob = async (brief, selectedPlacement, { jobId, quotaHolds }) => {
    assert.equal(brief, task);
    assert.equal(jobId, id);
    assert.deepEqual(selectedPlacement, placement);
    attempts += 1;
    assert.deepEqual(quotaHolds, attempts === 1 ? {} : { claude: resetsAt });
    return attempts === 1
      ? { ok: false, failureKind: 'quota', error: 'Session limit.', cleanup: 'closed', resetsAt,
        attempts: [{ harness: 'claude', failureKind: 'quota', cleanup: 'closed', resetsAt }] }
      : { ok: true, response: 'Summary.', cleanup: 'closed' };
  };
  await enforceIncludedUsage();
  const first = await orchestrateGoal(task, { cwd, execute: true, orchestrationId: id, placement, placeJob });
  assert.equal(first.held, true);
  assert.equal(first.queueId, id);
  assert.equal(first.resetsAt, resetsAt);
  const retryAt = Date.parse((await orchestrationJob(id)).finishedAt) + 300_001;
  assert.ok(retryAt < Date.parse(resetsAt));
  assert.ok((await eligibleRetries(retryAt)).includes(id));
  const final = await retryIncludedJob(id, { now: retryAt,
    orchestrate: (brief, options) => orchestrateGoal(brief, { ...options, placeJob }) });
  assert.equal(final.ok, true);
  assert.equal(final.job, id);
  assert.equal(final.response, 'Summary.');
  assert.equal(attempts, 2);
});

for (const initialFailure of ['agent', 'quota']) {
  test(`the same job checks retained effects when a saved turn returns nothing after ${initialFailure}`, async t => {
    const cwd = tmp(t);
    const id = `stalled-continuation-${initialFailure}`;
    const calls = [];
    const branch = 'meta-harness/saved-stage';
    const sessionId = 'saved-native-session';
    gitAt(cwd, 'init', '-q');
    gitAt(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'Base');
    const baseCommit = gitAt(cwd, 'rev-parse', 'HEAD').trim();
    gitAt(cwd, 'branch', branch);
    const progressFile = '/fixture/saved.events.jsonl';
    const resumedProgressFile = '/fixture/resumed.events.jsonl';
    const options = {
      cwd,
      execute: true,
      orchestrationId: id,
      ...decisionFixture(['codex']),
      policy: { enabled: false },
      modelValidator: () => ({ ok: true, source: 'catalog' }),
      notify: false,
      dispatchFn: async () => ({
        ok: true,
        response: JSON.stringify({ subtasks: [
          { id: 'a', task: 'Finish the first stage' },
          { id: 'b', task: 'Finish the saved stage', dependsOn: ['a'] },
        ] }),
      }),
      routeFn: async (task, routeOptions) => {
        if (routeOptions.quotaCheckpoint) {
          calls.push('check-retained');
          assert.match(task, /verify any prior effects/);
          assert.match(task, /resumed\.events\.jsonl/);
          assert.deepEqual(routeOptions.quotaCheckpoint, { branch, commit: baseCommit, baseCommit });
          return { ok: true };
        }
        calls.push(task);
        if (task === 'Finish the first stage') return { ok: true };
        return {
          ok: false, job: id, failureKind: initialFailure, error: 'Initial failure.',
          baseCommit, branch, attempts: [{ harness: 'agy', sessionId, branch, progressFile }],
        };
      },
      resumeFn: async (target, _message, { recordedAttempt }) => {
        assert.equal(target, id);
        assert.equal(recordedAttempt.sessionId, sessionId);
        calls.push('resume');
        return {
          ok: false, failureKind: 'agent', error: 'Agent returned no completed result.',
          progressFile: resumedProgressFile, sessionId, branch,
        };
      },
    };
    const retry = () => retryIncludedJob(id, {
      orchestrate: (task, retryOptions) => orchestrateGoal(task, { ...options, ...retryOptions }),
    });
    await enforceIncludedUsage();
    const first = await orchestrateGoal('Complete both stages', options);
    const result = initialFailure === 'quota' ? await retry() : first;

    assert.equal(result.job, id);
    assert.equal(result.failureKind, 'retained-attempt-check');
    assert.equal(result.needsReview, false);
    assert.equal(result.subtasks[0].ok, true);
    assert.match(result.subtasks[1].error, /verify its prior effects/);
    assert.deepEqual(result.subtasks[1].continuation, {
      progressFile: resumedProgressFile, sessionId, branch, workspace: cwd, baseCommit,
    });
    const queued = await orchestrationJob(id);
    assert.equal(queued.canRetry, true);
    assert.equal(await nextPipelineRetry(Date.now() + 360_000), id);
    const settled = await retry();
    assert.equal(settled.ok, true);
    assert.equal(settled.subtasks[1].recovery.strategy, 'inspect-retained-attempt');
    assert.equal((await orchestrationJob(id)).status, 'completed');
    assert.deepEqual(calls, ['Finish the first stage', 'Finish the saved stage', 'resume', 'check-retained']);
  });
}

test('the scheduler recovers a lost planner and holds uncertain writes under their original IDs', async t => {
  const now = Date.now();
  const cwd = tmp(t);
  const store = new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
  const base = { task: 'Original objective', workspace: cwd, role: 'Orchestrator', status: 'running', ownerPid: 0, attempts: 0 };
  store.write([...store.read([]),
    { ...base, id: 'lost-planner', replay: { kind: 'orchestrate', checkpoint: { phase: 'planning' } } },
    { ...base, id: 'lost-writer', replay: { kind: 'orchestrate', checkpoint: { phase: 'executing', inFlight: ['a'] } } },
  ]);
  assert.equal(await nextPipelineRetry(now), null);
  assert.equal((await orchestrationJob('lost-planner')).status, 'waiting');
  assert.equal((await orchestrationJob('lost-writer')).needsReview, true);
  assert.equal(await nextPipelineRetry(now + 300_001), 'lost-planner');
  await cancelIncludedJob('lost-planner');
  assert.equal(await nextPipelineRetry(now + 300_001), null);
});

test('recentJobs and activeSessions surface completed, failed, and resumable runs without duplicates', t => {
  const dir = tmp(t);
  // Active job
  fs.writeFileSync(path.join(dir, 'live-1.pid'), `${process.pid}\n`);
  fs.writeFileSync(path.join(dir, 'live-1.log'), `${JSON.stringify({ job: 'live-1', pid: process.pid, operation: 'route', startedAt: '2026-12-03T10:00:00Z', title: 'DSH: Live run', repo: 'tr-plugin-dsh' })}\n`);
  fs.writeFileSync(path.join(dir, 'live-1.status.json'), JSON.stringify({ pid: process.pid, state: 'running', harness: 'codex', session_id: 's1', started_at: '2026-12-03T10:00:00Z' }));
  // Completed job
  fs.writeFileSync(path.join(dir, 'done-1.log'), [
    JSON.stringify({ job: 'done-1', pid: 99, operation: 'route', startedAt: '2026-12-03T09:00:00Z', title: 'Alerts: Upgrade Home', repo: 'tr-plugin-operator-alerts' }),
    JSON.stringify({ ok: true, attempts: [{ harness: 'codex', branch: 'meta-harness/b1', commit: '111aaa' }] }),
  ].join('\n') + '\n');
  // Failed resumable job
  fs.writeFileSync(path.join(dir, 'fail-1.log'), [
    JSON.stringify({ job: 'fail-1', pid: 98, operation: 'route', startedAt: '2026-12-03T09:30:00Z', title: 'OpenClaw: Update docs', repo: 'tr-plugin-openclaw' }),
    JSON.stringify({ ok: false, error: 'Agent returned no completed result.', attempts: [{ harness: 'codex', sessionId: 'sess-9' }] }),
  ].join('\n') + '\n');

  const res = activeSessions({ directory: dir, isAlive: () => true });
  assert.equal(res.sessions.length, 1);
  assert.equal(res.recent.length, 2);
  assert.ok(res.recent.every(r => r.job !== 'live-1'));
  const failed = res.recent.find(r => r.job === 'fail-1');
  const done = res.recent.find(r => r.job === 'done-1');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.canResume, true);
  assert.equal(done.status, 'completed');
  assert.equal(done.canResume, false);
  assert.equal(recentJobs({ directory: dir, limit: 1 }).length, 1);
});

test('finished work whose reviewer is at its usage limit is held, then only reviewed and landed', async t => {
  const cwd = tmp(t);
  const id = 'held-for-review';
  const resetsAt = new Date(Date.now() - 1000).toISOString();
  const review = { ok: false, failureKind: 'quota', resetsAt };
  const gate = { passed: true, tier: 'full' };
  const goalCheck = { met: true, evidence: ['Finished and gated'] };
  let runs = 0, closeouts = 0;
  const fixtures = {
    ...decisionFixture(['codex']), policy: { enabled: false }, modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => ({ ok: true, response: JSON.stringify({ subtasks: [{ id: 'a', task: 'Only change' }] }) }),
    routeFn: async () => {
      runs += 1;
      return { ok: false, failureKind: 'review-unavailable', needsLanding: true, resetsAt,
        review, gate, goalCheck,
        error: 'The independent reviewer is waiting for included usage.',
        branch: 'meta-harness/finished', commit: 'c'.repeat(40), baseCommit: 'b'.repeat(40), harness: 'codex', attempts: [] };
    },
    closeFn: async request => {
      closeouts += 1;
      assert.equal(request.retryId, id, 'saved pending landing retains its original parent queue owner');
      assert.deepEqual([request.branch, request.commit, request.baseCommit, request.author],
        ['meta-harness/finished', 'c'.repeat(40), 'b'.repeat(40), 'codex']);
      assert.deepEqual(request.evidence, { gate, goalCheck });
      if (closeouts === 1) return { ok: false, failureKind: 'review-unavailable', needsLanding: true, resetsAt, review };
      return { ok: true, landing: { commit: 'landed-commit', verified: true } };
    },
  };
  await enforceIncludedUsage();
  const first = await orchestrateGoal('Land one change', { cwd, execute: true, orchestrationId: id, ...fixtures });
  assert.equal(first.ok, false);
  assert.equal(first.held, true, JSON.stringify(first));
  assert.equal(first.status, 'held');
  assert.equal(first.needsReview, false);
  assert.match(first.message, /Held, not failed/);
  assert.equal(first.subtasks[0].pendingLanding.attempts, 0);
  const later = Date.parse((await orchestrationJob(id)).finishedAt) + 300_001;
  assert.ok((await eligibleRetries(later)).includes(id));
  const orchestrate = (task, options) => orchestrateGoal(task, { ...options, ...fixtures });
  const stillHeld = await retryIncludedJob(id, { now: later, orchestrate });
  assert.equal(stillHeld.held, true, JSON.stringify(stillHeld));
  assert.equal(stillHeld.subtasks[0].pendingLanding.attempts, 0);
  assert.deepEqual(stillHeld.subtasks[0].gate, gate);
  assert.deepEqual(stillHeld.subtasks[0].goalCheck, goalCheck);
  const completed = await retryIncludedJob(id, { now: later, orchestrate });
  assert.equal(completed.ok, true, JSON.stringify(completed));
  assert.equal(completed.subtasks[0].landing.commit, 'landed-commit');
  assert.equal(runs, 1, 'the agent must not redo finished work');
  assert.equal(closeouts, 2);
});

test('held in-place jobs recheck live admission one per workspace; isolated orchestrations do not wait', async t => {
  const now = Date.now();
  const [one, two] = [tmp(t), tmp(t)];
  const store = new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
  const held = (id, workspace) => ({ id, task: 'Held objective', workspace, role: 'Capacity', status: 'waiting', ownerPid: null,
    attempts: 0, needsReview: false, resetsAt: new Date(now + 60 * 60_000).toISOString(), finishedAt: new Date(now - 600_000).toISOString(),
    replay: { kind: 'host-dispatch', request: { agent: 'codex', cwd: workspace, prompt: 'Held objective', permissions: { read: true, write: true } } } });
  const orchestration = (id, workspace) => ({ ...held(id, workspace), role: 'Orchestrator',
    replay: { kind: 'orchestrate', controls: {}, checkpoint: { phase: 'planning' } } });
  store.write([...store.read([]), held('hold-a', one), held('hold-b', two), held('hold-c', one),
    orchestration('iso-a', one), orchestration('iso-b', one)]);
  t.after(async () => { for (const id of ['hold-a', 'hold-b', 'hold-c', 'iso-a', 'iso-b']) await cancelIncludedJob(id).catch(() => {}); });
  const eligible = await eligibleRetries(now);
  assert.ok(eligible.includes('hold-a') && eligible.includes('hold-b'));
  assert.ok(!eligible.includes('hold-c'));
  assert.ok(eligible.includes('iso-a') && eligible.includes('iso-b'));
  await recordDrainLaunchFailure('hold-a', now);
  const next = await eligibleRetries(now);
  assert.ok(next.includes('hold-c') && next.includes('hold-b'));
  assert.ok(!next.includes('hold-a'));
});


test('missing independent verifier holds original parent for explicit approval and retains planner evidence', async () => {
  const id = 'independent-review-approval-fixture';
  const reviewConstraint = { required: true, status: 'unavailable', approval: { option: '--allow-same-family' } };
  let plannerCalls = 0, routes = 0;
  const result = await orchestrateGoal('Implement the guarded change', {
    cwd: process.cwd(), execute: true, orchestrationId: id, notify: false,
    ...decisionFixture(['codex']), policy: { enabled: false }, modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => { plannerCalls++; return { ok: true, response: JSON.stringify({ subtasks: [{ id: 'worker', task: 'Implement one change' }] }) }; },
    routeFn: async () => { routes++; return { ok: false, failureKind: 'not-ready', launchPrevented: true, error: 'Independent reviewer unavailable.', reviewConstraint }; },
  });
  assert.equal(plannerCalls, 1);
  assert.equal(routes, 1);
  assert.equal(result.needsReview, true);
  assert.match(result.error, /no worker launched/);
  assert.deepEqual(result.reviewConstraint, reviewConstraint);
  const job = await orchestrationJob(id);
  assert.equal(job.canRetry, false);
  assert.deepEqual(job.reviewConstraint, reviewConstraint);
  assert.deepEqual(job.plannerReceipt, result.plannerReceipt);
  assert.equal((await allowSameFamilyReview(id)).canRetry, true);
  await cancelIncludedJob(id);
});

test('orchestrator bounds wave concurrency to maxManagedJobs and injects system-monitor capacity into planner prompt', async () => {
  const prompt = buildPlannerPrompt('Build plugins', '/repo', [
    '- Local host: verdict=admit, loadPerCore=0.45 (limit=0.85, saturated=false), runningManagedJobs=1 (limit=2), diskFree=36.0 GiB',
    '- Mesh peer cloud.mesh.ultrachat.app: verdict=admit, loadPerCore=0.20, runningManagedJobs=0',
  ]);
  assert.match(prompt, /Host & Fleet Capacity \(system-monitor\):/);
  assert.match(prompt, /loadPerCore=0\.45 \(limit=0\.85, saturated=false\)/);
  assert.match(prompt, /cloud\.mesh\.ultrachat\.app: verdict=admit/);

  let active = 0;
  let peak = 0;
  const order = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async n => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, 15));
    active -= 1;
    return n * 10;
  });
  assert.equal(peak, 2);
  assert.deepEqual(order, [10, 20, 30, 40, 50]);

  let waveActive = 0;
  let wavePeak = 0;
  const fixture = decisionFixture(['codex']);
  const result = await orchestrateGoal('Build 4 independent plugins', {
    cwd: process.cwd(), execute: true, notify: false,
    ...fixture,
    configuration: { ...fixture.configuration, maxManagedJobs: 2, maxLoadPerCore: 0.85, minDiskFreeBytes: 5368709120 },
    policy: { enabled: false }, modelValidator: () => ({ ok: true, source: 'catalog' }),
    readCapacity: async () => ({
      ok: true, verdict: 'admit', loadPerCore: 0.3, saturated: false, runningManagedJobs: 0,
      limits: { maxLoadPerCore: 0.85, maxManagedJobs: 2 },
      disk: { workspaceFreeBytes: 40 * 1024 ** 3 },
    }),
    readFleet: async () => ({ nodes: [{ node: 'local', self: true }, { node: 'peer-a', capacity: { ok: true, verdict: 'admit', loadPerCore: 0.1, runningManagedJobs: 0 } }] }),
    dispatchFn: async req => {
      assert.match(req.prompt, /Host & Fleet Capacity \(system-monitor\):/);
      assert.match(req.prompt, /peer-a: verdict=admit/);
      return {
        ok: true,
        response: JSON.stringify({
          title: 'Build 4 plugins',
          subtasks: ['a', 'b', 'c', 'd'].map(k => ({ id: k, title: `Plugin ${k}`, task: `Build ${k}`, dependsOn: [] })),
        }),
      };
    },
    routeFn: async () => {
      waveActive += 1;
      wavePeak = Math.max(wavePeak, waveActive);
      await new Promise(r => setTimeout(r, 20));
      waveActive -= 1;
      return { ok: true, harness: 'codex' };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.subtasks.length, 4);
  assert.equal(wavePeak, 2);
});
