// Crivo and GLiDE (ADR 0019) on the WebGPU engine against their PyTorch oracles (tools/reference/crivo.py
// and glide.py), the whole path: Tokenizers.js → each model's framing → the ModernBERT encoder (Crivo,
// GLiDE-0.4B) or the Qwen3.5 hybrid decoder (GLiDE-0.8B, GLiDE-2B) → Crivo's scorer or GLiDE's readout,
// on the CPU in double precision → probabilities in the API's label order.
// The weights are the pinned files as published (F32 for Crivo, BF16 for GLiDE), streamed from the model
// cache and checked block by block against the committed manifests. The CI does not download them: without
// the files (or without the oracle's fixtures) each test skips, never fails.
// Tolerances: the G1 measures (METHODOLOGY §6) — Δp ≤ 1e-3, top-1 identical whenever the reference margin is
// ≥ 0.01, score within 0.01, confidence within 1e-3.
// SOM_WEBGPU_POWER=high-performance runs it on the discrete GPU; SOM_PARITY_MODELS=crivo-17m,glide-0.4b
// runs only those models; SOM_PARITY_MAX_TOKENS and SOM_PARITY_MAX_REQUESTS bound the run where the
// adapter is slow (the scheduled routine's lavapipe); with SOM_REQUIRE_MODEL=1, weights without the
// oracle's fixtures are a failure, not a skip.

