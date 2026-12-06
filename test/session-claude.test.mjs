import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createClaudeDriver } from '../src/session/claude.mjs';

// Fake CLI, real JSONL pipes. Wire shapes come from the official CLI/headless
// and Agent SDK TypeScript references (cached by Metaharness, 2026-11-09).
const fake = String.raw`
import { createInterface } from 'node:readline';
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
const session_id = value('--session-id');
const out = frame => process.stdout.write(JSON.stringify(frame) + '\n');
const result = (fields = {}) => out({ type: 'result', subtype: 'success', is_error: false,
  session_id, result: 'Complete', usage: { input_tokens: 12, output_tokens: 7 },
  total_cost_usd: 0.25, structured_output: { met: true }, ...fields });
let first = true, held, same;
if (process.env.MODE === 'early-exit') {
  process.stderr.write('Login failed\n'); process.exitCode = 1;
} else {
  const lines = createInterface({ input: process.stdin });
  lines.on('line', line => {
    const frame = JSON.parse(line);
    appendFileSync(process.env.TRANSCRIPT, JSON.stringify(frame) + '\n');
    if (frame.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: process.env.MODE === 'reject-interrupt' ? 'error' : 'success',
        request_id: frame.request_id, response: { still_queued: [] }, error: 'Cannot interrupt now' } });
      if (process.env.MODE !== 'reject-interrupt') result({ result: 'Interrupted' });
      return;
    }
    if (frame.type === 'control_response') { result({ result: frame.response.response.behavior }); return; }
    if (first) {
      first = false;
      out({ type: 'system', subtype: 'hook_started', hook_id: 'h1', hook_name: 'setup', hook_event: 'SessionStart' });
      out({ type: 'system', subtype: 'init', session_id, model: 'fixture-model',
        capabilities: JSON.parse(process.env.CAPABILITIES || '[]') });
      if (process.env.MODE === 'bad-json') { process.stdout.write('not json\n'); return; }
      if (process.env.MODE === 'no-result') { lines.close(); process.stdin.destroy(); return; }
    }
    const text = frame.message.content;
    if (text === 'wait') {
      held = frame;
      out({ ...frame, parent_tool_use_id: 'subagent-1' });
      out({ type: 'user', uuid: frame.uuid, parent_tool_use_id: null,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'wait' }] } });
      return;
    }
    if (text === 'release') { out(held); held = null; }
    if (text === 'same') {
      if (!same) { same = frame; return; }
      out(frame); return;
    }
    if (text === 'flush') { out(same); same = null; }
    out(frame); // --replay-user-messages preserves the client UUID.
    if (text === 'session limit') {
      result({ subtype: 'error_during_execution', is_error: true,
        result: "You've hit your session limit · resets 10:10pm (UTC)" });
      return;
    }
    if (text === 'native org refusal') {
      out({ type: 'assistant', session_id, error: 'oauth_org_not_allowed',
        message: { model: '<synthetic>', content: [{ type: 'text', text: 'Cannot use the subscription.' }] } });
      result({ subtype: 'error_during_execution', is_error: true, result: 'Cannot use the subscription.',
        usage: { input_tokens: 0, output_tokens: 0 }, total_cost_usd: 0 });
      return;
    }
    if (text === 'native quota') {
      out({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 3, retry_delay_ms: 5,
        error_status: 429, error: 'rate_limit', reset_at: '2026-12-04T05:00:00Z' });
      result({ subtype: 'error_during_execution', is_error: true, result: 'Provider request failed', errors: ['Request ended.'] });
      return;
    }
    if (text === 'native quota recovered') {
      out({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 3, retry_delay_ms: 5,
        error_status: 429, error: 'rate_limit', reset_at: '2026-12-04T05:00:00Z' });
      out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Recovered after retry.' }] } });
      result({ subtype: 'error_during_execution', is_error: true, result: 'Unrelated failure', errors: ['Request ended.'] });
      return;
    }
    if (text === 'typed rate limit') {
      out({ type: 'rate_limit_event', session_id, rate_limit_info: { status: 'rejected', resetsAt: Date.parse('2026-12-04T05:00:00Z') / 1000 } });
      out({ type: 'assistant', session_id, error: 'rate_limit', message: { model: '<synthetic>', content: [{ type: 'text', text: 'The request failed.' }] } });
      out({ type: 'system', subtype: 'api_retry', session_id, attempt: 2, max_retries: 3, error_status: 529, error: 'overloaded' });
      result({ subtype: 'error_during_execution', is_error: true, result: 'Provider request failed' });
      return;
    }
    if (text === 'approval') {
      out({ type: 'control_request', request_id: 'approval-1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'pwd' } } });
    }
    if (text === 'events') {
      out({ type: 'assistant', parent_tool_use_id: null, message: { content: [
        { type: 'text', text: 'Working' },
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.mjs' } },
        { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'false' } }
      ] } });
      out({ type: 'user', message: { content: [
        { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'file contents' }] },
        { type: 'tool_result', tool_use_id: 't2', content: 'failed', is_error: true }
      ] } });
      out({ type: 'assistant', parent_tool_use_id: 'parent-1', message: { content: [
        { type: 'text', text: 'Nested work' }, { type: 'thinking', thinking: 'Nested thinking' },
        { type: 'tool_use', id: 'nested-tool', name: 'Read', input: {} }
      ] } });
      out({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 3, retry_delay_ms: 5, error_status: 429, error: 'rate_limit' });
      out({ type: 'system', subtype: 'hook_progress', hook_id: 'h1', hook_name: 'setup', output: 'running' });
      out({ type: 'system', subtype: 'hook_response', hook_id: 'h1', hook_name: 'setup', outcome: 'success', exit_code: 0 });
      result();
    }
    if (text === 'background Metaharness' || text === 'background server') {
      const command = text === 'background Metaharness'
        ? 'sleep 1 && total-recall meta-harness orchestrate --execute --json' : 'npm run dev';
      out({ type: 'assistant', message: { content: [
        { type: 'tool_use', id: 'bash-1', name: 'Bash', input: { command, run_in_background: true } },
      ] } });
      out({ type: 'system', subtype: 'task_started', task_id: 'bash-task', run_id: 'bash-run',
        tool_use_id: 'bash-1', task_type: 'local_bash', is_backgrounded: true });
      result({ result: 'Yielding', num_turns: 2 });
      setTimeout(() => {
        out({ type: 'system', subtype: 'task_notification', task_id: 'unrelated', run_id: 'unrelated-run', status: 'completed' });
        result({ result: 'Unrelated wake', origin: { kind: 'task-notification', runId: 'unrelated-run' } });
        out({ type: 'system', subtype: 'task_notification', task_id: 'bash-task', run_id: 'bash-run', status: 'failed',
          summary: 'Background command failed with exit code 1' });
        result({ result: 'Observed exit code 1', origin: { kind: 'task-notification', runId: 'bash-run' } });
      }, 20);
    }
    if (text === 'finish' || text.startsWith('/rename ')) result();
    if (text === 'limit') result({ subtype: 'error_max_budget_usd', is_error: true, result: undefined, errors: ['Budget reached'] });
    if (text === 'auth') result({ subtype: 'error_during_execution', is_error: true, result: undefined, errors: ['Not authenticated'] });
    if (text === 'quota') result({ subtype: 'error_during_execution', is_error: true, result: undefined, errors: ['Usage limit reached'] });
    if (text === 'crash') { lines.close(); process.stdin.destroy(); process.exitCode = 1; }
  });
  lines.on('close', () => {
    writeFileSync(process.env.TRANSCRIPT + '.closed', 'stdin closed');
    if (process.env.MODE === 'result-at-eof') {
      process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id, result: 'EOF' }));
    }
  });
}
`;

