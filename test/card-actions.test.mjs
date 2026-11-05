import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.HTMLElement = class {};
const elements = new Map();
globalThis.customElements = { get: id => elements.get(id), define: (id, value) => elements.set(id, value) };
const { CommandFleetCard } = await import('../ui/card.js');

function card() {
  const instance = new CommandFleetCard(), calls = [];
  instance.render = () => {};
  instance.host = { run: async (command, args) => { calls.push({ command, args }); return command === 'status' ? { agents: [{ id: 'codex', name: 'Codex' }] } : { ok: true }; } };
  return { instance, calls };
}

test('changing the fleet node requests that node and clears stale results on failure', async () => {
  const { instance, calls } = card();
  await instance.switchNode('build-box');
  assert.deepEqual(calls[0], { command: 'status', args: ['--node', 'build-box', '--json'] });
  instance.host.run = async () => { throw new Error('Node offline'); };
  await instance.refreshFleet();
  assert.deepEqual(instance.agents, []);
  assert.equal(instance.loadError, 'Node offline');
});

test('reviews attach the selected thread and its actual implementer author', async () => {
  const { instance, calls } = card();
  instance.threads = [{ id: 'thread-one', platform: 'universal', turns: [{ role: 'Implementer', agent: 'codex' }] }];
  instance.selectedThreadId = 'thread-one';
  await instance.executeReview('main');
  assert.deepEqual(calls[0].args, ['main...HEAD', '--author', 'codex', '--node', 'local', '--thread', 'thread-one', '--json']);
  instance.selectedThreadId = null;
  await instance.executeReview();
  assert.match(instance.reviewVerdict.error, /Select the author/);
  assert.equal(calls.length, 1, 'an unknown author cannot dispatch a guessed independent reviewer');
});

test('coordination and routed execution explicitly request gates and owned background jobs', async () => {
  const { instance, calls } = card();
  instance.coordinationInput = 'Implement the requested change';
  instance.coordinationMode = 'race';
  await instance.executeCoordination(true);
  assert.equal(calls[0].command, 'coordinate');
  assert.ok(calls[0].args.includes('--gate'));
  assert.ok(calls[0].args.includes('--background'));
  await instance.executeRoute('Implement change', true);
  assert.equal(calls[1].command, 'route');
  assert.ok(calls[1].args.includes('--gate'));
});
