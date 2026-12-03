// The model of the local demo (R-05), from the local model cache — never from the network.
//
// The catalog the page downloads from is the project's runtime catalog (scripts/runtime-catalog.mjs)
// in the "cache" layout: the URLs point into the model cache, the same one bench/spike-mobile/
// serve.mjs serves. This module builds that catalog, checks that every file of it exists in the cache
// and matches the size and the SHA-256 pinned in models/catalog.json, and hands the server a map from
// URL path to file — the browser checks the same hashes again, file by file and block by block.
//
// With the cache full, nothing goes to the Hugging Face: the only origin the page talks to is this
// server. A missing or corrupt file is an error with the command that fixes it, not a download.
//
// The synthetic Laya of the CI (R-01, tools/synthetic/generate.py) is an option: `synthetic: true`
// serves it from <cache>/synthetic/laya-synthetic/<revision>/ instead of the product model, so the
// automated test of the server can run in the CI without the 644 MB of weights.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

/** The files of one catalog model, with the name the report uses for each. @param {any} model */
function* catalogFiles(model) {
  for (const name of /** @type {const} */ (['config', 'agentConfig', 'tokenizer', 'tokenizerConfig', 'weights'])) yield /** @type {[string, any]} */ ([name, model.files[name]]);
  yield ['weights.manifest', model.files.weights.manifest];
}

/** The label of the demo, by model id (the page of the demo is in English). @param {string} id */
function labelOf(id) {
  if (id === 'laya-synthetic') return 'Laya synthetic test model';
  if (id === 'laya-multilingual') return 'Laya multilingual';
  return id;
}

/** @param {string} path @returns {Promise<string>} */
async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Builds and checks the runtime catalog of the cache.
 * @param {{ synthetic?: boolean, cache?: string, catalogFile: string, log?: (line: string) => void }} options
 * @returns {Promise<{ catalog: any, files: Map<string, { path: string, size: number }>, bytes: number,
 *   models: Array<{ id: string, tier: string, label: string, license: any, bytes: number, weightsSha256: string,
 *   source: string }>, cache: string, cacheDisplay: string }>}
 */
export async function prepareModel({ synthetic = false, cache = modelCache(), catalogFile, log = () => {} }) {
  if (!existsSync(cache)) {
    throw new Error(`the local model cache does not exist at ${displayCache(cache)} — Solution: run "python tools/fetch_model.py" (it downloads once; after that the cache serves)`);
  }
  /** @type {any} */
  let catalog;
  let source;
  if (synthetic) {
    const syntheticModel = await import(pathToFileURL(join(ROOT, 'scripts', 'synthetic-model.mjs')).href);
    const expected = JSON.parse(readFileSync(join(ROOT, 'tools', 'synthetic', 'expected.json'), 'utf8'));
    const base = `synthetic/laya-synthetic/${expected.revision}/`;
    catalog = await syntheticModel.syntheticCatalog({ base });
    source = 'local cache (synthetic test Laya, R-01)';
  } else {
    execFileSync(process.execPath, [join(ROOT, 'scripts', 'runtime-catalog.mjs'), '--out', catalogFile, '--layout', 'cache'], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, SOM_MODEL_CACHE: cache },
    });
    catalog = JSON.parse(readFileSync(catalogFile, 'utf8'));
    source = 'local cache (runtime catalog, cache layout)';
  }

  const cacheRoot = resolve(cache);
  /** @type {Map<string, { path: string, size: number }>} */
  const files = new Map();
  /** @type {Array<{ id: string, tier: string, label: string, license: any, bytes: number, weightsSha256: string, source: string }>} */
  const models = [];
  let bytes = 0;
  const started = Date.now();
  log(`verifying ${catalog.models.length} model(s) of the cache by SHA-256…`);
  for (const model of catalog.models) {
    let modelBytes = 0;
    let weightsSha256 = '';
    for (const [name, file] of catalogFiles(model)) {
      const rel = String(file.url).replace(/^\/+/, '');
      const path = resolve(cacheRoot, ...rel.split('/'));
      if (path !== cacheRoot && !path.startsWith(cacheRoot + sep)) {
        throw new Error(`the catalog points outside the cache: ${file.url} — Solution: regenerate with node scripts/runtime-catalog.mjs --layout cache`);
      }
      if (!existsSync(path)) {
        throw new Error(`missing ${rel} in the local cache ${displayCache(cacheRoot)} — Solution: ${synthetic
          ? 'run "python tools/synthetic/generate.py" (the synthetic test Laya)'
          : 'run "python tools/fetch_model.py" (it downloads once; after that the cache serves)'}`);
      }
      const stat = statSync(path);
      if (stat.size !== file.size) {
        throw new Error(`${rel} has ${stat.size} B, the catalog says ${file.size} B — Solution: delete the file and run "python tools/fetch_model.py"`);
      }
      const digest = await sha256File(path);
      if (digest !== file.sha256) {
        throw new Error(`${rel}: SHA-256 ${digest}, the catalog says ${file.sha256} — Solution: delete the file and run "python tools/fetch_model.py"`);
      }
      // The same URL the catalog publishes, served under /models/.
      files.set(rel, { path, size: file.size });
      modelBytes += file.size;
      if (name === 'weights') weightsSha256 = file.sha256;
    }
    models.push({
      id: model.id,
      tier: model.tier,
      label: labelOf(model.id),
      license: model.license,
      bytes: modelBytes,
      weightsSha256,
      source,
    });
    bytes += modelBytes;
  }
  const elapsedMs = Date.now() - started;
  log(`local cache model verified by SHA-256: ${models.map((m) => `${m.label} (${(m.bytes / 1e6).toFixed(1)} MB)`).join(', ')} in ${elapsedMs} ms`);

  return { catalog, files, bytes, models, cache: cacheRoot, cacheDisplay: displayCache(cacheRoot) };
}

/** Writes the runtime catalog to `file` (the server serves the object; this keeps a copy for debugging). @param {any} catalog @param {string} file */
export function writeCatalog(catalog, file) {
  writeFileSync(file, `${JSON.stringify(catalog, null, 1)}\n`);
}
