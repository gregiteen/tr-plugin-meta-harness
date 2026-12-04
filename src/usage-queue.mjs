/** SSSS-backed queue for capacity holds and orchestration recovery. */
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { configDir } from './paths.mjs';
import { destinationDispatchRequest } from './dispatch-request.mjs';
import { readIncludedPolicy } from './included-usage.mjs';
import { decisionAuthDiagnostic } from './routing-decision.mjs';
import { decisionAuthRecoveryPreview, inspectDecisionAuthParent } from './decision-auth-recovery.mjs';

async function queueStore(file = 'usage-queue.json') {
  const { PluginStateStore } = await import('./ssss-store.mjs');
  return new PluginStateStore(path.join(configDir(), file), 'meta-harness');
}

function readRows(store) {
  const jobs = store.read([]);
  if (!Array.isArray(jobs) || jobs.some(job => !job?.id || typeof job.task !== 'string' || !path.isAbsolute(job.workspace || '') ||
      !['waiting', 'running', 'completed', 'cancelled', 'failed'].includes(job.status))) {
    throw new Error('Invalid included usage queue.');
  }
  return jobs;
}

async function mutateQueue(change, file, shouldWrite = () => true) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const store = await queueStore(file);
    const jobs = readRows(store);
    const result = change(jobs);
    if (!shouldWrite(result)) return result;
    try { store.write(jobs); return result; }
    catch (error) { if (!error.message.includes('version conflict') || attempt === 7) throw error; }
  }
}

function publicJob({ replay, task, ...job }) {
  return { ...job, task: task.slice(0, 160), canRetry: Boolean(replay) && !job.needsReview };
}

export async function startOrchestrationJob(id, task, workspace, controls) {
  return mutateQueue(jobs => {
    if (jobs.some(job => job.id === id)) throw new Error('Orchestration job already exists.');
    jobs.push({ id, task, workspace, role: 'Orchestrator', status: 'running', attempts: 0,
      ownerPid: process.pid, queuedAt: new Date().toISOString(),
      replay: { kind: 'orchestrate', controls, checkpoint: { phase: 'planning' } } });
  });
}

export async function checkpointOrchestrationJob(id, checkpoint) {
  await mutateQueue(jobs => updateJob(jobs, id, job => {
    if (job.status !== 'running' || job.ownerPid !== process.pid) throw new Error('Orchestration lost its claim.');
    return { ...job, replay: { ...job.replay, checkpoint } };
  }));
}

export async function finishOrchestrationJob(id, result) {
  return mutateQueue(jobs => publicJob(updateJob(jobs, id, job => {
    if (job.status !== 'running' || job.ownerPid !== process.pid) throw new Error('Orchestration lost its claim.');
    return { ...job, ownerPid: null, status: result.cancelled ? 'cancelled' : result.ok ? 'completed' : 'waiting',
      reason: result.failureKind || null, lastError: result.error || null, resetsAt: result.resetsAt || null,
      decisionAuth: decisionAuthDiagnostic(result.decisionAuth) ||
        (result.failureKind === 'decision' ? decisionAuthDiagnostic(result.subtasks?.find(task => task.failureKind === 'decision')?.decisionAuth) : null),
      decisionStateHash: /^[a-f0-9]{64}$/.test(result.stateHash) ? result.stateHash : null,
      needsReview: !result.ok && !result.cancelled && result.recoverable !== true,
      finishedAt: new Date().toISOString(), subtasks: result.subtasks || [],
      replay: result.ok || result.cancelled ? null : job.replay };
  })));
}

export async function orchestrationJob(id) {
  const job = readRows(await queueStore()).find(row => row.id === id && row.role === 'Orchestrator');
  return job ? publicJob(job) : null;
}

