import assert from 'node:assert/strict';
import os from 'node:os';
import test from 'node:test';
import { placementOptions, placeFleetJob } from '../src/fleet-placement.mjs';
import { placeSandboxJob } from '../src/sandbox-placement.mjs';

const healthyDisk = () => ({ limits: { minDiskFreeBytes: 5 * 1024**3 }, disk: { version: 1,
  observedAt: new Date().toISOString(), workspaceFreeBytes: 40 * 1024**3, scratchFreeBytes: 40 * 1024**3 } });

test('explicit local node stays on this host even for read-only jobs with custom controls', () => {
  const source = { '--node': 'local' };
  const options = { value: name => source[name], has: name => ['--execute', '--read-only'].includes(name),
    controls: { maxTurns: 3, maxTokens: 12000 } };
  assert.equal(placementOptions(options), null);
});

test('offload requires an explicit read-only job, with separate peer and sandbox workspaces', () => {
  const source = { '--node': 'auto', '--peer-workspaces': '{"macbook":"/build/repo","cloud":"/srv/repo"}' };
  const options = { value: name => source[name], has: name => ['--execute', '--read-only'].includes(name), controls: {} };
  assert.deepEqual(placementOptions(options), { node: 'auto', entries: [['macbook', '/build/repo'], ['cloud', '/srv/repo']] });
  assert.throws(() => placementOptions({ ...options, controls: { gate: true } }), /build host/);
  assert.throws(() => placementOptions({ ...options, has: () => false }), /read-only/);
  assert.deepEqual(placementOptions({ ...options, value: () => undefined }),
    { node: 'auto', discover: true });
  source['--sandbox-workspace'] = 'review';
  assert.equal(placementOptions(options).sandbox, 'review');
  source['--node'] = 'macbook';
  assert.throws(() => placementOptions(options), /--node auto/);
  delete source['--sandbox-workspace'];
  source['--peer-workspaces'] = '{"macbook":"relative"}';
  assert.throws(() => placementOptions(options), /absolute peer path/);
  delete source['--peer-workspaces'];
  source['--node'] = 'cloudroom';
  source['--sandbox-workspace'] = 'read-only';
  assert.deepEqual(placementOptions(options), { node: 'cloudroom', sandbox: 'read-only' });
});

test('automatic discovery uses the destination registration for the exact project identity', async () => {
  const projectId = '6426db71-e695-4edc-a325-4b711a490920';
  const calls = [];
  const result = await placeFleetJob('Review notes.', { node: 'auto', discover: true }, {
    cwd: '/origin/checkouts/repo',
    loadMesh: async () => ({ listEnrichedMeshNodes: () => [
      { hostname: 'origin', online: true, self: true },
      { hostname: 'peer', online: true, ip: 'peer', access: { ssh_user: 'reader' } },
    ] }),
    projectIdFor: async cwd => {
      assert.equal(cwd, '/origin/checkouts/repo');
      return projectId;
    },
    readCapacity: async target => ({ ok: true, verdict: target.self ? 'hold' : 'admit', saturated: target.self === true,
      ...healthyDisk(), loadObservedAt: new Date().toISOString(), loadPerCore: target.self ? 1.5 : 0.2, runningManagedJobs: 0 }),
    chooseRoute: async (_operation, _task, { node, cwd }) => {
      assert.equal(node, 'peer');
      assert.equal(cwd, '/peer/registered/repo');
      return { ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true };
    },
    transport: async (action, data) => {
      calls.push({ action, data });
      if (action === 'workspace') return { cwd: '/peer/registered/repo' };
      if (action === 'create') return { job_id: 'peer.job' };
      return { frames: [{ type: 'result', data: { seq: 1, result: { ok: true, response: 'Reviewed.' } } }] };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0], { action: 'workspace', data: { projectId } });
  assert.equal(calls[1].data.brain, `project:${projectId}`);
  assert.equal(calls[1].data.cwd, undefined);
});

test('automatic fleet routing filters held destinations, ranks fresh load, and follows the peer receipt', async () => {
  const calls = [];
  const result = await placeFleetJob('Summarize the supplied notes.', { node: 'auto',
    entries: [['busy', '/repo1'], ['idle', '/repo2'], ['loaded', '/repo3'], ['stale', '/repo4']] }, {
    loadMesh: async () => ({ findMeshNode: host => ({ hostname: host, ip: host, online: true, access: { ssh_user: 'reader' } }) }),
    readCapacity: async ({ hostname }) => ({ ok: true, verdict: hostname === 'busy' ? 'hold' : 'admit',
      ...healthyDisk(), loadObservedAt: new Date(Date.now() - (hostname === 'stale' ? 300_000 : 0)).toISOString(),
      loadPerCore: { busy: 1.4, idle: 0.2, loaded: 0.7, stale: 0.01 }[hostname],
      saturated: hostname === 'busy', runningManagedJobs: hostname === 'idle' ? 2 : 0 }),
    chooseRoute: async (_operation, _task, { node }) => {
      assert.equal(node, 'idle');
      return { ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true };
    },
    transport: async (action, data, node) => {
      calls.push({ action, data, node });
      if (action === 'create') return { job_id: 'idle.job' };
      return { frames: [{ type: 'result', data: { seq: 12, result: { ok: true, response: 'summary' } } }] };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.execution, { remote: true, node: 'idle', workspace: '/repo2', remoteJob: 'idle.job' });
  assert.equal(calls.filter(({ action }) => action === 'create').length, 1);
  assert.match(calls.find(({ action }) => action === 'create').data.prompt, /Do not run builds, tests, quality gates/);
});

test('an unanswered peer create stops failover and retains the destination', async () => {
  const result = await placeFleetJob('Review notes.', { node: 'auto', entries: [['peer', '/repo']] }, {
    loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'reader' } }) }),
    readCapacity: async () => ({ ok: true, verdict: 'admit', saturated: false, ...healthyDisk(), loadObservedAt: new Date().toISOString(),
      loadPerCore: 0.1, runningManagedJobs: 0 }),
    chooseRoute: async () => ({ ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true }),
    transport: async () => { throw new Error('Connection interrupted'); },
  });
  assert.equal(result.failureKind, 'transport');
  assert.equal(result.fallbackSafe, undefined);
  assert.equal(result.execution.node, 'peer');
});

