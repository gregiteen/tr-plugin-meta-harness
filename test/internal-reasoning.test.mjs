import test from 'node:test';
import { choosePair, decisionFixture } from './decision-fixture.mjs';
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

test('ephemeral planning preserves the ordinary goal check but never opens a durable native thread', async t => {
  const { result, record } = await run(t, { ephemeral: true, permissions: { read: true, write: false } });
  assert.equal(result.ok, true);
  assert.equal(record.options.ephemeral, true);
  assert.equal(record.nexts.length, 1);
  assert.equal(result.goalCheck.met, true);
});

test('explicit ephemeral dispatch remains read-only and cannot resume, fork or use another harness', () => {
  const request = { agent: 'codex', cwd: '/tmp', prompt: 'Plan', ephemeral: true };
  assert.equal(validateDispatchRequest(request).ephemeral, true);
  assert.equal(destinationDispatchRequest(request).ephemeral, true);
  assert.throws(() => validateDispatchRequest({ ...request, agent: 'claude' }), /require Codex/);
  assert.throws(() => validateDispatchRequest({ ...request, permissions: { write: true } }), /read-only/);
  assert.throws(() => sessionOptions({ ...request, sessionId: 'old' }), /cannot resume/);
  assert.throws(() => sessionOptions({ ...request, forkSession: true }), /cannot resume/);
  assert.throws(() => sessionOptions({ ...request, ephemeral: 'yes' }), /boolean/);
});

test('bounded reasoning accounts for the full bootstrap on either billing route', async t => {
  const bootstrapPrefix = 'Required rule text.\n'.repeat(8000);
  const request = { internalReasoning: true, maxTurns: 1, maxTokens: 64000, bootstrapPrefix };
  const usage = { inputTokens: 63783, outputTokens: 4211 };
  for (const includedPlanOnly of [true, false]) {
    const full = await run(t, { ...request, includedPlanOnly, usage });
    assert.equal(full.result.ok, true);
    assert.ok(full.record.brief.includes(bootstrapPrefix));
    assert.equal(full.record.options.maxTurns, 1);
    assert.deepEqual(full.record.nexts, []);
    const exceeded = await run(t, { ...request, includedPlanOnly,
      usage: { ...usage, inputTokens: full.record.options.maxTokens } });
    assert.equal(exceeded.result.failureKind, 'limit');
  }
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

test('approved Lesson Review runs the first admitted profile pair without Decision and sends the full request to it', async () => {
  const { callIncludedPlanRuntime } = await import('../src/reasoning.mjs');
  const prompt = 'Private transcript 😀 with private-tool-input and private-tool-response';
  const system = 'Private system context.';
  const config = { lessonReview: true, node: 'peer', allowUnknownAuth: true, agents: [
    { name: 'dsh', model: 'dsh-fixture-model', priority: 0 },
    { name: 'codex', model: 'codex-fixture-model', priority: 1 },
    { name: 'claude', model: 'claude-fixture-model', priority: 2 },
  ] };
  // The approved profile orders the choice: dsh is metered and excluded, so codex is the first admitted pair.
  const answer = await callIncludedPlanRuntime(prompt, system, config, {
    enforceBreaker: async () => {},
    readPolicy: async () => ({ enabled: true, claudePlan: { organization: 'fixture' }, openRouter: { dsh: {} } }),
    routing: {
      ...decisionFixture(['dsh', 'codex', 'claude', 'agy']),
      admit: async () => ({ ok: true }),
      requestDecision: () => assert.fail('the approved Lesson Review profile already orders the admitted choice'),
    },
    dispatch: async (agent, text, options) => {
      assert.equal(agent, 'codex');
      assert.equal(options.model, 'codex-fixture-model');
      assert.equal(options.node, 'local');
      assert.equal(options.allowUnknownAuth, false);
      assert.equal(options.includedPlanOnly, true);
      assert.equal(options.maxTurns, 1);
      assert.equal(options.write, false);
      assert.ok(text.includes(prompt) && text.includes(system));
      assert.equal(options.selection.model, options.model);
      assert.equal(options.contextTask, 'Review the session for durable lessons, rule violations and skill gaps.');
      return { ok: true, response: 'done' };
    },
  });
  assert.equal(answer, 'done');
});

test('generic included-plan reasoning without the Lesson Review opt-in keeps the operator-configured path', async () => {
  const { callIncludedPlanRuntime } = await import('../src/reasoning.mjs');
  const config = { node: 'peer', allowUnknownAuth: true, agents: [{ name: 'claude', priority: 1 }] };
  const answer = await callIncludedPlanRuntime('Review rules.', '', config, {
    enforceBreaker: async () => {},
    resolvePool: async () => ({ ready: [{ id: 'claude' }] }),
    readPolicy: async () => ({ enabled: true }),
    routing: { requestDecision: () => assert.fail('generic reasoning does not use Lesson Review selection') },
    dispatch: async (agent, prompt, options) => {
      assert.equal(agent, 'claude');
      assert.ok(prompt.includes('Review rules.'));
      assert.equal(options.node, 'local');
      assert.equal(options.allowUnknownAuth, false);
      assert.equal(options.includedPlanOnly, true);
      assert.equal(options.selection, undefined);
      return { ok: true, response: 'generic done' };
    },
  });
  assert.equal(answer, 'generic done');
});

test('Lesson Fix selection honors the remaining approved pairs and returns quota evidence', async () => {
  const { selectLessonFixTarget } = await import('../src/reasoning.mjs');
  const fixture = decisionFixture(['claude', 'codex']);
  const options = { ...fixture, cwd: process.cwd(), approvedPairs: [{ harness: 'codex', model: 'codex-fixture-model' }],
    policy: { enabled: true }, agent: 'claude', admit: async () => ({ ok: true }) };
  const selected = await selectLessonFixTarget('Apply the accepted rule correction.', {
    ...options, requestDecision: () => assert.fail('an explicit approved pair does not use a separate decision provider'),
  });
  assert.equal(selected.selected, 'codex');
  assert.equal(selected.model, 'codex-fixture-model');
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  const held = await selectLessonFixTarget('Apply the accepted rule correction.', {
    ...options, admit: async () => ({ ok: false, failureKind: 'quota', resetsAt, error: 'Quota reached' }),
    requestDecision: () => assert.fail('a quota-held target cannot become a choice'),
    recordReceipt: async () => {},
  });
  assert.equal(held.selected, null);
  assert.equal(held.deferred.resetsAt, resetsAt);
});
