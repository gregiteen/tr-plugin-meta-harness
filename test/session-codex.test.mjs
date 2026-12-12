import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createCodexDriver } from '../src/session/codex.mjs';

// This process implements the documented JSONL protocol, not a model or the old exec format.
const fakeServer = String.raw`
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
const mode = process.env.FAKE_MODE, log = process.env.FAKE_LOG;
assert.deepEqual(process.argv.slice(2, 5), ['app-server', '--listen', 'stdio://']);
let initialized = false, handshake = false, turns = 0, active = null, answers = 0, unknownAnswered = false;
const write = message => process.stdout.write(JSON.stringify(message) + '\n');
const notify = (method, params) => write({ method, params: { threadId: 'thread-main', ...params } });
const reply = (id, result) => write({ id, result });
const result = text => {
  notify('item/completed', { item: { id: 'final-' + turns, type: 'agentMessage', text, phase: 'final_answer' } });
  const id = active; active = null;
  notify('turn/completed', { turn: { id, status: 'completed', items: [], error: null } });
};
const usage = (inputTokens, outputTokens) => notify('thread/tokenUsage/updated', {
  turnId: active, tokenUsage: { total: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    cachedInputTokens: 2, reasoningOutputTokens: 1 }, last: { inputTokens, outputTokens }, modelContextWindow: 1000000 }
});
const progress = () => {
  notify('item/started', { item: { id: 'shell', type: 'commandExecution', command: 'npm test', status: 'inProgress' } });
  notify('item/commandExecution/outputDelta', { itemId: 'shell', delta: 'tests passed\n' });
  notify('item/completed', { item: { id: 'shell', type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0, aggregatedOutput: 'tests passed' } });
  notify('item/started', { item: { id: 'edit', type: 'fileChange', changes: [{ path: 'a.mjs', kind: { type: 'update' }, diff: '+fix' }] } });
  notify('item/completed', { item: { id: 'edit', type: 'fileChange', changes: [{ path: 'a.mjs', diff: '+fix' }], status: 'completed' } });
  notify('item/completed', { item: { id: 'helper', type: 'collabToolCall', tool: 'spawnAgent', prompt: 'Check the change' } });
  notify('item/reasoning/summaryTextDelta', { itemId: 'reason', delta: 'Reviewing.' });
  notify('item/completed', { item: { id: 'comment', type: 'agentMessage', text: 'Working.', phase: 'commentary' } });
  notify('item/agentMessage/delta', { itemId: 'final-' + turns, delta: '{"answer":' });
  notify('turn/plan/updated', { turnId: active, explanation: 'Check changes', plan: [{ step: 'Test', status: 'completed' }] });
  notify('turn/diff/updated', { turnId: active, diff: '--- a/a.mjs\n+++ b/a.mjs\n+fix' });
  notify('model/rerouted', { turnId: active, fromModel: 'selected', toModel: 'available', reason: 'capacity' });
  notify('hook/started', { run: { id: 'hook', eventName: 'preToolUse', status: 'running' } });
  notify('hook/completed', { run: { id: 'hook', eventName: 'preToolUse', status: 'completed' } });
  usage(8, 2); usage(8, 2); usage(11, 4);
};
const request = (id, method, fields = {}) => write({ id, method, params: {
  threadId: 'thread-main', turnId: active, itemId: 'item-' + id, ...fields
} });
const rl = createInterface({ input: process.stdin });
rl.on('line', line => {
  try {
    const message = JSON.parse(line);
    fs.appendFileSync(log, JSON.stringify(message) + '\n');
    assert.equal(Object.hasOwn(message, 'jsonrpc'), false);
    const { id, method, params } = message;
    if (method === 'initialize') {
      assert.equal(handshake, false); handshake = true;
      assert.equal(params.clientInfo.name, 'metaharness');
      assert.equal(params.capabilities.experimentalApi, true);
      if (mode === 'init-error') { write({ id, error: { code: -32600, message: 'Initialization refused' } }); return; }
      if (mode === 'pending-init') return;
      reply(id, { userAgent: 'codex/fake', platformFamily: 'unix', platformOs: 'macos' }); return;
    }
    if (method === 'initialized') { assert.equal(handshake, true); initialized = true; return; }
    assert.equal(initialized, true, 'initialized must precede all thread operations');
    if (!method) {
      if (id === 'unknown') {
        assert.equal(message.error.code, -32601);
        unknownAnswered = true;
      } else {
        assert.ok(Object.hasOwn(message, 'result'));
        answers += 1;
      }
      if (answers === 5 && unknownAnswered) result('Questions answered.');
      return;
    }
    if (method === 'thread/start' || method === 'thread/resume') {
      assert.equal(params.sandbox, 'danger-full-access');
      assert.equal(params.cwd, process.cwd());
      if (method === 'thread/resume') { assert.ok(params.threadId); assert.equal(params.excludeTurns, true); }
      // A server that honors the flag reports it on the thread; ignore-ephemeral models one that drops it.
      reply(id, { thread: { id: 'thread-main', sessionId: 'root-session', ...(params.ephemeral && mode !== 'ignore-ephemeral' ? { ephemeral: true } : {}) },
        ...(mode === 'different-model' ? { model: 'unselected' } : {}) }); return;
    }
    if (method === 'thread/name/set') { reply(id, {}); return; }
    if (method === 'thread/goal/set') {
      reply(id, {});
      // The server starts a goal continuation turn by itself as soon as the goal is set.
      if (mode === 'goal-start-continuation') { active = 'continuation'; notify('turn/started', { turn: { id: active, status: 'inProgress', items: [] } }); }
      return;
    }
    if (method === 'thread/fork') {
      notify('thread/started', { thread: { id: 'thread-fork', sessionId: 'root-session' } });
      notify('turn/completed', { threadId: 'thread-fork', turn: { id: 'unrelated', status: 'failed', items: [] } });
      reply(id, { thread: { id: 'thread-fork', sessionId: 'root-session' } }); return;
    }
    if (method === 'turn/start') {
      assert.equal(params.threadId, 'thread-main');
      // A thread goal lets the server continue on its own; a schema turn is then refused while it runs.
      if (['goal-continuation', 'goal-start-continuation'].includes(mode) && active && params.outputSchema) {
        write({ id, error: { code: -32600, message: 'failed to submit turn input: ActiveTurnOutputSchemaMismatch' } }); return;
      }
      turns += 1; active = 'turn-' + turns;
      const turn = { id: active, status: 'inProgress', items: [] };
      notify('turn/started', { turn });
      if (mode === 'early-complete') { result('Early completion.'); reply(id, { turn }); return; }
      reply(id, { turn });
      if (mode === 'goal-continuation' && params.outputSchema) { result('{"met":true}'); return; }
      if (mode === 'goal-start-continuation' && params.outputSchema) { result('{"answer":"verified"}'); return; }
      if (mode === 'goal-continuation' && turns === 1) {
        result('Work done.');
        setTimeout(() => { turns += 1; active = 'turn-' + turns; notify('turn/started', { turn: { id: active, status: 'inProgress', items: [] } }); }, 10);
        return;
      }
      if (mode === 'success') { progress(); result('{"answer":"verified"}'); }
      if (mode === 'fragmented') {
        const wire = JSON.stringify({ method: 'item/agentMessage/delta', params: { threadId: 'thread-main', itemId: 'partial', delta: 'café ✓' } }) + '\n';
        const buffer = Buffer.from(wire), at = buffer.indexOf(Buffer.from('é')) + 1;
        process.stdout.write(buffer.subarray(0, at));
        setImmediate(() => { process.stdout.write(buffer.subarray(at)); result('café ✓'); });
      }
      if (mode === 'chatty') {
        // A noisy command: total output far beyond the frame cap, in small notifications.
        notify('item/started', { item: { id: 'search', type: 'commandExecution', command: 'rg docs', status: 'inProgress' } });
        for (let i = 0; i < 400; i += 1) notify('item/commandExecution/outputDelta', { itemId: 'search', delta: 'x'.repeat(1000) + '\n' });
        result('Searched.');
      }
      if (mode === 'oversize') process.stdout.write('{"method":"item/agentMessage/delta","params":{"delta":"' + 'y'.repeat(200000));
      if (mode === 'malformed') process.stdout.write('{invalid JSON\n');
      if (mode === 'crash') process.exitCode = 7, process.stdin.destroy(), rl.close();
      if (mode === 'invalid-schema') result('not JSON');
      if (mode === 'failure') notify('turn/completed', { turn: { id: active, status: 'failed', items: [], error: { message: 'Allowance exhausted', codexErrorInfo: 'usageLimitExceeded' } } });
      if (mode === 'retry') {
        notify('error', { error: { message: 'Transient', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 503 } } }, willRetry: true });
        result('Recovered.');
      }
      if (mode === 'limit') { usage(8, 2); usage(8, 2); }
      if (mode === 'requests') {
        request(0, 'item/commandExecution/requestApproval', { command: 'npm test', cwd: process.cwd() });
        request('file', 'item/fileChange/requestApproval', { grantRoot: process.cwd() });
        request(17, 'item/permissions/requestApproval', { permissions: { network: { enabled: true } }, cwd: process.cwd(), environmentId: 'local' });
        request('question', 'tool/requestUserInput', { questions: [{ id: 'choice', header: 'Choice', question: 'Which?', options: [] }] });
        request('many', 'item/tool/requestUserInput', { questions: [{ id: 'a', question: 'First?' }, { id: 'b', question: 'Second?' }] });
        request('cleared', 'tool/requestUserInput', { questions: [{ id: 'gone', question: 'Gone?' }] });
        notify('serverRequest/resolved', { requestId: 'cleared' });
        notify('turn/plan/updated', { explanation: 'Requests ready', plan: [] });
        request('unknown', 'future/clientMethod');
      }
      if (turns > 1) result('Continued.');
      return;
    }
    if (method === 'turn/steer') {
      assert.equal(params.threadId, 'thread-main'); assert.equal(params.expectedTurnId, active);
      assert.deepEqual(Object.keys(params).sort(), ['expectedTurnId', 'input', 'threadId']);
      const text = params.input[0].text;
      if (mode === 'unsupported') { write({ id, error: { code: -32601, message: 'Unknown method' } }); return; }
      if (text === 'race') { result('Before steer.'); write({ id, error: { code: -32600, message: 'No active turn' } }); return; }
      if (text === 'finish-before-ack') { result('Steered.'); reply(id, { turnId: 'turn-1' }); return; }
      reply(id, { turnId: active });
      if (text === 'complete') result('Completed.');
      return;
    }
    if (method === 'turn/interrupt') {
      assert.equal(params.turnId, active); assert.equal(params.threadId, 'thread-main');
      const turnId = active; active = null;
      reply(id, {}); notify('turn/completed', { turn: { id: turnId, status: 'interrupted', items: [], error: null } }); return;
    }
    throw new Error('Unexpected method: ' + method);
  } catch (error) { console.error(error); process.exitCode = 9; process.stdin.destroy(); rl.close(); }
});
`;

