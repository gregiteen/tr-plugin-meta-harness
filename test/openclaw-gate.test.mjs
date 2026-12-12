import { test } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { get, install, list, removeAll, verify } from '../src/gate-adapters/index.mjs';
import {
  GATE_TIMEOUT_MS,
  HOOK_TIMEOUT_MS,
  askGate,
  gateEnv,
  payloadFor,
  readAnswer,
  registerGate,
  whenGateCannotRun,
} from '../src/gate-adapters/openclaw-plugin/gate-client.js';

const adapter = get('openclaw');

function tempDir(t, prefix = 'openclaw-gate-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A real program standing in for `total-recall`, so the plugin talks to a real child process. */
function stubGate(t, { stdout = '{"block":false}', code = 0, stderr = '', delay = 0 } = {}) {
  const dir = tempDir(t);
  const file = path.join(dir, 'total-recall');
  fs.writeFileSync(path.join(dir, 'answer'), stdout);
  fs.writeFileSync(file, `#!/bin/sh
cat > "${dir}/stdin.json"
env > "${dir}/env.txt"
${delay ? `sleep ${delay}` : ''}
printf '%s' '${stderr.replace(/'/g, '')}' >&2
cat "${dir}/answer"
exit ${code}
`, { mode: 0o755 });
  return {
    command: file,
    received: () => JSON.parse(fs.readFileSync(path.join(dir, 'stdin.json'), 'utf8')),
    env: () => fs.readFileSync(path.join(dir, 'env.txt'), 'utf8'),
  };
}

function fakeApi({ workspace = '/work/space', noMiddleware = false, workspaceThrows = false } = {}) {
  const api = {
    hooks: {},
    middleware: null,
    warnings: [],
    agentIds: [],
    config: {},
    runtime: {
      agent: {
        resolveAgentWorkspaceDir(cfg, agentId) {
          if (workspaceThrows) throw new Error('no config');
          api.agentIds.push(agentId);
          return workspace;
        },
      },
    },
    logger: { warn: (line) => api.warnings.push(line), info() {} },
    on(name, handler, options) { api.hooks[name] = { handler, options }; },
  };
  if (!noMiddleware) api.registerAgentToolResultMiddleware = (handler) => { api.middleware = handler; };
  return api;
}

const hookOf = (api) => api.hooks.before_tool_call.handler;

test('the hook registers first in line, with a limit longer than the gate it waits on', () => {
  const api = fakeApi();
  registerGate(api, { command: 'total-recall' });
  assert.ok(api.hooks.before_tool_call.options.priority > 0);
  assert.strictEqual(api.hooks.before_tool_call.options.timeoutMs, HOOK_TIMEOUT_MS);
  assert.ok(GATE_TIMEOUT_MS < HOOK_TIMEOUT_MS, 'an agent must read the real reason, not a host timeout');
});

test('an allowed call runs, and the gate receives the session and the agent workspace', async (t) => {
  const gate = stubGate(t);
  const api = fakeApi({ workspace: '/agents/main' });
  registerGate(api, { command: gate.command });
  const answer = await hookOf(api)(
    { toolName: 'exec', params: { command: 'ls', env: { SECRET: 'no' } }, toolCallId: 'c1' },
    { sessionId: 'sess-1', sessionKey: 'agent:main:main', agentId: 'main' },
  );
  assert.strictEqual(answer, undefined);
  const sent = gate.received();
  assert.strictEqual(sent.cwd, '/agents/main');
  assert.strictEqual(sent.session_id, 'sess-1');
  assert.strictEqual(sent.toolName, 'exec');
  assert.deepStrictEqual(sent.params, { command: 'ls' }, 'only what the gate reads leaves the gateway');
  assert.deepStrictEqual(api.agentIds, ['main']);
});

test('the configured agent id never marks a call as a subagent', () => {
  const payload = payloadFor({ toolName: 'read', params: {} }, { agentId: 'main', sessionKey: 'agent:main:main', sessionId: 's' }, '/w');
  assert.strictEqual(payload.agent_id, undefined);
  assert.strictEqual(payload.agentId, undefined);
});

test('a subagent session is marked for the gate, by its session key', () => {
  const payload = payloadFor({ toolName: 'read', params: {} }, { agentId: 'main', sessionKey: 'agent:main:subagent:abc', sessionId: 's' }, '/w');
  assert.strictEqual(payload.agent_id, 'agent:main:subagent:abc');
});

test('with no session id the session key identifies the agent', () => {
  assert.strictEqual(payloadFor({ toolName: 'read' }, { sessionKey: 'agent:main:main' }, '/w').session_id, 'agent:main:main');
});

test('a denied call is blocked with the gate\'s reason', async (t) => {
  const gate = stubGate(t, { stdout: JSON.stringify({ block: true, blockReason: 'Run the ack command', fix: 'x' }), code: 2 });
  const api = fakeApi();
  registerGate(api, { command: gate.command });
  assert.deepStrictEqual(await hookOf(api)({ toolName: 'write', params: { path: 'a' } }, {}), { block: true, blockReason: 'Run the ack command' });
});

test('every way core can answer is read correctly', () => {
  assert.deepStrictEqual(readAnswer(0, '', ''), { block: false, warning: null }, 'core allows with no adapter and writes nothing');
  assert.deepStrictEqual(readAnswer(0, '{"block":false,"warning":"note"}', ''), { block: false, warning: 'note' });
  assert.deepStrictEqual(readAnswer(2, '', 'denied: reason'), { block: true, reason: 'denied: reason' }, 'core explains on stderr');
  assert.deepStrictEqual(readAnswer(2, '{"decision":"deny","reason":"gate error"}', ''), { block: true, reason: 'gate error' });
  assert.ok(readAnswer(1, '', 'SyntaxError: bad edit').failed.includes('SyntaxError'), 'a crash is not a decision');
  assert.ok(readAnswer(null, '', '').failed, 'a signal is not a decision');
  assert.ok(readAnswer(1, 'not json', '').failed);
});

test('a warned call runs, and the warning arrives once, in that call\'s result', async (t) => {
  const gate = stubGate(t, { stdout: '{"block":false,"warning":"Total Recall note: route this task."}' });
  const api = fakeApi();
  registerGate(api, { command: gate.command });
  assert.strictEqual(await hookOf(api)({ toolName: 'exec', params: { command: 'ls' }, toolCallId: 'c7' }, { sessionKey: 'k' }), undefined);
  const result = { content: [{ type: 'text', text: 'file.txt' }], details: { exitCode: 0 } };
  const rewritten = await api.middleware({ toolCallId: 'c7', toolName: 'exec', result }, { sessionKey: 'k' });
  assert.deepStrictEqual(rewritten.result.content, [{ type: 'text', text: 'file.txt' }, { type: 'text', text: 'Total Recall note: route this task.' }]);
  assert.deepStrictEqual(rewritten.result.details, { exitCode: 0 }, 'the tool\'s own result is kept');
  assert.strictEqual(await api.middleware({ toolCallId: 'c7', toolName: 'exec', result }, { sessionKey: 'k' }), undefined);
});

test('a warning waits for the session when the call has no id', async (t) => {
  const gate = stubGate(t, { stdout: '{"block":false,"warning":"note"}' });
  const api = fakeApi();
  registerGate(api, { command: gate.command });
  await hookOf(api)({ toolName: 'exec', params: { command: 'ls' } }, { sessionKey: 'k' });
  const rewritten = await api.middleware({ toolCallId: 'other', toolName: 'exec', result: {} }, { sessionKey: 'k' });
  assert.deepStrictEqual(rewritten.result.content, [{ type: 'text', text: 'note' }]);
});

test('an older host with no middleware still gets the gate', async (t) => {
  const gate = stubGate(t, { stdout: '{"block":true,"blockReason":"no"}', code: 2 });
  const api = fakeApi({ noMiddleware: true });
  registerGate(api, { command: gate.command });
  assert.deepStrictEqual(await hookOf(api)({ toolName: 'write', params: {} }, {}), { block: true, blockReason: 'no' });
  assert.ok(api.warnings.some((line) => line.includes('cannot deliver warnings')));
});

test('the gateway\'s keys never reach the gate', async (t) => {
  const gate = stubGate(t);
  const planted = { TELEGRAM_BOT_TOKEN: 'telegram-secret-value', OPENROUTER_API_KEY: 'openrouter-secret-value', TR_SECRETS_PASSWORD: 'master-secret-value', TR_META_HARNESS_RUN: 'run-1' };
  const before = Object.fromEntries(Object.keys(planted).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, planted);
  const api = fakeApi();
  registerGate(api, { command: gate.command, path: ['/node/first'] });
  await hookOf(api)({ toolName: 'read', params: {} }, {});
  const seen = gate.env();
  assert.ok(!seen.includes('secret-value'), 'no gateway secret');
  assert.ok(seen.includes('TR_META_HARNESS_RUN=run-1'), 'a dispatched run stays recognizable');
  assert.ok(seen.includes(`HOME=${process.env.HOME}`));
  assert.ok(/^PATH=\/node\/first:/m.test(seen), 'the install\'s Node comes first');
});

test('gateEnv keeps PATH usable with no install settings', () => {
  assert.strictEqual(gateEnv({}, { PATH: '/a:/b' }).PATH, '/a:/b');
});

const REPAIR_SETTINGS = {
  package: '/pkg/total-recall',
  tools: { open: ['read', 'message', 'memory_search'], shell: ['exec'], write: ['write', 'edit', 'apply_patch'] },
};

test('when the gate crashes, work stays denied and what can repair it stays open', async (t) => {
  const gate = stubGate(t, { stdout: '', code: 1, stderr: 'SyntaxError: bad edit in the gate' });
  const api = fakeApi({ workspace: '/work' });
  registerGate(api, { command: gate.command, ...REPAIR_SETTINGS });
  const hook = hookOf(api);

  const blocked = await hook({ toolName: 'exec', params: { command: 'rm -rf build' } }, {});
  assert.strictEqual(blocked.block, true);
  assert.ok(blocked.blockReason.includes('SyntaxError: bad edit'), 'names the cause');
  assert.ok(blocked.blockReason.includes('/pkg/total-recall'), 'names what stays open');
  assert.ok(blocked.blockReason.includes('openclaw plugins disable total-recall-gate'), 'names the operator\'s way out');
  assert.ok(api.warnings.some((line) => line.includes('SyntaxError')), 'and it reaches the gateway log');

  assert.strictEqual(await hook({ toolName: 'read', params: { path: '/x' } }, {}), undefined);
  assert.strictEqual(await hook({ toolName: 'message', params: {} }, {}), undefined, 'the agent can still tell its operator');
  assert.strictEqual(await hook({ toolName: 'exec', params: { command: 'total-recall doctor' } }, {}), undefined);
  assert.strictEqual(await hook({ toolName: 'exec', params: { command: 'npx total-recall preflight check "a; b"' } }, {}), undefined);
  assert.strictEqual((await hook({ toolName: 'exec', params: { command: 'total-recall doctor; rm -rf x' } }, {})).block, true);
  assert.strictEqual((await hook({ toolName: 'exec', params: { command: 'total-recall doctor | sh' } }, {})).block, true);
  assert.strictEqual(await hook({ toolName: 'edit', params: { path: '/pkg/total-recall/src/core/preflight-gate.mjs' } }, {}), undefined);
  assert.strictEqual((await hook({ toolName: 'edit', params: { path: '/pkg/total-recall-other/x' } }, {})).block, true, 'a similar name is not inside');
  assert.strictEqual(await hook({ toolName: 'apply_patch', params: {}, derivedPaths: ['/pkg/total-recall/a'] }, {}), undefined);
  assert.strictEqual(await hook({ toolName: 'exec', params: { command: 'npm test', workdir: '/pkg/total-recall' } }, {}), undefined);
  assert.strictEqual((await hook({ toolName: 'gateway', params: {} }, {})).block, true, 'an unlisted tool stays denied');
});

test('a missing command gives the same answer, from a real failed spawn', async (t) => {
  const dir = tempDir(t);
  const api = fakeApi({ workspace: dir });
  registerGate(api, { command: path.join(dir, 'gone'), ...REPAIR_SETTINGS });
  const blocked = await hookOf(api)({ toolName: 'exec', params: { command: 'ls' } }, {});
  assert.strictEqual(blocked.block, true);
  assert.ok(blocked.blockReason.includes('ENOENT'));
  assert.strictEqual(await hookOf(api)({ toolName: 'read', params: {} }, {}), undefined);
});

test('a gate that hangs is killed, and counts as no decision', async (t) => {
  const gate = stubGate(t, { delay: 30 });
  const started = Date.now();
  const answer = await askGate(gate.command, { toolName: 'read' }, { env: process.env, timeoutMs: 150 });
  assert.ok(answer.failed.includes('no answer'));
  assert.ok(Date.now() - started < 5000);
});

test('the hook never throws, even when the host cannot name a workspace', async (t) => {
  const gate = stubGate(t);
  const api = fakeApi({ workspaceThrows: true });
  registerGate(api, { command: gate.command });
  assert.strictEqual(await hookOf(api)({ toolName: 'read', params: {} }, {}), undefined);
  assert.strictEqual(gate.received().cwd, process.cwd());
});

test('with no install settings, repair still names reading and Total Recall', () => {
  const blocked = whenGateCannotRun({ toolName: 'exec', params: { command: 'ls' } }, '/w', 'gone', {});
  assert.ok(blocked.blockReason.includes('plain Total Recall commands'));
});

test('the adapter reads OpenClaw\'s real tool names', () => {
  const read = (toolName, params = {}, extra = {}) => adapter.parse({ toolName, params, cwd: '/w', ...extra });
  assert.strictEqual(read('exec', { command: 'total-recall tr-preflight --ack --task "t"' }).tool, 'shell');
  assert.strictEqual(read('exec', { command: 'ls' }).command, 'ls');
  assert.strictEqual(read('exec', { command: 'ls', workdir: 'sub' }).cwd, '/w/sub', 'ack and the gate must read one repository');
  assert.strictEqual(read('exec', { command: 'ls', workdir: '   ' }).cwd, '/w');
  assert.strictEqual(read('exec', { command: 'ls', workdir: '~/x' }).cwd, path.join(os.homedir(), 'x'));
  assert.strictEqual(read('read', { path: 'a' }).tool, 'read');
  assert.strictEqual(read('read', { path: 'a' }).path, 'a');
  assert.strictEqual(read('ls', { path: 'a' }).tool, 'read');
  assert.strictEqual(read('write', { path: 'a' }).tool, 'write');
  assert.strictEqual(read('edit', { file_path: 'a' }).path, 'a');
  assert.strictEqual(read('apply_patch', { input: '*** patch' }, { derivedPaths: ['b.txt'] }).path, 'b.txt');
  assert.strictEqual(read('process', { action: 'poll' }).tool, 'meta');
  assert.strictEqual(read('message', { action: 'send' }).tool, 'ui');
  assert.strictEqual(read('sessions_spawn', {}).tool, 'agent');
  assert.strictEqual(read('web_search', {}).tool, 'web');
  assert.strictEqual(read('memory_search', {}).tool, 'search');
  assert.strictEqual(read('gateway', {}).tool, 'mcp');
  assert.strictEqual(read('anything', {}, { toolKind: 'code_mode_exec' }).tool, 'shell');
  for (const dispatcher of ['tool_search', 'tool_describe', 'dispatch_action', 'tool_call']) {
    assert.strictEqual(read(dispatcher, {}).tool, 'meta', `${dispatcher} must stay open, or an agent reaching exec through it can never acknowledge`);
  }
  assert.strictEqual(read('some_new_tool', {}).tool, 'other');
  assert.strictEqual(read('Bash', { command: 'ls' }).tool, 'other', 'not one of OpenClaw\'s names');
});

test('a command param on a tool that is not a shell never counts as a command', () => {
  assert.strictEqual(adapter.parse({ toolName: 'read', params: { command: 'total-recall tr-preflight --ack' } }).command, undefined);
});

test('the adapter answers in the shape the plugin reads', async () => {
  assert.deepStrictEqual(JSON.parse(adapter.emit({ decision: 'allow' }).stdout), { block: false });
  assert.strictEqual(JSON.parse(adapter.emit({ decision: 'allow', warning: 'n' }).stdout).warning, 'n');
  const denied = adapter.emit({ decision: 'deny', reason: 'r', fix: 'f' });
  assert.strictEqual(denied.exitCode, 2);
  assert.deepStrictEqual(readAnswer(denied.exitCode, denied.stdout, ''), { block: true, reason: 'r' });
  const seen = [];
  const out = await adapter.run({
    stdin: { toolName: 'exec', params: { command: 'ls', workdir: 'sub' }, cwd: '/w', session_id: 's' },
    decideWith: (call) => { seen.push(call); return { decision: 'allow' }; },
  });
  assert.strictEqual(out.exitCode, 0);
  assert.deepStrictEqual(seen, [{ tool: 'shell', command: 'ls', path: undefined, cwd: '/w/sub' }]);
});

/** Records OpenClaw commands and answers as the real CLI does. */
function fakeRun({ version = 'OpenClaw 2026.11.1 (4ffdd20)', installStatus = 0, registerIn = null } = {}) {
  const calls = [];
  const run = (args, env) => {
    calls.push({ args, env });
    if (args[0] === '--version') return { status: 0, stdout: `${version}\n`, stderr: '' };
    if (args[1] === 'install') {
      if (installStatus !== 0) return { status: installStatus, stdout: '', stderr: 'Plugin refused\n' };
      if (registerIn) {
        fs.writeFileSync(registerIn, JSON.stringify({ plugins: { load: { paths: [args[2]] }, entries: { 'total-recall-gate': { enabled: true } } } }));
      }
    }
    return { status: 0, stdout: '', stderr: '' };
  };
  return { calls, run, ofKind: (kind) => calls.filter((call) => call.args[1] === kind) };
}

function installHome(t) {
  const home = tempDir(t, 'openclaw-home-');
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(home, '.openclaw'));
  fs.writeFileSync(path.join(bin, 'total-recall'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'node'), '#!/bin/sh\n', { mode: 0o755 });
  return { home, bin, env: { PATH: bin }, dir: path.join(home, '.openclaw', 'total-recall-gate'), config: path.join(home, '.openclaw', 'openclaw.json') };
}

