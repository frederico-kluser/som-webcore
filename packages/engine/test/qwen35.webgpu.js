// The Qwen3.5 hybrid decoder on WebGPU (GLiDE-0.8B and 2B) against its f64 CPU reference, on a tiny random
// checkpoint in the GLiDE layout (helpers/tiny-qwen35.js): the linear-attention kernels (convolution,
// L2 norms, the gated delta rule, the gated norm), the full-attention kernels (per-head norms, partial
// rotary, grouped-query bidirectional attention with its output gate), the SwiGLU GEMMs and the BF16
// weights read as stored — in CI, without the 1.5 GB file.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CpuDecoder } from '../src/cpu-qwen35.js';
import { readAllTensors } from '../src/cpu.js';
import { decoderResidency, qwen35Spec } from '../src/qwen35.js';
import { loadWebGpuDecoder } from '../src/webgpu/decoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { uniform } from './helpers/prng.js';
import { memoryRows, TINY_QWEN35, tinyQwen35 } from './helpers/tiny-qwen35.js';
import { chunked } from './helpers/tiny-model.js';

const rand = uniform(17);
const sequence = (/** @type {number} */ L) => ({ ids: Array.from({ length: L }, () => Math.floor(((rand() + 1) / 2) * 300) % 300) });
const SEQUENCES = [sequence(1), sequence(6), sequence(9), sequence(70), sequence(130)];

test('Qwen3.5 decoder on WebGPU agrees with the f64 reference (tiny checkpoint)', { timeout: 600_000 }, async (t) => {
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(ctx.reason);
    t.skip(ctx.reason);
    return;
  }
  const bytes = tinyQwen35();
  const spec = qwen35Spec(TINY_QWEN35);
  const { tensors } = await readAllTensors(chunked(bytes, 4096));
  const cpu = new CpuDecoder(spec, tensors);
  const { decoder } = await loadWebGpuDecoder({ device: ctx.device, spec, source: chunked(bytes, 1000), embeddingRows: memoryRows(bytes), initialTokens: 4 });
  try {
    const out = await decoder.run(SEQUENCES);
    assert.equal(out.length, SEQUENCES.length * spec.H);
    let worst = 0;
    SEQUENCES.forEach((q, k) => {
      const ref = cpu.run(q.ids);
      for (let d = 0; d < spec.H; d += 1) worst = Math.max(worst, Math.abs(out[k * spec.H + d] - ref[d]) / (1 + Math.abs(ref[d])));
    });
    t.diagnostic(`max relative error ${worst.toExponential(2)} over ${SEQUENCES.length} sequences (L = ${SEQUENCES.map((q) => q.ids.length).join(', ')})`);
    assert.ok(worst < 2e-3, `max relative error ${worst}`);
    // Static plan: a second run of the same lengths creates no buffer and no bind group.
    const before = decoder.stats;
    await decoder.run(SEQUENCES.slice(0, 2));
    const after = decoder.stats;
    assert.equal(after.buffersCreated, before.buffersCreated);
    assert.equal(after.bindGroupsCreated, before.bindGroupsCreated);
    // Residency (C-08): what the catalog's memory block says is what the decoder holds, buffer padding aside.
    const { parseHeader } = await import('../src/safetensors.js');
    const n = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(0, true));
    const r = decoderResidency(spec, parseHeader(bytes.subarray(8, 8 + n), n));
    const estimate = r.weights + r.fixed + after.capacity * r.token;
    t.diagnostic(`residency: ${after.liveBytes} B live, ${estimate} B estimated at ${after.capacity} tokens`);
    assert.ok(Math.abs(after.liveBytes - estimate) <= 16 * after.buffersCreated, `${after.liveBytes} vs ${estimate}`);
    // The token limit is enforced with the library's error name.
    await assert.rejects(decoder.run([{ ids: new Array(decoder.maxTokens + 1).fill(1) }]), { name: 'QuotaExceededError' });
  } finally {
    decoder.destroy();
  }
});
