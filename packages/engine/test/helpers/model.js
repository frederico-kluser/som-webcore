// Test access to the real pinned Laya of models/catalog.json and its oracle fixtures, and to the
// synthetic Laya of activity R-01 (scripts/synthetic-model.mjs) that the CI runs. Weights never enter
// git: the synthetic model must be generated (SOM_REQUIRE_MODEL=1 turns its absence into a failure),
// and the real Laya is 644 MB, so its tests always skip with a diagnostic when it is not in the cache.

import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
export const requireModel = process.env.SOM_REQUIRE_MODEL === '1';

/** The synthetic Laya's helpers (tools/synthetic/generate.py): the CI's model and its oracle fixtures. */
export { fixtures as syntheticFixtures, synthetic, syntheticCatalog } from '../../../../scripts/synthetic-model.mjs';

/** The model cache of tools/fetch_model.py. */
export function modelCache() {
  if (process.env.SOM_MODEL_CACHE) return process.env.SOM_MODEL_CACHE;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'som-webcore', 'models');
  return join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models');
}

/** A model of models/catalog.json (default: the catalog's only model). @param {string} [id] */
export function catalogEntry(id = 'laya-multilingual') {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));
  return catalog.models.find((/** @type {any} */ m) => m.id === id);
}

/**
 * The pinned files of the real Laya and the weights a test reads (the published F16 file, or the q8
 * artifact of tools/convert/convert.py), or why they are missing.
 * @param {'original' | 'q8'} [variant]
 * @param {string} [id] laya-multilingual (the only Laya of the catalog, ADR 0014)
 * @returns {any}
 */
export function realLaya(variant = 'original', id = 'laya-multilingual') {
  const entry = catalogEntry(id);
  // The checkpoint's folder in the repository: "multilingual/".
  const agent = /** @type {string} */ (Object.keys(entry.files).find((n) => n.endsWith('rl_agent_config.json')));
  const folder = agent.slice(0, -'rl_agent_config.json'.length);
  const dir = join(modelCache(), entry.repo, entry.revision, folder);
  const files = ['encoder/config.json', 'rl_agent_config.json', 'tokenizer/tokenizer.json', 'tokenizer/tokenizer_config.json', 'model.safetensors'];
  for (const f of files) if (!existsSync(join(dir, f))) return { reason: `${join(dir, f)} is missing (python3 tools/fetch_model.py ${id})` };
  const json = (/** @type {string} */ f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  /** @type {any} */
  let manifest = null;
  let weights = join(dir, 'model.safetensors');
  if (variant === 'q8') {
    const artifact = join(modelCache(), 'derived', entry.repo, entry.revision, 'som', id);
    weights = join(artifact, 'q8.safetensors');
    if (!existsSync(weights)) return { reason: `${weights} is missing (tools/convert/convert.py --model ${id} --variant q8)` };
    manifest = JSON.parse(readFileSync(join(artifact, 'q8.manifest.json'), 'utf8'));
  } else if (variant !== 'original') {
    return { reason: `unknown variant ${variant} (original or q8)` };
  }
  return {
    entry,
    folder,
    config: json('encoder/config.json'),
    agent: json('rl_agent_config.json'),
    tokenizerJson: json('tokenizer/tokenizer.json'),
    tokenizerConfig: json('tokenizer/tokenizer_config.json'),
    weights,
    manifest,
  };
}

/** The files each catalog format reads (scripts/runtime-catalog.mjs), the weights last. */
const FORMAT_FILES = {
  crivo: { config: 'config.json', tokenizer: 'tokenizer.json', tokenizerConfig: 'tokenizer_config.json', weights: 'model.safetensors' },
  'glide-encoder': { config: 'config.json', decision: 'decision_config.json', readout: 'readout.safetensors', tokenizer: 'tokenizer.json', tokenizerConfig: 'tokenizer_config.json', weights: 'model-00001-of-00001.safetensors' },
  'glide-decoder': { config: 'config.json', decision: 'decision_config.json', readout: 'readout.safetensors', tokenizer: 'tokenizer.json', tokenizerConfig: 'tokenizer_config.json', weights: 'model-00001-of-00001.safetensors' },
};

/**
 * The pinned files of a real Crivo or GLiDE model (ADR 0019) and its committed block manifest, or why
 * they are missing. Weights never enter git: without them the test skips.
 * @param {string} id crivo-17m, crivo-68m, glide-0.4b, glide-0.8b or glide-2b
 * @returns {any}
 */
export function realModel(id) {
  const entry = catalogEntry(id);
  if (!entry) return { reason: `${id} is not in models/catalog.json` };
  const names = /** @type {Record<string, string>} */ (FORMAT_FILES[/** @type {keyof typeof FORMAT_FILES} */ (entry.format)]);
  if (!names) return { reason: `${id} has the format ${entry.format}` };
  const dir = join(modelCache(), entry.repo, entry.revision);
  for (const f of Object.values(names)) if (!existsSync(join(dir, f))) return { reason: `${join(dir, f)} is missing (python3 tools/fetch_model.py ${id})` };
  const json = (/** @type {string} */ f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  return {
    entry,
    dir,
    config: json(names.config),
    tokenizerJson: json(names.tokenizer),
    tokenizerConfig: json(names.tokenizerConfig),
    decision: names.decision ? json(names.decision) : null,
    readout: names.readout ? new Uint8Array(readFileSync(join(dir, names.readout))) : null,
    weights: join(dir, names.weights),
    manifest: JSON.parse(readFileSync(join(ROOT, 'models', 'manifests', id, entry.revision, 'original.manifest.json'), 'utf8')),
  };
}

/**
 * A file as a stream of chunks (the shape of fetch().body).
 * @param {string} path
 * @param {number} [chunk]
 */
export function streamFile(path, chunk = 64 * 1024) {
  return /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (createReadStream(path, { highWaterMark: chunk })));
}

/** The golden corpus, shared by every oracle (tests/fixtures/corpus/corpus.json). */
export function corpus() {
  return JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'corpus', 'corpus.json'), 'utf8'));
}

/** The oracle fixtures of the real model (the synthetic model's come from syntheticFixtures()). @param {string} [id] */
export function fixtures(id = 'laya-multilingual') {
  const dir = join(ROOT, 'tests', 'fixtures', id);
  const read = (/** @type {string} */ name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null);
  return { corpus: read('corpus.json'), reference: read('reference.json'), layers: read('layers.json') };
}

/**
 * Skips (or fails with SOM_REQUIRE_MODEL=1, the CI) when the synthetic model or its fixtures are not here.
 * @param {import('node:test').TestContext} t
 * @param {{ reason?: string }} m
 */
export function needModel(t, m) {
  if (!m.reason) return true;
  if (requireModel) throw new Error(m.reason);
  t.skip(m.reason);
  return false;
}

/**
 * Skips a test of the real Laya when its 644 MB checkpoint is not in the cache — always skip, never
 * fail: the CI does not download it (that is what the synthetic Laya covers).
 * @param {import('node:test').TestContext} t
 * @param {{ reason?: string }} m
 */
export function needRealModel(t, m) {
  if (!m.reason) return true;
  t.skip(m.reason);
  return false;
}