test('sandbox verifies the exact subscription model, the prompt receipt, and closed state', async () => {
  const calls = [];
  let requestId;
  const result = await placeSandboxJob('Summarize the supplied notes.', { sandbox: 'review' }, {
    client: {
      getReady: async () => ({ ready: true }),
      getCapabilities: async () => ({
        direct_workspaces: true, command_guard: true, claude_auth: true,
        harnesses: [{ id: 'claude-code', models: [{ model: 'claude-account-model' }, { model: 'sonnet' }] }],
      }),
      getAccountStatus: async () => ({ state: 'connected', plan: 'max' }),
      createSession: async config => {
        calls.push(config);
        return { session_id: `cr_${config.requestId}` };
      },
      sendPrompt: async (_session, options) => { requestId = options.requestId; },
      getEvents: async () => ({ events: [
        { sequence: 4, kind: 'item_completed', data: { request_id: requestId, item_type: 'text', text: 'Summary.' } },
        { sequence: 7, kind: 'receipt', data: { request_id: requestId, state: 'completed' } },
      ] }),
      closeSession: async () => { calls.push('close'); },
      getSession: async () => ({ state: 'closed' }),
    },
    route: async (_task, options) => {
      assert.deepEqual(options.approvedPairs, [{ harness: 'claude', model: 'claude-account-model' }]);
      return { ok: true, selected: 'claude', model: 'claude-account-model', requiresIncludedUsage: true };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.response, 'Summary.');
  assert.equal(result.providerReceipt.state, 'completed');
  assert.equal(result.cleanup, 'closed');
  assert.equal(calls[0].commandGuard, true);
  assert.equal(calls[1], 'close');
});

test('Cloudroom confirms closure before retrying the brief with another included account', async () => {
  const calls = [];
  let requestId, active;
  const result = await placeSandboxJob('Review the supplied notes.', { sandbox: 'review' }, {
    client: {
      getReady: async () => ({ ready: true }),
      getCapabilities: async () => ({ direct_workspaces: true, command_guard: true, codex_auth: true, claude_auth: true,
        harnesses: [{ id: 'codex', models: [{ model: 'codex-plan-model' }] },
          { id: 'claude-code', models: [{ model: 'claude-plan-model' }] }] }),
      getAccountStatus: async harness => ({ state: 'connected', plan: harness === 'codex' ? 'prolite' : 'max' }),
      createSession: async options => {
        active = options.harness;
        calls.push(active);
        return { session_id: `cr_${options.requestId}` };
      },
      sendPrompt: async (_session, options) => { requestId = options.requestId; },
      getEvents: async () => ({ events: active === 'codex'
        ? [{ sequence: 1, kind: 'usage_limited', data: { request_id: requestId } }]
        : [{ sequence: 1, kind: 'text_delta', data: { request_id: requestId, delta: 'Reviewed.' } },
          { sequence: 2, kind: 'receipt', data: { request_id: requestId, state: 'completed' } }] }),
      closeSession: async () => { calls.push('close'); },
      getSession: async () => ({ state: 'closed' }),
    },
    route: async (_task, { approvedPairs }) => {
      const { harness, model } = approvedPairs[0];
      return { ok: true, selected: harness, model, requiresIncludedUsage: true };
    },
  });
  assert.equal(result.harness, 'claude');
  assert.equal(result.ok, true);
  assert.equal(result.attempts[0].failureKind, 'quota');
  assert.deepEqual(calls, ['codex', 'close', 'claude-code', 'close']);
});

test('work from the origin home workspace runs from the peer global brain and keeps the role, result contract and offload marker', async () => {
  const calls = [];
  const resultSchema = { type: 'object', properties: { verdict: { type: 'string' } } };
  const result = await placeFleetJob('Review notes.', { node: 'auto', discover: true }, {
    cwd: os.tmpdir(), homeDir: os.tmpdir(),
    request: { resultSchema, role: 'Reviewer', offloaded: true },
    loadMesh: async () => ({ listEnrichedMeshNodes: () => [
      { hostname: 'origin', online: true, self: true },
      { hostname: 'peer', online: true, ip: 'peer', access: { ssh_user: 'reader' } },
    ] }),
    projectIdFor: async () => null,
    readCapacity: async target => ({ ok: true, verdict: target.self ? 'hold' : 'admit', saturated: target.self === true,
      ...healthyDisk(), loadObservedAt: new Date().toISOString(), loadPerCore: 0.2, runningManagedJobs: 0 }),
    chooseRoute: async (_operation, _task, options) => {
      assert.deepEqual(options, { node: 'peer', cwd: '/peer/global', role: 'Reviewer' });
      return { ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true };
    },
    transport: async (action, data) => {
      calls.push({ action, data });
      if (action === 'workspace') return { cwd: '/peer/global' };
      if (action === 'create') return { job_id: 'peer.job' };
      return { frames: [{ type: 'result', data: { seq: 1, result: { ok: true, response: '{"verdict":"ok"}' } } }] };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0], { action: 'workspace', data: { brain: 'global' } });
  const create = calls.find(({ action }) => action === 'create').data;
  assert.equal(create.brain, 'global');
  assert.equal(create.cwd, undefined);
  assert.deepEqual(create.resultSchema, resultSchema);
  assert.equal(create.role, 'Reviewer');
  assert.equal(create.offloaded, true);
});

test('any other unregistered workspace stays on the origin', async () => {
  const result = await placeFleetJob('Review notes.', { node: 'auto', discover: true }, {
    cwd: os.tmpdir(), homeDir: '/nonexistent-home',
    loadMesh: async () => ({ listEnrichedMeshNodes: () => [
      { hostname: 'origin', online: true, self: true },
      { hostname: 'peer', online: true, ip: 'peer', access: { ssh_user: 'reader' } },
    ] }),
    projectIdFor: async () => null,
    readCapacity: async target => ({ ok: true, verdict: target.self ? 'hold' : 'admit', saturated: target.self === true,
      ...healthyDisk(), loadObservedAt: new Date().toISOString(), loadPerCore: 0.2, runningManagedJobs: 0 }),
    chooseRoute: async () => assert.fail('must not route'),
    transport: async () => assert.fail('must not reach the peer'),
  });
  assert.equal(result.fallbackSafe, true);
  assert.ok(result.reports.some(({ node, reason }) => node === 'peer' && /registered project/.test(reason)));
});

test('a destination that refuses the create passes the job to the next admitted node', async () => {
  const created = [];
  const result = await placeFleetJob('Review notes.', { node: 'auto', entries: [['first', '/repo1'], ['second', '/repo2']] }, {
    loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'reader' } }) }),
    readCapacity: async ({ hostname }) => ({ ok: true, verdict: 'admit', saturated: false, ...healthyDisk(), loadObservedAt: new Date().toISOString(),
      loadPerCore: hostname === 'first' ? 0.1 : 0.5, runningManagedJobs: 0 }),
    chooseRoute: async () => ({ ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true }),
    transport: async (action, _data, node) => {
      if (action === 'create') {
        created.push(node);
        if (node === 'first') throw Object.assign(new Error('Brain is switched off.'), { status: 409 });
        return { job_id: 'second.job' };
      }
      return { frames: [{ type: 'result', data: { seq: 1, result: { ok: true, response: 'done' } } }] };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(created, ['first', 'second']);
  assert.equal(result.execution.node, 'second');
});

test('a busy dispatch offloads only read-only work and preserves ambiguous failures', async () => {
  const { offloadHeldDispatch } = await import('../src/background-dispatch.mjs');
  let placed;
  for (const effect of ['write', 'send', 'destructive']) {
    const blocked = await offloadHeldDispatch({ prompt: 'p', cwd: '/repo', permissions: { [effect]: true } }, 'job-1',
      { place: async () => assert.fail('must not place a dispatch with side effects') });
    assert.equal(blocked.fallbackSafe, true);
  }
  const reader = await offloadHeldDispatch({ prompt: 'Review.', cwd: '/repo', permissions: { read: true, write: false },
    resultSchema: { type: 'object' }, role: 'Reviewer' }, 'job-2', { place: async (task, options, context) => {
    placed = { task, options, context };
    return { ok: true, execution: { node: 'peer' } };
  } });
  assert.equal(reader.ok, true);
  assert.deepEqual(placed, { task: 'Review.', options: { node: 'auto', discover: true },
    context: { jobId: 'job-2', cwd: '/repo', request: { controls: { resultSchema: { type: 'object' } }, role: 'Reviewer', offloaded: true } } });
  const broken = await offloadHeldDispatch({ prompt: 'Review.', cwd: '/repo' }, 'job-3',
    { place: async () => { throw new Error('peer launch was not confirmed'); } });
  assert.deepEqual([broken.ok, broken.failureKind, broken.fallbackSafe], [false, 'transport', undefined]);
});

test('explicit read-only placement never submits to a held peer', async () => {
  const result = await placeFleetJob('Review notes.', { node: 'busy', entries: [['busy', '/repo']] }, {
    request: { allowBusy: true, offloaded: true },
    loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'reader' } }) }),
    readCapacity: () => ({ ok: true, verdict: 'hold', saturated: true, ...healthyDisk(), loadObservedAt: new Date().toISOString(),
      loadPerCore: 1.4, runningManagedJobs: 4 }),
    chooseRoute: async () => assert.fail('held peer must not route'),
    transport: async () => assert.fail('held peer must not receive a job'),
  });
  assert.equal(result.ok, false);
  assert.equal(result.launchPrevented, true);
  assert.equal(result.fallbackSafe, true);
});

