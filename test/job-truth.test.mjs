import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readProgress } from '../src/worker.mjs';
import { summarizeTaskTitle, activeSessions, exactJob, humanizeRepo, repoLabel, jobDisplay, jobSummary, recordHeldJob, resolveJob, startJob } from '../src/jobs.mjs';
import { checkpointOrchestrationJob, finishOrchestrationJob, includedJobDisplay, startOrchestrationJob } from '../src/usage-queue.mjs';
import { runJobAction } from '../src/jobs-service.mjs';
import { codexModelRefusal } from '../src/codex-models.mjs';
import { createModelValidator } from '../src/model-selection.mjs';
import { resolvePool } from '../src/pool.mjs';
import { callLocalRuntime } from '../src/reasoning.mjs';
import { executeRoutedTask } from '../src/cascade.mjs';

const tmp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-truth-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('repository labels preserve generic acronyms and declared plugin names', () => {
  assert.equal(humanizeRepo('example-crm'), 'Example CRM');
  assert.equal(humanizeRepo('tr-plugin-meta-harness'), 'Metaharness');
  const receipt = 'request-' + 'a'.repeat(32);
  assert.equal(repoLabel('/fixture/' + receipt), null);
  assert.equal(repoLabel('/fixture/application-inference-mh-AbCd12'), null);
  assert.equal(repoLabel('/fixture/publisher-codex-mh-AbCd12'), null);
  assert.equal(humanizeRepo(receipt), null);
  assert.equal(jobDisplay({repo:receipt, title:'Verify the original task', operation:'orchestrate'}).repo,null);
  assert.equal(jobDisplay({repo:receipt, title:'Verify the original task', operation:'orchestrate'},
    {queued:{repo:'portfolio-site'}}).repo,'portfolio-site');
  assert.equal(repoLabel('/fixture/request-parser'), 'request-parser');
});

test('a job whose process is gone reads as failed, and a live one as running', t => {
  const file = path.join(tmp(t), 'job.events.jsonl');
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const write = (pid, state = 'running') => fs.writeFileSync(file.replace('.events.jsonl', '.status.json'), JSON.stringify({ state, pid, result: null }));
  fs.writeFileSync(file, '');
  write(dead);
  assert.equal(readProgress(file).status.state, 'failed');
  assert.equal(readProgress(file).status.result.failureKind, 'lost');
  write(process.pid);
  assert.equal(readProgress(file).status.state, 'running');
  write(dead, 'finished');
  assert.equal(readProgress(file).status.state, 'finished');
});

test('Codex models come from the account list; no list is no verdict', async t => {
  const home = tmp(t), env = { CODEX_HOME: home }, now = Date.now();
  const list = at => fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ fetched_at: new Date(at).toISOString(), client_version: '1.2.0', models: [{ slug: 'model-a' }, { slug: 'model-b' }] }));
  fs.writeFileSync(path.join(home, 'config.toml'), 'model = "model-x"\n[profiles.p]\nmodel = "model-a"\n');
  assert.equal(codexModelRefusal(undefined, { env, now, cliVersion: () => '1.2.0' }), null);
  list(now);
  assert.match(codexModelRefusal(undefined, { env, now, cliVersion: () => '1.2.0' }), /default model model-x is not available/);
  assert.equal(codexModelRefusal('model-a', { env, now, cliVersion: () => '1.2.0' }), null);
  // Another Codex client wrote this list: it says nothing about the installed CLI.
  assert.equal(codexModelRefusal(undefined, { env, now, cliVersion: () => '1.1.0' }), null);
  assert.equal(codexModelRefusal(undefined, { env, now, cliVersion: () => null }), null);
  assert.match(codexModelRefusal(undefined, { env, now, cliVersion: () => '1.2.0' }), /Codex CLI 1\.2\.0/);
  list(now - 30 * 86400_000);
  assert.equal(codexModelRefusal(undefined, { env, now, cliVersion: () => '1.2.0' }), null);
  const validate = createModelValidator({ aiModels: () => ({ ok: true }), codexRefusal: () => 'not available' });
  assert.equal(validate('codex', 'model-x').source, 'codex-account');
  assert.notEqual(validate('claude', 'model-x').source, 'codex-account');
  const inspect = async () => ({ agents: [{ id: 'codex', installed: true, authenticated: true, versionVerified: true }] });
  const pool = extra => resolvePool({ inspect, receipts: async () => [], policy: { enabled: false }, codexRefusal: () => 'no such model', ...extra });
  assert.deepEqual((await pool()).excluded, [{ harness: 'codex', reason: 'no such model' }]);
  assert.equal((await pool({ model: 'model-a' })).ready.length, 1);
});

test('background reasoning is checked against the model it will run', async () => {
  let asked;
  const deps = { enforceBreaker: async () => {}, readPolicy: async () => ({}), resolvePool: async options => { asked = options; return { ready: [], excluded: [] }; } };
  await assert.rejects(callLocalRuntime('task', null, { agents: [{ name: 'codex', model: 'model-a', priority: 1 }] }, deps), /No configured CLI agent/);
  assert.equal(asked.model, 'model-a');
  await assert.rejects(callLocalRuntime('task', null, { agents: [{ name: 'codex', priority: 1 }] }, deps), /No configured CLI agent/);
  assert.equal(asked.model, undefined);
});

