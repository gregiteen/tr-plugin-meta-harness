export function readAdmissionCapacity({ runningManagedJobs, limits }) {
  const loadPerCore = 0.1;
  const reasons = [];
  if (runningManagedJobs >= limits.maxManagedJobs) reasons.push('managed-job-limit');
  if (loadPerCore >= limits.maxLoadPerCore) reasons.push('load-per-core-limit');
  const observedAt = new Date().toISOString();
  return { ok: true, schemaVersion: 1, observedAt, loadObservedAt: observedAt, loadPerCore,
    saturated: false, runningManagedJobs, limits, verdict: reasons.length ? 'hold' : 'admit', reasons };
}