export function orchestrationResult(job) {
  return { ok: job.status === 'completed', job: job.id, mode: 'orchestrate',
    ...(job.status === 'waiting' ? { queued: true, queueId: job.id, needsReview: job.needsReview } : {}),
    ...(job.status === 'cancelled' ? { cancelled: true } : {}),
    error: job.lastError || null, failureKind: job.reason || null, subtasks: job.subtasks || [],
    ...(job.decisionAuth ? { decisionAuth: job.decisionAuth } : {}) };
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

async function recoverAbandonedJobs(jobs, now) {
  const abandoned = job => job.status === 'running' && job.ownerPid != null && !processIsAlive(job.ownerPid);
  if (!jobs.some(abandoned)) return jobs;
  return mutateQueue(rows => {
    for (const job of rows.filter(abandoned)) {
      const checkpoint = job.replay?.checkpoint;
      const executionUncertain = job.replay?.kind !== 'orchestrate' ||
        (checkpoint?.phase === 'executing' && checkpoint.inFlight?.length !== 0);
      updateJob(rows, job.id, current => ({ ...current, status: 'waiting', ownerPid: null, reason: 'lost',
        needsReview: executionUncertain, finishedAt: new Date(now).toISOString(),
        lastError: executionUncertain ? 'Worker execution was interrupted. Verify the saved attempt before replay.'
          : 'The orchestration process stopped before completion.' }));
    }
    return rows;
  });
}

function retryInProgress(job) {
  return job.status === 'running' && job.ownerPid != null && (job.role !== 'Orchestrator' || job.attempts > 0);
}

export async function queueIncludedJob(request, result, { role, replay, launchPrevented = false, includedUsageOnly = false } = {}) {
  const workspace = request.contextCwd || request.cwd;
  const direct = !replay && role === 'Dispatch' && (includedUsageOnly || workspace === request.cwd);
  if (direct) replay = { kind: 'dispatch', request: destinationDispatchRequest(request),
    ...(includedUsageOnly ? { includedUsageOnly, contextCwd: workspace, contextLayer: request.contextLayer } : {}) };
  const job = {
    id: randomUUID(), status: 'waiting', agent: request.agent, workspace, role: role || 'Dispatch',
    task: String(request.contextTask || request.prompt).slice(0, direct ? 160 : 65536),
    reason: result.failureKind === 'circuit-breaker' ? 'shared-capacity' : 'included-usage-exhausted',
    resetsAt: Number.isFinite(Date.parse(result.resetsAt)) ? result.resetsAt : null,
    queuedAt: new Date().toISOString(), attempts: 0,
    needsReview: !replay || (!launchPrevented && request.permissions?.write === true),
    replay: replay || null,
  };
  return mutateQueue(jobs => {
    if (jobs.filter(item => ['waiting', 'running'].includes(item.status)).length >= 200) throw new Error('Included usage queue is full.');
    const history = jobs.filter(item => item.role !== 'Orchestrator' && !['waiting', 'running'].includes(item.status)).slice(0, -50);
    for (const item of history) jobs.splice(jobs.indexOf(item), 1);
    jobs.push(job);
    if (Buffer.byteLength(JSON.stringify(jobs)) > 4 * 1024 * 1024) throw new Error('Included usage queue exceeds its storage bound.');
    return publicJob(job);
  });
}

export async function listIncludedJobs() {
  const jobs = readRows(await queueStore());
  return jobs.map(publicJob);
}

/** Arm reviewed parents in place. The normal queue still owns eligibility, claims and dispatch. */
export async function recoverDecisionAuthParents({ ids, fingerprint, apply = false } = {}) {
  if (ids !== undefined && (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !/^[a-z0-9-]{1,120}$/.test(id)))) {
    throw new Error('Supply distinct exact parent IDs.');
  }
  if (!apply) return { ok: true, ...decisionAuthRecoveryPreview(readRows(await queueStore()), ids) };
  if (!ids?.length || !/^[a-f0-9]{64}$/.test(fingerprint || '')) {
    throw new Error('Apply requires explicit parent IDs and their preview fingerprint.');
  }
  return mutateQueue(jobs => {
    const preview = decisionAuthRecoveryPreview(jobs, ids);
    if (preview.fingerprint !== fingerprint || preview.counts.excluded !== 0) {
      return { ok: false, error: 'The selected parents changed or include exclusions. Read a new preview.', armed: [], ...preview };
    }
    const armed = [];
    for (const row of preview.rows) {
      if (row.decision !== 'eligible') continue;
      updateJob(jobs, row.id, job => ({
        ...job, needsReview: false,
        decisionAuthRecovery: { attempts: job.attempts, fingerprint: row.fingerprint, resumeAt: row.resumeAt, subtaskIds: row.subtaskIds },
      }));
      armed.push(row.id);
    }
    return { ok: true, armed, alreadyArmed: preview.rows.filter(row => row.decision === 'already-armed').map(row => row.id) };
  }, undefined, result => result.armed.length > 0);
}