test('a chosen harness runs alone on a branch and never escalates', async t => {
  const cwd = tmp(t), git = (...args) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd });
  git('init', '-q'); fs.writeFileSync(path.join(cwd, 'a.txt'), 'a'); git('add', '-A'); git('commit', '-qm', 'a');
  const asked = [];
  const run = (agent, ok) => executeRoutedTask('do it', { cwd, agent, progressDir: false, provideDependencies: () => ({}),
    dispatchFn: async request => { asked.push(request.agent); if (ok) fs.writeFileSync(path.join(request.cwd, 'b.txt'), 'b'); return ok ? { ok: true, response: 'done' } : { ok: false, error: 'no', failureKind: 'agent' }; },
    reviewFn: async () => ({ ok: true, review: { findings: [] } }) });
  const failed = await run('dsh', false);
  assert.equal(failed.ok, false);
  assert.deepEqual(asked, ['dsh']);
  await assert.rejects(run('not-a-harness', true), /Unknown harness/);
});

test('direct route --execute and dispatch --stdin are refused as operator submission bypasses', t => {
  const dir = tmp(t), env = { ...process.env, AGENT_DIR: path.join(dir, '.agent'), HOME: dir };
  const activation = path.join(env.AGENT_DIR, 'skills', 'total-recall', 'memory-vault', 'system', 'plugins', 'meta-harness.md');
  fs.mkdirSync(path.dirname(activation), { recursive: true });
  fs.copyFileSync(path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'memory-vault', 'system', 'plugins', 'meta-harness.md'), activation);
  const cli = (args, input) => spawnSync(process.execPath, ['--input-type=module', '-e', `import(${JSON.stringify(new URL('../cli.mjs', import.meta.url).href)}).then(m=>m.run(${JSON.stringify(['node', 'total-recall', 'meta-harness', ...args])}))`], { cwd: dir, env, input, encoding: 'utf8', timeout: 60_000 });
  for (const flags of [[], ['--wait']]) {
    const run = cli(['route', 'do it', '--execute', ...flags, '--json']);
    assert.equal(run.status, 1, run.stderr);
    const outcome = JSON.parse(run.stdout.trim());
    assert.equal(outcome.failureKind, 'submission-bypass');
    assert.match(outcome.error, /orchestrate/);
    assert.equal(outcome.background, undefined);
  }
  // Metaharness is the only entry point: a direct dispatch is refused before any agent launch or edit notice.
  const direct = cli(['dispatch', '--stdin', '--json'], JSON.stringify({ agent: 'dsh', cwd: dir, prompt: 'x' }));
  assert.equal(direct.status, 1, direct.stderr);
  assert.equal(JSON.parse(direct.stdout.trim()).failureKind, 'submission-bypass');
  assert.doesNotMatch(direct.stderr, /"edits":/);
  fs.rmSync(activation);
  const held = cli(['dispatch', '--stdin', '--json'], JSON.stringify({ agent: 'dsh', cwd: dir, prompt: 'x' }));
  assert.equal(held.status, 1, held.stderr);
  assert.equal(JSON.parse(held.stdout.trim()).failureKind, 'submission-held');
});

test('summarizeTaskTitle redacts secrets, distills project-prefixed titles, and activeSessions surfaces them', t => {
  assert.equal(
    summarizeTaskTitle("Rewrite this plugin's shipped skill (skills/*/SKILL.md and its references)…", { repo: 'tr-plugin-deploy' }),
    'Deploy: Rewrite shipped skill',
  );
  assert.equal(
    summarizeTaskTitle('Build R-RB11 steps 11a, 11b, 11c and 11e in this repository: a rule that checks things', { repo: 'total-recall' }),
    'Total Recall: Build R-RB11 steps 11a, 11b, 11c and 11e',
  );
  assert.equal(
    summarizeTaskTitle('Custom explicit title', { repo: 'tr-plugin-deploy', explicit: true }),
    'Custom explicit title',
  );
  assert.match(
    summarizeTaskTitle('Fix auth with sk-1234567890abcdef12345 in headers'),
    /\[redacted\]/,
  );
  for (const [repo, display] of [['tr-plugin-ssss', 'SSSS'], ['tr-plugin-cloudroom', 'Cloudroom']]) {
    const task = `Update the OpenWiki documentation of the repository "${repo}" in openwiki/.`;
    assert.ok(summarizeTaskTitle(task, { repo }).startsWith(`${display}: Update the OpenWiki`));
  }
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'job-1.pid'), `${process.pid}\n`);
  fs.writeFileSync(path.join(dir, 'job-1.log'), `${JSON.stringify({ job: 'job-1', pid: process.pid, operation: 'route', startedAt: '2026-12-03T06:00:00Z', title: 'Upgrade Home console', repo: 'tr-plugin-dsh' })}\n`);
  fs.writeFileSync(path.join(dir, 'job-1.status.json'), JSON.stringify({ pid: process.pid, state: 'running', harness: 'codex', session_id: 's1', started_at: '2026-12-03T06:00:00Z', last_event_at: '2026-12-03T06:01:00Z' }));
  const { sessions } = activeSessions({ directory: dir, isAlive: () => true });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].title, 'DSH: Upgrade Home console');
  assert.equal(sessions[0].repo, 'tr-plugin-dsh');
  assert.equal(sessions[0].operation, 'route');
});

