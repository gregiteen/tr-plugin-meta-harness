import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createResumeDriver } from '../src/session/resume.mjs';
import { getActiveAdapters } from '../src/worker.mjs';

// Only local Node fixtures run here. Hermes and Pi records follow their official
// JSONL docs. Other adapters use the existing worker's one-shot result shapes.
const fixture = String.raw`
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const args = process.argv.slice(2), id = process.env.FAKE_ID, mode = process.env.FAKE_MODE;
const log = value => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ pid: process.pid, ...value }) + '\n');
const flag = name => args[args.indexOf(name) + 1];
const count = fs.existsSync(process.env.FAKE_LOG) ? fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').filter(line => JSON.parse(line).kind === 'start').length : 0;
let session = flag('--session-id');
if (!args.includes('--session-id')) session = 'session-one';
if (args.includes('--fork') || args.includes('--fork-session')) session = 'session-fork';
const write = value => process.stdout.write(JSON.stringify(value) + '\n');
let input = '';
for await (const chunk of process.stdin) input += chunk;
const file = args.includes('--prompt-file') ? flag('--prompt-file') : null;
log({ kind: 'start', args, input, file, prompt: file ? fs.readFileSync(file, 'utf8') : input || args.at(-1), count });
const usage = { input: 3, output: 2, totalTokens: 5, cost: { total: 0.04 } };
const assistant = { role: 'assistant', content: [{ type: 'text', text: 'Done 雪\u2028line' }], stopReason: 'stop', usage };
function result(interrupted = false) {
  if (id === 'pi') {
    write({ type: 'agent_end', messages: [assistant], willRetry: false });
    write({ type: 'agent_settled', aborted: interrupted });
  } else if (id === 'hermes') write({ type: 'result', session_id: session, exit_code: interrupted ? 130 : 0, text: 'Done', tokens: { input: 3, output: 2, total: 5 } });
  else if (['cursor', 'grok'].includes(id)) write({ type: 'result', subtype: 'success', result: 'Done', session_id: session, usage: { input_tokens: 3, output_tokens: 2 } });
  else if (id === 'agy') process.stdout.write(JSON.stringify({
    status: 'SUCCESS', response: 'Done', sessionId: session, num_turns: 1, usage: { input_tokens: 3, output_tokens: 2 },
  }, null, 2));
  else if (id === 'dsh') write({ type: 'final', text: 'Done' });
  else if (id === 'openclaw') write({ status: 'ok', result: { payloads: [{ text: 'Done' }], meta: { agentMeta: { sessionId: session, usage: { input: 3, output: 2 } } } } });
  else if (id === 'muse') write({ type: 'message', text: 'Done', session_id: session });
  else if (id === 'cline') {
    write({type: 'agent_event', event: {type: 'done', reason: 'completed', text: 'Preliminary message'}});
    write({type: 'run_result', finishReason: mode === 'aborted' ? 'aborted' : 'completed', text: 'Done'});
    write({type: 'hook_event', hookEventName: 'TaskComplete'});
  } else if (id === 'openhands') {
    write({kind: 'MessageEvent', source: 'user', llm_message: {role: 'user', content: [{type: 'text', text: 'Prompt'}]}});
    write({kind: 'MessageEvent', source: 'agent', llm_message: assistant});
    if (!interrupted && mode !== 'partial') process.stdout.write('Agent finished\n');
    process.stdout.write('Conversation ID: 9efe25749eed4dccb315a665bc8d539f\n');
  }
  else process.stdout.write('Done');
}
if (mode === 'descendant') {
  const descendant = spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});process.send("ready");setInterval(()=>{},1000)'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  log({ kind: 'descendant', child: descendant.pid });
  descendant.on('message', () => log({ kind: 'descendant-ready', child: descendant.pid }));
}
process.on('SIGTERM', () => {
  log({ kind: 'term' });
  if (mode === 'ignore-term') return;
  setTimeout(() => { result(true); log({ kind: 'exit' }); process.exitCode = 0; clearInterval(hold); }, 40);
});
const hold = setInterval(() => {}, 1000);
// Only now can a stop be handled; the test waits for this, not for 'start', before stopping the run.
log({ kind: 'armed' });
if (id === 'hermes' && mode !== 'no-header') write({ type: 'system', subtype: 'init', model: 'fixture', session_id: session });
if (id === 'pi') write({ type: 'session', version: 3, id: session, cwd: process.cwd() });
if (mode === 'pi-usage' || mode === 'pi-cap' || mode === 'pi-turns') {
  write({ type: 'message_start', message: { role: 'assistant', content: [] } });
  const first = JSON.stringify({ type: 'message_update', usage, assistantMessageEvent: { type: 'text_delta', delta: '雪\u2028line' } }) + '\n';
  const bytes = Buffer.from(first), split = bytes.indexOf(Buffer.from('雪')) + 1;
  process.stdout.write(bytes.subarray(0, split));
  setTimeout(() => {
    process.stdout.write(bytes.subarray(split));
    write({ type: 'message_update', usage, assistantMessageEvent: { type: 'text_delta', delta: 'again' } });
    write({ type: 'message_end', message: assistant });
    if (mode === 'pi-turns') {
      write({ type: 'turn_end', message: assistant, toolResults: [] });
      write({ type: 'turn_end', message: assistant, toolResults: [] });
    }
    if (mode === 'pi-usage') { result(); clearInterval(hold); }
  }, 10);
} else if (mode === 'dsh-steps' || mode === 'dsh-cap' || mode === 'dsh-turns' || mode === 'dsh-tools') {
  // Real dsh-headless frame shapes: per-step usage, turn ends and tool calls.
  const steps = mode === 'dsh-steps' ? 61 : mode === 'dsh-cap' ? 4 : 1;
  write({ type: 'tool_call', tool: 'bash' });
  for (let i = 0; i < steps; i++) {
    write({ type: 'status', phase: 'step_end', turn: 1, step: i + 1, usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 9999 } });
  }
  write({ type: 'tool_result', tool: 'bash', ok: true });
  const turns = mode === 'dsh-turns' ? 2 : 1;
  for (let i = 0; i < turns; i++) write({ type: 'status', phase: 'turn_end', turn: i + 1 });
  result();
  // dsh-cap must keep running so only the metaharness cap can stop it.
  if (mode !== 'dsh-cap') clearInterval(hold);
} else if (['finish', 'failure', 'empty', 'aborted', 'partial'].includes(mode) || (mode === 'reply' && count > 0) || args.includes('--fork-session')) {
  if (mode !== 'empty') result();
  if (mode === 'failure') { process.stderr.write('rate limit exceeded'); process.exitCode = 7; }
  clearInterval(hold);
}
`;

