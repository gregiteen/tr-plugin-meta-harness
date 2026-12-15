import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  discoverHarnessProviderManifests,
  loadHarnessProviders,
  hydrateHarnessProviders,
  clearHarnessProviderCache,
} from '../src/harness-providers.mjs';
import {
  get as getGateAdapter,
  loadPluginGateAdapters,
  resetGateAdapters,
} from '../src/gate-adapters/index.mjs';
import {
  getActiveAdapters,
  registerPluginExecutionAdapters,
  clearPluginExecutionAdapters,
} from '../src/worker.mjs';
import {
  createPreferencesStore,
  createWorkflowsStore,
} from '../capability/harness-plugin-kit.mjs';

function makeTempDir(t, prefix = 'tr-harness-provider-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('discoverHarnessProviderManifests loads valid providers and ignores path traversal', async t => {
  const pluginsRoot = makeTempDir(t);

  // Valid plugin exporting harness provider
  const goodDir = path.join(pluginsRoot, 'agy');
  fs.mkdirSync(path.join(goodDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(goodDir, 'plugin.json'), JSON.stringify({
    id: 'agy',
    name: 'Antigravity',
    version: '1.0.0',
    harness: {
      id: 'agy',
      aliases: ['antigravity'],
      provider: './src/harness-provider.mjs',
      capabilities: { gate: true, execute: true, preferences: true, workflows: true },
    },
  }));
  fs.writeFileSync(path.join(goodDir, 'src', 'harness-provider.mjs'), `
    export const harnessProvider = {
      id: 'agy',
      name: 'Antigravity Plugin',
      aliases: ['antigravity'],
      gateAdapter: {
        id: 'agy',
        level: 'enforced',
        parse: () => ({ tool: 'ui' }),
        emit: () => ({ stdout: '{"decision":"allow"}\\n', exitCode: 0 }),
        install: () => ({ settings: null, added: [], removed: [] }),
        verify: () => ({ installed: true, exercised: true, level: 'enforced', fromPlugin: true }),
      },
      executionAdapter: {
        binary: 'agy',
        args: ['--mode', 'auto', '-p'],
        input: 'argument',
        docs: 'https://antigravity.google/docs/cli/reference',
      },
      connectSurface: {
        label: 'Antigravity',
        mode: 'symlink',
        target: '.agents/rules/AGENTS.md',
      },
      docSource: {
        index: 'https://antigravity.google/docs/cli/reference',
        prefix: 'https://antigravity.google/docs/',
      },
    };
  `);

  // Malicious plugin attempting path traversal outside its directory
  const badDir = path.join(pluginsRoot, 'evil');
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, 'plugin.json'), JSON.stringify({
    id: 'evil',
    version: '1.0.0',
    harness: { id: 'evil', provider: '../../outside.mjs' },
  }));

  t.after(() => {
    clearHarnessProviderCache();
    resetGateAdapters();
    clearPluginExecutionAdapters();
  });

  const manifests = discoverHarnessProviderManifests({ pluginDirs: [pluginsRoot] });
  assert.equal(manifests.length, 1);
  assert.equal(manifests[0].id, 'agy');

  const { providers, errors } = await loadHarnessProviders({ pluginDirs: [pluginsRoot], bustCache: true });
  assert.deepEqual(errors, []);
  assert.equal(providers.length, 1);
  assert.equal(providers[0].name, 'Antigravity Plugin');

  const reg = await loadPluginGateAdapters({ pluginDirs: [pluginsRoot], bustCache: true });
  assert.deepEqual(reg.registered, ['agy']);
  assert.equal(getGateAdapter('agy').verify().fromPlugin, true);
  assert.equal(getGateAdapter('antigravity').verify().fromPlugin, true);

  registerPluginExecutionAdapters(providers.map(p => p.executionAdapter).filter(Boolean));
  const active = getActiveAdapters().find(a => a.id === 'agy');
  assert.equal(active.fromPlugin, true);
});