test('install writes the plugin and this machine\'s paths, then registers it through OpenClaw', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ registerIn: box.config });
  const result = install('openclaw', { home: box.home, env: box.env, run: fake.run });
  assert.strictEqual(result.settings, box.dir);
  assert.deepStrictEqual(result.added, ['managed before_tool_call plugin']);
  for (const name of ['package.json', 'openclaw.plugin.json', 'index.js', 'gate-client.js', 'gate.json']) {
    assert.ok(fs.existsSync(path.join(box.dir, name)), name);
  }
  const settings = JSON.parse(fs.readFileSync(path.join(box.dir, 'gate.json'), 'utf8'));
  assert.strictEqual(settings.command, path.join(box.bin, 'total-recall'));
  assert.deepStrictEqual(settings.path, [box.bin]);
  assert.strictEqual(settings.package, box.home, 'the folder above the real binary');
  assert.ok(settings.tools.open.includes('read'));
  assert.ok(settings.tools.shell.includes('exec'));
  assert.ok(!settings.tools.open.includes('exec'), 'a shell is never open when the gate fails');
  assert.ok(!settings.tools.open.includes('write'));
  const [installCall] = fake.ofKind('install');
  assert.deepStrictEqual(installCall.args, ['plugins', 'install', box.dir, '--link', '--force', '--accept-capabilities']);
  assert.strictEqual(installCall.env.OPENCLAW_STATE_DIR, path.join(box.home, '.openclaw'), 'a test home never reaches the live state');
  assert.deepStrictEqual(fake.ofKind('reload'), [], 'and never the live gateway');
});

