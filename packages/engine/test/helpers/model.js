// Test access to the pinned model and its artifacts (tools/fetch_model.py, tools/convert/convert.py)
// and to the oracle fixtures (tests/fixtures/, P-04). Weights never enter git: without them the
// model tests skip, unless SOM_REQUIRE_MODEL=1 (CI), which turns "absent" into a failure.

import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
export const requireModel = process.env.SOM_REQUIRE_MODEL === '1';

/** The model cache of tools/fetch_model.py. */
export function modelCache() {
  if (process.env.SOM_MODEL_CACHE) return process.env.SOM_MODEL_CACHE;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'som-webcore', 'models');
  return join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models');
}

/** @param {string} [id] */
export function catalogEntry(id = 'ts-ettin-17m') {
  const catalog = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));
  return catalog.models.find((/** @type {any} */ m) => m.id === id);
}

/**
 * The pinned files of a model and the path of one converted artifact, or why they are missing.
 * @param {'f32' | 'f16' | 'q8f16'} variant
 * @param {string} [id]
 * @returns {any}
 */
export function model(variant, id = 'ts-ettin-17m') {
  const entry = catalogEntry(id);
  const dir = join(modelCache(), entry.repo, entry.revision);
  const weights = join(modelCache(), 'derived', entry.repo, entry.revision, 'som', `${variant}.safetensors`);
  for (const file of [join(dir, 'config.json'), join(dir, 'tokenizer.json'), weights]) {
    if (!existsSync(file)) return { reason: `${file} is missing (python3 tools/fetch_model.py ${id}, then tools/convert/convert.py)` };
  }
  const manifestPath = weights.replace(/\.safetensors$/, '.manifest.json');
  return {
    entry,
    config: JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')),
    tokenizerJson: JSON.parse(readFileSync(join(dir, 'tokenizer.json'), 'utf8')),
    tokenizerConfig: JSON.parse(readFileSync(join(dir, 'tokenizer_config.json'), 'utf8')),
    weights,
    manifest: existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null,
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

/** The oracle fixtures of P-04 (a model's folder may hold only some of them: Laya reuses TS-Ettin's corpus). @param {string} [id] */
export function fixtures(id = 'ts-ettin-17m') {
  const dir = join(ROOT, 'tests', 'fixtures', id);
  const read = (/** @type {string} */ name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null);
  return { corpus: read('corpus.json'), reference: read('reference.json'), layers: read('layers.json') };
}

/**
 * Skips (or fails, with SOM_REQUIRE_MODEL=1) when the model is not here.
 * @param {import('node:test').TestContext} t
 * @param {{ reason?: string }} m
 */
export function needModel(t, m) {
  if (!m.reason) return true;
  if (requireModel) throw new Error(m.reason);
  t.skip(m.reason);
  return false;
}