async function waitFor(check, message = 'fixture event') {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const result = check();
    if (result) return result;
    await delay(10);
  }
  throw new Error(`Timed out waiting for ${message}`);
}

function setup(t, { harness = 'hermes', mode = 'hold', options, job, args, onEvent } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-driver-spec-'));
  const script = path.join(root, 'harness.mjs'), logFile = path.join(root, 'runs.jsonl');
  fs.writeFileSync(script, fixture);
  const events = [], children = [], launches = [];
  const driver = createResumeDriver({ harness, binary: 'fake-harness', args, cwd: root,
    env: { ...process.env, FAKE_ID: typeof harness === 'string' ? harness : harness.id, FAKE_MODE: mode, FAKE_LOG: logFile },
    options, job, onEvent: event => { events.push(event); onEvent?.(event); },
    spawnFn: (binary, argv, opts) => {
      assert.equal(binary, 'fake-harness');
      launches.push({ argv, opts });
      const child = spawn(process.execPath, [script, ...argv], opts); children.push(child); return child;
    },
  });
  const allRecords = () => fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  const records = () => allRecords().filter(r => r.kind !== 'armed');
  t.after(async () => { await driver.close(); fs.rmSync(root, { recursive: true, force: true }); });
  return { driver, events, launches, children, root, records, ready: async () => { await waitFor(() => allRecords().find(r => r.kind === 'armed')); return records().find(r => r.kind === 'start'); } };
}

test('resume driver exposes exactly the shared driver interface and only built-in imports', () => {
  const driver = createResumeDriver({ harness: 'dsh', binary: 'unused' });
  assert.deepEqual(Object.keys(driver).sort(), ['answer', 'capabilities', 'close', 'done', 'fork', 'interrupt', 'next', 'send', 'start']);
  assert.deepEqual(driver.capabilities, { reply: 'unsupported', answer: 'unsupported', interrupt: 'metaharness', fork: 'unsupported',
    goal: 'unsupported', limits: 'metaharness', schema: 'unsupported', review: 'unsupported' });
  const source = fs.readFileSync(new URL('../src/session/resume.mjs', import.meta.url), 'utf8');
  for (const match of source.matchAll(/from ['"]([^'"]+)['"]/g)) assert.ok(match[1].startsWith('node:'));
  return driver.close();
});

