import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inventoryNativeStorage } from '../src/storage-inventory.mjs';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('inventory distinguishes active, recoverable, interactive, unknown, duplicates and terminal ownership without mutating storage', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mh-inventory-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'jobs'), homes={managed:path.join(root,'managed'),interactive:path.join(root,'interactive')};
  const write=(file,body)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);};
  const native=(n,home=homes.managed,sub='sessions')=>write(path.join(home,sub,'rollout-'+id(n)+'.jsonl'),'native data');
  const saved=(n,extra={},state='finished')=>{
    write(path.join(directory,'job-'+n+'.session.json'),JSON.stringify({workspace:root,request:{agent:'codex'},...extra}));
    write(path.join(directory,'job-'+n+'.status.json'),JSON.stringify({harness:'codex',session_id:id(n),state}));
  };
  for(let n=1;n<=9;n++)native(n);
  for(let n=1;n<=7;n++)saved(n);
  write(path.join(homes.interactive,'archived_sessions','rollout-'+id(3)+'.jsonl.zst'),'compressed interactive fixture');
  saved(4,{branch:'meta-harness/retained'});
  saved(6,{},'running');
  native(9,homes.managed,'sessions/duplicate');
  const queue=async()=>[{id:'job-2',status:'waiting'},{id:'other-parent',status:'waiting',subtasks:[{continuation:{sessionId:id(7),harness:'codex'}}]}];
  const receipts=async()=>[{node:'local',harness:'codex',jobId:'job-8',sessionId:id(8)}];
  const lookup=job=>job==='job-5'?null:{result:{ok:true}};
  const options={directory,homes,queue,receipts,active:()=>['job-1'],lookup,details:true};
  const before=fs.readdirSync(path.join(homes.managed,'sessions')).sort();
  const report=await inventoryNativeStorage(options);
  assert.equal(report.archiveAuthorized,false);
  assert.equal(report.dryRun,true);
  assert.deepEqual(Object.fromEntries(Object.entries(report.classification).map(([k,v])=>[k,v.files])),{
    'active-or-unresolved':2,'retained-or-recoverable':3,'interactive-overlap':1,'incomplete-receipt':2,'duplicate-native-id':2
  });
  assert.equal(report.records.length,10);
  assert.deepEqual(await inventoryNativeStorage(options),report);
  assert.deepEqual(fs.readdirSync(path.join(homes.managed,'sessions')).sort(),before);
  assert.equal(Object.hasOwn(await inventoryNativeStorage({...options,details:false}),'records'),false);
});
test('known terminal native file is only an archive-verification candidate and unknown remains protected',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mh-inventory-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'jobs'),homes={managed:path.join(root,'managed'),interactive:path.join(root,'interactive')};
  fs.mkdirSync(directory,{recursive:true});fs.mkdirSync(path.join(homes.managed,'sessions'),{recursive:true});
  for(const n of [1,2])fs.writeFileSync(path.join(homes.managed,'sessions','rollout-'+id(n)+'.jsonl'),'data');
  fs.writeFileSync(path.join(directory,'job.session.json'),JSON.stringify({workspace:root,request:{agent:'codex'}}));
  fs.writeFileSync(path.join(directory,'job.status.json'),JSON.stringify({harness:'codex',session_id:id(1),state:'finished'}));
  const report=await inventoryNativeStorage({directory,homes,queue:async()=>[],receipts:async()=>[],active:()=>[],lookup:job=>({id:job,record:{job},result:{ok:true,sessionId:id(1)}})});
  assert.equal(report.classification['terminal-owner-needs-archive-verification'].files,1);
  assert.equal(report.classification['unknown-owner'].files,1);
  assert.equal(report.archiveAuthorized,false);
});

