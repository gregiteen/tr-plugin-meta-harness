export function readAdmissionCapacity({ runningManagedJobs, limits }) {
  const loadPerCore = 0.1;
  const reasons = [];
  if (limits.maxManagedJobs > 0 && runningManagedJobs >= limits.maxManagedJobs) reasons.push('managed-job-limit');
  if (limits.maxLoadPerCore > 0 && loadPerCore >= limits.maxLoadPerCore) reasons.push('load-per-core-limit');
  const observedAt = new Date().toISOString();
  return { ok: true, schemaVersion: 1, observedAt, loadObservedAt: observedAt, loadPerCore,
    disk: { version: 1, observedAt, workspaceFreeBytes: 100 * 1024**3, scratchFreeBytes: 100 * 1024**3 },
    saturated: false, runningManagedJobs, limits, verdict: reasons.length ? 'hold' : 'admit', reasons };
}
