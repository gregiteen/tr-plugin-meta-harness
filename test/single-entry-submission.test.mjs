/**
 * Metaharness is the only entry point for job submissions. These regressions prove the tool layer refuses a
 * direct operator submission from `route --execute`, `coordinate --execute` and `dispatch --stdin`, that the
 * shared guard reports the distinct `submission-bypass` failureKind with the owning command, that the internal
 * orchestrator path still dispatches, and that a full orchestration still runs end to end.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, directSubmissionRefusal } from '../cli.mjs';
import { dispatchWithReceipt } from '../src/dispatch.mjs';
import { runInOrchestratorContext, orchestratorMarker, isOrchestratorContext, requireDispatchAdmission } from '../src/submission-guard.mjs';
import { requireOrchestratorSubmission, SUBMISSION_BYPASS, ORCHESTRATION_COMMAND } from '../src/submission-guard.mjs';
import { OPERATOR_DIRECT_FLAG, OPERATOR_DIRECT_ENV, ORCHESTRATOR_ISSUED_ENV, SUBMISSION, submissionProvenance, submissionRecord } from '../src/submission-guard.mjs';
import { MIGRATION_PENDING_ENV, MIGRATION_PENDING_PRODUCERS, submissionDetail } from '../src/submission-guard.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';
import { decisionFixture } from './decision-fixture.mjs';

const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-single-entry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** Run one CLI invocation in-process and read the single JSON result it prints. */
async function cli(args, { stdin } = {}) {
  const printed = [];
  const log = console.log;
  const readFileSync = fs.readFileSync;
  const previousExitCode = process.exitCode;
  console.log = (...parts) => printed.push(parts.join(' '));
  if (stdin !== undefined) fs.readFileSync = (fd, ...rest) => (fd === 0 ? stdin : readFileSync(fd, ...rest));
  try {
    await run(['node', 'total-recall', 'meta-harness', ...args]);
  } finally {
    console.log = log;
    fs.readFileSync = readFileSync;
    // A refused invocation sets exitCode 1; the test process must not inherit it.
    process.exitCode = previousExitCode;
  }
  return JSON.parse(printed.find(line => line.trim().startsWith('{')) || 'null');
}

test('a direct route --execute is refused with the shared submission-bypass guard', async () => {
  const result = await cli(['route', 'do the work', '--execute', '--json']);
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, SUBMISSION_BYPASS);
  assert.equal(result.launchPrevented, true);
  assert.equal(result.operatorAction, ORCHESTRATION_COMMAND);
  assert.match(result.error, /orchestrate/);
});

test('a direct coordinate --execute is refused with the shared submission-bypass guard', async () => {
  const result = await cli(['coordinate', 'do the work', '--execute', '--json']);
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, SUBMISSION_BYPASS);
  assert.equal(result.operatorAction, ORCHESTRATION_COMMAND);
});

