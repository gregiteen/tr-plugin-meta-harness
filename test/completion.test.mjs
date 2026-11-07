import test, { mock } from 'node:test';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adapterPath, validateCustomAdapter, loadCustomAdapters, getCustomAdaptersDirs, totalRecallBootstrap } from '../src/worker.mjs';
import { refreshDocumentation, documentationStatus } from '../src/documentation.mjs';
import { executeCommand } from '../src/executor.mjs';
import { readReceipts } from '../src/learner.mjs';
import { parseArguments, run } from '../cli.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-completion-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('adapter declarations reject traversal, symlinks and unsafe credential contracts', t => {
  const root = fixture(t);
  for (const id of ['../outside', '/absolute', '.', 'UPPER', 'two/parts']) assert.throws(() => adapterPath(root, id), /identifier/);
  fs.writeFileSync(path.join(root, 'outside.json'), '{}');
  fs.symlinkSync(path.join(root, 'outside.json'), path.join(root, 'custom.json'));
  assert.throws(() => adapterPath(root, 'custom'), /symbolic/);
  assert.throws(() => validateCustomAdapter({ id: 'custom', binary: 'custom', credentials: { TOKEN: ['secret\nvalue'] } }), /auth-store/);
  assert.throws(() => validateCustomAdapter({ id: 'custom', binary: 'custom', docs: 'http://example.invalid/docs' }), /HTTPS/);
});

test('custom adapters preserve scoped auth/credentials and use their declared documentation', async t => {
  const directory = fixture(t), registry = getCustomAdaptersDirs()[0];
  fs.mkdirSync(registry, { recursive: true });
  const file = adapterPath(registry, 'example-runner');
  t.after(() => fs.rmSync(file, { force: true }));
  const spec = { id: 'example-runner', binary: 'example-runner', args: ['run'], input: 'stdin', auth: ['login', 'status'], credentials: { EXAMPLE_TOKEN: ['EXAMPLE_DEVELOPER_TOKEN'] }, docs: 'https://docs.example.invalid/cli' };
  fs.writeFileSync(file, JSON.stringify(spec));
  const loaded = loadCustomAdapters().find(item => item.id === spec.id);
  assert.deepEqual(loaded.credentials, spec.credentials);
  assert.deepEqual(loaded.auth, spec.auth);
  const report = await refreshDocumentation({ agent: spec.id, directory, fetchImpl: async () => new Response('# CLI reference\nThe operator-declared runner accepts task input on stdin.') });
  assert.equal(report.ok, true);
  assert.equal(documentationStatus({ agent: spec.id, directory }).ok, true);
  fs.writeFileSync(file, JSON.stringify({ ...spec, docs: 'https://docs.example.invalid/changed' }));
  assert.equal(documentationStatus({ agent: spec.id, directory }).ok, false, 'a different source URL cannot reuse a fresh old cache');
});

test('dispatch bootstrap keeps mandatory context inline and complete inventories available without inflating task context', async t => {
  const root = fixture(t), calls = [];
  fs.writeFileSync(path.join(root, 'total-recall'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const probe = async (_binary, args) => {
    calls.push(args);
    const value = args[0] === 'context' ? { ready: true, context: 'MANDATORY RULE\nTASK RELEVANT KNOWLEDGE' }
      : args[0] === 'preflight' ? { ok: true, receipt: path.join(root, 'receipt.json') }
      : args[0] === 'plugin' || args[0] === 'composable-cli' ? { commands: Array.from({ length: 1000 }, (_, i) => ({ verb: `command-${i}`, description: 'Detailed discoverable command metadata.' })) }
      : { ok: true, directory: root };
    return { exitCode: 0, stdout: args[0] === '--help' ? 'Complete CLI reference '.repeat(1000) : JSON.stringify(value) };
  };
  const prompt = await totalRecallBootstrap({ agent: 'codex', cwd: root, prompt: 'Inspect context', bootstrapDirectory: root }, { probe, env: { PATH: root, HOME: root } });
  assert.match(prompt, /MANDATORY RULE/);
  assert.match(prompt, /TASK RELEVANT KNOWLEDGE/);
  assert.ok(prompt.length < 3000, 'catalog size cannot expand the inline task prompt');
  const reference = JSON.parse(fs.readFileSync(path.join(root, 'cli-reference.json'), 'utf8'));
  assert.equal(reference.plugins.commands.length, 1000);
  assert.equal(reference.commands.commands.length, 1000);
  assert.equal(calls.find(args => args[0] === 'context').includes('--budget'), false, 'honor configured task assembly budget');
  assert.ok(calls.some(args => args[0] === 'preflight' && args[1] === 'ack'));
});

test('bootstrap stops on a missing acknowledgement even when the CLI exits zero', async t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'total-recall'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  for (const reply of ['{}', '{"ok":false,"receipt":"/fake"}', 'not-json']) {
    const calls = [];
    const probe = async (_binary, args) => {
      calls.push(args[0]);
      return { exitCode: 0, stdout: args[0] === 'context' ? '{"ready":true,"context":"rule"}' : reply };
    };
    await assert.rejects(totalRecallBootstrap({ agent: 'codex', cwd: root, prompt: 'task' }, { probe, env: { PATH: root } }), /preflight/);
    assert.deepEqual(calls, ['context', 'preflight']);
  }
});

test('agent-mediated plugin commands pass through the common execution receipt boundary', async t => {
  const root = fixture(t), before = (await readReceipts()).length;
  const plugin = { valid: true, manifest: { cli: { command: 'example', subcommands: [{ name: 'inspect', effect: 'read' }] } } };
  const result = await executeCommand({ plugin, subcommand: 'inspect', execution: { agent: 'codex', node: 'local', cwd: root, permissions: { read: true } } }, {
    worker: async () => ({ ok: true, response: 'Actual command output', model: 'reported-by-runner', exitCode: 0, finishedReason: 'turn.completed' }),
  });
  assert.equal(result.ok, true);
  const receipts = await readReceipts();
  assert.equal(receipts.length, before + 1);
  assert.equal(receipts.at(-1).role, 'Command');
  assert.equal(receipts.at(-1).model, 'reported-by-runner');
  assert.equal(receipts.at(-1).exitCode, 0);
  assert.equal(receipts.at(-1).finishedReason, 'turn.completed');
});

test('thread titles exclude option values and routing options remain explicit', () => {
  const parsed = parseArguments(['threads', 'create', 'Inspect task', '--platform', 'codex', '--branch', 'topic', '--node', 'build-box']);
  assert.deepEqual(parsed.positional, ['create', 'Inspect task']);
  assert.equal(parsed.value('--node'), 'build-box');
  assert.equal(parseArguments(['route', 'Task', '--allow-unknown-auth']).has('--allow-unknown-auth'), true);
});

test('help takes precedence over executable background flags without spawning a process', async () => {
  const spawn = mock.method(childProcess, 'spawn', () => { throw new Error('Help tried to spawn'); });
  const output = mock.method(console, 'log', () => {});
  syncBuiltinESMExports();
  try {
    await run(['node', 'total-recall', 'meta-harness', 'route', 'Task', '--execute', '--background', '--help']);
    assert.equal(spawn.mock.callCount(), 0);
    assert.match(output.mock.calls[0].arguments[0], /Usage:/);
  } finally { spawn.mock.restore(); output.mock.restore(); syncBuiltinESMExports(); }
});
