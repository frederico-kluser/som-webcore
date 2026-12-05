#!/usr/bin/env node
// Scores one catalog model on the decision table with the project's WebGPU engine, through Dawn in
// Node, the way the parity tests load models (packages/engine/test/laya.webgpu.js and
// crivo-glide.webgpu.js). The weights come from the local model cache and every block is checked
// against the committed SHA-256 manifest while it loads; nothing is downloaded.
//
//   SOM_WEBGPU_POWER=high-performance node bench/decision-table/run.mjs --model glide-0.8b
//
// Options: --model <id> (required) · --out <file> (default bench/results/<date>-decision-table-v<version>-<model>.json)
//          --passes <n> timed passes after one warm-up pass (default 3) · --limit <n> first n items (smoke runs)
// Latency is measured and published, never a gate: the 1 s line is a reference only.

import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { Tokenizer } from '@huggingface/tokenizers';

import { createCrivoModel, CrivoCodec, crivoHead } from '../../packages/engine/src/models/crivo.js';
import { createGlideModel, GlideCodec, glideReadout } from '../../packages/engine/src/models/glide.js';
import { createLayaModel, LayaCodec } from '../../packages/engine/src/models/laya.js';
import { modernBertSpec } from '../../packages/engine/src/modernbert.js';
import { qwen35Spec } from '../../packages/engine/src/qwen35.js';
import { loadWebGpuDecoder } from '../../packages/engine/src/webgpu/decoder.js';
import { loadWebGpuEncoder } from '../../packages/engine/src/webgpu/encoder.js';
import { requestDawnDevice } from '../../packages/engine/test/helpers/dawn.js';
import { catalogEntry, realLaya, realModel, streamFile } from '../../packages/engine/test/helpers/model.js';
import { labelsOf, loadTable } from './table.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

/** @param {string} what @param {string} fix */
function fail(what, fix) {
  console.error(`Error: ${what} — Fix: ${fix}`);
  process.exit(1);
}

/**
 * The decoder's embedding rows, read from the stored weights file (the OPFS reader's role in the browser).
 * @param {string} path
 */
function fileRows(path) {
  return (/** @type {{ offset: number, rowBytes: number }} */ table) => {
    const fd = openSync(path, 'r');
    return {
      read(/** @type {ArrayLike<number>} */ ids, /** @type {Uint8Array} */ out) {
        for (let k = 0; k < ids.length; k += 1) readSync(fd, out, k * table.rowBytes, table.rowBytes, table.offset + ids[k] * table.rowBytes);
      },
      close() {
        closeSync(fd);
      },
    };
  };
}

/**
 * Loads a catalog model on the device: { model (compile/score/unload), maxTokens, weightBytes, weights }.
 * @param {string} id
 * @param {GPUDevice} device
 */
