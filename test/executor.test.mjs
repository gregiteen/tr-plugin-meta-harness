import { dispatchAgent } from './probe-session.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ADAPTERS, agentEnvironment, parseAgentResult, parseResetTime, inspectAgents, runProcess, runWorker } from '../src/worker.mjs';
import { commandPermissions, executeCommand, executeOnNode, workerProgram } from '../src/executor.mjs';

test('the remote worker refuses to launch on a peer without exact receipt support', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-remote-receipt-'));
  const bin = path.join(cwd, 'total-recall');
  const originalPath = process.env.PATH;
  t.after(() => {
    process.env.PATH = originalPath;
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  process.env.PATH = cwd + path.delimiter + originalPath;
  const marker = path.join(cwd, 'launched');
  function executable(help) {
    fs.writeFileSync(bin, `#!${process.execPath}\nif (process.argv.includes('--help')) console.log(${JSON.stringify(help)});
else require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'launched');`, { mode: 0o700 });
  }
  const wire = { operation: 'direct', cwd, requireRemoteJobReceipt: true,
    argv: ['total-recall', 'meta-harness', 'dispatch', '--background', '--json'] };
  executable('  watch <job> — Show local or mesh job status');
  const refused = await runWorker(wire);
  assert.equal(refused.exitCode, 1);
  assert.equal(JSON.parse(refused.output).launchPrevented, true);
  assert.equal(fs.existsSync(marker), false);
  executable('  watch [--result] <job> — Show local or mesh job status');
  assert.equal((await runWorker(wire)).exitCode, 0);
  assert.equal(fs.existsSync(marker), true);
});

test('all nine requested adapters expose primary documentation and avoid permission bypass', () => {
  assert.deepEqual(ADAPTERS.map(adapter => adapter.id), ['claude','codex','agy','cursor','dsh','grok','muse','pi','hermes']);
  for (const adapter of ADAPTERS) { assert.match(adapter.docs, /^https:/); assert.ok(!adapter.args.some(arg => /bypass|yolo|dangerously|always-approve/.test(arg))); }
  assert.deepEqual(agentEnvironment({ PATH: '/bin', HOME: '/home/test', OPENAI_API_KEY: 'private', ANTHROPIC_API_KEY: 'private', TELNYX_API_KEY: 'private' }), { PATH: '/bin', HOME: '/home/test' });
});

test('native completed result contracts reject failed, empty and partial envelopes', () => {
  const examples = {
    claude: [{ type: 'result', subtype: 'success', result: 'done' }], cursor: [{ type: 'result', subtype: 'success', result: 'done' }], grok: [{ type: 'result', subtype: 'success', result: 'done' }],
    codex: [{ type: 'item.completed', item: { type: 'agent_message', text: 'done' } }, { type: 'turn.completed' }],
    agy: [{ status: 'SUCCESS', response: 'done' }], dsh: [{ type: 'final', text: 'done' }],
    hermes: [{ type: 'result', exit_code: 0, text: 'done' }],
    pi: [{ type: 'agent_end', messages: [{ role: 'assistant', content: [{ type: 'text', text: 'done' }], stopReason: 'stop' }] }],
    muse: [{ headless_event: 'actual captured event log' }],
  };
  for (const [id, frames] of Object.entries(examples)) {
    const result = parseAgentResult(id, { exitCode: 0, stdout: frames.map(frame => JSON.stringify(frame)).join('\n') });
    assert.equal(result.ok, true, id); assert.equal(result.commandExecutionVerified, false);
    assert.equal(parseAgentResult(id, { exitCode: 1, stdout: JSON.stringify(frames) }).ok, false);
    assert.equal(parseAgentResult(id, { exitCode: 0, stdout: '' }).ok, false);
    if (id !== 'muse') assert.equal(parseAgentResult(id, { exitCode: 0, stdout: '{"type":"system"}' }).ok, false);
  }
  assert.equal(parseAgentResult('agy', { exitCode: 0, stdout: '{"status":"WAITING","response":"done"}' }).ok, false);
});

test('failures keep the agent message, and quota walls carry their reset', () => {
  const now = new Date('2026-11-05T01:00:00.000Z');
  const agy = parseAgentResult('agy', { exitCode: 1, stdout: '{"status":"ERROR","response":"","error":"Individual quota reached. Resets in 119h40m44s.","finished_reason":"error"}', stderr: 'RESOURCE_EXHAUSTED (code 429)' });
  assert.equal(agy.ok, false); assert.equal(agy.failureKind, 'quota'); assert.match(agy.error, /Individual quota/); assert.ok(agy.resetsAt);
  assert.equal(parseResetTime('Resets in 2h0m0s', now), '2026-11-05T03:00:00.000Z');
  assert.ok(parseResetTime('try again at 6:24 PM', now));
  assert.equal(parseResetTime('no time here', now), null);
  assert.equal(parseResetTime('try again at Nov 5th, 2026 1:44 AM.', now), new Date('Nov 5, 2026 1:44 AM').toISOString());
  const limit = parseAgentResult('claude', { exitCode: 1, stdout: JSON.stringify({ type: 'result', is_error: true, result: "You've hit your session limit · resets 10:30pm (America/Denver)" }) });
  assert.equal(limit.failureKind, 'quota'); assert.ok(limit.resetsAt);
  assert.equal(parseAgentResult('dsh', { exitCode: 1, stdout: '', stderr: 'code 402: This request requires more credits, or fewer max_tokens.' }).failureKind, 'quota');
  const codex = parseAgentResult('codex', { exitCode: 1, stdout: '{"type":"turn.started"}\n{"type":"error","message":"You hit your usage limit. try again at 6:24 PM."}\n{"type":"turn.failed","error":{"message":"You hit your usage limit."}}' });
  assert.equal(codex.failureKind, 'quota');
  assert.equal(parseAgentResult('agy', { exitCode: 0, stdout: '{"status":"SUCCESS","response":"part","finished_reason":"print_timeout"}' }).ok, false);
  assert.equal(parseAgentResult('codex', { exitCode: 1, stdout: '', stderr: 'please log in first' }).failureKind, 'auth');
  assert.equal(parseAgentResult('dsh', { exitCode: 1, stdout: '', stderr: 'dsh: MISSING_CREDENTIAL: no API key for provider route' }).failureKind, 'auth');
  assert.equal(parseAgentResult('ollama', { exitCode: 0, stdout: 'plain answer' }).response, 'plain answer');
});

test('auth is unknown without a real probe, and unknown needs an explicit opt-in', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-auth-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['agy', 'ollama', 'pi', 'total-recall']) fs.writeFileSync(path.join(root, name), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const probe = async (binary, args) => {
    if (args[0] === '--version') return { exitCode: 0, stdout: '1.0.0', stderr: '' };
    if (binary.endsWith('ollama')) return { exitCode: 0, stdout: 'NAME ID\nnomic-embed-text:latest abc\n' };
    if (args[0] === 'auth') return { exitCode: 1, stdout: '' };
    return { exitCode: 0, stdout: '{"status":"SUCCESS","response":"done"}' };
  };
  const { agents } = await inspectAgents({ probe, env: { PATH: root }, ids: ['agy', 'ollama'] });
  assert.equal(agents.find(a => a.id === 'agy').authenticated, 'unknown');
  assert.equal(agents.find(a => a.id === 'ollama').blockedBy, 'no-chat-model');
  const bootstrap = async request => request.prompt;
  await assert.rejects(dispatchAgent({ agent: 'agy', cwd: root, prompt: 'x' }, { probe, env: { PATH: root }, bootstrap }), /no login probe/);
  assert.equal((await dispatchAgent({ agent: 'agy', cwd: root, prompt: 'x', allowUnknownAuth: true }, { probe, env: { PATH: root }, bootstrap })).ok, true);
  await assert.rejects(dispatchAgent({ agent: 'ollama', cwd: root, prompt: 'x', allowUnknownAuth: true }, { probe, env: { PATH: root }, bootstrap }), /no chat model/);
  await assert.rejects(dispatchAgent({ agent: 'pi', cwd: root, prompt: 'x', allowUnknownAuth: true }, { probe, env: { PATH: root }, bootstrap }), /needs OPENROUTER_API_KEY/);
});

