import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { hostPackageRoot } from '../src/executor.mjs';
import { FLEET_ROUTE, latestHarnessFleetReceipt, maintainHarnessFleet } from '../src/harness-fleet.mjs';
import { createHarnessMaintenanceRouter } from '../src/harness-maintenance-router.mjs';
import { HARNESS_UPDATERS } from '../src/harness-updates.mjs';

const self = { id: 'self', hostname: 'runner', ip: '100.64.0.2', online: true, self: true };
const peer = (hostname, number, options) => ({ hostname, ip: `100.64.0.${number}`, online: true, brain_port: 3000, ...options });
const mesh = (...nodes) => ({ isMeshAvailable: () => true, getMeshSelf: () => self, listEnrichedMeshNodes: () => [self, ...nodes] });
const result = (statuses = {}) => {
  const rows = Object.keys(HARNESS_UPDATERS).map(harness => ({ harness, status: statuses[harness] || 'not-present' }));
  return { ok: !rows.some(row => row.status === 'failed'), rows };
};
const peerResult = (request, nodeIp, statuses) => Response.json({ ...request, nodeIp, ...result(statuses) });
const transport = (fetchPeer, authorize = () => 'Bearer test-mesh-token') => () => ({
  fetchPeer, authorize, peerUrl: (ip, route, port = 3000) => `http://${ip}:${port}${route}`,
});

test('one local maintenance pass is retained in the owner ledger even with no peer', async () => {
  let calls = 0;
  const receipt = await maintainHarnessFleet({ mesh: mesh(), update: options => {
    assert.equal(options.dryRun, false);
    assert.ok(options.budgetMs > 225_000 && options.budgetMs <= 540_000);
    calls += 1;
    return result({ codex: 'busy', muse: 'managed' });
  }, transport: () => assert.fail('no peer transport required') });
  assert.equal(calls, 1);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.complete, true);
  assert.deepEqual(receipt.nodes, [{ node: 'runner', local: true, status: 'ok', rows: result({ codex: 'busy', muse: 'managed' }).rows }]);
  assert.deepEqual(await latestHarnessFleetReceipt(), receipt);
});

test('fleet dry run reaches a peer once, leaves aliases alone and rediscovers an offline peer later', async () => {
  const online = peer('online', 6, { id: 'online', brain_port: 3900 });
  const offline = peer('offline', 4, { online: false, brain_port: null });
  const calls = [];
  let authCalls = 0;
  const dependencies = { dryRun: true, update: async () => result(), persist: () => assert.fail('dry runs are read-only'),
    transport: transport(async (url, init, remaining) => {
      const { hostname, port, pathname } = new URL(url);
      const request = JSON.parse(init.body);
      calls.push({ hostname, port, pathname, request });
      assert.equal(init.headers.Authorization, 'Bearer test-mesh-token');
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.ok(remaining > 0 && remaining < 600_000);
      assert.equal(request.dryRun, true);
      return peerResult(request, hostname, { pi: 'busy', openclaw: 'managed' });
    }, () => { authCalls += 1; return 'Bearer test-mesh-token'; }) };
  const first = await maintainHarnessFleet({ ...dependencies, mesh: mesh(online, { ...online, hostname: 'alias' }, peer('same id', 12, { id: online.id }), offline, { ...self, self: false },
    peer('old local alias', 9, { vault_only: true }), peer('phone', 7, { os: 'iOS' })) });
  assert.equal(first.ok, true);
  assert.equal(first.complete, false);
  assert.deepEqual(first.nodes.map(({ node, status }) => [node, status]), [
    ['runner', 'ok'], ['online', 'ok'], ['offline', 'offline'], ['phone', 'unsupported-platform'],
  ]);
  assert.deepEqual(first.nodes[1].rows.filter(row => ['busy', 'managed'].includes(row.status)), [
    { harness: 'pi', status: 'busy' }, { harness: 'openclaw', status: 'managed' },
  ]);
  assert.deepEqual(calls.map(({ hostname, port, pathname }) => [hostname, port, pathname]), [[online.ip, '3900', FLEET_ROUTE]]);
  const second = await maintainHarnessFleet({ ...dependencies, mesh: mesh(online, { ...offline, online: true }) });
  assert.notEqual(first.runId, second.runId);
  assert.equal(second.complete, true);
  assert.deepEqual(calls.map(call => call.hostname), [online.ip, online.ip, offline.ip]);
  assert.equal(calls[2].port, '3000');
  assert.equal(authCalls, 2);
});

