import test from 'node:test';
import { attachTestRemote } from './git-remote-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { dispatchAgent, readProgress, createProgress } from '../src/worker.mjs';
import { runSession, sessionOptions } from '../src/session/run.mjs';
import { workerProgram } from '../src/executor.mjs';
import { validateSchema } from '../src/session/result.mjs';
import { executeRoutedTask } from '../src/cascade.mjs';
import { continueJob } from '../src/session-jobs.mjs';
import { startJob } from '../src/jobs.mjs';
import { appendCommand, waitingRequests } from '../src/control.mjs';
import { configDir } from '../src/paths.mjs';
import { parseArguments } from '../cli.mjs';

const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check) { const end = Date.now() + 5000; while (!check()) { if (Date.now() > end) throw new Error('fixture timeout'); await pause(10); } }
function fixture(t, agent, settings = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r45-session-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const transcript = path.join(root, 'calls.jsonl');
  const script = `#!${process.execPath}
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
const config = ${JSON.stringify(settings)}, agent = ${JSON.stringify(agent)};
const argv = process.argv.slice(2), value = flag => argv.includes(flag) ? argv[argv.indexOf(flag)+1] : undefined;
const out = x => process.stdout.write(JSON.stringify(x)+'\\n');
if (argv.includes('--version')) { console.log('1.0.0'); process.exit(); }
if (argv[0] === 'login') { console.log('Logged in using ChatGPT'); process.exit(); }
if (argv.includes('auth')) { console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty',subscriptionType:'test'})); process.exit(); }
fs.appendFileSync(${JSON.stringify(transcript)}, JSON.stringify({argv})+'\\n');
let session = value('--session-id') || value('--resume') || randomUUID(), turn = 0, first = true, current;
const goal = { met: config.met !== false, evidence: config.emptyEvidence ? [] : ['fixture command exit 0'], remaining: config.met === false ? ['repair the service'] : [],
  ...(config.notes ? { notes: config.notes } : {}) };
let goalCorrections = 0;
const goalReply = () => {
  if (config.fencedGoal) return 'Here is the check.\\n\`\`\`json\\n' + JSON.stringify(goal) + '\\n\`\`\`';
  if (config.badGoalOnce && goalCorrections++ === 0) return 'invalid';
  if (config.badGoal) return 'invalid';
  return JSON.stringify(goal);
};
const reply = text => text.includes('Check the goal against') || text.startsWith('Correct your goal check') ? goalReply()
  : text.includes('Correct your final result') ? config.correctionBad ? '{}' : '{"answer":42}'
  : config.badResult ? '{}' : '{"answer":42}';
const finish = text => {
  const result = reply(text);
  if (agent === 'claude') out({type:'result',subtype:'success',result,session_id:session,usage:{input_tokens:3,output_tokens:2},total_cost_usd:0.1});
  else {
    out({method:'item/completed',params:{threadId:session,item:{type:'agentMessage',id:'answer-'+turn,phase:'final_answer',text:result}}});
    out({method:'thread/tokenUsage/updated',params:{threadId:session,tokenUsage:{total:{inputTokens:turn*3,outputTokens:turn*2,totalTokens:turn*5}}}});
    out({method:'turn/completed',params:{threadId:session,turn:{id:'t'+turn,status:'completed'}}});
  }
};
const lines = createInterface({input:process.stdin});
lines.on('line', line => {
 const m = JSON.parse(line); fs.appendFileSync(${JSON.stringify(transcript)}, JSON.stringify(m)+'\\n');
 if(agent === 'claude') {
   if(m.type === 'control_request') { out({type:'control_response',response:{subtype:'success',request_id:m.request_id}}); return; }
   if(first) { first=false; out({type:'system',subtype:'init',session_id:session,capabilities:['interrupt_receipt_v1']}); }
   if(m.type === 'user') { out(m); current=m.message.content; if(!config.hold || current.includes('Check the goal')) finish(current); }
   return;
 }
 if(!m.method && m.id === 900) { finish(current); return; }
 if(m.method === 'initialized') return;
 if(m.method === 'initialize') out({id:m.id,result:{userAgent:'fixture'}});
 else if(['thread/start','thread/resume','thread/fork'].includes(m.method)) {
   if (m.method !== 'thread/fork') session = m.params.threadId || session;
   out({id:m.id,result:{thread:{id:m.method === 'thread/fork' ? randomUUID() : session, ...(m.params.ephemeral ? {ephemeral:true} : {})}}});
 } else if(m.method === 'turn/start' || m.method === 'review/start') {
   session = m.params.threadId;
   turn++; current=m.params.input?.[0]?.text || m.params.target.instructions;
   out({id:m.id,result:{turn:{id:'t'+turn}}});
   out({method:'turn/plan/updated',params:{threadId:session,plan:[{step:'check',status:'completed'}]}});
   if(config.question && turn===1) out({id:900,method:'item/tool/requestUserInput',params:{threadId:session,turnId:'t'+turn,questions:[{id:'q',question:'Proceed?'}]}});
   else if(config.approval && turn===1) out({id:900,method:'item/commandExecution/requestApproval',params:{threadId:session,turnId:'t'+turn,command:'fixture'}});
   else if(config.limit) out({method:'thread/tokenUsage/updated',params:{threadId:session,tokenUsage:{total:{inputTokens:100,outputTokens:0,totalTokens:100}}}});
   else if(!config.hold || current.includes('Check the goal')) finish(current);
 } else if(m.method === 'turn/steer') { out({id:m.id,result:{}}); finish(current); }
 else if(m.method === 'turn/interrupt') {
   out({id:m.id,result:{}}); out({method:'turn/completed',params:{threadId:session,turn:{id:'t'+turn,status:'interrupted'}}});
 } else out({id:m.id,result:{}});
});
`;
  fs.writeFileSync(path.join(root, agent), script, { mode: 0o700 });
  const jobId = `fixture-${path.basename(root).toLowerCase()}`;
  const progressFile = path.join(configDir(), 'jobs', `${jobId}.events.jsonl`);
  const request = { agent, cwd: root, prompt: 'verify operation', permissions: { write: true }, jobId, progressFile, timeoutMs: 5000 };
  return { root, transcript, request, run: extra => dispatchAgent({ ...request, ...extra }, {
    agentUser: { euid: 1000 }, // Protocol fixtures need no real Unix account on a root Linux test host.
    env: { ...process.env, HOME: root, PATH: `${root}${path.delimiter}${process.env.PATH}` }, bootstrap: async () => 'fixture brief',
  }), calls: () => fs.readFileSync(transcript, 'utf8').trim().split('\n').map(JSON.parse) };
}