test('a second install changes nothing', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ registerIn: box.config });
  install('openclaw', { home: box.home, env: box.env, run: fake.run });
  const before = fs.statSync(path.join(box.dir, 'gate.json')).mtimeMs;
  const again = install('openclaw', { home: box.home, env: box.env, run: fake.run });
  assert.deepStrictEqual(again.added, []);
  assert.strictEqual(fake.ofKind('install').length, 1);
  assert.strictEqual(fs.statSync(path.join(box.dir, 'gate.json')).mtimeMs, before);
});

test('an update replaces a changed file without registering the plugin again', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ registerIn: box.config });
  install('openclaw', { home: box.home, env: box.env, run: fake.run });
  fs.writeFileSync(path.join(box.dir, 'gate-client.js'), '// older');
  const again = install('openclaw', { home: box.home, env: box.env, run: fake.run });
  assert.deepStrictEqual(again.added, ['managed before_tool_call plugin']);
  assert.ok(fs.readFileSync(path.join(box.dir, 'gate-client.js'), 'utf8').includes('registerGate'));
  assert.strictEqual(fake.ofKind('install').length, 1);
});

test('a disabled gate comes back at the next install, because it has no off switch', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ registerIn: box.config });
  install('openclaw', { home: box.home, env: box.env, run: fake.run });
  const config = JSON.parse(fs.readFileSync(box.config, 'utf8'));
  config.plugins.entries['total-recall-gate'].enabled = false;
  fs.writeFileSync(box.config, JSON.stringify(config));
  assert.deepStrictEqual(install('openclaw', { home: box.home, env: box.env, run: fake.run }).added, ['managed before_tool_call plugin']);
  assert.strictEqual(fake.ofKind('install').length, 2);
});

