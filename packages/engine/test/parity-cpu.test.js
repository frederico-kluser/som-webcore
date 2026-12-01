// The CPU reference against the oracle (METHODOLOGY §6). With the published FP32 weights: per layer,
// absolute error ≤ 1e-4 on the probes of layers.json, and per answer Δp ≤ 1e-5 with the same top-1
// — the CPU link is in double precision, so what it measures is the oracle's own float32 rounding.
// With the FP16 and the default (8-bit embeddings) artifacts: the G1 budgets, Δp ≤ 1e-3 with the
// top-1 whenever the margin is ≥ 0.01, and Δp ≤ 0.03 with top-1 ≥ 99%.
// JavaScript in double precision is slow, so the suite runs the requests up to 256 tokens (128 for
// the quantized artifacts) and the probed ones up to 512; parity.webgpu.js covers the whole corpus.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CpuEncoder, readAllTensors } from '../src/cpu.js';
import { modernBertSpec } from '../src/modernbert.js';
import { TsEttinCodec, TsEttinHead } from '../src/models/ts-ettin.js';
import { agreement } from './helpers/agreement.js';
import { fixtures, model, needModel, streamFile } from './helpers/model.js';

const BUDGET = {
  f32: { dp: 1e-5, maxTokens: 256, layers: true },
  f16: { dp: 1e-3, maxTokens: 128, layers: false },
  q8f16: { dp: 0.03, maxTokens: 128, layers: false },
};

for (const variant of /** @type {const} */ (['f32', 'f16', 'q8f16'])) test(`the CPU reference (${variant} weights) agrees with the oracle`, { timeout: 900_000 }, async (t) => {
  // SOM_CPU_MAX_TOKENS bounds the run (CI): requests and probes above it are left out.
  const cap = Number(process.env.SOM_CPU_MAX_TOKENS ?? Infinity);
  const budget = { ...BUDGET[variant], maxTokens: Math.min(BUDGET[variant].maxTokens, cap) };
  const m = model(variant);
  if (!needModel(t, m)) return;
  const spec = modernBertSpec(m.config);
  const { header, tensors } = await readAllTensors(streamFile(m.weights, 1 << 20));
  const cpu = new CpuEncoder(spec, header, tensors);
  const head = new TsEttinHead(tensors, spec.H);
  const codec = new TsEttinCodec(m.config, { encode: () => ({ ids: [] }), token_to_id: () => m.config.dinah.opt_token_id });
  const { corpus, reference, layers } = fixtures();
  const refs = new Map(reference.requests.map((/** @type {any} */ r) => [r.id, r]));
  const probed = new Map(layers.requests.map((/** @type {any} */ r) => [r.id, r]));

  const results = [];
  let maxLayer = 0;
  let worstLayer = '';
  const started = performance.now();
  for (const request of corpus.requests) {
    const probe = budget.layers && request.tokens <= Math.min(512, cap) ? probed.get(request.id) : undefined;
    if (request.tokens > budget.maxTokens && !probe) continue;
    const ref = refs.get(request.id);
    const compiled = codec.compile({ ...request.question, prompt: '' }); // ids come from the oracle; only the layout is used
    /** @type {Map<string, any>} */
    const stages = new Map(probe ? probe.stages.map((/** @type {any} */ s) => [s.stage, s]) : []);
    const rows = cpu.run([{ ids: ref.ids, positions: ref.positions }], {
      onStage(name, x, L) {
        const s = stages.get(name);
        if (!s) return;
        const H = spec.H;
        const check = (/** @type {number} */ row, /** @type {number[]} */ want) => {
          for (let d = 0; d < want.length; d += 1) {
            const e = Math.abs(x[row * H + d] - want[d]);
            if (e > maxLayer) {
              maxLayer = e;
              worstLayer = `${request.id} ${name}`;
            }
          }
        };
        check(0, s.cls);
        ref.positions.forEach((/** @type {number} */ p, /** @type {number} */ k) => check(p, s.opt[k]));
        let sum = 0;
        for (let i = 0; i < L * H; i += 1) sum += x[i];
        assert.ok(Math.abs(sum / (L * H) - s.mean) < 1e-4, `${request.id} ${name}: mean`);
      },
    });
    const logits = head.logits(rows, 0, ref.positions.length, compiled.qtype);
    results.push({ request, ref, compiled, p: codec.probabilities(compiled, logits) });
  }
  const a = agreement(results);
  t.diagnostic(`${a.n} requests in ${((performance.now() - started) / 1000).toFixed(1)} s: max Δp ${a.maxDp.toExponential(2)} (${a.worst}), top-1 ${(a.top1 * 100).toFixed(2)}%, ` +
    `max per-layer error ${maxLayer.toExponential(2)} (${worstLayer})`);
  assert.ok(maxLayer <= 1e-4, `per-layer error ${maxLayer} (${worstLayer})`);
  assert.ok(a.maxDp <= budget.dp, `max Δp ${a.maxDp} (${a.worst})`);
  if (variant === 'q8f16') assert.ok(a.top1 >= 0.99, `top-1 ${a.top1}`);
  else assert.equal(a.top1Clear, a.clear, 'top-1 whenever the reference margin is ≥ 0.01');
});
