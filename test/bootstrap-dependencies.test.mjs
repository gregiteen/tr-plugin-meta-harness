import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { totalRecallBootstrap } from '../src/worker.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-bootstrap-deps-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'total-recall'), '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  return { root, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: root } };
}

const reply = value => ({ exitCode: 0, stdout: JSON.stringify(value) });

test('bootstrap reuses capsule commands without a second help inventory', async t => {
  const { root, env } = fixture(t);
  const context = 'rules\n### Recommended task commands (lexical)\n- total-recall lessons status';
  const commands = [];
  const prompt = await totalRecallBootstrap({ agent: 'codex', cwd: root, prompt: 'check queue' }, {
    env, probe: async (_binary, args) => {
      commands.push(args[0]);
      if (args[0] === 'context') return reply({ ready: true, context });
      if (args[0] === 'preflight') return reply({ ok: true, receipt: 'ack' });
      return reply({ ok: true, directory: root });
    },
  });
  assert.equal(commands.includes('help'), false);
  assert.equal(prompt.split('total-recall lessons status').length, 2);
});

test('bootstrap awaits readiness in both context and execution checkouts before docs and task handoff', async t => {
  const { root, env } = fixture(t);
  const cwd = path.join(root, 'execution'), contextCwd = path.join(root, 'context');
  const events = [];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let entered;
  const reached = new Promise(resolve => { entered = resolve; });
  const boot = totalRecallBootstrap({ agent: 'codex', cwd, contextCwd, prompt: 'fixture task', permissions: { write: true } }, {
    env, probe: async (_binary, args, options) => {
      events.push([args[0], options.cwd]);
      if (args[0] === 'context') return reply({ ready: true, context: 'fixture rules' });
      if (args[0] === 'preflight') {
        assert.deepEqual(args.slice(0, 2), ['preflight', 'ack']);
        assert.equal(args[args.indexOf('--action') + 1], 'read,edit,test');
        if (options.cwd === cwd) { entered(); await held; }
        return reply({ ok: true, receipt: path.join(options.cwd, 'receipt.json') });
      }
      if (args[0] === 'meta-harness') return reply({ ok: true, directory: root });
      return reply({ matches: [] });
    },
  });
  let returned = false;
  boot.then(() => { returned = true; });
  await reached;
  assert.equal(returned, false);
  assert.deepEqual(events, [['context', contextCwd], ['preflight', contextCwd], ['preflight', cwd]]);
  release();
  assert.match(await boot, /fixture task/);
  assert.deepEqual(events.slice(3), [['meta-harness', contextCwd], ['help', contextCwd]]);
});

test('dependency readiness failure in either checkout refuses docs, help and task handoff', async t => {
  for (const failedAt of ['context', 'execution']) {
    const { root, env } = fixture(t);
    const cwd = path.join(root, 'execution'), contextCwd = path.join(root, 'context');
    const events = [];
    await assert.rejects(totalRecallBootstrap({ agent: 'codex', cwd, contextCwd, prompt: 'fixture task', permissions: { write: true } }, {
      env, probe: async (_binary, args, options) => {
        events.push(args[0]);
        if (args[0] === 'context') return reply({ ready: true, context: 'fixture rules' });
        assert.equal(args[0], 'preflight', 'no downstream operation may follow failed readiness');
        if (options.cwd === path.join(root, failedAt)) return { exitCode: 1, stdout: JSON.stringify({ ok: false, problems: ['dependencies: fixture install failed'] }) };
        return reply({ ok: true, receipt: path.join(root, 'receipt.json') });
      },
    }), /dispatch was refused.*dependencies: fixture install failed/);
    assert.deepEqual(events, failedAt === 'context' ? ['context', 'preflight'] : ['context', 'preflight', 'preflight']);
  }
});

