import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { get, list, install, verify } from '../src/gate-adapters/index.mjs';

test('gate-adapters registry resolves all 11 harnesses and aliases', () => {
  const ids = ['claude', 'agy', 'codex', 'dsh', 'hermes', 'openclaw', 'cursor', 'devin', 'grok', 'cline', 'pi'];
  for (const id of ids) {
    const adapter = get(id);
    assert.ok(adapter, `adapter for ${id} should exist`);
    assert.ok(adapter.level.startsWith('enforced'));
    assert.strictEqual(typeof adapter.parse, 'function');
    assert.strictEqual(typeof adapter.emit, 'function');
    assert.strictEqual(typeof adapter.install, 'function');
    assert.strictEqual(typeof adapter.verify, 'function');
  }

  // Aliases
  assert.strictEqual(get('antigravity')?.id, 'agy');
  assert.strictEqual(get('claude-code')?.id, 'claude');
  assert.strictEqual(get('windsurf')?.id, 'devin');
  assert.strictEqual(get('nonexistent'), null);

  const all = list();
  assert.strictEqual(all.length, 11);
});

test('cursor adapter parse and emit', () => {
  const cursor = get('cursor');
  const p = cursor.parse({ event: 'beforeShellExecution', command: 'git pull' });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'git pull');

  const outDeny = cursor.emit({ decision: 'deny', reason: 'receipt required' }, 'beforeShellExecution');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"permission":"deny"'));
});

test('devin adapter parse and emit', () => {
  const devin = get('devin');
  const p = devin.parse({ event: 'PreToolUse', tool: 'exec', toolInput: { cmd: 'make build' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'make build');

  const outDeny = devin.emit({ decision: 'deny', reason: 'blocked' }, 'PreToolUse');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"decision":"deny"'));
});

test('grok adapter parse and emit', () => {
  const grok = get('grok');
  const p = grok.parse({ hookEventName: 'PreToolUse', toolName: 'Bash', toolInput: { command: 'cargo test' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'cargo test');

  const outDeny = grok.emit({ decision: 'deny', reason: 'preflight gate' }, 'PreToolUse');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"decision":"deny"'));
});

test('cline adapter parse and emit', () => {
  const cline = get('cline');
  const p = cline.parse({ event: 'beforeTool', toolName: 'execute_command', input: { command: 'rm -f a.txt' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'rm -f a.txt');

  const outDeny = cline.emit({ decision: 'deny', reason: 'denied' }, 'beforeTool');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"skip":true'));
  assert.ok(outDeny.stdout.includes('"cancel":true'));
});

test('pi adapter parse and emit', () => {
  const pi = get('pi');
  const p = pi.parse({ event: 'tool_call', toolName: 'execute', input: { command: 'node test.js' } });
  assert.strictEqual(p.tool, 'shell');
  assert.strictEqual(p.command, 'node test.js');

  const outDeny = pi.emit({ decision: 'deny', reason: 'unauthorized' }, 'tool_call');
  assert.strictEqual(outDeny.exitCode, 2);
  assert.ok(outDeny.stdout.includes('"block":true'));
});

test('adapter install and verify across all 11 harnesses', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'all-adapters-test-'));
  try {
    const harnesses = ['claude', 'agy', 'codex', 'dsh', 'hermes', 'openclaw', 'cursor', 'devin', 'grok', 'cline', 'pi'];
    for (const h of harnesses) {
      const installRes = install(h, { home: tmpHome });
      assert.ok(installRes.added.length > 0, `install should add hooks for ${h}`);

      const v = verify(h, { home: tmpHome });
      assert.strictEqual(v.installed, true, `${h} should be installed in tmpHome`);
      assert.strictEqual(v.exercised, true, `${h} should exercise synthetic deny`);
      assert.ok(v.level.startsWith('enforced'));
    }
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
