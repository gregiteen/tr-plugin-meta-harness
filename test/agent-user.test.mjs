import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentUserRequired, gitProtectionPaths, grantAgentAccess, mcpAccess, readAgentUser, resolveAgentAccount, verifyAgentHome, writeAgentUser } from '../src/agent-user.mjs';
import { dispatchAgent, INCLUDED_BILLING } from '../src/worker.mjs';
import { configDir } from '../src/paths.mjs';
import { execFileSync } from 'node:child_process';
import { commitAll, gitPointerProblem, isDirty, recordGitPointer, removeWorktree } from '../src/worktree.mjs';
import { workerProgram } from '../src/executor.mjs';
import { dispatchWithReceipt } from './orchestrator-context.mjs';
import { executeRoutedTask } from '../src/cascade.mjs';
import { runSession } from '../src/session/run.mjs';

/** A real lstat that reports another owner, because tests cannot chown. */
const asUid = uid => file => new Proxy(fs.lstatSync(file), { get: (target, key) => key === 'uid' ? uid : typeof target[key] === 'function' ? target[key].bind(target) : target[key] });
const TOKEN = 'sk-ant-oat01-fixture_token-not-real';
const PASSWD = 'agent:x:1234:5678:Agent:/home/agent:/bin/bash\n';
const account = { user: 'agent', uid: 1234, gid: 5678, home: '/home/agent' };
/** A stat that reports a closed 0700 directory owned by root, so every ancestor needs an entry. */
const closed = () => ({ mode: 0o40700, uid: 0, gid: 0 });
const scratch = t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-user-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};

test('the agent user name is validated and uid 0 is refused', () => {
  const exec = (file, args) => { assert.equal(file, 'getent'); return args[1] === 'root' ? 'root:x:0:0:root:/root:/bin/bash\n' : PASSWD; };
  assert.deepEqual(resolveAgentAccount('agent', { exec }), account);
  assert.throws(() => resolveAgentAccount('root', { exec }), /must not be root/);
  for (const bad of ['Agent', '1agent', 'a b', '', 'a'.repeat(33), 'a;rm']) assert.throws(() => resolveAgentAccount(bad, { exec }), /must match/);
  assert.throws(() => resolveAgentAccount('ghost', { exec: () => { throw new Error('exit 2'); } }), /does not exist/);
  assert.throws(() => resolveAgentAccount('ghost', { exec: () => '' }), /does not exist/);
  for (const passwd of ['agent:x:-1:1:Agent:/home/agent:/bin/bash', 'agent:x:12::Agent:/home/agent:/bin/bash',
    'agent:x:12:1:Agent:relative:/bin/bash', 'agent:x:4294967295:1:Agent:/home/agent:/bin/bash']) {
    assert.throws(() => resolveAgentAccount('agent', { exec: () => passwd }), /does not exist/);
  }
});

test('the configured user is stored, cleared and validated, and only the operator may change it', async () => {
  assert.equal(await readAgentUser(), null);
  await assert.rejects(writeAgentUser('Bad Name'), /must match/);
  await writeAgentUser('agent');
  assert.equal(await readAgentUser(), 'agent');
  process.env.TR_META_HARNESS_RUN = '1';
  try { await assert.rejects(writeAgentUser(null), /Only the operator/); } finally { delete process.env.TR_META_HARNESS_RUN; }
  await writeAgentUser(null);
  assert.equal(await readAgentUser(), null);
});

test('a separate user is required only on Linux as root', () => {
  assert.equal(agentUserRequired({ platform: 'linux', euid: 0 }), true);
  assert.equal(agentUserRequired({ platform: 'linux', euid: 1000 }), false);
  assert.equal(agentUserRequired({ platform: 'darwin', euid: 0 }), false);
  assert.equal(agentUserRequired({ platform: 'linux', euid: undefined }), process.geteuid?.() === 0);
});

test('home readiness checks access under the target uid/gid without changing ownership', () => {
  let call;
  verifyAgentHome(account, { exec: (file, args, options) => { call = { file, args, options }; } });
  assert.equal(call.file, process.execPath);
  assert.deepEqual(call.options, { uid: account.uid, gid: account.gid, cwd: account.home,
    env: { HOME: account.home, USER: account.user, LOGNAME: account.user } });
  assert.match(call.args.at(-1), /accessSync/);
  assert.throws(() => verifyAgentHome(account, { exec: () => { throw new Error('EACCES'); } }), /provision it before dispatch/);
});

