import fs from 'node:fs';
import { startJob } from './jobs.mjs';
import { orchestrateGoal } from './orchestrator.mjs';
import { finishCancellation, stopOnTermination } from './termination.mjs';

stopOnTermination();
const id = process.argv[2];
if (!/^request-[a-f0-9]{32}$/.test(id || '')) throw new Error('A lesson job key is required.');
const { cwd, goal, lesson } = JSON.parse(fs.readFileSync(0, 'utf8'));
if (!/^[a-f0-9]{64}$/.test(lesson?.fingerprint || '')) throw new Error('A lesson request fingerprint is required.');
const job = startJob('orchestrate', { id, title: 'Lesson Review follow-up', task: goal, cwd });
process.env.TR_METAHARNESS_JOB = job.job;
let result;
try {
  result = await orchestrateGoal(goal, {
    cwd, execute: true, orchestrationId: job.job,
    lesson, includedPlanOnly: true, autoLand: false, approvalPolicy: 'operator',
  });
} catch (error) {
  result = { ok: false, failureKind: 'execution', error: error.message };
}
result = finishCancellation({ ...result, job: job.job });
job.finish(result);
if (!result.ok) process.exitCode ||= result.held ? 75 : 1;
