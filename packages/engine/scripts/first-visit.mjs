#!/usr/bin/env node
// First visit of a page that decides with the synthetic Laya (activity R-01, ADR 0015): every file the
// library downloads — the engine and core runtime, the tokenizer, the configs and the F16 weights with
// their block manifest — raw and as a static server sends it (brotli at quality 11 and gzip at 9, the
// encodings browsers accept). The weights are the generator's test checkpoint in the model cache
// (tools/synthetic/generate.py); prints a JSON report.
//
//   node packages/engine/scripts/first-visit.mjs

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

import { synthetic } from '../../../scripts/synthetic-model.mjs';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const model = synthetic();
if (model.reason) throw new Error(`${model.reason} — Solution: python3 tools/synthetic/generate.py`);

/** @param {string} dir @returns {string[]} */
const js = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? js(join(dir, d.name)) : d.name.endsWith('.js') ? [join(dir, d.name)] : []));
const files = [
  ...js(join(ROOT, 'packages', 'core', 'src')).map((f) => ['runtime', f]),
  ...js(join(ROOT, 'packages', 'engine', 'src')).map((f) => ['runtime', f]),
  ['runtime', join(ROOT, 'node_modules', '@huggingface', 'tokenizers', 'dist', 'tokenizers.min.mjs')],
  ['tokenizer', model.tokenizer],
  ['tokenizer', join(model.dir, 'tokenizer', 'tokenizer_config.json')],
  ['config', join(model.dir, 'config.json')],
  ['config', join(model.dir, 'rl_agent_config.json')],
  ['weights', model.weights],
  ['weights', model.manifest],
];
const rows = files.map(([kind, file]) => {
  const data = readFileSync(file);
  const br = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }).length;
  const gz = gzipSync(data, { level: 9 }).length;
  return { kind, file: relative(ROOT, file).startsWith('..') ? file.replace(model.dir, '<cache>') : relative(ROOT, file), raw: statSync(file).size, brotli: br, gzip: gz };
});
/** @type {Record<string, { raw: number, brotli: number, gzip: number }>} */
const byKind = {};
for (const r of rows) {
  byKind[r.kind] ??= { raw: 0, brotli: 0, gzip: 0 };
  byKind[r.kind].raw += r.raw;
  byKind[r.kind].brotli += r.brotli;
  byKind[r.kind].gzip += r.gzip;
}
const total = { raw: 0, brotli: 0, gzip: 0 };
for (const k of Object.values(byKind)) for (const key of /** @type {const} */ (['raw', 'brotli', 'gzip'])) total[key] += k[key];
process.stdout.write(JSON.stringify({ kind: 'first-visit', model: 'laya-synthetic', variant: 'f16', seed: model.pin.seed, byKind, total, files: rows }, null, 1) + '\n');
