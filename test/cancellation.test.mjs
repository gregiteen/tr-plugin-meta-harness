import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { configDir } from '../src/paths.mjs';
import { cancelJob, startJob } from '../src/jobs.mjs';
import { runProcess, readProgress } from '../src/worker.mjs';

const source = new URL('../src/', import.meta.url).href;
const helper = new URL('./orchestrator-context.mjs', import.meta.url).href;
const cli = new URL('../cli.mjs', import.meta.url).href;
const decisionFixture = new URL('./decision-fixture.mjs', import.meta.url).href;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, { timeout = 12_000, diagnostic = () => "" } = {}) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the fake job. ' + diagnostic());
    await pause(20);
  }
}
function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-cancel-'));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid');
  fs.writeFileSync(path.join(cwd, 'base.txt'), 'base'); git('add', '.'); git('commit', '-qm', 'base');
  return { cwd, git };
}

async function runningJob(t, mode = 'route') {
  const { cwd, git } = fixture(t);
  const ready = path.join(cwd, 'ready.json');
  const calls = path.join(cwd, 'calls.jsonl');
  const script = path.join(cwd, 'job.mjs');
  const id = `cancel-${mode}-${randomUUID()}`;
  fs.writeFileSync(script, `
    import fs from 'node:fs';
    import path from 'node:path';
    import { executeRoutedTask } from ${JSON.stringify(source + 'cascade.mjs')};
    import { coordinateTask } from ${JSON.stringify(source + 'coordinator.mjs')};
    import { dispatchWithReceipt } from ${JSON.stringify(helper)};
    import { runProcess, createProgress } from ${JSON.stringify(source + 'worker.mjs')};
    import { stopOnTermination, finishCancellation } from ${JSON.stringify(source + 'termination.mjs')};
    import { startJob } from ${JSON.stringify(source + 'jobs.mjs')};
    import { decisionFixture } from ${JSON.stringify(decisionFixture)};
    stopOnTermination();
    const job = startJob(${JSON.stringify(mode)}, { id: ${JSON.stringify(id)} });
    const dispatchFn = async req => {
      fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({agent:req.agent, cwd:req.cwd}) + '\\n');
      if (${JSON.stringify(mode)} === 'pipeline' && !req.permissions.write) return {ok:true, response:'Implement the change.'};
      const progress = createProgress({file:req.progressFile || job.log.replace('.log', '-attempt.events.jsonl'), harness:req.agent});
      const result = await runProcess(process.execPath, ['-e', \`
        const fs = require('node:fs');
        fs.writeFileSync('partial.txt', 'keep this work');
        const child = require('node:child_process').spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});console.log("ready");setInterval(()=>{},1000)'], {stdio:['ignore','pipe','ignore']});
        child.stdout.once('data', () => fs.writeFileSync(\${JSON.stringify(${JSON.stringify(ready)})}, JSON.stringify({pid:process.pid, descendant:child.pid, directory:process.cwd()})));
        setInterval(() => {}, 1000);
      \`], {cwd:req.cwd, timeoutMs:60000});
      progress.close(result);
      return result;
    };
    let result;
    if (${JSON.stringify(mode)} === 'route') result = await executeRoutedTask('cancel task', {
      cwd:${JSON.stringify(cwd)}, route:{selected:'codex'}, pool:['codex','claude'], dispatchFn
    });
    else if (${JSON.stringify(mode)} === 'pipeline') result = await coordinateTask('cancel pipeline', {
      ...decisionFixture(['claude', 'codex']),
      cwd:${JSON.stringify(cwd)}, execute:true, availableHarnesses:['claude','codex'],
      modelValidator: () => ({ ok: true, source: 'catalog' }),
      notify: async alert => ({ok:true,recorded:true,testSink:true,eventId:alert.eventId}), dispatchFn
    });
    else result = await dispatchWithReceipt({agent:'codex', cwd:${JSON.stringify(cwd)}, prompt:'cancel dispatch', permissions:{read:true,write:true}}, {dispatchFn, manageWrites:true});
    result = finishCancellation(result);
    job.finish(result);
    console.log(JSON.stringify(result));
  `);
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  // The fake agent writes this file without an atomic rename: wait until it parses, not only exists.
  const readAgent = () => { try { return JSON.parse(fs.readFileSync(ready, 'utf8')); } catch { return null; } };
  await until(() => readAgent() || child.exitCode !== null, { timeout: mode === 'pipeline' ? 90_000 : 12_000,
    diagnostic: () => JSON.stringify({ mode, calls: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '', stderr: stderr.slice(-2000) }) });
  assert.equal(child.exitCode, null, stderr);
  const agent = readAgent();
  t.after(() => { try { process.kill(-agent.pid, 'SIGKILL'); } catch { /* exited */ } });
  return { id, cwd, git, child, exited, agent, calls, output: () => stdout,
    log: path.join(configDir(), 'jobs', `${id}.log`) };
}

