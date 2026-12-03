import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function gitAt(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

export function attachTestRemote(t, cwd, branch = 'main') {
  process.env.TOTAL_RECALL_BIN = fileURLToPath(new URL('../node_modules/.bin/total-recall', import.meta.url));
  const origin = fs.mkdtempSync(path.join(os.tmpdir(), 'metaharness-origin-'));
  t.after(() => fs.rmSync(origin, { recursive: true, force: true }));
  gitAt(origin, 'init', '--bare', '-q', '-b', branch);
  gitAt(cwd, 'remote', 'add', 'origin', origin);
  gitAt(cwd, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
  return { origin, remoteGit: (...args) => gitAt(origin, ...args) };
}

export const approveReview = async () => ({ ok: true, review: { verdict: 'APPROVE', parsed: true, findings: [] } });