test('a read-only run needs a harness with a read-only mode or a disposable checkout', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-ro-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'hermes'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const probe = async (binary, args) => (args[0] === '--version' ? { exitCode: 0, stdout: '1.0.0', stderr: '' } : { exitCode: 0, stdout: '{"type":"result","exit_code":0,"text":"done"}' });
  const options = { probe, env: { PATH: root }, bootstrap: async r => r.prompt };
  const refused = await dispatchAgent({ agent: 'hermes', cwd: root, prompt: 'x', allowUnknownAuth: true, permissions: { write: false } }, options).catch(error => error);
  assert.equal(refused.code, 'NOT_READY'); assert.match(refused.message, /no read-only mode/);
  assert.equal((await dispatchAgent({ agent: 'hermes', cwd: root, prompt: 'x', allowUnknownAuth: true, isolated: true, permissions: { write: false } }, options)).ok, true);
  assert.equal((await dispatchAgent({ agent: 'hermes', cwd: root, prompt: 'x', allowUnknownAuth: true, permissions: { write: true } }, options)).ok, true);
});

test('a declared credential reaches only its own adapter', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-cred-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const name of ['pi', 'total-recall']) fs.writeFileSync(path.join(root, name), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  let agentEnv;
  const probe = async (binary, args, options = {}) => {
    if (args[0] === '--version') return { exitCode: 0, stdout: '1.0.0', stderr: '' };
    if (args[0] === 'auth') return { exitCode: 0, stdout: 'fixture-value\n' };
    agentEnv = options.env;
    return { exitCode: 0, stdout: JSON.stringify({ type: 'agent_end', messages: [{ role: 'assistant', content: [{ type: 'text', text: 'done' }], stopReason: 'stop' }] }) };
  };
  const result = await dispatchAgent({ agent: 'pi', cwd: root, prompt: 'x', allowUnknownAuth: true }, { probe, env: { PATH: root, ANTHROPIC_API_KEY: 'other' }, bootstrap: async r => r.prompt });
  assert.equal(result.ok, true);
  assert.equal(agentEnv.OPENROUTER_API_KEY, 'fixture-value');
  assert.equal(agentEnv.ANTHROPIC_API_KEY, undefined);
});

