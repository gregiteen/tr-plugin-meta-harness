import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// This plugin is linked live into the machine, so a manifest edit takes effect at once.
// Core rejects the whole manifest over one bad argument, so keep its argument rules here.
const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
const subcommands = manifest.cli.subcommands;

test('every CLI argument satisfies the rules core validates', () => {
  for (const sub of subcommands) {
    for (const arg of sub.args || []) {
      const where = `${sub.name}.${arg.name}`;
      assert.match(arg.name, /^[a-z][a-zA-Z0-9]*$/, `${where} must be camelCase`);
      assert.ok(arg.label, `${where} needs a label`);
      assert.ok(['string', 'boolean', 'number'].includes(arg.type), `${where} has an unknown type`);
    }
  }
});

test('route, coordinate and review declare --timeout-ms, which the CLI accepts', () => {
  const cli = fs.readFileSync(new URL('../cli.mjs', import.meta.url), 'utf8');
  assert.match(cli, /'--timeout-ms'/);
  for (const name of ['route', 'coordinate', 'review']) {
    const arg = subcommands.find((sub) => sub.name === name).args.find((a) => a.flag === '--timeout-ms');
    assert.equal(arg?.name, 'timeoutMs', `${name} must declare timeoutMs`);
    assert.equal(arg.type, 'number');
  }
});

test('the gate adapter module stays declared, because the preflight gate loads it on every tool call', () => {
  assert.equal(manifest.runtime.modules['gate-adapters'], 'src/gate-adapters/index.mjs');
});

test('cancel declares its job and allows time for the cancellation result', () => {
  const cancel = subcommands.find(command => command.name === 'cancel');
  assert.equal(cancel.effect, 'write');
  assert.equal(cancel.args[0].name, 'job');
  assert.equal(cancel.args[0].required, true);
  assert.ok(cancel.timeout_ms > 60_000);
});

test('the skill names every command and option, at the plugin version', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
  const skill = fs.readFileSync(new URL('../skills/meta-harness/SKILL.md', import.meta.url), 'utf8');
  const missing = [];
  for (const command of manifest.cli.subcommands) {
    if (!new RegExp(`(?<![\\w-])${command.name}(?![\\w-])`).test(skill)) missing.push(command.name);
    for (const arg of command.args || []) if (arg.flag && arg.flag !== '--json' && !skill.includes(arg.flag)) missing.push(`${command.name} ${arg.flag}`);
  }
  assert.deepEqual(missing, []);
  assert.match(skill, new RegExp(`^version: ${manifest.version.replaceAll('.', '\\.')}$`, 'm'));
});