test('send waits for SIGTERM and exit before it resumes; usage includes both runs', async t => {
  const { driver, records, ready, events } = setup(t, { mode: 'reply' });
  await driver.start('Initial brief'); await ready();
  await waitFor(() => driver.capabilities.reply === 'metaharness');
  const ack = await driver.send('Follow up $(literal) `text`\nnext line');
  assert.deepEqual(ack, { ack: true, via: 'metaharness' });
  const result = await driver.done;
  assert.equal(result.ok, true);
  assert.equal(result.response, 'Done');
  assert.equal(result.sessionId, 'session-one');
  assert.deepEqual(result.usage, { inputTokens: 6, outputTokens: 4, costUsd: null });
  const log = records();
  assert.deepEqual(log.map(r => r.kind), ['start', 'term', 'exit', 'start']);
  assert.equal(log.at(-1).input, 'Follow up $(literal) `text`\nnext line');
  assert.deepEqual(log.at(-1).args.slice(-2), ['--resume', 'session-one']);
  assert.equal(events.filter(event => event.kind === 'finish').length, 1);
  assert.ok(events.some(event => event.kind === 'ack' && event.command === 'send'));
});

test('answer resumes with the supplied value and acknowledges it', async t => {
  const { driver, ready, records, events } = setup(t, { mode: 'reply' });
  await driver.start('Question'); await ready();
  await waitFor(() => driver.capabilities.answer === 'metaharness');
  assert.deepEqual(await driver.answer('question-7', { allow: true }), { ack: true, via: 'metaharness' });
  assert.equal((await driver.done).ok, true);
  assert.equal(records().at(-1).input, '{"allow":true}');
  assert.ok(events.some(event => event.kind === 'ack' && event.command === 'answer'));
});

test('JSON-only harnesses can report their saved session while stopping', async t => {
  const { driver, ready, records } = setup(t, { harness: 'cursor', mode: 'reply' });
  await driver.start('Initial'); await ready();
  assert.equal(driver.capabilities.reply, 'unsupported', 'no saved ID has been reported yet');
  assert.deepEqual(await driver.send('Follow up'), { ack: true, via: 'metaharness' });
  assert.equal((await driver.done).sessionId, 'session-one');
  assert.equal(records().filter(record => record.kind === 'start').length, 2);
});

const selectors = { agy: '--conversation', cursor: '--resume', grok: '--resume', muse: '--session-id', pi: '--session',
  hermes: '--resume', openclaw: '--session-id', aider: '--restore-chat-history', goose: '--resume', openhands: '--resume', cline: '--id' };
for (const [harness, selector] of Object.entries(selectors)) {
  test(`${harness} uses its documented noninteractive resume form`, async t => {
    const sessionId = harness === 'aider' ? '/saved/history.md' : harness === 'openhands' ? '9efe25749eed4dccb315a665bc8d539f' : 'session-one';
    const { driver, ready, records, launches } = setup(t, { harness, mode: 'reply', options: { sessionId } });
    await driver.start('Initial'); await ready();
    assert.equal(driver.capabilities.reply, 'metaharness');
    await driver.send('Reply with 雪\u2028line');
    const result = await driver.done;
    assert.equal(result.ok, true, result.error);
    const last = records().at(-1);
    assert.ok(last.args.includes(selector), JSON.stringify(last.args));
    if (!['aider', 'goose'].includes(harness)) assert.equal(last.args[last.args.indexOf(selector) + 1], sessionId);
    if (harness === 'goose') assert.equal(last.args[last.args.indexOf('--name') + 1], 'session-one');
    if (harness === 'aider') assert.equal(last.args[last.args.indexOf('--chat-history-file') + 1], sessionId);
    if (harness === 'openclaw') assert.deepEqual(result.usage, { inputTokens: 6, outputTokens: 4, costUsd: null });
    assert.equal(last.prompt, 'Reply with 雪\u2028line');
    assert.equal(launches[0].opts.shell, false);
    if (harness === 'muse') assert.equal(fs.existsSync(last.file), false, 'temporary prompt removed after completion');
  });
}