async function fixture(t, { mode, capabilities = [], options = {}, args = [], runAs } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'claude-session-spec-'));
  const script = path.join(directory, 'claude.mjs');
  const transcript = path.join(directory, 'stdin.jsonl');
  await writeFile(script, fake);
  await writeFile(transcript, '');
  const events = [], launches = [], children = [];
  const driver = createClaudeDriver({ binary: process.execPath, args: [script, ...args], cwd: directory,
    env: { ...process.env, TRANSCRIPT: transcript, MODE: mode, CAPABILITIES: JSON.stringify(capabilities) },
    job: { id: 'job-1' }, options, runAs, onEvent: event => events.push(event),
    spawnFn(binary, argv, settings) {
      launches.push({ binary, args: argv, settings });
      // Capture the requested identity without requiring a real Unix account in protocol tests.
      const child = spawn(binary, argv, { ...settings, uid: undefined, gid: undefined }); children.push(child); return child;
    } });
  t.after(async () => {
    await driver.close();
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await rm(directory, { recursive: true, force: true });
  });
  const input = async () => (await readFile(transcript, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  return { driver, events, launches, children, input, transcript };
}

test('Claude launch passes the brief on stdin and forwards the session options', { timeout: 5000 }, async t => {
  const options = { sessionId: '550e8400-e29b-41d4-a716-446655440000', name: 'Test session',
    maxTurns: 4, maxBudgetUsd: 0, resultSchema: { type: 'object' }, effort: 'high',
    fallbackModel: 'fixture-fallback', mcpConfig: { mcpServers: {} }, approvalPolicy: 'operator' };
  const f = await fixture(t, { options, capabilities: ['interrupt_receipt_v1', 'future_feature'],
    args: ['-p', '--output-format', 'json', '--permission-mode', 'bypassPermissions', '--tools', 'Read'] });
  assert.equal(f.driver.capabilities.reply, 'unsupported');
  await f.driver.start('Brief\nwith a second line');
  const argv = f.launches[0].args;
  for (const flag of ['-p', '--verbose', '--replay-user-messages', '--include-hook-events', '--forward-subagent-text']) assert.equal(argv.filter(v => v === flag).length, 1);
  const get = flag => argv[argv.indexOf(flag) + 1];
  assert.equal(get('--input-format'), 'stream-json');
  assert.equal(get('--output-format'), 'stream-json');
  assert.equal(get('--session-id'), options.sessionId);
  assert.equal(get('--name'), options.name);
  assert.equal(get('--max-turns'), '4');
  assert.equal(get('--max-budget-usd'), '0');
  assert.equal(get('--json-schema'), JSON.stringify(options.resultSchema));
  assert.equal(get('--effort'), options.effort);
  assert.equal(get('--fallback-model'), options.fallbackModel);
  assert.equal(get('--mcp-config'), JSON.stringify(options.mcpConfig));
  assert.equal(get('--permission-prompt-tool'), 'mcp__metaharness__approve');
  assert.equal(get('--tools'), 'Read');
  assert.equal(get('--permission-mode'), 'bypassPermissions');
  assert.equal(argv.includes('Brief\nwith a second line'), false);
  const [message] = await f.input();
  assert.deepEqual(message.message, { role: 'user', content: 'Brief\nwith a second line' });
  assert.equal(message.parent_tool_use_id, null);
  assert.equal(message.session_id, options.sessionId);
  assert.match(message.uuid, /^[0-9a-f-]{36}$/);
  assert.deepEqual(f.driver.capabilities, { reply: 'native', interrupt: 'native', answer: 'metaharness',
    fork: 'native', goal: 'metaharness', limits: 'native', schema: 'native', review: 'metaharness' });
  assert.deepEqual(f.events.find(e => e.kind === 'session').nativeCapabilities, ['interrupt_receipt_v1', 'future_feature']);
});

test('a native Claude session limit is a quota failure', { timeout: 5000 }, async t => {
  const { driver } = await fixture(t);
  await driver.start('session limit');
  const failed = await driver.done;
  assert.equal(failed.ok, false);
  assert.equal(failed.failureKind, 'quota');
  assert.match(failed.error, /resets 10:10pm/);
});

test('native api_retry rate_limit frames classify terminal failure and retain reset time', { timeout: 5000 }, async t => {
  const { driver, events } = await fixture(t);
  await driver.start('native quota');
  const failed = await driver.done;
  assert.equal(failed.failureKind, 'quota');
  assert.equal(failed.resetsAt, '2026-12-04T05:00:00.000Z');
  assert.equal(events.filter(event => event.retry && event.errorStatus === 429).length, 1);
});

test('a recovered native rate_limit does not classify a later unrelated failure', { timeout: 5000 }, async t => {
  const { driver } = await fixture(t);
  await driver.start('native quota recovered');
  const failed = await driver.done;
  assert.equal(failed.failureKind, 'agent');
  assert.equal(Object.hasOwn(failed, 'resetsAt'), false);
});

test('a rejected rate_limit_event retains its reset through the synthetic assistant error', { timeout: 5000 }, async t => {
  const { driver, events } = await fixture(t);
  await driver.start('typed rate limit');
  const failed = await driver.done;
  assert.equal(failed.failureKind, 'quota');
  assert.equal(failed.resetsAt, '2026-12-04T05:00:00.000Z');
  assert.equal(events.find(event => event.kind === 'error' && event.failureKind === 'quota').resetsAt, failed.resetsAt);
});

test('send waits for the main-thread replay, not a tool result or subagent prompt', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('Brief');
  let acknowledged = false;
  const reply = f.driver.send('wait').then(value => { acknowledged = true; return value; });
  await until(() => f.events.some(e => e.kind === 'step-end'));
  assert.equal(acknowledged, false);
  await f.driver.send('release');
  assert.deepEqual(await reply, { ack: true, via: 'native' });
  assert.equal(f.events.filter(e => e.kind === 'ack' && e.command === 'reply').length, 2);
});

