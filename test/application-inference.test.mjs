import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {submitApplicationRead} from '../src/reasoning.mjs';
import {releaseApplicationInputs} from '../src/application-inputs.mjs';
const body={app:'fixture',use:'draft',messages:[{role:'user',content:'private fixture evidence'}],resultSchema:{type:'object'},maxTokens:1024,timeoutMs:10000};
test('application owner routes privately, with exact selected model and no queue or write permission',async()=>{
 let cwd;
 const r=await submitApplicationRead(body,{manualRefusal:async()=>null,route:async(goal,opts)=>{assert.doesNotMatch(goal,/private fixture/);assert.equal(opts.includedPlanOnly,true);assert.equal(opts.agent,undefined);return {ok:true,selected:'fixture-harness',model:'owner-model'};},launch:async(req,{selection})=>{cwd=req.cwd;assert.equal(req.agent,'fixture-harness');assert.equal(req.model,'owner-model');assert.equal(req.queueIfExhausted,false);assert.equal(req.permissions.write,false);assert.equal(req.permissions.send,false);assert.equal(selection.applicationOwnedScratch,true);assert.doesNotMatch(req.prompt,/private fixture/);assert.equal(fs.statSync(cwd).mode&0o777,0o700);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd,'application-request.json'),'utf8')).messages,body.messages);releaseApplicationInputs(cwd);return {ok:true,job:'fixture'};},lookup:()=>({result:{ok:true,structured:{},job:'fixture'}})});
 assert.deepEqual(r,{ok:true,text:'{}',model:'owner-model',harness:'fixture-harness',job:'fixture'});assert.equal(fs.existsSync(cwd),false);
});
test('paused owner refuses before selection or launch, and unsupported evidence cannot launch',async()=>{
 const no=()=>assert.fail('must not route or launch');
 const paused=await submitApplicationRead(body,{manualRefusal:async()=>({ok:false,launchPrevented:true,failureKind:'manual-orchestration-only'}),route:no,launch:no});assert.equal(paused.failureKind,'manual-orchestration-only');
 const bad=await submitApplicationRead({...body,agent:'unapproved'},{manualRefusal:async()=>null,route:no,launch:no});assert.equal(bad.failureKind,'request');
});

test('native detached application owner refuses disabled billing and cleans only its snapshot', async () => {
  const {launchBackgroundDispatch}=await import('../src/background-dispatch.mjs');
  const {readIncludedPolicy}=await import('../src/included-usage.mjs');
  const {setTimeout:delay}=await import('node:timers/promises');
  assert.equal((await readIncludedPolicy()).enabled,false,'isolated policy must refuse before provider execution');
  let cwd;
  const result=await submitApplicationRead(body,{
    manualRefusal:async()=>null,
    route:async()=>({ok:true,selected:'claude',model:'fixture-model'}),
    launch:(request,options)=>{cwd=request.cwd;return launchBackgroundDispatch(request,options);},
  });
  assert.equal(result.failureKind,'billing-policy',JSON.stringify(result));
  assert.equal(result.launchPrevented,true);
  assert.ok(cwd);
  for(let i=0;i<100&&fs.existsSync(cwd);i++)await delay(20);
  assert.equal(fs.existsSync(cwd),false,'detached owner releases private evidence on refusal');
});


test('private application input copy is exact, bounded, and rejects links and oversized evidence', async t => {
  const {stageApplicationInputs,applicationInputs}=await import('../src/application-inputs.mjs');
  const {default:os}=await import('node:os');
  const cwd=stageApplicationInputs(body.messages);
  const dest=fs.mkdtempSync(path.join(os.tmpdir(),'application-fixture-copy-'));
  t.after(()=>{fs.rmSync(cwd,{recursive:true,force:true});fs.rmSync(dest,{recursive:true,force:true});});
  const source=path.join(cwd,'application-request.json'), copy=path.join(dest,'application-request.json');
  applicationInputs(cwd,dest);
  assert.deepEqual(fs.readFileSync(copy),fs.readFileSync(source));
  assert.equal(fs.statSync(copy).mode&0o777,0o600);
  assert.throws(()=>applicationInputs(cwd,dest),/EEXIST/);
  fs.unlinkSync(copy);
  fs.linkSync(source,copy);
  assert.throws(()=>applicationInputs(cwd),/Invalid application inference evidence/);
  fs.unlinkSync(copy);
  fs.unlinkSync(source);
  fs.symlinkSync(path.join(dest,'missing'),source);
  assert.throws(()=>applicationInputs(cwd),/ELOOP/);
  fs.unlinkSync(source);
  fs.writeFileSync(source,Buffer.alloc(2*1024*1024+1),{mode:0o600});
  assert.throws(()=>applicationInputs(cwd),/Invalid application inference evidence/);
  assert.equal(fs.existsSync(copy),false);
});