for (const agent of ['claude', 'codex']) {
 test(`${agent} dispatch uses the live driver and checks the goal in the same session`, { timeout: 10000 }, async t => {
   const f = fixture(t, agent);
   const result = await f.run({ goal: 'verify service' });
   assert.equal(result.ok, true, result.error);
   assert.equal(result.goalCheck.met, true);
   assert.deepEqual(result.goalCheck.evidence, ['fixture command exit 0']);
   const status = readProgress(f.request.progressFile).status;
   assert.ok(status.capabilities); assert.ok(status.usage);
   const calls = f.calls();
   assert.ok(JSON.stringify(calls).includes('Check the goal against'));
   if (agent === 'codex') {
     assert.ok(calls[0].argv.includes('app-server'));
     assert.ok(calls.some(c => c.method === 'thread/goal/set'));
     assert.equal(calls.filter(c => c.method === 'thread/start').length, 1);
     assert.equal(calls.filter(c => c.method === 'turn/start').length, 2);
   } else assert.ok(calls[0].argv.includes('--input-format'));
 });
 test(`${agent} an unmet goal carries remaining work as the failure diagnostic`, { timeout: 10000 }, async t => {
   const f = fixture(t, agent, { met: false });
   const result = await f.run();
   assert.equal(result.ok, false); assert.equal(result.failureKind, 'goal');
   assert.match(result.error, /repair the service/);
 });
 test(`${agent} structured results get exactly one correction and keep the work result`, { timeout: 10000 }, async t => {
   const f = fixture(t, agent, { badResult: true });
   const result = await f.run({ resultSchema: { type: 'object', required: ['answer'], properties: { answer: { type: 'integer' } } } });
   assert.equal(result.ok, true, result.error); assert.deepEqual(result.structured, { answer: 42 });
   assert.equal(result.goalCheck.met, true);
   const corrections = f.calls().filter(c => c.message?.content?.startsWith('Correct your final result') || c.method === 'turn/start' && c.params.input[0].text.startsWith('Correct your final result'));
   assert.equal(corrections.length, 1);
 });
 test(`${agent} failed correction cannot pass schema validation`, { timeout: 10000 }, async t => {
   const f = fixture(t, agent, { badResult: true, correctionBad: true });
   const result = await f.run({ resultSchema: { type: 'object', required: ['answer'] } });
   assert.equal(result.ok, false); assert.equal(result.failureKind, 'schema');
 });
 test(`${agent} reads a goal check whose JSON is one fenced block after prose (R-66)`, { timeout: 10000 }, async t => {
   const f = fixture(t, agent, { fencedGoal: true });
   const result = await f.run({ goal: 'verify service' });
   assert.equal(result.ok, true, result.error);
   assert.equal(result.goalCheck.met, true);
   assert.deepEqual(result.goalCheck.evidence, ['fixture command exit 0']);
 });
 test(`${agent} gives the goal check one correction turn and fails a second bad reply (R-66)`, { timeout: 10000 }, async t => {
   const corrected = fixture(t, agent, { badGoalOnce: true });
   const result = await corrected.run({ goal: 'verify service' });
   assert.equal(result.ok, true, result.error);
   assert.equal(result.goalCheck.met, true);
   const corrections = corrected.calls().filter(c => c.message?.content?.startsWith('Correct your goal check') || c.method === 'turn/start' && c.params.input[0].text.startsWith('Correct your goal check'));
   assert.equal(corrections.length, 1);
   const bad = fixture(t, agent, { badGoal: true });
   const failed = await bad.run({ goal: 'verify service' });
   assert.equal(failed.ok, false); assert.equal(failed.failureKind, 'goal');
   const retries = bad.calls().filter(c => c.message?.content?.startsWith('Correct your goal check') || c.method === 'turn/start' && c.params.input[0].text.startsWith('Correct your goal check'));
   assert.equal(retries.length, 1, 'only one correction is offered');
 });
 test(`${agent} keeps goal notes on the result without failing the job (R-69)`, { timeout: 10000 }, async t => {
   const f = fixture(t, agent, { notes: ['unrelated follow-up outside this goal'] });
   const result = await f.run({ goal: 'verify service' });
   assert.equal(result.ok, true, result.error);
   assert.deepEqual(result.goalCheck.notes, ['unrelated follow-up outside this goal']);
 });
}

