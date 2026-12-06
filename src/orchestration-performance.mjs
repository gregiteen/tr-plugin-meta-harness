const stages = ['queueWaitMs', 'planningMs', 'executionMs', 'closeoutMs', 'totalMs'];
const improvements = {
  'missing-input': 'Check the project brief for required workspace inputs before submitting the job.',
  'independent-review': 'Check that the default and review profiles include an independent pair before planning.',
  'search-unavailable': 'Check Creative Search availability and preserve source evidence for a scoped retry.',
  'lost': 'Review the saved checkpoints and receipt retention for the affected jobs before replay.',
};

export function collectOrchestrationImprovements(jobs) {
  const findings = new Map();
  for (const job of jobs) {
    if (job.role !== 'Orchestrator') continue;
    for (const { code, at } of job.failureHistory || []) {
      if (!Object.hasOwn(improvements, code) || !at) continue;
      const key = JSON.stringify([job.workspace, code]);
      const finding = findings.get(key) || { workspace: job.workspace, code, idea: improvements[code],
        sourceJobIds: new Set(), occurrences: 0, latestAt: at };
      finding.sourceJobIds.add(job.id);
      finding.occurrences += 1;
      if (at > finding.latestAt) finding.latestAt = at;
      findings.set(key, finding);
    }
  }
  return [...findings.values()].sort((left, right) => right.latestAt.localeCompare(left.latestAt))
    .map(finding => ({ ...finding, sourceJobIds: [...finding.sourceJobIds] }));
}

function percentiles(values) {
  if (!values.length) return { samples: 0, p50: null, p95: null };
  values.sort((left, right) => left - right);
  const percentile = fraction => values[Math.ceil(values.length * fraction) - 1];
  return { samples: values.length, p50: percentile(0.5), p95: percentile(0.95) };
}

export function summarizeOrchestrationPerformance(attempts, limit) {
  const selected = attempts.toSorted((left, right) => right.at.localeCompare(left.at)).slice(0, limit);
  const durationMs = Object.fromEntries(stages.map(stage =>
    [stage, percentiles(selected.map(attempt => attempt[stage]).filter(Number.isFinite))]));
  const failures = {};
  for (const attempt of selected) {
    if (attempt.failureKind) failures[attempt.failureKind] = (failures[attempt.failureKind] || 0) + 1;
  }
  return { attempts: selected.length, jobs: new Set(selected.map(attempt => attempt.jobId)).size, durationMs,
    plannerLaunches: selected.reduce((count, attempt) => count + (attempt.plannerLaunches || 0), 0), failures };
}
