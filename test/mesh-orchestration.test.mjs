import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { portableOrchestration } from '../cli.mjs';
import { decisionFixture } from './decision-fixture.mjs';
import { reserveCapacity } from '../src/capacity.mjs';
import { runJobAction as runAction } from '../src/jobs-service.mjs';
import { runInOrchestratorContext } from '../src/submission-guard.mjs';
const runJobAction = (action, args) => runInOrchestratorContext(() => runAction(action, args));
import { placeMeshOrchestration } from '../src/mesh-orchestration.mjs';
import { observeRemoteJob } from '../src/remote-job.mjs';
import { meshJobId } from '../src/jobs-mesh.mjs';
import { orchestrationJob, orchestrationResult, hostAdmissionJob } from '../src/usage-queue.mjs';
import { orchestrateGoal } from '../src/orchestrator.mjs';
import { discardUnusedMeshCheckout, meshCheckoutPath, provisionMeshCheckout, validPlacementRepository } from '../src/mesh-checkout.mjs';

const healthyDisk = () => ({ limits: { minDiskFreeBytes: 5 * 1024**3 }, disk: { version: 1,
  observedAt: new Date().toISOString(), workspaceFreeBytes: 40 * 1024**3, scratchFreeBytes: 40 * 1024**3 } });

const projectId = '6426db71-e695-4edc-a325-4b711a490920';
const revision = 'a'.repeat(40);
const args = ['orchestrate', 'Implement the approved change.', '--execute', '--priority', 'mission'];
const capacity = (loadPerCore, overrides) => ({
  ok: true, ...healthyDisk(), loadObservedAt: new Date().toISOString(), loadPerCore,
  runningManagedJobs: 0, saturated: false, verdict: 'admit', ...overrides,
});
const fixture = (nodes, transport) => ({
  fleet: async () => ({ nodes }),
  projectIdFor: async () => projectId,
  revisionFor: () => revision,
  transport,
});

test('portable execution preserves local affinity, build gates and exact planning', () => {
  assert.equal(portableOrchestration(args), true);
  for (const flags of [['--node', 'local'], ['--gate'], ['--planner-effort', 'high'], ['--read-only']]) {
    assert.equal(portableOrchestration([...args, ...flags]), false);
  }
});

test('a missing peer schedules a Git checkout without cloning during the workspace probe', async () => {
  const repository = 'https://git.example.test/owner/project.git';
  const key = '8'.repeat(32);
  const identity = { projectId: '00000000-0000-0000-0000-000000000000', revision, repository, key };
  const planned = await runJobAction('workspace', identity);
  assert.deepEqual(planned, { cwd: meshCheckoutPath(`request-${key}`), revision, provision: true });
  assert.equal(fs.existsSync(planned.cwd), false);
  for (const bad of ['file:///etc/repo', 'ext::program', 'https://token@git.example.test/owner/project', 'https://git.example.test/owner/project?token=foo']) {
    assert.equal(validPlacementRepository(bad), false);
    await assert.rejects(runJobAction('workspace', { ...identity, repository: bad }), { status: 400 });
  }
});

test('Git provisioning checks out an exact older commit and cleans only unclaimed source', async t => {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-provision-origin-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const git = (cwd, ...argv) => execFileSync('git', argv, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(source, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(source, 'proof.txt'), 'original');
  git(source, 'add', 'proof.txt');
  const commit = () => git(source, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qam', 'Fixture');
  commit();
  const first = git(source, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(source, 'proof.txt'), 'later');
  commit();
  const id = `request-${'6'.repeat(32)}`;
  const repository = 'https://git.example.test/owner/project.git';
  const run = async (_cli, argv, { cwd }) => {
    const gitArgs = argv.slice(1).map(value => value === repository ? source : value);
    try { git(cwd, ...gitArgs); return { exitCode: 0 }; }
    catch { return { exitCode: 1 }; }
  };
  const checkout = await provisionMeshCheckout(id, { repository, revision: first }, { run });
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), first);
  assert.equal(fs.readFileSync(path.join(checkout, 'proof.txt'), 'utf8'), 'original');
  git(checkout, 'branch', 'retained-work');
  assert.equal(discardUnusedMeshCheckout(id, checkout), false);
  git(checkout, 'branch', '-D', 'retained-work');
  assert.equal(discardUnusedMeshCheckout(id, checkout), true);
  const unknown = `request-${'7'.repeat(32)}`;
  await assert.rejects(provisionMeshCheckout(unknown, { repository, revision: 'f'.repeat(40) }, { run }),
    /exact commit is unavailable/);
  assert.equal(fs.existsSync(meshCheckoutPath(unknown)), false);
});

test('a peer plan cannot send a subtask to a different checkout', async () => {
  const cwd = fs.realpathSync(process.cwd());
  const result = await orchestrateGoal('Work only in the registered project.', {
    cwd, execute: true, placementWorkspace: cwd,
    checkpoint: { plan: { title: 'Fixture', subtasks: [
      { id: 'outside', title: 'Wrong workspace', cwd: os.tmpdir(), task: 'Outside the admitted checkout.' },
    ] } },
    routeFn: async () => assert.fail('No worker should launch outside the admitted checkout.'),
  });
  assert.equal(result.failureKind, 'placement-workspace');
  assert.equal(result.launchPrevented, true);
});