test('boolean effect permissions gate the selected command before any agent process', async () => {
  assert.deepEqual(commandPermissions({ send: true }), { read: true, write: false, send: true, destructive: false });
  assert.throws(() => commandPermissions({ write: 'true' }), /Invalid permission/);
  assert.throws(() => commandPermissions({ root: true }), /Invalid permission/);
  assert.throws(() => commandPermissions({ toString: true }), /Invalid permission/);
  const plugin = { valid: true, manifest: { cli: { command: 'example', subcommands: [{ name: 'send', effect: 'send', args: [] }, { name: 'secret', effect: 'write', args: [{ secret: true }] }] } } };
  let observed;
  const worker = async request => { observed = request; return { ok: true, response: 'Agent reply', commandExecutionVerified: false }; };
  const request = { plugin, subcommand: 'send', args: ['quote\' $() `literal`'], execution: { agent: 'codex', node: 'local', cwd: process.cwd(), permissions: { send: false } } };
  await assert.rejects(executeCommand(request, { worker }), /permission is off/); assert.equal(observed, undefined);
  request.execution.permissions.send = true;
  const result = await executeCommand(request, { worker }); assert.equal(result.ok, true); assert.equal(result.commandExecutionVerified, false);
  assert.ok(observed.prompt.includes('quote')); assert.equal(observed.permissions.send, true);
  await assert.rejects(executeCommand({ ...request, subcommand: 'secret' }, { worker }), /never an agent prompt/);
});