/** Every held job past its reset is eligible; two retries never write in one workspace at once. */
export async function eligibleRetries(now = Date.now()) {
  const jobs = await recoverAbandonedJobs(readRows(await queueStore()), now);
  const busy = new Set(jobs.filter(retryInProgress).map(job => job.workspace));
  const eligible = [];
  for (const job of jobs) {
    if (job.status !== 'waiting' || !job.replay || job.needsReview || busy.has(job.workspace) ||
        Date.parse(job.resetsAt) > now || Date.parse(job.finishedAt) > now - 5 * 60_000) continue;
    busy.add(job.workspace);
    eligible.push(job.id);
  }
  return eligible;
}

export async function nextPipelineRetry(now = Date.now()) {
  return (await eligibleRetries(now))[0] || null;
}

/** Preserve legacy, non-replayable attempts before removing them from the waiting count. */
export async function archiveUnreplayableReasoning({ apply = false, now = Date.now() } = {}) {
  const eligible = job => job.status === 'waiting' && job.role === 'Reasoning' && job.reason === 'included-usage-exhausted'
    && job.needsReview && !job.replay && job.attempts === 0 && Date.parse(job.resetsAt) <= now;
  const candidates = readRows(await queueStore()).filter(eligible);
  if (!apply || !candidates.length) return { ok: true, eligible: candidates.length, archived: 0 };

  const ids = new Set(candidates.map(job => job.id));
  const archivedAt = new Date(now).toISOString();
  await mutateQueue(rows => {
    const archived = new Set(rows.map(job => job.id));
    rows.push(...candidates.filter(job => !archived.has(job.id)).map(job => ({ ...job, archivedAt })));
  }, 'unreplayable-reasoning.json');

  const archived = await mutateQueue(rows => {
    let count = 0;
    for (const job of rows) {
      if (!ids.has(job.id) || !eligible(job)) continue;
      Object.assign(job, { status: 'failed', needsReview: false, finishedAt: archivedAt,
        lastError: 'Legacy internal reasoning has no replay request. The original record is archived.' });
      count += 1;
    }
    return count;
  });
  return { ok: true, eligible: candidates.length, archived };
}

function updateJob(jobs, id, change) {
  const index = jobs.findIndex(job => job.id === id);
  if (index < 0) throw new Error('Included usage job was not found.');
  return jobs[index] = change(jobs[index]);
}

export async function cancelIncludedJob(id) {
  return mutateQueue(jobs => publicJob(updateJob(jobs, id, job => {
    if (job.status !== 'waiting') throw new Error('Only a waiting job can be cancelled.');
    return { ...job, status: 'cancelled', replay: null };
  })));
}