test('a destination with no launchable planner returns a terminal prelaunch refusal', async () => {
  const cwd = fs.realpathSync(process.cwd());
  const id = 'mesh-fixture-model-refusal';
  const result = await orchestrateGoal('Work only in the registered project.', {
    ...decisionFixture(['codex']),
    cwd, execute: true, orchestrationId: id, placementWorkspace: cwd,
    policy: { enabled: false },
    modelValidator: () => ({ ok: false, reason: 'Model unavailable' }),
    dispatchFn: async () => assert.fail('A refused model should never launch'),
  });
  assert.equal(result.failureKind, 'peer-admission');
  assert.equal(result.admissionFailure, 'model');
  const saved = await orchestrationJob(id);
  assert.equal(saved.status, 'failed');
  assert.equal(orchestrationResult(saved).launchPrevented, true);
});

test('uses fresh capacity and exact peer workspaces, then advances after a destination reservation refusal', async () => {
  const offered = [];
  const workspaceChecks = [];
  let accepted;
  const options = fixture([
    { node: 'self', self: true, capacity: capacity(0.01) },
    { node: 'room', capacity: capacity(0.61) },
    { node: 'laptop', capacity: capacity(0.31) },
    { node: 'wrong-checkout', capacity: capacity(0.12) },
    { node: 'stale', capacity: capacity(0.08, { loadObservedAt: new Date(Date.now() - 180_000).toISOString() }) },
    { node: 'held', capacity: capacity(0.02, { verdict: 'hold' }) },
  ], async (action, body, node) => {
    if (action === 'workspace') {
      workspaceChecks.push(node);
      assert.deepEqual(body, { projectId, revision });
      return { cwd: `/work/${node}`, revision: node === 'wrong-checkout' ? 'b'.repeat(40) : revision };
    }
    if (action === 'orchestrate-placement') {
      offered.push(node);
      assert.deepEqual(body.args, args);
      if (node === 'laptop') {
        accepted = { node, job: `request-${body.key}`, capacity: false };
      } else {
        accepted = { node, job: `request-${body.key}`, capacity: true };
      }
      return { ok: true, background: true, job: accepted.job };
    }
    assert.equal(action, 'events');
    assert.equal(body.id, meshJobId(accepted.node, accepted.job));
    const result = accepted.capacity ? { ok: true, commit: 'verified' } :
      { ok: false, launchPrevented: true, failureKind: 'host-capacity', error: 'The destination filled.' };
    return { snapshot: { job_id: body.id }, frames: [{ type: 'result', data: { seq: 1, result } }] };
  });
  const result = await placeMeshOrchestration(args, '/source/repo', options);
  assert.deepEqual(workspaceChecks.sort(), ['laptop', 'room', 'wrong-checkout']);
  assert.deepEqual(offered, ['laptop', 'room']);
  assert.equal(result.ok, true);
  assert.equal(result.execution.node, 'room');
  assert.equal(result.execution.remoteJob, accepted.job);
  assert.equal(result.commit, 'verified');
});

test('an ambiguous peer launch preserves the receipt and prevents another placement', async () => {
  const offered = [];
  const result = await placeMeshOrchestration(args, '/source/repo', fixture([
    { node: 'first', capacity: capacity(0.1) },
    { node: 'second', capacity: capacity(0.2) },
  ], async (action, _body, node) => {
    if (action === 'workspace') return { cwd: `/work/${node}`, revision };
    offered.push(node);
    throw new Error('Connection interrupted after send.');
  }));
  assert.deepEqual(offered, ['first']);
  assert.equal(result.failureKind, 'transport');
  assert.equal(result.fallbackSafe, undefined);
  assert.match(result.follow, /watch request-[0-9a-f]{32} --node first/);
});

test('mesh placement keeps a dirty origin on the existing local admission path', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-placement-origin-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...argv) => execFileSync('git', argv, { cwd, encoding: 'utf8' });
  git('init', '-q');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Fixture', '--allow-empty');
  fs.writeFileSync(path.join(cwd, 'unsaved-input.md'), 'Origin-only content');
  let fleetReads = 0;
  const result = await placeMeshOrchestration(args, cwd, {
    projectIdFor: async () => projectId,
    fleet: async () => { fleetReads++; return { nodes: [] }; },
  });
  assert.equal(fleetReads, 0);
  assert.equal(result.fallbackSafe, true);
  assert.match(result.reports[0].reason, /uncommitted changes/i);
});

test('mesh placement rechecks the pinned source after peer discovery', async () => {
  let originRevision = revision;
  const actions = [];
  const result = await placeMeshOrchestration(args, '/source/repo', {
    ...fixture([{ node: 'peer', capacity: capacity(0.1) }], async (action) => {
      actions.push(action);
      originRevision = 'b'.repeat(40);
      return { cwd: '/peer/repo', revision };
    }),
    revisionFor: () => originRevision,
  });
  assert.deepEqual(actions, ['workspace']);
  assert.equal(result.fallbackSafe, true);
  assert.match(result.reports[0].reason, /source revision changed/i);
});

