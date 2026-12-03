import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { configDir } from '../src/paths.mjs';
import { jobForBranch, jobSummary, resolveJob } from '../src/jobs.mjs';

const UUID = '02ef54ae-05e0-4a4d-a812-d0c2b659209a';

test('a dispatch branch or its UUID resolves to the owning job, its title and its state', t => {
  const directory = path.join(configDir(), 'jobs');
  fs.mkdirSync(directory, { recursive: true });
  const id = 'request-branchlookup', other = 'session-branchlookup';
  const files = [`${id}.log`, `${id}.session.json`, `${other}.session.json`].map(name => path.join(directory, name));
  t.after(() => files.forEach(file => fs.rmSync(file, { force: true })));
  fs.writeFileSync(files[0], `${JSON.stringify({ job: id, pid: 1, operation: 'dispatch', startedAt: '2026-12-03T00:00:00Z', title: 'Total Recall: Fix it', repo: 'total-recall' })}\n`);
  fs.writeFileSync(files[1], JSON.stringify({ workspace: '/w', branch: `meta-harness/dispatch-${UUID}` }));
  fs.writeFileSync(files[2], JSON.stringify({ workspace: '/w', branch: 'meta-harness/fork-11111111-2222-3333-4444-555555555555' }));

  for (const target of [UUID, `dispatch-${UUID}`, `meta-harness/dispatch-${UUID}`, `origin/meta-harness/dispatch-${UUID}`, UUID.slice(0, 8)]) {
    assert.equal(jobForBranch(target)?.id, id, target);
    assert.equal(resolveJob(target).id, id, target);
  }
  assert.equal(jobForBranch('meta-harness/fork-11111111-2222-3333-4444-555555555555').id, other);
  assert.equal(jobForBranch('99999999-0000-0000-0000-000000000000'), null);
  assert.throws(() => resolveJob('99999999-0000-0000-0000-000000000000'), /No job log matches/);

  assert.deepEqual(jobSummary(id), { id, title: 'Total Recall: Fix it', operation: 'dispatch', repo: 'total-recall',
    startedAt: '2026-12-03T00:00:00Z', branch: `meta-harness/dispatch-${UUID}`, finished: false });
  fs.appendFileSync(files[0], `${JSON.stringify({ ok: true, branch: `meta-harness/dispatch-${UUID}` })}\n`);
  assert.equal(jobSummary(id).finished, true);
  assert.equal(jobSummary(id).ok, true);
});