function fixture(t, mode = 'control', options = {}, observe = () => {}) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-codex-')));
  const script = path.join(directory, 'app-server.mjs'), log = path.join(directory, 'wire.jsonl');
  const codexHome = path.join(directory, '.codex');
  fs.writeFileSync(script, fakeServer);
  const events = [], children = [], launches = [];
  const driver = createCodexDriver({ harness: 'codex', binary: process.execPath, args: [script], cwd: directory,
    env: { ...process.env, CODEX_HOME: codexHome, FAKE_MODE: mode, FAKE_LOG: log }, job: { id: 'job-codex' }, options,
    onEvent: event => { events.push(event); observe(event); },
    spawnFn: (binary, args, config) => {
      launches.push({ binary, args, config });
      const child = spawn(binary, args, config); children.push(child); return child;
    } });
  t.after(async () => {
    await driver.close();
    for (const child of children) assert.ok(child.exitCode !== null || child.signalCode !== null, 'owned server stopped');
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { driver, events, launches, codexHome, wire: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [] };
}

test('Codex bounds one protocol message, not the total output of a long or noisy job', { timeout: 8000 }, async t => {
  const { driver } = fixture(t, 'chatty', { maxFrameBytes: 64 * 1024 });
  await driver.start('Search the docs.');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
  assert.equal(result.response, 'Searched.');
});

test('Codex fails a single protocol message over the frame cap as a transport fault', { timeout: 8000 }, async t => {
  const { driver } = fixture(t, 'oversize', { maxFrameBytes: 64 * 1024 });
  await driver.start('Send one huge message.');
  const result = await driver.done;
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'transport');
  assert.match(result.error, /single protocol message over 65536 bytes/);
});