for (const signal of ['SIGTERM', 'SIGINT']) test(`a cascade stops on ${signal}, saves WIP and starts no second attempt (A-112)`, { timeout: 20_000 }, async t => {
  const job = await runningJob(t);
  job.child.kill(signal);
  const [code] = await job.exited;
  assert.equal(code, signal === 'SIGTERM' ? 143 : 130);
  const result = JSON.parse(job.output().trim());
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.attempts.length, 1);
  assert.equal(fs.readFileSync(job.calls, 'utf8').trim().split('\n').length, 1);
  assert.ok(result.wip);
  assert.equal(job.git('show', `${result.branch}:partial.txt`), 'keep this work');
  assert.equal(fs.existsSync(job.agent.directory), false);
  assert.equal(job.git('worktree', 'list', '--porcelain').match(/worktree /g).length, 1);
  assert.throws(() => process.kill(job.agent.pid, 0), { code: 'ESRCH' });
  assert.throws(() => process.kill(job.agent.descendant, 0), { code: 'ESRCH' });
  const lines = fs.readFileSync(job.log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(lines[0].pid, job.child.pid);
  assert.equal(lines.at(-1).cancelled, true);
  assert.equal(readProgress(result.attempts[0].progressFile).status.state, 'cancelled');
  assert.equal(readProgress(job.log.replace('.log', '.events.jsonl')).status.state, 'cancelled');
  assert.equal(fs.existsSync(job.log.replace('.log', '.pid')), false);
});

test('cancel CLI resolves a live fake job prefix and returns its cancelled result (A-111)', { timeout: 20_000 }, async t => {
  const job = await runningJob(t);
  assert.equal(Number(fs.readFileSync(job.log.replace('.log', '.pid'), 'utf8')), job.child.pid);
  const execution = await runProcess(process.execPath, ['--input-type=module', '-e',
    `import {run} from ${JSON.stringify(cli)}; await run(['node','total-recall','meta-harness','cancel',${JSON.stringify(job.id.slice(0, -2))},'--json']);`], { env: process.env });
  assert.equal(execution.exitCode, 0, [execution.stderr, execution.stdout].filter(Boolean).join('\n'));
  const result = JSON.parse(execution.stdout);
  assert.equal(result.job, job.id);
  assert.equal(result.cancelled, true);
  assert.equal(result.ok, false);
  assert.equal((await job.exited)[0], 143);
  assert.equal(job.git('show', `${result.branch}:partial.txt`), 'keep this work');
  assert.equal(fs.existsSync(job.agent.directory), false);
});

test('cancel rejects a finished job and an unknown job (A-111)', async () => {
  const job = startJob('test');
  job.finish({ ok: true });
  await assert.rejects(cancelJob(job.job), /has finished/);
  await assert.rejects(cancelJob('unknown-job'), /No job log matches/);
  const execution = await runProcess(process.execPath, ['--input-type=module', '-e',
    `import {run} from ${JSON.stringify(cli)}; await run(['node','total-recall','meta-harness','cancel',${JSON.stringify(job.job)},'--json']);`], { env: process.env });
  assert.equal(execution.exitCode, 1);
  assert.match(JSON.parse(execution.stdout).error, /has finished/);
});

