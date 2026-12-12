import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCanonicalEvent, JsonlEventStore } from '@gregiteen/ssss-cli/events';
import { FileSystemVfs } from '@gregiteen/ssss-cli/vfs';
import { verifyEvents } from '../src/verify-ssss.mjs';

const gate = fileURLToPath(new URL('../src/verify-ssss.mjs', import.meta.url));

test('the SSSS gate verifies committed event chains and rejects tampered events', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-ssss-events-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = 'meta-harness';
  const primitive = 'plugin-store:state';
  const subject = 'state/example.md';
  const vfs = new FileSystemVfs(root);
  await vfs.writeAtomic(subject, Buffer.from('---\ntype: plugin-store:state\n---\n{}\n'));
  const document = await vfs.read(subject);
  const eventsDir = path.join(root, '.events');
  const store = new JsonlEventStore(eventsDir);
  const draft = createCanonicalEvent({
    workspace_id: workspace,
    primitive_id: primitive,
    action: 'create',
    subject,
    operation_id: 'create-example',
    idempotency_key: 'create-example',
    principal: { id: `plugin:${workspace}`, kind: 'service' },
    after_hash: document.hash,
  });
  const documentPath = path.join(root, subject);
  const rawLog = path.join(eventsDir, `${workspace}.jsonl`);
  // Historical hosts persisted unsealed v1 records; verify them independently.
  fs.mkdirSync(eventsDir, { recursive: true });
  fs.writeFileSync(rawLog, `${JSON.stringify(draft)}\n`);
  assert.equal(draft.schema_version, 1);
  assert.deepEqual(await verifyEvents(documentPath, primitive, 1), { primitive, events: 1 });
  fs.unlinkSync(rawLog);
  const event = await store.append(draft);
  assert.equal(event.schema_version, 2);
  assert.deepEqual(await verifyEvents(documentPath, primitive, 1), { primitive, events: 1 });
  fs.writeFileSync(rawLog, `${JSON.stringify({ ...event, event_hash: '0'.repeat(64) })}\n`);
  await assert.rejects(verifyEvents(documentPath, primitive, 1), /event_hash_mismatch/);
  fs.writeFileSync(rawLog, `${JSON.stringify(event)}\n`);
  await vfs.writeAtomic(subject, Buffer.from('---\ntype: plugin-store:state\n---\n{"changed":true}\n'));
  await assert.rejects(verifyEvents(documentPath, primitive, 1), /Final event hash does not describe/);
});

test('the SSSS gate rejects a foreign target even when invoked from the valid owner', t => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'foreign-ssss-target-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));
  fs.writeFileSync(path.join(target, 'package.json'), '{"name":"another-repository"}');
  const result = spawnSync(process.execPath, [gate, '--target', target], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.match(report.error, /Select a Metaharness checkout/);
});
