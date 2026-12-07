/**
 * `orchestrate` must carry a job-level result schema into every subtask worker and report each subtask's
 * validated result. Its result shape must stay consistent with `route --execute`, so a consumer never has to
 * guess where the deliverable lives. A detached orchestration must accept a caller-reserved job ID.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, orchestrationOptions, parseArguments } from '../cli.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';
import { finishOrchestrationJob, orchestrationJob, startOrchestrationJob } from '../src/usage-queue.mjs';
import { decisionFixture } from './decision-fixture.mjs';

const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-orchestrate-shape-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const SCHEMA = { type: 'object', required: ['pages', 'accepted'], properties: { pages: { type: 'array' }, accepted: { type: 'integer' } } };
const STRUCTURED = { pages: ['index'], accepted: 1 };
const BRANCH = 'meta-harness/route-shape-1-codex';
const COMMIT = 'c'.repeat(40);

/** A plan with one or two subtasks, routed by the injected route engine. */
function fixtures(cwd, { subtasks, seen }) {
  return {
    ...decisionFixture(['codex']), policy: { enabled: false }, notify: false,
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => ({ ok: true, response: JSON.stringify({ title: 'Shape check', subtasks }) }),
    routeFn: async (task, options) => {
      seen.push({ task, resultSchema: options.resultSchema });
      return { ok: true, harness: 'codex', branch: BRANCH, commit: COMMIT, structured: STRUCTURED,
        attempts: [{ harness: 'codex', model: 'codex-fixture-model', ok: true, branch: BRANCH, commit: COMMIT,
          output: 'attempt free text stays out of the durable row' }] };
    },
  };
}

test('orchestrate carries the job result schema into every subtask and reports each structured result', async t => {
  const cwd = tmp(t);
  const seen = [];
  const out = await orchestrateGoal('Collect the wiki pages', {
    cwd, execute: true, resultSchema: SCHEMA,
    ...fixtures(cwd, { seen, subtasks: [{ id: 't1', task: 'Collect pages' }, { id: 't2', task: 'Accept pages', dependsOn: ['t1'] }] }),
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(seen.length, 2);
  for (const call of seen) assert.deepEqual(call.resultSchema, SCHEMA, `${call.task} must receive the job schema`);
  for (const subtask of out.subtasks) {
    assert.deepEqual(subtask.structured, STRUCTURED, subtask.id);
    assert.equal(subtask.harness, 'codex', subtask.id);
    assert.equal(subtask.branch, BRANCH, subtask.id);
    assert.equal(subtask.commit, COMMIT, subtask.id);
    // The attempt projection keeps the field names and drops attempt free text.
    assert.equal(subtask.attempts[0].model, 'codex-fixture-model', subtask.id);
    assert.equal(subtask.attempts[0].output, undefined, subtask.id);
  }
  // A multi-subtask plan keeps its deliverable in subtasks[]; there is no ambiguous top-level mirror.
  assert.equal(out.structured, undefined);
  assert.equal(out.branch, undefined);
});

test('a one-subtask orchestration mirrors the route --execute shape at the top level', async t => {
  const cwd = tmp(t);
  const seen = [];
  const out = await orchestrateGoal('Refresh one wiki', {
    cwd, execute: true, resultSchema: SCHEMA,
    ...fixtures(cwd, { seen, subtasks: [{ id: 't1', task: 'Refresh the wiki' }] }),
  });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.deepEqual(seen[0].resultSchema, SCHEMA);
  assert.equal(out.subtasks[0].structured.accepted, 1);
  // The same names a `route --execute` consumer reads, without unwrapping.
  assert.equal(out.branch, BRANCH);
  assert.equal(out.commit, COMMIT);
  assert.equal(out.harness, 'codex');
  assert.deepEqual(out.structured, STRUCTURED);
  assert.equal(out.attempts[0].harness, 'codex');
});

test('the orchestrate CLI builds the job result schema and reserved key into its options', () => {
  const key = 'd'.repeat(32);
  const { value, has } = parseArguments(['orchestrate', 'task', '--execute', '--result-schema-json', JSON.stringify(SCHEMA),
    '--background-key', key]);
  const options = orchestrationOptions(value, has);
  assert.deepEqual(options.resultSchema, SCHEMA);
  assert.equal(options.execute, true);
  assert.equal(parseArguments(['orchestrate', 'task', '--execute', '--background-key', key]).value('--background-key'), key);
});

test('the durable orchestration row carries each subtask structured result', async () => {
  const id = 'mxstructured0001';
  await startOrchestrationJob(id, 'carry the structure', process.cwd(), {});
  await finishOrchestrationJob(id, { ok: true, executed: true, subtasks: [
    { id: 't1', title: 'Collect pages', ok: true, harness: 'codex', branch: BRANCH, commit: COMMIT, structured: STRUCTURED },
  ] });
  const row = await orchestrationJob(id);
  assert.deepEqual(row.subtasks[0].structured, STRUCTURED);
  assert.equal(row.subtasks[0].harness, 'codex');
});

test('a detached orchestration reserves the caller job id with --background-key', async t => {
  const cwd = tmp(t);
  const key = 'b'.repeat(32);
  const printed = [];
  const log = console.log;
  const previousExitCode = process.exitCode;
  console.log = (...parts) => printed.push(parts.join(' '));
  try {
    await run(['node', 'total-recall', 'meta-harness', 'orchestrate', 'Reserve this job', '--execute',
      '--background', '--background-key', key, '--json']);
  } finally {
    console.log = log;
    process.exitCode = previousExitCode;
  }
  const launch = JSON.parse(printed.find(line => line.trim().startsWith('{')) || 'null');
  assert.equal(launch.job, `request-${key}`, JSON.stringify(launch));
  assert.equal(launch.background, true);
  // The recorded job carries the reserved id, so the caller can follow the same receipt.
  const jobs = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'config', 'meta-harness', 'jobs');
  const record = JSON.parse(fs.readFileSync(path.join(jobs, `request-${key}.log`), 'utf8').split('\n')[0]);
  assert.equal(record.job, `request-${key}`);
  assert.equal(record.operation, 'orchestrate');
});
