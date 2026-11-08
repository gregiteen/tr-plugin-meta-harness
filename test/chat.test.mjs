import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { chatTarget, setChatDefault } from '../src/chat.mjs';
import { configDir } from '../src/paths.mjs';

test('Chat preserves its owner default while changing the draft selection', () => {
  const initial = chatTarget('project:my project');
  assert.equal(initial.configured, false);
  assert.ok(initial.choices.some(({ id }) => id === 'codex'));
  assert.equal(fs.existsSync(configDir()), false);
  assert.throws(() => setChatDefault('unknown'), /registered Metaharness adapter/);

  setChatDefault('codex');
  const first = chatTarget('project:my project');
  const second = chatTarget('global,project:work,tenant:docs,project:work');
  assert.deepEqual(first.harness, { id: 'codex', name: 'Codex' });
  assert.deepEqual(second.harness, first.harness);
  for (const [target, ids] of [
    [first, '["project:my project"]'],
    [second, '["global","project:work","tenant:docs"]'],
  ]) {
    assert.ok(target.context.includes(ids));
    const href = new URL(target.href);
    assert.equal(href.protocol + '//' + href.hostname + href.pathname, 'codex://threads/new');
    assert.deepEqual([...href.searchParams], [['prompt', target.context]]);
  }
  assert.throws(() => chatTarget('global,\nproject:another'), /bounded comma-separated/);
  assert.throws(() => chatTarget('global,not-a-brain'), /brain IDs/);

  for (const url of [
    'javascript:alert(1)', 'file:///etc/passwd', 'https://user:secret@example.com',
    'https://example.com?token=secret', 'codex://settings', 'codex://threads/new?prompt=other',
  ]) {
    assert.throws(() => setChatDefault('codex', url), /HTTPS launch URL/);
  }
  assert.equal(chatTarget().harness.id, 'codex');

  setChatDefault('claude', 'https://example.com/chat');
  const explicit = chatTarget('project:work');
  assert.equal(explicit.href, 'https://example.com/chat');
  assert.ok(explicit.context.includes('project:work'));
  setChatDefault('claude');
  assert.equal(chatTarget('project:work').href, undefined);
});
