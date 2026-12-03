/**
 * Hybrid Orchestrator:
 * - Keeps deterministic route/dispatch as the fast zero-cost execution spine.
 * - Uses a real frontier Orchestrator agent to decompose high-level goals into titled,
 *   dependency-ordered subtasks and runs independent waves in parallel.
 * - Provides event-driven failure recovery (resume saved session first per invariants-13b086f9,
 *   then harness failover) and safe reviewed-branch landing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { dispatchWithReceipt } from './dispatch.mjs';
import { executeRoutedTask } from './cascade.mjs';
import { localExecutionNode } from './pool.mjs';
import { routeTask } from './router.mjs';
import { continueJob } from './session-jobs.mjs';
import { isGitRepo, isDirty, headCommit } from './worktree.mjs';
import { reviewBlocksPush } from './review.mjs';
import { lastJsonWith } from './json-reply.mjs';
import { summarizeTaskTitle } from './jobs.mjs';
import { createThread, appendThreadTurn, updateThread } from './threads.mjs';
import { notifyAlert } from './alerts.mjs';
import { cancellationResult } from './worker.mjs';

const PLANNER_TIMEOUT_MS = 180_000;
const MAX_SUBTASKS = 12;

function defaultExecGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function safeCwd(candidate, fallback) {
  if (typeof candidate !== 'string' || !candidate.trim()) return fallback;
  const resolved = path.resolve(fallback, candidate.trim());
  try {
    if (fs.statSync(resolved).isDirectory()) return resolved;
  } catch { /* fall back to default cwd */ }
  return fallback;
}

/** Parse the orchestrator agent's JSON decomposition into validated, titled subtasks. */
export function parseOrchestrationPlan(response, defaultCwd = process.cwd(), fallbackGoal = '') {
  const parsed = typeof response === 'string'
    ? lastJsonWith(response, 'subtasks')
    : (response && Array.isArray(response.subtasks) ? response : null);

  const fallbackTitle = summarizeTaskTitle(fallbackGoal, { repo: path.basename(defaultCwd), operation: 'orchestrate' });
  if (!parsed || !Array.isArray(parsed.subtasks) || !parsed.subtasks.length) {
    return {
      parsed: false,
      title: fallbackTitle,
      subtasks: [{
        id: 't1',
        title: fallbackTitle,
        cwd: defaultCwd,
        task: String(fallbackGoal || '').trim(),
        dependsOn: [],
      }],
    };
  }

  const seen = new Set();
  const subtasks = [];
  for (let i = 0; i < Math.min(parsed.subtasks.length, MAX_SUBTASKS); i += 1) {
    const raw = parsed.subtasks[i];
    if (!raw || typeof raw !== 'object') continue;
    const taskText = String(raw.task || raw.prompt || '').trim();
    if (!taskText) continue;
    let id = typeof raw.id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(raw.id.trim())
      ? raw.id.trim()
      : `t${i + 1}`;
    while (seen.has(id)) id = `${id}_${i + 1}`;
    seen.add(id);
    const cwd = safeCwd(raw.cwd, defaultCwd);
    const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
    const title = rawTitle
      ? summarizeTaskTitle(rawTitle, { repo: path.basename(cwd), explicit: true })
      : summarizeTaskTitle(taskText, { repo: path.basename(cwd), operation: 'task' });
    const dependsOn = Array.isArray(raw.dependsOn)
      ? raw.dependsOn.map(d => String(d).trim()).filter(Boolean)
      : [];
    subtasks.push({ id, title, cwd, task: taskText, dependsOn });
  }

  if (!subtasks.length) {
    return {
      parsed: false,
      title: fallbackTitle,
      subtasks: [{ id: 't1', title: fallbackTitle, cwd: defaultCwd, task: String(fallbackGoal || '').trim(), dependsOn: [] }],
    };
  }

  const validIds = new Set(subtasks.map(s => s.id));
  for (const s of subtasks) {
    s.dependsOn = s.dependsOn.filter(dep => validIds.has(dep) && dep !== s.id);
  }

  const planTitle = typeof parsed.title === 'string' && parsed.title.trim()
    ? summarizeTaskTitle(parsed.title.trim(), { repo: path.basename(defaultCwd), explicit: true })
    : fallbackTitle;

  return { parsed: true, title: planTitle, subtasks };
}