test('grants use setfacl only: execute on ancestors, rwX with a default on writable, rX on read-only', t => {
  const root = scratch(t);
  const work = path.join(root, 'work'); const prompts = path.join(root, 'prompts'); const log = path.join(root, 'logs', 'job.events.jsonl');
  fs.mkdirSync(work); fs.mkdirSync(prompts); fs.mkdirSync(path.dirname(log)); fs.writeFileSync(log, '');
  const calls = [];
  grantAgentAccess(account, { writable: [work, log], readOnly: [prompts] }, { exec: (file, args) => { calls.push([file, ...args]); return ''; }, stat: closed, namedEntry: () => false });
  const ancestors = [];
  for (let dir = root; ; dir = path.dirname(dir)) { ancestors.unshift(dir); if (dir === '/') break; }
  ancestors.push(path.dirname(log));
  const expectedAncestors = [...new Set(ancestors)].filter(dir => ![work, prompts, log].includes(dir)).sort();
  assert.deepEqual(calls.slice(0, -3).map(call => call[3]).sort(), expectedAncestors);
  for (const call of calls.slice(0, -3)) assert.deepEqual(call.slice(0, 3), ['setfacl', '-m', 'u:agent:x']);
  assert.deepEqual(calls.slice(-3), [
    ['setfacl', '-R', '-m', 'u:agent:rX', prompts],
    ['setfacl', '-R', '-m', 'u:agent:rwX,d:u:agent:rwX', work],
    ['setfacl', '-m', 'u:agent:rwX', log],
  ]);
});

test('ancestors the agent can already traverse get no execute-only entry that would narrow its access', t => {
  const root = scratch(t);
  const work = path.join(root, 'work');
  const middle = path.join(root, 'middle');
  const deep = path.join(middle, 'deep');
  fs.mkdirSync(deep, { recursive: true }); fs.mkdirSync(work);
  const parent = path.dirname(root);
  const stat = modes => dir => ({ mode: modes.get(dir) ?? 0o40755, uid: 0, gid: modes.groups?.get(dir) ?? 0 });
  const entries = (items, modes, namedEntry = () => false) => {
    const calls = [];
    grantAgentAccess(account, { writable: items }, { exec: (file, args) => { calls.push([file, ...args]); return ''; }, stat: stat(modes), namedEntry });
    return calls.filter(call => call[2] === 'u:agent:x').map(call => call[3]);
  };
  const open = new Map([['/', 0o40755], [parent, 0o41777], [root, 0o40755]]);
  assert.deepEqual(entries([work], open), [], 'a 1777 /tmp-like directory and a 755 / get no entry');
  const closedRoot = new Map([['/', 0o40755], [parent, 0o40700], [root, 0o40755]]);
  assert.deepEqual(entries([work], closedRoot), [parent], 'a 700 /root-like directory needs an entry');
  assert.deepEqual(entries([work], closedRoot, dir => dir === parent), [], 'an existing named entry is left as it is');
  const grouped = new Map([['/', 0o40755], [parent, 0o40710], [root, 0o40755]]);
  grouped.groups = new Map([[parent, account.gid]]);
  assert.deepEqual(entries([work], grouped), [], 'the agent group already has execute');
  grouped.groups = new Map([[parent, 1]]);
  assert.deepEqual(entries([work], grouped), [parent], 'another group does not count');
  assert.deepEqual(entries([deep], open), [], 'deeper ancestors follow the same rule');
});

test('ancestor ACL inspection preserves named entries returned by getfacl', t => {
  const root = scratch(t);
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  for (const qualifier of [account.user, String(account.uid)]) {
    for (const permissions of ['rwx', 'r--', '---']) {
      const calls = [];
      grantAgentAccess(account, { writable: [work] }, {
        stat: closed,
        exec: (file, args) => {
          calls.push([file, ...args]);
          if (file === 'getfacl') return `user::rwx\nuser:${qualifier}:${permissions}\ngroup::---\nmask::rwx\nother::---\n`;
          return '';
        },
      });
      assert.ok(calls.some(call => call[0] === 'getfacl' && call.at(-1) === root));
      assert.deepEqual(calls.filter(call => call[0] === 'setfacl'), [
        ['setfacl', '-R', '-m', 'u:agent:rwX,d:u:agent:rwX', work],
      ], `preserve ${qualifier}:${permissions}, even when it does not allow traversal`);
    }
  }
});

