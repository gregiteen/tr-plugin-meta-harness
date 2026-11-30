import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProgress, normalizeFrame, readProgress, runProcess } from '../src/worker.mjs';

const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-progress-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('Codex and Claude frames become one readable line each (A-107)', () => {
  assert.deepEqual(normalizeFrame('codex', { type: 'thread.started', thread_id: 'th_1' }), { kind: 'session', text: 'Codex session th_1', session: 'th_1' });
  assert.equal(normalizeFrame('codex', { type: 'item.started', item: { type: 'command_execution', command: 'npm test' } }).text, 'Running: npm test');
  assert.equal(normalizeFrame('codex', { type: 'item.completed', item: { type: 'command_execution', command: 'npm test', exit_code: 1 } }).text, 'Ran: npm test (exit 1)');
  assert.equal(normalizeFrame('codex', { type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a.mjs' }, { path: 'b.mjs' }] } }).text, 'Changed a.mjs, b.mjs');
  assert.equal(normalizeFrame('codex', { type: 'turn.failed', error: { message: 'quota' } }).kind, 'error');
  assert.equal(normalizeFrame('claude', { type: 'system', subtype: 'init', session_id: 's1', model: 'm' }).session, 's1');
  assert.equal(normalizeFrame('claude', { type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 5, error: 'rate_limit' }).text, 'API retry 2/5: rate_limit');
  assert.equal(normalizeFrame('claude', { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }).text, 'Bash: ls');
  assert.equal(normalizeFrame('claude', { type: 'user', message: { content: [{ type: 'tool_result', is_error: true }] } }).text, 'Tool returned an error');
  assert.equal(normalizeFrame('codex', { type: 'item.updated', item: {} }), null);
});

test('events stream to the log as they arrive, with a live status and session id', t => {
  const file = path.join(temp(t), 'job.events.jsonl');
  const progress = createProgress({ file, harness: 'codex', checkMs: 60_000 });
  progress.event({ type: 'thread.started', thread_id: 'th_9' });
  progress.event({ type: 'item.started', item: { type: 'command_execution', command: 'npm test' } });
  let seen = readProgress(file);
  assert.equal(seen.status.state, 'running');
  assert.equal(seen.status.session_id, 'th_9');
  assert.equal(seen.status.in_progress, 1);
  assert.equal(seen.status.current, 'Running: npm test');
  assert.deepEqual(seen.events.map(e => e.kind), ['start', 'session', 'step-start']);
  progress.event({ type: 'item.completed', item: { type: 'command_execution', command: 'npm test', exit_code: 0 } });
  progress.close({ ok: true });
  seen = readProgress(file);
  assert.equal(seen.status.state, 'finished');
  assert.equal(seen.status.in_progress, 0);
  assert.equal(seen.events.at(-1).kind, 'finish');
});

test('the watchdog flags silence, and a long step, once, and recovers on the next event', t => {
  const file = path.join(temp(t), 'job.events.jsonl');
  let clock = Date.parse('2026-11-09T00:00:00Z');
  const stalls = [];
  const progress = createProgress({ file, harness: 'claude', stallMs: 60_000, longStepMs: 600_000, checkMs: 60_000, now: () => clock, onStall: reason => stalls.push(reason) });
  clock += 30_000; progress.check();
  assert.equal(stalls.length, 0);
  clock += 60_000; progress.check(); progress.check();
  assert.equal(stalls.length, 1);
  assert.match(stalls[0], /No agent event/);
  assert.equal(readProgress(file).status.state, 'stalled');
  progress.event({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } });
  assert.equal(readProgress(file).status.state, 'running');
  // A running command is not silence until it runs past the long-step limit.
  clock += 300_000; progress.check();
  assert.equal(stalls.length, 1);
  clock += 400_000; progress.check();
  assert.equal(stalls.length, 2);
  assert.match(stalls[1], /One step has run/);
  progress.close({ ok: false, error: 'timeout' });
  assert.equal(readProgress(file).status.state, 'failed');
});

test('runProcess hands every parsed frame to the live progress callback as it arrives', async () => {
  const script = `
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'live' }));
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'done' } }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: {} }));`;
  const frames = [];
  await runProcess(process.execPath, ['-e', script], { codexJsonl: true, onFrame: frame => frames.push(frame.type) });
  assert.deepEqual(frames, ['thread.started', 'item.completed', 'turn.completed']);
});

test('the route controller cannot overwrite a live attempt with its own idle state', t => {
  const file = path.join(temp(t), 'job.events.jsonl');
  let clock = Date.parse('2026-11-30T22:50:00Z');
  const controller = createProgress({ file, harness: 'route', now: () => clock, watchdog: false });
  const worker = createProgress({ file, harness: 'codex', now: () => clock });
  clock += 6 * 60_000;
  worker.event({ kind: 'message', text: 'Verifying the running service' });
  controller.check();
  assert.equal(readProgress(file).status.state, 'running');
  assert.equal(readProgress(file).status.current, 'Verifying the running service');
  clock += 6 * 60_000;
  worker.check();
  assert.equal(readProgress(file).status.state, 'stalled');
  worker.close({ ok: false, error: 'Timed out', failureKind: 'process' });
  controller.close({ ok: false, error: 'Timed out', failureKind: 'process' });
  assert.equal(readProgress(file).status.result.error, 'Timed out');
});
