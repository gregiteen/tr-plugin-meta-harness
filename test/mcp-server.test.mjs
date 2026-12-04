import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { configDir, brainDir } from '../src/paths.mjs';
import { appendCommand, jobPaths, tailInbox, waitingRequests } from '../src/control.mjs';
import { deliverMcpAlert, mcpConfigFor, NO_ANSWER, QUESTION_TIMEOUT_MS } from '../src/mcp-server.mjs';

const rows = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];

test('MCP outbound alerts fail closed in test mode when the sink is absent', async t => {
  const previousMode = process.env.TR_META_HARNESS_TEST_MODE;
  const previousSink = process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  const previousBin = process.env.TOTAL_RECALL_BIN;
  let calls = 0;
  process.env.TR_META_HARNESS_TEST_MODE = '1';
  delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
  process.env.TOTAL_RECALL_BIN = '/forbidden/live-alert-cli';
  t.after(() => {
    if (previousMode === undefined) delete process.env.TR_META_HARNESS_TEST_MODE;
    else process.env.TR_META_HARNESS_TEST_MODE = previousMode;
    if (previousSink === undefined) delete process.env.TR_META_HARNESS_ALERT_TEST_SINK;
    else process.env.TR_META_HARNESS_ALERT_TEST_SINK = previousSink;
    if (previousBin === undefined) delete process.env.TOTAL_RECALL_BIN;
    else process.env.TOTAL_RECALL_BIN = previousBin;
  });
  const receipt = await deliverMcpAlert({ kind: 'synthetic', text: 'fixture event' }, { job: 'fixture', run: async () => { calls += 1; } });
  assert.equal(receipt.blocked, true);
  assert.equal(receipt.delivered, false);
  assert.equal(calls, 0);
});
async function until(check) {
  const deadline = Date.now() + 5000;
  while (!check()) { if (Date.now() > deadline) throw new Error('Timed out waiting for MCP'); await delay(10); }
}
function fixture(t) {
  const id = `mcp-${randomUUID()}`;
  const files = jobPaths(id);
  const log = path.join(configDir(), 'jobs', `${id}.log`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, JSON.stringify({ job: id, pid: process.pid }) + '\n');
  t.after(() => { for (const file of [log, files.inbox, files.events]) fs.rmSync(file, { force: true }); });
  return { id, ...files };
}

// This client speaks the MCP JSONL transport to the real CLI entry point. It never starts a model.
function client(t, job, args = [], env = {}) {
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    'import("./cli.mjs").then(m=>m.run(["node","total-recall","meta-harness","mcp",...process.argv.slice(1)]))', '--', ...args],
  // These cases cover the blocking ask; the deferred default is covered in session-dispatch.test.mjs.
  { env: { ...process.env, TR_METAHARNESS_JOB: job, TR_METAHARNESS_DEFER_QUESTIONS: '0', ...env } });
  let next = 0, stderr = '';
  const messages = [], pending = new Map();
  child.stderr.on('data', chunk => { stderr += chunk; });
  createInterface({ input: child.stdout }).on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { assert.fail(`Non-JSON stdout: ${line}`); }
    assert.equal(message.jsonrpc, '2.0', line);
    messages.push(message); pending.get(message.id)?.(message); pending.delete(message.id);
  });
  const closed = new Promise(resolve => child.on('close', code => resolve(code)));
  t.after(async () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
    const code = await closed; clearTimeout(timer);
    assert.equal(code, 0, stderr);
  });
  const send = value => child.stdin.write(JSON.stringify(value) + '\n');
  const request = (method, params = {}) => {
    const id = ++next;
    const response = new Promise(resolve => pending.set(id, resolve));
    send({ jsonrpc: '2.0', id, method, params });
    return { id, response };
  };
  return { child, messages, send, request, closed,
    async init(version = '2025-11-25') {
      const result = await request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'fake-harness', version: '1' } }).response;
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      return result;
    },
  };
}

test('MCP initializes, lists exact tool schemas, and returns protocol errors without stdout noise', { timeout: 8000 }, async t => {
  const job = fixture(t), wire = client(t, job.id);
  assert.equal((await wire.request('tools/list').response).error.code, -32002);
  const init = await wire.init('2025-06-18');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  const list = (await wire.request('tools/list').response).result.tools;
  assert.deepEqual(list.map(tool => tool.name), ['ask', 'approve']);
  assert.deepEqual(list[1].inputSchema.required, ['tool_name', 'input']);
  assert.equal((await wire.request('unknown').response).error.code, -32601);
  assert.equal((await wire.request('tools/call', { name: 'unknown', arguments: {} }).response).error.code, -32602);
  assert.equal((await wire.request('tools/call', { name: 'ask', arguments: { questions: [] } }).response).error.code, -32602);
  assert.equal((await wire.request('tools/call', { name: 'approve', arguments: { tool_name: 'Bash', input: [] } }).response).error.code, -32602);
  wire.child.stdin.write('{broken}\n');
  wire.child.stdin.write('[]\n');
  await until(() => wire.messages.some(row => row.error?.code === -32700) && wire.messages.some(row => row.error?.code === -32600));
  wire.send({ jsonrpc: '2.0', method: 'notifications/unrecognized' });
  assert.deepEqual((await wire.request('ping').response).result, {});
});