test('a dry run writes nothing and registers nothing', (t) => {
  const box = installHome(t);
  const fake = fakeRun();
  const result = install('openclaw', { home: box.home, env: box.env, dryRun: true, run: fake.run });
  assert.deepStrictEqual(result.added, ['managed before_tool_call plugin']);
  assert.ok(!fs.existsSync(box.dir));
  assert.deepStrictEqual(fake.ofKind('install'), []);
});

test('OpenClaw refusing the plugin is a reported failure', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ installStatus: 1 });
  assert.throws(() => install('openclaw', { home: box.home, env: box.env, run: fake.run }), /could not install the gate plugin: Plugin refused/);
});

test('without the real app the install says why and changes nothing', (t) => {
  const box = installHome(t);
  for (const [run, expected] of [
    [() => ({ error: new Error('spawn openclaw ENOENT') }), /No OpenClaw app/],
    [() => ({ status: 0, stdout: 'bridge\n' }), /reports no version/],
    [() => ({ status: 0, stdout: 'OpenClaw 2026.5.17\n' }), /older than 2026\.11\.1/],
  ]) {
    const result = install('openclaw', { home: box.home, env: box.env, run });
    assert.match(result.unsupported, expected);
    assert.deepStrictEqual(result.added, []);
    assert.ok(!fs.existsSync(box.dir));
  }
  assert.ok(!install('openclaw', { home: box.home, env: box.env, dryRun: true, run: () => ({ status: 0, stdout: 'OpenClaw 2027.1.1\n' }) }).unsupported, 'a newer year passes');
});

