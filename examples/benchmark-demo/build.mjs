#!/usr/bin/env node
// Builds the public benchmark site into a folder that mirrors the website's `public/` folder:
//
//   <out>/som-webcore-benchmark/  the page (HTML, CSS, its modules, the public corpus and answer key),
//                                 the library/engine/tokenizer as plain ES modules, and the runtime
//                                 catalog plus the Laya block manifest
//   <out>/som-webcore-shared/     the shared Apple-style sheet, which the page links exactly as on
//                                 frederico-kluser.com: ../som-webcore-shared/apple.css
//
// The Google kit is loaded from the pinned jsDelivr CDN by the page; the Google model stays on HF.
// Serve <out> with any static server and open /som-webcore-benchmark/.
//
//   node examples/benchmark-demo/build.mjs --out _site-benchmark
//   node examples/benchmark-demo/build.mjs --out _site-benchmark --synthetic DIR   # CI test model

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const out = resolve(opt('out', join(ROOT, '_site-benchmark')));
const synthetic = opt('synthetic', '');
const cache = process.env.SOM_MODEL_CACHE
  ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'som-webcore', 'models') : join(homedir(), '.cache', 'som-webcore', 'models'));
const fail = (what, how) => { console.error(`Error: ${what} — Fix: ${how}`); process.exit(1); };
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

// The folder names of the website: the page and, next to it, the sheet it shares with other pages.
const PAGE_DIR = 'som-webcore-benchmark';
const SHARED_DIR = 'som-webcore-shared';
const PAGE_FILES = ['index.html', 'benchmark.js', 'run-flow.js', 'telemetry.js', 'monitor.js', 'tutorial.js', 'model-cache.js', 'style.css', 'corpus.json'];
// The benchmark compares one model: the multilingual Laya, the model of Google's laya_s256.task.
const BENCHMARK_MODEL = 'laya-multilingual';

rmSync(out, { recursive: true, force: true });
const page = join(out, PAGE_DIR);
mkdirSync(page, { recursive: true });
mkdirSync(join(out, SHARED_DIR), { recursive: true });

for (const name of PAGE_FILES) copyFileSync(join(HERE, name), join(page, name));
copyFileSync(join(HERE, SHARED_DIR, 'apple.css'), join(out, SHARED_DIR, 'apple.css'));
writeFileSync(join(out, '.nojekyll'), '');

const jsOnly = (from) => (src) => src === from || !/\.[a-z]+$/i.test(src) || src.endsWith('.js');
cpSync(join(ROOT, 'packages', 'core', 'src'), join(page, 'vendor', 'core'), { recursive: true, filter: jsOnly(join(ROOT, 'packages', 'core', 'src')) });
cpSync(join(ROOT, 'packages', 'engine', 'src'), join(page, 'vendor', 'engine'), { recursive: true, filter: jsOnly(join(ROOT, 'packages', 'engine', 'src')) });
const tokenizers = join(ROOT, 'node_modules', '@huggingface', 'tokenizers');
if (!existsSync(join(tokenizers, 'dist', 'tokenizers.min.mjs'))) fail('@huggingface/tokenizers is not installed', 'run npm ci at the root');
mkdirSync(join(page, 'vendor', 'tokenizers'), { recursive: true });
copyFileSync(join(tokenizers, 'dist', 'tokenizers.min.mjs'), join(page, 'vendor', 'tokenizers', 'tokenizers.min.mjs'));
copyFileSync(join(tokenizers, 'LICENSE'), join(page, 'vendor', 'tokenizers', 'LICENSE'));
copyFileSync(join(ROOT, 'LICENSE'), join(page, 'LICENSE'));
copyFileSync(join(ROOT, 'NOTICE'), join(page, 'NOTICE'));
copyFileSync(join(ROOT, 'packages', 'engine', 'LICENSE-MIT-johnhenry'), join(page, 'vendor', 'engine', 'LICENSE-MIT-johnhenry'));

mkdirSync(join(page, 'models'), { recursive: true });
const catalogPath = join(page, 'models', 'catalog.json');
let bytes = 0;
if (synthetic) {
  const { syntheticCatalog } = await import(pathToFileURL(join(ROOT, 'scripts', 'synthetic-model.mjs')).href);
  const dir = resolve(synthetic);
  for (const name of ['config.json', 'rl_agent_config.json', 'tokenizer/tokenizer.json', 'tokenizer/tokenizer_config.json', 'model.safetensors', 'model.manifest.json']) {
    if (!existsSync(join(dir, name))) fail(`${join(dir, name)} does not exist`, 'run python3 tools/synthetic/generate.py --out <folder>');
  }
  const expected = JSON.parse(readFileSync(join(ROOT, 'tools', 'synthetic', 'expected.json'), 'utf8'));
  const prefix = `laya-synthetic/${expected.revision}/`;
  const catalog = await syntheticCatalog({ base: prefix });
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 1) + '\n');
  for (const name of ['config.json', 'rl_agent_config.json', 'tokenizer/tokenizer.json', 'tokenizer/tokenizer_config.json', 'model.safetensors', 'model.manifest.json']) {
    const to = join(page, 'models', ...(prefix + name).split('/'));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(dir, name), to);
    bytes += readFileSync(to).length;
  }
} else {
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'runtime-catalog.mjs'), '--out', catalogPath, '--layout', 'site'], { stdio: 'inherit', env: { ...process.env, SOM_MODEL_CACHE: cache } });
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  // The runtime catalog lists every model of ADR 0019; this page measures only the one Google's kit runs.
  catalog.models = catalog.models.filter((model) => model.id === BENCHMARK_MODEL);
  if (catalog.models.length !== 1) fail(`the runtime catalog has no ${BENCHMARK_MODEL}`, 'check models/catalog.json and scripts/runtime-catalog.mjs');
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 1) + '\n');
  const pinned = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8')).models;
  for (const model of catalog.models) {
    const source = pinned.find((candidate) => candidate.id === model.id);
    const from = join(ROOT, 'models', 'manifests', model.id, source.revision, 'original.manifest.json');
    const got = sha256(from);
    if (got !== model.files.weights.manifest.sha256) fail(`${from}: SHA-256 ${got}, the catalog says ${model.files.weights.manifest.sha256}`, 'regenerate the manifest (tools/convert/manifest.py)');
    const to = join(page, 'models', ...model.files.weights.manifest.url.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    bytes += readFileSync(to).length;
  }
}
const count = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;
console.log(`benchmark site: ${out} — ${count(out)} files; ${synthetic ? 'synthetic Laya' : 'real Laya'} manifest, ${(bytes / 1e6).toFixed(2)} MB checked by SHA-256`);
console.log(`the page: /${PAGE_DIR}/ of a static server whose root is ${out} (the shared sheet: /${SHARED_DIR}/apple.css)`);
