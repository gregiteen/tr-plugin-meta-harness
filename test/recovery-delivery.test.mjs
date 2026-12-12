import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { startJob, observeRecoveryAttempt, inspectOwnedBackgroundDispatch } from '../src/jobs.mjs';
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
  const gap = await runJobAction('get',{id:parent.job});
  assert.equal(gap.state,'running');
  assert.equal(gap.finalizing,true);
  assert.equal(gap.result,null);
  const gapEvents = await runJobAction('events',{id:parent.job,cursor});
  assert.equal(gapEvents.done,false);
  assert.equal(gapEvents.frames.some(frame=>frame.type==='result'),false);
  await assert.rejects(runJobAction('cancel',{id:parent.job}),/finalizing/);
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

const cli = (...args) => {
  const argv = ['node','total-recall','meta-harness',...args,'--json'];
  const result = spawnSync(process.execPath,['--input-type=module','-e',
    `import(${JSON.stringify(new URL('../cli.mjs',import.meta.url).href)}).then(m=>m.run(${JSON.stringify(argv)}))`],
    {encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stderr || result.stdout);
  return JSON.parse(result.stdout);
};
test('CLI watch follows a linked quota hold, and cancel keeps the same original caller ID',async()=>{
  const cwd=process.cwd(),parent=startJob('dispatch',{id:'cli-recovery-cancel',cwd});
  const queued=await queueIncludedJob({agent:'codex',cwd,prompt:'fixture',permissions:{read:true,write:false}},
    {failureKind:'quota'},{role:'Dispatch',launchPrevented:true});
  parent.finish({ok:false,queued:true,queueId:queued.id,failureKind:'quota'});
  const hold=cli('watch',parent.job,'--result');
  assert.equal(hold.job.finished,false);
  assert.equal(hold.status.state,'queued');
  assert.equal(hold.outcome.job,parent.job);
  assert.equal(hold.outcome.queueId,queued.id);
  cli('cancel',parent.job);
  const end=cli('watch',parent.job,'--result');
  assert.equal(end.job.finished,true);
  assert.equal(end.status.state,'cancelled');
  assert.equal(end.outcome.job,parent.job);
  assert.equal(end.outcome.cancelled,true);
});
test('CLI watch reports the latest structured orchestration result instead of the historical hold',async()=>{
  const cwd=process.cwd(),parent=startJob('orchestrate',{id:'cli-recovery-orchestration',cwd});
  await startOrchestrationJob(parent.job,'fixture',cwd,{});
  await finishOrchestrationJob(parent.job,{ok:false,failureKind:'quota',recoverable:true});
  parent.finish({ok:false,queued:true,queueId:parent.job,failureKind:'quota'});
  assert.equal(cli('watch',parent.job,'--result').job.finished,false);
  await retryIncludedJob(parent.job,{orchestrate:async()=>{
    await finishOrchestrationJob(parent.job,{ok:true,executed:true,subtasks:[{ok:true,harness:'codex',structured:{answer:9}}]});
    return {ok:true};
  }});
  const report=cli('watch',parent.job,'--result');
  assert.equal(report.job.finished,true);
  assert.equal(report.outcome.ok,true);
  assert.deepEqual(report.outcome.structured,{answer:9});
  assert.deepEqual(report.outcome,(await runJobAction('get',{id:parent.job})).result);
});

test('a settled queue cannot adopt a different parent worker receipt',async()=>{
  const cwd=process.cwd(), parent=startJob('dispatch',{id:'recovery-foreign-parent',cwd});
  const queued=await queueIncludedJob({agent:'codex',cwd,prompt:'fixture',permissions:{read:true,write:false}},
    {failureKind:'quota'},{role:'Dispatch',launchPrevented:true});
  parent.finish({ok:false,queued:true,queueId:queued.id,failureKind:'quota'});
  const foreign=startJob('usage-retry',{id:'recovery-foreign-worker',parentJob:'another-parent',cwd});
  await retryIncludedJob(queued.id,{retryJobId:foreign.job,dispatch:async()=>({ok:true})});
  foreign.finish({ok:true,structured:{unrelated:true}});
  const snapshot=await runJobAction('get',{id:parent.job});
  assert.equal(snapshot.state,'failed');
  assert.equal(snapshot.result.failureKind,'missing-result');
  assert.equal(snapshot.result.needsReview,true);
  assert.equal(snapshot.result.structured,undefined);
});

test('a final receipt written between log and process reads is recovered',()=>{
  const owner={id:'queue-fixture',status:'completed',attemptJobId:'exact-attempt'};
  const attempt={id:owner.attemptJobId,record:{parentJob:owner.id,operation:'usage-retry'}};
  const result={ok:true,structured:{answer:42}};
  let reads=0;
  assert.deepEqual(observeRecoveryAttempt(owner,{exact:()=>++reads===1?attempt:{...attempt,result},live:()=>false}),
    {attemptId:attempt.id,result});
  assert.equal(reads,2);
  assert.deepEqual(observeRecoveryAttempt({...owner,status:'cancelled'},{exact:()=>assert.fail('cancelled owner never reads stale payload')}),
    {attemptId:null,result:null});
});
test('linked background recovery refuses a foreign or missing terminal receipt',async()=>{
  const id='request-'+'b'.repeat(32),queueId='linked-fixture';
  const inspect=()=>({state:'finished',result:{ok:false,queued:true,queueId}});
  const owner={id:queueId,status:'completed',attemptJobId:'retry-fixture'};
  const lookup=async observed=>{assert.equal(observed,queueId);return owner;};
  const missing=await inspectOwnedBackgroundDispatch(id,{inspect,lookup,exact:()=>null});
  assert.equal(missing.result.failureKind,'missing-result');
  assert.equal(missing.result.ok,false);
  const valid=await inspectOwnedBackgroundDispatch(id,{inspect,lookup,exact:()=>({id:owner.attemptJobId,
    record:{parentJob:queueId,operation:'usage-retry'},result:{ok:true,structured:{answer:7}}})});
  assert.equal(valid.result.job,id);
  assert.equal(valid.result.queueId,queueId);
  assert.deepEqual(valid.result.structured,{answer:7});
});
