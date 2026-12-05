import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function gitAt(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function attachTestRemote(t, cwd, branch = 'main') {
  const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-origin-'));
  t.after(() => fs.rmSync(origin, { recursive: true, force: true }));
  const native = fileURLToPath(new URL('../node_modules/.bin/total-recall', import.meta.url));
  const cli = path.join(origin, 'total-recall-fixture');
  fs.writeFileSync(cli, `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === 'code-quality-check') {
  if (args[args.indexOf('--tier') + 1] !== 'full') process.exit(1);
  console.log(JSON.stringify({ ok: true, tier: 'full' }));
} else {
  const result = require('node:child_process').spawnSync(${JSON.stringify(native)}, args, { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
`, { mode: 0o700 });
  process.env.TOTAL_RECALL_BIN = cli;
  gitAt(origin, 'init', '--bare', '-q', '-b', branch);
  gitAt(cwd, 'remote', 'add', 'origin', origin);
  gitAt(cwd, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  return { origin, remoteGit: (...args) => gitAt(origin, ...args) };
}

export const approveReview = async () => ({ ok: true, review: { verdict: 'APPROVE', parsed: true, findings: [] } });
