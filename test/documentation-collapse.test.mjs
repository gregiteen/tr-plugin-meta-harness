import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOC_SOURCES, refreshDocumentation, documentationStatus } from '../src/documentation.mjs';

const body = text => ({ status: 200, ok: true, headers: new Headers(), body: (async function* () { yield Buffer.from(text); })() });
const page = name => `# ${name}\n\nThis page documents ${name} in enough words to pass the minimum length.`;

/** Serve a Cursor index listing `count` pages under the approved prefix. */
function site(count) {
  const source = DOC_SOURCES.find(row => row.id === 'cursor');
  const urls = Array.from({ length: count }, (_, i) => `${source.prefix}page-${i}.md`);
  return async target => (String(target) === source.index
    ? body(`# Index\n\n${urls.map(url => `- [p](${url})`).join('\n')}\nEnough text to be a real documentation index page.`)
    : body(page(String(target))));
}

test('Grok and Cursor read the documentation origin their old addresses redirect to', () => {
  const byId = Object.fromEntries(DOC_SOURCES.map(row => [row.id, row]));
  assert.equal(byId.grok.index, 'https://docs.grok.com/llms.txt');
  assert.equal(byId.grok.prefix, 'https://docs.grok.com/build/');
  assert.equal(byId.cursor.index, 'https://docs.grok.com/build/agents-window/llms.txt');
  assert.equal(byId.cursor.prefix, 'https://docs.grok.com/build/agents-window/');
});

test('a refresh that collapses to a fraction of the last complete set fails and keeps the last set', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-docs-collapse-'));
  try {
    const first = await refreshDocumentation({ directory, agent: 'cursor', fetchImpl: site(40) });
    assert.equal(first.ok, true);
    assert.equal(first.agents[0].pages, 41);

    // The index now answers with a catalog that lists nothing under the prefix, as a moved index does.
    const collapsed = await refreshDocumentation({ directory, agent: 'cursor', fetchImpl: site(0) });
    assert.equal(collapsed.ok, false);
    assert.match(collapsed.agents[0].error, /collapsed from 41 pages to 1/);
    assert.equal(collapsed.agents[0].pages, 41);

    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'cursor', 'index.json'), 'utf8'));
    assert.equal(saved.pages.length, 41);
    assert.equal(documentationStatus({ directory, agent: 'cursor' }).agents[0].fresh, false);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a modest shrink is still a successful refresh', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-docs-shrink-'));
  try {
    await refreshDocumentation({ directory, agent: 'cursor', fetchImpl: site(40) });
    const smaller = await refreshDocumentation({ directory, agent: 'cursor', fetchImpl: site(25) });
    assert.equal(smaller.ok, true);
    assert.equal(smaller.agents[0].pages, 26);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
