#!/usr/bin/env node
// Latency of one encoder pass against the sequence length, on Dawn (Node): the scaling that shows which
// kernel dominates. Prints JSON: { model, synthetic, adapter, rows: [{ L, ms }] } (median of `reps` runs).
// The model is the real Laya when its 644 MB are in the cache, the synthetic Laya of R-01 otherwise
// (scripts/model.mjs; SOM_MODEL_ID=laya-synthetic forces it).
//
//   SOM_WEBGPU_POWER=low-power node packages/engine/scripts/scaling.mjs [reps=7]

import { createReadStream } from 'node:fs';

import { create, globals } from 'webgpu';

import { loadWebGpuEncoder, modernBertSpec } from '../src/index.js';
import { measurementModel } from './model.mjs';

const reps = Number(process.argv[2] ?? 7);
const model = measurementModel();
Object.assign(globalThis, globals);
const gpu = create([]);
const power = process.env.SOM_WEBGPU_POWER;
const adapter = await gpu.requestAdapter(power ? { powerPreference: /** @type {GPUPowerPreference} */ (power) } : undefined);
if (!adapter) throw new Error('no adapter');
const device = await adapter.requestDevice();
const spec = modernBertSpec(model.config);
const { encoder } = await loadWebGpuEncoder({ device, spec, source: createReadStream(model.weights), head: 'laya', ...(model.manifest ? { manifest: model.manifest } : {}) });
const rows = [];
for (const L of [32, 64, 128, 256, 384, 512, 768, 1024]) {
  const ids = Array.from({ length: L }, (_, i) => 1 + (i % (spec.vocab - 2)));
  const seq = { ids, positions: [L - 3, L - 2, L - 1], qtype: 0 };
  await encoder.run([seq]);
  const times = [];
  for (let r = 0; r < reps; r += 1) {
    const t0 = performance.now();
    await encoder.run([seq]);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  rows.push({ L, ms: Math.round(times[Math.floor(reps / 2)] * 100) / 100 });
}
encoder.destroy();
console.log(JSON.stringify({ model: model.id, synthetic: model.synthetic, adapter: `${adapter.info.vendor} ${adapter.info.architecture}`, rows }));
process.exit(0);
