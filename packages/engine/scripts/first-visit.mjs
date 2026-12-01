#!/usr/bin/env node
// First visit of a page that decides with TS-Ettin-17M (K-02 criterion: runtime, weights and
// tokenizer ≤ 25 MB): every file a page downloads, raw and as a static server sends it — brotli at
// quality 11 and gzip at 9, the encodings browsers accept. Prints a JSON report.
//
//   node packages/engine/scripts/first-visit.mjs [variant=q8f16]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const variant = process.argv[2] ?? 'q8f16';
const cache = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));
const entry = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8')).models.find((/** @type {any} */ m) => m.id === 'ts-ettin-17m');
const modelDir = join(cache, entry.repo, entry.revision);

/** @param {string} dir @returns {string[]} */
const js = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? js(join(dir, d.name)) : d.name.endsWith('.js') ? [join(dir, d.name)] : []));
const files = [
  ...js(join(ROOT, 'packages', 'core', 'src')).map((f) => ['runtime', f]),
  ...js(join(ROOT, 'packages', 'engine', 'src')).map((f) => ['runtime', f]),
  ['runtime', join(ROOT, 'node_modules', '@huggingface', 'tokenizers', 'dist', 'tokenizers.min.mjs')],
  ['tokenizer', join(modelDir, 'tokenizer.json')],
  ['tokenizer', join(modelDir, 'tokenizer_config.json')],
  ['config', join(modelDir, 'config.json')],
  ['weights', join(cache, 'derived', entry.repo, entry.revision, 'som', `${variant}.safetensors`)],
];
const rows = files.map(([kind, file]) => {
  const data = readFileSync(file);
  const br = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }).length;
  const gz = gzipSync(data, { level: 9 }).length;
  return { kind, file: relative(ROOT, file).startsWith('..') ? file.replace(cache, '<cache>') : relative(ROOT, file), raw: statSync(file).size, brotli: br, gzip: gz };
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
process.stdout.write(JSON.stringify({ kind: 'first-visit', model: 'ts-ettin-17m', variant, limitBytes: 25_000_000, byKind, total, files: rows }, null, 1) + '\n');