test('an ACL for another user or a default entry does not suppress a needed ancestor grant', t => {
  const root = scratch(t);
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const calls = [];
  grantAgentAccess(account, { writable: [work] }, {
    stat: dir => dir === root ? closed() : { mode: 0o40755, uid: 0, gid: 0 },
    exec: (file, args) => {
      calls.push([file, ...args]);
      return file === 'getfacl' ? 'user::rwx\nuser:another:rwx\ndefault:user:agent:rwx\nother::---\n' : '';
    },
  });
  assert.deepEqual(calls.filter(call => call[0] === 'setfacl' && call[2] === 'u:agent:x'), [
    ['setfacl', '-m', 'u:agent:x', root],
  ]);
});

test('failed ancestor ACL inspection stops before it can overwrite an existing entry', t => {
  const root = scratch(t);
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  assert.throws(() => grantAgentAccess(account, { writable: [work] }, {
    stat: closed,
    exec: file => {
      assert.equal(file, 'getfacl', 'no setfacl after an unverified ACL');
      throw new Error('Permission denied');
    },
  }), /getfacl failed.*cannot preserve existing ACLs/);
});

test('read grants preserve executable bits and cannot downgrade writable checkout contents', t => {
  const root = scratch(t);
  const work = path.join(root, 'work'); const code = path.join(work, 'src'); const binary = path.join(root, 'claude');
  fs.mkdirSync(code, { recursive: true }); fs.writeFileSync(binary, '', { mode: 0o755 });
  const calls = [];
  grantAgentAccess(account, { writable: [work], readOnly: [code, binary] }, { exec: (file, args) => calls.push([file, ...args]) });
  assert.ok(calls.some(call => JSON.stringify(call) === JSON.stringify(['setfacl', '-m', 'u:agent:rX', binary])));
  assert.ok(!calls.some(call => call.at(-1) === code), 'the checkout write grant already covers source');
  assert.deepEqual(calls.at(-1), ['setfacl', '-R', '-m', 'u:agent:rwX,d:u:agent:rwX', work]);
});

test('protect grants git directories read-only after every other grant, inside or outside the checkout', t => {
  const root = scratch(t);
  const work = path.join(root, 'work'); const inside = path.join(work, '.git'); const outside = path.join(root, 'repo.git');
  fs.mkdirSync(inside, { recursive: true }); fs.mkdirSync(outside);
  const calls = [];
  grantAgentAccess(account, { writable: [work], protect: [outside, inside, path.join(root, 'absent.git')] }, { exec: (file, args) => calls.push([file, ...args]) });
  const recursive = calls.findIndex(call => call.at(-1) === work && call[3] === 'u:agent:rwX,d:u:agent:rwX');
  assert.ok(recursive >= 0);
  assert.deepEqual(calls.slice(recursive + 1), [
    ['setfacl', '-R', '-m', 'u:agent:rX,d:u:agent:rX', outside],
    ['setfacl', '-R', '-m', 'u:agent:rX,d:u:agent:rX', inside],
  ]);
  assert.ok(calls.some(call => call[2] === 'u:agent:x' && call[3] === root), 'the outside git dir is reachable through execute on its ancestors');
  assert.ok(!calls.some(call => call.at(-1) === inside && call[3].includes('w')), 'nothing grants write to a git directory');
});

test('protect grants a worktree pointer file read access only and refuses a symlink', t => {
  const root = scratch(t);
  const work = path.join(root, 'work'); const pointer = path.join(work, '.git');
  fs.mkdirSync(work); fs.writeFileSync(pointer, 'gitdir: /elsewhere\n');
  const calls = [];
  grantAgentAccess(account, { writable: [work], protect: [pointer] }, { exec: (file, args) => calls.push([file, ...args]) });
  assert.deepEqual(calls.at(-1), ['setfacl', '-m', 'u:agent:r', pointer]);
  fs.rmSync(pointer); fs.symlinkSync(work, pointer);
  assert.throws(() => grantAgentAccess(account, { writable: [work], protect: [pointer] }, { exec: () => '' }), /symlink/);
});

