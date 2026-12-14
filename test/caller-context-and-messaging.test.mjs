import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { configDir } from '../src/paths.mjs';
import { captureCallerContext, callerContextPath, detectCallerChat, readCallerContext } from '../src/caller-context.mjs';
import { appendAgentMessage, jobPaths, readAgentMessages } from '../src/control.mjs';
import { createMcpTools } from '../src/mcp-server.mjs';
import { run } from '../cli.mjs';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-caller-ctx-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeJobFixture(t) {
  const id = `msg-${randomUUID().slice(0, 8)}`;
  const files = jobPaths(id);
  const log = path.join(configDir(), 'jobs', `${id}.log`);
  const caller = callerContextPath(id);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.writeFileSync(log, JSON.stringify({ job: id, pid: process.pid, operation: 'orchestrate', startedAt: new Date().toISOString() }) + '\n');
  fs.writeFileSync(files.events, JSON.stringify({ kind: 'start', harness: 'orchestrate', t: new Date().toISOString() }) + '\n');
  t.after(() => {
    for (const file of [log, files.inbox, files.events, files.messages, caller]) fs.rmSync(file, { force: true });
  });
  return { id, log, caller, ...files };
}

test('detectCallerChat resolves Antigravity, Claude, Codex, and explicit TR_CALLER_* transcripts', t => {
  const tmp = makeTempDir(t);
  const agyConv = 'conv-agy-123';
  const agyTranscript = path.join(tmp, '.gemini', 'antigravity', 'brain', agyConv, '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(agyTranscript), { recursive: true });
  fs.writeFileSync(agyTranscript, JSON.stringify({ userInput: { text: 'hello from agy' } }) + '\n');

  const agy = detectCallerChat({ env: { ANTIGRAVITY_CONVERSATION_ID: agyConv, ANTIGRAVITY_PROJECT_ID: 'proj-1' }, homeDir: tmp, cwd: tmp });
  assert.equal(agy.harness, 'agy');
  assert.equal(agy.conversationId, agyConv);
  assert.equal(agy.projectId, 'proj-1');
  assert.equal(agy.transcriptPath, agyTranscript);

  const claudeTranscript = path.join(tmp, '.claude', 'projects', 'demo', 'sess-cl-1.jsonl');
  fs.mkdirSync(path.dirname(claudeTranscript), { recursive: true });
  fs.writeFileSync(claudeTranscript, JSON.stringify({ type: 'user', message: { role: 'user', content: 'claude msg' } }) + '\n');

  const claude = detectCallerChat({ env: { CLAUDE_SESSION_ID: 'sess-cl-1' }, homeDir: tmp, cwd: tmp });
  assert.equal(claude.harness, 'claude');
  assert.equal(claude.transcriptPath, claudeTranscript);

  const codexTranscript = path.join(tmp, '.codex', 'sessions', '2026', 'rollout-codex-t1.jsonl');
  fs.mkdirSync(path.dirname(codexTranscript), { recursive: true });
  fs.writeFileSync(codexTranscript, JSON.stringify({ payload: { role: 'user', content: 'codex msg' } }) + '\n');

  const codex = detectCallerChat({ env: { CODEX_THREAD_ID: 'codex-t1' }, homeDir: tmp, cwd: tmp });
  assert.equal(codex.harness, 'codex');
  assert.equal(codex.transcriptPath, codexTranscript);
});

test('captureCallerContext and readCallerContext preserve unredacted live turns, support query/limit, fallback to snapshot, and inherit in child jobs', t => {
  const tmp = makeTempDir(t);
  const parent = makeJobFixture(t);
  const child = makeJobFixture(t);
  const transcript = path.join(tmp, 'transcript.jsonl');
  fs.writeFileSync(transcript, [
    JSON.stringify({ userInput: { items: [{ text: 'First turn: check token=4000 budget behavior' }] }, timestamp: '2026-12-14T10:00:00Z' }),
    JSON.stringify({ plannerResponse: { response: 'Inspected context-compiler.mjs' }, timestamp: '2026-12-14T10:00:05Z' }),
    JSON.stringify({ role: 'user', content: 'Second turn: wire send_message too' }),
  ].join('\n') + '\n');

  const captured = captureCallerContext(parent.id, {
    env: { ANTIGRAVITY_CONVERSATION_ID: 'conv-live-1', ANTIGRAVITY_TRANSCRIPT_PATH: transcript },
    cwd: tmp,
  });
  assert.equal(captured.harness, 'agy');
  assert.equal(captured.snapshot.length, 3);
  assert.match(captured.snapshot[0].text, /token=4000/);

  // Live append after dispatch is visible via live read
  fs.appendFileSync(transcript, JSON.stringify({ role: 'assistant', text: 'Live turn added after dispatch' }) + '\n');
  const live = readCallerContext(parent.id, { limit: 10 });
  assert.equal(live.available, true);
  assert.equal(live.source, 'live');
  assert.equal(live.messageCount, 4);
  assert.equal(live.messages.at(-1).text, 'Live turn added after dispatch');

  // Query filter
  const filtered = readCallerContext(parent.id, { query: 'send_message' });
  assert.equal(filtered.messageCount, 1);
  assert.match(filtered.messages[0].text, /wire send_message/);

  // Child inherits parent's caller context
  const inherited = captureCallerContext(child.id, { env: {}, parentJob: parent.id });
  assert.equal(inherited.inheritedFrom, parent.id);
  const childRead = readCallerContext(child.id, { limit: 2 });
  assert.equal(childRead.available, true);
  assert.equal(childRead.messageCount, 2);

  // Snapshot fallback when live transcript is removed
  fs.rmSync(transcript, { force: true });
  const snap = readCallerContext(parent.id, { limit: 10 });
  assert.equal(snap.available, true);
  assert.equal(snap.source, 'snapshot');
  assert.equal(snap.messageCount, 3);
});

test('appendAgentMessage, readAgentMessages, and MCP read_caller_context/send_message work end to end', async t => {
  const tmp = makeTempDir(t);
  const job = makeJobFixture(t);
  const transcript = path.join(tmp, 'chat.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ role: 'user', text: 'Please check the queue hold' }) + '\n');
  captureCallerContext(job.id, { env: { TR_CALLER_HARNESS: 'agy', TR_CALLER_CONVERSATION_ID: 'c-9', TR_CALLER_TRANSCRIPT: transcript }, cwd: tmp });

  const alerts = [];
  const tools = createMcpTools({ job: job.id, alertFn: event => alerts.push(event) });
  t.after(async () => { await tools.close(); });

  const ctxRes = await tools.call('read_caller_context', { limit: 5 });
  const ctx = JSON.parse(ctxRes.content[0].text);
  assert.equal(ctx.available, true);
  assert.equal(ctx.messages[0].text, 'Please check the queue hold');

  const msgRes = await tools.call('send_message', { text: 'Found root cause in router.mjs', kind: 'finding', urgency: 'high' });
  const msgPayload = JSON.parse(msgRes.content[0].text);
  assert.equal(msgPayload.ok, true);
  assert.equal(msgPayload.delivered, true);
  assert.equal(msgPayload.category, 'finding');
  assert.equal(msgPayload.urgency, 'high');

  const stored = readAgentMessages(job.id);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].text, 'Found root cause in router.mjs');
  assert.equal(stored[0].category, 'finding');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'message:finding');
  assert.equal(alerts[0].urgency, 'high');

  // Direct control helper validation
  assert.throws(() => appendAgentMessage(job.id, { text: '   ' }), /Message text is required/);
  assert.throws(() => appendAgentMessage(job.id, { text: 'ok', kind: 'invalid' }), /Message kind must be one of/);
});

