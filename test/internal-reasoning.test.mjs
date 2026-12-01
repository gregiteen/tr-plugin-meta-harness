import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { runSession, sessionOptions, INTERNAL_JOB_MARKER } from '../src/session/run.mjs';
import { validateDispatchRequest, destinationDispatchRequest } from '../src/dispatch-request.mjs';
import { dispatchTask } from '../src/compat-harness.mjs';
import { createClaudeDriver } from '../src/session/claude.mjs';
import { callLocalRuntime, REASONING_HOLD_MS } from '../src/reasoning.mjs';

// A driver that records what runSession asks of it; no harness or model runs.
function recordingDriver(record, usage) {
  return ({ options, onEvent }) => {
    record.options = options; record.nexts = [];
    return { capabilities: { goal: 'native', schema: 'native', limits: 'native' },
      start: async brief => { record.brief = brief; onEvent({ kind: 'usage', ...usage }); },
      done: Promise.resolve({ ok: true, response: record.response ?? 'answer' }),
      next: async text => { record.nexts.push(text); return { ok: true, response: JSON.stringify({ met: true, evidence: ['done'], remaining: [] }) }; },
      send: async () => {}, answer: async () => {}, interrupt: async () => {}, close: async () => {}, fork: async () => ({}) };
  };
}
const tools = () => ({ close: async () => {}, call: async () => ({ content: [{ text: '' }] }) });
async function run(t, { response, bootstrapPrefix = '', usage = { inputTokens: 5, outputTokens: 1 }, ...extra }) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-internal-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const record = { response };
  const task = 'Requester: x\nRequested task:\nReview this.';
  const result = await runSession({ request: { cwd, prompt: task, jobId: `internal-${randomUUID()}`, ...extra },
    adapter: { id: 'codex' }, binary: 'codex', args: [], env: {}, prompt: bootstrapPrefix + task,
    driverFactory: recordingDriver(record, usage), controlToolsFactory: tools, progress: { event: () => {} } });
  return { result, record };
}

test('internal reasoning is one generation: marker first, ephemeral, no goal and no goal check', async t => {
  const { result, record } = await run(t, { internalReasoning: true, maxTurns: 1, maxTokens: 1000 });
  assert.equal(result.ok, true);
  assert.equal(result.response, 'answer');
  assert.ok(record.brief.startsWith(`${INTERNAL_JOB_MARKER}\nRequester: x`));
  assert.equal(record.brief.includes('Job goal:'), false);
  assert.equal(record.options.ephemeral, true);
  assert.equal(record.options.goal, undefined);
  assert.deepEqual(record.nexts, []);
});

test('ordinary sessions keep their goal, native goal option and goal check', async t => {
  const { result, record } = await run(t, {});
  assert.equal(result.ok, true);
  assert.match(record.brief, /\n\nJob goal: /);
  assert.equal(record.brief.startsWith(INTERNAL_JOB_MARKER), false);
  assert.equal(record.options.ephemeral, undefined);
  assert.ok(record.options.goal);
  assert.equal(record.nexts.length, 1);
  assert.match(record.nexts[0], /^Check the goal against what you did/);
  assert.deepEqual(result.goalCheck, { met: true, evidence: ['done'], remaining: [] });
});

test('included-plan reasoning accounts for the full bootstrap while retaining its one-turn job bound', async t => {
  const bootstrapPrefix = 'Required rule text.\n'.repeat(8000);
  const request = { internalReasoning: true, maxTurns: 1, maxTokens: 64000, bootstrapPrefix };
  const usage = { inputTokens: 63783, outputTokens: 4211 };
  const full = await run(t, { ...request, includedPlanOnly: true, usage });
  assert.equal(full.result.ok, true);
  assert.ok(full.record.brief.includes(bootstrapPrefix));
  assert.equal(full.record.options.maxTurns, 1);
  assert.deepEqual(full.record.nexts, []);
  const ordinary = await run(t, { ...request, usage });
  assert.equal(ordinary.result.failureKind, 'limit');
  assert.equal(ordinary.record.options.maxTokens, 64000);
  const exceeded = await run(t, { ...request, includedPlanOnly: true,
    usage: { ...usage, inputTokens: full.record.options.maxTokens } });
  assert.equal(exceeded.result.failureKind, 'limit');
});

