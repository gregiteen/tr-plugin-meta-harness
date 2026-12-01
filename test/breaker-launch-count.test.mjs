import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readMetaharnessJobs, evaluateRunawayBreakers } from '../src/alerts.mjs';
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

test('eight internal launches do not trip the limit of fifteen', t => {
  const dir = jobsDir(t);
  for (let i = 0; i < 8; i += 1) internalJob(dir, `job-${i}`);
  const check = evaluateRunawayBreakers({ analytics: { observedAt: new Date().toISOString(), jobs: readMetaharnessJobs({ dir }), rolling: { sessions: [] } } });
  assert.equal(check.reasons.length, 0, check.reasons.join('; '));
});

test('a CLI run that fails before launching an agent is not counted', t => {
  const dir = jobsDir(t);
  const file = path.join(dir, 'job-failed.events.jsonl');
  createProgress({ file, harness: 'resume', watchdog: false, startFields: { record: 'job' } }).close({ ok: false, error: 'resume requires a job' });
  assert.deepEqual(readMetaharnessJobs({ dir }).find(job => job.id === 'job-failed').starts, []);
});
