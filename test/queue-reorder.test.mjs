import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import {
  holdHostJob,
  readQueueSnapshot,
  readQueueSummary,
  reorderIncludedJob,
  eligibleRetries,
  cancelIncludedJob,
} from '../src/usage-queue.mjs';
import { createJobsRouter } from '../src/jobs-router.mjs';

const require = createRequire(import.meta.url);
const express = (() => {
  for (const p of ['/opt/homebrew/lib/node_modules/total-recall-brain/package.json', '/Users/gregoryiteen/github/total-recall/package.json']) {
    if (fs.existsSync(p)) return createRequire(p)('express');
  }
  return require('express');
})();

const capacity = { verdict: 'hold', reasons: ['load-per-core-limit'], loadPerCore: 1.5 };

async function seedWaiting(id, workspace, { priority = 'normal', task = `Task ${id}` } = {}) {
  await holdHostJob({
    id,
    task,
    workspace,
    priority,
    replay: { kind: 'orchestrate', task, controls: { priority } },
  }, capacity);
}

test('reorderIncludedJob persists queueRank, respects priority tiers, and governs eligibleRetries drain order', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-reorder-'));
  await seedWaiting('q-a', ws, { priority: 'normal' });
  await seedWaiting('q-b', ws, { priority: 'normal' });
  await seedWaiting('q-c', ws, { priority: 'normal' });

  const before = await readQueueSnapshot();
  assert.deepEqual(before.waiting.map(j => j.id), ['q-a', 'q-b', 'q-c']);
  assert.ok(before.revision);
  const summary = await readQueueSummary({ active: [{ job: 'active-1', title: 'Running task', prompt: 'private' }] });
  assert.equal(summary.revision, before.revision);
  assert.equal(summary.running, 1);
  assert.equal(summary.waiting, 3);
  assert.equal(summary.recent, 0);
  assert.ok(Number.isFinite(Date.parse(summary.observedAt)));
  assert.deepEqual(summary.preview.map(job => job.id), ['q-a', 'q-b', 'q-c']);
  assert.ok(summary.preview.every(job => Object.keys(job).sort().join(',') === 'id,priority,title'));
  assert.doesNotMatch(JSON.stringify(summary), /private|workspace|replay/);

  // Move q-c before q-a with matching expectedRevision
  const moved = await reorderIncludedJob('q-c', { beforeJobId: 'q-a', expectedRevision: before.revision });
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.snapshot.waiting.map(j => j.id), ['q-c', 'q-a', 'q-b']);
  assert.notEqual(moved.snapshot.revision, before.revision);

  // eligibleRetries honors the persisted queueRank order
  const eligible = await eligibleRetries(Date.now() + 10 * 60_000);
  assert.deepEqual(eligible.slice(0, 3), ['q-c', 'q-a', 'q-b']);

  // Promote q-b to mission priority -> jumps ahead of normal jobs
  const promoted = await reorderIncludedJob('q-b', { priority: 'mission', expectedRevision: moved.snapshot.revision });
  assert.equal(promoted.snapshot.waiting[0].id, 'q-b');
  assert.equal(promoted.snapshot.waiting[0].priority, 'mission');

  // Stale expectedRevision returns 409 with latest snapshot
  await assert.rejects(
    reorderIncludedJob('q-a', { targetIndex: 0, expectedRevision: before.revision }),
    err => err.status === 409 && err.code === 'revision-conflict' && Array.isArray(err.snapshot?.waiting)
  );

  // Non-waiting (cancelled) job returns 409
  await cancelIncludedJob('q-a');
  await assert.rejects(
    reorderIncludedJob('q-a', { targetIndex: 0 }),
    err => err.status === 409 && err.code === 'not-waiting'
  );
});

test('GET /api/meta-harness/queue and POST /api/meta-harness/queue/reorder enforce auth, scopes, 409 conflict, and emit jobs event', async () => {
  const events = [];
  const app = express();
  app.use(express.json());
  const requireAuth = (req, res, next) => {
    if (req.headers.authorization !== 'Bearer valid') return res.status(401).json({ error: 'Unauthorized' });
    req.scopes = new Set((req.headers['x-scopes'] || '').split(',').filter(Boolean));
    next();
  };
  const requireScope = scope => (req, res, next) => {
    if (!req.scopes?.has(scope)) return res.status(403).json({ error: `Missing ${scope}` });
    next();
  };
  app.use(createJobsRouter({
    Router: express.Router,
    requireAuth,
    requireScope,
    emitQueueEvent: payload => events.push(payload),
  }));

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    // 401 without auth
    const r401 = await fetch(`${base}/api/meta-harness/queue`);
    assert.equal(r401.status, 401);

    // 403 without jobs:read
    const r403 = await fetch(`${base}/api/meta-harness/queue`, {
      headers: { Authorization: 'Bearer valid', 'x-scopes': 'jobs:write' },
    });
    assert.equal(r403.status, 403);

    // 200 GET queue
    const rGet = await fetch(`${base}/api/meta-harness/queue`, {
      headers: { Authorization: 'Bearer valid', 'x-scopes': 'jobs:read' },
    });
    assert.equal(rGet.status, 200);
    const snap = await rGet.json();
    assert.equal(snap.ok, true);
    assert.ok(snap.waiting.length >= 2);
    const [first, second] = snap.waiting;

    // 403 POST reorder without jobs:write
    const rWrite403 = await fetch(`${base}/api/meta-harness/queue/reorder`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid', 'x-scopes': 'jobs:read', 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: second.id, target_index: 0, expected_revision: snap.revision }),
    });
    assert.equal(rWrite403.status, 403);

    // 200 POST reorder with jobs:write
    const rOk = await fetch(`${base}/api/meta-harness/queue/reorder`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid', 'x-scopes': 'jobs:read,jobs:write', 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: second.id, before_job_id: first.id, expected_revision: snap.revision }),
    });
    assert.equal(rOk.status, 200);
    const reordered = await rOk.json();
    assert.equal(reordered.ok, true);
    assert.equal(reordered.snapshot.waiting[0].id, second.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'queue-reordered');

    // 409 on stale revision
    const rConflict = await fetch(`${base}/api/meta-harness/queue/reorder`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid', 'x-scopes': 'jobs:read,jobs:write', 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: first.id, target_index: 0, expected_revision: snap.revision }),
    });
    assert.equal(rConflict.status, 409);
    const conflictBody = await rConflict.json();
    assert.equal(conflictBody.code, 'revision-conflict');
    assert.ok(conflictBody.snapshot?.revision);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