test('runAs reaches Claude spawn options, native forks and continuations', { timeout: 5000 }, async t => {
  const runAs = { uid: 1234, gid: 5678 };
  const f = await fixture(t, { runAs });
  await f.driver.start('finish');
  await f.driver.done;
  await f.driver.fork();
  await f.driver.next('finish', { resultSchema: { type: 'object' } });
  assert.equal(f.launches.length, 3);
  for (const launch of f.launches) {
    assert.equal(launch.settings.uid, runAs.uid);
    assert.equal(launch.settings.gid, runAs.gid);
  }
  const unchanged = await fixture(t);
  await unchanged.driver.start('finish');
  assert.equal(Object.hasOwn(unchanged.launches[0].settings, 'uid'), false);
  assert.equal(Object.hasOwn(unchanged.launches[0].settings, 'gid'), false);
});

test('identical concurrent messages are acknowledged by UUID, in replay order', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('Brief');
  const order = [];
  const first = f.driver.send('same').then(() => order.push(1));
  const second = f.driver.send('same').then(() => order.push(2));
  await second;
  assert.deepEqual(order, [2]);
  await f.driver.send('flush'); await first;
  assert.deepEqual(order, [2, 1]);
});

test('maps all tool blocks, subagent text, hooks, retries, usage and the result', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('events');
  assert.deepEqual(await f.driver.done, { ok: true, response: 'Complete', sessionId: f.events.find(e => e.kind === 'session').sessionId,
    model: 'fixture-model', usage: { inputTokens: 12, outputTokens: 7, costUsd: 0.25 }, structured: { met: true }, error: null, failureKind: null });
  assert.equal(f.children[0].exitCode, null, 'result settles done while stdin stays open');
  assert.equal(f.events.filter(e => e.kind === 'step-start').length, 3);
  assert.deepEqual(f.events.filter(e => e.kind === 'step-end').map(e => [e.toolUseId, e.text, e.isError]), [
    ['t1', 'file contents', false], ['t2', 'failed', true] ]);
  assert.deepEqual(f.events.filter(e => e.kind === 'subagent').map(e => [e.text, e.parent_tool_use_id]), [
    ['Nested work', 'parent-1'], ['Nested thinking', 'parent-1'] ]);
  assert.equal(f.events.find(e => e.toolUseId === 'nested-tool').parent_tool_use_id, 'parent-1');
  assert.deepEqual(f.events.filter(e => e.kind === 'hook').map(e => [e.name, e.phase]), [
    ['setup', 'started'], ['setup', 'progress'], ['setup', 'response'] ]);
  const retry = f.events.find(e => e.retry);
  assert.equal(retry.kind, 'error'); assert.equal(retry.errorStatus, 429); assert.equal(retry.retryDelayMs, 5);
  assert.deepEqual(f.events.find(e => e.kind === 'usage'), { kind: 'usage', text: '', inputTokens: 12, outputTokens: 7, costUsd: 0.25 });
  assert.equal(f.events.filter(e => e.kind === 'finish').length, 1);
  await f.driver.close();
  assert.equal(await readFile(f.transcript + '.closed', 'utf8'), 'stdin closed');
  await assert.rejects(f.driver.send('late'), /not open/);
});

