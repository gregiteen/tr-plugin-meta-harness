import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSessionUsageAnalytics } from '../src/telemetry.mjs';
import { evaluateRunawayBreakers, enforceVelocityCircuitBreaker } from '../src/alerts.mjs';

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

test('rolling breaker counts old active sessions, exempts only prioritized interactive cache reads, and still blocks a real spike', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-priority-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const claudeHome = path.join(dir, 'claude');
  const priority = path.join(dir, 'job-search');
  const now = Date.parse('2026-11-17T23:31:00Z');
  const time = minutes => new Date(now - minutes * 60000).toISOString();
  fs.mkdirSync(claudeHome);
  const session = (id, cwd, cache, options = {}) => {
    const rows = [
      { type: 'user', timestamp: time(120), cwd, message: { content: options.prompt || 'work' } },
      { type: 'assistant', timestamp: time(75), cwd, message: { id: id + '-old', usage: { input_tokens: 99000000 } } },
      { type: 'assistant', timestamp: time(5), cwd, message: { id, usage: {
        input_tokens: options.input ?? 20, cache_creation_input_tokens: 30, cache_read_input_tokens: cache, output_tokens: 40,
      } } },
    ];
    fs.writeFileSync(path.join(claudeHome, id + '.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'));
  };
  session('priority', path.join(priority, 'src'), 49000000);
  session('other', priority + '-backup', 1000);
  session('internal', priority, 3000, { prompt: '[total-recall:internal-job]' });
  const inputs = { now, claudeHome, codexHome: path.join(dir, 'codex'), windowMs: 3600000, rollingHour: true, priorityProjects: [priority] };
  const analytics = readSessionUsageAnalytics(inputs);
  const check = evaluateRunawayBreakers({ analytics });
  assert.equal(check.metrics.rawTokens1h, 49004270);
  assert.equal(check.metrics.priorityCacheReads, 49000000);
  assert.equal(check.metrics.tokens1h, 4270);
  assert.equal(check.tripped, false);
  assert.equal(evaluateRunawayBreakers({ analytics: readSessionUsageAnalytics({ ...inputs, priorityProjects: [] }) }).tripped, true);

  session('priority', priority, 49000000, { input: 16000000 });
  const spike = readSessionUsageAnalytics(inputs);
  const alerts = [];
  await assert.rejects(enforceVelocityCircuitBreaker({ analytics: spike, notify: async alert => alerts.push(alert) }), {
    code: 'CIRCUIT_BREAKER_TRIPPED',
  });
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].eventId, /^meta-harness-runaway-/);
});
