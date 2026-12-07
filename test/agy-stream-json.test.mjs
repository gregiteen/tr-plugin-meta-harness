import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createResumeDriver } from '../src/session/resume.mjs';

function fakeSpawn(lines, exitCode = 0) {
  return () => {
    const child = new EventEmitter();
    child.pid = 42424;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    queueMicrotask(() => {
      child.emit('spawn');
      for (const line of lines) child.stdout.write(`${JSON.stringify(line)}\n`);
      child.stdout.end();
      child.stderr.end();
      child.emit('close', exitCode, null);
    });
    return child;
  };
}

test('agy v1.5.25 event/step_update stream-json extracts response, tool activity, sessionId, and usage', async () => {
  const events = [];
  const driver = createResumeDriver({
    harness: 'agy',
    binary: 'agy',
    cwd: process.cwd(),
    onEvent: e => events.push(e),
    spawnFn: fakeSpawn([
      { event: 'init', conversation_id: 'conv-123', init: { model: 'gemini-4-neon-medium' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 0, state: 'DONE', step_type: 'user_input' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 1, state: 'ACTIVE', step_type: 'tool_call', tool_name: 'run_command' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 1, state: 'DONE', step_type: 'tool_call', tool_name: 'run_command' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Hello ' } },
      { event: 'step_update', step_update: { conversation_id: 'conv-123', step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: 'world!', usage: { input_tokens: 1200, output_tokens: 45 } } },
    ]),
  });

  await driver.start('Say hello');
  const result = await driver.done;
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
  assert.equal(result.response, 'Hello world!');
  assert.equal(result.sessionId, 'conv-123');
  assert.equal(result.usage.inputTokens, 1200);
  assert.equal(result.usage.outputTokens, 45);
  assert.ok(events.some(e => e.kind === 'step-start' && e.text === 'run_command'));
  assert.ok(events.some(e => e.kind === 'step-end' && e.text === 'run_command'));
  assert.ok(events.some(e => e.kind === 'message' && e.text === 'Hello '));
});