test('CLI caller-context, send-message, messages, and watch expose dispatching chat context and worker messages', async t => {
  const tmp = makeTempDir(t);
  const job = makeJobFixture(t);
  const transcript = path.join(tmp, 'cli-chat.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ role: 'user', text: 'CLI context check' }) + '\n');
  captureCallerContext(job.id, { env: { TR_CALLER_HARNESS: 'agy', TR_CALLER_CONVERSATION_ID: 'c-cli', TR_CALLER_TRANSCRIPT: transcript }, cwd: tmp });

  const prevJob = process.env.TR_METAHARNESS_JOB;
  const prevMode = process.env.TR_META_HARNESS_TEST_MODE;
  process.env.TR_METAHARNESS_JOB = job.id;
  process.env.TR_META_HARNESS_TEST_MODE = '1';
  t.after(() => {
    if (prevJob === undefined) delete process.env.TR_METAHARNESS_JOB;
    else process.env.TR_METAHARNESS_JOB = prevJob;
    if (prevMode === undefined) delete process.env.TR_META_HARNESS_TEST_MODE;
    else process.env.TR_META_HARNESS_TEST_MODE = prevMode;
  });

  async function runJson(argv) {
    const lines = [];
    const orig = console.log;
    console.log = (...args) => lines.push(args.join(' '));
    try {
      const ret = await run(argv);
      if (ret !== undefined) return ret;
      return JSON.parse(lines.join('\n'));
    } finally {
      console.log = orig;
    }
  }

  const ctx = await runJson(['node', 'total-recall', 'meta-harness', 'caller-context', '--json']);
  assert.equal(ctx.available, true);
  assert.equal(ctx.messages[0].text, 'CLI context check');

  const sent = await runJson(['node', 'total-recall', 'meta-harness', 'send-message', 'Tests are passing so far', '--kind', 'update', '--json']);
  assert.equal(sent.ok, true);
  assert.equal(sent.delivered, true);
  assert.equal(sent.message.text, 'Tests are passing so far');

  const list = await runJson(['node', 'total-recall', 'meta-harness', 'messages', job.id, '--json']);
  assert.equal(list.ok, true);
  assert.equal(list.count, 1);
  assert.equal(list.messages[0].text, 'Tests are passing so far');

  const watched = await runJson(['node', 'total-recall', 'meta-harness', 'watch', job.id, '--json']);
  assert.equal(watched.ok, true);
  assert.equal(watched.messages.length, 1);
  assert.equal(watched.messages[0].text, 'Tests are passing so far');
});