test('waits for the native completion turn of a background Metaharness command', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('background Metaharness');
  const result = await f.driver.done;
  assert.equal(result.response, 'Observed exit code 1');
  assert.equal(result.sessionId, f.events.find(event => event.kind === 'session').sessionId);
  assert.deepEqual((await f.input()).map(frame => frame.message.content), ['background Metaharness']);
  assert.equal(f.launches.length, 1);
  assert.equal(f.events.filter(event => event.kind === 'finish').length, 1);
});

test('an unrelated background Bash server does not delay a normal result', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('background server');
  assert.equal((await f.driver.done).response, 'Yielding');
});

test('interrupt uses the advertised native control and waits for its receipt', { timeout: 5000 }, async t => {
  const f = await fixture(t, { capabilities: ['interrupt_receipt_v1'] });
  await f.driver.start('Brief');
  assert.deepEqual(await f.driver.interrupt(), { ack: true, via: 'native', still_queued: [] });
  const request = (await f.input()).find(e => e.type === 'control_request');
  assert.deepEqual(request.request, { subtype: 'interrupt' });
  assert.equal((await f.driver.done).response, 'Interrupted');
  assert.equal(f.events.find(e => e.command === 'interrupt').requestId, request.request_id);
});

test('interrupt falls back to SIGTERM and retains the resumable session ID', { timeout: 5000 }, async t => {
  const f = await fixture(t, { capabilities: ['unknown_future_capability'] });
  await f.driver.start('Brief');
  const id = f.events.find(e => e.kind === 'session').sessionId;
  assert.deepEqual(await f.driver.interrupt(), { ack: true, via: 'metaharness' });
  const result = await f.driver.done;
  assert.equal(result.ok, false); assert.equal(result.sessionId, id);
  assert.equal(f.children[0].signalCode, 'SIGTERM');
  assert.equal((await f.input()).some(e => e.type === 'control_request'), false);
});

