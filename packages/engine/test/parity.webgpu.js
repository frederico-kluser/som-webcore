// TS-Ettin-17M on the WebGPU engine against the oracle (P-04 fixtures), the whole path:
// Tokenizers.js → the sequence → the encoder → the decision head → calibrated probabilities.
// Tolerances (METHODOLOGY §6; ROADMAP §6.4, G1): FP32 and FP16 weights Δp ≤ 1e-3, top-1 identical
// whenever the reference margin is ≥ 0.01, expected score within 0.01, confidence within 1e-3;
// the default artifact (8-bit embeddings) Δp ≤ 0.03 and top-1 ≥ 99%.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';

import { modernBertSpec } from '../src/modernbert.js';
import { TsEttinCodec, TsEttinHead } from '../src/models/ts-ettin.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { fixtures, model, needModel, streamFile } from './helpers/model.js';
import { agreement } from './helpers/agreement.js';

const LIMITS = {
  f32: { dp: 1e-3, top1: 1, score: 0.01, confidence: 1e-3 },
  f16: { dp: 1e-3, top1: 1, score: 0.01, confidence: 1e-3 },
  q8f16: { dp: 0.03, top1: 0.99, score: null, confidence: null },
};

for (const variant of /** @type {const} */ (['f32', 'f16', 'q8f16'])) {
  test(`TS-Ettin-17M (${variant}) on WebGPU agrees with the oracle`, { timeout: 600_000 }, async (t) => {
    const m = model(variant);
    if (!needModel(t, m)) return;
    const ctx = await requestDawnDevice();
    if ('reason' in ctx) {
      if (webgpuRequired) assert.fail(ctx.reason);
      t.skip(ctx.reason);
      return;
    }
    t.diagnostic(`adapter: ${ctx.description}`);
    const spec = modernBertSpec(m.config);
    const started = performance.now();
    const { encoder, extra } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(m.weights) });
    t.diagnostic(`load: ${(performance.now() - started).toFixed(0)} ms, ${encoder.stats.uploadWrites} writes, weights ${encoder.stats.weightBytes} B on the GPU`);
    const codec = new TsEttinCodec(m.config, new Tokenizer(m.tokenizerJson, m.tokenizerConfig));
    const head = new TsEttinHead(extra, spec.H);
    const { corpus, reference } = fixtures();
    const refs = new Map(reference.requests.map((/** @type {any} */ r) => [r.id, r]));

    const results = [];
    // SOM_PARITY_MAX_TOKENS bounds the run where the adapter is slow (the CI's software adapter).
    const maxTokens = Number(process.env.SOM_PARITY_MAX_TOKENS ?? Infinity);
    for (const request of corpus.requests) {
      if (request.tokens > maxTokens) continue;
      const compiled = codec.compile(request.question);
      const seq = codec.encode(compiled, codec.ids(request.input));
      const ref = refs.get(request.id);
      assert.deepEqual(seq.ids, ref.ids, `${request.id}: token ids differ from the oracle`);
      assert.deepEqual(seq.positions, ref.positions, `${request.id}: [OPT] positions`);
      const rows = await encoder.run([seq]);
      const logits = head.logits(rows, 0, seq.positions.length, compiled.qtype);
      results.push({ request, ref, compiled, p: codec.probabilities(compiled, logits) });
    }
    const a = agreement(results);
    t.diagnostic(`${a.n} requests: max Δp ${a.maxDp.toExponential(2)} (${a.worst}), top-1 ${(a.top1 * 100).toFixed(2)}%, ` +
      `top-1 with margin ≥ 0.01 ${a.top1Clear}/${a.clear}, max Δ expectedScore ${a.maxScore.toExponential(2)}, max Δ confidence ${a.maxConfidence.toExponential(2)}`);
    // SOM_RESULTS=<file prefix>: the raw per-request numbers, for the report (bench/results/).
    if (process.env.SOM_RESULTS) {
      writeFileSync(`${process.env.SOM_RESULTS}-${variant}.json`, JSON.stringify({
        kind: 'engine-parity', engine: '@som-web/engine (WebGPU, Dawn in Node)', adapter: ctx.description, variant,
        weightsSha256: m.manifest?.sha256 ?? null, weightBytesOnGpu: encoder.stats.weightBytes, summary: a,
        requests: results.map((r) => ({ id: r.request.id, tokens: r.request.tokens, p: Array.from(r.p), ref: r.ref.probabilities, margin: r.ref.margin })),
      }, null, 1) + '\n');
    }
    const lim = LIMITS[variant];
    assert.ok(a.maxDp <= lim.dp, `max Δp ${a.maxDp} > ${lim.dp} (${a.worst})`);
    if (lim.top1 === 1) assert.equal(a.top1Clear, a.clear, 'top-1 must match whenever the reference margin is ≥ 0.01');
    else assert.ok(a.top1 >= lim.top1, `top-1 ${a.top1}`);
    if (lim.score !== null) assert.ok(a.maxScore <= lim.score, `expectedScore ${a.maxScore}`);
    if (lim.confidence !== null) assert.ok(a.maxConfidence <= lim.confidence, `confidence ${a.maxConfidence}`);
    encoder.destroy();
    assert.equal(encoder.stats.liveBytes, 0);
  });
}