test('mesh observation reconnects to the same peer job and resumes its event cursor', async () => {
  const cursors = [];
  const offers = [];
  let job;
  const result = await placeMeshOrchestration(args, '/source/repo', {
    ...fixture([{ node: 'first', capacity: capacity(0.1) }, { node: 'second', capacity: capacity(0.2) }],
      async (action, body, node) => {
        if (action === 'workspace') return { cwd: `/work/${node}`, revision };
        if (action === 'orchestrate-placement') {
          offers.push(node);
          job = `request-${body.key}`;
          return { ok: true, background: true, job };
        }
        assert.equal(action, 'events');
        assert.equal(body.id, meshJobId('first', job));
        cursors.push(body.cursor);
        if (cursors.length === 2) throw Object.assign(new Error('Peer temporarily unavailable.'), { status: 503 });
        const frame = cursors.length === 1
          ? { type: 'event', data: { seq: 12, kind: 'progress' } }
          : { type: 'result', data: { seq: 14, result: { ok: true } } };
        return { snapshot: { job_id: body.id, state: 'running' }, frames: [frame] };
      }),
    observe: request => observeRemoteJob({ ...request, pause: async () => {} }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.execution.remoteJob, job);
  assert.deepEqual(offers, ['first']);
  assert.deepEqual(cursors, [0, 12, 12]);
});

test('the destination verifies the registered revision and refuses a reservation without creating a second queue entry', async t => {
  const checkout = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mh-mesh-checkout-')));
  t.after(() => fs.rmSync(checkout, { force: true, recursive: true }));
  const git = (...argv) => execFileSync('git', argv, { cwd: checkout, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Fixture', '--allow-empty');
  const revision = git('rev-parse', 'HEAD');
  const brainDir = path.join(checkout, '.git', 'fixture-brain');
  fs.mkdirSync(path.join(brainDir, 'memory-vault'), { recursive: true });
  const config = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'config');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'project-registry.json'), JSON.stringify([
    { name: 'fixture', project_id: projectId, path: checkout, brainDir },
  ]));
  const identity = { projectId, revision };
  assert.deepEqual(await runJobAction('workspace', identity), { cwd: checkout, revision });
  await assert.rejects(runJobAction('workspace', { ...identity, revision: '0'.repeat(40) }), { status: 409 });
  await assert.rejects(runJobAction('workspace', { ...identity, projectId: '00000000-0000-0000-0000-000000000000' }), { status: 404 });
  fs.writeFileSync(path.join(checkout, 'uncommitted.txt'), 'Uncommitted input');
  await assert.rejects(runJobAction('workspace', identity), { status: 409 });
  const missing = await runJobAction('workspace', {
    ...identity, key: '9'.repeat(32), repository: 'https://git.example.test/owner/project.git',
  });
  assert.equal(missing.provision, true);
  assert.notEqual(missing.cwd, checkout);
  assert.equal(fs.readFileSync(path.join(checkout, 'uncommitted.txt'), 'utf8'), 'Uncommitted input');
  fs.unlinkSync(path.join(checkout, 'uncommitted.txt'));
  const toggles = path.join(config, 'brain-toggles.json');
  fs.writeFileSync(toggles, JSON.stringify({ [brainDir]: false }));
  await assert.rejects(runJobAction('workspace', {
    ...identity, key: '9'.repeat(32), repository: 'https://git.example.test/owner/project.git',
  }), { status: 409, message: 'The selected brain is switched off.' });
  fs.unlinkSync(toggles);
  const savedConfig = process.env.TR_PLUGIN_CONFIG;
  const savedId = process.env.TR_PLUGIN_ID;
  process.env.TR_PLUGIN_ID = 'meta-harness';
  process.env.TR_PLUGIN_CONFIG = JSON.stringify({ maxManagedJobs: 1 });
  const reservation = await reserveCapacity('fixture-peer-occupied');
  try {
    assert.ok(reservation.release);
    const launch = await runJobAction('orchestrate-placement', { ...identity, args, key: '1'.repeat(32) });
    let status;
    for (let attempt = 0; attempt < 100; attempt++) {
      status = await runJobAction('get', { id: launch.job });
      if (status.result) break;
      await pause(20);
    }
    assert.equal(status.result?.failureKind, 'host-capacity');
    assert.equal(status.result.launchPrevented, true);
    assert.equal(await orchestrationJob(launch.job), null);
    assert.equal(await hostAdmissionJob(launch.job), null);
  } finally {
    await reservation.release?.();
    if (savedConfig === undefined) delete process.env.TR_PLUGIN_CONFIG;
    else process.env.TR_PLUGIN_CONFIG = savedConfig;
    if (savedId === undefined) delete process.env.TR_PLUGIN_ID;
    else process.env.TR_PLUGIN_ID = savedId;
  }
});