test('peer failover records native admission refusals and reroutes past a refused harness', async () => {
  const routes = [];
  const launches = [];
  const result = await placeFleetJob('Read the diagnostic marker.', {
    node: 'auto', entries: [['macbook', '/workspace/mac'], ['cloud', '/workspace/cloud']],
  }, {
    loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'reader' } }) }),
    readCapacity: async ({ hostname }) => ({ ok: true, verdict: 'admit', saturated: false,
      ...healthyDisk(), loadObservedAt: new Date().toISOString(), loadPerCore: hostname === 'macbook' ? 0.3 : 0.5, runningManagedJobs: 0 }),
    chooseRoute: async (_operation, _task, { node, excludeHarnesses }) => {
      routes.push([node, excludeHarnesses]);
      return { ok: true, selected: excludeHarnesses?.includes('claude') ? 'codex' : 'claude',
        model: 'account-exact', requiresIncludedUsage: true };
    },
    transport: async (action, data, node) => {
      if (action === 'create') {
        launches.push([node, data.agent]);
        return { job_id: `${node}-${data.agent}` };
      }
      const success = data.id.endsWith('-codex');
      return { frames: [{ type: 'result', data: { seq: 1, result: success
        ? { ok: true, response: 'marker' }
        : { ok: false, failureKind: 'auth', error: 'Subscription organization refused' } } }] };
    },
  });
  assert.deepEqual(routes, [['macbook', undefined], ['cloud', undefined], ['macbook', ['claude']]]);
  assert.deepEqual(launches, [['macbook', 'claude'], ['cloud', 'claude'], ['macbook', 'codex']]);
  assert.equal(result.ok, true);
  assert.equal(result.execution.remoteJob, 'macbook-codex');
  assert.deepEqual(result.reports.map(({ node, remoteJob }) => [node, remoteJob]), [
    ['macbook', 'macbook-claude'], ['cloud', 'cloud-claude'],
  ]);
});

