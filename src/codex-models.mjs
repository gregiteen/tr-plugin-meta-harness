/** The models the signed-in Codex account can run, as Codex itself last listed them. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_AGE_MS = 7 * 86400_000;
const codexHome = env => env.CODEX_HOME || path.join(env.HOME || os.homedir(), '.codex');

/** Model ids, or null when Codex has no current list: no list is no verdict. */
export function codexAccountModels({ env = process.env, now = Date.now() } = {}) {
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(codexHome(env), 'models_cache.json'), 'utf8'));
    const at = Date.parse(cache.fetched_at);
    if (!Number.isFinite(at) || now - at > MAX_AGE_MS) return null;
    const ids = (cache.models || []).map(model => model?.slug).filter(slug => typeof slug === 'string');
    return ids.length ? ids : null;
  } catch { return null; }
}

/** The model Codex runs when a request names none. Profiles and other tables are not read. */
export function codexDefaultModel({ env = process.env } = {}) {
  try {
    for (const line of fs.readFileSync(path.join(codexHome(env), 'config.toml'), 'utf8').split('\n')) {
      if (/^\s*\[/.test(line)) return null;
      const found = line.match(/^\s*model\s*=\s*["']([^"']+)["']/);
      if (found) return found[1];
    }
  } catch { /* no configuration */ }
  return null;
}

/** Why Codex cannot run this model, or null when it can or nothing is known. */
export function codexModelRefusal(model, options = {}) {
  const listed = codexAccountModels(options);
  const wanted = model ?? codexDefaultModel(options);
  if (!listed || !wanted || listed.includes(wanted)) return null;
  return `Codex's ${model ? 'requested' : 'default'} model ${wanted} is not available to the signed-in account. Available: ${listed.join(', ')}`;
}
