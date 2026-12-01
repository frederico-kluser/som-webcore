// The synthetic Laya (activity R-01, ADR 0015) on the WebGPU engine against the oracle: Tokenizers.js
// → Chrome's framing (LayaCodec) → the ModernBERT encoder → Laya's decision head on the GPU →
// calibrated probabilities. One artifact: the generator's F16 file in the project's v1 format, every
// 4 MiB block checked by its manifest while loading.
// Tolerances (METHODOLOGY §6): with FP16 weights Δp ≤ 1e-3 and top-1 identical whenever the reference
// margin is ≥ 0.01. SOM_PARITY_MAX_TOKENS bounds the run where the adapter is slow (the CI's software
// adapter); SOM_RESULTS=<file prefix> writes the raw per-request numbers, for the report.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';

import { LayaCodec } from '../src/models/laya.js';
import { modernBertSpec } from '../src/modernbert.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { needModel, streamFile, synthetic, syntheticFixtures } from './helpers/model.js';
import { agreement } from './helpers/agreement.js';

const LIMITS = { dp: 1e-3 };

test('the synthetic Laya on WebGPU agrees with the oracle', { timeout: 600_000 }, async (t) => {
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
  t.diagnostic(`adapter: ${ctx.description}`);
  const spec = modernBertSpec(m.config);
  const started = performance.now();
  const { encoder } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(m.weights), manifest: m.manifestJson, head: 'laya' });
  t.diagnostic(`load: ${(performance.now() - started).toFixed(0)} ms, ${encoder.stats.uploadWrites} writes, weights ${encoder.stats.weightBytes} B on the GPU, ${encoder.maxTokens} tokens at most per sequence`);
  const codec = new LayaCodec(m.agentConfig, new Tokenizer(m.tokenizerJson, m.tokenizerConfig), { maxSeqLen: spec.maxTokens, maxTokens: encoder.maxTokens });
  const requests = new Map(fx.corpus.requests.map((/** @type {any} */ r) => [r.id, r]));

  const results = [];
  const maxTokens = Number(process.env.SOM_PARITY_MAX_TOKENS ?? Infinity);
  for (const ref of fx.reference.requests) {
    if (ref.ids.length > maxTokens) continue;
    const request = requests.get(ref.id);
    assert.ok(request, `${ref.id}: no corpus request`);
    const compiled = codec.compile(request.question);
    const seq = codec.encode(compiled, codec.ids(request.input));
    assert.deepEqual(seq.ids, ref.ids, `${ref.id}: token ids differ from the oracle`);
    assert.deepEqual(seq.positions, ref.positions, `${ref.id}: [MASK] positions`);
    assert.equal(seq.qtype, ref.qtype, `${ref.id}: question type`);
    const logits = await encoder.run([seq]);
    results.push({ request, ref, compiled, p: codec.probabilities(compiled, logits) });
  }
  assert.ok(results.length > 0, 'no request fitted SOM_PARITY_MAX_TOKENS');
  const a = agreement(results);
  t.diagnostic(`${a.n} requests: max Δp ${a.maxDp.toExponential(2)} (${a.worst}), top-1 ${(a.top1 * 100).toFixed(2)}%, ` +
    `top-1 with margin ≥ 0.01 ${a.top1Clear}/${a.clear}, max Δ expectedScore ${a.maxScore.toExponential(2)}, max Δ confidence ${a.maxConfidence.toExponential(2)}`);
  // SOM_RESULTS=<file prefix>: the raw per-request numbers, for the report (bench/results/).
  if (process.env.SOM_RESULTS) {
    writeFileSync(`${process.env.SOM_RESULTS}-laya-synthetic.json`, JSON.stringify({
      kind: 'engine-parity', engine: '@som-web/engine (WebGPU, Dawn in Node)', adapter: ctx.description, model: 'laya-synthetic', variant: 'f16',
      weightsSha256: m.pin.files['model.safetensors'].sha256, weightBytesOnGpu: encoder.stats.weightBytes, summary: a,
      requests: results.map((r) => ({ id: r.request.id, tokens: r.ref.ids.length, p: Array.from(r.p), ref: r.ref.probabilities, margin: r.ref.margin })),
    }, null, 1) + '\n');
  }
  assert.ok(a.maxDp <= LIMITS.dp, `max Δp ${a.maxDp} > ${LIMITS.dp} (${a.worst})`);
  assert.equal(a.top1Clear, a.clear, 'top-1 must match whenever the reference margin is ≥ 0.01');
  encoder.destroy();
  assert.equal(encoder.stats.liveBytes, 0);
});
