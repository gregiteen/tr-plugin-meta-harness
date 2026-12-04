import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { hostModule, quoteArgument } from '../src/executor.mjs';
import { readManagedJobCount } from '../src/capacity.mjs';

const checkout = fileURLToPath(new URL('../', import.meta.url));
const command = promisify(execFile);

function runNode(program, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', program], {
      env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '', errors = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { errors += data; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, output, errors }));
  });
}

test('simultaneous processes in different brain scopes share the node reservation limit', { timeout: 20_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-admission-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const lock = path.join(directory, 'winner');
  const workers = Array.from({ length: 4 }, (_, index) => runNode(`
    import { reserveCapacity } from ${JSON.stringify(new URL('../src/capacity.mjs', import.meta.url).href)};
    import { existsSync, writeFileSync } from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    import path from 'node:path';
    const hold = await reserveCapacity('fixture-${index}');
    if (hold.release) {
      writeFileSync(${JSON.stringify(lock)}, String(process.pid), { flag: 'wx' });
      while (!existsSync(path.join(${JSON.stringify(directory)}, 'release'))) await delay(20);
      await hold.release();
    } else writeFileSync(path.join(${JSON.stringify(directory)}, 'held-${index}'), hold.capacity.reasons.join(','));
    console.log(hold.capacity.verdict);
  `, { TR_PLUGIN_ID: 'meta-harness', TR_PLUGIN_CONFIG: JSON.stringify({ maxManagedJobs: 1 }),
    TR_SECRETS_BRAIN: path.join(directory, `brain-${index}`) }));
  try {
    for (let tries = 0; tries < 300 && fs.readdirSync(directory).length < 4; tries++) await delay(30);
    assert.equal(fs.readdirSync(directory).filter(name => name.startsWith('held-')).length, 3);
    assert.ok(fs.existsSync(lock));
    assert.equal((await readManagedJobCount()).runningManagedJobs, 1);
  } finally {
    fs.writeFileSync(path.join(directory, 'release'), '');
    const results = await Promise.all(workers);
    assert.deepEqual(results.map(result => result.output.trim()).sort(), ['admit', 'hold', 'hold', 'hold'], JSON.stringify(results));
  }
});

