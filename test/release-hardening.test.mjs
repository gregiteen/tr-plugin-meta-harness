import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { classifyWithDecision, routeTask } from '../src/router.mjs';
import { dispatchWithReceipt } from '../src/dispatch.mjs';
import { dispatchAgent } from '../src/worker.mjs';
import { runQualityGate } from '../src/gate.mjs';
import { coordinateTask } from '../src/coordinator.mjs';
import { forwardRemoteOperation } from '../src/remote-operation.mjs';
import { attachTestRemote } from './git-remote-fixture.mjs';

const tmp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const repo = () => {
  const cwd = tmp('hardening-repo-');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'a\n'); git('add', '.'); git('commit', '-qm', 'init');
  return { cwd, git };
};
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('learn rejects the removed emit flag through the CLI without calling the memory owner', async () => {
  const entry = new URL('../cli.mjs', import.meta.url).href;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `import {run} from ${JSON.stringify(entry)};await run(['node','tr','meta-harness','learn','--emit','--json']);`], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, result: JSON.parse(output) }));
  });
  assert.equal(result.code, 1);
  assert.match(result.result.error, /learn --emit was removed/);
});

test('--jev sends real question text with per-option criteria and surfaces the owner failure', () => {
  let questions;
  const decided = classifyWithDecision('fix a typo', args => { questions = JSON.parse(args[args.indexOf('--questions') + 1]); return JSON.stringify({ ok: true, answers: { complexity: { choice: 'local', confidence: 0.9 } } }); });
  assert.equal(decided.tier, 'local');
  assert.ok(questions.complexity.instructions);
  assert.equal(questions.complexity.prompt, undefined);
  assert.deepEqual(Object.keys(questions.complexity.criteria), ['local', 'budget', 'frontier']);
  assert.throws(() => classifyWithDecision('x', () => JSON.stringify({ ok: false, error: 'Decision request failed' })), /Decision request failed/);
});

test('a finished result survives a failed receipt and reports it', async () => {
  const result = await dispatchWithReceipt({ agent: 'claude', cwd: '/tmp', prompt: 'p' }, { dispatchFn: async () => ({ ok: true, response: 'done' }), record: async () => { throw new Error('store locked'); } });
  assert.equal(result.ok, true);
  assert.equal(result.response, 'done');
  assert.equal(result.receiptError, 'store locked');
});

test('an oversized prompt is not charged to the harness', async () => {
  await assert.rejects(dispatchAgent({ agent: 'claude', cwd: process.cwd(), prompt: 'x'.repeat(70000) }), error => error.code === 'NOT_READY' && /70000 bytes/.test(error.message));
});

test('a gate does not block other work in the same process', async () => {
  const directory = tmp('hardening-gate-');
  const bin = path.join(directory, 'fake-total-recall');
  fs.writeFileSync(bin, '#!/bin/sh\nsleep 0.4\necho \'{"ok":true}\'\n', { mode: 0o755 });
  const previous = process.env.TOTAL_RECALL_BIN;
  process.env.TOTAL_RECALL_BIN = bin;
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 20);
  try {
    const gate = await runQualityGate(directory);
    assert.equal(gate.status, 'passed');
    assert.ok(ticks >= 5, `event loop ran ${ticks} times during the gate`);
  } finally {
    clearInterval(timer);
    if (previous === undefined) delete process.env.TOTAL_RECALL_BIN; else process.env.TOTAL_RECALL_BIN = previous;
  }
});

test('a long Architect reply is bounded before it reaches later prompts', async t => {
  const { cwd } = repo();
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  attachTestRemote(t, cwd);
  const prompts = {};
  const result = await coordinateTask('bounded blueprint', { execute: true, cwd, availableHarnesses: ['claude', 'agy', 'codex'], subagents: false, dispatchFn: async req => {
    const role = req.prompt.match(/\[ROLE: ([A-Z ]+)\]/)?.[1];
    prompts[role] = req.prompt;
    if (role === 'ARCHITECT') return { ok: true, response: 'b'.repeat(80000) };
    if (role === 'IMPLEMENTER') { fs.writeFileSync(path.join(req.cwd, 'b.txt'), 'b\n'); return { ok: true, response: 'done' }; }
    return { ok: true, response: '{"verdict":"PASS","findings":[]}' };
  } });
  assert.equal(result.ok, true);
  assert.ok(prompts.IMPLEMENTER.length < 25000);
  assert.ok(prompts['INDEPENDENT VERIFIER'].length < 60000);
  assert.match(prompts.IMPLEMENTER, /Blueprint shortened/);
});

test('plan-only routing on a node chooses from that node, not this machine', async () => {
  const route = await routeTask('Fix a bug in the parser', {
    node: 'peer-node', openRouterKey: null, openRouterManagementKey: null,
    fleet: () => ({ ok: true, nodes: [{ hostname: 'peer-node', freeMemGB: 8, totalMemGB: 16 }] }),
    inspectNodeFn: async () => ({ agents: [{ id: 'codex', installed: true, versionVerified: true, authenticated: true }] }),
  });
  assert.equal(route.selected, 'codex');
});

test('a forwarded job gets the whole-job budget, an explicit override, and an honest connection-loss message', async () => {
  const seen = [];
  const fails = async (_node, request) => { seen.push(request.timeoutMs); throw new Error('connection reset'); };
  const base = { node: 'peer', cwd: '/w', executeOnNodeFn: fails };
  const lost = await forwardRemoteOperation('route', 'task', base);
  await forwardRemoteOperation('route', 'task', { ...base, timeoutMs: 1000 });
  assert.deepEqual(seen, [3600000, 1000]);
  assert.match(lost.error, /may still be running on peer/);
});

test('termination stops the agent and removes its checkout, branch and open thread', async () => {
  const { cwd, git } = repo();
  const scratch = tmp('hardening-stop-');
  const pidFile = path.join(scratch, 'agent.pid');
  const source = new URL('../src/', import.meta.url).href;
  const script = path.join(scratch, 'run.mjs');
  fs.writeFileSync(script, `
    import { stopOnTermination } from ${JSON.stringify(`${source}termination.mjs`)};
    import { runProcess } from ${JSON.stringify(`${source}worker.mjs`)};
    import { createWorktree } from ${JSON.stringify(`${source}worktree.mjs`)};
    stopOnTermination({ graceMs: 100 });
    const directory = createWorktree(${JSON.stringify(cwd)}, { branch: 'meta-harness/stopped' });
    console.log(directory);
    await runProcess('sh', ['-c', 'echo $$ > ${pidFile}; exec sleep 60'], { timeoutMs: 60000 });
  `);
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] });
  let directory = '';
  child.stdout.on('data', chunk => { directory += chunk; });
  while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, 'utf8').trim()) await new Promise(resolve => setTimeout(resolve, 20));
  const agent = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.equal(alive(agent), true);
  const exited = new Promise(resolve => child.on('exit', resolve));
  child.kill('SIGTERM');
  assert.equal(await exited, 143);
  assert.equal(alive(agent), false);
  assert.equal(fs.existsSync(directory.trim()), false);
  assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
});