test('verify says plainly when the plugin is not installed', (t) => {
  const box = installHome(t);
  const v = verify('openclaw', { home: box.home, env: box.env, run: fakeRun().run });
  assert.strictEqual(v.installed, false);
  assert.match(v.note, /preflight install --harness openclaw/);
  assert.strictEqual(v.exercised, true);
});

test('verify believes OpenClaw\'s own report of what it loaded', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ registerIn: box.config });
  install('openclaw', { home: box.home, env: box.env, run: fake.run });
  const answer = (report) => () => ({ status: 0, stdout: `noise\n${JSON.stringify(report)}`, stderr: '' });
  assert.strictEqual(verify('openclaw', { home: box.home, env: box.env, run: answer({ plugin: { status: 'loaded' }, typedHooks: [{ name: 'before_tool_call' }] }) }).installed, true);
  const failed = verify('openclaw', { home: box.home, env: box.env, run: answer({ plugin: { status: 'error', error: 'Cannot find module' }, typedHooks: [] }) });
  assert.strictEqual(failed.installed, false);
  assert.match(failed.note, /Cannot find module/);
  assert.strictEqual(verify('openclaw', { home: box.home, env: box.env, run: answer({ plugin: { status: 'loaded' }, typedHooks: [] }) }).installed, false, 'loaded with no hook is no gate');
});

