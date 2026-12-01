// Laya (multilingual) on the WebGPU engine against its oracle (tools/reference/laya.py), the whole path:
// Tokenizers.js → Chrome's framing → the ModernBERT encoder → the decision head on the GPU → calibrated
// probabilities. The weights are the pinned F16 file as published (644 MB), streamed from the model
// cache; the head's F16 norms and biases are widened to F32 while loading.
// Tolerances: the G1 measures of the FP16 artifacts (METHODOLOGY §6) — Δp ≤ 1e-3, top-1 identical
// whenever the reference margin is ≥ 0.01, expected score within 0.01, confidence within 1e-3.
// SOM_WEBGPU_POWER=high-performance runs it on the discrete GPU where there are two. The CI does not
// download the 644 MB (it runs the synthetic Laya instead): without the file this test always skips,
// never fails.
// SOM_LAYA_VARIANT=q8 runs the 8-bit artifact instead (tools/convert/convert.py --model <id> --variant
// q8: the embeddings and the encoder's matrices in 8 bits, block manifest checked while loading), with
// the tolerance of an 8-bit variant (METHODOLOGY §6): Δp ≤ 0.03 and top-1 ≥ 99% over the corpus.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';

import { LayaCodec } from '../src/models/laya.js';
import { modernBertSpec } from '../src/modernbert.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { agreement } from './helpers/agreement.js';
import { corpus, fixtures, needRealModel, realLaya, streamFile } from './helpers/model.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';

const LIMITS = { dp: 1e-3, score: 0.01, confidence: 1e-3 };
const VARIANT = process.env.SOM_LAYA_VARIANT ?? 'original';
const Q8_LIMITS = { dp: 0.03, top1: 0.99 };

for (const id of ['laya-multilingual']) test(`Laya (${id}, ${VARIANT}) on WebGPU agrees with the oracle`, { timeout: 3_600_000 }, async (t) => {
  const m = realLaya(/** @type {'original' | 'q8'} */ (VARIANT), id);
  if (!needRealModel(t, m)) return;
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(ctx.reason);
    t.skip(ctx.reason);
    return;
  }
  t.diagnostic(`adapter: ${ctx.description}`);
  const spec = modernBertSpec(m.config);
  let started = performance.now();
  const { encoder, extra } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(m.weights, 1 << 20), head: 'laya', ...(m.manifest ? { manifest: m.manifest } : {}) });
  t.diagnostic(`load: ${(performance.now() - started).toFixed(0)} ms, ${encoder.stats.uploadWrites} writes, ${encoder.stats.weightBytes} B of weights on the GPU, ${encoder.maxTokens} tokens at most per sequence; left on the host: ${[...extra.keys()].join(', ')}`);
  const codec = new LayaCodec(m.agent, new Tokenizer(m.tokenizerJson, m.tokenizerConfig), { maxSeqLen: m.entry.architecture.maxTokens, maxTokens: encoder.maxTokens });
  const { reference } = fixtures(id);
  const { requests: all } = corpus();
  const byId = new Map(all.map((/** @type {any} */ r) => [r.id, r]));

  const results = [];
  /** @type {{ tokens: number, ms: number }[]} */
  const times = [];
  const maxTokens = Number(process.env.SOM_PARITY_MAX_TOKENS ?? Infinity);
  for (const ref of reference.requests) {
    const request = byId.get(ref.id);
    if (ref.ids.length > maxTokens) continue;
    const compiled = codec.compile(request.question);
    const seq = codec.encode(compiled, codec.ids(request.input));
    assert.deepEqual(seq.ids, ref.ids, `${ref.id}: token ids differ from the oracle`);
    assert.deepEqual(seq.positions, ref.positions, `${ref.id}: [MASK] positions`);
    assert.equal(seq.qtype, ref.qtype, `${ref.id}: question type`);
    started = performance.now();
    const logits = await encoder.run([seq]);
    times.push({ tokens: seq.ids.length, ms: performance.now() - started });
    results.push({ request, ref, compiled, p: codec.probabilities(compiled, logits) });
  }
  const a = agreement(results);
  const sorted = times.map((x) => x.ms).sort((x, y) => x - y);
  const pct = (/** @type {number} */ q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  t.diagnostic(`${a.n} requests: max Δp ${a.maxDp.toExponential(2)} (${a.worst}), top-1 ${(a.top1 * 100).toFixed(2)}%, ` +
    `top-1 with margin ≥ 0.01 ${a.top1Clear}/${a.clear}, max Δ expectedScore ${a.maxScore.toExponential(2)}, max Δ confidence ${a.maxConfidence.toExponential(2)}`);
  t.diagnostic(`time per question (one sequence, read back included): p50 ${pct(0.5).toFixed(1)} ms, p95 ${pct(0.95).toFixed(1)} ms, max ${sorted[sorted.length - 1].toFixed(1)} ms`);
  if (process.env.SOM_RESULTS) {
    writeFileSync(`${process.env.SOM_RESULTS}-${id}.json`, JSON.stringify({
      kind: 'engine-parity', engine: '@som-web/engine (WebGPU, Dawn in Node)', adapter: ctx.description, model: id, variant: VARIANT,
      weightsSha256: m.manifest?.sha256 ?? m.entry.files[`${m.folder}model.safetensors`].sha256, weightBytesOnGpu: encoder.stats.weightBytes, maxTokens: encoder.maxTokens, summary: a,
      requests: results.map((r, i) => ({ id: r.ref.id, tokens: r.ref.ids.length, ms: times[i].ms, p: Array.from(r.p), ref: r.ref.probabilities, margin: r.ref.margin })),
    }, null, 1) + '\n');
  }
  if (VARIANT === 'q8') {
    assert.ok(a.maxDp <= Q8_LIMITS.dp, `max Δp ${a.maxDp} > ${Q8_LIMITS.dp} (${a.worst})`);
    assert.ok(a.top1 >= Q8_LIMITS.top1, `top-1 ${a.top1} < ${Q8_LIMITS.top1}`);
  } else {
    assert.ok(a.maxDp <= LIMITS.dp, `max Δp ${a.maxDp} > ${LIMITS.dp} (${a.worst})`);
    assert.equal(a.top1Clear, a.clear, 'top-1 must match whenever the reference margin is ≥ 0.01');
    assert.ok(a.maxScore <= LIMITS.score, `expectedScore ${a.maxScore}`);
    assert.ok(a.maxConfidence <= LIMITS.confidence, `confidence ${a.maxConfidence}`);
  }
  encoder.destroy();
  assert.equal(encoder.stats.liveBytes, 0);
});
