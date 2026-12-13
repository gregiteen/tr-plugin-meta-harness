import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { spawnAgent, executeProcessTask, loadAgentState, updateAgentRecord, getAgentLogs, killAgent, recordStoppedAgent, buildRemoteSpawnCommand } from '../src/process-manager.mjs';
import { attachTestRemote, approveReview } from './git-remote-fixture.mjs';

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function fixture(write = false) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'managed-process-'));
  if (write) {
    git(cwd, ['init', '-q']);
    git(cwd, ['config', 'user.name', 'Fixture']); git(cwd, ['config', 'user.email', 'fixture@example.invalid']);
    fs.writeFileSync(path.join(cwd, 'source.txt'), 'original\n');
    git(cwd, ['add', '.']); git(cwd, ['commit', '-qm', 'fixture']);
  }
  const id = `agent-codex-${crypto.randomUUID()}`;
  updateAgentRecord(id, { harness: 'codex', status: 'running', cwd, task: 'fixture task' });
  return { id, harness: 'codex', task: 'fixture task', cwd, options: { write } };
}

test('managed read-only work reaches common dispatch with original context and explicit auth', async () => {
  const job = fixture();
  try {
    const result = await executeProcessTask(job, { dispatch: async (request, metadata) => {
      assert.equal(request.contextCwd, job.cwd);
      assert.equal(request.permissions.write, false);
      assert.equal(request.allowUnknownAuth, false);
      assert.equal(metadata.role, 'Process');
      return { ok: true, exitCode: 0, response: 'fixture response',
        toolResults: [{ tool: 'shell', status: 'completed', exitCode: 0, output: 'actual output' }],
        toolExecutionVerified: true, commandExecutionVerified: true };
    } });
    assert.equal(result.status, 'completed');
    assert.equal(result.toolResults[0].output, 'actual output');
    assert.equal(result.toolExecutionVerified, true);
    const state = loadAgentState().find(record => record.id === job.id);
    assert.equal(state.result, 'fixture response');
    assert.equal(state.toolResults, undefined);
  } finally { fs.rmSync(job.cwd, { recursive: true, force: true }); }
});

test('writing processes isolate changes, publish the reviewed commit, and remove the job branch', async t => {
  const job = fixture(true);
  const { remoteGit } = attachTestRemote(t, job.cwd);
  let directory;
  try {
    const result = await executeProcessTask(job, { reviewFn: approveReview, dispatch: async request => {
      directory = request.cwd;
      assert.notEqual(directory, job.cwd);
      assert.equal(request.isolated, true);
      fs.writeFileSync(path.join(directory, 'source.txt'), 'agent change\n');
      return { ok: true, exitCode: 0, response: 'done' };
    } });
    assert.equal(result.status, 'completed');
    assert.match(result.branch, /^meta-harness\/agent-/);
    assert.equal(remoteGit('show', 'HEAD:source.txt'), 'agent change\n');
    assert.equal(git(job.cwd, ['branch', '--list', 'meta-harness/*']), '');
    assert.equal(fs.readFileSync(path.join(job.cwd, 'source.txt'), 'utf8'), 'original\n');
    assert.equal(fs.existsSync(directory), false);
  } finally { fs.rmSync(job.cwd, { recursive: true, force: true }); }
});

test('remote completion logs reconcile status without storing tool output in local state', async () => {
  const id = `agent-pi-${crypto.randomUUID()}`;
  updateAgentRecord(id, { harness: 'pi', remote: true, node: 'peer', cwd: '/workspace', status: 'running' });
  const terminal = { id, status: 'completed', exitCode: 0, endedAt: new Date().toISOString(),
    toolResults: [{ tool: 'read', status: 'completed', output: '/bin/sh' }] };
  const logs = `diagnostic\n${JSON.stringify(terminal)}\n${JSON.stringify({ ...terminal, id: 'different-job' })}\n`;
  const executeOnNode = async () => ({ ok: true, stdout: JSON.stringify({ logs }) });
  assert.equal(await getAgentLogs(id, 20, { executeOnNode }), logs);
  const state = loadAgentState().find(record => record.id === id);
  assert.equal(state.status, 'completed');
  assert.equal(state.exitCode, 0);
  assert.equal(state.endedAt, terminal.endedAt);
  assert.equal(state.toolResults, undefined);
});