const systemMonitor = process.env.MH_SYSTEM_MONITOR_SOURCE || path.resolve(checkout, '../tr-plugin-system-monitor');
test('the real runner holds at high load and drains the same request after load recovers', {
  skip: !fs.existsSync(path.join(systemMonitor, 'capacity.mjs')), timeout: 40_000,
}, async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-live-capacity-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const plugins = path.join(cwd, 'plugins');
  fs.mkdirSync(plugins);
  fs.symlinkSync(checkout, path.join(plugins, 'meta-harness'));
  fs.symlinkSync(systemMonitor, path.join(plugins, 'system-monitor'));
  const load = path.join(cwd, 'load');
  const marker = path.join(cwd, 'started');
  const release = path.join(cwd, 'release-remote-dispatch');
  const preload = path.join(cwd, 'load.mjs');
  fs.writeFileSync(preload, `
    import os from 'node:os';
    import fs from 'node:fs';
    os.loadavg = () => [Number(fs.readFileSync(${JSON.stringify(load)}, 'utf8')), 0, 0];
    os.cpus = () => Array.from({ length: 4 }, () => ({ model: 'fixture', speed: 1 }));
  `);
  fs.writeFileSync(load, '8');
  const executable = (name, program) => fs.writeFileSync(path.join(cwd, name), `#!${process.execPath}\n${program}`, { mode: 0o700 });
  executable('total-recall', `
    const command = process.argv[2];
    if (command === 'context') console.log(JSON.stringify({ready:true,context:'Isolated verification fixture'}));
    else if (command === 'preflight') console.log(JSON.stringify({ok:true,receipt:'test-receipt'}));
    else console.log(JSON.stringify({ok:true}));
  `);
  executable('codex', `
    const fs = require('node:fs');
    const { createInterface } = require('node:readline');
    if (process.argv.includes('--version')) { console.log('codex 1.2.3'); process.exit(); }
    if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(); }
    const out = frame => console.log(JSON.stringify(frame));
    let turn = 0;
    createInterface({ input: process.stdin }).on('line', line => {
      const frame = JSON.parse(line);
      if (frame.method === 'initialize') out({id:frame.id,result:{userAgent:'fixture'}});
      else if (frame.method === 'thread/start') out({id:frame.id,result:{thread:{id:'fixture-thread'}}});
      else if (frame.method === 'turn/start') {
        const prompt = frame.params.input[0].text;
        const id = 'turn-' + (++turn);
        if (turn === 1) fs.appendFileSync(${JSON.stringify(marker)}, JSON.stringify({job:process.env.TR_METAHARNESS_JOB,prompt}) + '\\n');
        const text = turn === 1 ? 'Fixture completed.' : JSON.stringify({met:true,evidence:['Start recorded.'],remaining:[]});
        out({id:frame.id,result:{turn:{id}}});
        function complete() {
          out({method:'item/completed',params:{threadId:'fixture-thread',item:{type:'agentMessage',id:'item-'+id,phase:'final_answer',text}}});
          out({method:'turn/completed',params:{threadId:'fixture-thread',turn:{id,status:'completed'}}});
        }
        if (turn === 1 && prompt.includes('Hold the active remote fixture')) {
          const timer = setInterval(() => {
            if (!fs.existsSync(${JSON.stringify(release)})) return;
            clearInterval(timer);
            complete();
          }, 20);
        } else complete();
      } else if (frame.id !== undefined) out({id:frame.id,result:{}});
    });
  `);
  const previous = Object.fromEntries(['PATH', 'NODE_OPTIONS', 'TR_RUNTIME_PLUGINS_DIR'].map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.PATH = cwd + path.delimiter + process.env.PATH;
  process.env.NODE_OPTIONS = `--import=${preload}`;
  process.env.TR_RUNTIME_PLUGINS_DIR = plugins;
  const [{ getPlugin }, { runPluginCommand }] = await Promise.all([hostModule('plugin-loader'), hostModule('plugin-runner')]);
  const plugin = getPlugin('meta-harness');
  assert.ok(plugin?.valid);
  async function run(subcommand, args = [], request) {
    const receipt = await runPluginCommand(plugin, { cwd, subcommand, args: [...args, '--json'],
      ...(request ? { stdinRequest: JSON.stringify(request) } : {}) });
    return { code: receipt.exitCode, body: JSON.parse(receipt.stdout), diagnostic: receipt.stderr };
  }
  const high = await run('capacity-status');
  assert.equal(high.code, 0);
  assert.equal(high.body.loadPerCore, 2);
  assert.equal(high.body.saturated, true);
  assert.equal(high.body.runningManagedJobs, 0);
  assert.equal(high.body.verdict, 'hold');
  const prompt = 'Verify the original host-capacity request.';
  const held = await run('dispatch', [], { cwd, agent: 'codex', prompt, allowUnknownAuth: true });
  assert.equal(held.code, 75, JSON.stringify(held));
  assert.equal(held.body.job, held.body.queueId);
  assert.match(held.body.message, /load-per-core-limit/);
  assert.equal(fs.existsSync(marker), false);
  const original = held.body.job;
  for (const operation of ['orchestrate', 'route', 'coordinate']) {
    const submitted = await run(operation, ['Capacity hold for ' + operation, '--execute', '--background']);
    assert.equal(submitted.code, 75, JSON.stringify(submitted));
    assert.equal(submitted.body.status, 'held', JSON.stringify(submitted));
    assert.equal(submitted.body.job, submitted.body.queueId);
    assert.match(submitted.body.message, /load-per-core-limit/);
    const cancelled = await run('usage-cancel', [submitted.body.job]);
    assert.equal(cancelled.body.job.status, 'cancelled');
  }
  const retried = await run('usage-retry', [original]);
  assert.equal(retried.code, 75, JSON.stringify(retried));
  assert.equal(retried.body.queueId, original);
  const blocked = await run('usage-drain');
  assert.equal(blocked.body.status, 'held');
  assert.equal(blocked.body.started.length, 0);
  fs.writeFileSync(load, '0');
  const low = await run('capacity-status');
  assert.equal(low.body.loadPerCore, 0);
  assert.equal(low.body.verdict, 'admit');
  const drained = await run('usage-drain');
  assert.deepEqual(drained.body.started.map(row => row.queueId), [original], JSON.stringify(drained));
  const attempt = drained.body.started[0].job;
  const pid = drained.body.started[0].pid;
  let current;
  t.after(() => {
    if (!current?.body.job?.finished) {
      try { process.kill(pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  });
  for (let tries = 0; tries < 25; tries++) {
    current = await run('watch', [original]);
    if (current.body.job?.finished) break;
    await delay(100);
  }
  assert.equal(current.body.job.id, original);
  assert.equal(current.body.hostAdmission.attemptJobId, attempt);
  assert.equal(current.body.hostAdmission.attempts, 1);
  assert.equal(current.body.status.state, 'finished', JSON.stringify(current));
  const starts = fs.readFileSync(marker, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].job, attempt);
  assert.ok(starts[0].prompt.includes(prompt));
  t.diagnostic(`load/core 2 held ${original}; load/core 0 admitted replay ${attempt} for ${original}; one worker start`);

  const { forwardRemoteOperation } = await import('../src/remote-operation.mjs');
  const transcript = [];
  fs.writeFileSync(load, '8');
  const disconnected = await forwardRemoteOperation('route', 'Retain a remote capacity hold across transport loss.', {
    node: 'fixture-peer', cwd, execute: true,
    async executeOnNodeFn(_node, { argv, timeoutMs }) {
      assert.equal(timeoutMs, 30_000);
      const launch = await run(argv[2], argv.slice(3).filter(arg => arg !== '--json'));
      transcript.push(launch);
      throw new Error('Transport deadline expired after the destination persisted the receipt.');
    },
  });
  const destination = disconnected.execution.remoteJob;
  assert.equal(transcript[0].code, 75, JSON.stringify(transcript));
  assert.equal(transcript[0].body.job, destination);
  assert.equal(disconnected.recoverable, true);
  assert.match(disconnected.follow, new RegExp(destination));
  const reconnected = await run('watch', [destination, '--result']);
  assert.equal(reconnected.body.status.state, 'queued');
  assert.equal(reconnected.body.outcome.job, destination);
  assert.match(reconnected.body.outcome.message, /load-per-core-limit/);
  const cancelled = await run('usage-cancel', [destination]);
  assert.equal(cancelled.body.job.status, 'cancelled');
  const afterCancel = await run('watch', [destination, '--result']);
  assert.equal(afterCancel.body.outcome.cancelled, true);
  t.diagnostic(`After destination launch transport expired, watch found ${destination} queued with ${reconnected.body.outcome.message}; cancellation retained the same ID.`);

  fs.writeFileSync(load, '0');
  const { executeOnNode } = await import('../src/executor.mjs');
  const relay = process.env.MH_VERIFY_MESH_RELAY;
  async function watchViaMesh(id, { expire = false } = {}) {
    if (!relay) return null;
    const [bin, peer, destination] = JSON.parse(relay);
    const watch = ['env', `AGENT_DIR=${process.env.AGENT_DIR}`, `TR_RUNTIME_PLUGINS_DIR=${plugins}`,
      bin, 'meta-harness', 'watch', id, '--result', '--json'].map(quoteArgument).join(' ');
    const hop = ['total-recall', 'mesh', 'exec', destination, '--timeout', expire ? '1' : '8',
      expire ? `sleep 2 && exec ${watch}` : watch]
      .map(quoteArgument).join(' ');
    const result = await command(bin, ['mesh', 'exec', peer, '--timeout', '12', hop, '--json'],
      { timeout: 15_000, env: { ...process.env, NODE_OPTIONS: '', AGENT_DIR: undefined } })
      .catch(error => { if (!expire || !error.stdout) throw error; return error; });
    const packet = JSON.parse(result.stdout);
    if (expire) {
      assert.equal(packet.success, false, JSON.stringify(packet));
      assert.match(packet.stderr, /timed out after 1000ms/);
      return null;
    }
    assert.equal(packet.success, true, JSON.stringify(packet));
    return JSON.parse(packet.stdout);
  }
  let activeId;
  try {
    const lost = await executeOnNode('fixture-peer',
      { operation: 'dispatch', agent: 'codex', cwd, prompt: 'Hold the active remote fixture.', allowUnknownAuth: true },
      {
        mesh: { findMeshNode: () => ({ hostname: 'fixture-peer', online: true }) },
        access: { resolveNodeAccess: () => ({}), buildSshArgs: () => ['fixture-peer'] },
        async processRunner(_binary, _args, { input }) {
          const statement = input.split('\n').find(line => line.includes('console.log(JSON.stringify(await runWorker('));
          const wire = JSON.parse(statement.slice(statement.indexOf('runWorker(') + 10, statement.lastIndexOf(')))')));
          const [,, operation, ...flags] = wire.argv;
          if (operation === 'watch') return { reason: 'timeout', exitCode: null };
          const native = await run(operation, flags.filter(flag => flag !== '--json'), JSON.parse(wire.input));
          activeId = native.body.job;
          return { exitCode: 0, stdout: JSON.stringify({ ok: native.code === 0, output: JSON.stringify(native.body), exitCode: native.code }) };
        },
      });
    assert.equal(lost.recoverable, true);
    assert.equal(lost.execution.remoteJob, activeId);
    const active = await run('watch', [activeId, '--result']);
    assert.equal(active.body.job.id, activeId);
    assert.equal(active.body.outcome, null);
    assert.equal(active.body.status.state, 'running');
    await watchViaMesh(activeId, { expire: true });
    const remoteActive = await watchViaMesh(activeId);
    if (remoteActive) {
      assert.equal(remoteActive.job.id, activeId);
      assert.equal(remoteActive.status.state, 'running');
      t.diagnostic(`Authenticated Mesh relay observed ${activeId} still running after a real 1-second observation timeout.`);
    }
    fs.writeFileSync(release, '');
    let end;
    for (let tries = 0; tries < 25; tries++) {
      end = await run('watch', [activeId, '--result']);
      if (end.body.outcome) break;
      await delay(100);
    }
    assert.equal(end.body.outcome?.ok, true, JSON.stringify(end));
    assert.equal(end.body.outcome.job, activeId);
    const remoteEnd = await watchViaMesh(activeId);
    if (remoteEnd) {
      assert.equal(remoteEnd.outcome.job, activeId);
      assert.equal(remoteEnd.outcome.ok, true);
    }
    const allStarts = fs.readFileSync(marker, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(allStarts.filter(start => start.job === activeId).length, 1);
    t.diagnostic(`Job ${activeId} stayed running after its observation transport timed out and completed once under the same ID after reconnection.`);
  } finally {
    if (activeId) {
      fs.writeFileSync(release, '');
      const last = await run('watch', [activeId, '--result']);
      if (!last.body.outcome) await run('cancel', [activeId]);
    }
  }
});