test('metadata owned by the agent or containing symlinks is refused before any writable grant', t => {
  const root = scratch(t), dot = path.join(root, '.git');
  fs.mkdirSync(dot);
  fs.writeFileSync(path.join(dot, 'config'), '');
  const exec = () => assert.fail('unsafe metadata must be refused before granting any access');
  assert.throws(() => grantAgentAccess(account, { writable: [root], protect: [dot] }, {
    exec, lstat: file => file.endsWith('config') ? asUid(account.uid)(file) : fs.lstatSync(file),
  }), /owned by the agent user/);
  fs.symlinkSync(path.join(root, 'editable-config'), path.join(dot, 'linked-config'));
  assert.throws(() => grantAgentAccess(account, { writable: [root], protect: [dot] }, { exec }), /symlink/);
});

test('root refuses to commit after the agent replaced or re-owned .git', t => {
  const dir = scratch(t);
  const run = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  run(['init', '-q']); run(['config', 'user.email', 'a@b.c']); run(['config', 'user.name', 'a']);
  fs.writeFileSync(path.join(dir, 'file.txt'), 'one');
  const asRoot = asUid(0);
  recordGitPointer(dir);
  assert.throws(() => commitAll(dir, 'x', { lstat: asUid(1234) }), /not owned by root/, 'a .git owned by another user is refused');
  assert.equal(commitAll(dir, 'ok', { lstat: asRoot }).length, 40, 'an unchanged root-owned .git commits');
  fs.writeFileSync(path.join(dir, 'file.txt'), 'two');
  assert.throws(() => commitAll(dir, 'x', { lstat: asUid(1234) }), /not owned by root/);
  const moved = path.join(dir, '.git-moved');
  fs.renameSync(path.join(dir, '.git'), moved);
  fs.symlinkSync(moved, path.join(dir, '.git'));
  assert.throws(() => commitAll(dir, 'x', { lstat: asRoot }), /symlink/);
  fs.rmSync(path.join(dir, '.git'));
  fs.mkdirSync(path.join(dir, '.git'));
  assert.throws(() => commitAll(dir, 'x', { lstat: asRoot }), /replaced/);
});

test('root refuses to commit when a worktree .git pointer file changed, and a run without a record is unchanged', t => {
  const dir = scratch(t);
  const pointer = path.join(dir, '.git');
  const asRoot = asUid(0);
  fs.writeFileSync(pointer, 'gitdir: /repo/.git/worktrees/one\n');
  assert.equal(gitPointerProblem(dir), null, 'no agent-user run recorded, so nothing is checked');
  recordGitPointer(dir);
  assert.equal(gitPointerProblem(dir, { lstat: asRoot }), null);
  fs.writeFileSync(pointer, 'gitdir: /agent/hooks\n');
  assert.throws(() => commitAll(dir, 'x', { lstat: asRoot }), /changed/);
  fs.rmSync(pointer);
  assert.throws(() => commitAll(dir, 'x', { lstat: asRoot }), /removed/);
  fs.writeFileSync(pointer, 'gitdir: /repo/.git/worktrees/one\n');
  const mid = scratch(t);
  recordGitPointer(mid);
  fs.mkdirSync(path.join(mid, '.git'));
  assert.throws(() => commitAll(mid, 'x', { lstat: asRoot }), /created/);
});

test('pointer snapshots detect identical-content replacement and byte changes lost by UTF-8 decoding', t => {
  const dir = scratch(t), pointer = path.join(dir, '.git');
  const original = Buffer.from([0x67, 0xff]);
  fs.writeFileSync(pointer, original);
  recordGitPointer(dir);
  fs.writeFileSync(pointer, Buffer.from([0x67, 0xfe]));
  assert.throws(() => commitAll(dir, 'x', { lstat: asUid(0) }), /changed/);
  fs.renameSync(pointer, `${pointer}.old`);
  fs.writeFileSync(pointer, original);
  assert.throws(() => commitAll(dir, 'x', { lstat: asUid(0) }), /replaced/);
  assert.throws(() => recordGitPointer(dir, { lstat: asUid(0) }), /replaced/, 'another run cannot bless replaced metadata');
  assert.throws(() => isDirty(dir), /Refusing to run git as root/, 'status must not execute git after refusal');
});

test('root refuses new nested git metadata, including a previously uninitialized submodule', t => {
  for (const bare of [false, true]) {
    const dir = scratch(t), nested = path.join(dir, 'nested');
    fs.mkdirSync(nested);
    recordGitPointer(dir);
    if (bare) {
      fs.mkdirSync(path.join(nested, 'objects')); fs.mkdirSync(path.join(nested, 'refs'));
      fs.writeFileSync(path.join(nested, 'HEAD'), 'ref: refs/heads/main\n');
    } else fs.writeFileSync(path.join(nested, '.git'), 'gitdir: /agent/metadata\n');
    assert.throws(() => commitAll(dir, 'x', { lstat: asUid(0) }), /was created/);
    assert.throws(() => isDirty(dir), /was created/);
  }
});