/** Group subtasks into topological execution waves so independent work runs in parallel. */
export function buildExecutionWaves(subtasks = []) {
  const remaining = new Map(subtasks.map(s => [s.id, s]));
  const completed = new Set();
  const waves = [];

  while (remaining.size > 0) {
    const wave = [];
    for (const subtask of remaining.values()) {
      if ((subtask.dependsOn || []).every(dep => completed.has(dep))) {
        wave.push(subtask);
      }
    }
    if (!wave.length) {
      // Break any dependency cycle deterministically by running the remaining items in one wave.
      waves.push([...remaining.values()]);
      break;
    }
    waves.push(wave);
    for (const s of wave) {
      remaining.delete(s.id);
      completed.add(s.id);
    }
  }
  return waves;
}

/**
 * Safely land a reviewed Metaharness branch onto the current checkout.
 * Refuses dirty working trees and blocking review findings; never forces or discards local work.
 */
export function landReviewedBranch(cwd, branch, { review = null, execGit = defaultExecGit, checkDirty = isDirty, checkRepo = isGitRepo, getHead = headCommit } = {}) {
  if (!branch) return { landed: false, reason: 'No branch produced by this run.' };
  if (!checkRepo(cwd)) return { landed: false, reason: 'Target directory is not a Git repository.' };
  if (review && reviewBlocksPush(review)) {
    return { landed: false, reason: 'Cross-model review reported blocking findings.' };
  }
  if (checkDirty(cwd)) {
    return { landed: false, reason: 'Target checkout has uncommitted changes; skipped auto-merge.' };
  }
  try {
    execGit(cwd, ['merge', '--no-ff', '--no-edit', branch]);
    return { landed: true, branch, commit: getHead(cwd) };
  } catch (error) {
    let conflicts = [];
    try {
      const out = execGit(cwd, ['diff', '--name-only', '--diff-filter=U']);
      conflicts = out ? out.split('\n').filter(Boolean) : [];
      execGit(cwd, ['merge', '--abort']);
    } catch { /* merge may not have started */ }
    return {
      landed: false,
      branch,
      reason: conflicts.length ? `Merge conflicts in ${conflicts.join(', ')}` : String(error?.message || error).slice(0, 200),
      ...(conflicts.length ? { conflicts } : {}),
    };
  }
}

/**
 * Event-driven failure recovery:
 * 1. If the failed job has a saved sessionId and did not hit a quota/billing refusal,
 *    resume that saved session (per invariants-13b086f9) rather than restarting from scratch.
 * 2. Otherwise ask Decision again if the failure permits a fresh attempt.
 */
export async function recoverSubtask(subtask, failedResult, {
  resumeFn = continueJob,
  routeFn = executeRoutedTask,
  routeOptions = {},
} = {}) {
  const attempts = Array.isArray(failedResult?.attempts) ? failedResult.attempts : [];
  const lastAttempt = attempts[attempts.length - 1] || {};
  const sessionId = failedResult?.sessionId || lastAttempt.sessionId || null;
  const jobId = failedResult?.job || null;
  const failureKind = failedResult?.failureKind || lastAttempt.failureKind || 'agent';
  const triedHarnesses = new Set(attempts.map(a => a.harness).filter(Boolean));
  if (failedResult?.route?.selected) triedHarnesses.add(failedResult.route.selected);

  // Strategy 1: Resume saved session when available and failure is recoverable on that harness.
  if (sessionId && jobId && !failedResult?.needsLanding && !failedResult?.queued && !['quota', 'billing-policy', 'auth', 'model', 'limit', 'decision'].includes(failureKind)) {
    try {
      const resumed = await resumeFn(
        jobId,
        `Continue from the saved session and finish "${subtask.title}". Verify all tests pass before completing.`,
        { ...(routeOptions.timeoutMs ? { deadlineMs: routeOptions.timeoutMs } : {}) },
      );
      if (resumed?.ok) {
        return { recovered: true, strategy: 'resume', result: resumed, diagnosis: `Resumed saved session for ${subtask.title}` };
      }
      return {
        recovered: false,
        strategy: 'resume',
        result: resumed,
        diagnosis: `Resume failed for ${subtask.title}: ${resumed?.error || 'no completed result'}`,
      };
    } catch (error) {
      return {
        recovered: false,
        strategy: 'resume',
        result: failedResult,
        diagnosis: `Resume threw for ${subtask.title}: ${error.message}`,
      };
    }
  }

  // A route manages its own unfinished branch and quota replay. Recovery never creates a competing branch.
  if (triedHarnesses.size && !failedResult?.branch && !failedResult?.queued && !failedResult?.needsLanding &&
      !['decision', 'limit', 'interrupted', 'billing-policy', 'security', 'not-ready', 'admission-unavailable'].includes(failureKind)) {
    try {
      const retried = await routeFn(subtask.task, {
        ...routeOptions,
        cwd: subtask.cwd,
        excludeHarnesses: [...new Set([...(routeOptions.excludeHarnesses || []), ...triedHarnesses])],
        stageContext: { ...routeOptions.stageContext, previousFailure: failedResult?.error ?? lastAttempt.error ?? null },
      });
      const harness = retried?.harness || retried?.route?.selected || null;
      return {
        recovered: retried?.ok === true, strategy: 'failover', harness, result: retried,
        diagnosis: retried?.ok ? `Recovered ${subtask.title}` : retried?.error || 'Failover returned no completed result.',
      };
    } catch (error) {
      return { recovered: false, strategy: 'failover', result: failedResult, diagnosis: `Failover failed: ${error.message}` };
    }
  }

  return {
    recovered: false,
    strategy: 'escalate',
    result: failedResult,
    diagnosis: failedResult?.error || lastAttempt.error || 'No recovery harness or saved session available.',
  };
}