for (const failure of ['refusal', 'exception', 'checkpoint']) {
  test('preserves writing checkout after ' + failure, async () => {
    const job = fixture(true);
    let directory;
    try {
      const base = git(job.cwd, ['rev-parse', 'HEAD']);
      const result = await executeProcessTask(job, {
        dispatch: async request => {
          directory = request.cwd;
          fs.writeFileSync(path.join(directory, 'source.txt'), 'retained');
          fs.mkdirSync(path.join(directory, '.agent', 'scratch'), { recursive: true });
          fs.writeFileSync(path.join(directory, '.agent', 'scratch', 'fixture.txt'), 'unique fixture');
          if (failure === 'exception') throw new Error('fixture dispatch failure');
          return failure === 'refusal' ? { ok: false, error: 'fixture gate failed', sessionId: 'fixture-session' } : { ok: true };
        },
        commitAll: () => { throw new Error('fixture checkpoint failure'); },
        removeWorktree: () => assert.fail('failed work must not be removed'),
        deleteBranch: () => assert.fail('failed branch must not be deleted'),
        reviewFn: () => assert.fail('failed work must not be published'),
      });
      assert.equal(result.status, 'failed');
      assert.equal(result.needsRecovery, true);
      assert.equal(result.worktreePath, directory);
      assert.equal(result.baseCommit, base);
      assert.equal(result.branch, 'meta-harness/' + job.id);
      assert.equal(git(job.cwd, ['rev-parse', result.branch]), base);
      assert.equal(fs.readFileSync(path.join(directory, 'source.txt'), 'utf8'), 'retained');
      assert.equal(fs.readFileSync(path.join(directory, '.agent', 'scratch', 'fixture.txt'), 'utf8'), 'unique fixture');
      if (failure === 'refusal') assert.equal(result.sessionId, 'fixture-session');
      const state = loadAgentState().find(record => record.id === job.id);
      assert.equal(state.needsRecovery, true);
      const cancelled = recordStoppedAgent(state);
      assert.equal(cancelled.status, 'killed');
      assert.equal(cancelled.cancelled, true);
      assert.equal(cancelled.needsRecovery, true);
      assert.equal(cancelled.worktreePath, directory);
      assert.equal(cancelled.branch, result.branch);
      assert.equal(fs.readFileSync(path.join(directory, 'source.txt'), 'utf8'), 'retained');
    } finally {
      const { removeWorktree, deleteBranch } = await import('../src/worktree.mjs');
      if (directory && fs.existsSync(directory)) removeWorktree(job.cwd, directory);
      deleteBranch(job.cwd, 'meta-harness/' + job.id);
      fs.rmSync(job.cwd, { recursive: true, force: true });
    }
  });
}

test('cleanup failure retains the checkout identity and cannot report completion', async () => {
  const job = fixture(true);
  let directory;
  try {
    const result = await executeProcessTask(job, {
      dispatch: async request => { directory = request.cwd; return { ok: true, response: 'done' }; },
      removeWorktree: () => { throw new Error('fixture checkout is locked'); },
    });
    assert.equal(result.status, 'failed');
    assert.match(result.error, /cleanup failed.*locked/);
    assert.equal(result.worktreePath, directory);
    assert.ok(result.branch);
  } finally {
    const { removeWorktree, deleteBranch } = await import('../src/worktree.mjs');
    if (directory) removeWorktree(job.cwd, directory);
    deleteBranch(job.cwd, `meta-harness/${job.id}`);
    fs.rmSync(job.cwd, { recursive: true, force: true });
  }
});

test('detached spawn errors are handled before returning and stored as failure', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'spawn-error-'));
  try {
    await assert.rejects(spawnAgent('codex', 'fixture', { cwd, write: false }, {
      spawn: () => { const child = new EventEmitter(); queueMicrotask(() => child.emit('error', new Error('fixture spawn failed'))); return child; },
    }), /fixture spawn failed/);
    assert.equal(loadAgentState().find(record => record.cwd === cwd).status, 'failed');
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('managed worker argv and environment contain no task or provider credentials', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'spawn-boundary-'));
  const saved = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'unrelated-fixture';
  try {
    let argv, environment, input;
    const result = await spawnAgent('codex', 'private fixture task', { cwd, write: false }, {
      identity: () => ({ hash: 'fixture-process-identity' }),
      spawn: (_binary, args, options) => {
        argv = args; environment = options.env;
        const child = new EventEmitter(); child.pid = 999999991; child.unref = () => {};
        child.stdin = new EventEmitter(); child.stdin.end = text => { input = JSON.parse(text); };
        queueMicrotask(() => child.emit('spawn'));
        return child;
      },
    });
    assert.equal(argv.includes('private fixture task'), false);
    assert.equal(environment.OPENAI_API_KEY, undefined);
    assert.equal(environment.TR_SECRETS_PASSWORD, undefined);
    assert.equal(input.options.allowUnknownAuth, false);
    assert.equal(input.task, 'private fixture task');
    updateAgentRecord(result.id, { status: 'completed' });
  } finally { if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved; fs.rmSync(cwd, { recursive: true, force: true }); }
});

test('process manager refuses an unrelated PID and log path', async () => {
  const job = fixture();
  try {
    updateAgentRecord(job.id, { pid: process.pid, processIdentity: 'not-this-worker', logFile: '/etc/passwd' });
    await assert.rejects(killAgent(job.id), /identity cannot be verified/);
    await assert.rejects(getAgentLogs(job.id), /Invalid managed log path/);
  } finally { updateAgentRecord(job.id, { status: 'completed' }); fs.rmSync(job.cwd, { recursive: true, force: true }); }
});

test('remote process failure is not recorded as a successful spawn', async () => {
  let called = false;
  await assert.rejects(spawnAgent('codex', 'fixture', { node: 'remote-fixture' }, { executeOnNode: async () => { called = true; } }), /explicit absolute workspace/);
  assert.equal(called, false);
  await assert.rejects(spawnAgent('codex', 'fixture', { cwd: '/fixture/work', node: 'remote-fixture' }, {
    executeOnNode: async (_node, request) => { assert.deepEqual(request.argv.slice(0, 4), ['total-recall', 'meta-harness', 'process', 'spawn']); return { ok: false, error: 'fixture remote owner failed' }; },
  }), /remote owner failed/);
  const command = buildRemoteSpawnCommand('codex', "task's $HOME", { cwd: '/fixture/a b', allowUnknownAuth: true });
  assert.ok(command.startsWith("'total-recall' 'meta-harness' 'process' 'spawn'"));
  assert.ok(command.includes("'--allow-unknown-auth'"));
});
