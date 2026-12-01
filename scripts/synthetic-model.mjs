#!/usr/bin/env node
// The synthetic Laya of activity R-01 (tools/synthetic/generate.py): where its files are and what the
// engine and library tests read from them. The model is a test fixture — it never enters the product
// catalog (models/catalog.json) — and its weights live outside git, in the model cache.
//
//   import { synthetic, fixtures, syntheticCatalog } from '../../scripts/synthetic-model.mjs';
//
// `synthetic()` returns the checkpoint's files (config, agent config, tokenizer, weights and their block
// manifest) or `{ reason }` when the generator has not run here; `fixtures()` returns the oracle's answers
// (tests/fixtures/laya-synthetic/) over the golden corpus (tests/fixtures/corpus/corpus.json).

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SYNTHETIC_ID = 'laya-synthetic';

const read = (/** @type {string} */ path) => JSON.parse(readFileSync(path, 'utf8'));

/** tools/synthetic/expected.json: the revision, the seed and the SHA-256 of every generated file. */
export function expected() {
  return read(join(ROOT, 'tools', 'synthetic', 'expected.json'));
}

/** The model cache of tools/fetch_model.py (SOM_MODEL_CACHE overrides it). */
export function modelCache() {
  if (process.env.SOM_MODEL_CACHE) return process.env.SOM_MODEL_CACHE;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'som-webcore', 'models');
  return join(process.env.HOME ?? homedir(), '.cache', 'som-webcore', 'models');
}

/** Where tools/synthetic/generate.py writes by default. */
export function syntheticDir() {
  return join(modelCache(), 'synthetic', SYNTHETIC_ID, expected().revision);
}

/**
 * The synthetic checkpoint, parsed, or `{ reason }` when it is not on this machine.
 * Files are the ones the generator writes; sizes and hashes are in expected.json.
 */
export function synthetic() {
  const dir = syntheticDir();
  const pin = expected();
  const paths = {
    dir,
    config: join(dir, 'config.json'),
    agentConfig: join(dir, 'rl_agent_config.json'),
    tokenizer: join(dir, 'tokenizer', 'tokenizer.json'),
    tokenizerConfig: join(dir, 'tokenizer', 'tokenizer_config.json'),
    weights: join(dir, 'model.safetensors'),
    manifest: join(dir, 'model.manifest.json'),
  };
  for (const [name, path] of Object.entries(paths)) {
    if (name === 'dir') continue;
    if (!existsSync(path)) return { reason: `${path} is missing (python3 tools/synthetic/generate.py)` };
  }
  return {
    ...paths,
    pin,
    config: read(paths.config),
    agentConfig: read(paths.agentConfig),
    tokenizerJson: read(paths.tokenizer),
    tokenizerConfig: read(paths.tokenizerConfig),
    manifestJson: read(paths.manifest),
  };
}

/** The oracle's fixtures of the synthetic model and the golden corpus they answer. */
export function fixtures() {
  const dir = join(ROOT, 'tests', 'fixtures', SYNTHETIC_ID);
  const corpus = join(ROOT, 'tests', 'fixtures', 'corpus', 'corpus.json');
  for (const path of [join(dir, 'reference.json'), join(dir, 'layers.json'), corpus]) {
    if (!existsSync(path)) return { reason: `${path} is missing (python3 tools/reference/laya.py --model ${SYNTHETIC_ID})` };
  }
  return { corpus: read(corpus), reference: read(join(dir, 'reference.json')), layers: read(join(dir, 'layers.json')), manifest: read(join(dir, 'MANIFEST.json')) };
}

/** The runtime catalog of the synthetic model, committed: sizes, hashes and the residency the engine's
 * plan gave it (C-08). `node scripts/synthetic-model.mjs --write` (re)writes it from the generated model;
 * its memory numbers are what the unit tests need, so they run without the checkpoint. */
export const CATALOG = join(ROOT, 'tools', 'synthetic', 'catalog.json');

