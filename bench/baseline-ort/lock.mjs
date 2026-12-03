#!/usr/bin/env node
// The ONNX Runtime Web baseline (P-12), pinned: the npm package and the files each backend loads,
// and the ONNX graphs measured, with their SHA-256. The runtime is 1.31.1: the ONNX Runtime source
// repository was down on 2026-11-23 and 1.32 was not on npm (ROADMAP, P-12).
//
//   node bench/baseline-ort/lock.mjs           # writes bench/baseline-ort/lock.json
//   node bench/baseline-ort/lock.mjs --check   # exit 1 if a file differs from the lock (run before measuring)
//
// The derived graphs (fp32, q8emb32-f16) are made locally from the pinned weights by
// bench/spike-mobile/reference/export_onnx.py and requantize_onnx.py and live in the model cache
// (SOM_MODEL_CACHE, default %LOCALAPPDATA%/som-webcore/models), never in git.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const SPIKE = join(ROOT, 'bench', 'spike-mobile');
const DIST = join(SPIKE, 'node_modules', 'onnxruntime-web', 'dist');
const cache = process.env.SOM_MODEL_CACHE
  ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'som-webcore', 'models') : join(homedir(), '.cache', 'som-webcore', 'models'));

// What each backend of bench/spike-mobile/engines/ort.js loads: the entry module, then the Emscripten
// glue and the Wasm binary it names (seen in the harness reports' file lists).
const BACKENDS = {
  wasm: ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'],
  webgpu: ['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'],
};
const models = JSON.parse(readFileSync(join(SPIKE, 'models.json'), 'utf8')).models;
const ettin = models.find((m) => m.id === 'ts-ettin-17m');
const DERIVED = {
  fp32: { file: 'model_fp32.onnx', derivedBy: 'bench/spike-mobile/reference/export_onnx.py' },
  'q8emb32-f16': { file: 'model_q8emb32_f16.onnx', derivedBy: 'bench/spike-mobile/reference/requantize_onnx.py' },
};

/** @param {string} path */
const sha256 = (path) => new Promise((ok, fail) => {
  const hash = createHash('sha256');
  createReadStream(path).on('data', (d) => hash.update(d)).on('end', () => ok(hash.digest('hex'))).on('error', fail);
});

async function build() {
  const lockfile = JSON.parse(readFileSync(join(SPIKE, 'package-lock.json'), 'utf8'));
  const pkg = lockfile.packages['node_modules/onnxruntime-web'];
  const installed = JSON.parse(readFileSync(join(SPIKE, 'node_modules', 'onnxruntime-web', 'package.json'), 'utf8')).version;
  /** @type {Record<string, { size: number, sha256: string }>} */
  const files = {};
  for (const name of [...new Set(Object.values(BACKENDS).flat())]) {
    const path = join(DIST, name);
    files[name] = { size: statSync(path).size, sha256: await sha256(path) };
  }
  /** @type {Record<string, any>} */
  const graphs = {};
  const base = join(cache, 'derived', ettin.repo, ettin.revision);
  for (const [variant, d] of Object.entries(DERIVED)) {
    const path = join(base, d.file);
    if (!existsSync(path)) throw new Error(`${path} is missing: derive it with ${d.derivedBy}`);
    graphs[variant] = { url: `/models/derived/${ettin.repo}/${ettin.revision}/${d.file}`, size: statSync(path).size, sha256: await sha256(path), derivedBy: d.derivedBy, from: `${ettin.repo}@${ettin.revision}` };
  }
  return {
    runtime: { package: 'onnxruntime-web', version: installed, resolved: pkg.resolved, integrity: pkg.integrity, backends: BACKENDS, files },
    model: { id: ettin.id, repo: ettin.repo, revision: ettin.revision, license: ettin.license, graphs },
  };
}

const lock = await build();
const target = join(HERE, 'lock.json');
if (process.argv.includes('--check')) {
  const pinned = JSON.parse(readFileSync(target, 'utf8'));
  const wrong = [];
  if (pinned.runtime.version !== lock.runtime.version) wrong.push(`onnxruntime-web ${lock.runtime.version}, pinned ${pinned.runtime.version}`);
  if (pinned.runtime.integrity !== lock.runtime.integrity) wrong.push('the package integrity');
  for (const [name, f] of Object.entries(pinned.runtime.files)) if (lock.runtime.files[name]?.sha256 !== f.sha256) wrong.push(`dist/${name}`);
  for (const [variant, g] of Object.entries(pinned.model.graphs)) if (lock.model.graphs[variant]?.sha256 !== g.sha256) wrong.push(`the ${variant} graph`);
  if (wrong.length) {
    console.error(`Error: the baseline does not match bench/baseline-ort/lock.json: ${wrong.join(', ')} — Solution: reinstall bench/spike-mobile (npm ci) or derive the graphs again; change the lock only with a recorded decision`);
    process.exit(1);
  }
  console.log(`OK: onnxruntime-web ${lock.runtime.version} and the graphs ${Object.keys(lock.model.graphs).join(', ')} match the lock`);
} else {
  writeFileSync(target, `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`bench/baseline-ort/lock.json: onnxruntime-web ${lock.runtime.version}, ${Object.keys(lock.runtime.files).length} files, ${Object.keys(lock.model.graphs).length} graphs`);
}
