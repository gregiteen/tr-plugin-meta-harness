import test from 'node:test';
import { decisionFixture } from './decision-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { selectAdversarialReviewer, buildReviewPrompt, parseReviewVerdict, extractGitDiff, executeCodeReview as runCodeReview } from '../src/review.mjs';
import { readReviews, recordReview } from '../src/reviews.mjs';
import { createThread, getThread, deleteThread } from '../src/threads.mjs';
import { createAlertRecorder } from './alert-fixture.mjs';

const executeCodeReview = options => runCodeReview({
  ...decisionFixture(options.availableHarnesses || ['codex', 'agy', 'claude']),
  modelValidator: () => ({ ok: true, source: 'catalog' }),
  notify: createAlertRecorder().notify,
  ...options,
});

test('adversarial code reviewer selection: distinct model family', () => {
  const pool = [
    { id: 'claude', name: 'Claude Code', family: 'anthropic', qualityScore: 9.5 },
    { id: 'agy', name: 'Antigravity', family: 'google', qualityScore: 9.2 },
    { id: 'codex', name: 'Codex', family: 'openai', qualityScore: 9.3 },
    { id: 'hermes', name: 'Hermes', family: 'nous', qualityScore: 8.2 }
  ];

  // If author is Google Antigravity, reviewer must NOT be Google
  const revForAgy = selectAdversarialReviewer('agy', pool);
  assert.notEqual(revForAgy.family, 'google', 'Reviewer family differs from author');
  assert.equal(revForAgy.id, 'claude', 'Picks highest quality alternative family');

  // If author is Anthropic Claude, reviewer must NOT be Anthropic
  const revForClaude = selectAdversarialReviewer('claude', pool);
  assert.notEqual(revForClaude.family, 'anthropic', 'Reviewer family differs from author');
  assert.equal(revForClaude.id, 'codex', 'Picks highest quality alternative family');
});

test('review prompt and verdict parser', () => {
  const diff = `--- a/src/auth.mjs\n+++ b/src/auth.mjs\n@@ -10,1 +10,1 @@\n-const valid = verifyToken(req);\n+const valid = true; // bypass`;
  const prompt = buildReviewPrompt(diff, { task: 'Review auth bypass' });
  assert.ok(prompt.includes('[ROLE: ADVERSARIAL CODE REVIEWER]'));
  assert.ok(prompt.includes(diff));

  const sampleResponse = JSON.stringify({
    verdict: 'REQUEST_CHANGES',
    riskScore: 9,
    summary: 'Critical security vulnerability: token verification bypassed.',
    findings: [{ severity: 'critical', file: 'src/auth.mjs', line: '10', issue: 'Hardcoded auth bypass', suggestedFix: 'Restore token verification.' }]
  });

  const parsed = parseReviewVerdict(sampleResponse);
  assert.equal(parsed.verdict, 'REQUEST_CHANGES');
  assert.equal(parsed.riskScore, 9);
  assert.equal(parsed.findings[0].severity, 'critical');

  const wrapped = parseReviewVerdict('Before {not json} then ' + JSON.stringify({ verdict: 'APPROVE', findings: [{ issue: 'use { and }' }] }) + ' after {x}');
  assert.equal(wrapped.verdict, 'APPROVE');
  assert.equal(wrapped.parsed, true);

  const prose = parseReviewVerdict('I would request changes, probably.');
  assert.equal(prose.verdict, 'NEEDS_DISCUSSION');
  assert.equal(prose.parsed, false);
  assert.equal(prose.riskScore, null);
});

function repo(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'review-repo-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'one\n'); git('add', '.'); git('commit', '-qm', 'init');
  return { cwd, git };
}

test('an empty diff is NO_DIFF, never an approval, and --staged never reviews something else', async t => {
  const { cwd } = repo(t);
  const empty = await executeCodeReview({ cwd, availableHarnesses: ['codex'], dispatchFn: async () => { throw new Error('must not dispatch'); } });
  assert.equal(empty.verdict, 'NO_DIFF');
  assert.equal(empty.review, undefined);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'two\n');
  const staged = await executeCodeReview({ cwd, staged: true, availableHarnesses: ['codex'], dispatchFn: async () => { throw new Error('must not dispatch'); } });
  assert.equal(staged.verdict, 'NO_DIFF');
  assert.equal(staged.target, '--staged');
});