test('Codex recovers when a goal continuation already holds the thread at the first schema turn', { timeout: 8000 }, async t => {
  const schema = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false };
  const { driver, wire } = fixture(t, 'goal-start-continuation', { goal: 'Finish the job', resultSchema: schema });
  await driver.start('Answer with the schema.');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.structured, { answer: 'verified' });
  const methods = wire().map(message => message.method);
  // The continuation is interrupted either before the first turn/start or after its refusal; the schema turn must come last.
  const afterGoal = methods.slice(methods.indexOf('thread/goal/set') + 1);
  assert.equal(afterGoal.includes('turn/interrupt'), true);
  assert.equal(afterGoal.at(-1), 'turn/start');
});

test('Codex requests the exact selected model and refuses a replacement before the turn', async t => {
  const { driver, wire } = fixture(t, 'different-model', { exactModel: 'selected-exact' });
  await assert.rejects(driver.start('Use the selected model.'), /reported unselected for selected model selected-exact; no turn was started/);
  assert.equal(wire().find(message => message.method === 'thread/start').params.model, 'selected-exact');
  assert.equal(wire().some(message => message.method === 'turn/start'), false);
  assert.equal((await driver.done).model, 'unselected');
});

test('Codex initializes, names the thread, sets its goal and schema, and maps live events', { timeout: 8000 }, async t => {
  const schema = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'], additionalProperties: false };
  const { driver, events, wire, launches, codexHome } = fixture(t, 'success', {
    name: 'Codex S3', goal: 'Finish S3', approvalPolicy: 'operator', effort: 'high', resultSchema: schema
  });
  assert.equal(driver.capabilities.reply, 'unsupported');
  await driver.start('Build the driver.');
  const result = await driver.done;
  assert.equal(result.ok, true);
  assert.equal(result.response, '{"answer":"verified"}');
  assert.deepEqual(result.structured, { answer: 'verified' });
  assert.equal(result.sessionId, 'thread-main');
  assert.deepEqual(result.usage, { inputTokens: 11, outputTokens: 4, costUsd: null });
  const messages = wire();
  assert.deepEqual(messages.map(message => message.method), ['initialize', 'initialized', 'thread/start', 'thread/name/set', 'thread/goal/set', 'turn/start']);
  assert.equal(messages[2].params.approvalPolicy, 'never');
  assert.deepEqual(messages[3].params, { threadId: 'thread-main', name: 'Codex S3' });
  assert.deepEqual(messages[4].params, { threadId: 'thread-main', objective: 'Finish S3' });
  assert.deepEqual(messages[5].params, { threadId: 'thread-main', input: [{ type: 'text', text: 'Build the driver.' }], effort: 'high', outputSchema: schema });
  assert.equal(launches[0].config.shell, false);
  const managedHome = path.join(codexHome, 'metaharness-jobs');
  const sqlite = path.join(managedHome, 'sqlite');
  assert.equal(launches[0].config.env.CODEX_HOME, managedHome);
  assert.equal(launches[0].config.env.CODEX_SQLITE_HOME, sqlite);
  assert.deepEqual(launches[0].args.slice(-2), ['-c', `sqlite_home=${JSON.stringify(sqlite)}`]);
  assert.equal(fs.readlinkSync(path.join(managedHome, 'auth.json')), path.join(codexHome, 'auth.json'));
  assert.equal(fs.readlinkSync(path.join(managedHome, 'auth.lock')), path.join(codexHome, 'auth.lock'));
  assert.deepEqual(driver.capabilities, { reply: 'native', interrupt: 'native', answer: 'native', fork: 'native', goal: 'native', limits: 'metaharness', schema: 'native', review: 'native' });
  const session = events.find(event => event.kind === 'session');
  assert.equal(session.rootSessionId, 'root-session');
  assert.equal(session.capabilities.goal, 'native');
  assert.ok(events.some(event => event.kind === 'step-start' && event.item.type === 'commandExecution'));
  assert.ok(events.some(event => event.kind === 'step-end' && event.item.exitCode === 0));
  assert.ok(events.some(event => event.kind === 'message' && event.text === 'tests passed\n'));
  assert.ok(events.some(event => event.kind === 'message' && event.delta));
  assert.deepEqual(events.find(event => event.kind === 'plan').steps, [{ step: 'Test', status: 'completed' }]);
  assert.match(events.find(event => event.kind === 'diff').summary, /a.mjs/);
  assert.equal(events.find(event => event.kind === 'reroute').to, 'available');
  assert.deepEqual(events.filter(event => event.kind === 'hook').map(event => [event.name, event.phase]), [['preToolUse', 'started'], ['preToolUse', 'completed']]);
  assert.ok(events.some(event => event.kind === 'subagent' && event.text === 'Check the change'));
  assert.equal(events.filter(event => event.kind === 'finish').length, 1);
});

