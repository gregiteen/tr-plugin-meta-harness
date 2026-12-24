import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { get, list, install, verify } from '../src/gate-adapters/index.mjs';

/** A dsh command with its hook bridge inside, the way the command-line install lays it out. */
function fakeDsh(home) {
  const root = path.join(home, 'pkg', '@deepseek-ai', 'dsh');
  const entry = path.join(root, 'node_modules', '@deepseek-ai', 'dsh-hooks-claude-code', 'lib', 'index.js');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(entry, '');
  fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'lib', 'bin.js'), '');
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
  fs.symlinkSync(path.join(root, 'lib', 'bin.js'), path.join(home, 'bin', 'dsh'));
  return { env: { PATH: path.join(home, 'bin') }, entry: fs.realpathSync(entry) };
}

test('gate-adapters registry resolves all 11 harnesses and aliases', () => {
  const ids = ['claude', 'agy', 'codex', 'dsh', 'hermes', 'openclaw', 'cursor', 'devin', 'grok', 'cline', 'pi'];
  for (const id of ids) {
    const adapter = get(id);
    assert.ok(adapter, `adapter for ${id} should exist`);
    assert.ok(adapter.level.startsWith('enforced') || adapter.level === 'not wired', id);
    assert.strictEqual(typeof adapter.parse, 'function');
    assert.strictEqual(typeof adapter.emit, 'function');
    assert.strictEqual(typeof adapter.install, 'function');
    assert.strictEqual(typeof adapter.verify, 'function');
  }

  // Aliases
  assert.strictEqual(get('antigravity')?.id, 'agy');
  assert.strictEqual(get('claude-code')?.id, 'claude');
  assert.strictEqual(get('windsurf')?.id, 'devin');
  assert.strictEqual(get('nonexistent'), null);

  const all = list();
  assert.strictEqual(all.length, 11);
});

test('cursor adapter parse and emit', () => {
  const cursor = get('cursor');
  const p = cursor.parse({ event: 'beforeShellExecution', command: 'git pull' });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'git pull');

  const outDeny = cursor.emit({ decision: 'deny', reason: 'receipt required' }, 'beforeShellExecution');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"permission":"deny"'));
});

