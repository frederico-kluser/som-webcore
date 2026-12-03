#!/usr/bin/env node
// Builds the runtime catalog the library downloads models from (packages/core/src/catalog.js):
// the pinned files of models/catalog.json, each with URL, size and SHA-256. URLs are relative to where
// the catalog is served.
//
//   node scripts/runtime-catalog.mjs --out <file> [--layout cache|site]
//
// --layout cache: paths of the local model cache (served by bench/spike-mobile/serve.mjs at /models/):
//                 <repo>/<revision>/<file> and this project's block manifests under
//                 derived/<repo>/<revision>/som/<id>/
// --layout site:  the demo site's layout: the pinned file at its source (Hugging Face, with CORS and
//                 Range: 644 MB of weights do not fit GitHub Pages) and the manifest under
//                 <id>/<revision>/
//
// One model only (ADR 0014/0015): the multilingual Laya, read as published (F16) — only the block
// manifest is this project's (tools/convert/manifest.py, committed under models/manifests/).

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
const layout = opt('layout', 'cache');
if (!out) {
  console.error('Error: missing --out — Solution: node scripts/runtime-catalog.mjs --out <file> [--layout cache|site]');
  process.exit(2);
}
const sha256 = (/** @type {Buffer} */ data) => createHash('sha256').update(data).digest('hex');
const source = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8'));

const models = source.models.map((/** @type {any} */ m) => {
  const dir = layout === 'site' ? `${m.id}/${m.revision}` : `${m.repo}/${m.revision}`;
  const artifactDir = layout === 'site' ? `${m.id}/${m.revision}` : `derived/${m.repo}/${m.revision}/som`;
  const pinned = (/** @type {string} */ name, where = dir) => ({ url: `${where}/${name}`, size: m.files[name].size, sha256: m.files[name].sha256 });
  const agentKey = Object.keys(m.files).find((name) => name.endsWith('rl_agent_config.json'));
  if (!agentKey) {
    console.error(`Error: ${m.id} has no rl_agent_config.json in the catalog — Solution: only Laya is in the catalog (ADR 0014/0015)`);
    process.exit(1);
  }
  // The checkpoint's folder in the repository: "multilingual/" for laya-multilingual.
  const folder = agentKey.slice(0, -'rl_agent_config.json'.length);
  // The engine reads the file as published (F16), so the weights are the pinned file itself — from its
  // source on the site, from the model cache on the bench server.
  const from = layout === 'site' ? `https://huggingface.co/${m.repo}/resolve/${m.revision}` : dir;
  // Per model: two checkpoints can share a repository and a revision (tools/convert/manifest.py).
  const manifestDir = layout === 'site' ? artifactDir : `${artifactDir}/${m.id}`;
  const manifestBytes = readFileSync(join(ROOT, 'models', 'manifests', m.id, m.revision, 'original.manifest.json'));
  return {
    id: m.id,
    tier: `${m.id}/original`,
    format: 'laya',
    languages: m.languages?.declared ?? ['mul'],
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
});
writeFileSync(out, JSON.stringify({ schemaVersion: 1, generatedFrom: 'models/catalog.json', models }, null, 1) + '\n');
console.log(`runtime catalog: ${models.length} model(s), layout ${layout} → ${out}`);