test('Codex steers an active turn, forks at a turn, and preserves the source thread', { timeout: 8000 }, async t => {
  const { driver, events, wire } = fixture(t);
  await driver.start('Initial brief.');
  assert.deepEqual(await driver.send('Focus on tests.'), { ack: true, via: 'native' });
  assert.deepEqual(await driver.fork({ atTurn: 'turn-0' }), { sessionId: 'thread-fork' });
  assert.deepEqual(await driver.fork(), { sessionId: 'thread-fork' });
  await driver.send('complete');
  assert.equal((await driver.done).response, 'Completed.');
  const forks = wire().filter(message => message.method === 'thread/fork');
  assert.deepEqual(forks.map(message => message.params), [
    { threadId: 'thread-main', excludeTurns: true, lastTurnId: 'turn-0' },
    { threadId: 'thread-main', excludeTurns: true }
  ]);
  assert.equal(wire().filter(message => message.method === 'turn/start').length, 1);
  assert.deepEqual(events.filter(event => event.kind === 'ack').map(event => event.command), ['send', 'fork', 'fork', 'send']);
});

test('Codex interrupts natively and starts a queued continuation when the turn is idle', { timeout: 8000 }, async t => {
  const { driver, wire } = fixture(t);
  await driver.start('Initial brief.');
  await driver.interrupt();
  await driver.send('Continue after the interrupt.');
  const result = await driver.done;
  assert.equal(result.ok, true);
  assert.equal(result.response, 'Continued.');
  assert.deepEqual(wire().filter(message => message.method?.startsWith('turn/')).map(message => message.method), ['turn/start', 'turn/interrupt', 'turn/start']);
});

