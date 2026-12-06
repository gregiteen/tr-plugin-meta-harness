import { ADAPTER_CATALOG } from '../capability/index.mjs';
import { routingProfiles } from './configuration.mjs';

/** Choose the configuration profile for a managed stage. */
export function routingProfileName(role) {
  const name = String(role ?? '').toLowerCase();
  if (name === 'repair') return 'repair';
  if (['review', 'reviewer', 'verifier'].includes(name)) return 'review';
  return 'default';
}

export function roleModelRefusal(harness, model, role, profiles) {
  const profile = routingProfileName(role);
  if (profile === 'default' || harness === undefined) return null;
  const pairs = profiles[profile];
  if (!pairs?.length) return `Configure the ${profile} routing profile before running this role.`;
  return pairs.some(pair => pair.harness === harness && pair.model === model)
    ? null : `The exact harness and model are outside the configured ${profile} routing profile.`;
}

/** Null means the configuration alone cannot establish the answer. */
export function configuredIndependentReview(configuration) {
  const { default: workers, review: reviewers } = routingProfiles(configuration.routingProfiles);
  if (!workers?.length || !reviewers?.length) return null;
  let unknown = false;
  for (const worker of workers) {
    for (const reviewer of reviewers) {
      if (worker.harness === reviewer.harness) continue;
      const workerFamily = ADAPTER_CATALOG[worker.harness]?.family;
      const reviewerFamily = ADAPTER_CATALOG[reviewer.harness]?.family;
      if (workerFamily && reviewerFamily && workerFamily !== reviewerFamily) return true;
      if (!workerFamily || !reviewerFamily) unknown = true;
    }
  }
  return unknown ? null : false;
}
