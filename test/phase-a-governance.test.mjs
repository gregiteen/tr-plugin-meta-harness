import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DEFAULT_BREAKER_LIMITS, evaluateRunawayBreakers } from '../src/alerts.mjs';
import { assertBoundedDiscreteTask, assertWorkspaceAllowed } from '../src/usage-queue.mjs';
import { includedAdmission, setHarnessEnabled, listHarnessStates, unbindClaude, readIncludedPolicy } from '../src/included-usage.mjs';
import { pruneAbandonedWorktrees } from '../src/worktree.mjs';

test('DEFAULT_BREAKER_LIMITS removes 60% weekly hard-stop while keeping tight velocity limits', () => {
  assert.equal(DEFAULT_BREAKER_LIMITS.maxWeeklyUsagePercent, null);
  assert.equal(DEFAULT_BREAKER_LIMITS.maxHourlyTokenBurn, 1_500_000);
  assert.equal(DEFAULT_BREAKER_LIMITS.maxDispatchesPer15m, 8);
  assert.equal(DEFAULT_BREAKER_LIMITS.maxInternalRunsPer15m, 5);
  const check = evaluateRunawayBreakers({
    analytics: { observedAt: new Date().toISOString(), jobs: [], rolling: { sessions: [], backgroundTokens: 0, interactiveTokens: 0 }, weeklyUsedPercent: 85 },
  });
  assert.equal(check.tripped, false);
});

test('assertBoundedDiscreteTask rejects multi-repo batches and multi-phase prompts unless explicitly scoped', () => {
  assert.throws(() => assertBoundedDiscreteTask('Update tr-plugin-agy and tr-plugin-codex together'), /Multi-repo batch rejected/);
  assert.doesNotThrow(() => assertBoundedDiscreteTask('Update tr-plugin-agy and tr-plugin-codex together', { peerWorkspaces: ['/tmp/a'] }));
  assert.doesNotThrow(() => assertBoundedDiscreteTask('Update tr-plugin-agy only'));
  assert.throws(() => assertBoundedDiscreteTask('Run Phase 1, Phase 2, and Phase 3 across all repos'), /Unbounded multi-phase/);
  const prev = process.env.TR_BLOCKED_WORKSPACES;
  process.env.TR_BLOCKED_WORKSPACES = 'blocked_demo';
  try {
    assert.throws(() => assertWorkspaceAllowed('/Users/test/blocked_demo'), /excluded by operator policy/);
  } finally {
    if (prev === undefined) delete process.env.TR_BLOCKED_WORKSPACES;
    else process.env.TR_BLOCKED_WORKSPACES = prev;
  }
});

test('setHarnessEnabled, listHarnessStates, unbindClaude, and includedAdmission honor disabledHarnesses', async () => {
  const mem = {
    data: {
      version: 1,
      enabled: true,
      claude: null,
      claudePlan: { organization: 'org-1', usageCreditsEnabled: false, verifiedAt: '2026-11-07T00:00:00.000Z' },
      agy: { plan: 'google-personal', boundAt: '2026-12-14T00:00:00.000Z' },
    },
    read(fallback) { return this.data ?? fallback; },
    write(next) { this.data = next; },
  };
  await unbindClaude({ store: mem });
  const afterUnbind = await readIncludedPolicy(mem);
  assert.equal(afterUnbind.claudePlan, undefined);
  assert.equal(afterUnbind.claudeToken, undefined);
  assert.deepEqual(afterUnbind.disabledHarnesses, ['claude']);

  await setHarnessEnabled('codex', false, { store: mem });
  const list = await listHarnessStates({ store: mem });
  assert.equal(list.harnesses.find(h => h.id === 'codex')?.enabled, false);
  assert.equal(list.harnesses.find(h => h.id === 'agy')?.enabled, true);

  const denied = await includedAdmission('codex', process.cwd(), await readIncludedPolicy(mem));
  assert.equal(denied.ok, false);
  assert.equal(denied.failureKind, 'disabled');

  await setHarnessEnabled('codex', true, { store: mem });
  const listAfter = await listHarnessStates({ store: mem });
  assert.equal(listAfter.harnesses.find(h => h.id === 'codex')?.enabled, true);
});

test('pruneAbandonedWorktrees removes unowned meta-harness-* temp worktrees cleanly', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-prune-repo-'));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-prune-scratch-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: root, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root, stdio: 'pipe' });
    fs.writeFileSync(path.join(root, 'README.md'), 'hello\n');
    execFileSync('git', ['add', '.'], { cwd: root, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: root, stdio: 'pipe' });
    const wt = path.join(scratch, 'meta-harness-abandoned-test');
    execFileSync('git', ['worktree', 'add', '--detach', wt, 'HEAD'], { cwd: root, stdio: 'pipe' });
    assert.equal(fs.existsSync(wt), true);

    const dry = pruneAbandonedWorktrees({ scratchDir: scratch, dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.removed.length, 1);
    assert.equal(fs.existsSync(wt), true);

    const applied = pruneAbandonedWorktrees({ scratchDir: scratch, dryRun: false });
    assert.equal(applied.ok, true);
    assert.equal(applied.removed.length, 1);
    assert.equal(fs.existsSync(wt), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