test('Codex resumes the supplied thread and uses the job name and native policy', { timeout: 8000 }, async t => {
  const { driver, wire } = fixture(t, 'early-complete', { sessionId: 'old-thread', approvalPolicy: 'never' });
  await driver.start('Resume this job.');
  assert.equal((await driver.done).ok, true);
  assert.equal(wire().find(message => message.method === 'thread/resume').params.threadId, 'old-thread');
  assert.equal(wire().find(message => message.method === 'thread/name/set').params.name, 'job-codex');
  await driver.interrupt(); // Idle interruption is an acknowledged no-op.
  assert.equal(wire().some(message => message.method === 'turn/interrupt'), false);
});

test('Codex resumes a private copy of a legacy archived rollout', { timeout: 8000 }, async t => {
  const sessionId = '01a22f4a-5108-7d51-bf21-2cc932d9c134';
  const { driver, wire, codexHome, launches } = fixture(t, 'early-complete', { sessionId });
  const archive = path.join(codexHome, 'archived_sessions');
  fs.mkdirSync(archive, { recursive: true });
  const filename = `rollout-2026-11-30T11-30-23-${sessionId}.jsonl`;
  const rollout = path.join(archive, filename);
  fs.writeFileSync(rollout, 'legacy history');
  await driver.start('Resume the archived job.');
  assert.equal((await driver.done).ok, true);
  const request = wire().find(message => message.method === 'thread/resume').params;
  assert.equal(request.threadId, sessionId);
  assert.equal(Object.hasOwn(request, 'path'), false);
  const copy = path.join(launches[0].config.env.CODEX_HOME, 'sessions', '2026', '11', '30', filename);
  assert.equal(fs.readFileSync(copy, 'utf8'), 'legacy history');
  assert.equal(fs.statSync(copy).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(rollout, 'utf8'), 'legacy history');
});

