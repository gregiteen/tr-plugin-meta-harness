const namedBlockers = new Set([
  'admission-unavailable', 'auth', 'billing-policy', 'brief', 'configuration', 'decision',
  'independent-review', 'limit', 'missing-input', 'model', 'not-ready', 'peer-admission',
  'placement-workspace', 'search-unavailable', 'security', 'workspace',
]);

export function failureDisposition(jobId, result, { canRetry = false } = {}) {
  if (result?.ok !== false || result.cancelled) return null;
  const code = result.failureKind || 'execution';
  const reason = result.error || result.message || 'The job did not produce a verified result.';
  if (canRetry) {
    return { jobId, kind: 'retry', code, reason,
      ...(Number.isFinite(Date.parse(result.resetsAt)) ? { retryAt: result.resetsAt } : {}) };
  }
  if (namedBlockers.has(code)) return { jobId, kind: 'blocker', code, reason };
  return { jobId, kind: 'owner', code, reason, owner: 'Metaharness operator' };
}

export function recordFailure(job, result, options, at = new Date().toISOString()) {
  const disposition = failureDisposition(job.id, result, options);
  if (!disposition) return job;
  return { ...job, failureDisposition: disposition,
    failureHistory: [...(job.failureHistory || []), { ...disposition, at }] };
}
