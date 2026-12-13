/** Read-only Operator Alerts reservation verification; never an execution authorization. */
import { createHash } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { configDir } from './paths.mjs';
import { hostModule } from './executor.mjs';
import { manualOrchestrationRefusal } from './configuration.mjs';

export async function inspectAlertResponseOwner(identity, {
  manualRefusal = manualOrchestrationRefusal,
  loadOwner = async () => {
    const { loadPluginModule } = await hostModule('plugin-runtime');
    return loadPluginModule('operator-alerts', 'response-owner', { activeRequired: true });
  },
} = {}) {
  const refusal = await manualRefusal();
  if (refusal) return refusal;
  if (process.env.TR_META_HARNESS_RUN) return { ok: false, failureKind: 'worker-submission', launchPrevented: true };
  const rejected = { ok: false, failureKind: 'alert-owner-unavailable', launchPrevented: true,
    error: 'No exact local Operator Alerts reservation could be verified.' };
  if (!identity || Object.keys(identity).sort().join(',') !== 'agent,attemptId,conditionKey' ||
      !/^[a-f0-9]{64}$/.test(identity.conditionKey || '') ||
      !/^[a-f0-9]{32}$/.test(identity.attemptId || '') ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(identity.agent || '')) return rejected;
  try {
    const owner = await loadOwner();
    const reservation = await owner.readReservedAlertResponse(identity);
    if (!reservation || reservation.conditionKey !== identity.conditionKey || reservation.attemptId !== identity.attemptId ||
        reservation.agent !== identity.agent || reservation.priority !== 'critical' ||
        reservation.permissions?.read !== true || reservation.permissions?.send !== false ||
        reservation.permissions?.destructive !== false ||
        (reservation.pressure && reservation.permissions?.write !== false)) return rejected;
    return { ok: true, inspectionOnly: true, reservation };
  } catch { return rejected; }
}


/** Durable binding only. A matching binding is evidence to observe, never permission to launch. */
export async function bindAlertResponseReservation(identity, dependencies = {}) {
  const inspected = await inspectAlertResponseOwner(identity, dependencies);
  if (!inspected.ok) return inspected;
  const r = inspected.reservation;
  const key = createHash('sha256').update(identity.attemptId + ':' + identity.agent).digest('hex').slice(0, 32);
  const job = 'request-' + key;
  const refuse = error => ({ ok: false, failureKind: 'alert-reservation-conflict', launchPrevented: true, error });
  if (r.backgroundKey !== key || r.job !== job ||
      typeof r.workspace !== 'string' || !path.isAbsolute(r.workspace) ||
      typeof r.ownerProject !== 'string' || !r.ownerProject.trim() ||
      typeof r.model !== 'string' || !r.model.trim() ||
      !/^[a-f0-9]{64}$/.test(r.taskDigest || '') ||
      !Number.isSafeInteger(r.maxTurns) || r.maxTurns < 1 ||
      typeof r.permissions.write !== 'boolean') return refuse('Incomplete or inconsistent alert reservation identity.');
  // Explicit field order makes the fingerprint independent of JSON object property order.
  const digest = createHash('sha256').update(JSON.stringify([
    r.conditionKey, r.attemptId, r.agent, r.model, r.taskDigest, job, r.workspace,
    r.ownerProject, r.ownerProjectId ?? null, r.priority, r.role ?? null,
    r.permissions.read, r.permissions.write, r.permissions.send, r.permissions.destructive,
    r.maxTurns, r.maxBudgetUsd ?? null, r.decisionReply === true, r.pressure === true,
  ])).digest('hex');
  const storeFactory = dependencies.storeFactory ?? (async () => {
    const { PluginStateStore } = await import('./ssss-store.mjs');
    return new PluginStateStore(path.join(configDir(), 'alert-reservations', job + '.json'), 'meta-harness');
  });
  const exists = dependencies.jobExists ?? (() => fs.existsSync(path.join(configDir(), 'jobs', job + '.log')));
  for (let i = 0; i < 8; i++) {
    try {
      const store = await storeFactory();
      const previous = store.read(null);
      if (previous !== null) {
        if (previous.schemaVersion !== 1 || previous.job !== job || previous.digest !== digest) {
          return refuse('Job key already binds different or invalid reservation evidence.');
        }
        return { ok: true, inspectionOnly: true, job, reused: true, digest };
      }
      if (exists()) return refuse('Existing job has no verified alert reservation binding.');
      // Native state store writes compare the version read above. Never overwrite a competing binding.
      store.write({ schemaVersion: 1, job, digest, recordedAt: new Date().toISOString() });
      return { ok: true, inspectionOnly: true, job, reused: false, digest };
    } catch (error) {
      if (!String(error.message).includes('version conflict')) return refuse('Alert reservation evidence could not be persisted.');
    }
  }
  return refuse('Concurrent alert reservation evidence could not be reconciled.');
}