test('ask returns the operator reply, keeps concurrent questions in order, and leaves driver controls alone', { timeout: 8000 }, async t => {
  const job = fixture(t), wire = client(t, job.id);
  await wire.init();
  const one = wire.request('tools/call', { name: 'ask', arguments: { questions: [{ question: 'Which?', options: ['A', 'B'] }] } });
  const two = wire.request('tools/call', { name: 'ask', arguments: { questions: ['Next?'] } });
  await until(() => waitingRequests(job.id).length === 2);
  assert.deepEqual((await wire.request('ping').response).result, {});
  const driver = [];
  const stop = tailInbox(job.id, command => { driver.push(command); }); t.after(stop);
  await appendCommand(job.id, { type: 'reply', text: 'A\n雪' });
  await appendCommand(job.id, { type: 'reply', text: 'Next answer' });
  await appendCommand(job.id, { type: 'goal', text: 'Keep going' });
  assert.equal((await one.response).result.content[0].text, 'A\n雪');
  assert.equal((await two.response).result.content[0].text, 'Next answer');
  await until(() => driver.length === 1 && waitingRequests(job.id).length === 0);
  assert.equal(driver[0].type, 'goal');
  const question = rows(job.events).find(row => row.kind === 'question');
  assert.deepEqual(question.questions, [{ question: 'Which?', options: ['A', 'B'] }]);
  assert.ok(rows(job.events).some(row => row.kind === 'ack' && row.value === 'A\n雪'));
});

test('question timeout returns and records the required fallback, then clears watch waiting state', { timeout: 8000 }, async t => {
  const job = fixture(t), wire = client(t, job.id, ['--question-timeout-ms', '30']);
  await wire.init();
  const answer = await wire.request('tools/call', { name: 'ask', arguments: { questions: ['No operator?'] } }).response;
  assert.equal(answer.result.content[0].text, NO_ANSWER);
  assert.equal(NO_ANSWER, 'No answer; proceed on your best judgment');
  assert.equal(QUESTION_TIMEOUT_MS, 600_000);
  assert.ok(rows(job.events).some(row => row.kind === 'ack' && row.timeout && row.value === NO_ANSWER));
  assert.deepEqual(waitingRequests(job.id), []);
});

test('auto policy returns Claude permission JSON with all original input fields', { timeout: 8000 }, async t => {
  const job = fixture(t), wire = client(t, job.id);
  await wire.init();
  const input = { command: 'npm test', description: 'Run tests', nested: { value: '雪' } };
  const result = await wire.request('tools/call', { name: 'approve', arguments: { tool_name: 'Bash', input, tool_use_id: 'tool-1' } }).response;
  assert.deepEqual(JSON.parse(result.result.content[0].text), { behavior: 'allow', updatedInput: input });
  const events = rows(job.events);
  assert.equal(events[0].request.tool_use_id, 'tool-1'); assert.equal(events[0].policy, 'auto');
  assert.equal(events[1].value, 'allow'); assert.deepEqual(waitingRequests(job.id), []);
});

test('operator policy matches approval IDs, and timeout denies instead of granting permission', { timeout: 8000 }, async t => {
  const job = fixture(t), wire = client(t, job.id, ['--approvals', 'operator', '--question-timeout-ms', '1500']);
  await wire.init();
  const call = () => wire.request('tools/call', { name: 'approve', arguments: { tool_name: 'Write', input: { file_path: 'example.txt', content: 'example' } } });
  const allow = call(), deny = call();
  await until(() => waitingRequests(job.id).length === 2);
  const [first, second] = waitingRequests(job.id);
  await assert.rejects(appendCommand(job.id, { type: 'approve', requestId: 'wrong', value: 'allow' }), /No waiting request/);
  await appendCommand(job.id, { type: 'approve', requestId: second.requestId, value: 'deny' });
  assert.equal(JSON.parse((await deny.response).result.content[0].text).behavior, 'deny');
  await appendCommand(job.id, { type: 'approve', requestId: first.requestId, value: 'allow' });
  assert.equal(JSON.parse((await allow.response).result.content[0].text).behavior, 'allow');
  const timed = JSON.parse((await call().response).result.content[0].text);
  assert.equal(timed.behavior, 'deny'); assert.match(timed.message, /timed out/);
});

