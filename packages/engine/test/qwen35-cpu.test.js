// The f64 CPU reference of the Qwen3.5 decoder (GLiDE-0.8B and 2B) against PyTorch: transformers'
// Qwen3_5TextModel, run as GLiDE runs it (bidirectional full attention), on the tiny random checkpoint of
// the decoder tests — tests/fixtures/qwen35-tiny/reference.json, made by tools/reference/qwen35_tiny.py.
// With the WebGPU test (qwen35.webgpu.js), this closes the chain PyTorch → CPU reference → WGSL without
// PyTorch in CI. Also the weight plan: names, shapes, the vision tower skipped, an unknown tensor refused.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { CpuDecoder } from '../src/cpu-qwen35.js';
import { readAllTensors } from '../src/cpu.js';
import { planDecoderWeights, qwen35Spec } from '../src/qwen35.js';
import { parseHeader } from '../src/safetensors.js';
import { TINY_QWEN35, tinyQwen35 } from './helpers/tiny-qwen35.js';
import { chunked } from './helpers/tiny-model.js';

const fixture = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qwen35-tiny/reference.json', import.meta.url), 'utf8'));

test('the tiny checkpoint is the one the PyTorch fixture was made from', () => {
  assert.equal(createHash('sha256').update(tinyQwen35()).digest('hex'), fixture.weightsSha256);
});

test('the CPU reference agrees with PyTorch Qwen3_5TextModel (first and last token, 4 sequences)', async () => {
  const spec = qwen35Spec(TINY_QWEN35);
  const { tensors } = await readAllTensors(chunked(tinyQwen35(), 4096));
  const cpu = new CpuDecoder(spec, tensors);
  let worst = 0;
  for (const seq of fixture.sequences) {
    const all = cpu.run(seq.ids, { all: true });
    const L = seq.ids.length;
    for (let d = 0; d < spec.H; d += 1) {
      worst = Math.max(worst, Math.abs(all[d] - seq.first[d]) / (1 + Math.abs(seq.first[d])));
      worst = Math.max(worst, Math.abs(all[(L - 1) * spec.H + d] - seq.last[d]) / (1 + Math.abs(seq.last[d])));
    }
  }
  assert.ok(worst < 1e-4, `max relative error ${worst}`);
});

test('the decoder weight plan: every layer tensor placed, the vision tower skipped, strangers refused', () => {
  const bytes = tinyQwen35();
  const spec = qwen35Spec(TINY_QWEN35);
  const n = Number(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(0, true));
  const header = parseHeader(bytes.subarray(8, 8 + n), n);
  const plan = planDecoderWeights(spec, header);
  assert.equal(plan.prefix, 'model.language_model.');
  assert.equal(plan.matDtype, 'bf16');
  assert.deepEqual(plan.skipped.map((t) => t.name), ['model.visual.patch_embed.proj.weight']);
  for (const m of plan.matrices.values()) assert.equal(m.offset % 256, 0);
  for (const v of plan.vectors.values()) assert.equal(v.offset % 256, 0);
  // A language-model tensor the engine does not know is refused, not ignored.
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n)));
  const end = Math.max(...Object.values(json).filter((t) => t.data_offsets).map((t) => t.data_offsets[1]));
  json['model.language_model.layers.0.extra.weight'] = { dtype: 'BF16', shape: [2], data_offsets: [end, end + 4] };
  const text = new TextEncoder().encode(JSON.stringify(json));
  assert.throws(() => planDecoderWeights(spec, parseHeader(text, text.length)), /would not use/);
});
