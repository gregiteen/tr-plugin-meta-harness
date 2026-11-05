// Imported before every test file. Tests must never reach a live store or send a real alert.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-test-'));
process.env.AGENT_DIR = path.join(root, '.agent');
delete process.env.TR_SECRETS_BRAIN;
process.env.CODEX_HOME = path.join(root, '.codex');
process.env.TOTAL_RECALL_BIN = path.join(root, 'no-total-recall');
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
