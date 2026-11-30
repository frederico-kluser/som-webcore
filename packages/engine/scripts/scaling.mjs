#!/usr/bin/env node
// Latency of one encoder pass against the sequence length, on Dawn (Node): the scaling that shows
// which kernel dominates. Prints JSON: { adapter, rows: [{ L, ms }] } (median of `reps` runs).
//
//   SOM_WEBGPU_POWER=low-power node packages/engine/scripts/scaling.mjs [variant=q8f16] [reps=7]

import { createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { create, globals } from 'webgpu';

import { loadWebGpuEncoder, modernBertSpec } from '../src/index.js';

const variant = process.argv[2] ?? 'q8f16';
const reps = Number(process.argv[3] ?? 7);
const cache = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));
const repo = 'typestrict/TS-Ettin-17M';
const rev = '026af312e41d24a1126f8d927bb6314fc2d5f592';
const config = JSON.parse(readFileSync(join(cache, repo, rev, 'config.json'), 'utf8'));
Object.assign(globalThis, globals);
const gpu = create([]);
const power = process.env.SOM_WEBGPU_POWER;
const adapter = await gpu.requestAdapter(power ? { powerPreference: /** @type {GPUPowerPreference} */ (power) } : undefined);
if (!adapter) throw new Error('no adapter');
const device = await adapter.requestDevice();
const spec = modernBertSpec(config);
const { encoder } = await loadWebGpuEncoder({ device, spec, source: createReadStream(join(cache, 'derived', repo, rev, 'som', `${variant}.safetensors`)) });
const rows = [];
for (const L of [32, 64, 128, 256, 384, 512, 768, 1024]) {
  const ids = Array.from({ length: L }, (_, i) => 1000 + (i % 5000));
  const seq = { ids, positions: [L - 3, L - 2, L - 1] };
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
console.log(JSON.stringify({ adapter: `${adapter.info.vendor} ${adapter.info.architecture}`, variant, rows }));
process.exit(0);