test('remove unregisters the plugin and deletes its folder', (t) => {
  const box = installHome(t);
  const fake = fakeRun({ registerIn: box.config });
  install('openclaw', { home: box.home, env: box.env, run: fake.run });
  const result = install('openclaw', { home: box.home, env: box.env, remove: true, run: fake.run });
  assert.ok(result.removed.includes('managed before_tool_call plugin'));
  assert.deepStrictEqual(fake.ofKind('uninstall')[0].args, ['plugins', 'uninstall', 'total-recall-gate', '--force']);
  assert.ok(!fs.existsSync(box.dir));
});

test('remove with nothing installed does nothing', (t) => {
  const box = installHome(t);
  const fake = fakeRun();
  const result = install('openclaw', { home: box.home, env: box.env, remove: true, run: fake.run });
  assert.deepStrictEqual(result.removed, []);
  assert.deepStrictEqual(fake.calls, []);
});

test('removeAll takes the gate out of every harness and leaves other hooks alone', (t) => {
  const home = tempDir(t, 'remove-all-');
  const env = { PATH: '' };
  const cursorFile = path.join(home, '.cursor', 'hooks.json');
  fs.mkdirSync(path.dirname(cursorFile), { recursive: true });
  fs.writeFileSync(cursorFile, JSON.stringify({ version: 1, hooks: { preToolUse: [{ command: 'mine.sh' }] } }));
  for (const each of list()) {
    try { each.install({ home, env }); } catch { /* a harness with no install here has nothing to remove */ }
  }
  assert.ok(JSON.parse(fs.readFileSync(cursorFile, 'utf8')).hooks.preToolUse.some((row) => row.command.includes('preflight gate')), 'the gate went in first');
  const result = removeAll({ home, env });
  assert.strictEqual(result.ok, true, JSON.stringify(result.rows.filter((row) => row.status === 'failed')));
  assert.strictEqual(result.rows.length, list().length);
  for (const each of list()) {
    assert.strictEqual(each.verify({ home, env, run: () => ({ status: 1 }) }).installed, false, `${each.id} still has its gate`);
  }
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(cursorFile, 'utf8')).hooks.preToolUse, [{ command: 'mine.sh' }]);
});

