import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('../src/verify-ssss.mjs', import.meta.url));

test('the SSSS gate rejects a foreign target even when invoked from the valid owner', t => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'foreign-ssss-target-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));
  fs.writeFileSync(path.join(target, 'package.json'), '{"name":"another-repository"}');
  const result = spawnSync(process.execPath, [gate, '--target', target], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.match(report.error, /Select a Meta Harness checkout/);
});
