import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { enforceIncludedUsage } from '../src/included-usage.mjs';
import { startJob } from '../src/jobs.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';
import { configDir } from '../src/paths.mjs';
import { requestRoutingSelection } from '../src/routing-decision.mjs';
import { safeDecisionPlanningReplay } from '../src/decision-auth-recovery.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { cancelIncludedJob, eligibleRetries, finishOrchestrationJob, holdHostDrain, holdHostRetry,
  recoverDecisionAuthParents, retryIncludedJob } from '../src/usage-queue.mjs';

const run = promisify(execFile);
const workspace = process.cwd();
const message = 'The configured Decision selection request failed (auth_unavailable).';
const auth = { code: 'auth_store_locked', stage: 'store_unlock', providerAttempted: false };
const controls = { gate: true, gateOptions: { tier: 'full' }, approvalPolicy: 'deny', maxTokens: 900 };
const finish = Date.now() - 6 * 60_000;

function parent(id, changes = {}) {
  return {
    id, workspace, task: 'Original task', role: 'Orchestrator', status: 'waiting', needsReview: true,
    attempts: 0, queuedAt: new Date(finish).toISOString(), finishedAt: new Date(finish).toISOString(),
    reason: 'decision', lastError: message, subtasks: [],
    replay: { kind: 'orchestrate', checkpoint: { phase: 'planning' }, controls },
    ...changes,
  };
}

function writeRows(rows) {
  new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness').write(rows);
}

function readRows() {
  return new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness').read([]);
}

function legacyReceipt(job, fields = {}) {
  const handle = startJob('orchestrate', { id: job.id, cwd: workspace });
  handle.finish({
    job: job.id, ok: false, failureKind: 'decision', error: message, selected: null,
    stateHash: 'f'.repeat(64), candidates: [{ harness: 'codex', model: 'fixture' }],
    ...fields,
  });
}

test('typed routing failures publish only fixed pre-provider evidence', async () => {
  const state = { harnesses: [{ harness: 'codex', eligibleModels: [{ id: 'fixture' }] }] };
  for (const diagnostic of [auth, { code: 'credential_missing', stage: 'credential_lookup', providerAttempted: false }]) {
    const result = await requestRoutingSelection(state, { requestDecision: async () => {
      throw Object.assign(new Error('never emit this native message'), {
        code: diagnostic.code, diagnostic: { ...diagnostic, private: 'never emit this field' },
      });
    } });
    assert.deepEqual(result.decisionAuth, diagnostic);
    assert.equal(result.launchPrevented, true);
    assert.doesNotMatch(JSON.stringify(result), /never emit/);
  }
  const invalid = await requestRoutingSelection(state, { requestDecision: async () => {
    throw Object.assign(new Error('private'), { code: auth.code, diagnostic: { ...auth, stage: 'private path' } });
  } });
  assert.equal(invalid.decisionAuth, undefined);
  assert.equal(invalid.launchPrevented, undefined);
});

test('safe planning replay accepts only a verified original selection outage with no planner effects', () => {
  const job = parent('existing-outage', { attempts: 1, lastError: 'The configured Decision selection request failed (profile_unavailable).' });
  const terminal = { job: job.id, ok: false, selected: null, failureKind: 'decision', error: job.lastError,
    stateHash: 'e'.repeat(64), candidates: [{ harness: 'codex', model: 'exact' }] };
  const read = id => id === job.id ? { result: terminal } : null;
  assert.equal(safeDecisionPlanningReplay(job, read), true);
  assert.equal(safeDecisionPlanningReplay({ ...job, status: 'cancelled' }, read), false);
  assert.equal(safeDecisionPlanningReplay({ ...job, replay: { ...job.replay, checkpoint: {
    phase: 'planning', plannerLaunched: true,
  } } }, read), false);
  assert.equal(safeDecisionPlanningReplay(job, () => ({ result: { ...terminal, error: 'different result' } })), false);
});

test('destination admission can hold an automatically recoverable legacy planner', async () => {
  const ready = parent('capacity-held-legacy-planner');
  const unsafe = parent('capacity-refused-legacy-planner');
  legacyReceipt(ready);
  writeRows([ready, unsafe]);
  const capacity = { verdict: 'hold', reasons: ['load-per-core-limit'] };
  assert.ok((await eligibleRetries()).includes(ready.id));
  assert.equal((await holdHostRetry(ready.id, capacity)).queued, true);
  await assert.rejects(holdHostRetry(unsafe.id, capacity), /replayable waiting job/);
  await holdHostDrain([ready.id, unsafe.id], capacity);
  assert.deepEqual(readRows().find(job => job.id === ready.id).hostCapacity, capacity);
  assert.equal(readRows().find(job => job.id === unsafe.id).hostCapacity, undefined);
});

