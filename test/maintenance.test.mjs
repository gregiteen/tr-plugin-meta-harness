import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setupIntegrations } from '../src/setup.mjs';
import { maintainIntegrations } from '../src/maintenance.mjs';
import { DOC_SOURCES, maintainDocumentation, documentationStatus } from '../src/documentation.mjs';
import { runDocumentationCommand } from '../src/documentation-authority.mjs';
import { readPeerMetaHarness } from '../src/executor.mjs';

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
  assert.deepEqual(nodes, { unrelated: 'another-node', maintenance: 'fixture-node', 'maintenance --models': 'fixture-node', 'maintenance --harnesses': 'fixture-node', 'alerts check': 'fixture-node' });
  assert.ok(manifest.tasks.some(task => task.command === 'alerts check' && task.schedule && task.placement === 'selected-node'));
  // The automations scheduler runs a selected-node task only on the node recorded for its exact command.
  for (const task of manifest.tasks.filter(task => task.command !== 'usage-drain')) {
    assert.equal(task.placement, 'selected-node', task.command);
    assert.equal(nodes[task.command], 'fixture-node', task.command);
  }
  assert.equal(manifest.tasks.find(task => task.command === 'maintenance')?.schedule, '0 4 * * 0');
  assert.equal(manifest.tasks.find(task => task.command === 'maintenance --models')?.schedule, '0 3 * * 0');
  assert.equal(manifest.tasks.find(task => task.command === 'usage-drain')?.schedule, '*/30 * * * *');
  assert.equal(nodes['usage-drain'], undefined, 'a local queue is serviced on its owning node');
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

test('documentation follows the recorded authority for both direct callers and maintenance', async () => {
  const node = { hostname: 'main.mesh.test', ip: '100.64.0.2', online: true, self: false };
  const mesh = { findMeshNode: name => name === node.hostname ? node : null };
  const modules = {
    'plugin-loader': { getPlugin: () => ({ valid: true }) },
    'plugin-store': { readPluginRecord: () => ({ task_nodes: { maintenance: node.hostname } }) },
    mesh,
  };
  const load = async name => modules[name];
  const localIdentity = async () => node.self ? { hostname: node.hostname, ips: [node.ip] } : null;
  const calls = [];
  const peer = async (target, args, settings) => {
    calls.push([target, args, settings]);
    return { ok: true };
  };
  const commands = { 'docs-search': () => assert.fail('peer search must not read a local cache'), maintenance: () => assert.fail('peer must not refresh a local cache') };
  const query = "quote's $(literal)";
  assert.deepEqual(await runDocumentationCommand('docs-search', { agent: 'claude', query }, { load, localIdentity, peer, commands }),
    { ok: true, sourceNode: node.hostname, remote: true });
  await runDocumentationCommand('maintenance', {}, { load, localIdentity, peer, commands });
  assert.deepEqual(calls[0][1], ['docs-search', '--agent', 'claude', '--query', query]);
  assert.deepEqual(calls[0][2].env, ['TR_METAHARNESS_DOCS_AUTHORITY_ONLY=1']);
  assert.deepEqual(calls[1][1], ['docs-ensure']);
  await assert.rejects(runDocumentationCommand('docs-search', { query }, { load, localIdentity, peer, commands, authorityOnly: true }), /cannot verify itself/);
  node.self = true;
  const ownCommands = { 'docs-search': options => ({ matches: [options.query] }) };
  assert.deepEqual(await runDocumentationCommand('docs-search', { query }, { load, localIdentity, peer, commands: ownCommands, authorityOnly: true }),
    { matches: [query], sourceNode: node.hostname });
  assert.equal(calls.length, 2);
});

test('a remote documentation error is preserved and argument text stays quoted', async () => {
  const node = { hostname: 'main.mesh.test', ip: '100.64.0.2', online: true };
  const error = { ok: false, error: 'cache is stale' };
  const mesh = { execMeshCommand(ip, command) {
    assert.equal(ip, node.ip);
    assert.match(command, /'one'\\''s \$\(literal\)'/);
    return { success: false, exitCode: 1, stdout: JSON.stringify(error) };
  } };
  assert.deepEqual(await readPeerMetaHarness(node, ['docs-search', '--query', "one's $(literal)"], { mesh }), error);
  await assert.rejects(readPeerMetaHarness({ ...node, online: false }, ['docs-status'], { mesh }), /unavailable/);
});