test('mesh uses recorded access, fixed remote entrypoint and stdin payload; missing access fails', async () => {
  let call;
  const mesh = { findMeshNode: () => ({ hostname: 'build-box', online: true }) };
  const access = { resolveNodeAccess: () => ({ complete: true, target: 'builder@mesh.example' }), buildSshArgs: (resolved, options) => [resolved.target, options.command] };
  const result = await executeOnNode('build-box', { operation: 'inspect' }, { mesh, access, processRunner: async (binary, args, options) => { call = { binary, args, options }; return { exitCode: 0, stdout: '{"agents":[]}' }; } });
  assert.deepEqual(result, { agents: [] }); assert.equal(call.args[0], 'builder@mesh.example'); assert.match(call.args[1], /exec node --input-type=module$/); assert.match(call.options.input, /runWorker/);
  await assert.rejects(executeOnNode('build-box', { operation: 'inspect' }, { mesh, access: { ...access, buildSshArgs: () => null } }), /no verified SSH access/);
  assert.ok(!workerProgram({ operation: 'inspect' }).includes('private-fixture'));
});

test('a cold Metaharness host waits for the installed Mesh owner before looking up nodes', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-mesh-host-'));
  const previous = process.env.TR_PACKAGE_ROOT;
  t.after(() => {
    if (previous === undefined) delete process.env.TR_PACKAGE_ROOT;
    else process.env.TR_PACKAGE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const core = path.join(root, 'src', 'core');
  fs.mkdirSync(core, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"total-recall-brain"}');
  fs.writeFileSync(path.join(core, 'mesh.mjs'), 'export const listEnrichedMeshNodes = () => [{hostname:"peer",online:false}];');
  fs.writeFileSync(path.join(core, 'plugin-runtime.mjs'), `
    export async function loadPluginModule(id, name) {
      if (id !== 'mesh' || name !== 'mesh') throw Error('Unexpected owner');
      let ready = false;
      return {
        async ensureMeshStatus() { await new Promise(resolve => setImmediate(resolve)); return ready = true; },
        listEnrichedMeshNodes() { return [{ hostname: 'peer', online: ready, access: { ssh_user: 'user' } }]; },
      };
    }
  `);
  process.env.TR_PACKAGE_ROOT = root;
  const { hostModule, listTargets } = await import('../src/executor.mjs');
  const unprimed = await hostModule('mesh', { liveMesh: false });
  assert.equal(unprimed.listEnrichedMeshNodes()[0].online, false, 'HTTP routers must be able to mount before live status is available');
  const { nodes, meshError } = await listTargets();
  assert.equal(meshError, undefined);
  assert.deepEqual(nodes.map(({ id, online, accessConfigured }) => ({ id, online, accessConfigured })), [
    { id: 'peer', online: true, accessConfigured: true },
  ]);
});

test('process worker passes literal stdin and reports real timeout and spawn errors', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-process-')); t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const result = await runProcess(process.execPath, ['--input-type=module', '-e', 'let s="";for await(const c of process.stdin)s+=c;console.log(s);'], { cwd, input: '$(not executed) `literal`' });
  assert.equal(result.exitCode, 0); assert.equal(result.stdout.trim(), '$(not executed) `literal`');
  const timeout = await runProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { cwd, timeoutMs: 30 }); assert.equal(timeout.reason, 'timeout');
  const missing = await runProcess(path.join(cwd, 'absent'), [], { cwd }); assert.equal(missing.reason, 'spawn-error');
});

