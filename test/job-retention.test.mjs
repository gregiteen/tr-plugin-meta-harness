import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruneJobs } from '../src/jobs.mjs';
import { maintainIntegrations } from '../src/maintenance.mjs';

const DAY = 86_400_000;
const now = Date.parse('2026-11-29T12:00:00Z');

function jobsFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'job-retention-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, ageDays, body = '{}') => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, body);
    const time = new Date(now - ageDays * DAY);
    fs.utimesSync(file, time, time);
  };
  return { dir, write, exists: name => fs.existsSync(path.join(dir, name)) };
}

test('pruneJobs reports whole inactive jobs for archival without deleting evidence', t => {
  const f = jobsFixture(t);
  for (const suffix of ['log', 'events.jsonl', 'status.json', 'session.json', 'inbox.jsonl']) f.write(`old-job.${suffix}`, 40);
  f.write('mixed-job.log', 40);
  f.write('mixed-job.events.jsonl', 2);
  f.write('new-job.log', 1);
  f.write('notes.txt', 400);
  const result = pruneJobs({ now, directory: f.dir, isAlive: () => false });
  assert.deepEqual({ removed: result.removed, kept: result.kept, archiveRequired: result.archiveRequired }, { removed: 0, kept: 3, archiveRequired: 1 });
  assert.equal(result.freedBytes, 0);
  assert.ok(result.archiveBytes > 0);
  for (const suffix of ['log', 'events.jsonl', 'status.json', 'session.json', 'inbox.jsonl']) assert.ok(f.exists(`old-job.${suffix}`));
  assert.ok(f.exists('mixed-job.log'), 'a job with any recent file is kept whole');
  assert.ok(f.exists('new-job.log'));
  assert.ok(f.exists('notes.txt'), 'files that are not job records are never touched');
});

test('pruneJobs keeps an old job whose recorded process is still alive', t => {
  const f = jobsFixture(t);
  f.write('running.log', 90);
  f.write('running.pid', 90, '4242\n');
  f.write('session-abc.events.jsonl', 90);
  f.write('session-abc.status.json', 90, JSON.stringify({ pid: 5151 }));
  f.write('dead.log', 90);
  f.write('dead.pid', 90, '6161\n');
  const alive = new Set([4242, 5151]);
  const result = pruneJobs({ now, directory: f.dir, isAlive: pid => alive.has(pid) });
  assert.equal(result.removed, 0);
  assert.equal(result.archiveRequired, 1);
  assert.equal(result.kept, 3);
  assert.ok(f.exists('running.log') && f.exists('running.pid'));
  assert.ok(f.exists('session-abc.status.json'));
  assert.ok(f.exists('dead.log') && f.exists('dead.pid'), 'inactive records remain until verified archival');
});

test('pruneJobs tolerates a missing folder and refuses a non-positive retention', t => {
  const f = jobsFixture(t);
  assert.deepEqual(pruneJobs({ now, directory: path.join(f.dir, 'none') }), { ok: true, removed: 0, kept: 0, freedBytes: 0, archiveRequired: 0, archiveBytes: 0 });
  assert.throws(() => pruneJobs({ now, directory: f.dir, retentionDays: 0 }), /positive/);
});

test('maintenance runs job retention as its own step', async () => {
  const calls = [];
  const owners = Object.fromEntries(['setup', 'gates', 'docs', 'jobs'].map(key => [key, async () => { calls.push(key); return { ok: true }; }]));
  const result = await maintainIntegrations({}, owners);
  assert.deepEqual(calls, ['setup', 'gates', 'docs', 'jobs']);
  assert.equal(result.ok, true);
});