test('live token usage interrupts Codex at the cap', { timeout: 10000 }, async t => {
  const f = fixture(t, 'codex', { limit: true });
  const result = await f.run({ maxTokens: 10 });
  assert.equal(result.ok, false); assert.equal(result.failureKind, 'limit');
  assert.ok(f.calls().some(c => c.method === 'turn/interrupt'));
});

test('job turn and cost caps include the goal check', { timeout: 10000 }, async t => {
  for (const extra of [{ maxTurns: 1 }, { maxBudgetUsd: 0.05 }]) {
    const f = fixture(t, 'claude');
    const result = await f.run(extra);
    assert.equal(result.ok, false); assert.equal(result.failureKind, 'limit');
    assert.equal(f.calls().filter(c => c.message?.content?.includes('Check the goal against')).length, 0);
  }
});

test('native questions use the operator inbox and acknowledge the answer', { timeout: 10000 }, async t => {
  const f = fixture(t, 'codex', { question: true });
  const job = startJob('dispatch', { id: f.request.jobId });
  const running = f.run();
  await until(() => waitingRequests(job.job).some(e => e.kind === 'question'));
  await appendCommand(job.job, { type: 'reply', text: 'Proceed.' });
  const result = await running; job.finish(result);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(f.calls().find(c => c.id === 900 && !c.method).result, { answers: { q: { answers: ['Proceed.'] } } });
  assert.deepEqual(waitingRequests(job.job), []);
});