/** Claim atomically before retry, so two callers cannot start the same job. */
export async function retryIncludedJob(id, { dispatch, route, coordinate, orchestrate, now = Date.now() } = {}) {
  if (!(await readIncludedPolicy()).enabled) throw new Error('Included usage policy must be enabled to retry.');
  const claimed = await mutateQueue(jobs => updateJob(jobs, id, job => {
    if (job.status !== 'waiting') throw new Error('Only a waiting job can be retried.');
    if (job.needsReview || !job.replay) throw new Error('Review the prior attempt and resubmit this task from its original workspace.');
    if (jobs.some(row => retryInProgress(row) && row.workspace === job.workspace)) {
      throw new Error('Another retry is already running in this workspace.');
    }
    if (Date.parse(job.resetsAt) > now) throw new Error('The provider-reported reset time has not arrived.');
    const recovery = job.decisionAuthRecovery;
    if (recovery?.attempts === job.attempts) {
      const current = inspectDecisionAuthParent({ ...job, needsReview: true });
      if (current.decision !== 'eligible' || current.fingerprint !== recovery.fingerprint) {
        throw new Error('The armed Decision Auth parent changed. Review its current checkpoint before retrying.');
      }
    }
    return { ...job, status: 'running', ownerPid: process.pid, attempts: job.attempts + 1,
      startedAt: new Date(now).toISOString() };
  }));
  if (claimed.replay.kind === 'orchestrate') {
    orchestrate ??= (await import('./orchestrator.mjs')).orchestrateGoal;
    return orchestrate(claimed.task, { ...claimed.replay.controls, cwd: claimed.workspace, execute: true,
      orchestrationId: id, checkpoint: claimed.replay.checkpoint, retry: true,
      ...(claimed.decisionAuthRecovery?.attempts === claimed.attempts - 1
        ? { recoverAuthSubtasks: claimed.decisionAuthRecovery.subtaskIds } : {}) });
  }
  let result;
  try {
    if (claimed.replay.kind === 'dispatch') {
      dispatch ??= (await import('./dispatch.mjs')).dispatchWithReceipt;
      const { request, includedUsageOnly, contextCwd, contextLayer } = claimed.replay;
      result = await dispatch(includedUsageOnly ? { ...request, contextCwd, contextLayer } : request,
        { role: 'Dispatch', retryId: id, ...(includedUsageOnly ? { includedUsageOnly } : {}) });
    } else if (claimed.replay.kind === 'route') {
      route ??= (await import('./cascade.mjs')).executeRoutedTask;
      result = await route(claimed.task, { ...claimed.replay.controls, cwd: claimed.workspace, gate: claimed.replay.gate, gateOptions: claimed.replay.gateOptions,
        agent: claimed.replay.agent, retryId: id });
    } else if (claimed.replay.kind === 'coordinate') {
      coordinate ??= (await import('./coordinator.mjs')).coordinateTask;
      result = await coordinate(claimed.task, { ...claimed.replay.controls, cwd: claimed.workspace, retryId: id });
    } else throw new Error('Unknown included usage job operation.');
  } catch (error) {
    result = { ok: false, failureKind: 'execution', error: error.message };
  }
  const held = claimed.replay.kind === 'coordinate' ? result.queued === true : ['quota', 'billing-policy', 'auth'].includes(result.failureKind);
  const updated = await mutateQueue(jobs => updateJob(jobs, id, job => {
    if (job.status !== 'running') throw new Error('Included usage job lost its claim.');
    return { ...job, ownerPid: null, status: result.ok ? 'completed' : held ? 'waiting' : 'failed',
      resetsAt: held && Number.isFinite(Date.parse(result.resetsAt)) ? result.resetsAt : null,
      needsReview: job.needsReview || result.needsReview === true ||
        (held && !result.launchPrevented && (job.replay.kind === 'route' || job.replay.request?.permissions?.write === true)),
      lastError: result.ok ? null : result.error,
      replay: held ? job.replay : null, finishedAt: new Date().toISOString() };
  }));
  return { ...result, job: publicJob(updated), ...(claimed.replay.kind === 'coordinate' ? { usageJob: publicJob(updated) } : {}) };
}
