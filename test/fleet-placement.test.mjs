import assert from 'node:assert/strict';
import test from 'node:test';
import { placementOptions, placeFleetJob } from '../src/fleet-placement.mjs';
import { placeSandboxJob } from '../src/sandbox-placement.mjs';

test('offload requires an explicit read-only job, with separate peer and sandbox workspaces', () => {
  const source = { '--node': 'auto', '--peer-workspaces': '{"macbook":"/build/repo","cloud":"/srv/repo"}' };
  const options = { value: name => source[name], has: name => ['--execute', '--read-only'].includes(name), controls: {} };
  assert.deepEqual(placementOptions(options), { node: 'auto', entries: [['macbook', '/build/repo'], ['cloud', '/srv/repo']] });
  assert.throws(() => placementOptions({ ...options, controls: { gate: true } }), /build host/);
  assert.throws(() => placementOptions({ ...options, has: () => false }), /read-only/);
  source['--peer-workspaces'] = '{"macbook":"relative"}';
  assert.throws(() => placementOptions(options), /absolute peer path/);
  delete source['--peer-workspaces'];
  source['--node'] = 'cloudroom';
  source['--sandbox-workspace'] = 'read-only';
  assert.deepEqual(placementOptions(options), { node: 'cloudroom', sandbox: 'read-only' });
});

test('automatic fleet routing selects an idle eligible peer and follows its real receipt', async () => {
  const calls = [];
  const result = await placeFleetJob('Summarize the supplied notes.', { node: 'auto', entries: [['busy', '/repo1'], ['idle', '/repo2']] }, {
    loadMesh: async () => ({ findMeshNode: host => ({ hostname: host, ip: host, online: true, access: { ssh_user: 'reader' } }) }),
    chooseRoute: async (_operation, _task, { node }) => {
      assert.equal(node, 'idle');
      return { ok: true, selected: 'codex', model: 'account-model', requiresIncludedUsage: true };
    },
    transport: async (action, data, node) => {
      calls.push({ action, data, node });
      if (action === 'list') return { jobs: node === 'busy' ? [{ state: 'running' }] : [] };
      if (action === 'create') return { job_id: 'idle.job' };
      return { frames: [{ type: 'result', data: { seq: 12, result: { ok: true, response: 'summary' } } }] };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.execution, { remote: true, node: 'idle', workspace: '/repo2', remoteJob: 'idle.job' });
  assert.equal(calls.filter(({ action }) => action === 'create').length, 1);
  assert.match(calls.find(({ action }) => action === 'create').data.prompt, /Do not run builds, tests, quality gates/);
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
