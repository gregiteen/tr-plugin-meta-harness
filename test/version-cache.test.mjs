import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeInstalledVersion } from '../src/worker.mjs';

test('probeInstalledVersion caches verified versions by binary fingerprint and invalidates when binary changes', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-ver-cache-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, 'fake-cli');
  const counter = path.join(tmp, 'calls.txt');
  fs.writeFileSync(bin, `#!/bin/sh\necho x >> "${counter}"\necho "fake-cli 1.2.3"\n`, { mode: 0o755 });
  const env = { ...process.env, TR_SECRETS_BRAIN: path.join(tmp, 'brain') };

  const first = await probeInstalledVersion('fake-cache-test', bin, { env });
  assert.equal(first.version, '1.2.3');
  assert.equal(first.cached, undefined);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 1);
  const cacheFile = path.join(tmp, 'brain', 'memory-derived', 'meta-harness', 'version-cache.json');
  assert.equal(fs.existsSync(cacheFile), true, 'version-cache.json must be persisted to disk');
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8'))['fake-cache-test'].version, '1.2.3');

  // Second call hits cache without executing binary
  const second = await probeInstalledVersion('fake-cache-test', bin, { env });
  assert.equal(second.version, '1.2.3');
  assert.equal(second.cached, true);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 1);

  // Updating binary invalidates cache automatically
  fs.writeFileSync(bin, `#!/bin/sh\necho x >> "${counter}"\necho "fake-cli 2.0.0"\n`, { mode: 0o755 });
  const now = new Date(Date.now() + 5000);
  fs.utimesSync(bin, now, now);
  const third = await probeInstalledVersion('fake-cache-test', bin, { env });
  assert.equal(third.version, '2.0.0');
  assert.equal(third.cached, undefined);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 2);

  // noCache forces fresh probe
  const fourth = await probeInstalledVersion('fake-cache-test', bin, { env, noCache: true });
  assert.equal(fourth.version, '2.0.0');
  assert.equal(fourth.cached, undefined);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 3);
});
