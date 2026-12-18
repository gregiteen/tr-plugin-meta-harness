import test from 'node:test';
import assert from 'node:assert/strict';
import { planHeldDshRouting, prepareHeldDshRouting } from '../src/held-routing-policy.mjs';

const model = 'provider/approved-model';
const pair = { harness:'dsh', model };
function fixture() {
  let policy = { enabled:true, openRouter:{dsh:{keyName:'FIXTURE_KEY',model}}, disabledHarnesses:['claude','other','dsh'] };
  let configuration = { manualOrchestrationOnly:false, routingProfiles:JSON.stringify({default:[{harness:'agy',model:'prior'}],review:[{harness:'codex',model:'independent'}]}), maxManagedJobs:2 };
  let held = true;
  const rows = [], writes = [];
  const deps = {
    openHeld: async () => ({rows, assertHeld(){if (!held) throw new Error('hold changed');}}),
    readPolicy: async () => structuredClone(policy),
    selectModel: async binding => binding.model,
    bindModel: async (agent,keyName,model) => {writes.push('binding');policy={...policy,openRouter:{...policy.openRouter,[agent]:{keyName,model}}};},
    readConfig: async () => structuredClone(configuration),
    saveConfig: async patch => {writes.push('configuration');configuration={...configuration,...patch};},
    setEnabled: async (id,enabled) => {writes.push(id);const set=new Set(policy.disabledHarnesses);if(enabled)set.delete(id);else set.add(id);policy={...policy,disabledHarnesses:[...set].sort()};},
  };
  return {deps, rows, writes, release:()=>{held=false;}, config:()=>configuration, policy:()=>policy};
}
test('existing binding supplies exact DSH model; preserves review and unrelated disabled harnesses',()=>{
  const f=fixture(), plan=planHeldDshRouting(f.policy(),f.config());
  for(const role of ['default','repair','quota']) assert.deepEqual(plan.routingProfiles[role],[pair]);
  assert.deepEqual(plan.routingProfiles.review,[{harness:'codex',model:'independent'}]);
  assert.deepEqual(plan.disabledHarnesses,['agy','claude','codex','other']);
  assert.throws(()=>planHeldDshRouting({enabled:true},f.config()),/existing approved/);
});
test('preview is nonmutating; exact apply disables exhausted harnesses and keeps manual hold',async()=>{
  const f=fixture(), preview=await prepareHeldDshRouting({},f.deps);
  assert.deepEqual(f.writes,[]);
  const result=await prepareHeldDshRouting({applyFingerprint:preview.fingerprint},f.deps);
  assert.equal(result.applied,true);
  assert.equal(result.sharedDisabled,true);
  assert.deepEqual(f.writes,['agy','codex','configuration','dsh']);
  assert.equal(f.config().maxManagedJobs,2);
  assert.equal(f.config().manualOrchestrationOnly,true);
});
test('stale fingerprint, active queue and released hold refuse without writes',async()=>{
  const f=fixture();
  await assert.rejects(prepareHeldDshRouting({applyFingerprint:'0'.repeat(64)},f.deps),/changed/);
  f.rows.push({status:'waiting'});
  await assert.rejects(prepareHeldDshRouting({},f.deps),/Reconcile/);
  f.rows.length=0; f.release();
  await assert.rejects(prepareHeldDshRouting({},f.deps),/hold changed/);
  assert.deepEqual(f.writes,[]);
});

test('verified model migration changes existing DSH routes while preserving reviewer policy',async()=>{
  const f=fixture(), selected='provider/new-model';
  f.deps.selectModel=async()=>selected;
  const p=planHeldDshRouting(f.policy(),{...f.config(),routingProfiles:JSON.stringify({council:[pair],review:[{harness:'codex',model:'independent'}]})},selected);
  assert.deepEqual(p.routingProfiles.council,[{harness:'dsh',model:selected}]);
  assert.deepEqual(p.routingProfiles.review,[{harness:'codex',model:'independent'}]);
  const preview=await prepareHeldDshRouting({},f.deps);
  assert.deepEqual(f.writes,[]);
  const result=await prepareHeldDshRouting({applyFingerprint:preview.fingerprint},f.deps);
  assert.equal(result.sharedDisabled,true);
  assert.equal(f.policy().openRouter.dsh.model,selected);
  assert.ok(f.writes.includes('binding'));
});
