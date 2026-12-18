import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { configDir } from '../src/paths.mjs';
import { exactJob, startJob } from '../src/jobs.mjs';
import { appendEvent, tailInbox } from '../src/control.mjs';
import { PluginStateStore } from '../src/ssss-store.mjs';
import { createJobTransport, peerJobCommand } from '../src/jobs-mesh.mjs';
import { createDispatchJob, runJobAction, submitLessonOrchestration } from '../src/jobs-service.mjs';
import { dispatchWithReceipt, runInOrchestratorContext } from './orchestrator-context.mjs';
import { issuePeerJobAdmission } from '../src/peer-admission.mjs';
import { readIncludedPolicy } from '../src/included-usage.mjs';
import { retryIncludedJob } from '../src/usage-queue.mjs';
import { FLEET_ROUTE } from '../src/harness-fleet.mjs';

const ROOT = process.env.TR_PACKAGE_ROOT;
const host = file => import(pathToFileURL(path.join(ROOT, file)).href);
const express = createRequire(path.join(ROOT, 'package.json'))('express');
const base = '/api/meta-harness/jobs';
const checkout = fileURLToPath(new URL('../', import.meta.url));
const httpDeadlineMs = 15_000;

async function http(t) {
  const { enforceLogin } = await host('src/server/auth.mjs');
  enforceLogin();
  const { issueKey } = await host('src/server/keys.mjs');
  const { loadPluginRouters } = await host('src/core/plugin-runtime.mjs');
  const { validatePluginManifest } = await host('src/core/plugin-loader.mjs');
  const manifest = JSON.parse(fs.readFileSync(path.join(checkout, 'plugin.json'), 'utf8'));
  const validation = validatePluginManifest(manifest);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
  const routers = await loadPluginRouters({
    discover: () => [{ id: manifest.id, dir: checkout, manifest, valid: validation.valid }],
    activation: () => ({ enabled: true }),
  });
  const mounts = route => routers.some(router => router.stack.some(layer => layer.route?.path === route));
  assert.ok(mounts(base));
  assert.ok(mounts(FLEET_ROUTE));
  const app = express();
  app.use(express.json(), ...routers);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const tokens = Object.fromEntries(['jobs:read', 'jobs:write', 'chat:write'].map(scope => [scope, issueKey(scope, { scopes: [scope] }).token]));
  const request = (suffix = '', {
    scope = 'jobs:read', method = 'GET', body, headers = {}, signal = AbortSignal.timeout(httpDeadlineMs),
  } = {}) => fetch(
    `http://127.0.0.1:${server.address().port}${base}${suffix}`,
    { method, headers: { ...(scope ? { Authorization: `Bearer ${tokens[scope]}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal },
  );
  return { request, post: (suffix, body, scope = 'jobs:write') => request(suffix, { method: 'POST', body, scope }) };
}

function policy() {
  return new PluginStateStore(path.join(configDir(), 'included-usage.json'), 'meta-harness');
}

function readFrames(body) {
  const chunks = body.trim().split('\n\n').filter(chunk => chunk.startsWith('id:'));
  return chunks.map(chunk => {
    const [id, event, data] = chunk.split('\n');
    return { id: Number(id.slice(4)), type: event.slice(7), data: JSON.parse(data.slice(6)) };
  });
}

test('the declared HTTP router uses host authentication and distinct read and write scopes', async t => {
  const { request, post } = await http(t);
  assert.equal((await request('', { scope: null })).status, 401);
  assert.equal((await request('', { scope: 'jobs:write' })).status, 403);
  assert.equal((await request('/missing-job/events', { scope: 'chat:write' })).status, 403);
  assert.equal((await post('', { prompt: 'Read the project' }, 'jobs:read')).status, 403);
  for (const action of ['reply', 'approve', 'cancel']) {
    assert.equal((await post(`/missing-job/${action}`, {}, 'jobs:read')).status, 403);
  }
  assert.equal((await request('/missing-job')).status, 404);
  assert.equal((await request('/missing-job/events')).status, 404);
  assert.equal((await request('/%2E%2E%2Ffixture')).status, 404);
  assert.equal((await request('?limit=0')).status, 400);
  assert.equal((await request('/missing-job/events', { headers: { 'Last-Event-ID': 'invalid' } })).status, 400);
});

test('HTTP creation refuses paid usage and dispatches through the native background worker', async t => {
  const { request, post } = await http(t);
  assert.equal((await post('', { prompt: 'Read the project' })).status, 403);
  const store = policy();
  store.write({ version: 1, enabled: true, claude: null, openRouter: {
    dsh: { keyName: 'TEST_OPENROUTER_KEY', model: 'test/model' },
  } });
  assert.equal((await post('', { prompt: 'Read the project', agent: 'dsh' })).status, 403);
  for (const body of [
    { prompt: ' ' }, { prompt: 'x', permissions: { write: true } }, { prompt: 'x', cwd: 'relative' },
    { prompt: 'x', node: 'https://untrusted.invalid' }, { prompt: 'x', agent: '../codex' },
  ]) assert.equal((await post('', body)).status, 400, JSON.stringify(body));
  assert.equal((await post('', { prompt: 'x', brain: 'project:no-such-project' })).status, 404);

  // Admission fails before launch on the isolated node, where Claude has no included grant.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-jobs-api-project-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const response = await post('', { prompt: 'Read the project', agent: 'claude', cwd, node: 'local' });
  assert.equal(response.status, 202, await response.clone().text());
  const { job_id: id } = await response.json();
  assert.equal(response.headers.get('location'), `${base}/${id}`);
  const stream = await request(`/${id}/events`);
  const result = readFrames(await stream.text()).at(-1).data.result;
  assert.equal(result.failureKind, 'billing-policy');
  assert.equal(result.launchPrevented, true);
  assert.equal(exactJob(id).result.job, id);
  assert.equal((await request(`/${id.slice(0, -2)}`)).status, 404);
  const detail = await (await request(`/${id}`)).json();
  assert.equal(detail.state, 'failed');
  assert.match(detail.title, /Read the project/);
  const listed = (await (await request('')).json()).jobs.find(job => job.job_id === id);
  assert.equal(listed.title, detail.title);
});

test('Lesson submission accepts current and legacy callers without giving the worker an approval setting', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-lesson-repo-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', cwd]);
  const request = { key: 'a'.repeat(32), cwd, goal: 'Verify command evidence',
    includedPlanOnly: true, autoLand: false, permissions: { read: true, write: true } };
  for (const legacy of [{}, { approvalPolicy: 'operator' }]) {
    const receipt = await submitLessonOrchestration({ ...request, ...legacy }, { lookup: async () => null,
      launch: async (_args, { key, input }) => {
        assert.equal(key, request.key);
        const worker = JSON.parse(input);
        assert.equal(worker.goal, request.goal);
        assert.deepEqual(Object.keys(worker), ['cwd', 'goal', 'lesson']);
        return { ok: true };
      } });
    assert.equal(receipt.ok, true);
  }
});

test('job creation passes the selected workspace, brain context and model and ignores legacy approvals', async () => {
  const selection = { cwd: path.dirname(checkout), layer: 'global' };
  const job = await createDispatchJob({ prompt: 'Send a summary', brain: 'global', model: 'account-model', cwd: checkout, approvalPolicy: 'operator' }, {
    usagePolicy: async () => ({ enabled: true }),
    resolve: (brain, cwd) => {
      assert.equal(brain, 'global');
      assert.equal(cwd, checkout);
      return selection;
    },
    launch: (request, options) => {
      assert.equal(request.agent, 'codex');
      assert.equal(request.cwd, fs.realpathSync(checkout));
      assert.equal(request.model, 'account-model');
      assert.equal(Object.hasOwn(request, 'approvalPolicy'), false);
      assert.equal(request.permissions.write, false);
      assert.equal(options.selection, selection);
      return { job: 'new-job' };
    },
  });
  assert.deepEqual(job, { job_id: 'new-job' });
});

test('HTTP quota retries retain included-only admission and the selected brain context', async () => {
  policy().write({ version: 1, enabled: true, claude: null });
  assert.equal((await readIncludedPolicy()).enabled, true);
  const request = { agent: 'codex', cwd: checkout, contextCwd: path.dirname(checkout), contextLayer: 'global', prompt: 'Queue me' };
  const result = await dispatchWithReceipt(request, { includedUsageOnly: true, role: 'Dispatch',
    admit: async () => ({ ok: false, failureKind: 'quota' }), record: async () => {},
    dispatchFn: () => assert.fail('A quota refusal must not launch'),
  });
  assert.equal(result.queued, true);
  await retryIncludedJob(result.queueId, { dispatch: (retry, options) => {
    assert.equal(retry.contextCwd, request.contextCwd);
    assert.equal(retry.contextLayer, 'global');
    assert.equal(options.includedUsageOnly, true);
    return { ok: true };
  } });
});

test('the live stream delivers status, activity, question, approval and cancellation with replay', async t => {
  const { request, post } = await http(t);
  const id = 'http-control-fixture';
  const script = `
    import { startJob } from ${JSON.stringify(new URL('../src/jobs.mjs', import.meta.url).href)};
    import { tailInbox } from ${JSON.stringify(new URL('../src/control.mjs', import.meta.url).href)};
    const job = startJob('dispatch', {id: ${JSON.stringify(id)}});
    const hold = setInterval(() => {}, 1000);
    const inbox = tailInbox(job, () => true);
    process.on('SIGTERM', async () => {
      clearInterval(hold);
      await inbox.close();
      job.finish({ ok: false, cancelled: true, job: job.job });
    });
    console.log('ready');`;
  const worker = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(worker, 'exit');
  t.after(async () => { if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL'); await exited; });
  const [ready] = await once(worker.stdout, 'data', { signal: AbortSignal.timeout(httpDeadlineMs) });
  assert.equal(String(ready).trim(), 'ready');

  // The live subscription spans separately authenticated controls. Give opening
  // and terminal readback their own deadlines instead of charging control time to the stream.
  const subscription = new AbortController();
  t.after(() => subscription.abort());
  const streamStep = async (label, operation) => {
    const timer = setTimeout(() => subscription.abort(new Error(label)), httpDeadlineMs);
    try { return await operation(); }
    finally { clearTimeout(timer); }
  };
  const stream = await streamStep('Jobs stream did not open', () =>
    request(`/${id}/events`, { signal: subscription.signal }));
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
  const payload = stream.text().then(body => ({ body }), error => ({ error }));
  appendEvent(id, { kind: 'message', text: 'Working' });
  appendEvent(id, { kind: 'question', requestId: 'a-question', text: 'Which option?' });
  appendEvent(id, { kind: 'approval', requestId: 'an-approval', text: 'Approve the build?' });
  assert.equal((await post(`/${id}/approve`, { request_id: 'a-question', value: 'allow' })).status, 409);
  assert.equal((await post(`/${id}/approve`, { request_id: 'an-approval', value: 'other' })).status, 400);
  assert.equal((await post(`/${id}/reply`, { request_id: 'a-question', text: 'Use the first option' })).status, 200);
  assert.equal((await post(`/${id}/reply`, { request_id: 'a-question', text: 'Duplicate reply' })).status, 409);
  assert.equal((await post(`/${id}/approve`, { request_id: 'an-approval', value: 'deny' })).status, 200);
  assert.equal((await post(`/${id}/cancel`)).status, 200);
  const exit = worker.exitCode !== null || worker.signalCode !== null
    ? [worker.exitCode, worker.signalCode]
    : await once(worker, 'exit', { signal: AbortSignal.timeout(httpDeadlineMs) });
  assert.deepEqual(exit, [0, null]);
  const { body, error } = await streamStep('Jobs stream did not finish after cancellation', () => payload);
  if (error) throw error;
  const frames = readFrames(body);
  const snapshots = body.split('\n\n').filter(chunk => chunk.startsWith('event: snapshot\n'))
    .map(chunk => JSON.parse(chunk.split('\n')[1].slice(6)));
  assert.deepEqual(snapshots, [
    { job_id: id, state: 'running', hold_reason: null },
    { job_id: id, state: 'cancelled', hold_reason: null },
  ]);
  assert.ok(['status', 'event', 'question', 'approval', 'result'].every(type => frames.some(frame => frame.type === type)));
  assert.ok(frames.every(({ id: seq, data }, i) => data.job_id === id && data.seq === seq &&
    Date.parse(data.timestamp) > 0 && (i === 0 || seq > frames[i - 1].id)));
  assert.equal(frames.find(frame => frame.type === 'question').data.request_id, 'a-question');
  assert.equal(frames.at(-1).data.result.cancelled, true);
  const invalidCursor = await request(`/${id}/events`, { headers: { 'Last-Event-ID': '1' } });
  assert.equal(invalidCursor.status, 400);
  const last = frames.at(-2).id;
  const resumed = await request(`/${id}/events`, { headers: { 'Last-Event-ID': String(last) } });
  assert.deepEqual(readFrames(await resumed.text()), frames.slice(-1));
  assert.equal((await post(`/${id}/cancel`)).status, 409);
  assert.equal((await post(`/${id}/reply`, { text: 'Too late' })).status, 409);
});

test('the peer launcher loads the declared destination module via the native host', () => {
  const plugins = path.join(process.env.AGENT_DIR, 'remote-plugins');
  fs.mkdirSync(plugins);
  fs.symlinkSync(checkout, path.join(plugins, 'meta-harness'));
  const output = execFileSync('/bin/sh', ['-c', peerJobCommand], {
    env: { ...process.env, TR_RUNTIME_PLUGINS_DIR: plugins }, timeout: 5000, encoding: 'utf8',
    input: JSON.stringify({ action: 'get', args: { id: 'unknown-peer-job' } }),
  });
  assert.deepEqual(JSON.parse(output), { error: 'Job not found.', status: 404 });
});

test('Mesh qualifies peer IDs, forwards controls to the installed owner, and refuses unavailable nodes', async () => {
  const job = startJob('dispatch', { id: 'peer-fixture' });
  try {
    appendEvent(job.job, { kind: 'question', requestId: 'peer-question', text: 'Answer on the peer' });
    const calls = [];
    const mesh = {
      findMeshNode: node => ({ 'peer-a': { hostname: 'peer-a', online: true }, offline: { hostname: 'offline', online: false } })[node],
      execMeshCommand: async (node, command, options) => {
        assert.equal(node, 'peer-a');
        assert.equal(command, peerJobCommand);
        assert.match(command, /^exec node /);
        const { action, args, admission } = JSON.parse(options.input);
        if (action === 'create') assert.ok(admission?.proof);
        calls.push(action);
        const value = action === 'create' ? { job_id: job.job } : await runJobAction(action, args);
        return { success: true, stdout: JSON.stringify({ value }) };
      },
    };
    const transport = createJobTransport({ loadMesh: async () => mesh, local: () => assert.fail('No peer fallback to local'),
      issueAdmission: (target, action, args) => issuePeerJobAdmission(target, action, args, { trust: async () => ({ secret: 'fixture-only', self: 'fixture-origin', known: () => true }) }) });
    const created = await runInOrchestratorContext(() => transport('create', { prompt: 'Start on the peer' }, 'peer-a'));
    assert.equal(created.node, 'peer-a');
    assert.notEqual(created.job_id, job.job);
    const id = created.job_id;
    assert.equal((await transport('get', { id })).job_id, id);
    const batch = await transport('events', { id, cursor: 0 });
    assert.equal(batch.frames.at(-1).data.job_id, id);
    assert.deepEqual(batch.snapshot, { job_id: id, node: 'peer-a', state: 'running', hold_reason: null });
    assert.equal((await transport('reply', { id, command: { requestId: 'peer-question', text: 'Peer answer' } })).ok, true);
    assert.equal((await transport('list', { limit: 100, offset: 0 }, 'peer-a')).jobs.find(row => row.job_id === id).node, 'peer-a');
    await assert.rejects(transport('create', { prompt: 'Start on the peer' }, 'offline'), { status: 503 });
    await assert.rejects(transport('create', { prompt: 'Start on the peer' }, 'not-enrolled'), { status: 404 });
    assert.deepEqual(calls, ['create', 'get', 'events', 'reply', 'list']);
  } finally {
    job.finish({ ok: true });
  }
});

test('an offloaded dispatch keeps its result contract and role, and an unregistered origin uses the global workspace', async () => {
  let launched;
  const resultSchema = { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'] };
  const created = await createDispatchJob({ prompt: 'Review notes.', brain: 'global', agent: 'codex', resultSchema, role: 'Reviewer', offloaded: true }, {
    usagePolicy: async () => ({ enabled: true }),
    resolve: async brain => { assert.equal(brain, 'global'); return { cwd: checkout }; },
    capacityStatus: async () => ({ ok: true, verdict: 'admit', limits: { minDiskFreeBytes: 1 },
      disk: { version: 1, observedAt: new Date().toISOString(), workspaceFreeBytes: 10, scratchFreeBytes: 10 } }),
    launch: async request => { launched = request; return { job: 'offloaded.job' }; },
  });
  assert.equal(created.job_id, 'offloaded.job');
  assert.deepEqual(launched.resultSchema, resultSchema);
  assert.equal(launched.role, 'Reviewer');
  assert.equal(launched.offloaded, true);
  await assert.rejects(createDispatchJob({ prompt: 'Review notes.', brain: 'global', agent: 'codex', offloaded: true }, {
    usagePolicy: async () => ({ enabled: true }), resolve: async () => ({ cwd: checkout }),
    capacityStatus: async () => ({ ok: true, verdict: 'hold', reasons: ['managed-job-limit'] }),
    launch: async () => assert.fail('No process may be submitted to a held destination.'),
  }), { status: 409 });
  await assert.rejects(createDispatchJob({ prompt: 'Review notes.', brain: 'global', role: 'not a valid role!' }, {
    usagePolicy: async () => ({ enabled: true }), resolve: async () => ({ cwd: checkout }), launch: async () => assert.fail('must not launch'),
  }), error => error.status === 400);
  await assert.rejects(createDispatchJob({ prompt: 'Review notes.', brain: 'global', resultSchema: ['not', 'an', 'object'] }, {
    usagePolicy: async () => ({ enabled: true }), launch: async () => assert.fail('must not launch'),
  }), /Invalid result schema/);
  const global = await runJobAction('workspace', { brain: 'global' });
  assert.equal(typeof global.cwd, 'string');
  assert.ok(path.isAbsolute(global.cwd));
  await assert.rejects(runJobAction('workspace', { brain: 'project:other' }), /registered project ID|Unsupported|Invalid/);
});


test('journal replay waits on incomplete writes, reports corrupt records and preserves exact terminal reconnect', async () => {
  const { jobPaths } = await import('../src/control.mjs');
  const { readProgress } = await import('../src/worker.mjs');
  const job = startJob('dispatch', { id: 'partial-journal-fixture' });
  const file = jobPaths(job.job).events;
  try {
    const first = await runJobAction('events', { id: job.job, cursor: 0 });
    let cursor = first.frames.at(-1).data.seq;
    const next = JSON.stringify({ kind: 'message', text: 'completed write' });
    fs.appendFileSync(file, next.slice(0, 12));
    const pending = await runJobAction('events', { id: job.job, cursor });
    assert.equal(pending.frames.length, 0);
    assert.equal(pending.done, false);
    assert.equal(pending.more, false);
    assert.equal(readProgress(file).journalIncomplete, true);
    assert.ok(readProgress(file).events.some(e => e.kind === 'start'));
    fs.appendFileSync(file, next.slice(12) + '\n');
    fs.appendFileSync(file, '{corrupt fixture}\n');
    appendEvent(job.job, { kind: 'message', text: 'after corruption' });
    const replay = await runJobAction('events', { id: job.job, cursor });
    assert.deepEqual(replay.frames.map(f => f.data.kind), ['message','journal-warning','message']);
    assert.equal(replay.frames[1].data.journalIncomplete, true);
    cursor = replay.frames.at(-1).data.seq;
    assert.equal(readProgress(file).events.at(-1).text, 'after corruption');
    job.finish({ ok: true, structured: { verified: true } });
    fs.appendFileSync(file, '{"kind":"interrupted fixture');
    const terminal = await runJobAction('events', { id: job.job, cursor });
    assert.equal(terminal.done, true);
    assert.equal(terminal.frames.at(-2).data.journalIncomplete, true);
    assert.equal(terminal.frames.at(-1).data.result.structured.verified, true);
    const reconnect = await runJobAction('events', { id: job.job, cursor: terminal.frames.at(-2).data.seq });
    assert.deepEqual(reconnect.frames, terminal.frames.slice(-1));
    assert.equal(reconnect.done, true);
  } finally {
    if (!exactJob(job.job)?.result) job.finish({ ok: false });
  }
});