test('Codex answers approvals, permissions, and questions with exact protocol payloads', { timeout: 8000 }, async t => {
  let received;
  const requestsReady = new Promise(resolve => { received = resolve; });
  const { driver, events, wire } = fixture(t, 'requests', {}, event => { if (event.kind === 'plan' && event.text === 'Requests ready') received(); });
  await driver.start('Ask the operator.');
  await requestsReady;
  assert.equal(events.filter(event => event.kind === 'approval').length, 3);
  assert.equal(events.find(event => event.requestId === 'question').questions[0].id, 'choice');
  await assert.rejects(driver.answer('cleared', 'late'), /No pending/);
  await assert.rejects(driver.answer('many', 'ambiguous'), /each question/);
  await assert.rejects(driver.answer(17, { permissions: {}, scope: 'forever' }), /Invalid permission/);
  await assert.rejects(driver.answer('question', { wrong: 'id' }), /Unknown question/);
  const answering = driver.answer('0', 'allow'); // CLI request IDs may arrive as text; response must preserve the number.
  await assert.rejects(driver.answer(0, 'deny'), /No pending/);
  await answering;
  await driver.answer('file', { decision: 'acceptForSession' });
  await driver.answer(17, { permissions: { network: { enabled: true } }, scope: 'session' });
  await driver.answer('question', 'First option');
  await driver.answer('many', { answers: { a: { answers: ['one', 'two'] }, b: { answers: ['free text'] } } });
  assert.equal((await driver.done).ok, true);
  const responses = wire().filter(message => !message.method);
  assert.deepEqual(responses.filter(message => message.id !== 'unknown'), [
    { id: 0, result: { decision: 'accept' } },
    { id: 'file', result: { decision: 'acceptForSession' } },
    { id: 17, result: { permissions: { network: { enabled: true } }, scope: 'session' } },
    { id: 'question', result: { answers: { choice: { answers: ['First option'] } } } },
    { id: 'many', result: { answers: { a: { answers: ['one', 'two'] }, b: { answers: ['free text'] } } } }
  ]);
  assert.equal(responses.find(message => message.id === 'unknown').error.code, -32601);
  await assert.rejects(driver.answer(0, 'deny'), /No pending/);
});

