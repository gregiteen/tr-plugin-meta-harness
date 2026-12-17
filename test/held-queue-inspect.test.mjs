import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../src/paths.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { inspectLegacyHeldQueue } from '../src/held-queue-inspect.mjs';

test('legacy held queue inspection uses the native store without loading execution or mutating rows', async t => {
  const policy = path.join(process.env.AGENT_DIR,'skills/total-recall/memory-vault/system/plugins/meta-harness.md');
  const prior = fs.readFileSync(policy,'utf8');
  t.after(()=>fs.writeFileSync(policy,prior));
  const store = new PluginStateStore(path.join(configDir(),'usage-queue.json'),'meta-harness');
  const row = {id:'fixture-held',task:'a'.repeat(200),status:'waiting',workspace:configDir(),replay:{kind:'orchestrate',private:'do not disclose'}};
  store.write([row,{...row,id:'finished',status:'completed'}]);
  const before = fs.readFileSync(store.documentPath);
  await assert.rejects(inspectLegacyHeldQueue(),/Confirmed shared disabled/);
  fs.writeFileSync(policy,prior.replace('runtime_enabled: true','runtime_enabled: false'));
  const snapshot = await inspectLegacyHeldQueue();
  assert.equal(snapshot.counts.waiting,1);
  assert.equal(snapshot.counts.completed,1);
  assert.equal(snapshot.jobs.length,1);
  assert.equal(snapshot.jobs[0].task.length,160);
  assert.equal(snapshot.jobs[0].replay,undefined);
  const exact = await inspectLegacyHeldQueue(['fixture-held','missing']);
  assert.equal(exact.jobs[0].task,row.task);
  assert.deepEqual(exact.missingIds,['missing']);
  assert.deepEqual(fs.readFileSync(store.documentPath),before);
});