test('discovery protects real main, linked, nested, submodule-style and bare metadata before launch', t => {
  const root = scratch(t), main = path.join(root, 'main'), work = path.join(root, 'work');
  fs.mkdirSync(main);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(main, 'init', '-q'); git(main, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'init');
  git(main, 'worktree', 'add', '-q', '--detach', work);
  const nested = path.join(work, 'nested'), separate = path.join(root, 'separate.git');
  fs.mkdirSync(nested); git(nested, 'init', '-q', '--separate-git-dir', separate);
  const bare = path.join(work, 'bare.git'); git(work, 'init', '-q', '--bare', bare);
  fs.symlinkSync(main, path.join(work, 'do-not-follow'));
  const mainPaths = gitProtectionPaths(main);
  assert.deepEqual(mainPaths, [path.join(main, '.git')]);
  const protectedPaths = gitProtectionPaths(work);
  for (const item of [path.join(main, '.git'), path.join(work, '.git'), path.join(nested, '.git'), separate, bare]) {
    assert.ok(protectedPaths.includes(item), `protect ${item}`);
  }
  assert.ok(!protectedPaths.some(item => item.includes('do-not-follow')));
  const commands = [];
  grantAgentAccess(account, { writable: [work], protect: protectedPaths }, { exec: (file, args) => commands.push([file, ...args]) });
  const write = commands.findIndex(call => call.at(-1) === work && call[3]?.includes('rwX'));
  assert.equal(commands.slice(write + 1).length, protectedPaths.length);
  for (const call of commands.slice(write + 1)) assert.match(call.at(-2), /^u:agent:r(?:X,d:u:agent:rX)?$/);
  recordGitPointer(work, { protect: protectedPaths });
  assert.equal(gitPointerProblem(work, { lstat: asUid(0) }), null);
  fs.appendFileSync(path.join(nested, '.git'), 'changed');
  assert.throws(() => commitAll(work, 'x', { lstat: asUid(0) }), /changed/);
  fs.rmSync(path.join(work, '.git'));
  fs.symlinkSync(path.join(main, '.git'), path.join(work, '.git'));
  assert.throws(() => gitProtectionPaths(work), /symlink/);
});

test('a checkout with metadata cannot silently skip protection when git discovery fails', t => {
  const dir = scratch(t);
  fs.mkdirSync(path.join(dir, '.git'));
  assert.throws(() => gitProtectionPaths(dir, { exec: () => { throw new Error('discovery failed'); } }), /Cannot resolve git metadata/);
  assert.throws(() => gitProtectionPaths(dir, { exec: () => '' }), /empty common directory/);
});

test('portable workers include the module that owns git snapshots', () => {
  const program = workerProgram({ operation: 'inspect' });
  assert.ok(program.includes('"worktree.mjs":'));
  assert.ok(program.includes('function recordGitPointer'));
});

const fixturePointers = new Map();
function tamper(req) {
  fixturePointers.set(req.cwd, fs.readFileSync(path.join(req.cwd, '.git')));
  recordGitPointer(req.cwd);
  fs.writeFileSync(path.join(req.cwd, 'agent-edit.txt'), 'keep this');
  fs.appendFileSync(path.join(req.cwd, '.git'), 'tampered');
  return { ok: true, response: 'done' };
}
const preservedCheckouts = new Map();
function parentRepo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-user-parent-')));
  preservedCheckouts.set(dir, []);
  t.after(() => {
    for (const directory of preservedCheckouts.get(dir)) {
      // The fixture deliberately corrupts the pointer; restore its original bytes before safe teardown.
      fs.writeFileSync(path.join(directory, '.git'), fixturePointers.get(directory));
      fixturePointers.delete(directory);
      removeWorktree(dir, directory);
    }
    preservedCheckouts.delete(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'init'], { cwd: dir });
  return dir;
}
function cleanupPreserved(t, parent, directory) {
  // Cleanup through the trusted parent, without entering the tampered checkout.
  preservedCheckouts.get(parent).push(directory);
}

