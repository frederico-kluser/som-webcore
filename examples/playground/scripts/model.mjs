// The models of the local demo (R-05), from the local model cache — never from the network.
//
// The catalog the page downloads from is the project's runtime catalog (scripts/runtime-catalog.mjs)
// in the "cache" layout: the URLs point into the model cache, the same one bench/spike-mobile/
// serve.mjs serves. This module builds that catalog and checks, model by model, that every file of
// it exists in the cache and matches the size and the SHA-256 pinned in models/catalog.json; it hands
// the server the catalog of the models it can serve and a map from URL path to file. The browser
// checks the same hashes again, file by file and block by block.
//
// Every file key of a model is read (config, agentConfig for Laya, decisionConfig and readout for
// GLiDE, the tokenizer files, the weights and their block manifest), so a new format needs no change
// here. A model whose files are not all in the cache is skipped with one line and the command that
// fetches it, and the server serves the rest; a file of the wrong size or hash skips its model with
// an error and the fix. The block manifest is this project's own file (tools/convert/manifest.py,
// committed under models/manifests/): when the cache has no copy, the committed one is served — it is
// the file whose SHA-256 the runtime catalog pins.
//
// With the cache full, nothing goes to the Hugging Face: the only origin the page talks to is this
// server. The SHA-256 of an unchanged file comes from the verification cache (verify-cache.mjs).
//
// The synthetic Laya of the CI (R-01, tools/synthetic/generate.py) is an option: `synthetic: true`
// serves it from <cache>/synthetic/laya-synthetic/<revision>/ instead of the product models, so the
// automated test of the server can run in the CI without the weights; `variants: true` adds two test
// fixtures over the same files, so the model picker can be tested there too.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { openVerifier, VERIFY_FILE } from './verify-cache.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The model cache: SOM_MODEL_CACHE, or the place tools/fetch_model.py uses. @returns {string} */
export function modelCache() {
  if (process.env.SOM_MODEL_CACHE) return process.env.SOM_MODEL_CACHE;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return join(process.env.LOCALAPPDATA, 'som-webcore', 'models');
  return join(process.env.HOME ?? homedir(), '.cache', 'som-webcore', 'models');
}