test('unverified alias metadata protects the native ID without claiming ownership',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mh-inventory-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'jobs'),homes={managed:path.join(root,'managed'),interactive:path.join(root,'interactive')};
  fs.mkdirSync(directory,{recursive:true});fs.mkdirSync(path.join(homes.managed,'sessions'),{recursive:true});
  fs.writeFileSync(path.join(homes.managed,'sessions','rollout-'+id(1)+'.jsonl'),'data');
  fs.writeFileSync(path.join(directory,'job.session.json'),JSON.stringify({workspace:root,request:{agent:'codex'}}));
  fs.writeFileSync(path.join(directory,'job.status.json'),JSON.stringify({harness:'dispatch',session_id:id(1),state:'finished'}));
  const report=await inventoryNativeStorage({directory,homes,queue:async()=>[],receipts:async()=>[],active:()=>[],lookup:()=>({result:{ok:true}})});
  assert.equal(report.incompleteMetadata,1);
  assert.equal(report.classification['ambiguous-owner-metadata'].files,1);
});


test('parent queues, checkpoint continuations and archived duplicates protect exact native sessions', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mh-inventory-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'jobs'), homes={managed:path.join(root,'managed'),interactive:path.join(root,'interactive')};
  fs.mkdirSync(directory,{recursive:true});
  for(const sub of ['sessions','archived_sessions'])fs.mkdirSync(path.join(homes.managed,sub),{recursive:true});
  for(const n of [1,2,3,4,5,6,7]) {
    fs.writeFileSync(path.join(homes.managed,'sessions','rollout-'+id(n)+'.jsonl'),'fixture');
    fs.writeFileSync(path.join(directory,'job-'+n+'.session.json'),JSON.stringify({workspace:root,request:{agent:'codex'}}));
    fs.writeFileSync(path.join(directory,'job-'+n+'.status.json'),JSON.stringify({harness:'codex',session_id:id(n),state:'finished'}));
  }
  fs.writeFileSync(path.join(homes.managed,'archived_sessions','rollout-'+id(4)+'.jsonl.zst'),'archived duplicate');
  const queue=async()=>[
    {id:'parent',status:'waiting',attemptJobId:'job-1'},
    {id:'other-parent',status:'failed',needsReview:true,recoverySessions:[{sessionId:id(2),harness:'codex'}]},
    {id:'old-parent',status:'running'},
  ];
  const lookup=job=>{
    const n=Number(job.split('-').at(-1));
    return {id:job,record:{job,...(n===3?{parentJob:'old-parent'}:{})},
      result:{ok:true,sessionId:id(n===5?999:n),...(n===6?{continuation:{sessionId:id(6)}}:{})}};
  };
  const report=await inventoryNativeStorage({directory,homes,queue,receipts:async()=>[],active:()=>[],lookup,details:true});
  assert.deepEqual(report.records.map(row=>row.reason),[
    'retained-or-recoverable','retained-or-recoverable','active-or-unresolved','duplicate-native-id',
    'incomplete-receipt','retained-or-recoverable','terminal-owner-needs-archive-verification',
  ]);
  assert.equal(report.archiveAuthorized,false);
});


test('native queue storage projection preserves checkpoint identity without exposing replay contents', async () => {
  const { PluginStateStore } = await import('../src/ssss-store.mjs');
  const { configDir } = await import('../src/paths.mjs');
  const { storageOwnershipRows } = await import('../src/usage-queue.mjs');
  const store = new PluginStateStore(path.join(configDir(), 'usage-queue.json'), 'meta-harness');
  const prior = store.read([]);
  try {
    store.write([{id:'storage-fixture-parent', status:'waiting', workspace:process.cwd(), task:'private fixture task',
      agent:'codex', recovery:{sessionId:id(8),workspace:'/fixture/private'},
      attemptJobId:'fixture-attempt', replay:{kind:'orchestrate', controls:{prompt:'private fixture prompt'},
        checkpoint:{outcomes:[{harness:'codex',continuation:{sessionId:id(9),workspace:'/fixture/private'}}]}}}]);
    const rows = await storageOwnershipRows();
    assert.deepEqual(rows,[{id:'storage-fixture-parent',status:'waiting',needsReview:false,attemptJobId:'fixture-attempt',
      recoverySessions:[{sessionId:id(8),harness:'codex'},{sessionId:id(9),harness:'codex'}]}]);
    assert.doesNotMatch(JSON.stringify(rows), /private fixture|fixture\/private/);
  } finally { store.read([]); store.write(prior); }
});