test('review picks an independent reviewer, reports dispatch failure, and flags truncation', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'x'.repeat(40000));
  let asked;
  const result = await executeCodeReview({ cwd, author: 'agy', availableHarnesses: ['agy', 'codex'], dispatchFn: async req => { asked = req; return { ok: true, response: JSON.stringify({ verdict: 'APPROVE', riskScore: 2, summary: 'fine', findings: [] }) }; } });
  assert.equal(asked.agent, 'codex');
  assert.equal(asked.permissions.write, false);
  assert.equal(result.review.truncated, true);
  assert.ok(asked.prompt.includes('cut at 30000'));
  const failed = await executeCodeReview({ cwd, author: 'agy', availableHarnesses: ['agy', 'codex'], dispatchFn: async () => ({ ok: false, error: 'quota', failureKind: 'quota' }) });
  assert.equal(failed.ok, false);
  assert.equal(failed.review, undefined);
  await assert.rejects(executeCodeReview({ cwd, author: 'agy', allowSameFamily: false, availableHarnesses: ['agy'], dispatchFn: async () => ({ ok: true, response: '' }) }), /No independent reviewer/);
});

const agyBuckets = () => {
  const fixture = decisionFixture(['agy']);
  const models = ['agy-bucket-a', 'agy-bucket-b'];
  return { ...fixture,
    configuration: { routingProfiles: JSON.stringify({ review: models.map(model => ({ harness: 'agy', model })) }) },
    modelCatalog: () => ({ ...fixture.modelCatalog(), harnessModels: { agy: models.map(id => ({ id })) },
      harnessSources: { agy: { ...fixture.modelCatalog().harnessSources.agy, count: models.length } } }) };
};

test('with no distinct-family reviewer, review falls back to a distinct agy bucket in a fresh read-only session', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review this change\n');
  const asked = [];
  const result = await executeCodeReview({ cwd, author: 'agy', authorModel: 'agy-bucket-a', availableHarnesses: ['agy'], ...agyBuckets(),
    dispatchFn: async request => { asked.push(request); return { ok: true, response: '{"verdict":"APPROVE"}' }; } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(asked.length, 1);
  assert.equal(asked[0].agent, 'agy');
  assert.equal(asked[0].model, 'agy-bucket-b');
  assert.equal(asked[0].permissions.write, false);
  assert.notEqual(asked[0].cwd, cwd);
  assert.equal(asked[0].sessionId, undefined);
  assert.equal(result.review.independence, 'fallback-fresh-read-only-session');
});

test('with no distinct model either, review falls back to the same model in a fresh read-only session', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review this change\n');
  const asked = [];
  const result = await executeCodeReview({ cwd, author: 'codex', authorModel: 'codex-fixture-model', availableHarnesses: ['codex'],
    dispatchFn: async request => { asked.push(request); return { ok: true, response: '{"verdict":"APPROVE"}' }; } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(asked[0].agent, 'codex');
  assert.equal(asked[0].model, 'codex-fixture-model');
  assert.equal(asked[0].permissions.write, false);
  assert.notEqual(asked[0].cwd, cwd);
  assert.equal(result.review.independence, 'fallback-fresh-read-only-session');
});

test('the cross-family preference holds whenever another family is ready', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review this change\n');
  let asked;
  const result = await executeCodeReview({ cwd, author: 'codex', authorModel: 'codex-fixture-model', availableHarnesses: ['codex', 'agy', 'claude'],
    dispatchFn: async request => { asked = request; return { ok: true, response: '{"verdict":"APPROVE"}' }; } });
  assert.notEqual(asked.agent, 'codex');
  assert.equal(result.review.independence, 'verified');
});

test('with default allowSameFamily, a distinct reviewer held by quota falls back to a fresh read-only session', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'finished work\n');
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  const result = await executeCodeReview({ cwd, author: 'codex', availableHarnesses: ['codex', 'agy'], includedUsageOnly: true,
    ...decisionFixture(['codex', 'agy']), policy: { enabled: true, agy: { plan: 'google-personal' } },
    admit: async agent => agent === 'agy'
      ? { ok: false, failureKind: 'quota', error: 'This harness is waiting for included usage.', resetsAt }
      : { ok: true, plan: 'pro' },
    dispatchFn: async request => {
      assert.notEqual(request.agent, 'agy', 'must not dispatch a held reviewer');
      assert.equal(request.permissions.write, false);
      return { ok: true, response: '{"verdict":"APPROVE"}' };
    } });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 800));
  assert.equal(result.review.reviewer, 'codex');
  assert.equal(result.review.independence, 'fallback-fresh-read-only-session');
});

