// Laya's decision head on the GPU against its f64 CPU reference, on a tiny random checkpoint laid out
// like the real file (helpers/tiny-laya.js): the type embedding, two pre-norm layers with biases and
// ReLU, the scorer with GELU and its 2-byte bias, F16 norms widened while loading and tensors staged
// off the 4-byte grid — in CI, without the 842 MB file. Also: several sequences in one run (their
// logits land at their own rows) and the layer matrices split over several buffers.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CpuEncoder, decodeTensor, readAllTensors } from '../src/cpu.js';
import { modernBertSpec } from '../src/modernbert.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { uniform } from './helpers/prng.js';
import { layaHeadCpu, TINY_LAYA_FF, tinyLaya } from './helpers/tiny-laya.js';
import { chunked, TINY_CONFIG } from './helpers/tiny-model.js';

const rand = uniform(5);
/** @param {number} L @param {number[]} positions @param {number} qtype */
// uniform() is in [-1, 1): token ids from 4 to vocab − 1.
const sequence = (L, positions, qtype) => ({ ids: Array.from({ length: L }, () => 4 + Math.floor(((rand() + 1) / 2) * (TINY_CONFIG.vocab_size - 4))), positions, qtype });
const SEQUENCES = [sequence(5, [1, 3], 2), sequence(37, [2, 9, 15, 30], 0), sequence(70, [4, 20, 41, 52, 66], 1)];

test('Laya head on WebGPU agrees with the f64 reference (tiny checkpoint)', { timeout: 300_000 }, async (t) => {
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(ctx.reason);
    t.skip(ctx.reason);
    return;
  }
  const bytes = tinyLaya();
  const spec = modernBertSpec(TINY_CONFIG);
  const { header, tensors } = await readAllTensors(chunked(bytes, 4096));
  const cpu = new CpuEncoder(spec, header, tensors);
  /** @type {Map<string, Float64Array>} */
  const decoded = new Map();
  const w = (/** @type {string} */ name) => {
    let v = decoded.get(name);
    if (!v) {
      const tensor = /** @type {{ dtype: string, bytes: Uint8Array }} */ (tensors.get(name));
      v = decodeTensor(tensor.dtype, tensor.bytes);
      decoded.set(name, v);
    }
    return v;
  };
  const expected = SEQUENCES.map((s) => {
    /** @type {Float64Array | null} */
    let x = null;
    cpu.run([s], {
      onStage: (name, v, L) => {
        if (name === `layers.${spec.layers - 1}`) x = v.slice(0, L * spec.H);
      },
    });
    return layaHeadCpu(w, /** @type {Float64Array} */ (/** @type {unknown} */ (x)), { L: s.ids.length, H: spec.H, FF: TINY_LAYA_FF, eps: spec.eps, positions: s.positions, qtype: s.qtype, finalNorm: w('encoder.final_norm.weight') });
  });

  for (const maxChunk of [undefined, 128 * 1024]) {
    const { encoder, extra } = await loadWebGpuEncoder({ device: ctx.device, spec, source: chunked(bytes, 1001), head: 'laya', maxChunk, initialTokens: 16 });
    assert.deepEqual([...extra.keys()].sort(), ['act_head.0.bias', 'act_head.0.weight', 'act_head.2.bias', 'act_head.2.weight', 'temperature'], 'only the act head and the temperature stay on the host');
    if (maxChunk) assert.ok(encoder.layout.chunks.length > 1, 'the layer matrices span several buffers');
    const single = [];
    for (const s of SEQUENCES) single.push(Array.from(await encoder.run([s])));
    const together = Array.from(await encoder.run(SEQUENCES));
    assert.deepEqual(together, single.flat(), 'several sequences in one run give each its own logits');
    let max = 0;
    single.forEach((got, i) => {
      assert.equal(got.length, SEQUENCES[i].positions.length);
      got.forEach((v, k) => {
        max = Math.max(max, Math.abs(v - expected[i][k]));
      });
    });
    t.diagnostic(`matrix buffers: ${encoder.layout.chunks.length}; max |Δ logit| ${max.toExponential(2)}`);
    assert.ok(max < 1e-3, `max |Δ logit| ${max}`);
    // The type embedding matters: the same tokens with another question type give other logits.
    const other = Array.from(await encoder.run([{ ...SEQUENCES[0], qtype: 0 }]));
    assert.notDeepEqual(other, single[0]);
    encoder.destroy();
    assert.equal(encoder.stats.liveBytes, 0);
  }
});
