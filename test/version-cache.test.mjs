import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeInstalledVersion, HARNESS_VERSION_FAILURE_TTL_MS } from '../src/worker.mjs';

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

test('probeInstalledVersion negative-caches version probe failures with bounded TTL', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-ver-neg-cache-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, 'slow-cli');
  const counter = path.join(tmp, 'calls.txt');
  fs.writeFileSync(bin, `#!/bin/sh\necho x >> "${counter}"\nsleep 2\n`, { mode: 0o755 });
  const env = { ...process.env, TR_SECRETS_BRAIN: path.join(tmp, 'brain') };
  let clock = 1_700_000_000_000;
  const now = () => clock;

  const first = await probeInstalledVersion('slow-cache-test', bin, { env, timeoutMs: 150, now });
  assert.equal(first.version, null);
  assert.equal(first.failure, 'timeout');
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 1);

  // Within TTL, returns cached failure immediately without spawning binary
  clock += 1000;
  const second = await probeInstalledVersion('slow-cache-test', bin, { env, timeoutMs: 150, now });
  assert.equal(second.version, null);
  assert.equal(second.failure, 'timeout');
  assert.equal(second.cached, true);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 1);

  // After TTL expires, re-probes
  clock += HARNESS_VERSION_FAILURE_TTL_MS + 1000;
  const third = await probeInstalledVersion('slow-cache-test', bin, { env, timeoutMs: 150, now });
  assert.equal(third.failure, 'timeout');
  assert.equal(third.cached, undefined);
  assert.equal(fs.readFileSync(counter, 'utf8').trim().split('\n').length, 2);
});
