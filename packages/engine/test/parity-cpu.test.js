// The CPU reference against the synthetic Laya oracle (METHODOLOGY §6). With the same F16 weights the
// oracle reads: per-layer probes ≤ 1e-4 on the stages of layers.json (the encoder layers and the final
// norm, which CpuEncoder exposes through onStage) and per answer Δp ≤ 1e-3 with the same top-1 — the
// CPU link is in double precision, so what it measures is the oracle's own float32 rounding. The Laya
// head (layers.json also probes type_emb and its two layers) is covered by the final answer through
// the f64 head of helpers/tiny-laya.js.
// JavaScript in double precision is slow, so SOM_CPU_MAX_TOKENS bounds the run (CI); the eight probed
// requests always run, and parity.webgpu.js covers the whole corpus.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';

import { CpuEncoder, decodeTensor, readAllTensors } from '../src/cpu.js';
import { LayaCodec } from '../src/models/laya.js';
import { modernBertSpec } from '../src/modernbert.js';
import { agreement } from './helpers/agreement.js';
import { layaHeadCpu } from './helpers/tiny-laya.js';
import { needModel, streamFile, synthetic, syntheticFixtures } from './helpers/model.js';

const BUDGET = { dp: 1e-3, probe: 1e-4 };

test('the CPU reference (f64) agrees with the synthetic Laya oracle', { timeout: 900_000 }, async (t) => {
  const m = /** @type {any} */ (synthetic());
  if (!needModel(t, m)) return;
  const fx = /** @type {any} */ (syntheticFixtures());
  if (!needModel(t, fx)) return;
  // SOM_CPU_MAX_TOKENS bounds the run (CI): requests above it are left out (the probed ones stay).
  const cap = Number(process.env.SOM_CPU_MAX_TOKENS ?? Infinity);
  const spec = modernBertSpec(m.config);
  const { header, tensors } = await readAllTensors(streamFile(m.weights, 1 << 20));
  const cpu = new CpuEncoder(spec, header, tensors);
  const codec = new LayaCodec(m.agentConfig, new Tokenizer(m.tokenizerJson, m.tokenizerConfig), { maxSeqLen: spec.maxTokens });
  /** @param {string} name */
  const w = (name) => {
    const tensor = /** @type {{ dtype: string, bytes: Uint8Array }} */ (tensors.get(name));
    return decodeTensor(tensor.dtype, tensor.bytes);
  };
  const finalNorm = w('encoder.final_norm.weight');
  const FF = /** @type {any} */ (header.byName.get('head.layers.0.linear1.weight')).shape[0];
  const refs = new Map(fx.reference.requests.map((/** @type {any} */ r) => [r.id, r]));
  const probed = new Map(fx.layers.requests.map((/** @type {any} */ r) => [r.id, r]));

  let maxProbe = 0;
  let worstProbe = '';
  const results = [];
  const started = performance.now();
  for (const request of fx.corpus.requests) {
    if (!request.apiValid) continue;
    const ref = refs.get(request.id);
    const probe = probed.get(request.id);
    if (!ref || (ref.ids.length > cap && !probe)) continue;
    const L = ref.ids.length;
    const H = spec.H;
    // The probed requests gather every row, so that the final-normed sequence of layers.json is
    // reproduced whole (the CPU encoder only returns the rows it is asked for).
    /** @type {Map<string, any>} */
    const stages = new Map(probe ? probe.stages.map((/** @type {any} */ s) => [s.stage, s]) : []);
    /** @param {Float64Array} values @param {number} row @param {number[]} want @param {string} label */
    const checkRow = (values, row, want, label) => {
      for (let d = 0; d < want.length; d += 1) {
        const e = Math.abs(values[row * H + d] - want[d]);
        if (e > maxProbe) {
          maxProbe = e;
          worstProbe = `${request.id} ${label}`;
        }
      }
    };
    /** @param {Float64Array} values @param {number} rows @param {any} stage @param {string} label */
    const checkStats = (values, rows, stage, label) => {
      let sum = 0;
      let sq = 0;
      for (let i = 0; i < rows * H; i += 1) {
        sum += values[i];
        sq += values[i] * values[i];
      }
      const mean = sum / (rows * H);
      const std = Math.sqrt(Math.max(0, sq / (rows * H) - mean * mean));
      const l2 = Math.sqrt(sq);
      const e = Math.max(Math.abs(mean - stage.mean), Math.abs(std - stage.std), Math.abs(l2 - stage.l2));
      if (e > maxProbe) {
        maxProbe = e;
        worstProbe = `${request.id} ${label} mean/std/l2`;
      }
    };
    /** @type {Float64Array | null} */
    let x = null;
    const rows = cpu.run([{ ids: ref.ids, positions: probe ? Array.from({ length: L }, (_, i) => i) : ref.positions }], {
      onStage(name, values) {
        if (name === `layers.${spec.layers - 1}`) x = values.slice(0, L * H);
        const stage = stages.get(`encoder.${name}`);
        if (!stage) return;
        checkRow(values, 0, stage.cls, name);
        ref.positions.forEach((/** @type {number} */ p, /** @type {number} */ k) => checkRow(values, p, stage.markers[k], name));
        checkStats(values, L, stage, name);
      },
    });
    if (probe) {
      const stage = stages.get('encoder.final');
      checkRow(rows, 0, stage.cls, 'encoder.final');
      ref.positions.forEach((/** @type {number} */ p, /** @type {number} */ k) => checkRow(rows, p, stage.markers[k], 'encoder.final'));
      checkStats(rows, L, stage, 'encoder.final');
    }
    const compiled = codec.compile(request.question);
    const logits = layaHeadCpu(w, /** @type {Float64Array} */ (/** @type {unknown} */ (x)), { L, H, FF, eps: spec.eps, positions: ref.positions, qtype: ref.qtype, finalNorm });
    results.push({ request, ref, compiled, p: codec.probabilities(compiled, logits) });
  }
  const a = agreement(results);
  t.diagnostic(`${a.n} requests in ${((performance.now() - started) / 1000).toFixed(1)} s: max Δp ${a.maxDp.toExponential(2)} (${a.worst}), top-1 ${(a.top1 * 100).toFixed(2)}%, ` +
    `max per-layer error ${maxProbe.toExponential(2)} (${worstProbe})`);
  assert.ok(maxProbe <= BUDGET.probe, `per-layer error ${maxProbe} (${worstProbe})`);
  assert.ok(a.maxDp <= BUDGET.dp, `max Δp ${a.maxDp} (${a.worst})`);
  assert.equal(a.top1Clear, a.clear, 'top-1 whenever the reference margin is ≥ 0.01');
});