test('peer rejection, unavailable auth, transport and partial failures preserve separate results', async () => {
  const nodes = [peer('denied', 3), peer('partial', 4), peer('unreachable', 5), peer('old', 6), peer('bad-receipt', 7)];
  const requested = [];
  const receipt = await maintainHarnessFleet({ dryRun: true, mesh: mesh(...nodes), update: () => result({ dsh: 'failed' }),
    transport: transport((url, init) => {
      const { hostname } = new URL(url);
      const request = JSON.parse(init.body);
      requested.push(hostname);
      if (hostname === nodes[0].ip) return new Response(null, { status: 403 });
      if (hostname === nodes[1].ip) return peerResult(request, hostname, { codex: 'failed', muse: 'managed' });
      if (hostname === nodes[2].ip) throw new Error('connection refused');
      if (hostname === nodes[3].ip) return new Response(null, { status: 404 });
      return peerResult({ ...request, runId: randomUUID() }, hostname);
    }),
  });
  assert.equal(receipt.ok, false);
  assert.equal(receipt.complete, false);
  assert.equal(new Set(requested).size, requested.length);
  assert.deepEqual(receipt.nodes.map(node => node.status), ['partial', 'unauthorized', 'partial', 'unreachable', 'unsupported', 'invalid-receipt']);
  assert.ok(receipt.nodes[0].rows.some(row => row.harness === 'dsh' && row.status === 'failed'));
  assert.ok(receipt.nodes[2].rows.some(row => row.harness === 'muse' && row.status === 'managed'));
  const denied = await maintainHarnessFleet({ dryRun: true, mesh: mesh(nodes[0]), update: () => result(),
    transport: transport(() => assert.fail('request without credential'), () => { throw new Error('missing'); }) });
  assert.equal(denied.nodes[1].status, 'unauthorized');
});

test('a timed out peer is reported without retrying an ambiguous request', async () => {
  let calls = 0;
  const receipt = await maintainHarnessFleet({ dryRun: true, runnerTimeoutMs: 35_250, mesh: mesh(peer('stalled', 6)),
    update: () => result(), transport: transport((_url, { signal }) => {
      calls += 1;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
    }) });
  assert.equal(calls, 1);
  assert.equal(receipt.nodes[1].status, 'timed-out');
});

test('the destination authenticates a recorded source and runs fixed local maintenance at most once', async t => {
  const express = createRequire(path.join(hostPackageRoot(), 'package.json'))('express');
  const app = express();
  const calls = [];
  let source = self.ip;
  let meshAvailable = false;
  let meshReads = 0;
  app.use(express.json());
  app.use(createHarnessMaintenanceRouter({ Router: express.Router,
    meshAuth: {
      requireMeshSyncAuth(req, res, next) {
        if (req.headers.authorization !== 'Bearer test-mesh-token') return res.sendStatus(401);
        return next();
      },
      normalizeRemoteAddress: () => source,
    },
    async loadMesh() {
      meshReads += 1;
      if (!meshAvailable) throw new Error('Mesh unavailable');
      return { getMeshSelf: () => peer('destination', 7), getMeshPeers: () => [self] };
    },
    dispatchLocal: async options => {
      calls.push(options);
      const payload = result({ openclaw: 'failed', pi: 'busy', muse: 'managed' });
      return { exitCode: 1, stdout: JSON.stringify(payload) };
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const request = { runId: randomUUID(), dryRun: false, deadlineAt: Date.now() + 60_000 };
  const post = (body, credential = 'Bearer test-mesh-token') => fetch(`http://127.0.0.1:${server.address().port}${FLEET_ROUTE}`, {
    method: 'POST', headers: { Authorization: credential, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await post(request, 'wrong')).status, 401);
  assert.equal(meshReads, 0);
  assert.equal((await post(request)).status, 503);
  assert.equal(calls.length, 0);
  meshAvailable = true;
  source = '100.64.0.11';
  assert.equal((await post(request)).status, 403);
  source = self.ip;
  assert.equal((await post({ ...request, argv: ['unexpected'] })).status, 400);
  assert.equal((await post({ ...request, deadlineAt: Date.now() - 1 })).status, 504);
  assert.equal(calls.length, 0);
  const first = await post(request);
  assert.equal(first.status, 200, 'a completed partial run retains its evidence');
  assert.deepEqual(await first.json(), { runId: request.runId, nodeIp: '100.64.0.7', dryRun: false, ...result({ openclaw: 'failed', pi: 'busy', muse: 'managed' }) });
  assert.equal((await post(request)).status, 409);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['--harnesses', '--local-only', '--json']);
  assert.ok(calls[0].timeoutMs > 0 && calls[0].timeoutMs < 60_000);
  const preview = await post({ ...request, dryRun: true });
  assert.equal(preview.status, 200);
  assert.deepEqual(calls[1].args, ['--harnesses', '--local-only', '--json', '--dry-run']);
});
