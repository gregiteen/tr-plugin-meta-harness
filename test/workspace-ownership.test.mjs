import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beginWorkspaceRemoval, claimWorkspaces, workspaceOwnership } from '../src/workspace-ownership.mjs';
import { createWorktree, provideDependencies, removeWorktree } from '../src/worktree.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-ownership-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('worktree disposal retries transient directory removal errors', t => {
  const source = fixture(t);
  const git = (...args) => execFileSync('git', args, { cwd: source, stdio: 'pipe' });
  git('init');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', 'Fixture');
  const worktree = createWorktree(source);
  const realRemove = fs.rmSync;
  const remove = t.mock.method(fs, 'rmSync', (target, options) => realRemove(target, options));
  try {
    removeWorktree(source, worktree);
  } finally {
    remove.mock.restore();
  }

  const operation = remove.mock.calls.find(call => call.arguments[0] === worktree);
  assert.equal(operation?.arguments[1]?.recursive, true);
  assert.ok(operation.arguments[1].maxRetries > 0);
  assert.equal(fs.existsSync(worktree), false);
  assert.deepEqual(workspaceOwnership().workspaces, []);
});

test('dependency provisioning protects the checkout and dependency source', t => {
  const root = fixture(t);
  const source = fs.mkdtempSync(path.join(root, 'source-'));
  const worktree = fs.mkdtempSync(path.join(root, 'worktree-'));
  fs.writeFileSync(path.join(worktree, 'package.json'), '{}');
  fs.writeFileSync(path.join(worktree, 'package-lock.json'), '{}');
  assert.deepEqual(workspaceOwnership().workspaces, []);
  const result = provideDependencies(source, worktree, { run(command) {
    assert.equal(command, 'npm');
    assert.deepEqual(workspaceOwnership(), { ok: true, version: 1, workspaces: [source, worktree] });
    return { status: 0 };
  } });
  assert.equal(result.action, 'installed');
  assert.deepEqual(workspaceOwnership().workspaces, []);
  assert.throws(() => provideDependencies(source, worktree, { run() { throw new Error('install failed'); } }), /install failed/);
  assert.deepEqual(workspaceOwnership().workspaces, []);
});

test('invalid live ownership fails the inventory and an exited owner is ignored', t => {
  const directory = fixture(t);
  const release = claimWorkspaces([directory], directory);
  const [name] = fs.readdirSync(directory);
  fs.writeFileSync(path.join(directory, name), '{');
  assert.throws(() => workspaceOwnership({ directory }), SyntaxError);
  assert.deepEqual(workspaceOwnership({ directory, isAlive: () => false }).workspaces, []);
  release();
  assert.deepEqual(workspaceOwnership({ directory }).workspaces, []);
});

test('a new process publishes ownership and waits for an intersecting removal', { timeout: 15000 }, async t => {
  const root = fixture(t);
  const workspace = fs.mkdirSync(path.join(root, 'checkout'), { recursive: true });
  const records = path.join(root, 'records');
  const finishRemoval = beginWorkspaceRemoval(workspace, records);
  const program = `
    import { claimWorkspaces } from ${JSON.stringify(new URL('../src/workspace-ownership.mjs', import.meta.url).href)};
    const release = claimWorkspaces([${JSON.stringify(workspace)}], ${JSON.stringify(records)});
    process.stdout.write('ready');
    release();
  `;
  const worker = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'inherit'] });
  const completed = once(worker, 'close');
  let output = '';
  worker.stdout.on('data', chunk => { output += chunk; });
  try {
    const deadline = Date.now() + 5000;
    while (workspaceOwnership({ directory: records }).workspaces.length === 0 && Date.now() < deadline) await delay(20);
    assert.deepEqual(workspaceOwnership({ directory: records }).workspaces, [workspace]);
    assert.equal(output, '');
    finishRemoval();
    assert.deepEqual(await completed, [0, null]);
    assert.equal(output, 'ready');
    assert.deepEqual(workspaceOwnership({ directory: records }).workspaces, []);
  } finally {
    finishRemoval();
    if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    await completed;
  }
});

const systemMonitor = process.env.TR_TEST_SYSTEM_MONITOR_CLEANUP;
test('System Monitor discovers the linked owner and protects its claimed checkout', { skip: !systemMonitor }, async t => {
  const { cleanup } = await import(pathToFileURL(systemMonitor));
  const root = fixture(t);
  const brainDir = path.join(root, 'brain');
  const plugins = path.join(brainDir, 'plugins');
  fs.mkdirSync(plugins, { recursive: true });
  const checkout = fs.mkdirSync(path.join(root, 'checkout'), { recursive: true });
  const modules = fs.mkdirSync(path.join(checkout, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(modules, 'fixture.js'), 'export {};\n');
  fs.symlinkSync(fileURLToPath(new URL('../', import.meta.url)), path.join(plugins, 'meta-harness'));
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'test checkout', '--allow-empty');
  const plan = () => cleanup({
    brainDir, home: root, tmpDir: root, extraRoots: [checkout], dryRun: true, runningPaths: [],
    now: new Date(Date.now() + 10 * 24 * 60 * 60_000), freeFn: () => 80 * 1024 ** 3,
  });
  assert.equal(plan().node_modules.find(item => item.repo === checkout)?.action, 'remove');
  const release = claimWorkspaces([checkout], path.join(brainDir, 'config', 'meta-harness', 'workspace-ownership'));
  try {
    const checked = plan();
    assert.deepEqual(checked.errors, []);
    const item = checked.node_modules.find(row => row.repo === checkout);
    assert.equal(item?.action, 'keep');
    assert.equal(item?.reason, 'owned by a managed workspace');
    assert.ok(fs.existsSync(modules));
  } finally { release(); }
});


test('worktree cleanup preserves locked and unrelated directories when Git refuses removal', t => {
  const source = fixture(t);
  const git = (...args) => execFileSync('git', args, { cwd: source, stdio: 'pipe' });
  git('init');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-m', 'Fixture');
  const worktree = createWorktree(source);
  const unrelated = fixture(t);
  fs.writeFileSync(path.join(worktree, 'retained.txt'), 'keep');
  fs.writeFileSync(path.join(unrelated, 'retained.txt'), 'keep');
  git('worktree', 'lock', worktree);
  try {
    assert.throws(() => removeWorktree(source, worktree), /Removing a worktree failed/);
    assert.equal(fs.readFileSync(path.join(worktree, 'retained.txt'), 'utf8'), 'keep');
    assert.throws(() => removeWorktree(source, unrelated), /unregistered or primary/);
    assert.equal(fs.readFileSync(path.join(unrelated, 'retained.txt'), 'utf8'), 'keep');
    assert.throws(() => removeWorktree(source, source), /unregistered or primary/);
  } finally {
    git('worktree', 'unlock', worktree);
    removeWorktree(source, worktree);
  }
});
