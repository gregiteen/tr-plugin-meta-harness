import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { beginWorkspaceRemoval, claimWorkspaces, workspaceOwnership } from '../src/workspace-ownership.mjs';
import { provideDependencies } from '../src/worktree.mjs';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-ownership-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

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