test('managed direct dispatch reports a refused commit and preserves its checkout', async t => {
  const cwd = parentRepo(t);
  const result = await dispatchWithReceipt({ agent: 'claude', cwd, prompt: 'edit', permissions: { write: true } }, {
    manageWrites: true, usagePolicy: async () => ({ enabled: false }), record: async () => ({ id: 'fixture' }), dispatchFn: tamper,
  });
  cleanupPreserved(t, cwd, result.keptWorktree);
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'security');
  assert.match(result.error, /Refusing to run git as root/);
  assert.ok(result.branch);
  assert.equal(fs.readFileSync(path.join(result.keptWorktree, 'agent-edit.txt'), 'utf8'), 'keep this');
});

test('without an agent-user record direct-dispatch commit failures retain their existing behavior', async t => {
  const cwd = parentRepo(t);
  let checkout;
  await assert.rejects(dispatchWithReceipt({ agent: 'codex', cwd, prompt: 'edit', permissions: { write: true } }, {
    manageWrites: true, usagePolicy: async () => ({ enabled: false }), dispatchFn: req => {
      checkout = req.cwd;
      fs.writeFileSync(path.join(checkout, '.env'), 'fixture');
      return { ok: true };
    },
  }), /Refusing to commit files that look like credentials/);
  assert.equal(fs.existsSync(checkout), false, 'the ordinary failure still uses the original cleanup path');
});

test('cascade preserves a tampered checkout without status, review, gate, push or escalation', async t => {
  const cwd = parentRepo(t);
  let calls = 0;
  const result = await executeRoutedTask('edit', { cwd, route: { selected: 'claude' }, pool: ['claude', 'codex'], progressDir: false,
    provideDependencies: () => ({ action: 'none' }), dispatchFn: req => { calls++; return tamper(req); },
    gate: true, gateFn: () => assert.fail('unsafe checkout must not run a gate'), reviewFn: () => assert.fail('unsafe checkout must not run review'),
  });
  cleanupPreserved(t, cwd, result.attempts[0].keptWorktree);
  assert.equal(result.ok, false);
  assert.equal(result.failureKind, 'security');
  assert.equal(calls, 1);
  const [attempt] = result.attempts;
  assert.match(attempt.wipError, /Refusing to run git as root/);
  assert.equal(fs.readFileSync(path.join(attempt.keptWorktree, 'agent-edit.txt'), 'utf8'), 'keep this');
});

test('a missing setfacl or a failed grant names the acl package', t => {
  const root = scratch(t);
  const failingExec = error => file => {
    if (file === 'getfacl') return 'user::rwx\ngroup::---\nother::---\n';
    assert.equal(file, 'setfacl');
    throw error;
  };
  assert.throws(() => grantAgentAccess(account, { writable: [root] }, { exec: failingExec(Object.assign(new Error('spawn setfacl ENOENT'), { code: 'ENOENT' })) }), /setfacl is not installed.*acl package/);
  assert.throws(() => grantAgentAccess(account, { writable: [root] }, { exec: failingExec(Object.assign(new Error('failed'), { stderr: 'Operation not supported' })) }), /setfacl failed.*acl package.*Operation not supported/);
});

function claudeFixture(t) {
  const cwd = scratch(t);
  fs.writeFileSync(path.join(cwd, 'claude'), '', { mode: 0o700 });
  const probe = async (file, args) => ({ exitCode: 0, stdout: args.includes('auth')
    ? JSON.stringify({ loggedIn: true, apiProvider: 'firstParty', authMethod: 'oauth_token', orgId: 'org', subscriptionType: 'max' }) : '2.1.0' });
  const request = { agent: 'claude', cwd, prompt: 'Inspect', jobId: 'job-1', permissions: { write: true },
    [INCLUDED_BILLING]: { claudeToken: TOKEN } };
  return { cwd, probe, request, env: { HOME: cwd, PATH: cwd, CLAUDE_CONFIG_DIR: '/root/.claude',
    XDG_CONFIG_HOME: '/root/.config', XDG_DATA_HOME: '/root/.local/share', CLAUDE_CODE_OAUTH_TOKEN: 'ambient-not-auth' } };
}

test('Claude as root on Linux with no configured user fails before launch', async t => {
  const { probe, request, env } = claudeFixture(t);
  let launched = false;
  await assert.rejects(dispatchAgent(request, { env, probe, bootstrap: async () => 'Context',
    agentUser: { platform: 'linux', euid: 0, exec: () => PASSWD }, sessionRunner: async () => { launched = true; return { ok: true }; } }),
  error => error.code === 'NOT_READY' && /agent-user <name>/.test(error.message));
  assert.equal(launched, false);
});