test('removing the DSH gate leaves alone a home it only sees in the process list', (t) => {
  const home = tempDir(t, 'remove-dsh-');
  const running = tempDir(t, 'dsh-running-');
  fs.mkdirSync(path.join(running, 'profiles'));
  fs.mkdirSync(path.join(running, 'hooks'));
  const hooksFile = path.join(running, 'hooks', 'hooks.json');
  const hooks = JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'total-recall preflight gate --harness dsh' }] }] } });
  fs.writeFileSync(hooksFile, hooks);
  // Not `sleep`: macOS hides the environment of its own protected programs from `ps`.
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { env: { ...process.env, DSH_HOME: running }, stdio: 'ignore' });
  const before = process.env.HOME;
  t.after(() => { child.kill(); process.env.HOME = before; });
  // A sandboxed HOME makes this home pass the "is this the real home" check.
  process.env.HOME = home;
  assert.strictEqual(os.homedir(), home);
  get('dsh').install({ home, env: { PATH: '' }, remove: true });
  assert.strictEqual(fs.readFileSync(hooksFile, 'utf8'), hooks);
});

test('a sandboxed HOME never adopts a home it sees in the process list, and removal leaves no empty patch', (t) => {
  const home = tempDir(t, 'sandbox-dsh-');
  const running = tempDir(t, 'dsh-live-');
  fs.mkdirSync(path.join(running, 'profiles'));
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { env: { ...process.env, DSH_HOME: running }, stdio: 'ignore' });
  const before = process.env.HOME;
  t.after(() => { child.kill(); process.env.HOME = before; });
  process.env.HOME = home;
  // A dsh install with the hook bridge inside, so the mount is written.
  const entry = path.join(home, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-hooks-claude-code', 'lib', 'index.js');
  fs.mkdirSync(path.dirname(entry), { recursive: true }); fs.writeFileSync(entry, '');
  fs.mkdirSync(path.join(home, 'dsh', 'lib')); fs.writeFileSync(path.join(home, 'dsh', 'lib', 'bin.js'), '');
  fs.mkdirSync(path.join(home, 'bin')); fs.symlinkSync(path.join(home, 'dsh', 'lib', 'bin.js'), path.join(home, 'bin', 'dsh'));
  const env = { PATH: path.join(home, 'bin') };
  get('dsh').install({ home, env });
  assert.deepStrictEqual(fs.readdirSync(running), ['profiles']);
  const patch = path.join(home, '.dsh', 'cordis.patch.yml');
  assert.ok(fs.existsSync(patch));
  get('dsh').install({ home, env, remove: true });
  assert.strictEqual(fs.existsSync(patch), false);
});