test('a legacy peer cannot complete a routed job on a substituted native model', async () => {
  const result = await placeFleetJob('Return the read-only marker.', {
    node: 'auto', entries: [['peer', '/workspace']],
  }, {
    loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'reader' } }) }),
    readCapacity: async () => ({ ok: true, verdict: 'admit', saturated: false,
      ...healthyDisk(), loadObservedAt: new Date().toISOString(), loadPerCore: 0.3, runningManagedJobs: 0 }),
    chooseRoute: async (_operation, _task, { excludeHarnesses }) => excludeHarnesses?.includes('codex')
      ? { ok: false, failureKind: 'not-ready' }
      : { ok: true, selected: 'codex', model: 'account-exact', requiresIncludedUsage: true },
    transport: async action => action === 'create'
      ? { job_id: 'legacy-peer' }
      : { frames: [{ type: 'result', data: { seq: 1, result: { ok: true, model: 'account-default' } } }] },
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'model');
  assert.equal(result.reports[0].remoteJob, 'legacy-peer');
});

test('busy-node placement never bypasses missing or low disk evidence', async () => {
  for (const disk of [undefined, { ...healthyDisk().disk, scratchFreeBytes: 0 },
    { ...healthyDisk().disk, observedAt: new Date(Date.now() - 300_000).toISOString() }]) {
    const result = await placeFleetJob('Fixture', { node: 'busy', entries: [['busy', '/repo']] }, {
      request: { allowBusy: true },
      loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'fixture' } }) }),
      readCapacity: async () => ({ ...healthyDisk(), disk, ok: true, verdict: 'hold', saturated: true,
        loadObservedAt: new Date().toISOString(), loadPerCore: 2, runningManagedJobs: 4 }),
      chooseRoute: async () => assert.fail('disk-held node must not route'),
      transport: async () => assert.fail('disk-held node must not dispatch'),
    });
    assert.equal(result.ok, false);
    assert.equal(result.launchPrevented, true);
  }
});