test('a direct dispatch is refused even with a valid stdin request', async () => {
  const result = await cli(['dispatch', '--stdin', '--json'], {
    stdin: JSON.stringify({ agent: 'codex', cwd: process.cwd(), prompt: 'do the work', permissions: { read: true } }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, SUBMISSION_BYPASS);
  assert.equal(result.operatorAction, ORCHESTRATION_COMMAND);
});

test('a direct dispatch --background is refused before it opens a job log', async () => {
  const result = await cli(['dispatch', '--stdin', '--background', '--json'], {
    stdin: JSON.stringify({ agent: 'codex', cwd: process.cwd(), prompt: 'do the work', permissions: { read: true } }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, SUBMISSION_BYPASS);
});

test('the shared guard is one check: route, coordinate and dispatch all read the same refusal', async () => {
  for (const operation of ['route', 'coordinate', 'dispatch']) {
    const refusal = requireOrchestratorSubmission({ operation });
    assert.equal(refusal.failureKind, SUBMISSION_BYPASS, operation);
    assert.equal(refusal.operatorAction, ORCHESTRATION_COMMAND, operation);
  }
  // Inside the orchestrator context the same guard admits the launch.
  await runInOrchestratorContext(async () => {
    assert.equal(requireOrchestratorSubmission({ operation: 'route' }), true);
    assert.ok(orchestratorMarker());
  });
});

test('concurrent independent requests never inherit or exchange orchestration authority', async () => {
  let release, firstMarker;
  const first = runInOrchestratorContext(async () => {
    firstMarker = orchestratorMarker();
    await new Promise(resolve => { release = resolve; });
    assert.equal(requireDispatchAdmission(firstMarker), true);
  });
  try {
    assert.equal(isOrchestratorContext(), false);
    assert.equal(orchestratorMarker(), null);
    assert.equal(requireDispatchAdmission(firstMarker), false);
    assert.equal(requireOrchestratorSubmission({ operation: 'dispatch', env: {} }).failureKind, SUBMISSION_BYPASS);
    await runInOrchestratorContext(async () => {
      const own = orchestratorMarker();
      assert.notEqual(own, firstMarker);
      assert.equal(requireDispatchAdmission(firstMarker), false);
      await runInOrchestratorContext(async () => assert.equal(requireDispatchAdmission(own), true));
    });
  } finally { release(); await first; }
  assert.equal(requireDispatchAdmission(firstMarker), false);
});

test('callbacks surviving success or failure cannot reuse a settled owner', async () => {
  for (const fail of [false, true]) {
    let finish, late;
    const trigger = new Promise(resolve => { finish = resolve; });
    const run = runInOrchestratorContext(async () => {
      const marker = orchestratorMarker();
      late = trigger.then(() => ({ active: isOrchestratorContext(), admitted: requireDispatchAdmission(marker), marker: orchestratorMarker() }));
      if (fail) throw new Error('fixture failure');
    });
    if (fail) await assert.rejects(run, /fixture failure/); else await run;
    finish();
    assert.deepEqual(await late, { active: false, admitted: false, marker: null });
  }
});

test('dispatchWithReceipt refuses a submission that carries no private orchestrator marker', async () => {
  const result = await dispatchWithReceipt({ agent: 'codex', cwd: process.cwd(), prompt: 'do the work' },
    { dispatchFn: async () => { throw new Error('the engine must not launch'); } });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, SUBMISSION_BYPASS);
  assert.equal(result.launchPrevented, true);
  assert.equal(result.operatorAction, ORCHESTRATION_COMMAND);
});

test('an orchestrator-internal dispatch is allowed and reaches the engine', async () => {
  const seen = [];
  const result = await runInOrchestratorContext(() => dispatchWithReceipt(
    { agent: 'codex', cwd: process.cwd(), prompt: 'do the work' },
    { dispatchFn: async request => { seen.push(request.agent); return { ok: true, response: 'done' }; },
      record: async () => ({ id: 'receipt-fixture' }), usagePolicy: async () => ({ enabled: false }) }));
  assert.equal(seen.length, 1);
  assert.equal(result.ok, true);
  assert.equal(result.receiptId, 'receipt-fixture');
});

test('a full orchestration still runs end to end inside the orchestrator context', async t => {
  const dir = tmp(t);
  const dispatched = [];
  const out = await orchestrateGoal('Upgrade two plugins in parallel', {
    cwd: dir,
    execute: true,
    notify: false,
    ...decisionFixture(['codex', 'agy']),
    modelValidator: () => ({ ok: true, source: 'catalog' }),
    dispatchFn: async () => ({
      ok: true,
      response: JSON.stringify({
        title: 'Upgrade DSH and Alerts Homes',
        subtasks: [
          { id: 't1', title: 'DSH: Upgrade Home', cwd: dir, task: 'Upgrade DSH', dependsOn: [] },
          { id: 't2', title: 'Alerts: Upgrade Home', cwd: dir, task: 'Upgrade Alerts', dependsOn: [] },
        ],
      }),
    }),
    routeFn: async (task, opts) => {
      // The orchestration reached its own routed engine, which runs inside the orchestrator context.
      assert.ok(orchestratorMarker(), 'the orchestration must hold the internal marker');
      dispatched.push(task);
      return { ok: true, branch: `meta-harness/${task.toLowerCase().replace(/\s+/g, '-')}`, commit: 'deadbeef' };
    },
  });
  assert.equal(out.ok, true);
  assert.equal(out.title, 'Upgrade DSH and Alerts Homes');
  assert.equal(out.subtasks.length, 2);
  assert.ok(dispatched.includes('Upgrade DSH'));
  assert.ok(dispatched.includes('Upgrade Alerts'));
});

test('direct continuations are refused before any local reservation or job record', async () => {
  const directory = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'config', 'meta-harness');
  const { PluginStateStore } = await import('../src/ssss-store.mjs');
  const snapshot = () => {
    const store = new PluginStateStore(path.join(directory, 'host-admission.json'), 'meta-harness');
    const reservations = store.read([]);
    const jobs = path.join(directory, 'jobs');
    return { reservations, version: store.version, jobs: fs.existsSync(jobs) ? fs.readdirSync(jobs).sort() : [] };
  };
  const before = snapshot();
  for (const args of [['resume', 'mxabc12345', 'Continue'], ['fork', 'mxabc12345'], ['usage-retry', 'mxabc12345']]) {
    for (const extra of [[], ['--background']]) {
      const result = await cli([...args, ...extra, '--json']);
      assert.equal(result.failureKind, SUBMISSION_BYPASS);
      assert.equal(result.launchPrevented, true);
    }
  }
  for (const operation of ['route', 'coordinate']) {
    for (const extra of [[], ['--background']]) {
      const result = await cli([operation, '--execute', ...extra, '--json']);
      assert.equal(result.failureKind, SUBMISSION_BYPASS);
      assert.equal(result.job, undefined);
    }
  }
  assert.deepEqual(snapshot(), before);
});

test('a direct resume, fork or usage-retry is refused from a chat context', async () => {
  for (const args of [['resume', 'mxabc12345', 'Continue the work', '--json'],
    ['fork', 'mxabc12345', '--json'], ['usage-retry', 'mxabc12345', '--json']]) {
    const result = await cli(args);
    assert.equal(result.ok, false, args.join(' '));
    assert.equal(result.failureKind, SUBMISSION_BYPASS, args.join(' '));
    assert.equal(result.launchPrevented, true, args.join(' '));
    assert.equal(result.operatorAction, ORCHESTRATION_COMMAND, args.join(' '));
  }
});

test('the refusal names the orchestrate command and the retired operator hatch', async () => {
  const result = await cli(['dispatch', '--stdin', '--json'], {
    stdin: JSON.stringify({ agent: 'codex', cwd: process.cwd(), prompt: 'do the work' }),
  });
  assert.equal(result.failureKind, SUBMISSION_BYPASS);
  assert.match(result.error, /orchestrate "<task>" --execute --json/);
  assert.match(result.error, /single entry point/);
  assert.match(result.error, /--operator-direct/);
  assert.match(result.error, /no longer admit/);
});

test('the sanctioned arms are never refused: orchestrate, planning reads and review', () => {
  assert.equal(directSubmissionRefusal('orchestrate', ['orchestrate', 'do it', '--execute']), null);
  assert.equal(directSubmissionRefusal('route', ['route', 'do it']), null);
  assert.equal(directSubmissionRefusal('coordinate', ['coordinate', 'do it']), null);
  assert.equal(directSubmissionRefusal('review', ['review', 'HEAD~1..HEAD']), null);
  assert.ok(directSubmissionRefusal('route', ['route', 'do it', '--execute']));
  assert.ok(directSubmissionRefusal('coordinate', ['coordinate', 'do it', '--execute']));
  assert.ok(directSubmissionRefusal('fork', ['fork', 'mxabc12345']));
});

test('manual-only mode refuses automatic submissions and stops the usage drain', async t => {
  const prior = process.env.TR_PLUGIN_CONFIG;
  process.env.TR_PLUGIN_CONFIG = JSON.stringify({ manualOrchestrationOnly: true });
  t.after(() => {
    if (prior === undefined) delete process.env.TR_PLUGIN_CONFIG;
    else process.env.TR_PLUGIN_CONFIG = prior;
  });
  const automatic = await cli(['orchestrate', 'scheduled work', '--execute', '--background', '--json']);
  assert.equal(automatic.failureKind, 'manual-orchestration-only');
  assert.equal(automatic.launchPrevented, true);
  assert.equal((await cli(['usage-drain', '--json'])).status, 'idle');
  const direct = await orchestrateGoal('automatic in-process work');
  assert.equal(direct.failureKind, 'manual-orchestration-only');
  const { retryIncludedJob } = await import('../src/usage-queue.mjs');
  assert.equal((await retryIncludedJob('no-live-retry')).failureKind, 'manual-orchestration-only');
  const { runJobAction } = await import('../src/jobs-service.mjs');
  await assert.rejects(runJobAction('orchestrate-placement', {}), { status: 403 });
  const missingTask = await cli(['orchestrate', '--manual', '--json']);
  assert.match(missingTask.error, /requires a task description/);
});

test('the named authorizations admit a submission and are recorded in the job receipt', async () => {
  // A bare context is refused, and so is the retired operator hatch in both spellings.
  assert.equal(submissionProvenance({ args: [], env: {} }), null);
  assert.equal(submissionProvenance({ args: ['usage-retry', 'x', OPERATOR_DIRECT_FLAG], env: {} }), null);
  assert.equal(submissionProvenance({ args: [], env: { [OPERATOR_DIRECT_ENV]: '1' } }), null);
  // The orchestrator-issued context for a child process or mesh peer.
  assert.equal(submissionProvenance({ args: [], env: { [ORCHESTRATOR_ISSUED_ENV]: '1' } }), SUBMISSION.ORCHESTRATOR_ISSUED);
  // Only the cross-process channel appears in the receipt; the in-process orchestrator is the normal path.
  assert.deepEqual(submissionRecord(SUBMISSION.ORCHESTRATOR), {});
  assert.deepEqual(submissionRecord(SUBMISSION.ORCHESTRATOR_ISSUED), { submission: 'orchestrator-issued' });
  // The retired hatch no longer clears the CLI arm: the orchestrator is the only entry point.
  const refused = await cli(['usage-retry', 'mx0000000000', OPERATOR_DIRECT_FLAG, '--json']);
  assert.equal(refused.failureKind, SUBMISSION_BYPASS);
  assert.equal(refused.operatorAction, ORCHESTRATION_COMMAND);
  const issued = await cli(['usage-retry', 'mx0000000000', '--orchestrator-issued', '--json']);
  assert.notEqual(issued.failureKind, SUBMISSION_BYPASS);
  // The job receipt records the authorization, so a cross-process claim is never silent.
  assert.deepEqual(receiptSubmissions(), ['orchestrator-issued']);
});

test('a reviewed migration-pending producer clears only its own arm and is recorded by name', () => {
  const env = { [MIGRATION_PENDING_ENV]: 'skill-manager-gap-fix' };
  // The release gate still lists this producer, so its own arm is admitted.
  assert.equal(MIGRATION_PENDING_PRODUCERS['skill-manager-gap-fix'].arm, 'dispatch');
  assert.equal(directSubmissionRefusal('dispatch', ['dispatch', '--stdin'], env), null);
  // The receipt names the producer, so the still-unmigrated path stays attributable.
  assert.equal(submissionProvenance({ args: [], env, operation: 'dispatch' }), SUBMISSION.MIGRATION_PENDING);
  assert.deepEqual(submissionDetail({ env, operation: 'dispatch' }),
    { submission: 'migration-pending', migrationPending: 'skill-manager-gap-fix' });
  assert.deepEqual(submissionRecord(SUBMISSION.MIGRATION_PENDING, { producer: 'skill-manager-gap-fix' }),
    { submission: 'migration-pending', migrationPending: 'skill-manager-gap-fix' });
  // An undeclared id, another arm and no declaration at all keep the orchestrator requirement.
  assert.ok(directSubmissionRefusal('dispatch', ['dispatch', '--stdin'], { [MIGRATION_PENDING_ENV]: 'unknown-producer' }));
  assert.ok(directSubmissionRefusal('fork', ['fork', 'mxabc12345'], env));
  assert.ok(directSubmissionRefusal('dispatch', ['dispatch', '--stdin'], {}));
  // The declaration is not a general escape hatch: without a match the provenance stays null.
  assert.equal(submissionProvenance({ args: [], env: {}, operation: 'dispatch' }), null);
});

test('the migration-pending announcement names the producer and its owner', async () => {
  const written = [];
  const write = process.stderr.write;
  process.stderr.write = chunk => { written.push(String(chunk)); return true; };
  try {
    assert.equal(requireOrchestratorSubmission({ operation: 'dispatch', env: { [MIGRATION_PENDING_ENV]: 'skill-manager-gap-fix' } }), true);
  } finally {
    process.stderr.write = write;
  }
  const announcement = JSON.parse(written.join('').trim().split('\n').find(Boolean));
  assert.equal(announcement.warning, 'migration-pending-submission');
  assert.equal(announcement.producer, 'skill-manager-gap-fix');
  assert.equal(announcement.owner, 'tr-plugin-skill-manager');
  assert.match(announcement.message, /orchestrate/);
});

/** The `submission` field of every job record this test started in the isolated store. */
function receiptSubmissions() {
  const jobs = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'config', 'meta-harness', 'jobs');
  return fs.readdirSync(jobs).filter(name => name.endsWith('.log'))
    .map(name => JSON.parse(fs.readFileSync(path.join(jobs, name), 'utf8').split('\n')[0]))
    .filter(record => record.operation === 'usage-retry')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    .map(record => record.submission);
}
