#!/usr/bin/env node
// GPU time per kernel of one encoder pass, at 64 and 512 tokens (timestamp queries; diagnostics for B-03).
// The model is the real Laya when its 644 MB are in the cache, the synthetic Laya of R-01 otherwise
// (scripts/model.mjs; SOM_MODEL_ID=laya-synthetic forces it).
//   SOM_WEBGPU_POWER=low-power|high-performance node packages/engine/scripts/profile.mjs

import { createReadStream } from 'node:fs';

import { create, globals } from 'webgpu';

import { loadWebGpuEncoder, modernBertSpec } from '../src/index.js';
import { measurementModel } from './model.mjs';

const model = measurementModel();
Object.assign(globalThis, globals);
const gpu = create([]);
const adapter = await gpu.requestAdapter({ powerPreference: /** @type {GPUPowerPreference} */ (process.env.SOM_WEBGPU_POWER ?? 'low-power') });
if (!adapter) throw new Error('no WebGPU adapter');
const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
const spec = modernBertSpec(model.config);
const { encoder } = await loadWebGpuEncoder({ device, spec, source: createReadStream(model.weights), head: 'laya', ...(model.manifest ? { manifest: model.manifest } : {}) });
console.log(`model ${model.id}${model.synthetic ? ' (synthetic)' : ''}: ${encoder.stats.weightBytes} B of weights on the GPU, ${encoder.maxTokens} tokens at most per sequence`);
for (const L of [64, 512]) {
  const q = { ids: Array.from({ length: L }, (_, i) => 1 + (i % (spec.vocab - 2))), positions: [L - 3, L - 2, L - 1], qtype: 0 };
  await encoder.profile(q);
  const p = await encoder.profile(q);
  const total = Object.values(p).reduce((a, b) => a + b, 0);
  console.log(adapter.info.vendor, 'L', L, 'total', total.toFixed(2), JSON.stringify(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Number(v.toFixed(2))]))));
}
process.exit(0);
