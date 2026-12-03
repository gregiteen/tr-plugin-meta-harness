import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { briefPaths, briefCommits, checkBriefPaths, briefPathRefusal } from '../src/brief-paths.mjs';
import { validateDispatchRequest } from '../src/dispatch-request.mjs';
import { runDispatch } from '../src/background-dispatch.mjs';

let repo, candidate, later;
const git = (...args) => {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const write = (file, text = 'export {};\n') => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const commit = message => {
  git('add', '-A');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', message);
  return git('rev-parse', '--short=8', 'HEAD');
};

before(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-brief-')));
  git('init', '-q');
  write('src/cli/plugin/create.mjs');
  write('src/cli/plugin/import.mjs');
  write('src/cli/plugin/old.mjs');
  commit('first');
  fs.rmSync(path.join(repo, 'src/cli/plugin/old.mjs'));
  candidate = commit('candidate removes old.mjs');
  write('src/cli/plugin/later.mjs');
  later = commit('later adds later.mjs');
  write('docs/projects/PLAN_TRACKER.md', '# private\n');
  fs.writeFileSync(path.join(repo, '.git/info/exclude'), 'docs/projects\n');
});
after(() => fs.rmSync(repo, { recursive: true, force: true }));

const request = (prompt, extra = {}) => validateDispatchRequest({ agent: 'codex', cwd: repo, prompt, ...extra });

test('a brief yields its repository paths and skips URLs, absolute paths, globs and outside paths', () => {
  assert.deepEqual(briefPaths(
    'Review `src/cli/plugin/create.mjs` and ./src/cli/plugin/import.mjs:12. See https://example.com/docs/page.html, ' +
    '/Users/someone/project/src/file.mjs, ~/notes/todo.md, ../sibling/src/file.mjs, src/**/*.spec.mjs, ' +
    'docs/<PREFIX>/X.md, example.com/a/b.html and .agent/skills/ssss/SKILL.md. Use and/or judgment.'),
  ['src/cli/plugin/create.mjs', 'src/cli/plugin/import.mjs', '.agent/skills/ssss/SKILL.md']);
});

test('only tokens that resolve to a commit count as named commits', () => {
  assert.deepEqual(briefCommits(repo, `Compare ${candidate} with deadbeef12 and job 5fbdf1be-43f0-46b7-ad0c-adb35f7278c5.`), [candidate]);
});

test('the recorded failure is refused: a review brief names a file absent at the candidate commit', async () => {
  const brief = `Review the candidate ${candidate}. Read src/cli/plugin/create.mjs and src/cli/plugin/from-skill.mjs.`;
  assert.deepEqual(checkBriefPaths({ cwd: repo, prompt: brief }), { missing: ['src/cli/plugin/from-skill.mjs'], commits: [candidate] });
  const result = await runDispatch(request(brief), { jobId: 'brief-paths-test' });
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'brief');
  assert.equal(result.launchPrevented, true);
  assert.deepEqual(result.missingPaths, ['src/cli/plugin/from-skill.mjs']);
  assert.match(result.error, new RegExp(`do not exist at ${candidate}: src/cli/plugin/from-skill\\.mjs`));
  assert.match(result.error, /allowMissingPaths/);
});

test('a tracked file added after the candidate is refused; one the candidate deleted passes', () => {
  assert.deepEqual(checkBriefPaths({ cwd: repo, prompt: `At ${candidate} review src/cli/plugin/later.mjs` })?.missing, ['src/cli/plugin/later.mjs']);
  assert.equal(checkBriefPaths({ cwd: repo, prompt: `At ${candidate} review the removal of src/cli/plugin/old.mjs` }), null);
  assert.equal(checkBriefPaths({ cwd: repo, prompt: `Review ${candidate}..${later}: src/cli/plugin/later.mjs` }), null);
});

test('without a named commit the workspace and HEAD decide', () => {
  assert.equal(checkBriefPaths({ cwd: repo, prompt: 'Review src/cli/plugin/create.mjs, b/src/cli/plugin/later.mjs and docs/projects/PLAN_TRACKER.md' }), null);
  assert.deepEqual(checkBriefPaths({ cwd: repo, prompt: 'Review src/cli/plugin/old.mjs' })?.missing, ['src/cli/plugin/old.mjs']);
  assert.match(briefPathRefusal(request('Review src/cli/plugin/old.mjs')).error, /do not exist in the workspace/);
});

test('an untracked private plan passes beside a named commit', () => {
  assert.equal(checkBriefPaths({ cwd: repo, prompt: `Review ${candidate} and record it in docs/projects/PLAN_TRACKER.md` }), null);
});

test('writing, overridden, internal, remote and non-repository requests are not checked', () => {
  const brief = 'Read src/cli/plugin/from-skill.mjs';
  assert.equal(briefPathRefusal(request(brief, { permissions: { read: true, write: true } })), null);
  assert.equal(briefPathRefusal(request(brief, { allowMissingPaths: true })), null);
  assert.equal(briefPathRefusal({ ...request(brief), internalReasoning: true }), null);
  assert.equal(briefPathRefusal(request(brief, { node: 'build-box' })), null);
  assert.equal(briefPathRefusal({ ...request(brief), cwd: os.tmpdir() }), null);
  assert.equal(briefPathRefusal({ ...request(brief), cwd: path.join(repo, 'absent') }), null);
  assert.throws(() => request(brief, { allowMissingPaths: 'yes' }), /allowMissingPaths must be a boolean/);
  assert.equal(briefPathRefusal(request(brief)).failureKind, 'brief');
});
