import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateDispatchRequest } from '../src/dispatch-request.mjs';
import { executeOnNode } from '../src/executor.mjs';
import { dispatchWithReceipt, runInOrchestratorContext } from './orchestrator-context.mjs';
import { issuePeerAdmission } from '../src/peer-admission.mjs';
const issueAdmission = request => issuePeerAdmission(request, { trust: async () => ({ secret: 'fixture-only', self: 'origin', known: () => true }) });

const request = { agent: 'codex', cwd: '/target/workspace', prompt: 'Read the project', node: 'build-box' };
const mesh = { findMeshNode: () => ({ hostname: 'build-box', online: true }) };
const access = { resolveNodeAccess: () => ({ target: 'builder@build-box' }), buildSshArgs: ({ target }) => [target] };

test('public dispatch rejects caller-supplied containment and alternate task context', () => {
  for (const extra of [{ isolated: true }, { contextCwd: '/elsewhere' }, { contextTask: 'different' }, { operation: 'direct' }]) {
    assert.throws(() => validateDispatchRequest({ ...request, ...extra }), /Unsupported dispatch field/);
  }
  assert.throws(() => validateDispatchRequest({ ...request, permissions: { write: 'true' } }), /Invalid permission/);
  assert.equal(validateDispatchRequest(request).permissions.write, false);
  assert.deepEqual(validateDispatchRequest({ ...request, permissions: { read: false } }).permissions,
    { read: true, write: false, send: false, destructive: false });
  assert.throws(() => validateDispatchRequest({ ...request, cwd: 'relative' }), /absolute workspace/);
});

test('a saved dispatch with tools disabled receives the shared read baseline at launch', async () => {
  const result = await dispatchWithReceipt({
    ...request, node: 'local', permissions: { read: false, write: false, send: false, destructive: false },
  }, {
    usagePolicy: async () => ({ enabled: false }),
    dispatchFn: async job => {
      assert.deepEqual(job.permissions, { read: true, write: false, send: false, destructive: false });
      return { ok: true, response: 'done' };
    },
    record: async () => undefined,
  });
  assert.equal(result.ok, true);
});

test('a global read-only request runs a fully tooled harness in a disposable workspace', async t => {
  const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'read-only-origin-'));
  t.after(() => fs.rmSync(origin, { recursive: true, force: true }));
  let workspace;
  const result = await dispatchWithReceipt({ ...request, agent: 'hermes', node: 'local', cwd: origin,
    permissions: { read: true, write: false } }, {
    usagePolicy: async () => ({ enabled: false }), record: async () => {},
    dispatchFn: async job => {
      workspace = job.cwd;
      assert.notEqual(workspace, origin);
      assert.equal(job.contextCwd, origin);
      assert.equal(job.isolated, true);
      return { ok: true };
    },
  });
  assert.equal(result.readOnly, 'disposable-workspace');
  assert.equal(fs.existsSync(workspace), false);
});

test('an orchestrator-selected OpenRouter model must match the operator binding', async () => {
  const model = 'deepseek/deepseek-v4.1-flash';
  const job = { ...request, agent: 'dsh', model, node: 'local' };
  const policy = { enabled: true, openRouter: { dsh: { model, keyName: 'OPENROUTER_API_KEY' } } };
  const selection = { stateHash: 'recorded-route', harness: 'dsh', model, billing: { mode: 'openrouter' } };
  const dependencies = {
    selection, usagePolicy: async () => policy,
    validateModel: () => assert.fail('The subscription catalog cannot verify an OpenRouter binding'),
    admitOpenRouter: async () => ({ ok: true, openRouter: policy.openRouter.dsh }),
    dispatchFn: async launch => {
      assert.equal(launch.model, model);
      return { ok: true, model, response: 'done' };
    },
    record: async () => {},
  };
  const result = await dispatchWithReceipt(job, dependencies);
  assert.equal(result.ok, true);
  assert.equal(result.billingMode, 'openrouter');
  const revoked = await dispatchWithReceipt(job, {
    ...dependencies, usagePolicy: async () => ({ ...policy, openRouter: {} }),
    dispatchFn: () => assert.fail('A revoked binding cannot launch'),
  });
  assert.equal(revoked.failureKind, 'billing-policy');
  assert.equal(revoked.launchPrevented, true);
  const pi = await dispatchWithReceipt({ ...job, agent: 'pi' }, {
    ...dependencies, selection: { ...selection, harness: 'pi' },
    usagePolicy: async () => ({ ...policy, openRouter: { pi: policy.openRouter.dsh } }),
    dispatchFn: () => assert.fail('A legacy Pi binding cannot launch'),
  });
  assert.equal(pi.failureKind, 'billing-policy');
});