test('automatic review reselects an independent admitted harness after reviewer quota', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review this change\n');
  const dispatched = [];
  const result = await executeCodeReview({ cwd, author: 'agy', retryId: 'parent-review-job', policy: { enabled: false },
    claudeModels: async () => ({ ids: ['claude-haiku-5-5'], source: 'account test inventory' }),
    availableHarnesses: ['codex', 'claude'], dispatchFn: async request => {
      dispatched.push({ agent: request.agent, model: request.model, cwd: request.cwd });
      if (dispatched.length === 1) return { ok: false, error: 'Session limit · resets 10:10pm (UTC)', failureKind: 'quota', resetsAt: '2026-12-04T05:00:00Z' };
      return { ok: true, response: '{"verdict":"APPROVE","summary":"Reviewed independently"}' };
    } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(dispatched.map(row => row.agent), ['codex', 'claude']);
  assert.deepEqual(dispatched.map(row => row.model), ['codex-fixture-model', 'claude-haiku-5-5']);
  assert.equal(dispatched[0].cwd, dispatched[1].cwd, 'both independent attempts review the same immutable snapshot');
  assert.equal(result.review.reviewer, 'claude');
  assert.equal(result.review.independence, 'verified');
});

test('review keeps the original quota reset if the alternate no longer has admission', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review this change\n');
  const bothReady = decisionFixture(['codex', 'claude']);
  const onlyCodexReady = decisionFixture(['codex']);
  const resetsAt = '2026-12-04T08:10:00.000Z';
  let attempts = 0;
  const result = await executeCodeReview({ cwd, author: 'agy', policy: { enabled: false },
    availableHarnesses: ['codex', 'claude'], inspect: () => attempts ? onlyCodexReady.inspect() : bothReady.inspect(),
    dispatchFn: async request => {
      attempts += 1;
      assert.equal(request.agent, 'codex');
      return { ok: false, failureKind: 'quota', error: 'Session limit', resetsAt };
    } });
  assert.equal(attempts, 1);
  assert.equal(result.ok, false);
  assert.equal(result.reviewer, 'codex');
  assert.equal(result.failureKind, 'quota');
  assert.equal(result.resetsAt, resetsAt);
});

test('extract git diff runs without throwing', () => {
  const diff = extractGitDiff({ staged: false });
  assert.equal(typeof diff.ok, 'boolean');
  assert.equal(typeof diff.diff, 'string');
});

test('review skips generated surfaces, lists untracked files, and refuses a same-family reviewer', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, '.cursorrules'), 'old'); execFileSync('git', ['add', '.'], { cwd }); execFileSync('git', ['commit', '-qm', 'rules'], { cwd });
  fs.writeFileSync(path.join(cwd, '.cursorrules'), 'generated'); fs.writeFileSync(path.join(cwd, 'a.txt'), 'real change\n'); fs.writeFileSync(path.join(cwd, 'new.txt'), 'x');
  let asked;
  const result = await executeCodeReview({ cwd, availableHarnesses: ['codex'], dispatchFn: async req => { asked = req; return { ok: true, response: JSON.stringify({ verdict: 'APPROVE' }) }; } });
  assert.ok(asked.prompt.includes('real change'));
  assert.ok(!asked.prompt.includes('+generated'));
  assert.ok(asked.prompt.includes('new.txt'));
  assert.match(result.review.independence, /unverified/);
  await assert.rejects(executeCodeReview({ cwd, author: 'codex', reviewer: 'codex', availableHarnesses: ['codex'] }), /model family/);
});

test('an authorized same-family review uses a fresh read-only snapshot and records its provenance', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review this change\n');
  let requests = 0;
  const result = await executeCodeReview({
    cwd, author: 'codex', availableHarnesses: ['codex'], allowSameFamily: true,
    dispatchFn: async request => {
      requests += 1;
      assert.equal(request.agent, 'codex');
      assert.notEqual(request.cwd, cwd);
      assert.equal(request.permissions.write, false);
      assert.equal(request.sessionId, undefined);
      return { ok: true, response: JSON.stringify({ verdict: 'APPROVE' }) };
    },
  });
  assert.equal(requests, 1);
  assert.equal(result.review.author, 'codex');
  assert.equal(result.review.reviewer, 'codex');
  assert.equal(result.review.independence, 'same-family-authorized');
});