test('devin adapter parse and emit', () => {
  const devin = get('devin');
  const p = devin.parse({ event: 'PreToolUse', tool: 'exec', toolInput: { cmd: 'make build' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'make build');

  const outDeny = devin.emit({ decision: 'deny', reason: 'blocked' }, 'PreToolUse');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"decision":"deny"'));
});

test('grok adapter parse and emit', () => {
  const grok = get('grok');
  const p = grok.parse({ hookEventName: 'PreToolUse', toolName: 'Bash', toolInput: { command: 'cargo test' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'cargo test');

  const outDeny = grok.emit({ decision: 'deny', reason: 'preflight gate' }, 'PreToolUse');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"decision":"deny"'));
});

test('cline adapter parse and emit', () => {
  const cline = get('cline');
  const p = cline.parse({ event: 'beforeTool', toolName: 'execute_command', input: { command: 'rm -f a.txt' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'rm -f a.txt');

  const outDeny = cline.emit({ decision: 'deny', reason: 'denied' }, 'beforeTool');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"skip":true'));
  assert.ok(outDeny.stdout.includes('"cancel":true'));
});

test('pi adapter parse and emit', () => {
  const pi = get('pi');
  const p = pi.parse({ event: 'tool_call', toolName: 'execute', input: { command: 'node test.js' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'node test.js');

  const outDeny = pi.emit({ decision: 'deny', reason: 'unauthorized' }, 'tool_call');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"block":true'));
});

test('adapter install and verify across every harness that has a real hook', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'all-adapters-test-'));
  try {
    const { env } = fakeDsh(tmpHome);
    for (const h of ['claude', 'agy', 'codex', 'dsh', 'hermes', 'cursor', 'devin', 'grok', 'pi']) {
      const installRes = install(h, { home: tmpHome, env });
      assert.ok(installRes.added.length > 0, `install should add hooks for ${h}`);
      assert.strictEqual(install(h, { home: tmpHome, env }).added.length, 0, `${h} install must be safe to repeat`);

      const v = verify(h, { home: tmpHome, env });
      assert.strictEqual(v.installed, true, `${h} should be installed in tmpHome`);
      assert.strictEqual(v.exercised, true, `${h} should exercise synthetic deny`);
      assert.ok(v.level.startsWith('enforced'));
    }
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('a harness with no real hook says so and claims nothing', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'unwired-test-'));
  try {
    const res = install('cline', { home: tmpHome });
    assert.ok(res.unsupported, 'cline must explain itself');
    assert.deepStrictEqual(res.added, []);
    const v = verify('cline', { home: tmpHome });
    assert.strictEqual(v.installed, false);
    assert.strictEqual(v.level, 'not wired');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('install writes the shape each harness reads', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shape-test-'));
  const json = (...parts) => JSON.parse(fs.readFileSync(path.join(home, ...parts), 'utf8'));
  const nested = (group, harness) => assert.ok(group.hooks[0].command.endsWith(`total-recall preflight gate --harness ${harness}`), harness);
  try {
    fs.mkdirSync(path.join(home, '.dsh', 'profiles', 'headless'), { recursive: true });
    fs.writeFileSync(path.join(home, '.dsh', 'profiles', 'headless', 'cordis.patch.yml'), '- id: llm-pi-ai\n  config: {}\n');
    const { env, entry } = fakeDsh(home);
    for (const h of ['codex', 'agy', 'dsh', 'devin', 'grok', 'cursor', 'hermes', 'pi']) install(h, { home, env });
    nested(json('.codex', 'hooks.json').hooks.PreToolUse[0], 'codex');
    nested(json('.gemini', 'config', 'hooks.json')['total-recall-preflight'].PreToolUse[0], 'agy');
    nested(json('.dsh', 'hooks', 'hooks.json').hooks.PreToolUse[0], 'dsh');
    nested(json('.config', 'devin', 'config.json').hooks.PreToolUse[0], 'devin');
    nested(json('.grok', 'hooks', 'total-recall-preflight.json').hooks.PreToolUse[0], 'grok');
    assert.strictEqual(fs.readFileSync(path.join(home, '.dsh', 'profiles', 'headless', 'cordis.patch.yml'), 'utf8'), '- id: llm-pi-ai\n  config: {}\n', 'a profile patch can be generated, so it is left alone');
    const patch = fs.readFileSync(path.join(home, '.dsh', 'cordis.patch.yml'), 'utf8');
    assert.ok(patch.includes(`configPath: ${path.join(home, '.dsh', 'hooks', 'hooks.json')}`));
    assert.ok(patch.includes(`name: '${entry}'`), 'the mount names the file, because a package name may not resolve');
    nested(json('.dsh', 'hooks', 'hooks.json').hooks.PostToolUse[0], 'dsh');
    const cursor = json('.cursor', 'hooks.json');
    assert.strictEqual(cursor.version, 1);
    assert.strictEqual(cursor.hooks.preToolUse[0].failClosed, true);
    assert.strictEqual(cursor.failClosed, undefined);
    assert.ok(fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8').includes('total-recall preflight gate --harness hermes'));
    assert.ok(fs.existsSync(path.join(home, '.pi', 'agent', 'extensions', 'total-recall-preflight.ts')));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH mount normalizes a disabled empty patch and repairs the malformed reinstall', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-empty-patch-'));
  try {
    const { env } = fakeDsh(home);
    install('dsh', { home, env });
    const file = path.join(home, '.dsh', 'cordis.patch.yml');
    const mounted = fs.readFileSync(file, 'utf8');
    const disabled = '# Total Recall gate plugin disabled by operator\n[]\n\n';
    for (const initial of [disabled, disabled + mounted]) {
      fs.writeFileSync(file, initial);
      install('dsh', { home, env });
      assert.strictEqual(fs.readFileSync(file, 'utf8'), mounted);
      assert.deepStrictEqual(install('dsh', { home, env }).added, []);
      assert.strictEqual(verify('dsh', { home, env }).installed, true);
    }
    fs.writeFileSync(file, '# Custom comment\n[]\n');
    install('dsh', { home, env });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '# Custom comment\n\n' + mounted);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH-only operator pause is honored by legacy adapter on repeated installs', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-pause-legacy-'));
  try {
    const { env, entry } = fakeDsh(home);
    env.TR_DSH_HOOK_BRIDGE = entry;
    const desktop = path.join(home, 'desktop-home');
    fs.mkdirSync(desktop);
    env.DSH_HOME = desktop;
    install('dsh', { home, env });
    const marker = path.join(home, '.dsh', 'preflight-paused');
    fs.writeFileSync(marker, 'operator pause');
    for (let i = 0; i < 2; i++) {
      const res = install('dsh', { home, env });
      assert.strictEqual(res.paused, true);
      assert.deepStrictEqual(res.added, []);
      assert.strictEqual(verify('dsh', { home, env }).installed, false);
      assert.strictEqual(fs.existsSync(path.join(desktop, 'cordis.patch.yml')), false);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(desktop, 'hooks', 'hooks.json'))).hooks.PreToolUse, []);
    }
    fs.rmSync(marker);
    install('dsh', { home, env });
    assert.strictEqual(verify('dsh', { home, env }).installed, true);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('install repairs an entry in the form the harness skips and leaves other hooks alone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'repair-test-'));
  try {
    const file = path.join(home, '.codex', 'hooks.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node other.mjs' }] };
    fs.writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [other, { matcher: '*', command: 'total-recall preflight gate --harness codex', timeout: 10 }] } }));
    const res = install('codex', { home });
    assert.ok(res.added.length && res.removed.length);
    const groups = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse;
    assert.deepStrictEqual(groups[0], other);
    assert.strictEqual(groups.length, 2);
    assert.strictEqual(groups[1].hooks[0].command, 'total-recall preflight gate --harness codex');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/** Run the Hermes launcher the way Hermes does: payload on stdin, the gate arguments after it. */
function runLauncher(file, { wait = '0' } = {}) {
  return spawnSync(file, ['preflight', 'gate', '--harness', 'hermes'], {
    input: '{"tool_name":"terminal"}', encoding: 'utf8', env: { PATH: process.env.PATH, TR_GATE_WAIT_SECONDS: wait },
  });
}

test('hermes runs the gate through a launcher that outlives the command an update replaces', async () => {
  const { launcherPath } = await import('../src/gate-adapters/hermes.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-launcher-'));
  try {
    const bin = path.join(home, 'bin');
    const cli = path.join(bin, 'total-recall');
    fs.mkdirSync(bin);
    // Stands in for the gate: echoes its arguments and payload, and denies with exit 2.
    const deny = '#!/bin/sh\nprintf \'%s|%s\\n\' "$*" "$(cat)"\nexit 2\n';
    fs.writeFileSync(cli, deny, { mode: 0o755 });
    const res = install('hermes', { home, env: { PATH: bin } });
    assert.deepStrictEqual(res.added, ['gate launcher', 'managed pre_tool_call gate']);
    const launcher = launcherPath(home);
    const config = fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8');
    assert.ok(config.includes(`command: "${launcher} preflight gate --harness hermes"`), 'the hook names the launcher, not the command');
    assert.ok(!launcher.startsWith(bin), 'the launcher is outside the directory the command lives in');
    assert.ok(fs.statSync(launcher).mode & 0o100, 'executable');
    assert.strictEqual(verify('hermes', { home }).installed, true);

    // Present: the gate's own decision, payload and exit status pass through untouched.
    let out = runLauncher(launcher);
    assert.strictEqual(out.status, 2);
    assert.strictEqual(out.stdout, 'preflight gate --harness hermes|{"tool_name":"terminal"}\n');

    // Missing, as during an update: a decision Hermes can show, saying what to do. Never "command not found".
    fs.rmSync(cli);
    out = runLauncher(launcher);
    assert.strictEqual(out.status, 2);
    const blocked = JSON.parse(out.stdout);
    assert.strictEqual(blocked.action, 'block');
    assert.match(blocked.message, /command is missing.*Wait 30 seconds and repeat the same call/);

    // Present but unfinished: a crash with no decision is reported the same way, with its status.
    fs.writeFileSync(cli, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    out = runLauncher(launcher);
    assert.strictEqual(out.status, 2);
    assert.match(JSON.parse(out.stdout).message, /exited with status 1 and gave no decision/);

    // It comes back while the launcher waits: the call is judged, not blocked.
    fs.rmSync(cli);
    setTimeout(() => fs.writeFileSync(cli, '#!/bin/sh\ncat >/dev/null\nprintf \'{"action":"allow"}\\n\'\n', { mode: 0o755 }), 300);
    const late = await new Promise((resolve) => {
      const child = spawn(launcher, ['preflight', 'gate', '--harness', 'hermes'], { env: { PATH: process.env.PATH, TR_GATE_WAIT_SECONDS: '5' } });
      let stdout = '';
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.on('close', (status) => resolve({ status, stdout }));
      child.stdin.end('{}');
    });
    assert.strictEqual(late.status, 0);
    assert.strictEqual(JSON.parse(late.stdout).action, 'allow');

    // A second install changes nothing; removal takes the hook line and then the launcher.
    assert.deepStrictEqual(install('hermes', { home, env: { PATH: bin } }).added, []);
    assert.deepStrictEqual(install('hermes', { home, remove: true }).removed, ['managed pre_tool_call gate', 'gate launcher']);
    assert.ok(!fs.existsSync(launcher));
    assert.strictEqual(verify('hermes', { home }).installed, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('cursor runs its fail-closed gate through the launcher, and denies in its own shape when the command is missing', async () => {
  const { launcherPath } = await import('../src/gate-adapters/cursor.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-launcher-'));
  try {
    const file = path.join(home, '.cursor', 'hooks.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const other = { command: 'node other.mjs', matcher: 'Shell' };
    fs.writeFileSync(file, JSON.stringify({ version: 1, hooks: { preToolUse: [other, { command: 'total-recall preflight gate --harness cursor', matcher: '*', timeout: 10, failClosed: true }] } }));
    const res = install('cursor', { home, env: { PATH: '' } });
    assert.deepStrictEqual(res.added, ['gate launcher', 'managed gate (now runs through the launcher)']);
    const hooks = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.preToolUse;
    const launcher = launcherPath(home);
    assert.deepStrictEqual(hooks, [other, { command: `${launcher} preflight gate --harness cursor`, matcher: '*', timeout: 30, failClosed: true }]);
    assert.strictEqual(verify('cursor', { home }).installed, true);
    // No command on PATH, as during an update: Cursor gets a denial it can show, in the shape it reads.
    const fixtureBin = path.join(home, 'fixture-bin');
    fs.mkdirSync(fixtureBin);
    fs.symlinkSync('/bin/cat', path.join(fixtureBin, 'cat'));
    const out = spawnSync(launcher, ['preflight', 'gate', '--harness', 'cursor'], { input: '{}', encoding: 'utf8', env: { HOME: home, PATH: fixtureBin, TR_GATE_WAIT_SECONDS: '0' } });
    assert.strictEqual(out.status, 2);
    const denied = JSON.parse(out.stdout);
    assert.strictEqual(denied.permission, 'deny');
    assert.strictEqual(denied.user_message, denied.agent_message);
    assert.match(denied.agent_message, /command is missing.*Wait 30 seconds and repeat the same call/);
    assert.deepStrictEqual(install('cursor', { home, env: { PATH: '' } }).added, [], 'a second install changes nothing');
    assert.deepStrictEqual(install('cursor', { home, remove: true }).removed, ['managed gate', 'gate launcher']);
    assert.ok(!fs.existsSync(launcher));
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.preToolUse, [other]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('hermes moves an existing direct gate entry onto the launcher and keeps the other hooks', async () => {
  const { launcherPath } = await import('../src/gate-adapters/hermes.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-migrate-'));
  try {
    const file = path.join(home, '.hermes', 'config.yaml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      'model: x', 'hooks:', '  pre_tool_call:',
      '    - matcher: ".*"', '      command: "/usr/bin/total-recall preflight gate --harness hermes"', '      timeout: 10', '      fail_closed: true',
      '    - matcher: "^terminal$"', '      command: "/x/other-gate.py"', '      fail_closed: true',
      'hooks_auto_accept: true', '',
    ].join('\n'));
    const res = install('hermes', { home, env: { PATH: '' } });
    assert.ok(res.added.includes('managed pre_tool_call gate (now runs through the launcher)'));
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!text.includes('/usr/bin/total-recall'), 'the entry an update breaks is gone');
    assert.strictEqual(text.split('preflight gate --harness hermes').length, 2, 'exactly one gate entry');
    assert.ok(text.includes(`command: "${launcherPath(home)} preflight gate --harness hermes"\n      timeout: 30\n      fail_closed: true`));
    assert.ok(text.includes('/x/other-gate.py') && text.includes('hooks_auto_accept: true'));
    // A hook line whose launcher was deleted would block every call, so verify does not call it installed.
    fs.rmSync(launcherPath(home));
    assert.strictEqual(verify('hermes', { home }).installed, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('hermes still knows its entry after another tool wraps the long hook line', async () => {
  const { launcherPath, withoutGate } = await import('../src/gate-adapters/hermes.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-wrapped-'));
  try {
    const file = path.join(home, '.hermes', 'config.yaml');
    install('hermes', { home, env: { PATH: '' } });
    // What a YAML writer with an 80-column limit makes of the entry: the string continues on the next line.
    const command = `${launcherPath(home)} preflight gate --harness hermes`;
    const wrapped = fs.readFileSync(file, 'utf8').replace(`"${command}"`, `"${launcherPath(home)} preflight gate\n        --harness hermes"`)
      + '  post_llm_call:\n    - command: total-recall lessons tick --harness hermes --global\n      timeout: 10\n';
    assert.ok(!wrapped.includes(command), 'the fixture really is wrapped');
    fs.writeFileSync(file, wrapped);
    assert.deepStrictEqual(install('hermes', { home, env: { PATH: '' } }).added, [], 'no second entry is added');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), wrapped);
    assert.strictEqual(verify('hermes', { home }).installed, true);
    const removed = withoutGate(wrapped);
    assert.ok(!/preflight gate/.test(removed) && !removed.includes('--harness hermes"'), 'both lines of the wrapped entry are removed');
    assert.ok(removed.includes('lessons tick --harness hermes'), 'the lesson hook is kept');
    assert.deepStrictEqual(install('hermes', { home, remove: true }).removed, ['managed pre_tool_call gate', 'gate launcher']);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('hermes keeps the hooks already in config.yaml', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-test-'));
  try {
    const file = path.join(home, '.hermes', 'config.yaml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'model: x\nhooks:\n  pre_tool_call:\n    - matcher: "a"\n      command: "/x/gate.py"\nhooks_auto_accept: true\n');
    install('hermes', { home });
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.includes('/x/gate.py') && text.includes('hooks_auto_accept: true') && text.includes('--harness hermes'));
    assert.ok(text.indexOf('--harness hermes') < text.indexOf('/x/gate.py'), 'inside the pre_tool_call list');
    install('hermes', { home, remove: true });
    assert.ok(!fs.readFileSync(file, 'utf8').includes('--harness hermes'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a file an earlier install left where the harness never looks is removed, only if it is ours', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dead-file-test-'));
  try {
    const ours = path.join(home, '.openclaw', 'hooks.json');
    fs.mkdirSync(path.dirname(ours), { recursive: true });
    fs.writeFileSync(ours, JSON.stringify({ hooks: { before_tool_call: [{ matcher: '*', command: 'total-recall preflight gate --harness openclaw' }] } }));
    assert.ok(install('openclaw', { home, env: { PATH: '' } }).removed.length);
    assert.ok(!fs.existsSync(ours));
    fs.writeFileSync(ours, JSON.stringify({ hooks: { before_tool_call: [{ command: 'total-recall preflight gate --harness openclaw' }, { command: 'mine.sh' }] } }));
    assert.deepStrictEqual(install('openclaw', { home, env: { PATH: '' } }).removed, []);
    assert.ok(fs.existsSync(ours));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the real payload of each harness reaches the gate as a shell command', () => {
  const cases = {
    pi: { event: 'tool_call', toolName: 'bash', input: { command: 'git status' } },
    dsh: { hook_event_name: 'PreToolUse', tool_name: 'bash', tool_input: { command: 'git status' } },
    cursor: { hook_event_name: 'preToolUse', tool_name: 'Shell', tool_input: { command: 'git status' } },
    devin: { hook_event_name: 'PreToolUse', tool_name: 'exec', tool_input: { command: 'git status' } },
    grok: { hookEventName: 'PreToolUse', toolName: 'Bash', toolInput: { command: 'git status' } },
    hermes: { hook_event_name: 'pre_tool_call', tool_name: 'terminal', tool_input: { command: 'git status' } },
    agy: { toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } },
    codex: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } },
  };
  for (const [id, payload] of Object.entries(cases)) {
    const parsed = get(id).parse(payload);
    assert.strictEqual(parsed.tool, 'shell', id);
    assert.strictEqual(parsed.command, 'git status', id);
  }
});

test('the Pi extension asks the gate, warns through sendMessage, and blocks if the gate cannot answer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-ext-test-'));
  const savedPath = process.env.PATH;
  const stub = (body) => { fs.writeFileSync(path.join(dir, 'total-recall'), `#!/bin/sh\ncat >/dev/null\n${body}\n`, { mode: 0o755 }); };
  try {
    const { PI_EXTENSION } = await import('../src/gate-adapters/pi.mjs');
    const file = path.join(dir, 'extension.mjs');
    fs.writeFileSync(file, PI_EXTENSION);
    const { default: load } = await import(file);
    const handlers = {};
    const sent = [];
    load({ on: (name, fn) => { handlers[name] = fn; }, sendMessage: (message, options) => sent.push({ message, options }) });
    process.env.PATH = `${dir}:${savedPath}`;
    const call = () => handlers.tool_call({ toolName: 'bash', input: { command: 'git status' } }, { cwd: dir });

    stub(`echo '{"block":false}'`);
    assert.strictEqual(await call(), undefined);
    assert.strictEqual(sent.length, 0);

    stub(`echo '{"block":false,"warning":"note"}'`);
    assert.strictEqual(await call(), undefined);
    assert.strictEqual(sent[0].message.content, 'note');

    stub(`echo '{"block":true,"reason":"no receipt"}'; exit 2`);
    assert.deepStrictEqual(await call(), { block: true, reason: 'no receipt' });

    stub('exit 1');
    assert.strictEqual((await call()).block, true);
  } finally {
    process.env.PATH = savedPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every adapter says whether a warning can reach the agent, with its source', () => {
  for (const adapter of list()) {
    assert.ok(['documented', 'unconfirmed', 'none'].includes(adapter.warnings?.delivery), `${adapter.id} delivery`);
    assert.ok(adapter.warnings.source, `${adapter.id} source`);
    if (adapter.warnings.delivery === 'none') assert.ok(adapter.warnings.why, `${adapter.id} must say why it cannot warn`);
    else assert.ok(adapter.warnings.via, `${adapter.id} must name its field`);
  }
});

test('a warned allow runs the tool in every harness, and carries the text where the harness can', () => {
  const warning = 'Total Recall note: the mesh plugin owns this command.';
  const eventFor = { hermes: 'pre_tool_call', openclaw: 'before_tool_call', pi: 'tool_call', cursor: 'preToolUse', cline: 'beforeTool' };
  for (const adapter of list()) {
    const event = eventFor[adapter.id] || 'PreToolUse';
    const plain = adapter.emit({ decision: 'allow', rule: 'receipt:fresh' }, event);
    const warned = adapter.emit({ decision: 'allow', rule: 'warn:owned:mesh', warning }, event);
    assert.strictEqual(warned.exitCode, 0, `${adapter.id} must let the tool run`);
    if (adapter.warnings.afterTool) continue; // Covered by its own test below.
    if (adapter.warnings.delivery === 'none') {
      assert.deepStrictEqual(warned, plain, `${adapter.id} has no documented field, so it must not invent one`);
    } else {
      assert.ok(warned.stdout.includes(warning), `${adapter.id} carries it in ${adapter.warnings.via}`);
    }
  }
});

test('a warned allow never approves the call on its own in Claude Code or Codex', () => {
  for (const id of ['claude', 'codex']) {
    const out = JSON.parse(get(id).emit({ decision: 'allow', warning: 'note' }, 'PreToolUse').stdout);
    assert.strictEqual(out.hookSpecificOutput.permissionDecision, undefined, id);
  }
});

test('Antigravity: the gate never approves a command or edit on its own, allows UI/read tools, and denies with exit 0 strict protojson', async () => {
  const agy = get('agy');
  const saved = process.env.TR_META_HARNESS_RUN;
  delete process.env.TR_META_HARNESS_RUN;
  try {
    const answer = async (name, args) => JSON.parse((await agy.run({ stdin: { toolCall: { name, args } }, decideWith: () => ({ decision: 'allow' }) })).stdout).decision;
    assert.strictEqual(await answer('run_command', { CommandLine: 'ls' }), 'ask');
    assert.strictEqual(await answer('write_file', { Path: 'a' }), 'ask');
    assert.strictEqual(await answer('some_new_tool', {}), 'ask');
    assert.strictEqual(await answer('read_file', { Path: 'a' }), 'allow');
    assert.strictEqual(await answer('update_focus', { focus: 'Working' }), 'allow');
    assert.strictEqual(await answer('update_steps', { steps: [] }), 'allow');
    assert.strictEqual(await answer('list_plugin_accounts', {}), 'allow');
    process.env.TR_META_HARNESS_RUN = '1';
    assert.strictEqual(await answer('run_command', { CommandLine: 'ls' }), 'allow');

    const denied = agy.emit({ decision: 'deny', reason: 'receipt missing', fix: 'total-recall tr-preflight --ack' }, 'PreToolUse');
    assert.strictEqual(denied.exitCode, 0, 'Antigravity fails open on non-zero exit codes');
    const parsedDeny = JSON.parse(denied.stdout);
    assert.strictEqual(parsedDeny.decision, 'deny');
    assert.strictEqual(parsedDeny.reason, 'receipt missing');
    assert.strictEqual(parsedDeny.fix, undefined, 'strict protojson must not emit unknown keys');
  } finally {
    if (saved === undefined) delete process.env.TR_META_HARNESS_RUN; else process.env.TR_META_HARNESS_RUN = saved;
  }
});

test('DSH: covers a home set in the environment and keeps covering it, and removes an old profile mount', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-homes-test-'));
  try {
    const { env } = fakeDsh(home);
    const appHome = path.join(home, 'app', 'home');
    const appEntry = path.join(home, 'app', 'project', 'node_modules', '@deepseek-ai', 'dsh-hooks-claude-code', 'lib', 'index.js');
    fs.mkdirSync(path.dirname(appEntry), { recursive: true });
    fs.writeFileSync(appEntry, '');
    const profile = path.join(appHome, 'profiles', 'desktop');
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, 'cordis.patch.yml'), "- id: x\n\n# Runs the Total Recall gate in this profile.\n- insert:\n    - id: hooks-claude-code\n      name: '@deepseek-ai/dsh-hooks-claude-code'\n      config:\n        configPath: /old/hooks.json\n");
    const res = get('dsh').install({ home, env: { ...env, DSH_HOME: appHome } });
    assert.ok(res.removed.some((line) => line.includes('desktop')));
    assert.ok(!fs.readFileSync(path.join(profile, 'cordis.patch.yml'), 'utf8').includes('hooks-claude-code'));
    const appPatch = fs.readFileSync(path.join(appHome, 'cordis.patch.yml'), 'utf8');
    assert.ok(appPatch.includes(`configPath: ${path.join(appHome, 'hooks', 'hooks.json')}`));
    assert.ok(appPatch.includes(`name: '${fs.realpathSync(appEntry)}'`), 'the app uses the bridge in its own runtime');
    assert.ok(fs.readFileSync(path.join(home, '.dsh', 'cordis.patch.yml'), 'utf8').includes('hooks-claude-code'));
    assert.strictEqual(get('dsh').verify({ home, env }).installed, true);
    fs.rmSync(path.join(appHome, 'hooks'), { recursive: true });
    assert.strictEqual(get('dsh').verify({ home, env }).installed, false, 'a remembered home with no gate is reported');
    assert.ok(get('dsh').install({ home, env }).added.length > 0, 'and repaired with DSH_HOME unset');
    assert.strictEqual(get('dsh').verify({ home, env }).installed, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH: replaces a mount that points at the wrong place, and keeps the rest of the patch', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remount-test-'));
  try {
    const { env, entry } = fakeDsh(home);
    const patch = path.join(home, '.dsh', 'cordis.patch.yml');
    fs.mkdirSync(path.dirname(patch), { recursive: true });
    fs.writeFileSync(patch, "- id: mine\n  config: {}\n\n# Runs the Total Recall gate in every profile.\n- insert:\n    - id: hooks-claude-code\n      name: '@deepseek-ai/dsh-hooks-claude-code'\n      config:\n        configPath: /old/hooks.json\n");
    get('dsh').install({ home, env });
    const text = fs.readFileSync(patch, 'utf8');
    assert.ok(text.startsWith('- id: mine'));
    assert.strictEqual(text.match(/hooks-claude-code$/gm)?.length, 1);
    assert.ok(text.includes(`name: '${entry}'`));
    assert.ok(!text.includes('/old/hooks.json'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH: reports the missing hook bridge, but the hooks.json gate still counts as installed', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-nobridge-test-'));
  try {
    const res = get('dsh').install({ home, env: { PATH: '' } });
    assert.match(res.unsupported, /bridge package was not found/);
    // DSH reads hooks.json itself, so the PreToolUse and PostToolUse entries are the gate and it
    // enforces. The cordis bridge is only the fallback mount for a DSH that cannot do that, and
    // requiring it here reported installed:false on a machine where the gate denies calls (PSM-052).
    assert.strictEqual(get('dsh').verify({ home, env: { PATH: '' } }).installed, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH: a warning raised before a tool arrives after it, once', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-note-test-'));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = home;
  try {
    const dsh = get('dsh');
    const call = { tool_name: 'bash', tool_input: { command: 'git status' }, tool_use_id: 'call_1' };
    const before = await dsh.run({ stdin: { ...call, hook_event_name: 'PreToolUse' }, decideWith: () => ({ decision: 'allow', warning: 'note text' }) });
    assert.strictEqual(before.exitCode, 0);
    assert.strictEqual(before.stdout, '');
    const never = () => assert.fail('a PostToolUse call must not be a new gate decision');
    const after = await dsh.run({ stdin: { ...call, hook_event_name: 'PostToolUse' }, decideWith: never });
    assert.strictEqual(JSON.parse(after.stdout).hookSpecificOutput.additionalContext, 'note text');
    assert.strictEqual(JSON.parse(after.stdout).hookSpecificOutput.hookEventName, 'PostToolUse');
    assert.strictEqual((await dsh.run({ stdin: { ...call, hook_event_name: 'PostToolUse' }, decideWith: never })).stdout, '');
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH: install writes the prompt reminder and session reset hooks, and remove drops them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lifecycle-test-'));
  try {
    const { env } = fakeDsh(home);
    const dsh = get('dsh');
    const first = dsh.install({ home, env });
    assert.ok(first.added.includes('managed UserPromptSubmit lifecycle hook'));
    assert.ok(first.added.includes('managed SessionStart lifecycle hook'));
    const hooks = JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'hooks', 'hooks.json'), 'utf8')).hooks;
    assert.strictEqual(hooks.UserPromptSubmit[0].hooks[0].command, 'total-recall preflight remind --harness dsh --json');
    assert.strictEqual(hooks.SessionStart[0].matcher, 'compact|clear');
    assert.strictEqual(hooks.SessionStart[0].hooks[0].command, 'total-recall preflight session-start --harness dsh');
    assert.strictEqual(dsh.verify({ home, env }).installed, true);
    const again = dsh.install({ home, env });
    assert.deepStrictEqual(again.added, [], 'install is idempotent');
    const removed = dsh.install({ home, env, remove: true });
    assert.ok(removed.removed.includes('managed UserPromptSubmit lifecycle hook'));
    const after = JSON.parse(fs.readFileSync(path.join(home, '.dsh', 'hooks', 'hooks.json'), 'utf8')).hooks;
    assert.strictEqual(after.UserPromptSubmit, undefined);
    assert.strictEqual(after.SessionStart, undefined);
    assert.strictEqual(dsh.verify({ home, env }).installed, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH: every tool it offers has the right class, so a skill read and a subagent are never treated as work', () => {
  const dsh = get('dsh');
  const classOf = (tool_name, tool_input = {}) => dsh.parse({ hook_event_name: 'PreToolUse', tool_name, tool_input }).tool;
  const expected = {
    bash: 'shell', edit: 'write', write: 'write', read: 'read', read_image: 'read', glob: 'read', grep: 'read',
    web_fetch: 'web', web_search: 'web', subagent: 'agent', subagent_fork: 'agent', send_message: 'agent', list_agents: 'agent',
    interrupt_agent: 'agent', workflow: 'agent', ask_user_question: 'meta', create_goal: 'meta', get_goal: 'meta', update_goal: 'meta',
    todo_write: 'meta', exit_plan_mode: 'meta', skill: 'meta', working_directory: 'meta', job_list: 'meta', job_output: 'meta',
  };
  for (const [name, cls] of Object.entries(expected)) assert.strictEqual(classOf(name), cls, name);
  assert.strictEqual(classOf('job_kill'), 'other', 'stopping a job is work');
  assert.strictEqual(dsh.parse({ tool_name: 'read', tool_input: { file_path: '/r/.agent/skills/total-recall/SKILL.md' } }).path, '/r/.agent/skills/total-recall/SKILL.md');
});

test('DSH: a note that cannot be held does not affect the call', async () => {
  const dsh = get('dsh');
  const saved = process.env.TMPDIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-unwritable-'));
  fs.chmodSync(dir, 0o500);
  process.env.TMPDIR = dir;
  try {
    const out = await dsh.run({ stdin: { hook_event_name: 'PreToolUse', tool_name: 'bash', tool_input: { command: 'git status' }, tool_use_id: 'call_2' }, decideWith: () => ({ decision: 'allow', warning: 'note' }) });
    assert.strictEqual(out.exitCode, 0);
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
    fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('each harness classes its documented tools, so reads and subagents are never treated as work', () => {
  const expected = {
    claude: { Bash: 'shell', Read: 'read', Grep: 'read', Edit: 'write', WebSearch: 'web', Agent: 'agent', Task: 'agent', TodoWrite: 'meta', mcp__x__y: 'mcp', mcp__ccd_session__start_session: 'agent' },
    codex: { Bash: 'shell', exec_command: 'shell', apply_patch: 'write', view_image: 'read', spawn_agent: 'agent', Agent: 'agent', collaborationsend_message: 'agent', webrun: 'web', clockcurr_time: 'meta', mcp__fs__read: 'mcp', update_plan: 'meta', send_message_to_user_async: 'meta' },
    cursor: { Shell: 'shell', Read: 'read', Grep: 'read', Write: 'write', Delete: 'write', Task: 'agent', 'MCP:thing': 'mcp' },
    devin: { exec: 'shell', read: 'read', grep: 'read', glob: 'read', get_output: 'read', edit: 'write', apply_patch: 'write', webfetch: 'web', run_subagent: 'agent', read_subagent: 'agent', todo_write: 'meta', skill: 'meta', mcp__github__create_issue: 'mcp', kill_shell: 'other' },
    hermes: { terminal: 'shell', read_file: 'read', search_files: 'read', write_file: 'write', patch: 'write', web_search: 'web', delegate_task: 'agent', clarify: 'meta', execute_code: 'other', skills_list: 'read', skill_view: 'read', skill_manage: 'write' },
    pi: { bash: 'shell', read: 'read', grep: 'read', find: 'read', ls: 'read', edit: 'write', write: 'write' },
    agy: { run_command: 'shell', view_file: 'read', read_file: 'read', list_resources: 'read', read_resource: 'read', write_file: 'write', edit_file: 'write', search_web: 'web', update_focus: 'ui', update_steps: 'ui', invoke_subagent: 'agent', swarm: 'agent', run_workflow: 'agent', ask_question: 'meta', list_plugin_accounts: 'meta', search_marketplace: 'meta', call_mcp_tool: 'mcp' },
  };
  const payloadFor = (id, name) => {
    if (id === 'agy') return { toolCall: { name, args: {} } };
    if (id === 'pi') return { toolName: name, input: {} };
    return { hook_event_name: 'PreToolUse', tool_name: name, tool_input: {} };
  };
  for (const [id, tools] of Object.entries(expected)) {
    for (const [name, cls] of Object.entries(tools)) {
      assert.strictEqual(get(id).parse(payloadFor(id, name)).tool, cls, `${id} ${name}`);
    }
  }
});

test('a harness read reaches the gate with its path, so a skill read can pass before acknowledging', () => {
  const skill = '/r/.agent/skills/total-recall/SKILL.md';
  assert.strictEqual(get('devin').parse({ tool_name: 'read', tool_input: { file_path: skill } }).path, skill);
  assert.strictEqual(get('cursor').parse({ tool_name: 'Read', tool_input: { file_path: skill } }).path, skill);
  assert.strictEqual(get('pi').parse({ toolName: 'read', input: { path: skill } }).path, skill);
  assert.strictEqual(get('hermes').parse({ tool_name: 'read_file', tool_input: { path: skill } }).path, skill);
});


test('claude install resets the delivered capsule on compaction and clear, and leaves other SessionStart hooks alone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-claude-session-start-'));
  try {
    const settings = path.join(home, '.claude', 'settings.json');
    const own = { hooks: [{ type: 'command', command: 'echo mine' }] };
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [own] } }));
    assert.ok(install('claude', { home }).added.includes('managed SessionStart capsule reset'));
    assert.ok(!install('claude', { home }).added.includes('managed SessionStart capsule reset'), 'install must be safe to repeat');
    const { SessionStart } = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks;
    assert.deepStrictEqual(SessionStart[0], own);
    assert.strictEqual(SessionStart.length, 2);
    assert.strictEqual(SessionStart[1].matcher, 'compact|clear');
    assert.strictEqual(SessionStart[1].hooks[0].command, 'total-recall preflight session-start');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('hermes gate is removed after another tool re-serialized config.yaml', async () => {
  const { withoutGate } = await import('../src/gate-adapters/hermes.mjs');
  const reformatted = [
    'model: x',
    'hooks:',
    '  pre_tool_call:',
    '    - matcher: .*',
    '      command: "PATH=/usr/bin total-recall preflight gate --harness hermes"',
    '      timeout: 10',
    '      fail_closed: true',
    '    - command: /x/gate.py',
    '  post_llm_call:',
    '    - command: total-recall lessons tick --harness hermes --global',
    '      timeout: 10',
    'hooks_auto_accept: true',
    '',
  ].join('\n');
  const out = withoutGate(reformatted);
  assert.ok(!out.includes('preflight gate --harness hermes'));
  assert.ok(out.includes('    - command: /x/gate.py') && out.includes('post_llm_call') && out.includes('hooks_auto_accept: true'));
  const flow = 'hooks:\n  pre_tool_call:\n  - {matcher: .*, command: total-recall preflight gate --harness hermes, timeout: 10}\n  - command: /x/other\n';
  assert.equal(withoutGate(flow), 'hooks:\n  pre_tool_call:\n  - command: /x/other\n');
});

test('Codex installs new-prompt and compaction hooks without replacing user hooks', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-codex-lifecycle-'));
  try {
    const settings = path.join(home, '.codex', 'hooks.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    const original = { matcher: 'startup|resume', hooks: [{ type: 'command', command: 'user-hook' }] };
    fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [original] } }));
    const first = install('codex', { home });
    assert.ok(first.added.includes('managed UserPromptSubmit lifecycle hook'));
    assert.ok(first.added.includes('managed SessionStart lifecycle hook'));
    const { hooks } = JSON.parse(fs.readFileSync(settings, 'utf8'));
    assert.deepStrictEqual(hooks.SessionStart[0], original);
    assert.equal(hooks.SessionStart[1].matcher, 'compact|clear');
    assert.equal(hooks.SessionStart[1].hooks[0].command, 'total-recall preflight session-start --harness codex');
    assert.equal(hooks.UserPromptSubmit[0].hooks[0].command, 'total-recall preflight remind --harness codex');
    assert.deepStrictEqual(install('codex', { home }).added, []);
    const another = { type: 'command', command: 'another-user-hook' };
    hooks.SessionStart[1].hooks.push(another);
    fs.writeFileSync(settings, JSON.stringify({ hooks }));
    const removal = install('codex', { home, remove: true });
    assert.ok(removal.removed.includes('managed SessionStart lifecycle hook'));
    const after = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks;
    assert.deepStrictEqual(after.UserPromptSubmit, []);
    assert.deepStrictEqual(after.SessionStart, [original, { matcher: 'compact|clear', hooks: [another] }]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
