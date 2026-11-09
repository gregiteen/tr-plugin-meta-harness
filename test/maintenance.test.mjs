import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setupIntegrations } from '../src/setup.mjs';
import { maintainIntegrations } from '../src/maintenance.mjs';
import { DOC_SOURCES, maintainDocumentation, documentationStatus } from '../src/documentation.mjs';

const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maintenance-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('setup places documentation, models and quota alerts by exact task command and preserves other placements', async t => {
  const root = fixture(t), core = path.join(root, 'src/core');
  fs.mkdirSync(core, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"total-recall-brain"}');
  fs.writeFileSync(path.join(root, 'total-recall'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  fs.writeFileSync(path.join(core, 'plugin-loader.mjs'), `export const getPlugin=()=>({valid:true,id:'meta-harness'});`);
  fs.writeFileSync(path.join(core, 'mesh.mjs'), `export const findMeshNode=id=>id==='selected'?{hostname:'fixture-node'}:null;`);
  fs.writeFileSync(path.join(core, 'plugin-store.mjs'), `
    import fs from 'node:fs';
    export const ensurePluginRecord=async()=>({task_nodes:{unrelated:'another-node',maintenance:'old-node'}});
    export const patchPluginRecord=async(plugin,patch)=>fs.writeFileSync(new URL('../../patch.json',import.meta.url),JSON.stringify(patch));
  `);
  const options = { node: 'selected', cwd: root, env: { HOME: root, PATH: root, TR_PACKAGE_ROOT: root }, probe: async () => ({ exitCode: 0 }) };
  assert.equal((await setupIntegrations(options)).maintenanceNode, 'fixture-node');
  const nodes = JSON.parse(fs.readFileSync(path.join(root, 'patch.json'))).task_nodes;
  assert.deepEqual(nodes, { unrelated: 'another-node', maintenance: 'fixture-node', 'maintenance --models': 'fixture-node', 'alerts check': 'fixture-node' });
  assert.ok(manifest.tasks.some(task => task.command === 'alerts check' && task.schedule && task.placement === 'selected-node'));
  const { taskRunsOnNode } = await import(pathToFileURL(path.join(process.env.TR_PACKAGE_ROOT, 'src/core/plugin-tasks.mjs')));
  for (const task of manifest.tasks) {
    assert.equal(taskRunsOnNode(task, { task_nodes: nodes }, { hostname: 'fixture-node' }), true);
    assert.equal(taskRunsOnNode(task, { task_nodes: nodes }, { hostname: 'other-node' }), false);
  }
  assert.ok(!manifest.cli.subcommands.find(command => command.name === 'learn').args.some(arg => arg.flag === '--emit'));
  await assert.rejects(setupIntegrations({ ...options, node: 'unknown' }), /not recorded/);
});

test('maintenance attempts every missing harness, reports each failure and retries only stale sources', async t => {
  const directory = fixture(t), calls = [];
  let fail = true;
  const fetchImpl = async url => {
    calls.push(url.href);
    if (url.hostname === 'api.github.com') {
      const source = DOC_SOURCES.find(row => url.pathname.includes(row.repo || 'not-a-repo'));
      return new Response(JSON.stringify({ tree: [{ type: 'blob', path: `${source.directories[0]}guide.md` }] }));
    }
    if (url.hostname === 'antigravity.google' && fail) return new Response('down', { status: 503 });
    return new Response('# Official reference\nThis fixture contains a complete source page.');
  };
  const first = await maintainDocumentation({ directory, fetchImpl });
  assert.equal(first.ok, false);
  assert.equal(first.refresh.length, 19);
  assert.deepEqual(first.refresh.map(row => row.id).sort(), DOC_SOURCES.map(row => row.id).sort());
  assert.deepEqual(first.pending, ['agy']);
  assert.match(first.refresh.find(row => row.id === 'agy').error, /503/);
  assert.ok(documentationStatus({ directory }).agents.every(row => row.lastAttempt));
  fail = false; calls.length = 0;
  const second = await maintainDocumentation({ directory, fetchImpl });
  assert.equal(second.ok, true);
  assert.equal(second.coverage_complete, true);
  assert.deepEqual(second.refresh.map(row => row.id), ['agy']);
  assert.equal(calls.length, 1);
  calls.length = 0;
  assert.equal((await maintainDocumentation({ directory, fetchImpl })).ok, true);
  assert.equal(calls.length, 0);
});

test('maintenance retains setup, gate and documentation failures without skipping later owners', async () => {
  const calls = [];
  const result = await maintainIntegrations({}, {
    setup: async () => { calls.push('setup'); throw new Error('connect failed'); },
    gates: async () => { calls.push('gates'); return { ok: false, error: 'gate failed' }; },
    docs: async () => { calls.push('docs'); return { ok: false, pending: ['muse'] }; },
  });
  assert.deepEqual(calls, ['setup', 'gates', 'docs']);
  assert.equal(result.ok, false);
  assert.match(result.setup.error, /connect failed/);
  assert.equal(result.gates.ok, false);
  assert.deepEqual(result.docs.pending, ['muse']);
  assert.equal((await maintainIntegrations({}, Object.fromEntries(['setup','gates','docs'].map(key => [key, async () => ({ ok: true })])))).ok, true);
});