for (const [id, expectedArgs, reply] of [
  ['cline', ['--json', 'Brief'], 'Done'],
  ['openhands', ['--headless', '--json', '--task', 'Brief'], 'Done 雪\u2028line'],
]) test(`${id} launches with the catalog command and returns the completed reply`, async t => {
  const adapter = getActiveAdapters().find(item => item.id === id);
  const { driver, launches } = setup(t, { harness: adapter, args: adapter.args, mode: 'finish' });
  await driver.start('Brief');
  const result = await driver.done;
  assert.deepEqual(launches[0].argv, expectedArgs);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.response, reply);
});

for (const [harness, mode, error] of [
  ['cline', 'aborted', /run ended: aborted/],
  ['openhands', 'partial', /no completed result/],
]) test(`${harness} does not accept ${mode} output as completion`, async t => {
  const { driver } = setup(t, { harness, mode });
  await driver.start('Brief');
  const result = await driver.done;
  assert.equal(result.ok, false);
  assert.match(result.error, error);
});

test('prepared flags stay intact and the prompt remains the -p operand', async t => {
  const { driver, launches } = setup(t, { harness: 'grok', mode: 'finish', args: ['--output-format', 'json', '-p', '--model', 'operator-model'] });
  await driver.start('Brief'); await driver.done;
  assert.deepEqual(launches[0].argv.slice(-2), ['-p', 'Brief']);
  assert.deepEqual(launches[0].argv.slice(0, 4), ['--output-format', 'json', '--model', 'operator-model']);
});

test('unsupported replies persist in the job and reach its next attempt', async t => {
  const job = {};
  const first = setup(t, { harness: 'dsh', job });
  await first.driver.start('Original'); await first.ready();
  assert.deepEqual(await first.driver.send('Queued reply'), { ack: true, via: 'metaharness', queued: true, reply: 'unsupported' });
  await first.driver.answer('approval-1', 'allow');
  assert.equal(first.children.length, 1);
  assert.equal(first.records().some(r => r.kind === 'term'), false);
  await assert.rejects(first.driver.fork(), /unsupported/);
  await first.driver.close();
  const result = await first.driver.done;
  assert.equal(result.pendingMessages.length, 2);
  assert.equal(result.pendingMessages[1].requestId, 'approval-1');
  const next = setup(t, { harness: 'dsh', mode: 'finish', job });
  await next.driver.start('Next attempt');
  assert.equal((await next.driver.done).ok, true);
  assert.equal(next.records()[0].input, 'Next attempt\n\nQueued reply\n\nallow');
  assert.deepEqual(job.pendingMessages, []);
});

test('interrupt leaves the session resumable and does not resolve done', async t => {
  const { driver, ready, records } = setup(t);
  await driver.start('Brief'); await ready();
  await waitFor(() => driver.capabilities.reply === 'metaharness');
  await driver.interrupt();
  assert.equal(records().at(-1).kind, 'exit');
  assert.equal(await Promise.race([driver.done.then(() => 'done'), delay(20, 'pending')]), 'pending');
  await driver.send('Resume after interrupt');
  await waitFor(() => records().filter(r => r.kind === 'start').length === 2);
  assert.equal(records().at(-1).input, 'Resume after interrupt');
});

test('parallel controls run in order without overlapping children', async t => {
  const { driver, ready, records } = setup(t);
  await driver.start('Brief'); await ready();
  await waitFor(() => driver.capabilities.reply === 'metaharness');
  await Promise.all([driver.send('First'), driver.answer('second', 'Second')]);
  await waitFor(() => records().filter(r => r.kind === 'start').length === 3);
  assert.deepEqual(records().map(r => r.kind), ['start', 'term', 'exit', 'start', 'term', 'exit', 'start']);
  assert.deepEqual(records().filter(r => r.kind === 'start').map(r => r.input), ['Brief', 'First', 'Second']);
});

test('close waits for process exit, is idempotent, and ends an interrupted job', async t => {
  const { driver, ready, records } = setup(t);
  await driver.start('Brief'); await ready();
  await driver.close(); await driver.close();
  assert.equal(records().at(-1).kind, 'exit');
  assert.equal((await driver.done).failureKind, 'cancelled');
  await assert.rejects(driver.send('Too late'), /closed/);
});

test('startup remains interruptible before a session header arrives', async t => {
  const { driver, ready } = setup(t, { mode: 'no-header' });
  const starting = driver.start('Brief');
  await ready();
  await driver.interrupt(); await starting;
  assert.equal(await Promise.race([driver.done.then(() => 'done'), delay(20, 'pending')]), 'pending');
  await driver.close();
  assert.equal((await driver.done).failureKind, 'cancelled');
});