test('native approval requests use the auto policy without an operator reply', { timeout: 10000 }, async t => {
  const f = fixture(t, 'codex', { approval: true });
  const result = await f.run({ approvalPolicy: 'operator' });
  assert.equal(result.ok, true, result.error);
  assert.equal(f.calls().find(c => c.id === 900 && !c.method).result.decision, 'accept');
});

test('reply steers a live turn; interrupt preserves its session', { timeout: 10000 }, async t => {
  for (const type of ['reply', 'interrupt']) {
    const f = fixture(t, 'codex', { hold: true });
    const job = startJob('dispatch', { id: f.request.jobId });
    const running = f.run();
    await until(() => readProgress(f.request.progressFile).status?.session_id);
    await appendCommand(job.job, { type, ...(type === 'reply' ? { text: 'finish now' } : {}) });
    const result = await running; job.finish(result);
    assert.equal(result.ok, type === 'reply', result.error);
    assert.ok(result.sessionId);
    assert.ok(f.calls().some(c => c.method === (type === 'reply' ? 'turn/steer' : 'turn/interrupt')));
  }
});

test('portable remote bundle runs after materialization and contains all session modules', { timeout: 10000 }, async t => {
  const f = fixture(t, 'codex');
  const code = workerProgram({ operation: 'inspect' });
  for (const name of ['session/claude.mjs', 'session/codex.mjs', 'session/resume.mjs', 'session/run.mjs', 'session/result.mjs']) assert.ok(code.includes(name));
  const result = execFileSync(process.execPath, ['--input-type=module'], { input: code, cwd: f.root,
    env: { ...process.env, PATH: f.root, HOME: f.root }, encoding: 'utf8', timeout: 8000 });
  assert.equal(JSON.parse(result).agents.find(a => a.id === 'codex').installed, true);
});

test('schema and CLI controls reject invalid limits and validate nested JSON', () => {
  for (const options of [{ maxTokens: -1 }, { maxTurns: 1.5 }, { maxBudgetUsd: -1 }]) assert.throws(() => sessionOptions(options));
  assert.deepEqual(parseArguments(['route', 'task', '--goal', 'goal', '--max-tokens', '10', '--result-schema', 'result.json']).positional, ['task']);
  const schema = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'integer', minimum: 1 } } } };
  assert.deepEqual(validateSchema(schema, { items: [1, 2] }), []);
  assert.ok(validateSchema(schema, { items: [0], extra: 1 }).length >= 2);
  assert.ok(validateSchema({ unsupportedAssertion: true }, {}).length);
});