test('legacy retry receipts display the saved parent task and project in job history', t => {
  const directory = tmp(t);
  const parentJob = 'mxb44i16-8be04605';
  const record = { title: 'Total Recall: Mxb44i16-8be04605', repo: 'total-recall', operation: 'usage-retry', parentJob };
  fs.writeFileSync(path.join(directory, 'retry-1.log'), JSON.stringify(record) + '\n{"ok":false,"queued":true}\n');
  const queuedJobs = new Map([[parentJob, { title: 'Portfolio Site: Verify blog publishing', repo: 'portfolio-site' }]]);
  const { recent } = activeSessions({ directory, queuedJobs });
  assert.equal(recent[0].title, 'Portfolio Site: Verify blog publishing');
  assert.equal(recent[0].repo, 'portfolio-site');
  assert.equal(activeSessions({ directory }).recent[0].title, 'Retry queued job');
});

test('Project Manager receipts and their retries display the assignment or recorded thread title', async () => {
  const cwd = '/work/tr-plugin-inventory';
  const title = 'Project Manager 12709f44-9e9c-4fba-8590-86c72236098d';
  const task = `Project Manager assignment for INVENTORY_RELIABILITY in ${cwd}.\nRead the project documents.`;
  const parent = startJob('orchestrate', { id: 'project-manager-parent', title, task, cwd });
  // The current Project Manager client finds a lost submission by this exact receipt field.
  assert.equal(exactJob(parent.job).record.title, title);
  assert.equal(jobSummary(parent.job).title, 'Advance Inventory Reliability');
  await startOrchestrationJob(parent.job, task, cwd, {});

  const cli = (...args) => {
    const argv = ['node', 'total-recall', 'meta-harness', ...args, '--json'];
    const run = spawnSync(process.execPath, ['--input-type=module', '-e',
      `import(${JSON.stringify(new URL('../cli.mjs', import.meta.url).href)}).then(m=>m.run(${JSON.stringify(argv)}))`],
    { encoding: 'utf8', timeout: 15_000 });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    return JSON.parse(run.stdout);
  };
  assert.equal((await includedJobDisplay(parent.job)).title, 'Advance Inventory Reliability');
  assert.equal(cli('watch', parent.job, '--tail', '1').job.title, 'Advance Inventory Reliability');
  assert.equal((await runJobAction('get', { id: parent.job })).title, 'Advance Inventory Reliability');

  const threadTitle = 'Verify inventory reconciliation';
  await checkpointOrchestrationJob(parent.job, { phase: 'between-steps', threadId: 'thread-id', plan: { title: threadTitle } });
  recordHeldJob('usage-retry', { id: 'project-manager-retry', title, cwd, parentJob: parent.job }, { ok: false, queued: true });
  assert.equal(cli('active-sessions').recent.find(row => row.job === 'project-manager-retry').title, threadTitle);
  assert.equal(cli('watch', 'project-manager-retry', '--tail', '1').job.title, threadTitle);
  assert.equal((await runJobAction('get', { id: 'project-manager-retry' })).title, threadTitle);

  await finishOrchestrationJob(parent.job, { ok: true, threadId: 'thread-id', title: threadTitle });
  parent.finish({ ok: true, threadId: 'thread-id', title: threadTitle });
  assert.equal((await includedJobDisplay(parent.job)).title, threadTitle);
  assert.equal(exactJob(parent.job).record.title, title);

  const consolidation = startJob('orchestrate', {
    id: 'project-manager-consolidation', title, cwd, task: `Project Manager consolidation assignment for ${cwd}.`,
  });
  assert.equal(jobSummary(consolidation.job).title, 'Consolidate Inventory project plans');
  consolidation.finish({ ok: true });
});


test('historical shared route aliases fail closed even without attempt files', t => {
  const alias = 'route-legacy-shared-1-codex';
  const progressFile = path.join(tmp(t), `${alias}.events.jsonl`);
  const jobs = ['route-owner-a', 'route-owner-b'].map(id => startJob('route', { id, cwd: tmp(t) }));
  for (const job of jobs) job.finish({ ok: false, attempts: [{ harness: 'codex', progressFile, branch: `meta-harness/${alias}` }] });
  assert.throws(() => resolveJob(alias), error => /More than one job/.test(error.message) && jobs.every(job => error.message.includes(job.job)));
  for (const job of jobs) assert.equal(resolveJob(job.job).id, job.job);
  const single = startJob('route', { id: 'route-owner-single', cwd: tmp(t) });
  single.finish({ ok: true, attempts: [{ harness: 'codex', progressFile: path.join(tmp(t), 'route-unshared-1-codex.events.jsonl') }] });
  assert.equal(resolveJob('route-unshared-1-codex').id, single.job);
});
