#!/usr/bin/env node
// GPU time per kernel of one encoder pass, at 64 and 512 tokens (timestamp queries; diagnostics for B-03).
//   SOM_WEBGPU_POWER=low-power|high-performance node packages/engine/scripts/profile.mjs

import { createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { create, globals } from 'webgpu';
import { loadWebGpuEncoder, modernBertSpec } from '../src/index.js';
const cache = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));
const repo = 'typestrict/TS-Ettin-17M', rev = '026af312e41d24a1126f8d927bb6314fc2d5f592';
Object.assign(globalThis, globals);
const gpu = create([]);
const adapter = await gpu.requestAdapter({ powerPreference: /** @type {GPUPowerPreference} */ (process.env.SOM_WEBGPU_POWER ?? 'low-power') });
const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
const spec = modernBertSpec(JSON.parse(readFileSync(join(cache, repo, rev, 'config.json'), 'utf8')));
const { encoder } = await loadWebGpuEncoder({ device, spec, source: createReadStream(join(cache, 'derived', repo, rev, 'som', 'q8f16.safetensors')) });
for (const L of [64, 512]) {
  const q = { ids: Array.from({ length: L }, (_, i) => 1000 + i), positions: [L - 3, L - 2, L - 1] };
  await encoder.profile(q);
  const p = await encoder.profile(q);
  const total = Object.values(p).reduce((a, b) => a + b, 0);
  console.log(adapter.info.vendor, 'L', L, 'total', total.toFixed(2), JSON.stringify(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Number(v.toFixed(2))]))));
}
process.exit(0);