test('remote dispatch uses the installed owner and retains its receipt without recording a duplicate', async () => {
  const calls = [];
  const native = { ok: true, response: 'done', receiptId: 'run-on-destination' };
  const dispatchFn = job => executeOnNode(request.node, { ...job, operation: 'dispatch' }, {
    mesh, access, issueAdmission, worker: () => assert.fail('Remote work must not execute locally'),
    processRunner: async (_binary, _args, { input }) => {
      const statement = input.split('\n').find(line => line.includes('console.log(JSON.stringify(await runWorker('));
      calls.push(JSON.parse(statement.slice(statement.indexOf('runWorker(') + 10, statement.lastIndexOf(')))'))));
      const job = `request-${JSON.parse(calls[0].input).backgroundKey}`;
      const output = calls.length === 1 ? { ok: true, background: true, job }
        : { ok: true, job: { id: job }, outcome: native };
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, output: JSON.stringify(output), exitCode: 0 }) };
    },
  });
  const result = await dispatchWithReceipt(request, {
    dispatchFn, record: () => assert.fail('The destination already wrote the run receipt'),
  });
  assert.equal(result.receiptId, native.receiptId);
  assert.equal(result.receiptError, undefined);
  assert.deepEqual(result.execution, { node: 'build-box', workspace: request.cwd, remote: true, remoteJob: result.job, receiptOwner: 'destination' });
  const [wire] = calls;
  // The peer runs a fresh process, so an orchestrator-owned launch carries the named issued context.
  assert.deepEqual(wire.argv, ['total-recall', 'meta-harness', 'dispatch', '--stdin', '--background', '--json']);
  assert.ok(wire.peerAdmission?.proof);
  assert.equal(wire.cwd, request.cwd);
  const forwarded = JSON.parse(wire.input);
  assert.equal(forwarded.prompt, request.prompt);
  assert.equal(forwarded.node, undefined);
  assert.equal(forwarded.permissions.write, false);
});

test('remote dispatch does not fall back if the installed owner fails', async () => {
  const dependencies = { mesh, access, issueAdmission, worker: () => assert.fail('No local fallback') };
  const invoke = outcome => executeOnNode(request.node, { ...request, operation: 'dispatch' }, {
    ...dependencies, processRunner: async (_binary, _args, { input }) => {
      const statement = input.split('\n').find(line => line.includes('console.log(JSON.stringify(await runWorker('));
      const wire = JSON.parse(statement.slice(statement.indexOf('runWorker(') + 10, statement.lastIndexOf(')))')));
      const job = wire.input ? `request-${JSON.parse(wire.input).backgroundKey}` : wire.argv[3];
      const output = wire.input ? { ok: true, background: true, job } : { ok: true, job: { id: job }, outcome };
      return { exitCode: 0, stdout: JSON.stringify({ ok: true, output: JSON.stringify(output) }) };
    },
  });
  const failure = { ok: false, error: 'Provider signed out', failureKind: 'auth', receiptId: 'run-failed' };
  const result = await runInOrchestratorContext(() => invoke(failure));
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'auth');
  assert.equal(result.execution.receiptOwner, 'destination');
});

test('plan-only dispatch refuses an unenforced policy, a metered binding and a remote node', async () => {
  for (const [node, policy] of [
    ['local', { enabled: false }],
    ['local', { enabled: true, openRouter: { codex: {} } }],
    ['build-box', { enabled: true }],
  ]) {
    const result = await dispatchWithReceipt({ ...request, node, includedPlanOnly: true }, {
      dispatchFn: () => assert.fail('No paid or unverified launch'),
      usagePolicy: async () => policy,
    });
    assert.equal(result.failureKind, 'billing-policy');
    assert.equal(result.launchPrevented, true);
  }
});

test('plan-only dispatch excludes API-key evidence from included admission', async () => {
  const result = await dispatchWithReceipt({ ...request, agent: 'claude', node: 'local', includedPlanOnly: true }, {
    usagePolicy: async () => ({ enabled: true, claude: { keyName: 'TEST_KEY' } }),
    admit: async (_agent, _cwd, policy) => {
      assert.equal(policy.claude, undefined);
      return { ok: false, failureKind: 'billing-policy', error: 'No native plan' };
    },
    dispatchFn: () => assert.fail('No launch without native plan admission'),
  });
  assert.equal(result.failureKind, 'billing-policy');
  assert.equal(result.launchPrevented, true);
});

test('normal coding dispatches are never blocked by the background token breaker; internal reasoning stays gated', async () => {
  const breakerError = Object.assign(new Error('Metaharness circuit breaker tripped: 1h background token burn (17,000,000) exceeded limit (15,000,000)'), {
    code: 'CIRCUIT_BREAKER_TRIPPED',
    failureKind: 'circuit-breaker',
  });
  let breakerCalls = 0;
  const trippedBreaker = async () => {
    breakerCalls += 1;
    throw breakerError;
  };
  const normal = await dispatchWithReceipt({ ...request, node: 'local' }, {
    enforceBreaker: trippedBreaker,
    usagePolicy: async () => ({ enabled: false }),
    dispatchFn: async () => ({ ok: true, response: 'done', exitCode: 0 }),
    record: async () => 'run-normal',
  });
  assert.equal(normal.ok, true);
  assert.equal(breakerCalls, 0, 'normal dispatches must not invoke the velocity circuit breaker');

  const internal = await dispatchWithReceipt({ ...request, node: 'local', internalReasoning: true }, {
    enforceBreaker: trippedBreaker,
    usagePolicy: async () => ({ enabled: false }),
    dispatchFn: () => assert.fail('tripped breaker must block internal reasoning'),
  });
  assert.equal(internal.ok, false);
  assert.equal(internal.failureKind, 'circuit-breaker');
  assert.equal(internal.launchPrevented, true);
  assert.equal(breakerCalls, 1);
});

test('an admitted peer model reaches native dispatch as exact and cannot be substituted', async () => {
  const exactModel = 'account-exact';
  const result = await dispatchWithReceipt({ ...request, node: 'local', model: exactModel }, {
    exactModel, includedUsageOnly: true,
    usagePolicy: async () => ({ enabled: true }),
    admit: async () => ({ ok: true }),
    validateModel: () => ({ ok: true, source: 'live account' }),
    record: async () => {},
    dispatchFn: async job => {
      assert.equal(job.exactModel, exactModel);
      return { ok: true, model: 'account-default' };
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'model');
  assert.match(result.error, /account-default.*account-exact/);
});