test('existing real core preflight restores a missing disposable npm tree, runs installed code and preserves authored files', async t => {
  const { root, env } = fixture(t);
  const host = process.env.TR_PACKAGE_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.resolve('total-recall-brain/src/core/ensure-dependencies.mjs'))), '../..');
  const cli = path.join(host, 'bin/total-recall.mjs');
  assert.equal(JSON.parse(fs.readFileSync(path.join(host, 'package.json'))).name, 'total-recall-brain');
  const repo = path.join(root, 'repo');
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), typeof value === 'string' ? value : JSON.stringify(value));
  };
  for (const skill of ['total-recall', 'ssss']) write(`.agent/skills/${skill}/SKILL.md`, '# Disposable fixture skill\n');
  // Real Core preflight verifies the enabled global brain; this is an empty, isolated fixture.
  fs.mkdirSync(path.join(repo, '.agent', 'skills', 'total-recall', 'memory-vault'), { recursive: true });
  write('dep/package.json', { name: 'bootstrap-dep', version: '1.0.0', main: 'index.cjs' });
  write('dep/index.cjs', 'module.exports = 42;\n');
  write('authored.txt', 'keep authored file\n');
  const childEnv = { ...env, AGENT_DIR: path.join(repo, '.agent'), TR_PACKAGE_ROOT: host,
    npm_config_cache: path.join(root, 'cache'), npm_config_audit: 'false', npm_config_fund: 'false' };
  const npm = (args, cwd = repo) => {
    const result = spawnSync('npm', args, { cwd, env: childEnv, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  };
  // Core now supports verified workspace links, not arbitrary file: tarballs in automatic staging.
  write('package.json', { name: 'bootstrap-fixture', version: '1.0.0', workspaces: ['dep'], dependencies: { 'bootstrap-dep': '1.0.0' } });
  npm(['install', '--package-lock-only']);
  assert.equal(fs.existsSync(path.join(repo, 'node_modules')), false);
  const lock = fs.readFileSync(path.join(repo, 'package-lock.json'));
  const events = [], readiness = [];
  const probe = async (_binary, args) => {
    events.push(args[0]);
    if (args[0] === 'context') return reply({ ready: true, context: 'fixture task rules' });
    if (args[0] === 'preflight') {
      // Real CLI, real shared readiness function, real npm; only task context/docs are isolated responses.
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: repo, env: childEnv, encoding: 'utf8', timeout: 60000 });
      assert.equal(result.error, undefined);
      const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
      readiness.push(report);
      return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    }
    if (args[0] === 'meta-harness') return reply({ ok: true, directory: root });
    return reply({ matches: [] });
  };
  const request = { agent: 'codex', cwd: repo, prompt: 'dependency recovery fixture', permissions: { write: true } };
  assert.match(await totalRecallBootstrap(request, { probe, env }), /dependency recovery fixture/);
  assert.equal(readiness[0].ok, true);
  assert.equal(readiness[0].dependencies.status, 'installed');
  assert.equal(readiness[0].dependencies.trigger, 'missing');
  assert.deepEqual(events, ['context', 'preflight', 'meta-harness', 'help']);
  const installed = spawnSync(process.execPath, ['-e', "if(require('bootstrap-dep')!==42) process.exit(1)"], { cwd: repo, env: childEnv, encoding: 'utf8' });
  assert.equal(installed.status, 0, installed.stderr);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'package-lock.json')), lock);
  assert.equal(fs.readFileSync(path.join(repo, 'authored.txt'), 'utf8'), 'keep authored file\n');

  // An actual install failure is refused through the same bootstrap path.
  write('package-lock.json', '{ invalid fixture lock');
  events.length = 0;
  await assert.rejects(totalRecallBootstrap(request, { probe, env }), /dispatch was refused.*dependencies:/);
  assert.equal(readiness[1].dependencies.status, 'failed');
  assert.deepEqual(events, ['context', 'preflight']);
  assert.equal(fs.readFileSync(path.join(repo, 'package-lock.json'), 'utf8'), '{ invalid fixture lock');
  assert.equal(fs.readFileSync(path.join(repo, 'authored.txt'), 'utf8'), 'keep authored file\n');
});