test('Cloudroom Codex native events correlate through the exact turn ID', async () => {
  for (const tool of [false, true]) {
    let requestId;
    const result = await placeSandboxJob('Synthetic check.', { sandbox: 'review' }, {
      client: {
        getReady: async () => ({ ready: true }),
        getCapabilities: async () => ({ direct_workspaces: true, command_guard: true, codex_auth: true,
          harnesses: [{ id: 'codex', models: [{ model: 'account-model' }] }] }),
        getAccountStatus: async () => ({ state: 'connected', plan: 'plus' }),
        createSession: async config => ({ session_id: `cr_${config.requestId}` }),
        sendPrompt: async (_, options) => { requestId = options.requestId; },
        getEvents: async () => ({ events: [
          { sequence: 1, kind: 'state', data: { request_id: requestId, state: 'running', turn_id: 'turn-1' } },
          { sequence: 2, kind: 'item_completed', data: { request_id: null, value: { turnId: 'other', item: { type: 'agentMessage', text: 'WRONG' } } } },
          { sequence: 3, kind: 'item_completed', data: { request_id: null, value: { turnId: 'turn-1', item: tool ? { type: 'commandExecution' } : { type: 'agentMessage', text: 'RIGHT' } } } },
          { sequence: 4, kind: 'receipt', data: { request_id: requestId, state: 'completed' } },
        ] }),
        closeSession: async () => {},
        getSession: async () => ({ state: 'closed' }),
      },
      route: async () => ({ ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true }),
    });
    assert.equal(result.ok, !tool);
    assert.equal(result.cleanup, 'closed');
    if (tool) assert.equal(result.failureKind, 'security');
    else assert.equal(result.response, 'RIGHT');
  }
});


test('capacity change during model selection prevents submission and advances to next peer', async () => {
  const reads = new Map(), creates = [];
  const result = await placeFleetJob('Fixture', { node: 'auto', entries: [['first', '/first'], ['second', '/second']] }, {
    loadMesh: async () => ({ findMeshNode: hostname => ({ hostname, ip: hostname, online: true, access: { ssh_user: 'fixture' } }) }),
    readCapacity: async ({ hostname }) => {
      const count = (reads.get(hostname) || 0) + 1;
      reads.set(hostname, count);
      const held = hostname === 'first' && count > 1;
      return { ...healthyDisk(), ok: true, verdict: held ? 'hold' : 'admit', saturated: held,
        loadObservedAt: new Date().toISOString(), loadPerCore: hostname === 'first' ? 0.1 : 0.2, runningManagedJobs: 0 };
    },
    chooseRoute: async () => ({ ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true }),
    transport: async (action, data, node) => {
      if (action === 'create') { creates.push(node); return { job_id: 'second.job' }; }
      return { frames: [{ type: 'result', data: { seq: 1, result: { ok: true, response: 'Done.' } } }] };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(creates, ['second']);
});