for (const mode of ['pipeline', 'dispatch']) test(`${mode} cancellation keeps WIP and removes the checkout`, { timeout: mode === 'pipeline' ? 105_000 : 20_000 }, async t => {
  const job = await runningJob(t, mode);
  const result = await cancelJob(job.id);
  assert.equal((await job.exited)[0], 143);
  assert.equal(result.cancelled, true);
  assert.equal(job.git('show', `${result.branch}:partial.txt`), 'keep this work');
  assert.equal(fs.existsSync(job.agent.directory), false);
  assert.equal(job.git('worktree', 'list', '--porcelain').match(/worktree /g).length, 1);
  const calls = fs.readFileSync(job.calls, 'utf8').trim().split('\n');
  assert.equal(calls.length, mode === 'pipeline' ? 3 : 1, 'no verifier starts');
});

test('a direct background dispatch is refused before it records a job log', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-background-no-git-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const input = JSON.stringify({ agent: 'dsh', cwd, prompt: 'Write a fixture file.',
    permissions: { read: true, write: true }, backgroundKey: '7'.repeat(32) });
  const execution = await runProcess(process.execPath, ['--input-type=module', '-e',
    `import {run} from ${JSON.stringify(cli)}; await run(['node','total-recall','meta-harness','dispatch','--stdin','--background','--json']);`],
  { env: process.env, input });
  assert.equal(execution.exitCode, 1, execution.stderr);
  const outcome = JSON.parse(execution.stdout);
  assert.equal(outcome.failureKind, 'submission-bypass');
  assert.match(outcome.error, /orchestrate/);
  // No job host, log or PID file may be created for a refused submission.
  assert.equal(outcome.log, undefined);
  assert.equal(outcome.pid, undefined);
});

test('cancel accepts an attempt ID from watch', { timeout: 20_000 }, async t => {
  const job = await runningJob(t);
  const directory = path.dirname(job.log);
  const attempt = fs.readdirSync(directory).filter(name => name.startsWith('route-') && name.endsWith('.events.jsonl'))
    .find(name => readProgress(path.join(directory, name)).status?.pid === job.child.pid);
  assert.ok(attempt);
  const result = await cancelJob(attempt.replace('.events.jsonl', ''));
  assert.equal(result.cancelled, true);
  assert.equal(result.job, job.id);
  assert.equal((await job.exited)[0], 143);
});