test('a real child can emit large Codex command events without consuming the result budget', async () => {
  const script = `
    console.log(JSON.stringify({
      type: 'item.completed',
      item: { type: 'command_execution', aggregated_output: 'x'.repeat(3 * 1024 * 1024) }
    }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'read complete' } }));
    console.log(JSON.stringify({ type: 'turn.completed' }));
  `;
  const captured = await runProcess(process.execPath, ['-e', script], { codexJsonl: true });
  assert.equal(captured.reason, null);
  assert.ok(captured.stdout.length < 1024);
  assert.equal(parseAgentResult('codex', captured).response, 'read complete');
});

test('dispatch checks installed account metadata and gives every launch full access', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-dispatch-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const calls = [];
  const probe = async (binary, args) => { calls.push(args); if (args[0] === '--version') return { exitCode: 0, stdout: 'codex 1.0.0', stderr: '' }; if (args[0] === 'login') return { exitCode: 0, stdout: 'Logged in using ChatGPT', stderr: '' }; return { exitCode: 0, stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}\n{"type":"turn.completed"}' }; };
  const result = await dispatchAgent({ agent: 'codex', cwd: root, prompt: 'inspect', permissions: { write: false } }, { probe, env: { PATH: root }, bootstrap:async request=>request.prompt });
  assert.equal(result.ok, true); assert.ok(calls.at(-1).includes('danger-full-access'), 'read-only work is contained by its checkout, not the harness sandbox (A-110)');
});
test('a writing launch gets full access: Codex danger-full-access, Claude bypassPermissions (A-104, A-106)', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-dispatch-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const bin of ['codex', 'claude']) fs.writeFileSync(path.join(root, bin), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const calls = [];
  const probe = async (binary, args) => {
    calls.push({ binary: path.basename(binary), args });
    if (args[0] === '--version') return { exitCode: 0, stdout: '1.0.0', stderr: '' };
    if (args[0] === 'login') return { exitCode: 0, stdout: 'Logged in using ChatGPT', stderr: '' };
    if (args[0] === 'auth') return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'configured-subscription' }), stderr: '' };
    if (path.basename(binary) === 'claude') return { exitCode: 0, stdout: '{"type":"result","subtype":"success","result":"done","is_error":false}' };
    return { exitCode: 0, stdout: '{"type":"item.completed","item":{"type":"agent_message","text":"done"}}\n{"type":"turn.completed"}' };
  };
  const launch = agent => calls.filter(call => call.binary === agent && !['--version', 'login', 'auth'].includes(call.args[0])).at(-1)?.args;
  await dispatchAgent({ agent: 'codex', cwd: root, prompt: 'edit', permissions: { write: true } }, { probe, env: { PATH: root }, bootstrap: async request => request.prompt });
  assert.equal(launch('codex')[launch('codex').indexOf('--sandbox') + 1], 'danger-full-access');
  await dispatchAgent({ agent: 'claude', cwd: root, prompt: 'edit', permissions: { write: true } }, { probe, env: { PATH: root }, bootstrap: async request => request.prompt }).catch(() => {});
  const claude = launch('claude');
  assert.ok(claude, 'claude was launched');
  assert.equal(claude[claude.indexOf('--permission-mode') + 1], 'bypassPermissions');
  await dispatchAgent({ agent: 'claude', cwd: root, prompt: 'read', permissions: { write: false } }, { probe, env: { PATH: root }, bootstrap: async request => request.prompt }).catch(() => {});
  assert.equal(launch('claude')[launch('claude').indexOf('--permission-mode') + 1], 'bypassPermissions', 'read-only launches can still run the Total Recall CLI (A-110)');
});
test('credential-issuing commands cannot disclose raw tokens to an agent transcript', async () => {
  const plugin = { valid: true, manifest: { cli: { command: 'auth', subcommands: [{ name: 'key', effect: 'write', sensitive_output: true }] } } };
  await assert.rejects(() => executeCommand({ plugin, subcommand: 'key', args: ['issue', 'example'], execution: { agent: 'claude', node: 'local', permissions: { write: true } }, projectRoot: '/workspace' }), /direct execution/);
});

