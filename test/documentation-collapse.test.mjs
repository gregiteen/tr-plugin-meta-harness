import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DOC_SOURCES, refreshDocumentation, documentationStatus, readDocumentation } from '../src/documentation.mjs';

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

test('a catalog source caches official pages its Markdown pages link to, even when the catalog omits them', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-docs-links-'));
  const source = DOC_SOURCES.find(row => row.id === 'codex');
  const listed = `${source.prefix}auth.md`, linked = `${source.prefix}auth/ci-cd-auth.md`, dead = `${source.prefix}gone.md`;
  const requested = [];
  const fetchImpl = async target => {
    const url = String(target);
    requested.push(url);
    if (url === source.index) return body(`# Codex\n\n- [Auth](${listed})\nEnough text to be a real documentation index page.`);
    // The vendor links the HTML address of a page its catalog does not list, and a page that no longer exists.
    if (url === listed) return body(`${page('auth')}\n\nSee [CI/CD](${source.prefix}auth/ci-cd-auth) and [old](${source.prefix}gone) and [self](${source.prefix}auth).`);
    if (url === dead) return { status: 404, ok: false, headers: new Headers(), body: null };
    if (url.startsWith(source.prefix) && !url.endsWith('.md')) throw new Error(`requested the HTML address ${url}`);
    return body(page(url));
  };
  try {
    const result = await refreshDocumentation({ directory, agent: 'codex', fetchImpl });
    assert.equal(result.ok, true);
    const saved = JSON.parse(fs.readFileSync(path.join(directory, 'codex', 'index.json'), 'utf8'));
    const urls = saved.pages.map(row => row.url);
    assert.ok(urls.includes(linked), 'the linked page is cached as its Markdown export');
    assert.equal(urls.filter(url => url === listed).length, 1, 'a link back to a listed page is not fetched twice');
    assert.deepEqual(saved.skipped.map(row => row.url), [dead]);
    assert.equal(requested.filter(url => url === listed).length, 1);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('HTML pages of a catalog source still add no links', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-docs-html-'));
  const source = DOC_SOURCES.find(row => row.id === 'cursor');
  const html = `${source.prefix}overview`;
  const fetchImpl = async target => {
    const url = String(target);
    if (url === source.index) return body(`# Index\n\n- [o](${html})\nEnough text to be a real documentation index page.`);
    if (url === html) return body(`<html><a href="${source.prefix}marketing">old</a> enough words to pass the minimum length here.</html>`);
    throw new Error(`followed a navigation link ${url}`);
  };
  try {
    const result = await refreshDocumentation({ directory, agent: 'cursor', fetchImpl });
    assert.equal(result.ok, true);
    assert.equal(result.agents[0].pages, 2);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('Grok Build caches the official Markdown export when its HTML page exceeds the byte limit', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-docs-markdown-export-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = DOC_SOURCES.find(row => row.id === 'grok');
  const html = `${source.prefix}agents-window/api/origin`;
  const markdown = `${html}.md`;
  const requested = [];
  const result = await refreshDocumentation({
    directory, agent: source.id,
    fetchImpl: async target => {
      const url = String(target);
      requested.push(url);
      if (url === source.index) return body(`# Official index\n\n- [Origin API](${html})\n`);
      if (url === html) return body(Buffer.alloc(8 * 1024 * 1024 + 1, 'x'));
      assert.equal(url, markdown);
      return body(page('Origin API'));
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result.agents));
  assert.deepEqual(requested, [source.index, html, markdown]);
  assert.equal(readDocumentation({ agent: source.id, url: html, directory }).content, page('Origin API'));
});

test('the OpenClaw budget counts each official page once across HTML and Markdown aliases', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-docs-page-alias-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const source = DOC_SOURCES.find(row => row.id === 'openclaw');
  const guide = `${source.prefix}start/getting-started.md`;
  const cli = `${source.prefix}cli`;
  const requested = [];
  const result = await refreshDocumentation({
    directory, agent: source.id, maxPages: 3,
    fetchImpl: async (target, options) => {
      const url = String(target);
      requested.push(url);
      if (url === source.index) return body(`# Official index\n\n- [Guide](${guide})\n- [CLI](${cli})\n`);
      assert.equal(options.headers.Accept, 'text/markdown');
      if (url === guide) return body(`${page('Guide')}\n\nSee [CLI](${cli}).`);
      return body(page('CLI'));
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result.agents));
  assert.equal(result.agents[0].pages, 3);
  assert.deepEqual(requested, [source.index, guide, cli]);
  assert.equal(readDocumentation({ agent: source.id, url: `${cli}.md`, directory }).content, page('CLI'));
});