test('internalReasoning crosses request validation and the destination bundle', () => {
  const request = { agent: 'codex', cwd: '/tmp', prompt: 'x', internalReasoning: true, maxTurns: 1, maxTokens: 10, node: 'peer' };
  assert.throws(() => validateDispatchRequest({ ...request, permissions: { write: true } }), /read-only/);
  assert.throws(() => validateDispatchRequest({ ...request, maxTurns: 2 }), /maxTurns 1/);
  assert.throws(() => validateDispatchRequest({ ...request, maxTokens: undefined }), /token bound/);
  assert.equal(validateDispatchRequest(request).internalReasoning, true);
  assert.equal(destinationDispatchRequest(request).internalReasoning, true);
  assert.throws(() => sessionOptions({ internalReasoning: 'yes' }), /must be a boolean/);
  assert.throws(() => sessionOptions({ internalReasoning: true, maxTurns: 1, maxTokens: 10, sessionId: 'old' }), /new ephemeral session/);
});

test('compat dispatch forwards internal reasoning and its bounds to the common receipt path', async () => {
  let seen;
  await dispatchTask('codex', 'x', { cwd: '/tmp', internalReasoning: true, maxTurns: 1, maxTokens: 10 }, { dispatch: async request => { seen = request; return { ok: true }; } });
  assert.equal(seen.internalReasoning, true); assert.equal(seen.maxTurns, 1); assert.equal(seen.maxTokens, 10);
  await dispatchTask('codex', 'x', { cwd: '/tmp' }, { dispatch: async request => { seen = request; return { ok: true }; } });
  assert.equal(Object.hasOwn(seen, 'internalReasoning'), false);
});

test('each internal reasoning pass has its own job and one-turn budget', async () => {
  const seen = [];
  const options = { cwd: '/tmp', internalReasoning: true, maxTurns: 1, maxTokens: 1000 };
  const dispatch = async request => { seen.push(request.jobId); return { ok: true }; };
  await dispatchTask('codex', 'Rewrite.', options, { dispatch });
  await dispatchTask('codex', 'Verify.', options, { dispatch });
  assert.match(seen[0], /^session-/);
  assert.match(seen[1], /^session-/);
  assert.notEqual(seen[0], seen[1]);
});

test('an ephemeral Claude session launches with --no-session-persistence', async () => {
  const launches = [];
  for (const ephemeral of [true, false]) {
    const driver = createClaudeDriver({ harness: { id: 'claude', binary: 'claude' }, binary: 'claude', args: [], cwd: '/tmp', env: {}, job: { id: 'j' },
      options: { ephemeral }, spawnFn: (binary, args) => { launches.push(args); throw new Error('fixture: no launch'); } });
    await driver.start('x').catch(() => {});
    await driver.close();
  }
  assert.equal(launches[0].includes('--no-session-persistence'), true);
  assert.equal(launches[1].includes('--no-session-persistence'), false);
});

test('an internal job with an invalid structured result fails without a correction generation', async t => {
  const schema = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] };
  const { result, record } = await run(t, { internalReasoning: true, maxTurns: 1, maxTokens: 1000, resultSchema: schema, response: 'not json' });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'schema');
  assert.deepEqual(record.nexts, []);
});

test('runSession itself refuses internal reasoning without its bounds or with writes', async t => {
  await assert.rejects(run(t, { internalReasoning: true }), /maxTurns 1/);
  await assert.rejects(run(t, { internalReasoning: true, maxTurns: 1 }), /token bound/);
  await assert.rejects(run(t, { internalReasoning: true, maxTurns: 1, maxTokens: 10, permissions: { write: true } }), /read-only/);
});

test('a genuine velocity breach holds background reasoning without starting a provider', async () => {
  const breaker = Object.assign(new Error('token limit exceeded'), { code: 'CIRCUIT_BREAKER_TRIPPED' });
  await assert.rejects(callLocalRuntime('Review this.', '', {}, {
    enforceBreaker: async () => { throw breaker; },
    resolvePool: async () => assert.fail('a held run must not start a provider'),
  }), { code: 'REASONING_DEFERRED', retryAfterMs: REASONING_HOLD_MS, cause: breaker });
});

test('included-plan reasoning ignores metered routes and forces local verified dispatch', async () => {
  const { callIncludedPlanRuntime } = await import('../src/reasoning.mjs');
  const config = { node: 'peer', allowUnknownAuth: true, agents: [{ name: 'dsh', priority: 1 }, { name: 'claude', priority: 2 }] };
  const answer = await callIncludedPlanRuntime('Rewrite.', '', config, {
    enforceBreaker: async () => {},
    resolvePool: async () => ({ ready: [{ id: 'dsh' }, { id: 'claude' }] }),
    readPolicy: async () => ({ enabled: true, openRouter: { dsh: {} } }),
    dispatch: async (agent, _prompt, options) => {
      assert.equal(agent, 'claude');
      assert.equal(options.node, 'local');
      assert.equal(options.allowUnknownAuth, false);
      assert.equal(options.includedPlanOnly, true);
      return { ok: true, response: 'done' };
    },
  });
  assert.equal(answer, 'done');
});