test('Codex interrupts once at the token cap and returns a limit failure', { timeout: 8000 }, async t => {
  const { driver, wire } = fixture(t, 'limit', { maxTokens: 10 });
  await driver.start('Stay within ten tokens.');
  const result = await driver.done;
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'limit');
  assert.deepEqual(result.usage, { inputTokens: 8, outputTokens: 2, costUsd: null });
  assert.equal(wire().filter(message => message.method === 'turn/interrupt').length, 1);
  await assert.rejects(driver.send('Do more.'), /token limit/);
});

for (const text of ['race', 'finish-before-ack']) {
  test(`Codex drains queued controls when completion races ${text}`, { timeout: 8000 }, async t => {
    const { driver, events, wire } = fixture(t);
    await driver.start('Initial brief.');
    assert.deepEqual(await driver.send(text), { ack: true, via: 'native' });
    const result = await driver.done;
    assert.equal(result.ok, true);
    assert.equal(result.response, text === 'race' ? 'Continued.' : 'Steered.');
    assert.equal(wire().filter(message => message.method === 'turn/start').length, text === 'race' ? 2 : 1);
    assert.equal(events.filter(event => event.kind === 'finish').length, 1);
    assert.ok(events.findIndex(event => event.kind === 'ack') < events.findIndex(event => event.kind === 'finish'));
  });
}

test('Codex handles fragmented UTF-8 JSONL and authoritative completed text', { timeout: 8000 }, async t => {
  const { driver } = fixture(t, 'fragmented');
  await driver.start('Read fragmented output.');
  assert.equal((await driver.done).response, 'café ✓');
});

test('Codex completes a turn that finishes before the turn/start response', { timeout: 8000 }, async t => {
  const { driver } = fixture(t, 'early-complete');
  await driver.start('Finish immediately.');
  assert.equal((await driver.done).response, 'Early completion.');
});

test('Codex demotes a method rejected by the server without inventing support from its version', { timeout: 8000 }, async t => {
  const { driver } = fixture(t, 'unsupported');
  await driver.start('Initial brief.');
  await assert.rejects(driver.send('steer'), /Unknown method/);
  assert.equal(driver.capabilities.reply, 'unsupported');
});

for (const [mode, kind, pattern] of [
  ['malformed', 'protocol', /JSON/], ['crash', 'process', /exited/],
  ['failure', 'quota', /Allowance exhausted/], ['invalid-schema', 'schema', /invalid JSON/]
]) {
  test(`Codex reports ${mode} without a false success`, { timeout: 8000 }, async t => {
    const { driver } = fixture(t, mode, mode === 'invalid-schema' ? { resultSchema: { type: 'object' } } : {});
    await driver.start('Run the job.').catch(() => {});
    const result = await driver.done;
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, kind);
    assert.match(result.error, pattern);
  });
}

test('Codex keeps recoverable server errors separate from turn failure', { timeout: 8000 }, async t => {
  const { driver, events } = fixture(t, 'retry');
  await driver.start('Retry transient errors.');
  assert.equal((await driver.done).ok, true);
  assert.equal(events.find(event => event.kind === 'error').willRetry, true);
});

test('Codex reports initialization rejection and closes the owned server', { timeout: 8000 }, async t => {
  const { driver } = fixture(t, 'init-error');
  await assert.rejects(driver.start('Initial brief.'), /Initialization refused/);
  assert.equal((await driver.done).ok, false);
  await driver.close();
});

test('Codex close releases pending RPC calls and is idempotent', { timeout: 8000 }, async t => {
  let launched;
  const seen = new Promise(resolve => { launched = resolve; });
  const { driver, launches } = fixture(t, 'pending-init');
  const starting = driver.start('Wait for init.');
  starting.catch(() => {});
  // A tick allows spawn and the initial request; close must also work before a handshake reply.
  setImmediate(launched); await seen;
  assert.equal(launches.length, 1);
  await driver.close(); await driver.close();
  await assert.rejects(starting, /closed/);
  assert.equal((await driver.done).failureKind, 'cancelled');
  await assert.rejects(driver.send('late'), /closed/);
});

