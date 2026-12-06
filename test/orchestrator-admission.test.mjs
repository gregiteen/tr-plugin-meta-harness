import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { orchestrationJob, finishOrchestrationJob, startOrchestrationJob } from '../src/usage-queue.mjs';
import { addOrchestrationContext, orchestrationImprovements } from '../src/usage-queue.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';
import { searchContext } from '../src/job-context.mjs';

const cli = new URL('../cli.mjs', import.meta.url).href;

function call(args, { worker = false } = {}) {
  return spawnSync(process.execPath, ['--input-type=module', '-e',
    `const { run } = await import(${JSON.stringify(cli)});
    await run(${JSON.stringify(['node', 'total-recall', 'meta-harness', ...args])});`],
  { encoding: 'utf8', env: worker ? { ...process.env, TR_META_HARNESS_RUN: '1' } : process.env });
}

test('the public CLI refuses direct execution before reading stdin or resolving a worker', () => {
  for (const args of [
    ['dispatch', '--stdin', '--background'], ['route', 'test', '--execute'],
    ['coordinate', 'test', '--execute'], ['review', 'HEAD'], ['fork', 'missing'],
    ['resume', 'missing', 'test'], ['process', 'spawn', 'codex', 'test'], ['run-command', '--stdin'],
  ]) {
    const result = call([...args, '--json']);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result.stdout).failureKind, 'orchestrator-required', args.join(' '));
  }
});

test('managed workers cannot submit through the orchestrator or a worker command', () => {
  for (const args of [['orchestrate', 'test', '--execute'], ['dispatch', '--stdin']]) {
    const result = call([...args, '--json'], { worker: true });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result.stdout).failureKind, 'worker-submission');
  }
});

test('CLI help remains available without attempting admission', () => {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { run } = await import(${JSON.stringify(cli)});
    await run(['node', 'total-recall', 'meta-harness', 'dispatch', '--help']);`], { encoding: 'utf8' });
  assert.match(out, /Submit managed jobs with orchestrate/);
});

test('parent records retain original identity for retry, blocker and assigned owner', async () => {
  for (const [id, outcome, expected] of [
    ['parent-retry', { failureKind: 'quota', recoverable: true, resetsAt: '2030-01-01T00:00:00Z' }, 'retry'],
    ['parent-blocked', { failureKind: 'not-ready' }, 'blocker'],
    ['parent-owned', { failureKind: 'agent' }, 'owner'],
  ]) {
    await startOrchestrationJob(id, 'Check failure disposition', process.cwd(), {});
    await finishOrchestrationJob(id, { ...outcome, ok: false, error: 'Observed failure' });
    const readback = await orchestrationJob(id);
    assert.equal(readback.failureDisposition.jobId, id);
    assert.equal(readback.failureDisposition.kind, expected);
    assert.equal(readback.failureDisposition.code, outcome.failureKind);
    assert.equal(readback.failureDisposition.reason, 'Observed failure');
    assert.equal(readback.failureHistory.length, 1);
    assert.equal(readback.failureHistory[0].jobId, id);
    assert.equal(readback.failureDisposition.owner, expected === 'owner' ? 'Metaharness operator' : undefined);
    assert.equal(readback.failureDisposition.retryAt, outcome.resetsAt);
  }
});

test('missing required inputs produce an improvement idea before planner launch', async () => {
  const id = 'parent-missing-input';
  const result = await orchestrateGoal('Verify the change', { execute: true, orchestrationId: id,
    configuration: {}, intake: { inputs: '["missing-orchestration-input.txt"]' },
    dispatchFn: () => assert.fail('The planner must not run') });
  assert.deepEqual(result.missingPaths, ['missing-orchestration-input.txt']);
  assert.equal(result.failureDisposition.kind, 'blocker');
  assert.equal(result.performance.plannerLaunches, 0);
  const idea = (await orchestrationImprovements(process.cwd())).find(entry => entry.code === 'missing-input');
  assert.deepEqual(idea.sourceJobIds, [id]);
  const report = call(['orchestration-performance', '--limit', '1', '--json']);
  assert.equal(report.status, 0, report.stderr);
  const performance = JSON.parse(report.stdout);
  assert.equal(performance.attempts, 1);
  assert.equal(performance.durationMs.planningMs.samples, 0);
  assert.equal(performance.failures['missing-input'], 1);
});

test('an impossible independent-review profile stops before the planner spends a turn', async () => {
  const result = await orchestrateGoal('Verify the change', { execute: true, orchestrationId: 'parent-review-profile',
    configuration: { routingProfiles: JSON.stringify({ default: [{ harness: 'codex', model: 'worker' }],
      review: [{ harness: 'codex', model: 'reviewer' }] }) },
    dispatchFn: () => assert.fail('The planner must not run') });
  assert.equal(result.failureDisposition.code, 'independent-review');
  assert.equal(result.performance.plannerLaunches, 0);
});

test('a running parent accepts bounded Search evidence and keeps the same record', async () => {
  const id = 'parent-with-context';
  await startOrchestrationJob(id, 'Work in progress', process.cwd(), {});
  const evidence = await searchContext('public docs', process.cwd(), async () => ({ results: [
    { url: 'javascript:alert(0)', content: 'invalid' },
    { url: 'https://example.com/guide', content: 'A sourced note', title: 'Guide' },
  ] }));
  assert.equal(evidence.sources.length, 1);
  await addOrchestrationContext(id, evidence);
  await addOrchestrationContext(id, evidence);
  const update = call(['job-context', id, '--note', 'A second observation', '--json']);
  assert.equal(update.status, 0, update.stderr);
  assert.deepEqual(JSON.parse(update.stdout), { ok: true, job: id, contextEntries: 2 });
  assert.equal((await orchestrationJob(id)).contextEvidence[0].sources[0].url, 'https://example.com/guide');
  await finishOrchestrationJob(id, { ok: true });
  assert.equal((await orchestrationJob(id)).contextEvidence.length, 2);
});