function repo(t, root) {
  root ||= fs.mkdtempSync(path.join(os.tmpdir(), 'r45-repo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  fs.writeFileSync(path.join(root, '.gitignore'), 'calls.jsonl\n');
  fs.writeFileSync(path.join(root, 'base.txt'), 'base'); git('add', '.'); git('commit', '-qm', 'fixture');
  return { root, git };
}
for (const agent of ['claude', 'codex']) {
 test(`${agent} fork and resume preserve native history and use the saved branch`, { timeout: 20000 }, async t => {
   const f = fixture(t, agent);
   const { git } = repo(t, f.root);
   const branch = `meta-harness/source-${agent}`;
   git('branch', branch);
   const job = startJob('dispatch', { id: f.request.jobId });
   const result = await f.run(); job.finish({ ...result, branch });
   assert.equal(result.ok, true, result.error);
   const dispatchFn = req => dispatchAgent(req, {
     env: { ...process.env, HOME: f.root, PATH: `${f.root}${path.delimiter}${process.env.PATH}` }, bootstrap: async () => 'continue fixture',
   });
   const forked = await continueJob(job.job, 'continue the work', { fork: true, ...(agent === 'codex' ? { atTurn: 't1' } : {}), dispatchFn });
   assert.equal(forked.ok, true, forked.error); assert.notEqual(forked.branch, branch);
   assert.notEqual(forked.sessionId, result.sessionId);
   const resumed = await continueJob(job.job, 'continue the work', { dispatchFn });
   assert.equal(resumed.ok, true, resumed.error); assert.equal(resumed.branch, branch);
   assert.equal(resumed.sessionId, result.sessionId);
   assert.equal(git('branch', '--list', 'meta-harness/*').trim(), '');
   const calls = f.calls();
   if (agent === 'codex') {
     assert.ok(calls.some(c => c.method === 'thread/resume' && c.params.threadId === result.sessionId));
     assert.ok(calls.some(c => c.method === 'thread/fork' && c.params.lastTurnId === 't1'));
   } else {
     assert.ok(calls.some(c => c.argv?.includes('--resume') && !c.argv.includes('--fork-session')));
     assert.ok(calls.some(c => c.argv?.includes('--fork-session')));
   }
   assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
 });
}

test('disposable Codex planning checks its goal but rejects native resumption', { timeout: 10000 }, async t => {
  const f = fixture(t, 'codex');
  const job = startJob('dispatch', { id: f.request.jobId });
  const result = await f.run({ ephemeral: true, permissions: { read: true, write: false }, goal: 'verify plan' });
  job.finish(result);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.ephemeral, true);
  assert.equal(result.goalCheck.met, true);
  const wire = f.calls();
  assert.equal(wire.find(c => c.method === 'thread/start').params.ephemeral, true);
  assert.equal(wire.filter(c => c.method === 'turn/start').length, 2);
  assert.equal(wire.some(c => c.method === 'thread/goal/set' || c.method === 'thread/name/set'), false);
  await assert.rejects(continueJob(job.job, 'continue plan'), /ephemeral planning session/);
});

test('resume continues a branch-less dispatch job in its own folder with the same session (A-123)', { timeout: 20000 }, async t => {
  const f = fixture(t, 'claude');
  repo(t, f.root);
  const job = startJob('dispatch', { id: f.request.jobId });
  const result = await f.run(); job.finish(result);
  assert.equal(result.ok, true, result.error);
  const dispatchFn = req => dispatchAgent(req, {
    env: { ...process.env, HOME: f.root, PATH: `${f.root}${path.delimiter}${process.env.PATH}` }, bootstrap: async () => 'continue fixture',
  });
  const resumed = await continueJob(job.job, 'continue the work', { dispatchFn });
  assert.equal(resumed.ok, true, resumed.error);
  assert.equal(resumed.sessionId, result.sessionId);
  assert.equal(resumed.landing.noChanges, true);
  assert.equal(resumed.landing.branchDeleted, true);
  assert.equal(fs.realpathSync(resumed.workspace), fs.realpathSync(f.root));
});

test('a limit ends the cascade without escalating to another harness', { timeout: 10000 }, async t => {
  const { root } = repo(t); let calls = 0;
  const result = await executeRoutedTask('bounded task', { cwd: root, route: { selected: 'claude' }, pool: ['claude', 'codex'],
    dispatchFn: async () => { calls++; return { ok: false, failureKind: 'limit', error: 'turn cap' }; } });
  assert.equal(result.ok, false); assert.equal(result.failureKind, 'limit'); assert.equal(calls, 1);
});

test('the cascade reviews after the gate and blocks a push on blocking findings', { timeout: 15000 }, async t => {
  const { root, git } = repo(t);
  const { remoteGit } = attachTestRemote(t, root);
  const initial = remoteGit('rev-parse', 'HEAD');
  const order = [];
  const run = blocking => executeRoutedTask('reviewed task', { cwd: root, route: { selected: 'claude' }, pool: ['claude'], maxAttempts: 1, gate: true,
    dispatchFn: async req => { order.push('dispatch'); fs.writeFileSync(path.join(req.cwd, 'edit.txt'), 'edit'); return { ok: true, goalCheck: { met: true, evidence: [], remaining: [] } }; },
    gateFn: () => { order.push('gate'); return { status: 'passed', passed: true }; },
    reviewFn: async options => {
      order.push('review'); assert.equal(options.author, 'claude');
      assert.equal(remoteGit('rev-parse', 'HEAD'), initial, 'nothing was pushed before review');
      return { ok: true, review: { verdict: 'APPROVE', reviewer: 'codex', findings: blocking ? [{ blocking: true, issue: 'repair this' }] : [{ severity: 'suggestion', issue: 'optional' }] } };
    } });
  const blocked = await run(true);
  assert.equal(blocked.ok, false); assert.equal(blocked.attempts[0].failureKind, 'review');
  assert.equal(git('ls-remote', 'origin', 'refs/heads/meta-harness/*').trim(), '');
  assert.deepEqual(order, ['dispatch', 'gate', 'review']); order.length = 0;
  const passed = await run(false);
  assert.equal(passed.ok, true); assert.equal(passed.push.pushed, true);
  assert.equal(passed.review.review.findings[0].severity, 'suggestion');
  assert.equal(remoteGit('rev-parse', 'HEAD').trim(), passed.landing.commit);
  assert.equal(remoteGit('branch', '--list', 'meta-harness/*').trim(), '');
  assert.equal(git('branch', '--list', passed.branch).trim(), '');
});

test('Codex review dispatch uses review/start before the goal check', { timeout: 10000 }, async t => {
  const f = fixture(t, 'codex');
  const result = await f.run({ reviewTarget: { type: 'custom', instructions: 'Review fixture' } });
  assert.equal(result.ok, true, result.error);
  const methods = f.calls().map(c => c.method).filter(Boolean);
  assert.ok(methods.indexOf('review/start') < methods.indexOf('turn/start'));
});

test('a live fork is acknowledged by its driver and starts a separate job', { timeout: 15000 }, async t => {
  const f = fixture(t, 'codex', { hold: true });
  const { git } = repo(t, f.root); const branch = 'meta-harness/live-parent'; git('branch', branch);
  const job = startJob('dispatch', { id: f.request.jobId });
  const running = f.run({ branch });
  await until(() => readProgress(f.request.progressFile).status?.session_id);
  const parentSession = readProgress(f.request.progressFile).status.session_id;
  let childRequest;
  const forked = await continueJob(job.job, 'continue independently', { fork: true, atTurn: 't0', dispatchFn: async request => {
    childRequest = request; return { ok: true, sessionId: request.sessionId };
  } });
  assert.equal(forked.ok, true, forked.error);
  assert.notEqual(childRequest.sessionId, parentSession);
  assert.equal(childRequest.forkSession, false, 'the live driver already forked the session');
  assert.notEqual(forked.branch, branch);
  await appendCommand(job.job, { type: 'reply', text: 'finish parent' });
  const result = await running; job.finish({ ...result, branch });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.sessionId, parentSession);
});