test('harness-plugin-kit preferences store validates types, enums, defaults, and reset', t => {
  const stateDir = makeTempDir(t);
  const schema = [
    { name: 'defaultModel', type: 'string', default: 'gemini-4-neon-high' },
    { name: 'permissionMode', type: 'string', enum: ['auto', 'ask', 'strict'], default: 'auto' },
    { name: 'sandbox', type: 'boolean', default: true },
    { name: 'maxTurns', type: 'number', default: 25 },
  ];
  const store = createPreferencesStore('agy', schema, { stateDir });

  assert.equal(store.read().values.defaultModel, 'gemini-4-neon-high');
  assert.equal(store.read().values.sandbox, true);

  store.set('permissionMode', 'strict');
  store.set('sandbox', 'false');
  store.set('maxTurns', '40');
  const updated = store.read();
  assert.equal(updated.values.permissionMode, 'strict');
  assert.equal(updated.values.sandbox, false);
  assert.equal(updated.values.maxTurns, 40);

  assert.throws(() => store.set('permissionMode', 'invalid'), /must be one of/);
  assert.throws(() => store.set('unknownKey', 'x'), /Unknown preference/);

  store.reset('sandbox');
  assert.equal(store.read().values.sandbox, true);
  store.reset();
  assert.deepEqual(store.read().overrides, {});
});

test('harness-plugin-kit workflows store supports save, list, get, update, and delete', t => {
  const stateDir = makeTempDir(t);
  const store = createWorkflowsStore('agy', { stateDir });

  assert.deepEqual(store.list(), []);
  assert.throws(() => store.save({ id: 'bad id!', prompt: 'hi' }), /Invalid workflow id/);
  assert.throws(() => store.save({ id: 'empty-wf', prompt: '' }), /requires either/);

  const saved = store.save({
    id: 'pr-review',
    name: 'PR Review',
    description: 'Adversarial review of current branch',
    prompt: 'Review all changed files for bugs and security issues.',
    model: 'gemini-4-neon-high',
    tags: ['review', 'git'],
  });
  assert.equal(saved.id, 'pr-review');
  assert.equal(store.list().length, 1);
  assert.equal(store.get('pr-review').name, 'PR Review');

  const del = store.remove('pr-review');
  assert.equal(del.deleted, true);
  assert.equal(store.get('pr-review'), null);
});

test('hydrateHarnessProviders registers gate, execution, and doc providers in one call', async t => {
  const pluginsRoot = makeTempDir(t);
  const pluginDir = path.join(pluginsRoot, 'custom-h');
  fs.mkdirSync(path.join(pluginDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'plugin.json'), JSON.stringify({
    id: 'custom-h',
    name: 'Custom Harness',
    version: '1.0.0',
    harness: { id: 'custom-h', provider: './src/harness-provider.mjs' },
  }));
  fs.writeFileSync(path.join(pluginDir, 'src', 'harness-provider.mjs'), `
    export const harnessProvider = {
      id: 'custom-h',
      name: 'Custom Harness',
      gateAdapter: {
        id: 'custom-h',
        level: 'enforced',
        parse: () => ({ tool: 'other' }),
        emit: () => ({ stdout: '', exitCode: 0 }),
        install: () => ({ settings: null, added: [], removed: [] }),
        verify: () => ({ installed: true, exercised: true, level: 'enforced', fromHydrate: true }),
      },
      executionAdapter: {
        binary: 'custom-h',
        args: ['-p'],
        input: 'argument',
        docs: 'https://example.com/docs',
      },
      docSource: {
        index: 'https://example.com/docs',
        prefix: 'https://example.com/',
      },
    };
  `);

  t.after(() => {
    clearHarnessProviderCache();
    resetGateAdapters();
    clearPluginExecutionAdapters();
  });

  const hydrated = await hydrateHarnessProviders({ pluginDirs: [pluginsRoot], bustCache: true });
  assert.equal(hydrated.hydrated, 1);
  assert.deepEqual(hydrated.providers, ['custom-h']);
  assert.equal(getGateAdapter('custom-h').verify().fromHydrate, true);
  assert.equal(getActiveAdapters().some(a => a.id === 'custom-h' && a.fromPlugin), true);
});