test('Claude as root runs as the configured user with grants and the Auth token', async t => {
  const { cwd, probe, request, env } = claudeFixture(t);
  await writeAgentUser('agent');
  t.after(() => writeAgentUser(null));
  const common = path.join(scratch(t), 'repo.git');
  fs.mkdirSync(common);
  const commands = [];
  const exec = (file, args) => {
    commands.push([file, ...args]);
    if (file === 'getent') return PASSWD;
    if (file === 'git') return `${common}\n`;
    return '';
  };
  let launch;
  let temporary;
  const bootstrap = async ({ bootstrapDirectory }) => { temporary = bootstrapDirectory; return 'Context'; };
  await dispatchAgent(request, { env, probe, bootstrap, agentUser: { platform: 'linux', euid: 0, exec },
    sessionRunner: async options => { launch = options; return { ok: true, response: 'done' }; } });
  assert.deepEqual(launch.runAs, { uid: 1234, gid: 5678 });
  assert.equal(launch.env.HOME, '/home/agent');
  assert.equal(launch.env.USER, 'agent');
  assert.equal(launch.env.LOGNAME, 'agent');
  for (const key of ['CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) assert.equal(launch.env[key], undefined);
  assert.equal(launch.env.CLAUDE_CODE_OAUTH_TOKEN, TOKEN);
  assert.equal(launch.env.GIT_CONFIG_COUNT, '1');
  assert.equal(launch.env.GIT_CONFIG_KEY_0, 'safe.directory');
  assert.equal(launch.env.GIT_CONFIG_VALUE_0, cwd);
  assert.equal(launch.args[launch.args.indexOf('--permission-mode') + 1], 'bypassPermissions');
  const grants = commands.filter(call => call[0] === 'setfacl' && call.includes('-R'));
  assert.ok(grants.some(call => call[3] === 'u:agent:rwX,d:u:agent:rwX' && call[4] === cwd), 'cwd is writable');
  assert.ok(!grants.some(call => call[3] === 'u:agent:rwX,d:u:agent:rwX' && call[4] === common), 'git common dir is never writable');
  assert.deepEqual(grants.at(-1), ['setfacl', '-R', '-m', 'u:agent:rX,d:u:agent:rX', common]);
  assert.ok(grants.some(call => call[3] === 'u:agent:rX' && call[4] === temporary), 'bootstrap dir is readable');
  const files = commands.filter(call => call[0] === 'setfacl' && call[2] === 'u:agent:rwX').map(call => path.basename(call[3]));
  assert.deepEqual(files.sort(), ['job-1.events.jsonl', 'job-1.inbox.jsonl']);
  assert.ok(!commands.some(call => /secrets|chown/.test(call.join(' '))));
});

test('worker protects main-checkout .git and linked-checkout pointer/common metadata before launch', async t => {
  await writeAgentUser('agent'); t.after(() => writeAgentUser(null));
  for (const linked of [false, true]) {
    const { cwd, probe, request, env } = claudeFixture(t);
    const dot = path.join(cwd, '.git');
    const common = linked ? path.join(scratch(t), 'repo.git') : dot;
    fs.mkdirSync(common);
    if (linked) fs.writeFileSync(dot, `gitdir: ${common}/worktrees/job\n`);
    const commands = [];
    await dispatchAgent(request, { env, probe, bootstrap: async () => 'Context',
      agentUser: { platform: 'linux', euid: 0, lstat: asUid(0), exec: (file, args) => {
        commands.push([file, ...args]);
        if (file === 'getent') return PASSWD;
        if (file === 'git') return linked ? common : '.git';
        return '';
      } }, sessionRunner: async () => {
        const grants = commands.filter(call => call[0] === 'setfacl');
        const write = grants.findIndex(call => call.at(-1) === cwd && call[3]?.includes('rwX'));
        assert.ok(write >= 0);
        assert.deepEqual(grants.at(-1), linked ? ['setfacl', '-m', 'u:agent:r', dot]
          : ['setfacl', '-R', '-m', 'u:agent:rX,d:u:agent:rX', dot]);
        assert.ok(grants.slice(write + 1).some(call => call.at(-1) === common && call[3] === 'u:agent:rX,d:u:agent:rX'));
        assert.equal(gitPointerProblem(cwd, { lstat: asUid(0) }), null);
        return { ok: true };
      } });
  }
});

test('without the root requirement Claude launches as before, with no runAs', async t => {
  const { probe, request, env } = claudeFixture(t);
  let launch;
  await dispatchAgent(request, { env, probe, bootstrap: async () => 'Context', agentUser: { platform: 'darwin', euid: 0 },
    sessionRunner: async options => { launch = options; return { ok: true, response: 'done' }; } });
  assert.equal(launch.runAs, undefined);
  assert.equal(launch.env.HOME, env.HOME);
  assert.equal(launch.env.CLAUDE_CONFIG_DIR, env.CLAUDE_CONFIG_DIR);
});

test('direct Claude dispatch generates one job identity before granting MCP files', async t => {
  const { request, env, probe } = claudeFixture(t);
  delete request.jobId;
  const previous = process.env.TR_METAHARNESS_JOB;
  delete process.env.TR_METAHARNESS_JOB;
  t.after(() => { if (previous === undefined) delete process.env.TR_METAHARNESS_JOB; else process.env.TR_METAHARNESS_JOB = previous; });
  await writeAgentUser('agent'); t.after(() => writeAgentUser(null));
  const calls = [];
  let launch;
  await dispatchAgent(request, { env, probe, bootstrap: async () => 'Context',
    agentUser: { platform: 'linux', euid: 0, exec: (file, args) => {
      calls.push([file, ...args]); if (file === 'getent') return PASSWD;
      if (file === 'git') throw new Error('not a checkout'); return '';
    } }, sessionRunner: async options => { launch = options; return { ok: true }; } });
  assert.match(launch.request.jobId, /^session-[a-f0-9-]+$/);
  for (const suffix of ['inbox.jsonl', 'events.jsonl']) assert.ok(calls.some(call =>
    call[2] === 'u:agent:rwX' && call.at(-1) === path.join(configDir(), 'jobs', `${launch.request.jobId}.${suffix}`)));
});

test('MCP grants only its job files under the brain, source code and the Node executable', async () => {
  const access = await mcpAccess('scoped-job');
  assert.deepEqual(access.writable, ['inbox.jsonl', 'events.jsonl'].map(suffix => path.join(configDir(), 'jobs', `scoped-job.${suffix}`)));
  assert.equal(access.readOnly.length, 2);
  assert.equal(access.readOnly[1], fs.realpathSync(process.execPath));
  assert.ok(!access.readOnly.includes(configDir()));
  assert.ok(access.readOnly[0].endsWith(`${path.sep}src`));
  await assert.rejects(mcpAccess('../other-job'), /Invalid job ID/);
});

test('the session runner forwards runAs and the account environment to its driver', async t => {
  const runAs = { uid: 1234, gid: 5678 };
  let received;
  const result = await runSession({ request: { agent: 'claude', cwd: scratch(t), prompt: 'Inspect', jobId: 'identity-forwarding' },
    adapter: { id: 'claude' }, args: [], env: { HOME: account.home, USER: account.user, LOGNAME: account.user }, prompt: 'Context', runAs,
    driverFactory: options => {
      received = options;
      return { capabilities: {}, start: async () => {}, done: Promise.resolve({ ok: true, response: 'done' }),
        next: async () => ({ ok: true, structured: { met: true, evidence: ['verified'], remaining: [] } }), close: async () => {} };
    } });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(received.runAs, runAs);
  assert.equal(received.env.HOME, account.home);
  assert.equal(received.env.TR_METAHARNESS_JOB, 'identity-forwarding');
});

test('agent-user CLI shows, sets and clears; its manifest arguments use explicit positions/flags', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url)));
  const command = manifest.cli.subcommands.find(c => c.name === 'agent-user');
  assert.equal(command.args.find(a => a.name === 'name').positional, true);
  assert.equal(command.args.find(a => a.name === 'clear').flag, '--clear');
  const cli = args => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `process.geteuid = () => 1000; const {run} = await import('./cli.mjs'); await run(${JSON.stringify(['node', 'cli', 'meta-harness', 'agent-user', ...args, '--json'])});`],
  { encoding: 'utf8', env: process.env }));
  assert.equal(cli([]).user, null);
  assert.equal(cli(['agent']).user, 'agent');
  assert.equal(cli([]).user, 'agent');
  assert.equal(cli(['--clear']).user, null);
});