function buildPlannerPrompt(goal, cwd) {
  return [
    'You are the Metaharness Orchestrator.',
    'Decompose the operator goal into the smallest clean set of independent, parallelizable subtasks.',
    `Default repository: ${cwd}`,
    'Rules:',
    '- Give every subtask a crisp human title (4-8 words, prefixed with project name if multi-repo).',
    '- Keep atomic single-repo requests as 1 subtask; split independent modules or repos into parallel subtasks.',
    '- Use dependsOn only when one subtask genuinely requires another to finish first.',
    '- Return ONLY valid JSON with keys: {"title":"...","subtasks":[{"id":"t1","title":"...","cwd":"...","task":"...","dependsOn":[]}]}',
    '',
    `Goal:\n${goal}`,
  ].join('\n');
}

/**
 * Orchestrate a high-level goal:
 * 1. Frontier Orchestrator agent decomposes goal into titled subtasks.
 * 2. When execute=true, runs dependency waves in parallel via executeRoutedTask.
 * 3. Runs event-driven recovery on failed subtasks and optional safe branch landing.
 */
export async function orchestrateGoal(goal, options = {}) {
  if (cancellationResult()) return cancellationResult();
  const started = Date.now();
  const cwd = options.cwd || process.cwd();
  const node = localExecutionNode(options);
  const timeoutMs = Math.min(options.timeoutMs || PLANNER_TIMEOUT_MS, PLANNER_TIMEOUT_MS);
  const permissions = { read: true, write: false };
  const planner = await routeTask(goal, {
    ...options, node, cwd, goal, role: 'Orchestrator', permissions, timeoutMs, model: undefined,
    agent: options.orchestrator,
  });
  if (!planner.ok) return { ...planner, mode: 'orchestrate', durationMs: Date.now() - started };

  const planResult = await dispatchWithReceipt({
    agent: planner.selected,
    ...(planner.model !== null ? { model: planner.model } : {}),
    node, cwd, contextCwd: cwd, contextTask: goal,
    prompt: buildPlannerPrompt(goal, cwd),
    permissions, timeoutMs, allowUnknownAuth: options.allowUnknownAuth === true,
  }, { node, role: 'Orchestrator', manageWrites: false, dispatchFn: options.dispatchFn, validateModel: options.modelValidator,
    usagePolicy: options.policy ? async () => options.policy : undefined, admit: options.admit,
    selection: planner, includedUsageOnly: planner.requiresIncludedUsage === true });
  if (!planResult.ok) return { ...planResult, mode: 'orchestrate', durationMs: Date.now() - started };
  const plannerReceipt = { harness: planner.selected, model: planner.model, decisionId: planner.decisionId ?? null,
    stateHash: planner.stateHash ?? null, decisionModel: planner.decisionModel ?? null,
    observedModel: planResult.model ?? null, receiptId: planResult.receiptId ?? null };

  const plan = parseOrchestrationPlan(planResult?.response || '', cwd, goal);
  const waves = buildExecutionWaves(plan.subtasks);

  if (options.execute !== true) {
    return {
      ok: true,
      mode: 'orchestrate',
      executed: false,
      orchestrator: planner.selected, plannerReceipt,
      title: plan.title,
      plannerParsed: plan.parsed,
      subtasks: plan.subtasks,
      waves: waves.map(w => w.map(s => s.id)),
      durationMs: Date.now() - started,
    };
  }

  let thread = null;
  try {
    thread = createThread({ title: plan.title, platform: 'meta-harness', branch: null });
    appendThreadTurn(thread.id, { role: 'orchestrator', agent: planner.selected, summary: `Planned ${plan.subtasks.length} subtask(s) in ${waves.length} wave(s).` });
  } catch { /* thread tracking must not block execution */ }

  const routeFn = options.routeFn || executeRoutedTask;
  const resumeFn = options.resumeFn || continueJob;
  const landFn = options.landFn || landReviewedBranch;
  const outcomes = new Map();
  const results = [];

  for (let w = 0; w < waves.length; w += 1) {
    if (cancellationResult()) break;
    const wave = waves[w];
    const waveResults = await Promise.all(wave.map(async subtask => {
      const blockedDep = (subtask.dependsOn || []).find(dep => outcomes.get(dep)?.ok !== true);
      if (blockedDep) {
        const skipped = {
          id: subtask.id,
          title: subtask.title,
          cwd: subtask.cwd,
          ok: false,
          skipped: true,
          error: `Skipped because dependency ${blockedDep} failed.`,
        };
        outcomes.set(subtask.id, skipped);
        return skipped;
      }

      const routeOpts = {
        cwd: subtask.cwd,
        node: options.node,
        gate: options.gate === true,
        gateOptions: options.gateOptions,
        model: options.model,
        timeoutMs: options.timeoutMs,
        allowUnknownAuth: options.allowUnknownAuth === true,
        availableHarnesses: options.availableHarnesses, role: 'Subtask Implementer',
        requireIndependentVerifier: options.allowSameFamily !== true,
        stageContext: { parentGoal: goal, title: subtask.title, dependencies: subtask.dependsOn },
      };

      let runResult;
      try {
        runResult = await routeFn(subtask.task, routeOpts);
      } catch (error) {
        runResult = { ok: false, error: String(error?.message || error), failureKind: 'agent', attempts: [] };
      }

      let recovery = null;
      if (!runResult?.ok && !runResult?.cancelled && !cancellationResult()) {
        recovery = await recoverSubtask(subtask, runResult, {
          resumeFn,
          routeFn,
          routeOptions: routeOpts,
        });
        if (recovery.recovered && recovery.result) {
          runResult = recovery.result;
        }
      }

      const lastAttempt = Array.isArray(runResult?.attempts) && runResult.attempts.length
        ? runResult.attempts[runResult.attempts.length - 1]
        : null;
      const branch = runResult?.branch || lastAttempt?.branch || null;
      const review = runResult?.review || lastAttempt?.review || null;
      let landing = null;
      if (runResult?.ok && options.autoMerge === true && branch) {
        landing = landFn(subtask.cwd, branch, { review });
      }

      const entry = {
        id: subtask.id,
        title: subtask.title,
        cwd: subtask.cwd,
        ok: runResult?.ok === true,
        branch,
        commit: landing?.commit || runResult?.commit || lastAttempt?.commit || null,
        ...(recovery ? { recovery: { recovered: recovery.recovered, strategy: recovery.strategy, diagnosis: recovery.diagnosis } } : {}),
        ...(landing ? { landing } : {}),
        ...(runResult?.ok ? {} : { error: runResult?.error || recovery?.diagnosis || 'Subtask failed.' }),
      };
      outcomes.set(subtask.id, entry);
      return entry;
    }));
    results.push(...waveResults);
  }

  const allOk = results.length > 0 && results.every(r => r.ok);
  const failed = results.filter(r => !r.ok);
  if (thread) {
    try {
      updateThread(thread.id, {
        status: allOk ? 'completed' : 'failed',
        summary: allOk
          ? `Completed ${results.length}/${results.length} subtasks.`
          : `${failed.length}/${results.length} subtasks failed: ${failed.map(f => `${f.title} (${f.error})`).join('; ')}`,
      });
    } catch { /* non-fatal */ }
  }

  if (failed.length && options.notify !== false) {
    try {
      await notifyAlert({
        title: `Metaharness Orchestrator: ${failed.length} subtask(s) need attention`,
        message: failed.map(f => `${f.title}: ${f.error}`).join('\n').slice(0, 600),
      });
    } catch { /* alert delivery is best-effort */ }
  }

  return {
    ok: allOk,
    mode: 'orchestrate',
    executed: true,
    orchestrator: planner.selected, plannerReceipt,
    title: plan.title,
    threadId: thread?.id || null,
    subtasks: results,
    waves: waves.map(w => w.map(s => s.id)),
    durationMs: Date.now() - started,
  };
}
