import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { updateHarnesses, HARNESS_UPDATERS } from '../src/harness-updates.mjs';
import { getActiveAdapters, inspectAgents } from '../src/worker.mjs';

/** A harness command that reports the version in its state file, and bumps it on `update`. */
function fakeHarness(dir, name, { version = '1.0.0', next = '1.1.0', body = '' } = {}) {
  fs.writeFileSync(path.join(dir, `${name}.version`), version);
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh
here=$(dirname "$0")
echo "$*" >> "$here/${name}.calls"
case "$1" in
  --version) echo "${name} $(cat "$here/${name}.version")" ;;
  update) ${body || `echo ${next} > "$here/${name}.version"`} ;;
esac
`, { mode: 0o755 });
}
const calls = (dir, name) => fs.readFileSync(path.join(dir, `${name}.calls`), 'utf8').trim().split('\n');

test('each installed harness is updated with its own command, and the gate goes back after a change', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-'));
  try {
    fakeHarness(dir, 'codex');
    fakeHarness(dir, 'claude', { next: '1.0.0' });
    fakeHarness(dir, 'grok', { body: 'echo "network unreachable" >&2; exit 7' });
    const gated = [];
    const result = await updateHarnesses({ env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir }, find: (name) => (fs.existsSync(path.join(dir, name)) ? path.join(dir, name) : null), gates: async (id) => { gated.push(id); } });
    const row = (id) => result.rows.find((entry) => entry.harness === id);
    assert.deepStrictEqual(row('codex'), { harness: 'codex', before: 'codex 1.0.0', after: 'codex 1.1.0', status: 'updated', gate: 'reinstalled' });
    assert.deepStrictEqual(calls(dir, 'codex'), ['--version', 'update', '--version']);
    assert.strictEqual(row('claude').status, 'current', 'a run that changes nothing is current, not updated');
    assert.strictEqual(row('grok').status, 'failed');
    assert.match(row('grok').detail, /network unreachable/);
    assert.deepStrictEqual(gated, ['codex'], 'only a harness that changed has its gate put back');
    for (const id of ['agy', 'cursor', 'hermes', 'pi', 'cline', 'openclaw', 'dsh']) assert.strictEqual(row(id).status, 'not-present');
    assert.strictEqual(result.ok, false, 'one failure is a failed run, and the others still ran');
    assert.strictEqual(result.rows.length, Object.keys(HARNESS_UPDATERS).length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Hermes is asked first and left alone when no release is waiting, because its update restarts the gateway', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-hermes-'));
  try {
    const find = (name) => (fs.existsSync(path.join(dir, name)) ? path.join(dir, name) : null);
    const hermes = (checkOutput) => fakeHarness(dir, 'hermes', { body: `if [ "$2" = "--check" ]; then printf '%s\\n' ${checkOutput}; else echo 2.0.0 > "$here/hermes.version"; fi` });
    // The wording Hermes prints, from hermes_cli/update_cmd_check.py.
    hermes(`'→ Update channel: stable' '✓ Up to date with the latest release (stable v1.0.0).'`);
    let result = await updateHarnesses({ only: 'hermes', env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir }, find, gates: async () => {} });
    assert.deepStrictEqual(result, { ok: true, rows: [{ harness: 'hermes', before: 'hermes 1.0.0', status: 'current' }] });
    assert.deepStrictEqual(calls(dir, 'hermes'), ['--version', 'update --check'], 'no update run, so no gateway restart');

    fs.rmSync(path.join(dir, 'hermes.calls'));
    hermes(`'→ Selected release available: stable v2.0.0' '  Run \`hermes update\` to install it.'`);
    result = await updateHarnesses({ only: 'hermes', dryRun: true, env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir }, find });
    assert.strictEqual(result.rows[0].status, 'would-update');
    assert.strictEqual(result.rows[0].pending, '→ Selected release available: stable v2.0.0');
    assert.deepStrictEqual(calls(dir, 'hermes'), ['--version', 'update --check'], 'a dry run changes nothing');

    result = await updateHarnesses({ only: 'hermes', env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir }, find, gates: async () => { throw new Error('config.yaml sets hooks: on one line'); } });
    assert.strictEqual(result.rows[0].after, 'hermes 2.0.0');
    assert.strictEqual(result.rows[0].status, 'failed', 'an update that leaves the gate out is not a success');
    assert.match(result.rows[0].gate, /not reinstalled: config\.yaml/);
    assert.ok(calls(dir, 'hermes').includes('update --yes'), 'it never waits at a prompt');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a harness with no update command of its own is refused by name, and a spent budget is reported', async () => {
  const refused = await updateHarnesses({ only: 'unknown-harness' });
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.rows[0].status, 'unsupported');
  let clock = 0;
  const run = async () => { clock += 5 * 60_000; return { exitCode: 0, stdout: 'x 1.0.0', stderr: '' }; };
  const late = await updateHarnesses({ find: () => '/bin/true', run, now: () => clock, gates: async () => {}, processes: async () => [] });
  assert.ok(late.rows.some((row) => row.status === 'not-run'));
  assert.strictEqual(late.ok, false);
});

test('a timed-out installer leaves time to check the harness after it', async () => {
  let clock = 0;
  const commands = [];
  const run = async (binary, args, { timeoutMs }) => {
    commands.push([binary, ...args]);
    if (binary === '/fixture/cursor-agent' && args[0] === 'update') {
      clock += timeoutMs;
      return { exitCode: null, reason: 'timeout', stdout: '', stderr: '' };
    }
    return { exitCode: 0, stdout: 'tool 1.0.0', stderr: '' };
  };
  const result = await updateHarnesses({
    now: () => clock, run, processes: async () => [],
    find: name => ['cursor-agent', 'openclaw'].includes(name) ? `/fixture/${name}` : null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.rows.find(row => row.harness === 'cursor').status, 'failed');
  assert.equal(result.rows.find(row => row.harness === 'openclaw').status, 'current');
  assert.ok(commands.some(([binary, command]) => binary === '/fixture/openclaw' && command === 'update'));
  assert.ok(clock < 120_000);
});

test('a successful install with missing version output fails verification', async () => {
  let probes = 0;
  const result = await updateHarnesses({
    only: 'codex', find: () => '/fixture/codex',
    run: async (_binary, args) => ({
      exitCode: 0, stdout: args[0] === '--version' && ++probes === 1 ? 'codex 1.0.0' : '', stderr: '',
    }),
  });
  assert.deepEqual(result, {
    ok: false, rows: [{ harness: 'codex', before: 'codex 1.0.0', status: 'failed', detail: 'Could not verify the installed harness version (no version in output).' }],
  });
});

test('inventory and maintenance retry the same Antigravity version probe', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-agy-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fakeHarness(home, 'agy');
  const binary = path.join(home, 'agy');
  const env = { HOME: home, PATH: home, GOOGLE_API_KEY: 'must not reach the probe' };
  const probeInputs = [];
  const run = async (file, args, options) => {
    probeInputs.push({ file, args, cwd: options.cwd, env: options.env });
    if (options.timeoutMs === 6_000) return { exitCode: null, reason: 'timeout' };
    return { exitCode: 0, stdout: 'startup notice\n', stderr: '1.5.23\n' };
  };
  const inventory = (await inspectAgents({ ids: ['agy'], env, probe: run })).agents[0];
  const updater = (await updateHarnesses({ only: 'agy', env, dryRun: true, run })).rows[0];
  assert.strictEqual(inventory.version, '1.5.23');
  assert.deepStrictEqual(updater, { harness: 'agy', before: '1.5.23', status: 'would-run' });
  assert.strictEqual(probeInputs.length, 4);
  assert.ok(probeInputs.every(input => input.file === binary && input.cwd === home && !input.env.GOOGLE_API_KEY));
  assert.deepStrictEqual(probeInputs.slice(0, 2), probeInputs.slice(2));
});

test('every built-in adapter has a local maintenance outcome, including external owners', async () => {
  assert.deepStrictEqual(new Set(Object.keys(HARNESS_UPDATERS)), new Set(getActiveAdapters().map(adapter => adapter.id)));
  const probes = [];
  const result = await updateHarnesses({
    dryRun: true, find: name => ['muse', 'ollama'].includes(name) ? `/owner/${name}` : null,
    run: async (binary, args, { env }) => {
      if (binary.endsWith('/muse')) assert.strictEqual(env.MUSE_NO_AUTO_UPDATE, '1');
      probes.push(args);
      return { exitCode: 0, stdout: 'v1.0.0' };
    },
  });
  assert.deepStrictEqual(probes, [['--version'], ['--version']]);
  assert.deepStrictEqual(result.rows.filter(row => row.status !== 'not-present').map(row => [row.harness, row.status]),
    [['muse', 'managed'], ['ollama', 'managed']]);
});

test('uv verifies the install owner and CLI version and leaves active tools alone', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-uv-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const toolRoot = path.join(home, 'uv-tools');
  const packageDir = path.join(toolRoot, 'openhands');
  const binary = path.join(packageDir, 'bin', 'openhands');
  fs.mkdirSync(path.dirname(binary), { recursive: true });
  fs.writeFileSync(binary, '', { mode: 0o755 });
  fs.writeFileSync(path.join(packageDir, 'uv-receipt.toml'), '[tool]\n');
  const uv = path.join(home, 'uv');
  const commands = [];
  let version = '1.16.0', reportedRoot = toolRoot;
  const options = {
    only: 'openhands', env: { HOME: home, UV_TOOL_DIR: toolRoot }, find: id => id === 'uv' ? uv : binary,
    run: async (file, args, { env }) => {
      commands.push([file, ...args]);
      if (file === uv) {
        assert.strictEqual(env.UV_TOOL_DIR, toolRoot);
        assert.strictEqual(env.LITELLM_OFFLINE_MODE, undefined);
      }
      if (file === binary) assert.strictEqual(env.LITELLM_OFFLINE_MODE, 'true');
      if (args[1] === 'upgrade') version = '1.17.0';
      return { exitCode: 0, stdout: args[1] === 'dir' ? reportedRoot : `OpenHands SDK v9.0.0\nOpenHands CLI ${version}` };
    },
  };
  const busy = (await updateHarnesses({ ...options, processes: async () => ['openhands-acp --stdio'] })).rows[0];
  assert.strictEqual(busy.status, 'busy');
  assert.strictEqual(busy.before, 'OpenHands CLI 1.16.0');
  assert.ok(!commands.some(command => command.includes('upgrade')));
  const updated = (await updateHarnesses({ ...options, processes: async () => [] })).rows[0];
  assert.deepStrictEqual(commands.find(command => command.includes('upgrade')), [uv, 'tool', 'upgrade', 'openhands']);
  assert.deepStrictEqual(updated, { harness: 'openhands', before: 'OpenHands CLI 1.16.0', after: 'OpenHands CLI 1.17.0', status: 'updated' });
  commands.length = 0;
  reportedRoot = home;
  assert.strictEqual((await updateHarnesses({ ...options, processes: async () => [] })).rows[0].status, 'failed');
  assert.ok(!commands.some(command => command.includes('upgrade')));
});

test('the command line runs the updater and reports a dry run as JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-cli-'));
  try {
    fakeHarness(dir, 'codex');
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', "import run from './cli.mjs'; await run(['node', 'total-recall', 'meta-harness', 'maintenance', '--harnesses', '--dry-run', '--agent', 'codex', '--json']);"],
      { encoding: 'utf8', env: { ...process.env, PATH: `${dir}${path.delimiter}/usr/bin${path.delimiter}/bin`, HOME: dir } });
    const report = JSON.parse(out.stdout.slice(out.stdout.indexOf('{')));
    assert.deepStrictEqual(report.rows, [{ harness: 'codex', before: 'codex 1.0.0', status: 'would-run' }]);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'codex.version'), 'utf8'), '1.0.0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a harness whose update rewrites loaded files waits while a copy is running, and a pinned runtime is left to its installer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-busy-'));
  try {
    const find = (name) => (fs.existsSync(path.join(dir, name)) ? path.join(dir, name) : null);
    const env = { PATH: `${dir}:/usr/bin:/bin`, HOME: dir };
    fakeHarness(dir, 'cline');
    const busy = await updateHarnesses({ only: 'cline', env, find, gates: async () => {}, processes: async () => [`node ${path.join(dir, 'cline')} --task x`] });
    assert.strictEqual(busy.rows[0].status, 'busy');
    assert.strictEqual(busy.ok, true, 'waiting for an idle moment is not a failure');
    assert.deepStrictEqual(calls(dir, 'cline'), ['--version'], 'no update was run');
    const idle = await updateHarnesses({ only: 'cline', env, find, gates: async () => {}, processes: async () => ['node /elsewhere/cline-server.js', 'vim cline'] });
    assert.strictEqual(idle.rows[0].status, 'updated');

    // The real process list is read when none is injected: this test's own stand-in is not running.
    fakeHarness(dir, 'pi');
    // pi prints its version on stderr, and it still has to be read.
    fs.writeFileSync(path.join(dir, 'pi'), fs.readFileSync(path.join(dir, 'pi'), 'utf8').replace('echo "pi $(cat "$here/pi.version")"', 'echo "pi $(cat "$here/pi.version")" >&2'));
    const piRow = (await updateHarnesses({ only: 'pi', env, find, gates: async () => {} })).rows[0];
    assert.strictEqual(piRow.status, 'updated');
    assert.strictEqual(piRow.before, 'pi 1.0.0');
    assert.ok(calls(dir, 'pi').includes('update --self'), 'pi alone, not the extensions someone installed');

    const pinned = path.join(dir, 'tr-harness-runtimes');
    fs.mkdirSync(pinned);
    fakeHarness(pinned, 'openclaw');
    const managed = await updateHarnesses({ only: 'openclaw', env, find: () => path.join(pinned, 'openclaw'), processes: async () => [] });
    assert.strictEqual(managed.rows[0].status, 'managed');
    assert.ok(!fs.existsSync(path.join(pinned, 'openclaw.calls')), 'it was not even asked its version');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DSH moves with npm in the prefix it is installed in, forward only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-updates-npm-'));
  try {
    const pkg = path.join(dir, 'prefix', 'lib', 'node_modules', '@deepseek-ai', 'dsh');
    fs.mkdirSync(path.join(pkg, 'lib'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'bin'));
    const state = path.join(dir, 'installed');
    fs.writeFileSync(state, '0.2.0-rc.2');
    fs.writeFileSync(path.join(pkg, 'lib', 'bin.js'), `#!/bin/sh\ncat "${state}"\n`, { mode: 0o755 });
    fs.symlinkSync(path.join(pkg, 'lib', 'bin.js'), path.join(dir, 'bin', 'dsh'));
    const npm = (latest) => fs.writeFileSync(path.join(dir, 'bin', 'npm'), `#!/bin/sh
echo "$*" >> "${dir}/npm.calls"
if [ "$1" = view ]; then echo ${latest}; else printf %s "${latest}" > "${state}"; fi
`, { mode: 0o755 });
    const env = { PATH: `${path.join(dir, 'bin')}:/usr/bin:/bin`, HOME: dir };
    const find = (name) => (fs.existsSync(path.join(dir, 'bin', name)) ? path.join(dir, 'bin', name) : null);
    const go = (extra = {}) => updateHarnesses({ only: 'dsh', env, find, gates: async () => {}, processes: async () => [], ...extra });

    npm('0.2.0-rc.1');
    assert.strictEqual((await go()).rows[0].status, 'current', 'a latest tag behind the installed pre-release never downgrades it');
    npm('0.2.2-rc.1');
    assert.deepStrictEqual((await go({ dryRun: true })).rows[0], { harness: 'dsh', before: '0.2.0-rc.2', pending: '0.2.2-rc.1', status: 'would-update' });
    const busy = await go({ processes: async () => [`node ${fs.realpathSync(pkg)}/lib/server.js`] });
    assert.strictEqual(busy.rows[0].status, 'busy', 'a process running from inside the package counts');
    const done = await go();
    assert.deepStrictEqual(done.rows[0], { harness: 'dsh', before: '0.2.0-rc.2', pending: '0.2.2-rc.1', after: '0.2.2-rc.1', status: 'updated', gate: 'reinstalled' });
    const installs = fs.readFileSync(path.join(dir, 'npm.calls'), 'utf8').split('\n').filter((line) => line.startsWith('install'));
    assert.deepStrictEqual(installs, [`install -g --prefix ${fs.realpathSync(path.join(dir, 'prefix'))} @deepseek-ai/dsh@0.2.2-rc.1`]);

    // Installed some other way: npm is not pointed at it.
    fs.rmSync(path.join(dir, 'bin', 'dsh'));
    fs.writeFileSync(path.join(dir, 'bin', 'dsh'), '#!/bin/sh\necho 0.1.0\n', { mode: 0o755 });
    assert.strictEqual((await go()).rows[0].status, 'unsupported');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('versions order with pre-releases before their release', async () => {
  const { compareVersions } = await import('../src/harness-updates.mjs');
  assert.strictEqual(compareVersions('0.2.0-rc.2', '0.2.2-rc.1'), -1);
  assert.strictEqual(compareVersions('0.2.2-rc.3', '0.2.2-rc.1'), 1);
  assert.strictEqual(compareVersions('0.2.2-rc.10', '0.2.2-rc.9'), 1);
  assert.strictEqual(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.strictEqual(compareVersions('dsh 1.2.3', '1.2.3'), 0);
  assert.strictEqual(compareVersions('unknown', '1.2.3'), null);
});

test('a version line that only gains a label is the same build, and a new commit is a new one', async () => {
  const { buildOf } = await import('../src/harness-updates.mjs');
  assert.strictEqual(buildOf('grok 1.0.77 (50ca579fa996)'), buildOf('grok 1.0.77 (50ca579fa996) [stable]'));
  assert.notStrictEqual(buildOf('Hermes Agent vgit.cc6b1f2 (2026.9.24) · stable · local cc6b1f299bd3'), buildOf('Hermes Agent vgit.3b42157 (2026.9.24) · stable · local 3b4215785882'));
  assert.notStrictEqual(buildOf('0.2.0-rc.2'), buildOf('0.2.2-rc.1'));
  assert.notStrictEqual(buildOf('nightly'), buildOf('weekly'), 'with no number to read, the line itself is compared');
});