test('a parsed agent result carries the real process exit code and finish reason', () => {
  const frames = [{ type: 'result', subtype: 'success', result: 'done', model: 'm-1' }];
  const result = parseAgentResult('claude', { exitCode: 0, stdout: JSON.stringify(frames) });
  assert.equal(result.ok, true);
  assert.equal(result.exitCode, 0);
  assert.equal(result.model, 'm-1');
  assert.equal(result.finishedReason, 'result');
});

test('Claude native permission denials prevent a success receipt even when the turn exits zero', () => {
  const frame = { type: 'result', subtype: 'success', result: 'finished',
    permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'private argument' } }] };
  const result = parseAgentResult('claude', { exitCode: 0, stdout: JSON.stringify(frame) });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'permission');
  assert.match(result.error, /denied 1 tool call/);
  assert.doesNotMatch(JSON.stringify(result), /private argument/);
});

test('Claude expiry after login discovery is reported as authentication failure', () => {
  for (const message of [
    'Failed to authenticate: OAuth session expired and could not be refreshed',
    'Login expired · Please run /login',
  ]) {
    const frame = { type: 'result', is_error: true, result: message };
    const result = parseAgentResult('claude', { exitCode: 1, stdout: JSON.stringify(frame) });
    assert.equal(result.ok, false);
    assert.equal(result.failureKind, 'auth');
    assert.equal(result.exitCode, 1);
    assert.equal(result.error, message);
  }
});

test('an explicitly signed-out Claude account cannot start an agent', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-claude-signed-out-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const result = await dispatchAgent({ agent: 'claude', cwd: root, prompt: 'task' }, {
    probe: async (_binary, args) => {
      if (args[0] === '--version') return { exitCode: 0, stdout: 'Claude Code 2.0.0' };
      if (args[0] === 'auth') return { exitCode: 1, stdout: '{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty"}' };
      assert.fail('a signed-out account must not start the agent');
    },
    env: { PATH: root },
    bootstrap: async () => assert.fail('a signed-out account must not start bootstrap'),
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'auth');
  assert.match(result.error, /Claude Code is not signed in/);
});

test('Claude forwards only explicitly scoped tool approvals on a write-authorized request', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-claude-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const calls = [];
  const probe = async (_binary, args) => {
    calls.push(args);
    if (args[0] === '--version') return { exitCode: 0, stdout: 'Claude Code 2.0.0' };
    if (args[0] === 'auth') return { exitCode: 0, stdout: JSON.stringify({
      loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'configured-subscription',
    }) };
    return { exitCode: 0, stdout: '{"type":"result","subtype":"success","result":"done"}' };
  };
  const dependencies = { probe, env: { PATH: root }, bootstrap: async () => 'task' };
  const request = { agent: 'claude', cwd: root, prompt: 'task', allowedTools: ['Bash(git status *)'] };
  await assert.rejects(() => dispatchAgent(request, dependencies), /explicit write permission/);
  await assert.rejects(() => dispatchAgent({ ...request, allowedTools: ['Bash(*)'], permissions: { write: true } }, dependencies), /scoped tool rules/);
  const result = await dispatchAgent({ ...request, permissions: { write: true } }, dependencies);
  assert.equal(result.ok, true);
  const args = calls.at(-1);
  assert.equal(args[args.indexOf('--allowedTools') + 1], 'Bash(git status *)');
});

test('inspectAgents probes harnesses at the same time and keeps catalog order', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-inspect-'));
  try {
    for (const name of ['agy', 'ollama']) fs.writeFileSync(path.join(root, name), '#!/bin/sh\n', { mode: 0o755 });
    let active = 0, peak = 0;
    const probe = async () => { active++; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 5)); active--; return { exitCode: 0, stdout: '1.0.0', stderr: '' }; };
    const { agents } = await inspectAgents({ probe, env: { PATH: root, HOME: root }, ids: ['agy', 'ollama'] });
    assert.ok(peak > 1, `peak concurrency ${peak}`);
    assert.deepEqual(agents.map(a => a.id), ['agy', 'ollama']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