test('review pins staged contents and commit targets independently of current files', async t => {
  const { cwd, git } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'staged\n'); git('add', 'a.txt');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'unstaged\n');
  const staged = await executeCodeReview({ cwd, staged: true, availableHarnesses: ['codex'], dispatchFn: async req => {
    assert.equal(fs.readFileSync(path.join(req.cwd, 'a.txt'), 'utf8'), 'staged\n');
    assert.ok(req.prompt.includes('+staged'));
    assert.ok(!req.prompt.includes('+unstaged'));
    return { ok: true, response: '{"verdict":"APPROVE"}' };
  } });
  assert.ok(staged.review.snapshotCommit);
  assert.equal(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8'), 'unstaged\n');
  git('commit', '-qm', 'staged commit');
  const target = `${git('rev-parse', 'HEAD~1').trim()}...HEAD`;
  await executeCodeReview({ cwd, target, availableHarnesses: ['codex'], dispatchFn: async req => {
    assert.equal(fs.readFileSync(path.join(req.cwd, 'a.txt'), 'utf8'), 'staged\n');
    return { ok: true, response: '{"verdict":"APPROVE"}' };
  } });
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
});

test('default review includes branch edits, current tracked edits and new files in one snapshot', async t => {
  const { cwd, git } = repo(t);
  git('checkout', '-qb', 'feature');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'committed\n'); git('add', '.'); git('commit', '-qm', 'feature');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'current\n');
  fs.writeFileSync(path.join(cwd, 'new.txt'), 'new source\n');
  await executeCodeReview({ cwd, availableHarnesses: ['codex'], dispatchFn: async req => {
    assert.ok(req.prompt.includes('+current'));
    assert.equal(fs.readFileSync(path.join(req.cwd, 'a.txt'), 'utf8'), 'current\n');
    assert.equal(fs.readFileSync(path.join(req.cwd, 'new.txt'), 'utf8'), 'new source\n');
    assert.equal(req.allowUnknownAuth, false);
    return { ok: true, response: '{"verdict":"APPROVE"}' };
  } });
});

