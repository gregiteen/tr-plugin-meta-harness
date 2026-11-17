import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSessionUsageAnalytics } from '../src/telemetry.mjs';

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