test('close can stop a process still waiting for its session header', async t => {
  const { driver, ready } = setup(t, { mode: 'no-header' });
  const starting = driver.start('Brief');
  await ready();
  await driver.close(); await starting;
  assert.equal((await driver.done).failureKind, 'cancelled');
});

for (const harness of ['pi', 'grok']) {
  test(`${harness} forks only through its documented command`, async t => {
    const { driver, ready, records } = setup(t, { harness, options: { sessionId: 'session-one' } });
    await driver.start('Brief'); await ready();
    assert.equal(driver.capabilities.fork, 'metaharness');
    await assert.rejects(driver.fork({ atTurn: 'turn-2' }), /unsupported/);
    assert.deepEqual(await driver.fork(), { sessionId: 'session-fork' });
    const args = records().at(-1).args;
    assert.ok(args.includes(harness === 'pi' ? '--fork' : '--fork-session'));
    if (harness === 'pi') assert.equal(args.includes('--session'), false);
  });
}

test('Pi usage snapshots do not double count; split UTF-8 and Unicode separators survive', async t => {
  const { driver, events } = setup(t, { harness: 'pi', mode: 'pi-usage', options: { maxTokens: 6 } });
  await driver.start('Brief');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.usage, { inputTokens: 3, outputTokens: 2, costUsd: 0.04 });
  assert.ok(events.some(event => event.kind === 'message' && event.text === '雪\u2028line'));
  assert.equal(result.response, 'Done 雪\u2028line');
});

test('61 DSH step reports add up; cached input is not counted (R-67)', async t => {
  const { driver, events } = setup(t, { harness: 'dsh', mode: 'dsh-steps' });
  await driver.start('Brief');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
  // 61 steps x 100 input / 50 output; cacheReadTokens is reported separately.
  assert.deepEqual(result.usage, { inputTokens: 6100, outputTokens: 3050, costUsd: null });
  assert.equal(events.filter(event => event.kind === 'usage').length, 61);
});

test('maxTokens stops a DSH run on the summed step total (R-67)', async t => {
  const { driver, records } = setup(t, { harness: 'dsh', mode: 'dsh-cap', options: { maxTokens: 500 } });
  await driver.start('Brief');
  const result = await driver.done;
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'limit');
  // 4 steps x 150 tokens = 600, past the 500 cap after the fourth report.
  assert.equal(result.usage.inputTokens + result.usage.outputTokens, 600);
  assert.ok(records().some(record => record.kind === 'term'));
});

test('DSH turn_end counts one turn and tool_call starts a step with its tool name (R-68)', async t => {
  const { driver, events } = setup(t, { harness: 'dsh', mode: 'dsh-tools' });
  await driver.start('Brief');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
  assert.ok(events.some(event => event.kind === 'step-start' && event.text === 'bash'));
  assert.ok(events.some(event => event.kind === 'step-end'), 'tool_result still ends the step');
  // Two turn_end frames must count two turns, so a cap of 2 stops the run.
  const turns = setup(t, { harness: 'dsh', mode: 'dsh-turns', options: { maxTurns: 2 } });
  await turns.driver.start('Brief');
  const capped = await turns.driver.done;
  assert.equal(capped.ok, false);
  assert.equal(capped.failureKind, 'limit');
});

// DSH reports `turn_end`. With `maxTurns: 1` the driver judged that already-finished turn as an exceeded
// cap and SIGTERM'd the run as `Metaharness turn limit reached.`, discarding the response it had collected.
// That is why Lesson Review, rule review and skill-gap research never completed while blaming a turn wall
// rather than a quota wall. Internal reasoning is one bounded generation; the run loop still bounds it.
test('a one-turn internal reasoning run returns its result instead of a turn-limit failure', async t => {
  const { driver } = setup(t, { harness: 'dsh', mode: 'dsh-tools', options: { internalReasoning: true, maxTurns: 1 } });
  await driver.start('Brief');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
});

for (const [name, options] of [['tokens', { maxTokens: 5 }], ['budget', { maxBudgetUsd: 0.04 }], ['turns', { maxTurns: 2 }]]) {
  test(`Metaharness stops at the ${name} cap and reports limit`, async t => {
    const { driver, records, events } = setup(t, { harness: 'pi', mode: name === 'turns' ? 'pi-turns' : 'pi-cap', options });
    await driver.start('Brief');
    const result = await driver.done;
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, 'limit');
    assert.equal(records().at(-1).kind, 'exit');
    assert.ok(records().some(r => r.kind === 'term'));
    assert.equal(events.filter(event => event.kind === 'finish').length, 1);
    await assert.rejects(driver.send('Bypass cap'), /closed/);
  });
}

