/** Isolated readiness and typed response fixtures for selection regressions. */
export const readyAgent = id => ({ id, installed: true, authenticated: true, version: '1.2.3', versionVerified: true });

export function choosePair(questions, harness, model) {
  const label = Object.entries(questions.selection.criteria)
    .find(([, description]) => description === `${harness} with exact model ${model}`)?.[0];
  return { answers: { selection: { value: label } }, raw: { id: 'fixture-decision' }, modelVersion: 'fixture-engine' };
}

export function decisionFixture(ids = ['codex', 'claude']) {
  const fetchedAt = new Date().toISOString();
  const review = ids.flatMap(harness => (harness === 'claude'
    ? ['claude-haiku-5-5', 'claude-fixture-model'] : [`${harness}-fixture-model`]).map(model => ({ harness, model })));
  const seats = ids.map(harness => ({ harness, model: `${harness}-fixture-model` }));
  return {
    configuration: { routingProfiles: JSON.stringify({ review, race: seats, council: seats }) },
    inspect: async () => ({ agents: ids.map(readyAgent) }),
    receipts: async () => [],
    codexModels: () => ['codex-fixture-model'],
    claudeModels: async () => ({ ids: ['claude-fixture-model'], source: 'Claude Code account model list' }),
    modelCatalog: () => ({
      harnessModels: Object.fromEntries(ids.map(id => [id, [{ id: `${id}-fixture-model` }]])),
      harnessSources: { agy: { source: 'Antigravity account model list', fetchedAt, count: 1, ok: true } },
    }),
    requestDecision: ({ state, questions }) => {
      const row = state.harnesses.find(row => row.eligibleModels.length);
      return choosePair(questions, row.harness, row.eligibleModels[0].id);
    },
  };
}
