import fs from 'node:fs';
import { startJob } from './jobs.mjs';
import { dispatchRequest, runDispatch } from './background-dispatch.mjs';
import { stopOnTermination, finishCancellation } from './termination.mjs';

stopOnTermination();
const job = startJob('dispatch', { id: process.argv[2] });
process.env.TR_METAHARNESS_JOB = job.job;
let result;
try {
  const { request, controls, model, selection } = JSON.parse(fs.readFileSync(0, 'utf8'));
  const dispatch = dispatchRequest(request, controls, model, { background: true });
  result = await runDispatch(dispatch, { jobId: job.job, selection });
  if (result.execution?.remote && result.job) {
    result.execution = { ...result.execution, remoteJob: result.job };
  }
} catch (error) {
  result = { ok: false, error: error.message };
}
result = finishCancellation({ ...result, job: job.job });
job.finish(result);
if (!result.ok) process.exitCode ||= 1;