test('preview and concurrent rearm preserve the original request, enforce approval and allow one claim', async () => {
  const ready = parent('auth-ready');
  const cancelled = parent('auth-cancelled', { status: 'cancelled', replay: null });
  const missing = parent('auth-missing', { decisionAuth: { ...auth, code: 'credential_missing', stage: 'credential_lookup' } });
  const changed = parent('auth-changed');
  const modified = parent('auth-modified');
  for (const job of [ready, changed, modified]) legacyReceipt(job);
  writeRows([ready, cancelled, missing, changed, modified]);
  const baseline = readRows();
  const full = await recoverDecisionAuthParents();
  assert.deepEqual(readRows(), baseline);
  assert.equal(full.counts.eligible, 3);
  assert.equal(full.rows.find(row => row.id === cancelled.id).detail, 'parent-cancelled');
  assert.equal(full.rows.find(row => row.id === missing.id).detail, 'different-auth-failure');

  const stale = await recoverDecisionAuthParents({ ids: [changed.id] });
  await cancelIncludedJob(changed.id);
  const refused = await recoverDecisionAuthParents({ ids: [changed.id], fingerprint: stale.fingerprint, apply: true });
  assert.equal(refused.ok, false);
  assert.deepEqual(refused.armed, []);

  const ids = [ready.id];
  const { fingerprint } = await recoverDecisionAuthParents({ ids });
  const operation = { ids, fingerprint, apply: true };
  const script = `import { recoverDecisionAuthParents } from './src/usage-queue.mjs';
    console.log(JSON.stringify(await recoverDecisionAuthParents(${JSON.stringify(operation)})));`;
  const [first, second] = await Promise.all([1, 2].map(() => run(process.execPath, ['--input-type=module', '-e', script])));
  const replies = [first, second].map(({ stdout }) => JSON.parse(stdout));
  assert.deepEqual(replies.flatMap(reply => reply.armed), ids);
  assert.deepEqual(replies.flatMap(reply => reply.alreadyArmed), ids);
  assert.deepEqual((await recoverDecisionAuthParents(operation)).alreadyArmed, ids);
  const armed = readRows().find(job => job.id === ready.id);
  assert.deepEqual(armed.replay, ready.replay);
  assert.equal(armed.task, ready.task);
  assert.equal(armed.attempts, 0);
  // Orchestrations are isolated, so the other safe planning parent in this workspace is eligible too.
  assert.deepEqual(await eligibleRetries(), [ready.id, modified.id]);

  await enforceIncludedUsage();
  const attempts = await Promise.allSettled([1, 2].map(() => retryIncludedJob(ready.id, {
    orchestrate: async (task, options) => {
      assert.equal(task, ready.task);
      assert.equal(options.orchestrationId, ready.id);
      assert.deepEqual(options.checkpoint, ready.replay.checkpoint);
      assert.equal(options.maxTokens, controls.maxTokens);
      assert.deepEqual(options.gateOptions, controls.gateOptions);
      assert.equal(options.approvalPolicy, controls.approvalPolicy);
      await finishOrchestrationJob(ready.id, { ok: true });
      return { ok: true };
    },
  })));
  assert.deepEqual(attempts.map(attempt => attempt.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(readRows().find(job => job.id === ready.id).attempts, 1);

  const nextIds = [modified.id];
  const nextPreview = await recoverDecisionAuthParents({ ids: nextIds });
  const nextOperation = { ids: nextIds, fingerprint: nextPreview.fingerprint, apply: true };
  assert.deepEqual((await recoverDecisionAuthParents(nextOperation)).armed, nextIds);
  writeRows(readRows().map(job => job.id === modified.id ? { ...job, task: 'Changed after approval' } : job));
  assert.equal((await recoverDecisionAuthParents(nextOperation)).ok, false);
  await assert.rejects(retryIncludedJob(modified.id, { orchestrate: () => assert.fail('changed parent was launched') }),
    /armed Decision Auth parent changed/);
  assert.equal(readRows().find(job => job.id === modified.id).attempts, 0);
});

test('a stable saved plan resumes only the refused subtask and keeps completed work and controls', async () => {
  const subtasks = [
    { id: 'first', title: 'Complete', cwd: workspace, task: 'Already complete', dependsOn: [] },
    { id: 'second', title: 'Retry', cwd: workspace, task: 'Retry original step', dependsOn: ['first'] },
    { id: 'third', title: 'Dependent', cwd: workspace, task: 'Run dependent step', dependsOn: ['second'] },
    { id: 'review', title: 'Review', cwd: workspace, task: 'Review existing branch', dependsOn: ['first'] },
  ];
  const complete = { id: 'first', title: 'Complete', cwd: workspace, ok: true, branch: 'meta-harness/completed', commit: 'existing' };
  const refused = { id: 'second', title: 'Retry', cwd: workspace, ok: false, branch: null, commit: null,
    failureKind: 'decision', decisionAuth: auth, launchPrevented: true, recoverable: false };
  const skipped = { id: 'third', title: 'Dependent', cwd: workspace, ok: false, skipped: true };
  const pendingLanding = { branch: 'meta-harness/pending-review', baseCommit: 'base', commit: 'preserved', author: 'codex' };
  const review = { id: 'review', title: 'Review', cwd: workspace, ok: false, recoverable: true, pendingLanding,
    branch: pendingLanding.branch, commit: pendingLanding.commit, failureKind: 'review-unavailable' };
  const checkpoint = {
    phase: 'executing', inFlight: [], plannerReceipt: { harness: 'codex', model: 'fixture' },
    plan: { title: 'Previously saved plan', subtasks }, outcomes: [complete, review, refused, skipped],
  };
  const { maxTokens: _, ...retainedControls } = controls;
  const ready = parent('auth-partial', { decisionAuth: auth, subtasks: [complete, refused, review, skipped],
    replay: { kind: 'orchestrate', checkpoint, controls: retainedControls } });
  const inFlight = { ...ready, id: 'auth-inflight', replay: { ...ready.replay, checkpoint: { ...checkpoint, inFlight: ['second'] } } };
  const capped = { ...ready, id: 'auth-capped', replay: { ...ready.replay, controls } };
  const mismatch = { ...ready, id: 'auth-mismatch', subtasks: [complete, skipped] };
  const branchConflict = { ...refused, branch: 'meta-harness/unverified' };
  const retained = { ...ready, id: 'auth-retained', subtasks: [complete, branchConflict, review, skipped],
    replay: { ...ready.replay, checkpoint: { ...checkpoint, outcomes: [complete, branchConflict, review, skipped] } } };
  writeRows([ready, inFlight, capped, mismatch, retained]);
  const preview = await recoverDecisionAuthParents();
  assert.deepEqual(preview.rows.find(row => row.id === ready.id).evidence.existingWork, ['first', 'review']);
  assert.deepEqual(preview.rows.find(row => row.id === inFlight.id).inFlight, ['second']);
  assert.equal(preview.rows.find(row => row.id === capped.id).detail, 'remaining-explicit-cap-unproven');
  assert.equal(preview.rows.find(row => row.id === mismatch.id).detail, 'checkpoint-and-recorded-outcomes-disagree');
  assert.deepEqual(preview.rows.find(row => row.id === retained.id).subtaskIds, ['second']);
  assert.equal(preview.counts.eligible, 1);

  const ids = [ready.id];
  const { fingerprint } = await recoverDecisionAuthParents({ ids });
  assert.deepEqual((await recoverDecisionAuthParents({ ids, fingerprint, apply: true })).armed, ids);
  assert.deepEqual(readRows().find(job => job.id === ready.id).replay, ready.replay);
  await enforceIncludedUsage();
  const routes = [];
  const result = await retryIncludedJob(ready.id, {
    orchestrate: (goal, options) => orchestrateGoal(goal, {
      ...options,
      routeFn: async (task, route) => {
        routes.push(task);
        assert.equal(route.retryId, ready.id);
        assert.equal(Object.hasOwn(route, 'approvalPolicy'), false);
        return { ok: true };
      },
      closeFn: async ({ branch, commit }) => {
        routes.push('closeout');
        assert.equal(branch, pendingLanding.branch);
        assert.equal(commit, pendingLanding.commit);
        return { ok: true };
      },
    }),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.subtasks[0], complete);
  assert.deepEqual(routes.map(task => task.split('\n')[0]).sort(), ['Retry original step', 'Run dependent step', 'closeout']);
  assert.match(routes.find(task => task.startsWith('Retry original step')), /"commit":"existing"/);
  assert.equal(readRows().find(job => job.id === ready.id).status, 'completed');
});