test('malformed goal evidence and a missing cost measurement fail closed', { timeout: 10000 }, async t => {
  const malformed = fixture(t, 'claude', { badGoal: true });
  const bad = await malformed.run();
  assert.equal(bad.ok, false); assert.equal(bad.failureKind, 'goal');
  const empty = fixture(t, 'claude', { emptyEvidence: true });
  assert.equal((await empty.run()).failureKind, 'goal');
  const cost = fixture(t, 'codex');
  const bounded = await cost.run({ maxBudgetUsd: 1 });
  assert.equal(bounded.ok, false); assert.equal(bounded.failureKind, 'limit');
  assert.match(bounded.error, /did not report cost/);
});

test('zero budget prevents launching the agent process', { timeout: 10000 }, async t => {
  const f = fixture(t, 'claude');
  const result = await f.run({ maxBudgetUsd: 0 });
  assert.equal(result.failureKind, 'limit');
  assert.equal(fs.existsSync(f.transcript), false);
});

test('successive sessions share the job turn cap and native Claude receives the remaining cap', { timeout: 10000 }, async t => {
  const f = fixture(t, 'claude');
  const first = await f.run({ maxTurns: 3, maxBudgetUsd: 1 });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.usage.inputTokens + first.usage.outputTokens, 10);
  const second = await f.run({ maxTurns: 3, maxBudgetUsd: 1 });
  assert.equal(second.ok, false); assert.equal(second.failureKind, 'limit');
  const launches = f.calls().filter(c => c.argv);
  assert.equal(launches.at(-1).argv[launches.at(-1).argv.indexOf('--max-turns') + 1], '1');
});

