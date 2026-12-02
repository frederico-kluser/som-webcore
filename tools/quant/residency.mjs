#!/usr/bin/env node
// What a candidate artifact of the R-02 analysis would hold on the GPU, by the engine's own planner:
// packages/engine/src/residency.js over a safetensors header, the same computation that
// models/catalog.json records and that packages/engine/test/residency.webgpu.js checks byte by byte
// against what the encoder allocates. It writes no weights; it reads headers only.
//
//   node tools/quant/residency.mjs --config <encoder/config.json> a=<file.safetensors> f8=<head.json>
//
// A .safetensors argument is read as the model cache files are: the 8-byte length and the header JSON.
// A .json argument is the header object itself (tools/quant/simulate.py builds one for a candidate that
// was not serialised: same tensor names and dtypes the artifact would have).
//
// Output: one JSON object per argument, name → the residency plan (weights, table, token, row, fixed,
// layer, layers), or { error } when the engine's planner refuses that format (a mixed-dtype encoder or a
// dtype the weights format v1 does not have, like int4).

import { readFileSync } from 'node:fs';

import { modernBertSpec } from '../../packages/engine/src/modernbert.js';
import { residency } from '../../packages/engine/src/residency.js';
import { parseHeader } from '../../packages/engine/src/safetensors.js';

const argv = process.argv.slice(2);
const configAt = argv.indexOf('--config');
if (configAt < 0 || configAt + 1 >= argv.length) {
  console.error('Erro: falta --config <encoder/config.json> — Solução: node tools/quant/residency.mjs --config <config> name=<header>');
  process.exit(2);
}
const config = JSON.parse(readFileSync(argv[configAt + 1], 'utf8'));
const spec = modernBertSpec(config);

/** @param {string} path */
function headerOf(path) {
  const data = readFileSync(path);
  if (path.endsWith('.json')) return parseHeader(data, data.length);
  const n = Number(data.readBigUInt64LE(0));
  return parseHeader(data.subarray(8, 8 + n), n);
}

/** @type {Record<string, any>} */
const out = {};
for (const argument of argv.slice(0, configAt).concat(argv.slice(configAt + 2))) {
  const at = argument.indexOf('=');
  if (at <= 0) {
    console.error(`Erro: argumento ${argument} fora de nome=arquivo — Solução: passe name=<header>`);
    process.exit(2);
  }
  const name = argument.slice(0, at);
  try {
    const plan = residency(spec, headerOf(argument.slice(at + 1)), { head: 'laya' });
    out[name] = { ...plan, bytes: plan.weights + plan.table };
  } catch (error) {
    out[name] = { error: error instanceof Error ? error.message : String(error) };
  }
}
process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