/** `~/.cache/som-webcore/models` for messages. @param {string} path */
function displayCache(path) {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/**
 * Every file of a runtime catalog model, with the name the report uses for each: each key of
 * `files`, and the block manifest of a file that has one (`weights.manifest`).
 * @param {any} model
 * @returns {Generator<[string, { url: string, size: number, sha256: string }]>}
 */
export function* catalogFiles(model) {
  for (const [name, file] of Object.entries(model?.files ?? {})) {
    if (!file || typeof file !== 'object') continue;
    yield [name, file];
    if (file.manifest && typeof file.manifest === 'object') yield [`${name}.manifest`, file.manifest];
  }
}

/** The names of the models that carry none in the catalog (the synthetic test Laya). */
const LABELS = Object.freeze({ 'laya-synthetic': 'Laya synthetic test model', 'laya-multilingual': 'Laya (multilingual)' });

/** The name the demo shows: the catalog's `name`, else a known label, else the id. @param {{ id: string, name?: string }} model */
export function labelOf(model) {
  if (typeof model?.name === 'string' && model.name.trim() !== '') return model.name;
  return LABELS[/** @type {keyof typeof LABELS} */ (model?.id)] ?? String(model?.id ?? '');
}

/**
 * Test fixtures over the synthetic Laya (`--synthetic-variants`): the same files under two more ids,
 * so the CI can exercise the model picker without the real weights — an English-only model under a
 * non-commercial licence, and one whose declared GPU memory (64 GiB) fits no device band.
 * @param {any} base the synthetic Laya's catalog entry
 */
export function syntheticVariants(base) {
  return [
    {
      ...base,
      id: 'laya-synthetic-en',
      tier: 'laya-synthetic-en/f16',
      name: 'Synthetic English-only (test)',
      attribution: 'Test fixture: the synthetic Laya, declared English-only and non-commercial.',
      languages: ['en'],
      license: { spdx: 'CC-BY-NC-4.0', category: 'non-commercial' },
    },
    {
      ...base,
      id: 'laya-synthetic-big',
      tier: 'laya-synthetic-big/f16',
      name: 'Synthetic oversized (test)',
      attribution: 'Built with the synthetic test fixture. The synthetic Laya, declared too large for any device band.',
      license: { spdx: 'LicenseRef-Test', category: 'custom' },
      memory: { ...base.memory, weights: 64 * 1024 * 1024 * 1024 },
    },
  ];
}

/** Repository and revision of each model of models/catalog.json (the pin of its block manifest). @param {string} root */
function sourcePins(root) {
  try {
    const source = JSON.parse(readFileSync(join(root, 'models', 'catalog.json'), 'utf8'));
    return new Map(source.models.map((/** @type {any} */ m) => [m.id, { repo: String(m.repo), revision: String(m.revision) }]));
  } catch {
    return new Map();
  }
}

/** The page's view of the default model: the first one the licence policy admits as is, else the first. @param {Array<{ id: string, license: any }>} models */
export function defaultModelId(models) {
  return (models.find((m) => m?.license?.category === 'permissive') ?? models[0])?.id ?? null;
}

/**
 * @typedef {{ id: string, tier: string, label: string, name: string, attribution: string | null, format: string,
 *   languages: string[], license: { spdx: string, category: string }, maxTokens: number | null, memory: any,
 *   bytes: number, weightsSha256: string, repo: string | null, revision: string | null, source: string,
 *   files: Array<{ url: string, size: number }> }} ServedModel
 * @typedef {{ id: string, label: string, reason: 'missing' | 'size' | 'sha256' | 'outside', detail: string, command: string, fix: string }} SkippedModel
 *   command: what brings the model into the cache; fix: the whole sentence of what to do
 */

/**
 * Builds the runtime catalog of the cache and checks it, model by model.
 * @param {{ synthetic?: boolean, variants?: boolean, cache?: string, catalogFile: string, log?: (line: string) => void,
 *   rehash?: boolean, catalog?: any, root?: string }} options
 *   catalog: the runtime catalog to check instead of building one (tests); root: the repository (tests)
 * @returns {Promise<{ catalog: any, files: Map<string, { path: string, size: number }>, bytes: number,
 *   models: ServedModel[], skipped: SkippedModel[], defaultId: string, cache: string, cacheDisplay: string,
 *   verification: { hashed: number, cached: number, ms: number, file: string, written: boolean } }>}
 */
export async function prepareModel({ synthetic = false, variants = false, cache = modelCache(), catalogFile, log = () => {}, rehash = false, catalog: given = undefined, root = ROOT }) {
  if (!existsSync(cache)) {
    throw new Error(`the local model cache does not exist at ${displayCache(cache)} — Solution: run "python3 tools/fetch_model.py" (it downloads once; after that the cache serves)`);
  }
  /** @type {any} */
  let catalog;
  let source;
  if (given) {
    catalog = given;
    source = 'local cache';
  } else if (synthetic) {
    const syntheticModel = await import(pathToFileURL(join(root, 'scripts', 'synthetic-model.mjs')).href);
    const expected = JSON.parse(readFileSync(join(root, 'tools', 'synthetic', 'expected.json'), 'utf8'));
    const base = `synthetic/laya-synthetic/${expected.revision}/`;
    catalog = await syntheticModel.syntheticCatalog({ base });
    if (variants) catalog = { ...catalog, models: [...catalog.models, ...syntheticVariants(catalog.models[0])] };
    source = 'local cache (synthetic test Laya, R-01)';
  } else {
    execFileSync(process.execPath, [join(root, 'scripts', 'runtime-catalog.mjs'), '--out', catalogFile, '--layout', 'cache'], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, SOM_MODEL_CACHE: cache },
    });
    catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
    source = 'local cache (runtime catalog, cache layout)';
  }

  const cacheRoot = resolve(cache);
  const pins = sourcePins(root);
  const verifyFile = join(cacheRoot, 'derived', VERIFY_FILE);
  const verifier = openVerifier(verifyFile, { rehash });
  /** The command that brings a model into the cache. @param {string} id */
  const commandOf = (id) => (synthetic ? 'python3 tools/synthetic/generate.py' : `python3 tools/fetch_model.py ${id}`);

  /** @type {Map<string, { path: string, size: number }>} */
  const files = new Map();
  /** @type {ServedModel[]} */
  const models = [];
  /** @type {SkippedModel[]} */
  const skipped = [];
  /** @type {string[]} */
  const fromRepository = [];
  const started = Date.now();
  log(`verifying ${catalog.models.length} model(s) of the cache by SHA-256…`);

  for (const model of catalog.models) {
    const label = labelOf(model);
    const pin = pins.get(model.id);
    /** @type {Array<{ name: string, rel: string, file: any, path: string }>} */
    const located = [];
    /** @type {string[]} */
    const missing = [];
    let outside = '';
    let committedManifest = false;
    // 1. Where each file is: the cache, or (the block manifest) the committed copy. A missing file
    //    skips the model before anything is hashed.
    for (const [name, file] of catalogFiles(model)) {
      const rel = String(file.url).replace(/^\/+/, '');
      const inCache = resolve(cacheRoot, ...rel.split('/'));
      if (inCache !== cacheRoot && !inCache.startsWith(cacheRoot + sep)) {
        outside = file.url;
        break;
      }
      const committed = name === 'weights.manifest' && pin ? join(root, 'models', 'manifests', model.id, pin.revision, 'original.manifest.json') : '';
      const path = existsSync(inCache) ? inCache : committed && existsSync(committed) ? committed : '';
      if (!path) missing.push(rel);
      else located.push({ name, rel, file, path });
      if (path && path === committed) committedManifest = true;
    }
    if (outside) {
      const command = 'node scripts/runtime-catalog.mjs --layout cache';
      skipped.push({ id: model.id, label, reason: 'outside', detail: outside, command, fix: `regenerate the catalog with ${command}` });
      log(`Error: ${label} (${model.id}): the catalog points outside the cache (${outside}) — Fix: regenerate with node scripts/runtime-catalog.mjs --layout cache`);
      continue;
    }
    if (missing.length > 0) {
      const command = commandOf(model.id);
      skipped.push({ id: model.id, label, reason: 'missing', detail: missing.join(', '), command, fix: `run ${command}` });
      log(`${label} (${model.id}): not in the cache — ${command}`);
      continue;
    }
    // 2. Sizes first (cheap), then the SHA-256 (from the verification cache when unchanged).
    let problem = null;
    for (const entry of located) {
      const stat = statSync(entry.path);
      if (stat.size !== entry.file.size) {
        problem = { reason: /** @type {const} */ ('size'), detail: `${entry.rel} has ${stat.size} B, the catalog says ${entry.file.size} B` };
        break;
      }
      const digest = await verifier.sha256(entry.path, stat);
      if (digest !== entry.file.sha256) {
        problem = { reason: /** @type {const} */ ('sha256'), detail: `${entry.rel}: SHA-256 ${digest}, the catalog says ${entry.file.sha256}` };
        break;
      }
    }
    if (problem) {
      const command = commandOf(model.id);
      const fix = synthetic ? `run ${command}` : `delete the file and run ${command}`;
      skipped.push({ id: model.id, label, reason: problem.reason, detail: problem.detail, command, fix });
      log(`Error: ${label} (${model.id}): ${problem.detail} — Fix: ${fix}`);
      continue;
    }
    let modelBytes = 0;
    let weightsSha256 = '';
    for (const entry of located) {
      // The same URL the catalog publishes, served under /models/.
      files.set(entry.rel, { path: entry.path, size: entry.file.size });
      modelBytes += entry.file.size;
      if (entry.name === 'weights') weightsSha256 = entry.file.sha256;
    }
    models.push({
      id: model.id,
      tier: model.tier,
      label,
      name: label,
      attribution: typeof model.attribution === 'string' ? model.attribution : null,
      format: String(model.format ?? 'laya'),
      languages: Array.isArray(model.languages) ? model.languages.map(String) : [],
      license: { spdx: String(model.license?.spdx ?? 'NOASSERTION'), category: String(model.license?.category ?? 'custom') },
      maxTokens: Number.isFinite(Number(model.maxTokens)) ? Number(model.maxTokens) : null,
      memory: model.memory ?? null,
      bytes: modelBytes,
      weightsSha256,
      repo: pin?.repo ?? null,
      revision: pin?.revision ?? null,
      source,
      files: located.map((entry) => ({ url: `/models/${entry.rel}`, size: entry.file.size })).sort((a, b) => a.url.localeCompare(b.url)),
    });
    if (committedManifest) fromRepository.push(model.id);
  }
  const saved = verifier.save();
  if (saved.error) log(`warning: the verification cache could not be written (${saved.error}); the next start hashes every file again`);
  const elapsedMs = Date.now() - started;
  if (fromRepository.length > 0) log(`block manifests from the repository (models/manifests/): ${fromRepository.join(', ')}`);
  if (models.length === 0) {
    const first = skipped[0];
    throw new Error(`no model of the catalog is complete in the local cache ${displayCache(cacheRoot)} — Solution: ${first ? first.fix : 'run python3 tools/fetch_model.py'}`);
  }
  const { hashed, cached } = verifier.counts;
  log(`local cache verified by SHA-256 in ${elapsedMs} ms (${hashed} file(s) hashed, ${cached} unchanged from the verification cache): ${models.map((m) => `${m.label} (${(m.bytes / 1e6).toFixed(1)} MB)`).join(', ')}`);

  const served = new Set(models.map((m) => m.id));
  // The bytes the server holds for the page: each file once (two catalog entries may share files).
  const bytes = [...files.values()].reduce((total, file) => total + file.size, 0);
  return {
    catalog: { ...catalog, models: catalog.models.filter((/** @type {any} */ m) => served.has(m.id)) },
    files,
    bytes,
    models,
    skipped,
    defaultId: /** @type {string} */ (defaultModelId(models)),
    cache: cacheRoot,
    cacheDisplay: displayCache(cacheRoot),
    verification: { hashed, cached, ms: elapsedMs, file: verifyFile, written: saved.written },
  };
}

/** Writes the runtime catalog to `file` (the server serves the object; this keeps a copy for debugging). @param {any} catalog @param {string} file */
export function writeCatalog(catalog, file) {
  writeFileSync(file, `${JSON.stringify(catalog, null, 1)}\n`);
}