test('a harness without native resume gets a goal check with its prior result and honest capabilities', { timeout: 10000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r45-fallback-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'fallback.events.jsonl');
  const progress = createProgress({ file, harness: 'custom' });
  const script = `let text='';for await(const c of process.stdin)text+=c;
    console.log(text.includes('Check the goal against') && text.includes('work done')
      ? JSON.stringify({met:true,evidence:['prior result retained'],remaining:[]}) : 'work done');`;
  const result = await runSession({ request: { agent: 'custom', cwd: root, prompt: 'task', timeoutMs: 5000 },
    adapter: { id: 'custom', input: 'stdin' }, binary: process.execPath, args: ['-e', script], env: process.env, prompt: 'task', progress });
  progress.close(result);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.capabilities.reply, 'unsupported');
  assert.equal(result.capabilities.goal, 'metaharness');
  assert.equal(readProgress(file).status.capabilities.reply, 'unsupported');
});

test('a deferred question holds the session with no model call until the reply, then continues (A-125)', { timeout: 15000 }, async t => {
  const { appendCommand } = await import('../src/control.mjs');
  const { createMcpTools } = await import('../src/mcp-server.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r45-deferred-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const job = startJob('dispatch', { id: `deferred-${path.basename(root).toLowerCase()}` }).job;
  const launches = path.join(root, 'launches.log');
  const file = path.join(root, 'deferred.events.jsonl');
  const progress = createProgress({ file, harness: 'custom' });
  // The deferred ask returns at once and records the question for the operator.
  const tools = createMcpTools({ job, alertFn: () => {} });
  t.after(() => tools.close());
  const control = new URL('../src/control.mjs', import.meta.url).href;
  const script = `const fs=await import('node:fs');let text='';for await(const c of process.stdin)text+=c;
    fs.appendFileSync(${JSON.stringify(launches)}, JSON.stringify(text.slice(-200))+'\\n');
    if (text.includes('Check the goal against')) console.log(JSON.stringify({met:true,evidence:['answer used'],remaining:[]}));
    else if (text.includes('The operator answered')) console.log('used ' + (text.includes('teal') ? 'teal' : 'nothing'));
    else { const m=await import(${JSON.stringify(control)}); m.appendEvent(process.env.TR_METAHARNESS_JOB,{kind:'question',source:'deferred',requestId:'q-1',text:'["Which color?"]',questions:['Which color?']}); console.log('asked'); }`;
  const running = runSession({ request: { agent: 'custom', cwd: root, prompt: 'task', timeoutMs: 10000, jobId: job },
    adapter: { id: 'custom', input: 'stdin' }, binary: process.execPath, args: ['--input-type=module', '-e', script], env: process.env, prompt: 'task', progress });
  await until(() => readProgress(file).events.some(e => e.kind === 'waiting'));
  const before = fs.readFileSync(launches, 'utf8').trim().split('\n').length;
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(fs.readFileSync(launches, 'utf8').trim().split('\n').length, before, 'no model call while waiting');
  await appendCommand(job, { type: 'reply', text: 'teal' }, { local: true });
  const result = await running;
  progress.close(result);
  assert.equal(result.ok, true, result.error);
  assert.ok(fs.readFileSync(launches, 'utf8').includes('teal'));
  const answer = await tools.call('ask', { questions: ['Deferred?'] });
  assert.match(answer.content[0].text, /End your turn now/);
});

test('finished remote session continuations go to the recorded owner and remote job ID', async () => {
  const job = startJob('route');
  job.finish({ ok: true, execution: { remote: true, node: 'fixture-peer', remoteJob: 'remote-fixture-job', workspace: '/fixture/workspace' } });
  const text = "continue 'literal' $(data)";
  let call;
  const result = await continueJob(job.job, text, { executeOnNodeFn: async (node, request) => {
    call = { node, request }; return { output: '{"ok":true,"sessionId":"remote-session"}' };
  } });
  assert.equal(result.ok, true);
  assert.equal(call.node, 'fixture-peer');
  assert.equal(call.request.cwd, '/fixture/workspace');
  assert.deepEqual(call.request.argv, ['total-recall', 'meta-harness', 'resume', 'remote-fixture-job', text, '--json']);
});
