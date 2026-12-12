import test from 'node:test';
import assert from 'node:assert/strict';
import { startJob } from '../src/jobs.mjs';
import { runJobAction } from '../src/jobs-service.mjs';
import { enforceIncludedUsage } from '../src/included-usage.mjs';
import { queueIncludedJob, retryIncludedJob, startOrchestrationJob, finishOrchestrationJob, listIncludedJobs } from '../src/usage-queue.mjs';

test('a quota-held dispatch follows the exact durable retry and reconnect emits its terminal result once', async () => {
  await enforceIncludedUsage();
  const cwd = process.cwd(), parent = startJob('dispatch', {id:'recovery-delivery-parent', cwd});
  const request = {agent:'codex',cwd,prompt:'fixture',permissions:{read:true,write:false}};
  const queued = await queueIncludedJob(request,{failureKind:'quota'},{role:'Dispatch',launchPrevented:true});
  parent.finish({ok:false,queued:true,queueId:queued.id,failureKind:'quota',launchPrevented:true});
  const waiting = await runJobAction('get',{id:parent.job});
  assert.equal(waiting.state,'queued');
  assert.equal(waiting.result,null);
  assert.equal(waiting.recovery.queueId,queued.id);
  assert.match(waiting.hold_reason,/included provider usage/);
  const before = await runJobAction('events',{id:parent.job,cursor:0});
  assert.equal(before.done,false);
  assert.equal(before.frames.some(frame=>frame.type==='result'),false);
  const cursor = before.frames.at(-1)?.data.seq ?? 0;
  const attempt = startJob('usage-retry',{id:'recovery-delivery-attempt',parentJob:queued.id,cwd});
  const result = await retryIncludedJob(queued.id,{retryJobId:attempt.job,dispatch:async()=>({ok:true,structured:{answer:42},sessionId:'fixture-session'})});
  attempt.finish(result);
  const completed = await runJobAction('get',{id:parent.job});
  assert.equal(completed.state,'finished');
  assert.equal(completed.result.job,parent.job);
  assert.equal(completed.result.queueId,queued.id);
  assert.deepEqual(completed.result.structured,{answer:42});
  const replay = await runJobAction('events',{id:parent.job,cursor});
  assert.equal(replay.done,true);
  assert.equal(replay.frames.filter(frame=>frame.type==='result').length,1);
  assert.deepEqual(replay.frames.at(-1).data.result,completed.result);
  const reconnect = await runJobAction('events',{id:parent.job,cursor:replay.frames.at(-1).data.seq});
  assert.equal(reconnect.done,true);
  assert.deepEqual(reconnect.frames,[]);
});

test('cancellation targets the linked queue row instead of the submitting log', async () => {
  const cwd = process.cwd(), parent = startJob('dispatch',{id:'recovery-delivery-cancel',cwd});
  const queued = await queueIncludedJob({agent:'codex',cwd,prompt:'fixture',permissions:{read:true,write:false}},
    {failureKind:'quota'},{role:'Dispatch',launchPrevented:true});
  parent.finish({ok:false,queued:true,queueId:queued.id,failureKind:'quota'});
  assert.deepEqual(await runJobAction('cancel',{id:parent.job}),{ok:true,state:'cancelled'});
  assert.equal((await listIncludedJobs()).find(row=>row.id===queued.id).status,'cancelled');
  const result = await runJobAction('get',{id:parent.job});
  assert.equal(result.state,'cancelled');
  assert.equal(result.result.job,parent.job);
  assert.equal(result.result.cancelled,true);
});

test('orchestration hold does not advertise failure and terminal caller keeps the structured single-task result', async () => {
  const cwd=process.cwd(), parent=startJob('orchestrate',{id:'recovery-delivery-orchestration',cwd});
  await startOrchestrationJob(parent.job,'fixture',cwd,{});
  await finishOrchestrationJob(parent.job,{ok:false,failureKind:'quota',recoverable:true,subtasks:[]});
  parent.finish({ok:false,queued:true,queueId:parent.job,failureKind:'quota'});
  const waiting=await runJobAction('get',{id:parent.job});
  assert.equal(waiting.state,'queued');
  assert.match(waiting.hold_reason,/included provider usage/);
  const answer={ok:true,structured:{answer:7},harness:'codex'};
  await retryIncludedJob(parent.job,{orchestrate:async()=>{
    await finishOrchestrationJob(parent.job,{ok:true,executed:true,subtasks:[answer]});
    return {ok:true};
  }});
  const completed=await runJobAction('get',{id:parent.job});
  assert.equal(completed.state,'finished');
  assert.deepEqual(completed.result.structured,{answer:7});
  assert.equal(completed.result.harness,'codex');
  assert.equal(completed.result.job,parent.job);
});
