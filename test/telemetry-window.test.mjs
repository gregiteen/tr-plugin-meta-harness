import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSessionUsageAnalytics } from '../src/telemetry.mjs';
import { MemoryLeaseStore } from '@gregiteen/ssss-cli/leases';
import { evaluateRunawayBreakers, enforceVelocityCircuitBreaker, readBreakerUsage, observeVelocityIncident } from '../src/alerts.mjs';

test('a usage window skips sessions that started before it, and counts the ones inside it', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-usage-window-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const claudeHome = path.join(dir, 'projects');
  fs.mkdirSync(path.join(claudeHome, 'repo'), { recursive: true });
  const now = Date.parse('2026-11-17T08:00:00.000Z');
  const session = (name, startedMinutesAgo, outputTokens) => {
    const at = new Date(now - startedMinutesAgo * 60_000).toISOString();
    const rows = [
      { type: 'user', timestamp: at, message: { content: 'work' } },
      { type: 'assistant', timestamp: at, message: { id: `${name}-1`, usage: { input_tokens: 10, output_tokens: outputTokens } } },
    ];
    fs.writeFileSync(path.join(claudeHome, 'repo', `${name}.jsonl`), `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
  };
  session('recent', 10, 5);
  session('earlier', 120, 7);
  const codexHome = path.join(dir, 'codex');

  const hour = readSessionUsageAnalytics({ now, claudeHome, codexHome, windowMs: 3600_000 });
  assert.equal(hour.claude.m15.sessions, 1);
  assert.equal(hour.claude.h1.outputTokens, 5);
  assert.equal(hour.claude.h24.sessions, 1, 'a session older than the window is not read at all');

  const week = readSessionUsageAnalytics({ now, claudeHome, codexHome });
  assert.equal(week.claude.h24.sessions, 2);
  assert.equal(week.claude.h24.outputTokens, 12);
});

function breakerFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-breaker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const claudeHome = path.join(dir, 'claude');
  const codexHome = path.join(dir, 'codex');
  const jobsDir = path.join(dir, 'jobs');
  for (const folder of [claudeHome, path.join(codexHome, 'sessions'), jobsDir]) fs.mkdirSync(folder, { recursive: true });
  const now = Date.parse('2026-11-24T05:30:00Z');
  const time = minutes => new Date(now - minutes * 60000).toISOString();
  const write = (file, rows) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  };
  const claude = (sessionId, { cache = 0, input = 20, prompt = 'work', subagent = false, file } = {}) => write(
    path.join(claudeHome, 'repo', file || `${sessionId}.jsonl`), [
      { type: 'user', timestamp: time(120), sessionId, ...(subagent ? { isSidechain: true } : {}), message: { content: prompt } },
      { type: 'assistant', timestamp: time(75), sessionId, ...(subagent ? { isSidechain: true } : {}), message: { id: `${file || sessionId}-old`, usage: { input_tokens: 99000000 } } },
      { type: 'assistant', timestamp: time(5), sessionId, ...(subagent ? { isSidechain: true } : {}), message: { id: `${file || sessionId}-now`, usage: {
        input_tokens: input, cache_creation_input_tokens: 30, cache_read_input_tokens: cache, output_tokens: 40,
      } } },
    ]);
  const codex = (sessionId, { input, cached, output, managed = false }) => write(path.join(codexHome, managed ? 'metaharness-jobs' : '', 'sessions', `rollout-${sessionId}.jsonl`), [
    { type: 'session_meta', timestamp: time(90), payload: { id: sessionId, cwd: '/work' } },
    { type: 'event_msg', timestamp: time(70), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 10 } } } },
    { type: 'event_msg', timestamp: time(5), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1000 + input, cached_input_tokens: cached, output_tokens: 10 + output } } } },
  ]);
  const job = (id, { startedMinutesAgo = 5, sessionId, internal = false, usage = [] } = {}) => {
    write(path.join(jobsDir, `${id}.events.jsonl`), [
      { kind: 'start', text: 'started', t: time(startedMinutesAgo) },
      ...(sessionId ? [{ kind: 'session', sessionId, session: sessionId, rootSessionId: sessionId, t: time(startedMinutesAgo) }] : []),
      ...usage.map(({ minutesAgo = 1, kind = 'usage', inputTokens, outputTokens }) => (kind === 'finish'
        ? { kind, usage: { inputTokens, outputTokens }, t: time(minutesAgo) }
        : { kind, inputTokens, outputTokens, t: time(minutesAgo) })),
    ]);
    fs.writeFileSync(path.join(jobsDir, `${id}.session.json`), JSON.stringify({ workspace: '/work', request: { agent: 'codex', ...(internal ? { internalReasoning: true } : {}) } }));
  };
  const check = () => evaluateRunawayBreakers({ analytics: readBreakerUsage({ now, jobsDir, claudeHome, codexHome }) });
  return { now, claude, codex, job, check, jobsDir, claudeHome, codexHome };
}

test('foreground sessions and their subagents never trip the token breaker, however large', t => {
  const f = breakerFixture(t);
  f.claude('desktop', { cache: 49000000 });
  f.claude('desktop', { cache: 10000000, subagent: true, file: 'desktop-agent-1.jsonl' });
  f.codex('codex-desktop', { input: 37000000, cached: 36600000, output: 4000 });
  const result = f.check();
  assert.equal(result.tripped, false, result.reasons.join('; '));
  assert.equal(result.metrics.tokens1h, 0);
  assert.equal(result.metrics.internal15m, 0);
  assert.equal(result.metrics.background15m, 0);
  assert.equal(result.metrics.interactiveTokens1h, 90 + 90 + 404000, 'cache reads are not new spend');
});

test('cache reads of a normal background job never trip the token breaker', t => {
  const f = breakerFixture(t);
  f.job('route-cache-1-claude', { sessionId: 'job-cache' });
  f.claude('job-cache', { cache: 60000000 });
  f.job('route-cache-2-codex', { sessionId: 'job-cache-codex' });
  f.codex('job-cache-codex', { input: 40000000, cached: 39900000, output: 2000 });
  const result = f.check();
  assert.equal(result.metrics.tokens1h, 90 + 102000);
  assert.equal(result.tripped, false, result.reasons.join('; '));
});

test('a Metaharness job session and its subagents count toward the token breaker', async t => {
  const f = breakerFixture(t);
  f.claude('desktop', { cache: 49000000 });
  f.job('route-abc-1-claude', { sessionId: 'job-claude' });
  f.claude('job-claude', { input: 9000000 });
  f.claude('job-claude', { input: 7000000, subagent: true, file: 'job-agent-1.jsonl' });
  const result = f.check();
  assert.equal(result.metrics.tokens1h, 9000070 + 7000070);
  assert.equal(result.metrics.interactiveTokens1h, 90);
  assert.equal(result.metrics.background15m, 1);
  assert.equal(result.metrics.unloggedJobTokens1h, 0, 'a logged job is not counted twice');
  assert.equal(result.tripped, true);
  assert.match(result.reasons.join('; '), /1h background token burn \(16,000,140\)/);

  const alerts = [];
  await assert.rejects(enforceVelocityCircuitBreaker({
    analytics: readBreakerUsage({ now: f.now, jobsDir: f.jobsDir, claudeHome: f.claudeHome, codexHome: f.codexHome }),
    notify: async alert => alerts.push(alert),
  }), { code: 'CIRCUIT_BREAKER_TRIPPED' });
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].eventId, /^meta-harness-runaway-/);
});

test('a Codex job session found by its thread ID counts toward the token breaker', t => {
  const f = breakerFixture(t);
  f.job('route-def-1-codex', { sessionId: 'job-codex' });
  f.codex('job-codex', { input: 15500000, cached: 500000, output: 1000 });
  const result = f.check();
  assert.equal(result.metrics.tokens1h, 15001000);
  assert.equal(result.tripped, true);
});

test('isolated Codex rollouts still count toward the background token breaker', t => {
  const f = breakerFixture(t);
  f.codex('codex-managed', { input: 15500000, cached: 500000, output: 1000, managed: true });
  const result = f.check();
  assert.equal(result.metrics.tokens1h, 15001000);
  assert.equal(result.metrics.interactiveTokens1h, 0);
  assert.equal(result.tripped, true);
});

test('ephemeral internal jobs count by their job records: recent starts and reported usage', t => {
  const f = breakerFixture(t);
  for (let index = 0; index < 15; index += 1) {
    f.job(`session-internal-${index}`, { internal: true, sessionId: `ephemeral-${index}`, usage: [
      { inputTokens: 20000, outputTokens: 500 }, { inputTokens: 35000, outputTokens: 1000 }, { kind: 'finish', inputTokens: 35000, outputTokens: 1000 },
    ] });
  }
  f.job('session-internal-old', { internal: true, startedMinutesAgo: 20, sessionId: 'ephemeral-old', usage: [{ kind: 'finish', inputTokens: 1000, outputTokens: 0, minutesAgo: 19 }] });
  let result = f.check();
  assert.equal(result.metrics.internal15m, 15, 'a job started 20 minutes ago is outside the 15-minute window');
  assert.equal(result.metrics.unloggedJobTokens1h, 15 * 36000 + 1000, 'cumulative snapshots are not summed');
  assert.equal(result.tripped, false);

  f.job('session-internal-15', { internal: true, sessionId: 'ephemeral-15' });
  result = f.check();
  assert.equal(result.metrics.internal15m, 16);
  assert.equal(result.tripped, true);
  assert.match(result.reasons[0], /internal runs in 15m \(16\) exceeded limit \(15\)/);
});

test('provider usage uses the attempt total, ignores mirror copies, and keeps enforcing the hourly cap', t => {
  const f = breakerFixture(t);
  const tstamp = new Date(f.now - 60_000).toISOString();
  const write = (id, events) => fs.writeFileSync(path.join(f.jobsDir, `${id}.events.jsonl`),
    events.map(event => JSON.stringify({ ...event, t: tstamp })).join('\n'));
  const usage = [
    { kind: 'usage', inputTokens: 16_000_000, outputTokens: 1000 },
    { kind: 'finish', usage: { inputTokens: 40_000, outputTokens: 100 } },
    { kind: 'finish', usage: { inputTokens: 100_000, outputTokens: 1000 } },
  ];
  f.claude('native');
  write('pipeline', [
    { kind: 'start' }, { kind: 'session', sessionId: 'native' },
    { kind: 'finish', usage: { inputTokens: 80_000 } },
    { kind: 'start' }, ...usage,
  ]);
  write('mirror', [{ kind: 'start', record: 'job' }, { kind: 'start', mirror: true }, ...usage]);
  write('active', [{ kind: 'start' }, { kind: 'usage', inputTokens: 18_000_000, runUsage: { inputTokens: 10_000 } }]);
  assert.equal(f.check().metrics.unloggedJobTokens1h, 111_000);
  assert.equal(f.check().tripped, false);
  write('actual-overrun', [{ kind: 'start' }, { kind: 'finish', usage: { inputTokens: 16_000_000 } }]);
  assert.equal(f.check().tripped, true);
});

test('unlogged job usage excludes cached input tokens from the hourly token burn', t => {
  const f = breakerFixture(t);
  const tstamp = new Date(f.now - 60_000).toISOString();
  fs.writeFileSync(path.join(f.jobsDir, 'cached-job.events.jsonl'), [
    { kind: 'start', t: tstamp },
    { kind: 'finish', usage: { inputTokens: 16_000_000, cachedInputTokens: 15_900_000, outputTokens: 50_000 }, t: tstamp },
  ].map(event => JSON.stringify(event)).join('\n'));
  const result = f.check();
  assert.equal(result.metrics.unloggedJobTokens1h, 150_000);
  assert.equal(result.tripped, false);
});

test('an interactive session that reads or quotes the marker stays interactive', t => {
  const f = breakerFixture(t);
  const file = path.join(f.claudeHome, 'repo', 'reader.jsonl');
  const at = new Date(f.now - 5 * 60000).toISOString();
  const rows = [
    { type: 'user', timestamp: at, sessionId: 'reader', message: { content: 'why do I keep getting velocity alerts?' } },
    { type: 'user', timestamp: at, sessionId: 'reader', message: { content: [{ type: 'tool_result', content: "export const INTERNAL_JOB_MARKER = '[total-recall:internal-job]';" }] } },
    { type: 'user', timestamp: at, sessionId: 'reader', message: { content: 'what does [total-recall:internal-job] do?' } },
    { type: 'assistant', timestamp: at, sessionId: 'reader', message: { id: 'reader-now', usage: { input_tokens: 10, cache_read_input_tokens: 16000000, output_tokens: 10 } } },
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const result = f.check();
  assert.equal(result.metrics.tokens1h, 0);
  assert.equal(result.metrics.interactiveTokens1h, 20);
  assert.equal(result.tripped, false);
});

test('a marker-tagged session started outside Metaharness still counts as internal work', t => {
  const f = breakerFixture(t);
  f.claude('core-review', { input: 16000000, prompt: '[total-recall:internal-job]\nreview' });
  const result = f.check();
  assert.equal(result.metrics.tokens1h, 16000070);
  assert.equal(result.metrics.interactiveTokens1h, 0);
  assert.equal(result.tripped, true);
});

test('a runaway incident keeps one alert identity until sustained recovery', async () => {
  let state = null;
  const store = { read: () => state, write: value => { state = value; } };
  const leases = new MemoryLeaseStore();
  const alerts = [];
  const notify = async alert => { alerts.push(alert); return { ok: alerts.length > 1 }; };
  const observe = (tripped, minute, dryRun = false) => observeVelocityIncident(tripped, { title: 'fixture' }, {
    store, leases, notify, now: minute * 60_000, dryRun,
  });
  await observe(true, 0);
  await observe(true, 15);
  assert.equal(alerts[1].eventId, alerts[0].eventId, 'retrying delivery uses the original incident id');
  await observe(false, 50);
  await observe(true, 55);
  assert.equal(alerts.length, 2, 'a brief dip cannot reopen the incident');
  await observe(false, 60);
  await observe(false, 75);
  assert.equal(state, null);
  await observe(true, 76, true);
  assert.equal(state, null, 'a dry run never opens an incident');
  assert.equal(alerts[2].dryRun, true);
  await observe(true, 76);
  assert.notEqual(alerts[3].eventId, alerts[0].eventId);
});
