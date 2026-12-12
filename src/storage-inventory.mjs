/** Read-only owner reconciliation. This report never archives, restores, or removes native sessions. */
import fs from 'node:fs';
import path from 'node:path';
import { configDir, codexHomes } from './paths.mjs';
import { activeManagedJobIds, exactJob, validJobId } from './jobs.mjs';
import { listIncludedJobs } from './usage-queue.mjs';
import { readReceipts } from './learner.mjs';

const nativeId = /([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.jsonl(?:\.zst)?$/i;
const readMetadata = file => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Unsafe session metadata');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
};
const entries = dir => {
  try {
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Session root is not a directory');
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
};
function scanNative(root) {
  const files = [];
  const stack = [root];
  let unclassified = 0;
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of entries(dir)) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(file);
      else if (entry.isSymbolicLink()) unclassified++;
      else if (entry.isFile() && entry.name.startsWith('rollout-')) {
        const id = nativeId.exec(entry.name)?.[1]?.toLowerCase();
        if (!id) { unclassified++; continue; }
        const stat = fs.lstatSync(file);
        if (!stat.isFile()) { unclassified++; continue; }
        files.push({ id, bytes: stat.size });
      }
    }
  }
  return { files, unclassified };
}
const evidenceKey = (harness, id) => harness + ':' + (harness === 'codex' ? id.toLowerCase() : id);
const add = (map, key, row) => { if (!map.has(key)) map.set(key, []); map.get(key).push(row); };

export async function inventoryNativeStorage({
  directory = path.join(configDir(), 'jobs'), homes = codexHomes(process.env.CODEX_HOME),
  queue = listIncludedJobs, receipts = readReceipts, active = () => activeManagedJobIds({ directory }),
  lookup = exactJob, details = false,
} = {}) {
  if (path.resolve(homes.managed) === path.resolve(homes.interactive)) throw new Error('Managed and interactive storage must be separate');
  const names = entries(directory);
  const owners = new Map(), ambiguous = new Set(), ledger = new Map(), recovery = new Set(), activeIds = new Set(await active());
  const rows = await queue();
  const queueById = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    if (!['running','waiting'].includes(row.status) && !row.needsReview) continue;
    for (const subtask of row.subtasks || []) {
      for (const item of [subtask, subtask?.continuation, ...(subtask?.attempts || [])]) {
        if (typeof item?.sessionId === 'string' && typeof item?.harness === 'string') {
          recovery.add(evidenceKey(item.harness, item.sessionId));
        }
      }
    }
  }
  for (const row of await receipts()) {
    if (row.node !== 'local' || typeof row.harness !== 'string' || typeof row.sessionId !== 'string' ||
        !validJobId(row.jobId)) continue;
    add(ledger, evidenceKey(row.harness, row.sessionId), row.jobId);
  }
  let incomplete = 0;
  for (const entry of names.filter(entry => entry.name.endsWith('.session.json'))) {
    const id = entry.name.slice(0, -'.session.json'.length);
    try {
      if (!entry.isFile() || !validJobId(id)) throw new Error('Unknown owner');
      const saved = readMetadata(path.join(directory, entry.name));
      const status = readMetadata(path.join(directory, id + '.status.json'));
      if (typeof status.session_id !== 'string' || !status.session_id || typeof status.harness !== 'string' ||
          !path.isAbsolute(saved.workspace || '')) throw new Error('Unknown session');
      if (saved.request?.agent !== status.harness) {
        if (typeof saved.request?.agent === 'string') ambiguous.add(evidenceKey(saved.request.agent, status.session_id));
        ambiguous.add(evidenceKey(status.harness, status.session_id));
        throw new Error('Ambiguous session owner');
      }
      add(owners, evidenceKey(status.harness, status.session_id), { id, branch: Boolean(saved.branch), state: status.state });
    } catch { incomplete++; }
  }
  const native = scanNative(path.join(homes.managed, 'sessions'));
  const archived = scanNative(path.join(homes.managed, 'archived_sessions'));
  const interactive = [scanNative(path.join(homes.interactive, 'sessions')), scanNative(path.join(homes.interactive, 'archived_sessions'))];
  const interactiveIds = new Set(interactive.flatMap(scan => scan.files.map(file => file.id)));
  const interactiveUnknown = interactive.some(scan => scan.unclassified > 0);
  const duplicates = new Map();
  for (const file of native.files) duplicates.set(file.id, (duplicates.get(file.id) || 0) + 1);
  const groups = {}, records = [];
  let bytes = 0;
  for (const file of native.files.sort((a,b) => a.id.localeCompare(b.id) || a.bytes-b.bytes)) {
    const key = evidenceKey('codex', file.id);
    const saved = owners.get(key) || [];
    const ids = [...new Set([...saved.map(owner => owner.id), ...(ledger.get(key) || [])])].sort();
    const queueRows = ids.map(id => queueById.get(id));
    let reason = 'terminal-owner-needs-archive-verification';
    if (interactiveIds.has(file.id)) reason = 'interactive-overlap';
    else if (interactiveUnknown) reason = 'interactive-inventory-incomplete';
    else if (duplicates.get(file.id) > 1) reason = 'duplicate-native-id';
    else if (ids.some(id => activeIds.has(id)) || queueRows.some(row => row?.status === 'running') ||
      saved.some(owner => ['running','stalled','starting'].includes(owner.state))) reason = 'active-or-unresolved';
    else if (recovery.has(key) || queueRows.some(row => row?.status === 'waiting' || row?.needsReview) ||
      saved.some(owner => owner.branch)) reason = 'retained-or-recoverable';
    else if (ambiguous.has(key)) reason = 'ambiguous-owner-metadata';
    else if (!ids.length) reason = 'unknown-owner';
    else if (!saved.length || ids.some(id => {
      try {
        const job = lookup(id);
        return !job?.result || job.result.queued || job.result.held || job.result.branch ||
          job.result.sessionId !== file.id && !saved.some(owner => owner.id === id);
      } catch { return true; }
    })) reason = 'incomplete-receipt';
    const bucket = groups[reason] ||= { files: 0, bytes: 0 };
    bucket.files++; bucket.bytes += file.bytes; bytes += file.bytes;
    if (details) records.push({ sessionId: file.id, ownerIds: ids, bytes: file.bytes, reason });
  }
  return { ok: true, dryRun: true, archiveAuthorized: false, jobFiles: names.length,
    savedSessionIdentities: owners.size, incompleteMetadata: incomplete,
    managedCodex: { files: native.files.length, bytes, archivedFiles: archived.files.length,
      unclassifiedEntries: native.unclassified + archived.unclassified, interactiveIdentities: interactiveIds.size,
      interactiveUnclassifiedEntries: interactive.reduce((sum, scan) => sum + scan.unclassified, 0) },
    classification: groups, ...(details ? { records } : {}) };
}
