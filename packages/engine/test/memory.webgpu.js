// Memory of the engine with the synthetic Laya (activity R-01), in Node with Dawn, where
// process.memoryUsage() sees both the V8 heap and every ArrayBuffer (the part performance.memory hides
// in a browser):
//   K-03: the peak of host memory while the weights stream to the GPU ≤ 2 blocks + 16 MiB (24 MiB),
//         and 10 loads in a row return to the starting point, with zero GPU bytes after each destroy();
//   K-04: 1,000 decisions after warm-up keep the heap within ±1 MiB, the GPU bytes constant and
//         create no GPUBuffer nor bind group.
// The model is the generator's F16 file (tools/synthetic/generate.py), the CI's model; its blocks are
// checked by the manifest on every load. SOM_MEMORY_DECISIONS lowers the 1,000 where the adapter is
// slow (the CI's software adapter).

import assert from 'node:assert/strict';
import { createReadStream, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { Tokenizer } from '@huggingface/tokenizers';

import { createLayaModel, LayaCodec } from '../src/models/laya.js';
import { modernBertSpec } from '../src/modernbert.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { needModel, synthetic, syntheticFixtures } from './helpers/model.js';

setFlagsFromString('--expose-gc');
const gc = /** @type {() => void} */ (runInNewContext('gc'));
const MiB = 1024 * 1024;
const host = () => {
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
};
/** Settled host memory: after two full collections. */
const settled = () => {
  gc();
  gc();
  return host();
};

/**
 * The weights file read into the loader's own block (FileHandle.read: what a BYOB reader does in a
 * browser), sampling host memory at every read.
 * @param {import('node:fs/promises').FileHandle} handle
 * @param {{ peak: number }} probe
 */
function sampled(handle, probe) {
  let position = 0;
  return {
    /** @param {Uint8Array} view */
    async read(view) {
      probe.peak = Math.max(probe.peak, host());
      const { bytesRead } = await handle.read(view, 0, view.length, position);
      position += bytesRead;
      return bytesRead;
    },
  };
}

test('K-03 and K-04: memory of the engine with the synthetic Laya', { timeout: 900_000 }, async (t) => {
  const m = /** @type {any} */ (synthetic());
  if (!needModel(t, m)) return;
  const fx = /** @type {any} */ (syntheticFixtures());
  if (!needModel(t, fx)) return;
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(ctx.reason);
    t.skip(ctx.reason);
    return;
  }
  const spec = modernBertSpec(m.config);
  const report = { kind: 'engine-memory', adapter: ctx.description, model: 'laya-synthetic', variant: 'f16', node: process.version, loads: /** @type {any[]} */ ([]), decisions: /** @type {any} */ (null) };

  // One warm-up load: the first compilation of the kernels, the first block hashed by WebCrypto and
  // V8's own caches grow the heap once, and that is not a leak of the engine. K-03 then measures the
  // ten loads after it.
  const warmup = await open(m.weights);
  const { encoder: warmEncoder } = await loadWebGpuEncoder({ device: ctx.device, spec, source: sampled(warmup, { peak: 0 }), manifest: m.manifestJson });
  await warmup.close();
  warmEncoder.destroy();

  // K-03: ten loads in a row, each with its peak above the settled baseline, then destroy().
  const start = settled();
  for (let i = 0; i < 10; i += 1) {
    const base = settled();
    const probe = { peak: base };
    const began = performance.now();
    const handle = await open(m.weights);
    const { encoder } = await loadWebGpuEncoder({ device: ctx.device, spec, source: sampled(handle, probe), manifest: m.manifestJson });
    await handle.close();
    const ms = performance.now() - began;
    const gpu = encoder.stats.liveBytes;
    encoder.destroy();
    const after = settled();
    report.loads.push({ load: i + 1, ms: Math.round(ms), peakAboveBaseMiB: (probe.peak - base) / MiB, gpuBytes: gpu, gpuBytesAfterDestroy: encoder.stats.liveBytes, settledDeltaMiB: (after - start) / MiB });
  }
  const peak = Math.max(...report.loads.map((l) => l.peakAboveBaseMiB));
  t.diagnostic(`10 loads: peak host memory above baseline ${peak.toFixed(2)} MiB (budget 24); settled delta after the 10th ${report.loads[9].settledDeltaMiB.toFixed(2)} MiB; load ${report.loads.map((l) => l.ms).join('/')} ms`);
  assert.ok(peak <= 24, `peak ${peak} MiB during the load`);
  assert.ok(report.loads.every((l) => l.gpuBytesAfterDestroy === 0), 'zero GPU bytes after every destroy()');
  assert.ok(Math.abs(report.loads[9].settledDeltaMiB) <= 1, `host memory after 10 loads moved ${report.loads[9].settledDeltaMiB} MiB`);

  // K-04: decisions through the real path (tokenizer, encoder, head) on the corpus, cycling.
  const { encoder } = await loadWebGpuEncoder({ device: ctx.device, spec, source: createReadStream(m.weights), manifest: m.manifestJson, head: 'laya' });
  const codec = new LayaCodec(m.agentConfig, new Tokenizer(m.tokenizerJson, m.tokenizerConfig), { maxSeqLen: spec.maxTokens, maxTokens: encoder.maxTokens });
  const mdl = createLayaModel({ codec, encoder });
  const refs = new Map(fx.reference.requests.map((/** @type {any} */ r) => [r.id, r]));
  const maxTokens = Math.min(512, Number(process.env.SOM_PARITY_MAX_TOKENS ?? Infinity));
  const requests = fx.corpus.requests.filter((/** @type {any} */ r) => r.apiValid && (refs.get(r.id)?.ids.length ?? Infinity) <= maxTokens);
  const compiled = requests.map((/** @type {any} */ r) => mdl.compile(r.question));
  // Warm-up: every request once, so the arena reaches its size and the code its steady state.
  for (let i = 0; i < requests.length; i += 1) await mdl.score([compiled[i]], requests[i].input);
  const n = Number(process.env.SOM_MEMORY_DECISIONS ?? 1000);
  const warm = { ...encoder.stats };
  const heap0 = settled();
  const samples = [];
  for (let i = 0; i < n; i += 1) {
    const k = i % requests.length;
    await mdl.score([compiled[k]], requests[k].input);
    if ((i + 1) % 100 === 0) samples.push({ decisions: i + 1, settledMiB: (settled() - heap0) / MiB, gpuBytes: encoder.stats.liveBytes });
  }
  const end = encoder.stats;
  report.decisions = { n, warm, end, samples };
  const drift = Math.max(...samples.map((s) => Math.abs(s.settledMiB)));
  t.diagnostic(`${n} decisions: settled host memory within ${drift.toFixed(3)} MiB; GPU ${end.liveBytes} B; buffers ${warm.buffersCreated}→${end.buffersCreated}, bind groups ${warm.bindGroupsCreated}→${end.bindGroupsCreated}`);
  assert.ok(drift <= 1, `host memory drifted ${drift} MiB`);
  assert.equal(end.buffersCreated, warm.buffersCreated, 'no GPUBuffer per decision');
  assert.equal(end.bindGroupsCreated, warm.bindGroupsCreated, 'no bind group per decision');
  assert.ok(samples.every((s) => s.gpuBytes === warm.liveBytes), 'GPU bytes constant');
  mdl.unload();
  assert.equal(encoder.stats.liveBytes, 0, 'zero GPU bytes after unload');
  if (process.env.SOM_RESULTS) writeFileSync(`${process.env.SOM_RESULTS}.json`, JSON.stringify(report, null, 1) + '\n');
});
