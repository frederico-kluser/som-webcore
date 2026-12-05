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
// The models of ADR 0019 — the multilingual Laya, Crivo 17M and 68M, GLiDE 0.4B, 0.8B and 2B — each read
// as published (F16, F32 or BF16): only the block manifest is this project's (tools/convert/manifest.py,
// committed under models/manifests/<id>/<revision>/).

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
  const format = m.format ?? 'laya';
  /** @type {Record<string, string>} the library's file keys → the pinned files of the revision */
  let names;
  if (format === 'laya') {
    const agentKey = Object.keys(m.files).find((name) => name.endsWith('rl_agent_config.json'));
    if (!agentKey) {
      console.error(`Error: ${m.id} (laya) has no rl_agent_config.json in the catalog — Fix: pin the checkpoint's agent config in models/catalog.json`);
      process.exit(1);
    }
    // The checkpoint's folder in the repository: "multilingual/" for laya-multilingual.
    const folder = agentKey.slice(0, -'rl_agent_config.json'.length);
    names = { config: `${folder}encoder/config.json`, agentConfig: agentKey, tokenizer: `${folder}tokenizer/tokenizer.json`, tokenizerConfig: `${folder}tokenizer/tokenizer_config.json`, weights: `${folder}model.safetensors` };
  } else if (format === 'crivo') {
    names = { config: 'config.json', tokenizer: 'tokenizer.json', tokenizerConfig: 'tokenizer_config.json', weights: 'model.safetensors' };
  } else if (format === 'glide-encoder' || format === 'glide-decoder') {
    names = { config: 'config.json', decisionConfig: 'decision_config.json', readout: 'readout.safetensors', tokenizer: 'tokenizer.json', tokenizerConfig: 'tokenizer_config.json', weights: 'model-00001-of-00001.safetensors' };
  } else {
    console.error(`Error: ${m.id} has the format ${format}, which the library does not read — Fix: use laya, crivo, glide-encoder or glide-decoder (ADR 0019)`);
    process.exit(1);
  }
  for (const name of Object.values(names)) {
    if (!m.files[name]) {
      console.error(`Error: ${m.id} does not pin ${name} — Fix: add its size and SHA-256 to models/catalog.json`);
      process.exit(1);
    }
  }
  // The engine reads the files as published, so the weights are the pinned file itself — from its
  // source on the site (Hugging Face, with CORS and Range), from the model cache on the bench server.
  const from = layout === 'site' ? `https://huggingface.co/${m.repo}/resolve/${m.revision}` : dir;
  // Per model: two checkpoints can share a repository and a revision (tools/convert/manifest.py).
  const manifestDir = layout === 'site' ? artifactDir : `${artifactDir}/${m.id}`;
  const manifestBytes = readFileSync(join(ROOT, 'models', 'manifests', m.id, m.revision, 'original.manifest.json'));
  const { weights, ...rest } = names;
  return {
    id: m.id,
    tier: `${m.id}/original`,
    format,
    name: m.name,
    attribution: m.attribution,
    languages: m.languages?.declared ?? ['mul'],
    license: { spdx: m.license.spdx, category: m.license.category },
    maxTokens: m.architecture.maxTokens,
    rank: m.architecture.parameters,
    // What the model holds on the GPU (C-08): the library checks it against the device's band.
    ...(m.memory?.variants?.original ? { memory: m.memory.variants.original } : {}),
    files: {
      ...Object.fromEntries(Object.entries(rest).map(([key, name]) => [key, pinned(name, from)])),
      weights: {
        ...pinned(weights, from),
        manifest: { url: `${manifestDir}/original.manifest.json`, size: manifestBytes.length, sha256: sha256(manifestBytes) },
      },
    },
  };
});
writeFileSync(out, JSON.stringify({ schemaVersion: 1, generatedFrom: 'models/catalog.json', models }, null, 1) + '\n');
console.log(`runtime catalog: ${models.length} model(s), layout ${layout} → ${out}`);
