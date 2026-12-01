#!/usr/bin/env node
// Builds the runtime catalog the library downloads models from (packages/core/src/catalog.js):
// TS-Ettin as a converted artifact, Laya as its pinned file (see the Laya branch below);
// the pinned files of models/catalog.json plus the converted artifact (tools/convert/convert.py),
// each with URL, size and SHA-256. URLs are relative to where the catalog is served.
//
//   node scripts/runtime-catalog.mjs --out <file> [--variant q8f16] [--layout cache|site]
//
// --layout cache: paths of the local model cache (served by bench/spike-mobile/serve.mjs at /models/):
//                 <repo>/<revision>/<file> and derived/<repo>/<revision>/som/<variant>.*
// --layout site:  the demo site's layout: <id>/<revision>/<file> and <id>/<revision>/<variant>.*

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const argv = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const out = opt('out', '');
const variant = opt('variant', 'q8f16');
const layout = opt('layout', 'cache');
if (!out) {
  console.error('Erro: falta --out — Solução: node scripts/runtime-catalog.mjs --out <arquivo> [--variant q8f16] [--layout cache|site]');
  process.exit(2);
}
const cache = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));
const sha256 = (/** @type {Buffer} */ data) => createHash('sha256').update(data).digest('hex');
const source = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));

const models = source.models.map((/** @type {any} */ m) => {
  const dir = layout === 'site' ? `${m.id}/${m.revision}` : `${m.repo}/${m.revision}`;
  const artifactDir = layout === 'site' ? `${m.id}/${m.revision}` : `derived/${m.repo}/${m.revision}/som`;
  const pinned = (/** @type {string} */ name, where = dir) => ({ url: `${where}/${name}`, size: m.files[name].size, sha256: m.files[name].sha256 });
  const agentKey = Object.keys(m.files).find((name) => name.endsWith('rl_agent_config.json'));
  if (agentKey) {
    // The checkpoint's folder in the repository: "" (laya-en) or "multilingual/" (laya-multilingual).
    const folder = agentKey.slice(0, -'rl_agent_config.json'.length);
    // Laya: the engine reads the file as published (F16), so the weights are the pinned file itself —
    // from its source on the site (842 MB do not fit GitHub Pages; Hugging Face serves it with CORS and
    // Range), from the model cache on the bench server. Only the block manifest is this project's
    // (tools/convert/manifest.py, committed under models/manifests/).
    const from = layout === 'site' ? `https://huggingface.co/${m.repo}/resolve/${m.revision}` : dir;
    // Per model: laya-en and laya-multilingual share a repository and a revision (tools/convert/manifest.py).
    const manifestDir = layout === 'site' ? artifactDir : `${artifactDir}/${m.id}`;
    const manifestBytes = readFileSync(join(ROOT, 'models', 'manifests', m.id, m.revision, 'original.manifest.json'));
    return {
      id: m.id,
      tier: `${m.id}/original`,
      format: 'laya',
      languages: m.languages?.declared ?? ['en'],
      license: { spdx: m.license.spdx, category: m.license.category },
      maxTokens: m.architecture.maxTokens,
      rank: m.architecture.parameters,
      // What the model holds on the GPU (C-08): the library checks it against the device's band.
      ...(m.memory?.variants?.original ? { memory: m.memory.variants.original } : {}),
      files: {
        config: pinned(`${folder}encoder/config.json`, from),
        agentConfig: pinned(`${folder}rl_agent_config.json`, from),
        tokenizer: pinned(`${folder}tokenizer/tokenizer.json`, from),
        tokenizerConfig: pinned(`${folder}tokenizer/tokenizer_config.json`, from),
        weights: {
          ...pinned(`${folder}model.safetensors`, from),
          manifest: { url: `${manifestDir}/original.manifest.json`, size: manifestBytes.length, sha256: sha256(manifestBytes) },
        },
      },
    };
  }
  const manifestPath = join(cache, 'derived', m.repo, m.revision, 'som', `${variant}.manifest.json`);
  const manifestBytes = readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  return {
    id: m.id,
    tier: `${m.id}/${variant}`,
    format: 'ts-ettin',
    languages: m.languages?.declared ?? ['en'],
    license: { spdx: m.license.spdx, category: m.license.category },
    maxTokens: m.architecture.maxTokens,
    rank: m.architecture.parameters,
    ...(m.memory?.variants?.[variant] ? { memory: m.memory.variants[variant] } : {}),
    files: {
      config: pinned('config.json'),
      tokenizer: pinned('tokenizer.json'),
      tokenizerConfig: pinned('tokenizer_config.json'),
      weights: {
        url: `${artifactDir}/${manifest.file}`,
        size: manifest.size,
        sha256: manifest.sha256,
        manifest: { url: `${artifactDir}/${variant}.manifest.json`, size: manifestBytes.length, sha256: sha256(manifestBytes) },
      },
    },
  };
});
writeFileSync(out, JSON.stringify({ schemaVersion: 1, generatedFrom: 'models/catalog.json + tools/convert/convert.py', variant, models }, null, 1) + '\n');
console.log(`runtime catalog: ${models.length} model(s), ${variant}, layout ${layout} → ${out}`);