test('native interrupt rejection reaches the caller', { timeout: 5000 }, async t => {
  const f = await fixture(t, { mode: 'reject-interrupt', capabilities: ['interrupt_receipt_v1'] });
  await f.driver.start('Brief');
  await assert.rejects(f.driver.interrupt(), /Cannot interrupt now/);
});

test('answers a native permission request without sending an ordinary user message', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('approval');
  await until(() => f.events.some(e => e.kind === 'approval'));
  const value = { behavior: 'allow', updatedInput: { command: 'pwd' } };
  assert.deepEqual(await f.driver.answer('approval-1', value), { ack: true, via: 'native' });
  assert.equal((await f.driver.done).response, 'allow');
  assert.deepEqual((await f.input()).at(-1), { type: 'control_response', response: {
    subtype: 'success', request_id: 'approval-1', response: value } });
  await assert.rejects(f.driver.answer('missing', value), /Metaharness inbox/);
});

test('fork launches a separate native fork and keeps the parent live', { timeout: 5000 }, async t => {
  const f = await fixture(t);
  await f.driver.start('Brief');
  const parent = f.events.find(e => e.kind === 'session').sessionId;
  await assert.rejects(f.driver.fork({ atTurn: 'turn-1' }), /selected turn/);
  const fork = await f.driver.fork();
  assert.notEqual(fork.sessionId, parent);
  const argv = f.launches[1].args;
  assert.equal(argv[argv.indexOf('--resume') + 1], parent);
  assert.ok(argv.includes('--fork-session'));
  assert.equal(argv[argv.indexOf('--session-id') + 1], fork.sessionId);
  const messages = (await f.input()).filter(e => e.type === 'user');
  assert.equal(messages.filter(e => e.message.content === 'Brief').length, 1);
  assert.match(messages.at(-1).message.content, /^\/rename /);
  assert.deepEqual(await f.driver.send('parent still live'), { ack: true, via: 'native' });
});

test('result errors preserve usage and classify limits, auth and quota', { timeout: 5000 }, async t => {
  for (const [brief, kind] of [['limit', 'limit'], ['auth', 'auth'], ['quota', 'quota']]) {
    const f = await fixture(t);
    await f.driver.start(brief);
    const result = await f.driver.done;
    assert.equal(result.ok, false); assert.equal(result.failureKind, kind);
    assert.ok(result.error); assert.equal(result.usage.costUsd, 0.25);
    await f.driver.close();
  }
});

test('startup, malformed streams and missing result fail without hanging', { timeout: 5000 }, async t => {
  for (const mode of ['early-exit', 'bad-json', 'no-result']) {
    const f = await fixture(t, { mode });
    if (mode === 'early-exit') await assert.rejects(f.driver.start('Brief'), /Login failed/);
    else await f.driver.start('Brief');
    const result = await f.driver.done;
    assert.equal(result.ok, false); assert.ok(result.error);
    await f.driver.close();
  }
  const absent = createClaudeDriver({ binary: '/no-such-metaharness-fixture-binary' });
  await assert.rejects(absent.start('Brief'), /ENOENT/);
  assert.equal((await absent.done).ok, false);
  await absent.close();
});

test('close is idempotent, rejects pending replies, and reads a final result at EOF', { timeout: 5000 }, async t => {
  const f = await fixture(t, { mode: 'result-at-eof' });
  await f.driver.start('Brief');
  const pending = assert.rejects(f.driver.send('wait'), /closed/);
  await Promise.all([f.driver.close(), f.driver.close(), pending]);
  assert.equal((await f.driver.done).response, 'EOF');
  const unused = createClaudeDriver();
  await unused.close(); await unused.close();
  await assert.rejects(unused.start('Brief'), /closed/);
  assert.equal((await unused.done).ok, false);
});

async function until(check) {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error('Expected fixture event did not arrive.');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('a typed Claude organization refusal is an authentication failure', async t => {
  const { driver } = await fixture(t);
  await driver.start('native org refusal');
  const result = await driver.done;
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'auth');
  assert.equal(result.usage.outputTokens, 0);
});
