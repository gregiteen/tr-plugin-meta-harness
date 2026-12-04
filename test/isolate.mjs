// Imported before every test file. Tests must never reach a live store or send a real alert.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-harness-test-'));
process.env.AGENT_DIR = path.join(root, '.agent');
delete process.env.TR_SECRETS_BRAIN;
// A suite started by a managed agent still tests operator actions against an isolated store.
delete process.env.TR_META_HARNESS_RUN;
// Deadline tests supply the host budget they intend to exercise.
delete process.env.TR_PLUGIN_TIMEOUT_MS;
// Isolated checkouts do not have the sibling Total Recall source tree. Use the declared test host.
process.env.TR_PACKAGE_ROOT ||= fileURLToPath(new URL('../node_modules/total-recall-brain/', import.meta.url));
process.env.CODEX_HOME = path.join(root, '.codex');
process.env.TR_META_HARNESS_TEST_MODE = '1';
process.env.TR_META_HARNESS_ALERT_TEST_SINK ||= path.join(root, 'alerts.jsonl');
// Usage telemetry and the circuit breaker read Claude's session logs. Tests never read the real ones.
process.env.CLAUDE_HOME = path.join(root, '.claude', 'projects');
process.env.TOTAL_RECALL_BIN = path.join(root, 'no-total-recall');
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
