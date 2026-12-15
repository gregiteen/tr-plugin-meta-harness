import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readMetaharnessJobs, evaluateRunawayBreakers } from '../src/alerts.mjs';
import { assertWorkspaceAllowed, holdHostJob, hostAdmissionJob } from '../src/usage-queue.mjs';
import { createProgress } from '../src/worker.mjs';

function jobsDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-breaker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function internalJob(dir, id, { launches = 1, stagesMirrored = 0 } = {}) {
  const file = path.join(dir, `${id}.events.jsonl`);
  // The CLI job record writes its own start, then each agent launch writes one; a pipeline stage's launch is mirrored into the owner job.
  createProgress({ file, harness: 'dispatch', watchdog: false, startFields: { record: 'job' } }).close({ ok: true });
  for (let i = 0; i < launches; i += 1) createProgress({ file, harness: 'codex', watchdog: false }).close({ ok: true });
  for (let i = 0; i < stagesMirrored; i += 1) {
    createProgress({ file: path.join(dir, `${id}-stage${i}.events.jsonl`), harness: 'codex', watchdog: false }).close({ ok: true });
    createProgress({ file, harness: 'codex', watchdog: false, startFields: { mirror: true } }).close({ ok: true });
  }
  fs.writeFileSync(path.join(dir, `${id}.session.json`), JSON.stringify({ request: { internalReasoning: true } }));
}

test('a job counts its agent launches once; the job record and mirrored starts are not runs', t => {
  const dir = jobsDir(t);
  internalJob(dir, 'job-a');
  internalJob(dir, 'job-b', { launches: 0, stagesMirrored: 2 });
  const jobs = readMetaharnessJobs({ dir });
  const byId = Object.fromEntries(jobs.map(job => [job.id, job.starts.length]));
  assert.equal(byId['job-a'], 1);
  assert.equal(byId['job-b'], 0, 'the owner job of a pipeline counts no launch of its own');
  assert.equal(byId['job-b-stage0'], 1);
});

test('five internal launches do not trip the limit of five, while six do', t => {
  const dir = jobsDir(t);
  for (let i = 0; i < 5; i += 1) internalJob(dir, `job-${i}`);
  const okCheck = evaluateRunawayBreakers({ analytics: { observedAt: new Date().toISOString(), jobs: readMetaharnessJobs({ dir }), rolling: { sessions: [] } } });
  assert.equal(okCheck.reasons.length, 0, okCheck.reasons.join('; '));
  internalJob(dir, 'job-5');
  const trippedCheck = evaluateRunawayBreakers({ analytics: { observedAt: new Date().toISOString(), jobs: readMetaharnessJobs({ dir }), rolling: { sessions: [] } } });
  assert.equal(trippedCheck.tripped, true);
  assert.match(trippedCheck.reasons[0], /internal runs in 15m \(6\) exceeded limit \(5\)/);
});

test('weekly subscription usage has no default 60% hard stop, and trips only when explicitly configured', () => {
  const defaultCheck = evaluateRunawayBreakers({
    analytics: { observedAt: new Date().toISOString(), jobs: [], rolling: { sessions: [] }, weeklyUsedPercent: 85 },
  });
  assert.equal(defaultCheck.tripped, false);

  const configuredCheck = evaluateRunawayBreakers({
    limits: { maxWeeklyUsagePercent: 60 },
    analytics: { observedAt: new Date().toISOString(), jobs: [], rolling: { sessions: [] }, weeklyUsedPercent: 60 },
  });
  assert.equal(configuredCheck.tripped, true);
  assert.match(configuredCheck.reasons[0], /weekly subscription usage \(60%\) reached hard-stop limit \(60%\)/);
});

test('blocked workspace is rejected and duplicate held jobs coalesce instead of stacking', async () => {
  const prev = process.env.TR_BLOCKED_WORKSPACES;
  process.env.TR_BLOCKED_WORKSPACES = 'blocked_demo';
  try {
    assert.throws(() => assertWorkspaceAllowed('/tmp/blocked_demo'), /excluded by operator policy/);
  } finally {
    if (prev === undefined) delete process.env.TR_BLOCKED_WORKSPACES;
    else process.env.TR_BLOCKED_WORKSPACES = prev;
  }
  const capacity = { verdict: 'hold', reasons: ['managed-job-limit'], runningManagedJobs: 3 };
  const first = await holdHostJob({ id: 'dedupe-job-1', task: 'Fix widget alignment', workspace: '/tmp/example-repo', replay: { kind: 'orchestrate' } }, capacity);
  const second = await holdHostJob({ id: 'dedupe-job-2', task: 'Fix   widget   alignment', workspace: '/tmp/example-repo', replay: { kind: 'orchestrate' } }, capacity);
  assert.equal(first.held, true);
  assert.equal(second.deduplicated, true);
  assert.equal(second.existingJob, 'dedupe-job-1');
  assert.ok(await hostAdmissionJob('dedupe-job-1'));
  assert.equal(await hostAdmissionJob('dedupe-job-2'), null);
});

test('a CLI run that fails before launching an agent is not counted', t => {
  const dir = jobsDir(t);
  const file = path.join(dir, 'job-failed.events.jsonl');
  createProgress({ file, harness: 'resume', watchdog: false, startFields: { record: 'job' } }).close({ ok: false, error: 'resume requires a job' });
  assert.deepEqual(readMetaharnessJobs({ dir }).find(job => job.id === 'job-failed').starts, []);
});