/**
 * The runtime catalog of the library (packages/core/src/catalog.js) with the synthetic model alone, its
 * file URLs under `base`. Reads the committed catalog (no checkpoint needed); when the checkpoint is on
 * this machine, recomputes its residency with the engine's own plan and refuses a catalog that drifted.
 * @param {{ base?: string }} [o]
 */
export async function syntheticCatalog({ base = 'http://synthetic.test/models/' } = {}) {
  const committed = read(CATALOG);
  const model = committed.models[0];
  const s = synthetic();
  if (!/** @type {any} */ (s).reason) {
    const engine = await import('@som-web/engine');
    const bytes = readFileSync(/** @type {any} */ (s).weights);
    const length = Number(bytes.readBigUInt64LE(0));
    const header = engine.parseHeader(bytes.subarray(8, 8 + length), length);
    const memory = /** @type {Record<string, number>} */ (engine.residency(engine.modernBertSpec(/** @type {any} */ (s).config), header, { head: 'laya' }));
    const committedMemory = /** @type {Record<string, number>} */ (model.memory);
    const same = committedMemory && Object.keys(memory).every((k) => committedMemory[k] === memory[k]);
    if (!same) throw new Error(`the committed synthetic catalog's memory ${JSON.stringify(model.memory)} is not the engine's ${JSON.stringify(memory)} (node scripts/synthetic-model.mjs --write)`);
  }
  const rebase = (/** @type {any} */ file) => ({ ...file, url: `${base}${String(file.url).replace(/^laya-synthetic\/[^/]+\//, '')}` });
  return {
    ...committed,
    models: [{
      ...model,
      files: {
        ...model.files,
        config: rebase(model.files.config),
        agentConfig: rebase(model.files.agentConfig),
        tokenizer: rebase(model.files.tokenizer),
        tokenizerConfig: rebase(model.files.tokenizerConfig),
        weights: { ...rebase(model.files.weights), manifest: rebase(model.files.weights.manifest) },
      },
    }],
  };
}

/** Writes tools/synthetic/catalog.json from the generated checkpoint (needs the model on this machine). */
async function writeCatalog() {
  const s = synthetic();
  if (/** @type {any} */ (s).reason) throw new Error(/** @type {any} */ (s).reason);
  const m = /** @type {any} */ (s);
  const engine = await import('@som-web/engine');
  const bytes = readFileSync(m.weights);
  const length = Number(bytes.readBigUInt64LE(0));
  const header = engine.parseHeader(bytes.subarray(8, 8 + length), length);
  const spec = engine.modernBertSpec(m.config);
  const memory = engine.residency(spec, header, { head: 'laya' });
  const prefix = `${SYNTHETIC_ID}/${expected().revision}/`;
  const file = (/** @type {string} */ name) => ({ url: `${prefix}${name}`, size: m.pin.files[name].size, sha256: m.pin.files[name].sha256 });
  const catalog = {
    schemaVersion: 1,
    generatedBy: 'node scripts/synthetic-model.mjs --write',
    models: [{
      id: SYNTHETIC_ID,
      tier: `${SYNTHETIC_ID}/f16`,
      format: 'laya',
      languages: ['mul'],
      license: { spdx: 'Apache-2.0', category: 'permissive' },
      maxTokens: spec.maxTokens,
      rank: 1,
      memory,
      files: {
        config: file('config.json'),
        agentConfig: file('rl_agent_config.json'),
        tokenizer: file('tokenizer/tokenizer.json'),
        tokenizerConfig: file('tokenizer/tokenizer_config.json'),
        weights: { ...file('model.safetensors'), manifest: file('model.manifest.json') },
      },
    }],
  };
  writeFileSync(CATALOG, JSON.stringify(catalog, null, 1) + '\n');
  process.stdout.write(`written ${CATALOG}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) await writeCatalog();
  else process.stdout.write('Uso: node scripts/synthetic-model.mjs --write   (regrava tools/synthetic/catalog.json)\n');
}