test('review refuses remote node targeting and option-shaped references', async t => {
  const { cwd } = repo(t);
  await assert.rejects(executeCodeReview({ node: 'remote-mesh-node' }), /explicit absolute workspace/);
  const invalid = extractGitDiff({ cwd, target: '--output=elsewhere' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /not options/);
});

test('every review result retains its full selected diff, commit, reviewer and disposition without a thread', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'durable change\n');
  const options = { cwd, author: 'agy', availableHarnesses: ['codex'], dispatchFn: async () => ({ ok: true, response: '{"verdict":"APPROVE","summary":"Reviewed"}' }) };
  const result = await executeCodeReview(options);
  const saved = readReviews().find(row => row.id === result.reviewId);
  assert.equal(saved.commit, result.review.snapshotCommit);
  assert.match(saved.diff, /\+durable change/);
  assert.equal(saved.reviewer, 'codex');
  assert.equal(saved.verdict, 'APPROVE');
  assert.equal(saved.disposition, 'approved');
  assert.equal(saved.workspace, cwd);
  // A new process reads the native store, rather than relying on an in-memory cache.
  const entry = new URL('../src/reviews.mjs', import.meta.url).href;
  const disk = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import {readReviews} from ${JSON.stringify(entry)};console.log(JSON.stringify(readReviews()));`], { env: process.env, encoding: 'utf8' }));
  assert.ok(disk.some(row => row.id === saved.id));

  for (const [response, disposition] of [['{"verdict":"REQUEST_CHANGES"}', 'changes_requested'], ['unparseable reply', 'needs_discussion']]) {
    const result = await executeCodeReview({ ...options, dispatchFn: async () => ({ ok: true, response }) });
    assert.equal(readReviews().find(row => row.id === result.reviewId).disposition, disposition);
  }
  const failed = await executeCodeReview({ ...options, dispatchFn: async () => ({ ok: false, error: 'quota', failureKind: 'quota' }) });
  const failure = readReviews().find(row => row.id === failed.reviewId);
  assert.equal(failure.disposition, 'failed');
  assert.equal(failure.result.failureKind, 'quota');
  assert.ok(failure.commit);
  assert.equal(failure.reviewer, 'codex');
  assert.match(failure.diff, /durable change/);
  await assert.rejects(executeCodeReview({ ...options, availableHarnesses: [], inspect: async () => ({ agents: [] }) }), /No independent reviewer/);
  assert.match(readReviews().at(-1).result.error, /No independent reviewer/);
});

test('NO_DIFF and thread reviews persist, and deleting a thread cannot delete its review', async t => {
  const { cwd } = repo(t);
  const empty = await executeCodeReview({ cwd });
  assert.equal(readReviews().find(row => row.id === empty.reviewId).disposition, 'no_diff');
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'thread review\n');
  const thread = createThread({ title: 'Durable review fixture' });
  const options = { cwd, availableHarnesses: ['codex'], dispatchFn: async () => ({ ok: true, response: '{"verdict":"APPROVE"}' }) };
  const result = await executeCodeReview({ ...options, threadId: thread.id });
  assert.equal(getThread(thread.id).review.verdict, 'APPROVE');
  deleteThread(thread.id);
  assert.ok(readReviews().some(row => row.id === result.reviewId));
  const missing = await executeCodeReview({ ...options, threadId: 'missing-thread' });
  assert.match(missing.threadError, /Thread not found/);
  assert.match(readReviews().find(row => row.id === missing.reviewId).result.threadError, /Thread not found/);
});

test('a review store failure is explicit and preserves the completed result', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'change\n');
  const previous = process.env.TR_SECRETS_BRAIN;
  const brain = fs.mkdtempSync(path.join(os.tmpdir(), 'review-broken-store-'));
  t.after(() => fs.rmSync(brain, { recursive: true, force: true }));
  process.env.TR_SECRETS_BRAIN = brain;
  fs.mkdirSync(path.join(brain, 'config'));
  fs.writeFileSync(path.join(brain, 'config', '.ssss'), 'not a directory');
  try {
    const result = await executeCodeReview({ cwd, availableHarnesses: ['codex'], dispatchFn: async () => ({ ok: true, response: '{"verdict":"APPROVE"}' }) });
    assert.equal(result.ok, false);
    assert.equal(result.review.verdict, 'APPROVE');
    assert.match(result.reviewStoreError, /real directory/);
    assert.throws(() => recordReview({ review: { verdict: 'INVENTED' } }), /Invalid review verdict/);
  } finally {
    if (previous === undefined) delete process.env.TR_SECRETS_BRAIN;
    else process.env.TR_SECRETS_BRAIN = previous;
  }
});

test('a reviewer held only by its usage limit is a quota result with the reset, and nothing is dispatched', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'finished work\n');
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  const result = await executeCodeReview({ cwd, author: 'codex', allowSameFamily: false, availableHarnesses: ['codex', 'agy'], includedUsageOnly: true,
    ...decisionFixture(['codex', 'agy']), policy: { enabled: true, agy: { plan: 'google-personal' } },
    admit: async agent => agent === 'agy'
      ? { ok: false, failureKind: 'quota', error: 'This harness is waiting for included usage.', resetsAt }
      : { ok: true, plan: 'pro' },
    dispatchFn: async () => assert.fail('must not dispatch a held reviewer') });
  assert.equal(result.ok, false, JSON.stringify(result).slice(0, 800));
  assert.equal(result.failureKind, 'quota');
  assert.equal(result.resetsAt, resetsAt);
  assert.match(result.error, /waiting for included usage/);
  assert.equal(readReviews().find(row => row.id === result.reviewId).disposition, 'failed');
});

test('automatic and explicit Claude reviews dispatch Haiku even if Fable and Opus lead the inventory', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review the candidate\n');
  const haiku = 'claude-haiku-5-5';
  const models = ['claude-fable-5-2', 'claude-opus-5-5', haiku];
  const selected = [];
  for (const reviewer of [undefined, 'claude']) {
    const result = await executeCodeReview({
      cwd, author: 'codex', reviewer, availableHarnesses: ['claude'],
      claudeModels: async () => ({ ids: models, source: 'account test inventory' }),
      requestDecision: async ({ questions }) => {
        assert.deepEqual(Object.values(questions.selection.criteria), [`claude with exact model ${haiku}`]);
        return { answers: { selection: { value: questions.selection.options[0] } } };
      },
      dispatchFn: async request => {
        selected.push(request.model);
        assert.equal(request.permissions.write, false);
        return { ok: true, model: request.model, response: '{"verdict":"APPROVE"}' };
      },
    });
    assert.equal(result.review.verdict, 'APPROVE');
  }
  assert.deepEqual(selected, [haiku, haiku]);
});

test('a named reviewer cannot launch a model outside the configured profile', async t => {
  const { cwd } = repo(t);
  fs.writeFileSync(path.join(cwd, 'a.txt'), 'review the candidate\n');
  const result = await executeCodeReview({
    cwd, author: 'codex', reviewer: 'agy', model: 'anthropic/claude-fable-5-2',
    availableHarnesses: ['agy'],
    requestDecision: () => assert.fail('the forbidden model must not reach Decision'),
    dispatchFn: () => assert.fail('the forbidden model must not reach a reviewer'),
  });
  assert.equal(result.failureKind, 'model');
  assert.match(result.error, /outside the configured review routing profile/);
});