import assert from 'node:assert/strict';
import { closeSync, openSync, readSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';

import { createCrivoModel, CrivoCodec, crivoHead, pyStrip } from '../src/models/crivo.js';
import { createGlideModel, GlideCodec, glideReadout } from '../src/models/glide.js';
import { modernBertSpec } from '../src/modernbert.js';
import { qwen35Spec } from '../src/qwen35.js';
import { loadWebGpuDecoder } from '../src/webgpu/decoder.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { agreement } from './helpers/agreement.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { corpus, fixtures, needRealModel, realModel, requireModel, streamFile } from './helpers/model.js';

const LIMITS = { dp: 1e-3, score: 0.01, confidence: 1e-3 };
const ONLY = process.env.SOM_PARITY_MODELS ? process.env.SOM_PARITY_MODELS.split(',') : null;

/**
 * The decoder's embedding rows, read from the stored weights file: the OPFS reader's role in the browser.
 * @param {string} path
 */
function fileRows(path) {
  return (/** @type {{ offset: number, rowBytes: number }} */ table) => {
    const fd = openSync(path, 'r');
    return {
      read(/** @type {ArrayLike<number>} */ ids, /** @type {Uint8Array} */ out) {
        for (let k = 0; k < ids.length; k += 1) readSync(fd, out, k * table.rowBytes, table.rowBytes, table.offset + ids[k] * table.rowBytes);
      },
      close() {
        closeSync(fd);
      },
    };
  };
}

for (const id of ['crivo-17m', 'crivo-68m', 'glide-0.4b', 'glide-0.8b', 'glide-2b']) {
  // Up to 6 h: the scheduled routine runs GLiDE-2B on lavapipe; its job's timeout is the real bound.
  test(`${id} on WebGPU agrees with its PyTorch oracle`, { timeout: 21_600_000 }, async (t) => {
    if (ONLY && !ONLY.includes(id)) {
      t.skip('not in SOM_PARITY_MODELS');
      return;
    }
    const m = realModel(id);
    if (!needRealModel(t, m)) return;
    const { reference } = fixtures(id);
    if (!reference) {
      const reason = `tests/fixtures/${id}/reference.json is missing (tools/reference/${id.startsWith('crivo') ? 'crivo' : 'glide'}.py --model ${id})`;
      if (requireModel) assert.fail(reason);
      t.skip(reason);
      return;
    }
    const ctx = await requestDawnDevice();
    if ('reason' in ctx) {
      if (webgpuRequired) assert.fail(ctx.reason);
      t.skip(ctx.reason);
      return;
    }
    t.diagnostic(`adapter: ${ctx.description}`);
    const format = m.entry.format;
    const tokenizer = new Tokenizer(m.tokenizerJson, m.tokenizerConfig);
    let started = performance.now();
    /** @type {any} */
    let network;
    /** @type {any} */
    let codec;
    /** @type {any} */
    let model;
    if (format === 'glide-decoder') {
      const spec = qwen35Spec(m.config);
      ({ decoder: network } = await loadWebGpuDecoder({ device: ctx.device, spec, source: streamFile(m.weights, 1 << 20), manifest: m.manifest, embeddingRows: fileRows(m.weights) }));
      codec = new GlideCodec(m.decision, tokenizer, { maxTokens: network.maxTokens });
      model = createGlideModel({ codec, network, readout: await glideReadout(m.readout, spec.H), H: spec.H });
    } else {
      const spec = modernBertSpec(m.config);
      const loaded = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(m.weights, 1 << 20), manifest: m.manifest });
      network = loaded.encoder;
      if (format === 'crivo') {
        codec = new CrivoCodec(m.config, tokenizer, { maxTokens: network.maxTokens });
        model = createCrivoModel({ codec, encoder: network, head: crivoHead(loaded.extra, spec.H), H: spec.H });
      } else {
        codec = new GlideCodec(m.decision, tokenizer, { maxTokens: network.maxTokens });
        model = createGlideModel({ codec, network, readout: await glideReadout(m.readout, spec.H), H: spec.H });
      }
    }
    t.diagnostic(`load: ${(performance.now() - started).toFixed(0)} ms, ${network.stats.weightBytes} B of weights on the GPU, ${network.maxTokens} tokens at most per sequence`);
    try {
      const byId = new Map(corpus().requests.map((/** @type {any} */ r) => [r.id, r]));
      /** @type {any[]} */
      const results = [];
      /** @type {number[]} */
      const times = [];
      let skipped = 0;
      let longer = 0;
      const maxTokens = Number(process.env.SOM_PARITY_MAX_TOKENS || Infinity);
      /** @type {any[]} */
      const eligible = [];
      for (const ref of reference.requests) {
        if (ref.apiValid === false || ref.truncated || !ref.probabilities) skipped += 1;
        else if (ref.ids.length > maxTokens) longer += 1;
        else eligible.push(ref);
      }
      // SOM_PARITY_MAX_REQUESTS: an even sample across the corpus (every k-th request), for an adapter so
      // slow that the decoders' time per request, not their length, bounds the run (lavapipe).
      const maxRequests = Number(process.env.SOM_PARITY_MAX_REQUESTS || Infinity);
      const stride = eligible.length > maxRequests ? Math.ceil(eligible.length / maxRequests) : 1;
      const sample = eligible.filter((_, i) => i % stride === 0);
      if (stride > 1) t.diagnostic(`SOM_PARITY_MAX_REQUESTS=${maxRequests}: ${sample.length} of ${eligible.length} requests, every ${stride}th`);
      for (const ref of sample) {
        const request = byId.get(ref.id);
        assert.ok(request, `${ref.id} is not in the corpus`);
        const compiled = model.compile(request.question);
        // The framing: the token ids and the rows read are the oracle's.
        const state = typeof request.input === 'string' ? request.input : JSON.stringify(request.input);
        const seq = format === 'crivo' ? codec.encode(compiled, codec.ids(pyStrip(state))) : codec.encode(compiled, state);
        assert.deepEqual(seq.ids, ref.ids, `${ref.id}: token ids differ from the oracle`);
        if (ref.positions) assert.deepEqual(seq.positions, ref.positions, `${ref.id}: positions read`);
        started = performance.now();
        const { probabilities } = await model.score([compiled], state);
        times.push(performance.now() - started);
        results.push({ request, ref, compiled, p: probabilities[0] });
      }
      const a = agreement(results);
      const sorted = [...times].sort((x, y) => x - y);
      const pct = (/** @type {number} */ q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
      t.diagnostic(`${a.n} requests (${skipped} not valid for the API or without an answer${longer ? `, ${longer} above SOM_PARITY_MAX_TOKENS=${maxTokens}` : ''}): max Δp ${a.maxDp.toExponential(2)} (${a.worst}), top-1 ${(a.top1 * 100).toFixed(2)}%, ` +
        `top-1 with margin ≥ 0.01 ${a.top1Clear}/${a.clear}, max Δ score ${a.maxScore.toExponential(2)}, max Δ confidence ${a.maxConfidence.toExponential(2)}`);
      t.diagnostic(`time per question (one sequence, read back included): p50 ${pct(0.5).toFixed(1)} ms, p95 ${pct(0.95).toFixed(1)} ms, max ${sorted[sorted.length - 1].toFixed(1)} ms`);
      if (process.env.SOM_RESULTS) {
        writeFileSync(`${process.env.SOM_RESULTS}-${id}.json`, JSON.stringify({
          kind: 'engine-parity', engine: '@som-web/engine (WebGPU, Dawn in Node)', adapter: ctx.description, model: id, format,
          weightsSha256: m.manifest.sha256, weightBytesOnGpu: network.stats.weightBytes, maxTokens: network.maxTokens, summary: a,
          requests: results.map((r, i) => ({ id: r.ref.id, tokens: r.ref.ids.length, ms: times[i], p: Array.from(r.p), ref: r.ref.probabilities, margin: r.ref.margin })),
        }, null, 1) + '\n');
      }
      assert.ok(a.n > 0, maxTokens < Infinity ? `no request fitted SOM_PARITY_MAX_TOKENS=${maxTokens}` : 'no request compared');
      assert.ok(a.maxDp <= LIMITS.dp, `max Δp ${a.maxDp} > ${LIMITS.dp} (${a.worst})`);
      assert.equal(a.top1Clear, a.clear, 'top-1 differs where the reference margin is ≥ 0.01');
      assert.ok(a.maxScore <= LIMITS.score, `max Δ score ${a.maxScore}`);
      assert.ok(a.maxConfidence <= LIMITS.confidence, `max Δ confidence ${a.maxConfidence}`);
    } finally {
      model.unload();
    }
  });
}