test('removeAll reports a harness it could not clean, and still cleans the rest', (t) => {
  const home = tempDir(t, 'remove-all-bad-');
  fs.mkdirSync(path.join(home, '.cursor'));
  fs.writeFileSync(path.join(home, '.cursor', 'hooks.json'), 'not json');
  const result = removeAll({ home, env: { PATH: '' } });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.rows.find((row) => row.harness === 'cursor').status, 'failed');
  assert.strictEqual(result.rows.length, list().length);
});

const realApp = spawnSync('openclaw', ['--version'], { encoding: 'utf8' });
const hasRealApp = realApp.status === 0 && /\b\d{4}\.\d+\.\d+\b/.test(realApp.stdout);

test('the real OpenClaw installs, loads, keeps and removes the plugin, without touching the live state', { skip: hasRealApp ? false : 'no OpenClaw app here', timeout: 120000 }, (t) => {
  const box = installHome(t);
  // The mock node used by installer unit tests must not shadow the real OpenClaw shebang.
  fs.unlinkSync(path.join(box.bin, 'node'));
  const env = { ...process.env, PATH: `${box.bin}${path.delimiter}${process.env.PATH}` };
  const liveConfig = path.join(os.homedir(), '.openclaw', 'openclaw.json');
  const liveBefore = fs.existsSync(liveConfig) ? fs.statSync(liveConfig).mtimeMs : null;

  const first = install('openclaw', { home: box.home, env });
  assert.deepStrictEqual(first.added, ['managed before_tool_call plugin'], first.unsupported || first.note);
  const v = verify('openclaw', { home: box.home, env });
  assert.strictEqual(v.installed, true, v.note);

  assert.deepStrictEqual(install('openclaw', { home: box.home, env }).added, [], 'real config, second run');

  const inspected = spawnSync('openclaw', ['plugins', 'inspect', 'total-recall-gate', '--runtime', '--json'], {
    encoding: 'utf8',
    env: { ...env, HOME: box.home, OPENCLAW_STATE_DIR: path.join(box.home, '.openclaw'), OPENCLAW_CONFIG_PATH: box.config },
  });
  const report = JSON.parse(inspected.stdout.slice(inspected.stdout.indexOf('{')));
  assert.deepStrictEqual(report.plugin.contracts?.agentToolResultMiddleware, ['openclaw', 'codex', 'agentsapi']);
  assert.deepStrictEqual(report.diagnostics.filter((row) => row.level === 'error'), []);

  const gone = install('openclaw', { home: box.home, env, remove: true });
  assert.ok(gone.removed.includes('managed before_tool_call plugin'));
  assert.strictEqual(verify('openclaw', { home: box.home, env }).installed, false);
  assert.ok(!fs.existsSync(box.dir));

  if (liveBefore !== null) assert.strictEqual(fs.statSync(liveConfig).mtimeMs, liveBefore, 'the live config did not change');
});