test('limits span resumed processes and a zero cap prevents a launch', async t => {
  const { driver, ready, records } = setup(t, { mode: 'reply', options: { maxTokens: 10 } });
  await driver.start('Brief'); await ready();
  await waitFor(() => driver.capabilities.reply === 'metaharness');
  await driver.send('More');
  assert.equal((await driver.done).failureKind, 'limit');
  assert.equal(records().filter(r => r.kind === 'start').length, 2);
  const zero = setup(t, { options: { maxTurns: 0 } });
  await zero.driver.start('Brief');
  assert.equal((await zero.driver.done).failureKind, 'limit');
  assert.equal(zero.children.length, 0);
});

test('Antigravity returns the last allowed print response and refuses another launch', async t => {
  const { driver, launches, records } = setup(t, { harness: 'agy', mode: 'finish', options: { maxTurns: 1 } });
  await driver.start('One prompt');
  const result = await driver.done;
  assert.equal(result.ok, true, result.error);
  assert.equal(result.response, 'Done');
  assert.equal(result.usage.inputTokens, 3);
  assert.equal(launches.length, 1);
  assert.ok(!records().some(record => record.kind === 'term'));
  assert.equal((await driver.next('Do another turn')).failureKind, 'limit');
  assert.equal(launches.length, 1);
});

test('missing usage stays unknown and process failures cannot pass as completed results', async t => {
  const plain = setup(t, { harness: 'ollama', mode: 'finish', args: ['run', 'fixture-model'] });
  await plain.driver.start('Brief');
  assert.deepEqual((await plain.driver.done).usage, { inputTokens: null, outputTokens: null, costUsd: null });
  const failed = setup(t, { mode: 'failure' });
  await failed.driver.start('Brief');
  const result = await failed.driver.done;
  assert.equal(result.ok, false); assert.equal(result.failureKind, 'quota');
  const empty = setup(t, { mode: 'empty' });
  await empty.driver.start('Brief');
  assert.equal((await empty.driver.done).ok, false);
});

test('spawn errors settle done and reject start without an unhandled rejection', async () => {
  for (const spawnFn of [() => { throw new Error('spawn refused'); }, spawn]) {
    const driver = createResumeDriver({ harness: 'dsh', binary: '/no/such/metaharness-fixture', spawnFn });
    await assert.rejects(driver.start('Brief'));
    assert.equal((await driver.done).failureKind, 'process');
    await driver.close();
  }
});

test('SIGTERM-resistant children are reaped before close returns', async t => {
  const { driver, children, ready } = setup(t, { mode: 'ignore-term', options: { stopGraceMs: 200 } });
  await driver.start('Brief'); await ready();
  await driver.close();
  assert.equal(children[0].signalCode, 'SIGKILL');
  assert.equal((await driver.done).failureKind, 'cancelled');
});

test('stopping a run also stops descendants that retain its output pipes', { skip: process.platform === 'win32' }, async t => {
  const { driver, records } = setup(t, { mode: 'descendant' });
  await driver.start('Brief');
  const child = await waitFor(() => records().find(record => record.kind === 'descendant-ready'));
  await driver.close();
  await waitFor(() => { try { process.kill(child.child, 0); return false; } catch (error) { return error.code === 'ESRCH'; } }, 'descendant exit');
  assert.equal((await driver.done).failureKind, 'cancelled');
});

test('simultaneous jobs keep distinct saved sessions', async t => {
  const one = setup(t, { harness: 'grok' }), two = setup(t, { harness: 'grok' });
  await Promise.all([one.driver.start('One'), two.driver.start('Two')]);
  const [a, b] = await Promise.all([one.ready(), two.ready()]);
  assert.notEqual(a.args[a.args.indexOf('--session-id') + 1], b.args[b.args.indexOf('--session-id') + 1]);
});

test('limits reject invalid values and observer errors cannot stop a run', async t => {
  for (const options of [{ maxTurns: -1 }, { maxTokens: 1.5 }, { maxBudgetUsd: NaN }]) {
    assert.throws(() => createResumeDriver({ harness: 'pi', binary: 'unused', options }), /Invalid/);
  }
  const { driver } = setup(t, { mode: 'finish', onEvent: () => { throw new Error('view failed'); } });
  await driver.start('Brief');
  assert.equal((await driver.done).ok, true);
});