async function loadModel(id, device) {
  const entry = catalogEntry(id);
  if (!entry) fail(`${id} is not in models/catalog.json`, 'pass one of the catalog ids');
  if (entry.format === 'laya') {
    const m = realLaya('original', id);
    if (m.reason) fail(m.reason, `fetch the weights with python3 tools/fetch_model.py ${id}`);
    const manifestPath = join(ROOT, 'models', 'manifests', id, entry.revision, 'original.manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const { encoder } = await loadWebGpuEncoder({ device, spec: modernBertSpec(m.config), source: streamFile(m.weights, 1 << 20), head: 'laya', manifest });
    const codec = new LayaCodec(m.agent, new Tokenizer(m.tokenizerJson, m.tokenizerConfig), { maxSeqLen: m.entry.architecture.maxTokens, maxTokens: encoder.maxTokens });
    return { model: createLayaModel({ codec, encoder }), network: encoder, weights: { file: `${m.folder}model.safetensors`, sha256: manifest.sha256, bytes: manifest.size, verified: 'every block against models/manifests (SHA-256)' } };
  }
  const m = realModel(id);
  if (m.reason) fail(m.reason, `fetch the weights with python3 tools/fetch_model.py ${id}`);
  const tokenizer = new Tokenizer(m.tokenizerJson, m.tokenizerConfig);
  const weights = { file: m.manifest.file, sha256: m.manifest.sha256, bytes: m.manifest.size, verified: 'every block against models/manifests (SHA-256)' };
  if (entry.format === 'glide-decoder') {
    const spec = qwen35Spec(m.config);
    const { decoder } = await loadWebGpuDecoder({ device, spec, source: streamFile(m.weights, 1 << 20), manifest: m.manifest, embeddingRows: fileRows(m.weights) });
    const codec = new GlideCodec(m.decision, tokenizer, { maxTokens: decoder.maxTokens });
    return { model: createGlideModel({ codec, network: decoder, readout: await glideReadout(m.readout, spec.H), H: spec.H }), network: decoder, weights };
  }
  const spec = modernBertSpec(m.config);
  const loaded = await loadWebGpuEncoder({ device, spec, source: streamFile(m.weights, 1 << 20), manifest: m.manifest });
  if (entry.format === 'crivo') {
    const codec = new CrivoCodec(m.config, tokenizer, { maxTokens: loaded.encoder.maxTokens });
    return { model: createCrivoModel({ codec, encoder: loaded.encoder, head: crivoHead(loaded.extra, spec.H), H: spec.H }), network: loaded.encoder, weights };
  }
  const codec = new GlideCodec(m.decision, tokenizer, { maxTokens: loaded.encoder.maxTokens });
  return { model: createGlideModel({ codec, network: loaded.encoder, readout: await glideReadout(m.readout, spec.H), H: spec.H }), network: loaded.encoder, weights };
}

/** @param {number[]} xs @param {number} q */
export function quantile(xs, q) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** @param {string[]} args */
function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

async function main() {
  const { values } = parseArgs({ options: { model: { type: 'string' }, out: { type: 'string' }, passes: { type: 'string', default: '3' }, limit: { type: 'string' } } });
  if (!values.model) fail('no model given', 'pass --model <id> (laya-multilingual, crivo-17m, crivo-68m, glide-0.4b, glide-0.8b or glide-2b)');
  const id = /** @type {string} */ (values.model);
  const passes = Number(values.passes);
  if (!Number.isInteger(passes) || passes < 1) fail(`--passes ${values.passes} is not a positive integer`, 'pass --passes 3');
  /** @type {ReturnType<typeof loadTable>} */
  let table;
  try {
    table = loadTable();
  } catch (error) {
    console.error(`Error: ${/** @type {Error} */ (error).message}`);
    process.exit(1);
  }
  const { manifest, items: all, gold, excluded } = table;
  const items = values.limit ? all.slice(0, Number(values.limit)) : all;
  const entry = catalogEntry(id);
  if (!entry) fail(`${id} is not in models/catalog.json`, 'pass one of the catalog ids');

  const ctx = await requestDawnDevice();
  if ('reason' in ctx) fail(ctx.reason, 'run on a machine with a WebGPU adapter (Dawn); SOM_WEBGPU_POWER=high-performance picks the discrete GPU');
  console.log(`${id} on ${ctx.description}`);
  const loadStarted = performance.now();
  const { model, network, weights } = await loadModel(id, ctx.device);
  const loadMs = performance.now() - loadStarted;
  console.log(`loaded in ${(loadMs / 1000).toFixed(1)} s; ${network.maxTokens} tokens at most per sequence`);

  // create(): every question compiled once, outside the timed decisions, as the API does.
  /** @type {Map<string, any>} */
  const compiled = new Map();
  /** @type {Map<string, string>} */
  const errors = new Map();
  for (const it of items) {
    try {
      compiled.set(it.id, model.compile(it.question));
    } catch (error) {
      errors.set(it.id, `${/** @type {Error} */ (error).name}: ${/** @type {Error} */ (error).message}`);
    }
  }

  /** @type {Map<string, number[]>} */
  const ms = new Map(items.map((it) => [it.id, []]));
  /** @type {Map<string, Float64Array>} */
  const probabilities = new Map();
  let maxPassDiff = 0;
  /** @type {{ id: string, ms: number } | null} */
  let cold = null;
  for (let pass = 0; pass <= passes; pass += 1) {
    const started = performance.now();
    for (const it of items) {
      const c = compiled.get(it.id);
      if (!c || errors.has(it.id)) continue;
      const t0 = performance.now();
      let p;
      try {
        ({ probabilities: [p] } = await model.score([c], it.input));
      } catch (error) {
        errors.set(it.id, `${/** @type {Error} */ (error).name}: ${/** @type {Error} */ (error).message}`);
        continue;
      }
      const dt = performance.now() - t0;
      if (cold === null) cold = { id: it.id, ms: dt };
      if (pass === 0) continue; // the warm-up pass: its times are discarded
      /** @type {number[]} */ (ms.get(it.id)).push(dt);
      const prev = probabilities.get(it.id);
      if (!prev) probabilities.set(it.id, Float64Array.from(p));
      else for (let k = 0; k < p.length; k += 1) maxPassDiff = Math.max(maxPassDiff, Math.abs(p[k] - prev[k]));
    }
    console.log(`${pass === 0 ? 'warm-up pass' : `timed pass ${pass}/${passes}`}: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  }
  model.unload();

  const rows = items.map((it) => {
    const c = compiled.get(it.id);
    const p = probabilities.get(it.id);
    const labels = c ? c.labels : labelsOf(it.question);
    const g = gold.get(it.id);
    if (!p) return { id: it.id, lang: it.lang, type: it.question.type, labels, probabilities: null, chosen: null, gold: g, correct: false, ms: [], error: errors.get(it.id) ?? 'not scored' };
    let best = 0;
    for (let k = 1; k < p.length; k += 1) if (p[k] > p[best]) best = k;
    return { id: it.id, lang: it.lang, type: it.question.type, labels, probabilities: Array.from(p), chosen: labels[best], gold: g, correct: labels[best] === g, ms: (ms.get(it.id) ?? []).map((x) => Math.round(x * 1000) / 1000) };
  });
  const warm = rows.flatMap((r) => r.ms);
  const done = rows.filter((r) => r.probabilities).length;
  const date = new Date();
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const report = {
    kind: 'decision-table-run',
    schema: 1,
    date: date.toISOString(),
    table: {
      version: manifest.version,
      sha256: Object.fromEntries(Object.entries(manifest.files).filter(([n]) => n.endsWith('.jsonl')).map(([n, f]) => [n, /** @type {any} */ (f).sha256])),
      itemsHash: manifest.hashes.items.all,
      answersHash: manifest.hashes.answers.all,
      requested: items.length,
      excluded,
    },
    model: { id, name: entry.name, repo: entry.repo, revision: entry.revision, format: entry.format, license: entry.license?.spdx ?? null, weights },
    engine: {
      package: '@som-web/engine',
      version: JSON.parse(readFileSync(join(ROOT, 'packages', 'engine', 'package.json'), 'utf8')).version,
      commit: git(['rev-parse', 'HEAD']),
      sourceChanged: (git(['status', '--porcelain', '--', 'packages/engine/src']) ?? '') !== '',
      path: 'WebGPU kernels of packages/engine/src through Dawn (the webgpu package) in Node',
    },
    environment: {
      adapter: ctx.description,
      power: process.env.SOM_WEBGPU_POWER ?? null,
      backend: process.env.SOM_WEBGPU_BACKEND ?? 'Dawn default (D3D12 on Windows)',
      limits: process.env.SOM_WEBGPU_LIMITS ?? 'WebGPU defaults',
      node: process.version,
      os: `${os.platform()} ${os.release()}`,
      cpu: os.cpus()[0]?.model ?? null,
    },
    latency: {
      unit: 'ms',
      reference: 'measured and published, never a gate; 1,000 ms is a reference line only',
      loadMs: Math.round(loadMs),
      cold: cold ? { firstDecision: Math.round(cold.ms * 1000) / 1000, item: cold.id, note: 'first decision after load, in the discarded warm-up pass' } : null,
      warm: { warmupPasses: 1, timedPasses: passes, decisions: warm.length, p50: quantile(warm, 0.5), p90: quantile(warm, 0.9), mean: warm.length ? warm.reduce((a, b) => a + b, 0) / warm.length : null, max: warm.length ? Math.max(...warm) : null },
      maxTokens: network.maxTokens,
    },
    determinism: { maxAbsProbabilityDiffAcrossPasses: maxPassDiff },
    coverage: { done, requested: items.length },
    items: rows,
  };
  const out = values.out ? resolve(values.out) : join(ROOT, 'bench', 'results', `${day}-decision-table-v${manifest.version}-${id}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
  const acc = rows.filter((r) => r.correct).length / rows.length;
  console.log(`${done}/${items.length} scored · accuracy ${(acc * 100).toFixed(1)}% · warm p50 ${report.latency.warm.p50?.toFixed(1)} ms, p90 ${report.latency.warm.p90?.toFixed(1)} ms · cold first ${report.latency.cold?.firstDecision.toFixed(1)} ms`);
  console.log(`wrote ${relative(ROOT, out)}`);
  if (errors.size) console.log(`errors on ${errors.size} items: ${[...errors].slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(' | ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
