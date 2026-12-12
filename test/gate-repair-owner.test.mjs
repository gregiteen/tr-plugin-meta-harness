import test from 'node:test';
import assert from 'node:assert/strict';
import { submitGateRepair } from '../src/jobs-service.mjs';
import { runDispatch } from '../src/background-dispatch.mjs';
import { isOrchestratorContext } from '../src/submission-guard.mjs';
const caseId = 'a'.repeat(24), key = 'b'.repeat(32), cwd = process.cwd();
const contract = {caseId,key,cwd,revision:'c'.repeat(40),branch:'codex/quality-'+caseId,goal:'fixture repair'};
const deps = {manualRefusal:async()=>null,load:async()=>contract,lookup:()=>null,
  route:async(_goal,options)=>{
    assert.equal(options.includedPlanOnly,true);
    assert.equal(options.role,'Repair');
    return {ok:true,selected:'codex',model:'fixture-model'};
  },
  launch:async(request,options)=>{
    assert.equal(isOrchestratorContext(),true);
    assert.equal(request.backgroundKey,key);
    assert.equal(request.includedPlanOnly,true);
    assert.equal(request.queueIfExhausted,false);
    assert.equal(options.selection.exactModel,'fixture-model');
    assert.equal(options.selection.gateRepair.caseId,caseId);
    return {ok:true,job:'request-'+key};
  }};
test('reserved gate repair uses the canonical exact owner, never caller-supplied workspace or flags',async()=>{
  assert.deepEqual(await submitGateRepair(caseId,deps),{ok:true,job:'request-'+key});
  assert.equal((await submitGateRepair('invalid',deps)).failureKind,'submission-bypass');
  assert.equal((await submitGateRepair(caseId,{...deps,load:async()=>({...contract,branch:'other'})})).failureKind,'workspace');
  assert.deepEqual(await submitGateRepair(caseId,{...deps,lookup:()=>({id:'request-'+key}),route:()=>assert.fail('duplicate route')}),{ok:true,job:'request-'+key,reused:true});
});
test('a changed repair reservation is refused before worker execution',async()=>{
  const request={agent:'codex',model:'fixture-model',cwd,prompt:contract.goal,permissions:{read:true,write:true},includedPlanOnly:true};
  const result=await runDispatch(request,{jobId:'request-'+key,selection:{gateRepair:contract},readRepair:async()=>({...contract,revision:'d'.repeat(40)})});
  assert.equal(result.failureKind,'workspace');
  assert.equal(result.launchPrevented,true);
});
