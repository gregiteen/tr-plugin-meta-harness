// Imported before every test file. Tests must never reach a live store or send a real alert.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve the temp root: on macOS os.tmpdir() is under /var, a symlink to /private/var,
// which would trip the policy path guard that forbids reading a linked vault path.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mh-test-')));
process.env.AGENT_DIR = path.join(root, '.agent');
delete process.env.TR_SECRETS_BRAIN;
delete process.env.TR_GLOBAL_BRAIN_DIR;
// A suite started by a managed agent still tests operator actions against an isolated store.
delete process.env.TR_META_HARNESS_RUN;
delete process.env.TR_METAHARNESS_JOB;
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
// Test commands use a declared native runtime inside the same disposable brain.
const monitor = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'plugins', 'system-monitor');
fs.mkdirSync(monitor, { recursive: true });
fs.writeFileSync(path.join(monitor, 'plugin.json'), JSON.stringify({
  id: 'system-monitor', name: 'System Monitor fixture', version: '0.0.1',
  description: 'Test fixture for the native capacity runtime.',
  runtime: { modules: { capacity: 'capacity.mjs' } },
  ui: { home: 'home', design_tokens: 'DESIGN.md', elements: [{ id: 'home', kind: 'panel',
    tag: 'mh-capacity-fixture', module: 'capacity.mjs', description: 'Fixture home' }] },
}));
fs.copyFileSync(new URL('./capacity-fixture.mjs', import.meta.url), path.join(monitor, 'capacity.mjs'));
fs.writeFileSync(path.join(monitor, 'DESIGN.md'), '# Fixture\n');
process.env.TR_RUNTIME_PLUGINS_DIR = path.dirname(monitor);
// Explicit enabled policy in the disposable test brain; never read the operator's activation record.
const policy = path.join(process.env.AGENT_DIR, 'skills', 'total-recall', 'memory-vault', 'system', 'plugins', 'meta-harness.md');
fs.mkdirSync(path.dirname(policy), { recursive: true });
fs.writeFileSync(policy, '---\ntype: plugin_record\nplugin_id: meta-harness\ntitle: Metaharness\ndescription: Test policy\ntimestamp: "2026-01-01T00:00:00Z"\nruntime_enabled: true\n---\n');
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