test('Codex spawn failure resolves done and rejects start', { timeout: 8000 }, async () => {
  const driver = createCodexDriver({ binary: '/no-such-codex-binary', cwd: process.cwd() });
  await assert.rejects(driver.start('Initial brief.'), /ENOENT/);
  assert.equal((await driver.done).failureKind, 'spawn');
  await driver.close();
});

test('Codex handles a synchronous spawn error without a live child', async () => {
  const driver = createCodexDriver({ spawnFn: () => { throw new Error('Cannot spawn'); } });
  await assert.rejects(driver.start('Initial brief.'), /Cannot spawn/);
  assert.equal((await driver.done).failureKind, 'spawn');
  await driver.close();
});

test('Codex validates inputs and can close without starting a process', async () => {
  let calls = 0;
  const driver = createCodexDriver({ options: { maxTokens: 0 }, spawnFn: () => { calls += 1; } });
  await assert.rejects(driver.send('too soon'), /Start/);
  await assert.rejects(driver.start('Initial brief.'), /positive integer/);
  assert.equal(calls, 0);
  await driver.close();
  const idle = createCodexDriver({});
  await idle.close();
  assert.equal((await idle.done).failureKind, 'cancelled');
  await assert.rejects(idle.start('late'), /closed/);
});

test('an ephemeral Codex thread starts with ephemeral: true and skips thread naming and goals', { timeout: 8000 }, async t => {
  const { driver, wire, launches, codexHome } = fixture(t, 'success', { ephemeral: true, name: 'ignored', goal: 'ignored' });
  await driver.start('Reason once.');
  const result = await driver.done;
  assert.equal(result.ok, true);
  const messages = wire();
  assert.deepEqual(messages.map(message => message.method), ['initialize', 'initialized', 'thread/start', 'turn/start']);
  assert.deepEqual(messages[2].params, { ephemeral: true, cwd: messages[2].params.cwd, sandbox: 'danger-full-access', approvalPolicy: 'never' });
  assert.equal(launches[0].config.env.CODEX_HOME, codexHome);
  assert.equal(fs.existsSync(codexHome), false);
  await assert.rejects(driver.fork(), /ephemeral Codex thread cannot fork/);
  assert.equal(wire().some(message => message.method === 'thread/fork'), false);
});

test('a Codex server that ignores ephemeral is refused before any turn starts', { timeout: 8000 }, async t => {
  const { driver, wire } = fixture(t, 'ignore-ephemeral', { ephemeral: true });
  await assert.rejects(driver.start('Reason once.'), /ignored ephemeral/);
  const result = await driver.done;
  assert.equal(result.ok, false);
  assert.deepEqual(wire().map(message => message.method), ['initialize', 'initialized', 'thread/start']);
});

test('an ephemeral Codex thread cannot resume or fork', { timeout: 8000 }, async t => {
  const { driver, wire } = fixture(t, 'success', { ephemeral: true, sessionId: 'old-thread' });
  await assert.rejects(driver.start('Reason once.'), /cannot resume or fork/);
  assert.equal(wire().some(message => message.method === 'thread/resume' || message.method === 'turn/start'), false);
});

test('a goal check after a server-started goal continuation interrupts it instead of failing the job', { timeout: 8000 }, async t => {
  const schema = { type: 'object', properties: { met: { type: 'boolean' } }, required: ['met'], additionalProperties: false };
  const { driver, wire } = fixture(t, 'goal-continuation', { goal: 'Finish the work' });
  await driver.start('Do the work.');
  assert.equal((await driver.done).ok, true);
  await new Promise(resolve => setTimeout(resolve, 60));
  const check = await driver.next('Check the goal.', { resultSchema: schema });
  assert.equal(check.ok, true, JSON.stringify({ check, wire: wire().map(message => message.method || message.error?.message || 'reply') }));
  const methods = wire().map(message => message.method).filter(Boolean);
  assert.ok(methods.includes('turn/interrupt'), 'the continuation was interrupted');
  assert.equal(methods.filter(method => method === 'turn/start').length, 2);
});
