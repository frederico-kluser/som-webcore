#!/usr/bin/env node
// Builds the demo site (GitHub Pages) into a folder: the page, the library and the engine as plain
// ES modules (vendor/), the tokenizer, and the model of the runtime catalog in the site layout
// (models/catalog.json + models/<id>/<revision>/...). The weights are never in git: they come from
// the model cache (tools/fetch_model.py + tools/convert/convert.py, also in CI), and each file copied
// is checked against the SHA-256 of the catalog.
//
//   node examples/decision-demo/build.mjs --out _site [--variant q8f16]
//   (SOM_MODEL_CACHE: the model cache; default %LOCALAPPDATA%/som-webcore/models or ~/.cache/som-webcore/models)

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const argv = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const out = resolve(opt('out', join(ROOT, '_site')));
const variant = opt('variant', 'q8f16');
const cache = process.env.SOM_MODEL_CACHE
  ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'som-webcore', 'models') : join(homedir(), '.cache', 'som-webcore', 'models'));
const fail = (/** @type {string} */ what, /** @type {string} */ how) => {
  console.error(`Erro: ${what} — Solução: ${how}`);
  process.exit(1);
};
const sha256 = (/** @type {string} */ path) => createHash('sha256').update(readFileSync(path)).digest('hex');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The page.
for (const name of ['index.html', 'app.js', 'decisions.js', 'style.css']) copyFileSync(join(HERE, name), join(out, name));
writeFileSync(join(out, '.nojekyll'), '');

// The library, the engine and the tokenizer, as they are in the repository (no bundler).
const jsOnly = (/** @type {string} */ from) => /** @param {string} src */ (src) => src === from || !/\.[a-z]+$/i.test(src) || src.endsWith('.js');
cpSync(join(ROOT, 'packages', 'core', 'src'), join(out, 'vendor', 'core'), { recursive: true, filter: jsOnly(join(ROOT, 'packages', 'core', 'src')) });
cpSync(join(ROOT, 'packages', 'engine', 'src'), join(out, 'vendor', 'engine'), { recursive: true, filter: jsOnly(join(ROOT, 'packages', 'engine', 'src')) });
const tokenizers = join(ROOT, 'node_modules', '@huggingface', 'tokenizers');
if (!existsSync(join(tokenizers, 'dist', 'tokenizers.min.mjs'))) fail('@huggingface/tokenizers não instalado', 'rode npm ci na raiz');
mkdirSync(join(out, 'vendor', 'tokenizers'), { recursive: true });
copyFileSync(join(tokenizers, 'dist', 'tokenizers.min.mjs'), join(out, 'vendor', 'tokenizers', 'tokenizers.min.mjs'));
copyFileSync(join(tokenizers, 'LICENSE'), join(out, 'vendor', 'tokenizers', 'LICENSE'));
// The project's license and notices (the engine carries MIT code from @johnhenry/backend-webgpu).
copyFileSync(join(ROOT, 'LICENSE'), join(out, 'LICENSE'));
copyFileSync(join(ROOT, 'NOTICE'), join(out, 'NOTICE'));
copyFileSync(join(ROOT, 'packages', 'engine', 'LICENSE-MIT-johnhenry'), join(out, 'vendor', 'engine', 'LICENSE-MIT-johnhenry'));

// The model: the runtime catalog in the site layout, then every file it names, checked by SHA-256.
mkdirSync(join(out, 'models'), { recursive: true });
const catalogPath = join(out, 'models', 'catalog.json');
execFileSync(process.execPath, [join(ROOT, 'scripts', 'runtime-catalog.mjs'), '--out', catalogPath, '--variant', variant, '--layout', 'site'], { stdio: 'inherit', env: { ...process.env, SOM_MODEL_CACHE: cache } });
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
const pinned = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8')).models;
let bytes = 0;
for (const m of catalog.models) {
  const source = pinned.find((/** @type {any} */ p) => p.id === m.id);
  if (m.format === 'laya') {
    // Laya's files are served by Hugging Face at the pinned revision (644 MB of weights do not fit
    // GitHub Pages); the site carries only this project's block manifest of the weights.
    const resolve = `https://huggingface.co/${source.repo}/resolve/${source.revision}/`;
    for (const f of [m.files.config, m.files.agentConfig, m.files.tokenizer, m.files.tokenizerConfig, m.files.weights]) {
      if (!f || !String(f.url).startsWith(resolve)) fail(`${m.id}: ${f?.url} não aponta para ${resolve}`, 'gere o catálogo com scripts/runtime-catalog.mjs --layout site');
    }
    const from = join(ROOT, 'models', 'manifests', m.id, source.revision, 'original.manifest.json');
    const got = sha256(from);
    if (got !== m.files.weights.manifest.sha256) fail(`${from}: SHA-256 ${got}, o catálogo diz ${m.files.weights.manifest.sha256}`, 'gere o manifesto de novo (tools/convert/manifest.py)');
    const to = join(out, 'models', ...m.files.weights.manifest.url.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    bytes += readFileSync(to).length;
    continue;
  }
  const sourceDir = join(cache, ...source.repo.split('/'), source.revision);
  const artifactDir = join(cache, 'derived', ...source.repo.split('/'), source.revision, 'som');
  /** @type {[any, string][]} */
  const files = [
    [m.files.config, join(sourceDir, 'config.json')],
    [m.files.tokenizer, join(sourceDir, 'tokenizer.json')],
    [m.files.tokenizerConfig, join(sourceDir, 'tokenizer_config.json')],
    [m.files.weights.manifest, join(artifactDir, `${variant}.manifest.json`)],
    [m.files.weights, join(artifactDir, `${variant}.safetensors`)],
    // The license travels with the weights (Apache-2.0, section 4).
    [{ url: `${m.id}/${source.revision}/LICENSE`, sha256: source.files.LICENSE.sha256 }, join(sourceDir, 'LICENSE')],
  ];
  for (const [entry, from] of files) {
    if (!existsSync(from)) fail(`${from} não existe`, 'baixe o modelo fixado (tools/fetch_model.py) e converta (tools/convert/convert.py)');
    const got = sha256(from);
    if (got !== entry.sha256) fail(`${from}: SHA-256 ${got}, o catálogo diz ${entry.sha256}`, 'baixe ou converta de novo; nunca publique um arquivo que não confere');
    const to = join(out, 'models', ...entry.url.split('/'));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    bytes += readFileSync(to).length;
  }
}

const count = (/** @type {string} */ dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
console.log(`site: ${out} — ${count(out)} arquivos; modelo ${variant}, ${(bytes / 1e6).toFixed(2)} MB conferidos por SHA-256`);