test('rules policy calls the decision CLI and records its typed result; owner failures deny', { timeout: 8000 }, async t => {
  const job = fixture(t);
  const binary = path.join(configDir(), 'fake-decision-owner.mjs');
  const captured = path.join(configDir(), 'decision-args.jsonl');
  fs.writeFileSync(binary, `#!${process.execPath}\nimport fs from 'node:fs';
    if(process.argv[2]==='decision') {
      fs.appendFileSync(process.env.DECISION_ARGS,JSON.stringify(process.argv.slice(2))+'\\n');
      const state=JSON.parse(process.argv[process.argv.indexOf('--state')+1]);
      if(state.request.tool_name==='Broken')console.log(JSON.stringify({ok:false,error:'Decision unavailable'}));
      else console.log(JSON.stringify({ok:true,answers:{approval:{choice:state.request.tool_name==='Read'?'allow':'deny',confidence:0.99}}}));
    } else console.log('{"ok":true}');`, { mode: 0o700 });
  t.after(() => { fs.rmSync(binary, { force: true }); fs.rmSync(captured, { force: true }); });
  const wire = client(t, job.id, ['--approvals', 'rules'], { TOTAL_RECALL_BIN: binary, DECISION_ARGS: captured });
  await wire.init();
  for (const [name, expected] of [['Read', 'allow'], ['Write', 'deny'], ['Broken', 'deny']]) {
    const result = await wire.request('tools/call', { name: 'approve', arguments: { tool_name: name, input: { file_path: 'file.txt' } } }).response;
    assert.equal(JSON.parse(result.result.content[0].text).behavior, expected);
  }
  const args = rows(captured);
  assert.deepEqual(args[0].slice(0, 3), ['decision', 'run', '--state']);
  const questions = JSON.parse(args[0][args[0].indexOf('--questions') + 1]);
  assert.equal(questions.approval.type, 'choice');
  const decisions = rows(job.events).filter(row => row.kind === 'ack');
  assert.equal(decisions[0].record.answers.approval.confidence, 0.99);
  assert.match(decisions[2].error, /Decision unavailable/);
});

test('MCP cancellation and EOF resolve pending calls and stop all inbox timers', { timeout: 8000 }, async t => {
  const job = fixture(t), wire = client(t, job.id);
  await wire.init();
  const call = wire.request('tools/call', { name: 'ask', arguments: { questions: ['Cancel?'] } });
  await until(() => waitingRequests(job.id).length === 1);
  wire.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: call.id } });
  assert.equal((await call.response).result.isError, true);
  assert.equal(waitingRequests(job.id).length, 0);
  wire.request('tools/call', { name: 'ask', arguments: { questions: ['Close?'] } });
  await until(() => waitingRequests(job.id).length === 1);
  wire.child.stdin.end();
  assert.equal(await wire.closed, 0);
  assert.equal(waitingRequests(job.id).length, 0);
});

test('configuration carries job and store to both harnesses and enables the Claude prompt tool', t => {
  const job = fixture(t), config = mcpConfigFor(job.id, { approvalPolicy: 'operator', questionTimeoutMs: 500 });
  const server = config.claude.mcpServers.metaharness;
  assert.equal(server.command, process.execPath);
  assert.equal(server.env.TR_METAHARNESS_JOB, job.id);
  assert.equal(server.env.TR_SECRETS_BRAIN, brainDir());
  assert.equal(server.env.TR_META_HARNESS_ALERT_TEST_SINK, process.env.TR_META_HARNESS_ALERT_TEST_SINK);
  assert.equal(server.env.TR_META_HARNESS_TEST_MODE, process.env.TR_META_HARNESS_TEST_MODE);
  assert.deepEqual(server.args.slice(1), ['--approvals', 'operator', '--question-timeout-ms', '500']);
  assert.equal(config.claudeArgs[0], '--mcp-config');
  assert.deepEqual(JSON.parse(config.claudeArgs[1]), config.claude);
  assert.deepEqual(config.claudeArgs.slice(-2), ['--permission-prompt-tool', 'mcp__metaharness__approve']);
  assert.ok(config.codex.includes(`mcp_servers.metaharness.command=${JSON.stringify(process.execPath)}`));
  assert.ok(config.codex.some(value => value.includes(`TR_METAHARNESS_JOB = "${job.id}"`)));
  assert.ok(config.codex.includes('mcp_servers.metaharness.tool_timeout_sec=61'));
});
