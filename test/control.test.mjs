import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { configDir } from '../src/paths.mjs';
import { appendCommand, appendEvent, jobPaths, tailInbox, waitingRequests } from '../src/control.mjs';

function job(t, extra = {}) {
  const id = `control-${randomUUID()}`;
  const files = jobPaths(id);
  const log = path.join(configDir(), 'jobs', `${id}.log`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, JSON.stringify({ job: id, pid: process.pid, ...extra }) + '\n');
  t.after(() => { for (const file of [log, files.inbox, files.events]) fs.rmSync(file, { force: true }); });
  return { id, log, ...files };
}
const rows = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
async function until(check) {
  const deadline = Date.now() + 4000;
  while (!check()) { if (Date.now() > deadline) throw new Error('Timed out waiting for inbox delivery'); await delay(10); }
}
const cli = async args => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', 'import("./cli.mjs").then(m=>m.run(["node","total-recall","meta-harness",...process.argv.slice(1)]))', ...args], { env: process.env });
  let stdout = '', stderr = '';
  child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
  const exit = await new Promise(resolve => child.on('close', resolve));
  return { exit, stderr, result: JSON.parse(stdout) };
};

test('inbox sends each command in order and records durable acknowledgments', async t => {
  const files = job(t);
  // A small fake Claude process reads the documented stream-json user envelope.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createInterface } from 'node:readline';
    createInterface({input:process.stdin}).on('line',line=>{
      const frame=JSON.parse(line);
      if(frame.type!=='user'||frame.message.role!=='user')process.exitCode=1;
      console.log(JSON.stringify({type:'user',message:frame.message}));
    });`]);
  t.after(() => { child.stdin.end(); child.kill(); });
  const received = [];
  createInterface({ input: child.stdout }).on('line', line => received.push(JSON.parse(line).message.content));
  await appendCommand(files.id.slice(0, -4), { type: 'reply', text: 'one\n雪' });
  await appendCommand(files.log, { type: 'goal', text: 'two' });
  await appendCommand(files.id, { type: 'interrupt' });
  const handled = [];
  const stop = tailInbox(files.id, async command => {
    await delay(15); handled.push(command.type);
    child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: command.text || command.type } }) + '\n');
    return { ack: true, via: 'native' };
  }, { pollMs: 5 });
  t.after(stop);
  await until(() => received.length === 3 && rows(files.events).length === 3);
  await stop();
  assert.deepEqual(received, ['one\n雪', 'two', 'interrupt']);
  assert.deepEqual(handled, ['reply', 'goal', 'interrupt']);
  assert.deepEqual(rows(files.events).map(row => [row.kind, row.command, row.via]), [
    ['ack', 'reply', 'native'], ['ack', 'goal', 'native'], ['ack', 'interrupt', 'native'],
  ]);
  const restart = tailInbox(files.id, () => { assert.fail('An acknowledged command was replayed'); });
  await restart.poll(); await restart.close();
});

test('a partial inbox line waits for its newline; callback failures are acknowledged once', async t => {
  const files = job(t);
  const calls = [];
  const command = { id: 'partial', type: 'reply', text: 'complete' };
  fs.writeFileSync(files.inbox, JSON.stringify(command));
  const errors = [];
  const stop = tailInbox(files.id, value => { calls.push(value); throw new Error('driver stopped'); }, { pollMs: 5, onError: error => errors.push(error.message) });
  t.after(stop);
  await stop.poll();
  assert.equal(calls.length, 0);
  fs.appendFileSync(files.inbox, '\n');
  await until(() => rows(files.events).length === 1);
  await stop.poll(); await stop();
  assert.equal(calls.length, 1);
  assert.deepEqual(errors, ['driver stopped']);
  assert.equal(rows(files.events)[0].ok, false);
});

test('MCP answers are reserved once and stay separate from driver controls', async t => {
  const files = job(t);
  appendEvent(files.id, { kind: 'question', requestId: 'q1', source: 'mcp', questions: ['First?'] });
  appendEvent(files.id, { kind: 'question', requestId: 'q2', source: 'mcp', questions: ['Second?'] });
  appendEvent(files.id, { kind: 'approval', requestId: 'a1', source: 'mcp', request: {} });
  await appendCommand(files.id, { type: 'reply', text: 'first' });
  await appendCommand(files.id, { type: 'reply', text: 'second' });
  await appendCommand(files.id, { type: 'approve', requestId: 'a1', value: 'deny' });
  await assert.rejects(appendCommand(files.id, { type: 'approve', requestId: 'a1', value: 'allow' }), /already has an answer/);
  const driver = [], answers = [];
  const stopDriver = tailInbox(files.id, command => { driver.push(command); });
  const stopMcp = tailInbox(files.id, command => { answers.push(command.requestId); }, { recipient: 'mcp' });
  t.after(stopDriver); t.after(stopMcp);
  await until(() => answers.length === 3 && waitingRequests(files.id).length === 0);
  assert.deepEqual(answers, ['q1', 'q2', 'a1']); assert.equal(driver.length, 0);
});

test('remote delivery uses the mesh owner, quotes text, and prevents recursive delivery', async t => {
  const files = job(t, { node: 'cloud', remoteJob: 'destination-job' });
  const calls = [];
  const text = "it's $(touch /never)\n`false`";
  const sent = await appendCommand(files.id, { type: 'reply', text }, { execFileFn: async (...args) => {
    calls.push(args); return { stdout: '{"ok":true}' };
  } });
  assert.equal(sent.remote, true);
  assert.deepEqual(calls[0][1].slice(0, 3), ['mesh', 'exec', 'cloud']);
  assert.equal(calls[0][1][3], "total-recall meta-harness 'reply' 'destination-job' 'it'\\''s $(touch /never)\n`false`' '--local-delivery' '--json'");
  assert.equal(fs.existsSync(files.inbox), false);
  await assert.rejects(appendCommand(files.id, { type: 'interrupt' }, { execFileFn: async () => ({ stdout: '{"ok":false,"error":"offline"}' }) }), /offline/);
  await appendCommand(files.id, { type: 'reply', text }, { local: true });
  assert.equal(rows(files.inbox)[0].text, text);
});

test('commands reject unknown, ambiguous, finished and invalid requests', async t => {
  const files = job(t);
  await assert.rejects(appendCommand('unknown-job', { type: 'interrupt' }), /No job log/);
  const other = job(t);
  await assert.rejects(appendCommand('control-', { type: 'interrupt' }), /More than one/);
  await assert.rejects(appendCommand(files.id, { type: 'approve', requestId: 'a', value: 'maybe' }), /allow or deny/);
  await assert.rejects(appendCommand(files.id, { type: 'goal', text: '' }), /requires text/);
  fs.appendFileSync(other.log, '{"ok":true}\n');
  await assert.rejects(appendCommand(other.id, { type: 'interrupt' }), /finished/);
});

test('CLI declares and runs controls; watch retains waiting requests outside --tail', async t => {
  const files = job(t);
  appendEvent(files.id, { kind: 'question', requestId: 'q-old', questions: ['Choose?'] });
  appendEvent(files.id, { kind: 'approval', requestId: 'a-old', request: { tool_name: 'Bash' } });
  for (let index = 0; index < 30; index++) appendEvent(files.id, { kind: 'message', text: `Progress ${index}` });
  const watched = await cli(['watch', files.log, '--tail', '1']);
  assert.equal(watched.exit, 0);
  assert.equal(watched.result.events.length, 1);
  assert.deepEqual(watched.result.waiting.map(row => row.requestId), ['q-old', 'a-old']);
  for (const args of [['reply', files.id, 'answer'], ['approve', files.id, 'a-old', 'allow'], ['goal', files.id, 'finish'], ['interrupt', files.id]]) {
    const sent = await cli(args); assert.equal(sent.exit, 0, sent.stderr); assert.equal(sent.result.ok, true);
  }
  assert.deepEqual(rows(files.inbox).map(row => row.type), ['reply', 'approve', 'goal', 'interrupt']);
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url)));
  for (const name of ['reply', 'approve', 'interrupt', 'goal', 'mcp']) assert.ok(manifest.cli.subcommands.find(row => row.name === name));
});

test('an idle inbox never rereads the growing events file; new commands parse only appended bytes (AH-10)', async t => {
  const files = job(t);
  fs.writeFileSync(files.events, Array.from({ length: 5000 }, (_, i) => JSON.stringify({ kind: 'message', text: `delta ${i}` })).join('\n') + '\n');
  fs.appendFileSync(files.events, JSON.stringify({ kind: 'ack', commandId: 'done-elsewhere', ok: true }) + '\n');
  const opened = [];
  const open = fs.openSync, readFile = fs.readFileSync;
  fs.openSync = (file, ...rest) => { opened.push(String(file)); return open.call(fs, file, ...rest); };
  fs.readFileSync = (file, ...rest) => { opened.push(String(file)); return readFile.call(fs, file, ...rest); };
  t.after(() => { fs.openSync = open; fs.readFileSync = readFile; });
  const calls = [];
  const stop = tailInbox(files.id, command => { calls.push(command.id); }, { pollMs: 60_000 });
  t.after(stop);
  for (let i = 0; i < 5; i += 1) await stop.poll();
  assert.equal(opened.filter(file => file === files.events).length, 0, 'no pending command, so the events file is not read');

  // A command another consumer already acknowledged is not run again.
  fs.appendFileSync(files.inbox, JSON.stringify({ id: 'done-elsewhere', type: 'reply', text: 'old' }) + '\n');
  fs.appendFileSync(files.inbox, JSON.stringify({ id: 'fresh', type: 'reply', text: 'new' }) + '\n');
  fs.appendFileSync(files.inbox, JSON.stringify({ id: 'for-mcp', type: 'reply', text: 'x', recipient: 'mcp' }) + '\n');
  await stop.poll();
  assert.deepEqual(calls, ['fresh']);
  assert.equal(rows(files.events).filter(row => row.kind === 'ack' && row.commandId === 'fresh').length, 1);

  // Once handled, idle polls stop reading the events file again.
  const reads = opened.filter(file => file === files.events).length;
  for (let i = 0; i < 5; i += 1) await stop.poll();
  assert.equal(opened.filter(file => file === files.events).length, reads);

  // A replaced, shorter inbox is read again from its start.
  fs.writeFileSync(files.inbox, JSON.stringify({ id: 'after-reset', type: 'reply', text: 'r' }) + '\n');
  await stop.poll();
  await stop();
  assert.deepEqual(calls, ['fresh', 'after-reset']);
});