test('commitAll stages agent edits when node_modules exists and is ignored (A-114)', async () => {
  const { commitAll } = await import('../src/worktree.mjs');
  const { execFileSync } = await import('node:child_process');
  const fsm = await import('node:fs'); const osm = await import('node:os'); const pathm = await import('node:path');
  const dir = fsm.mkdtempSync(pathm.join(osm.tmpdir(), 'mh-a114-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }, encoding: 'utf8' });
  try {
    g('init', '-q', '-b', 'main'); g('config', 'commit.gpgsign', 'false');
    g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
    fsm.writeFileSync(pathm.join(dir, '.gitignore'), 'node_modules\n'); g('add', '.'); g('commit', '-qm', 'base');
    fsm.mkdirSync(pathm.join(dir, 'node_modules', 'x'), { recursive: true }); fsm.writeFileSync(pathm.join(dir, 'node_modules', 'x', 'i.js'), '1');
    fsm.writeFileSync(pathm.join(dir, 'work.mjs'), 'export const done = true;\n');
    const commit = commitAll(dir, 'agent work');
    assert.ok(commit);
    assert.deepEqual(g('show', '--name-only', '--format=', 'HEAD').trim().split('\n'), ['work.mjs']);
  } finally { fsm.rmSync(dir, { recursive: true, force: true }); }
});

test('closeout never deletes a non-job branch (A-113)', async () => {
  const { closeOutJob } = await import('../src/closeout.mjs');
  const { execFileSync } = await import('node:child_process');
  const fsm = await import('node:fs'); const osm = await import('node:os'); const pathm = await import('node:path');
  const tmp = fsm.mkdtempSync(pathm.join(osm.tmpdir(), 'mh-a113-'));
  const dir = pathm.join(tmp, 'repo');
  fsm.mkdirSync(dir);
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' });
  try {
    g(dir, 'init', '-q', '-b', 'main'); g(dir, 'config', 'commit.gpgsign', 'false');
    fsm.writeFileSync(pathm.join(dir, 'a'), '1'); g(dir, 'add', 'a'); g(dir, 'commit', '-qm', 'a');
    const baseCommit = g(dir, 'rev-parse', 'HEAD').trim();
    for (const branch of ['main', 'production']) {
      if (branch !== 'main') g(dir, 'branch', branch);
      const result = await closeOutJob({ cwd: dir, branch, baseCommit });
      assert.equal(result.ok, false);
      assert.match(result.error, /requires a Metaharness job branch/);
      assert.equal(g(dir, 'rev-parse', branch).trim(), baseCommit);
    }
  } finally { fsm.rmSync(tmp, { recursive: true, force: true }); }
});

test('an untracked plan folder is linked into the checkout and never committed (A-116)', async () => {
  const { createWorktree, commitAll, removeWorktree } = await import('../src/worktree.mjs');
  const { execFileSync } = await import('node:child_process');
  const fsm = await import('node:fs'); const osm = await import('node:os'); const pathm = await import('node:path');
  const dir = fsm.mkdtempSync(pathm.join(osm.tmpdir(), 'mh-a116-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }, encoding: 'utf8' });
  let tree;
  try {
    g('init', '-q', '-b', 'main'); g('config', 'commit.gpgsign', 'false'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
    fsm.writeFileSync(pathm.join(dir, '.gitignore'), 'docs/projects\n'); g('add', '.'); g('commit', '-qm', 'base');
    fsm.mkdirSync(pathm.join(dir, 'docs/projects/in-progress/PLAN'), { recursive: true });
    fsm.writeFileSync(pathm.join(dir, 'docs/projects/in-progress/PLAN/PLAN_PROJECT_TRACKER.md'), '# tracker\n');
    tree = createWorktree(dir, { branch: 'meta-harness/a116' });
    assert.ok(fsm.existsSync(pathm.join(tree, 'docs/projects/in-progress/PLAN/PLAN_PROJECT_TRACKER.md')));
    fsm.appendFileSync(pathm.join(tree, 'docs/projects/in-progress/PLAN/PLAN_PROJECT_TRACKER.md'), '- agent entry\n');
    fsm.writeFileSync(pathm.join(tree, 'work.mjs'), 'export {};\n');
    assert.ok(commitAll(tree, 'work'));
    assert.deepEqual(execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: tree, encoding: 'utf8' }).trim().split('\n'), ['work.mjs']);
    assert.match(fsm.readFileSync(pathm.join(dir, 'docs/projects/in-progress/PLAN/PLAN_PROJECT_TRACKER.md'), 'utf8'), /agent entry/);
  } finally { if (tree) removeWorktree(dir, tree); fsm.rmSync(dir, { recursive: true, force: true }); }
});

test('a review blocks the push only for a blocking finding, and the reviewer gets the job evidence (A-122)', async () => {
  const { reviewBlocksPush, buildReviewPrompt } = await import('../src/review.mjs');
  const ok = review => ({ ok: true, review: { parsed: true, ...review } });
  assert.equal(reviewBlocksPush(ok({ verdict: 'REQUEST_CHANGES', findings: [{ severity: 'warning', issue: 'unverified: ask call count' }] })), false);
  assert.equal(reviewBlocksPush(ok({ verdict: 'APPROVE', findings: [] })), false);
  assert.equal(reviewBlocksPush(ok({ verdict: 'APPROVE', findings: [{ severity: 'critical', issue: 'token leak' }] })), true);
  assert.equal(reviewBlocksPush(ok({ verdict: 'NEEDS_DISCUSSION', findings: [{ severity: 'suggestion', blocking: true }] })), true);
  assert.equal(reviewBlocksPush({ ok: true, review: { parsed: false } }), true);
  assert.equal(reviewBlocksPush({ ok: false, error: 'reviewer unavailable' }), true);
  const prompt = buildReviewPrompt('diff --git a/x b/x', { task: 't', evidence: { questions: [{ questions: ['Which word?'] }], replies: [{ text: 'galaxy' }], goalCheck: { met: true } } });
  assert.match(prompt, /Job evidence \(recorded by Metaharness/);
  assert.match(prompt, /galaxy/);
  assert.match(prompt, /never "critical" or blocking/);
});
