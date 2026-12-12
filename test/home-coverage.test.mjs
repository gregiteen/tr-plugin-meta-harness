import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The Home composes pages from ui/chunks. A command declared without a page block is
// invisible there, and only the plugin skill's external battery used to notice.
const manifest = JSON.parse(fs.readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
const declared = manifest.cli.subcommands.map((command) => command.name);
const directory = new URL('../ui/chunks/', import.meta.url);

function inlineList(frontmatter, key, file) {
  const line = frontmatter.split('\n').find((entry) => entry.startsWith(`${key}:`));
  assert.ok(line, `${file} needs ${key}`);
  const match = /^[a-z]+:\s*\[(.*)\]\s*$/.exec(line);
  assert.ok(match, `${file} must write ${key} as an inline list`);
  return match[1].split(',').map((item) => item.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

const blocks = fs.readdirSync(directory).filter((file) => file.endsWith('.md')).map((file) => {
  const source = fs.readFileSync(new URL(file, directory), 'utf8');
  const end = source.indexOf('\n---', 3);
  assert.ok(source.startsWith('---\n') && end > 0, `${file} needs frontmatter`);
  const frontmatter = source.slice(4, end);
  return {
    file,
    surfaces: inlineList(frontmatter, 'surfaces', file),
    operations: inlineList(frontmatter, 'operations', file),
    data: frontmatter.includes('\ndata:') ? inlineList(frontmatter, 'data', file) : [],
  };
});

test('every declared command has a page block', () => {
  const covered = new Set(blocks.filter((block) => block.surfaces.includes('page')).flatMap((block) => block.operations));
  assert.deepEqual(declared.filter((name) => !covered.has(name)), []);
});

test('every block names declared commands only, and binds data to its own operations', () => {
  const unknown = [];
  for (const block of blocks) {
    for (const operation of block.operations) if (!declared.includes(operation)) unknown.push(`${block.file}: ${operation}`);
    for (const binding of block.data) {
      const [operation, pointer] = binding.split(':');
      if (!block.operations.includes(operation) || !pointer?.startsWith('/')) unknown.push(`${block.file}: ${binding}`);
    }
  }
  assert.deepEqual(unknown, []);
});
