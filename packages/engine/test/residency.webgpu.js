// What a model holds on the GPU (C-08, src/residency.js), against what the encoder allocates, in Node
// with Dawn: the weights to the byte, the arena per token at the capacity it grew to, and the fixed
// buffers. The synthetic Laya (R-01) is the CI's model; the real multilingual Laya is checked where its
// 644 MB are in the model cache (otherwise the test always skips).

import assert from 'node:assert/strict';
import { open } from 'node:fs/promises';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';

import { createLayaModel, LayaCodec } from '../src/models/laya.js';
import { modernBertSpec } from '../src/modernbert.js';
import { residency } from '../src/residency.js';
import { parseHeader } from '../src/safetensors.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { catalogEntry, needModel, needRealModel, realLaya, streamFile, synthetic, syntheticFixtures } from './helpers/model.js';

/** The safetensors header of a file (its first 8 + N bytes). @param {string} path */
async function headerOf(path) {
  const handle = await open(path);
  try {
    const size = Buffer.alloc(8);
    await handle.read(size, 0, 8, 0);
    const n = Number(size.readBigUInt64LE(0));
    const json = new Uint8Array(n);
    await handle.read(json, 0, n, 8);
    return parseHeader(json, n);
  } finally {
    await handle.close();
  }
}

/** The residency models/catalog.json gives for a model and variant (what the library chooses by). @param {string} id @param {string} variant */
const cataloged = (id, variant) => catalogEntry(id).memory?.variants?.[variant];

/**
 * The checks: weights and table to the byte, the arena as capacity × bytes per token, and every live
 * byte accounted for.
 * @param {any} t @param {any} stats @param {ReturnType<typeof residency>} r
 */
function check(t, stats, r) {
  t.diagnostic(`weights ${stats.weightBytes} B (planned ${r.weights} + table ${r.table}); arena ${stats.arenaBytes} B at ${stats.capacity} tokens (${r.token} B per token); live ${stats.liveBytes} B (fixed ${r.fixed})`);
  assert.equal(stats.weightBytes, r.weights + r.table, 'weights and table, to the byte');
  assert.equal(stats.arenaBytes, stats.capacity * r.token, 'the arena: capacity × bytes per token');
  assert.equal(stats.liveBytes, stats.weightBytes + stats.arenaBytes + r.fixed, 'every live byte accounted for');
}

test('the residency of the synthetic Laya is what the encoder allocates', { timeout: 600_000 }, async (t) => {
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
  const r = residency(spec, await headerOf(m.weights), { head: 'laya' });
  const { encoder } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(m.weights, 1 << 20), manifest: m.manifestJson, head: 'laya' });
  const mdl = createLayaModel({ codec: new LayaCodec(m.agentConfig, new Tokenizer(m.tokenizerJson, m.tokenizerConfig), { maxSeqLen: spec.maxTokens, maxTokens: encoder.maxTokens }), encoder });
  // The longest request of the corpus makes the arena grow past its first capacity.
  const refs = new Map(fx.reference.requests.map((/** @type {any} */ r) => [r.id, r]));
  const requests = fx.corpus.requests.filter((/** @type {any} */ q) => q.apiValid && refs.has(q.id)).sort((/** @type {any} */ a, /** @type {any} */ b) => refs.get(b.id).ids.length - refs.get(a.id).ids.length);
  await mdl.score([mdl.compile(requests[0].question)], requests[0].input);
  check(t, encoder.stats, r);
  mdl.unload();
});

for (const id of ['laya-multilingual']) test(`the residency of ${id} is what the encoder allocates`, { timeout: 900_000 }, async (t) => {
  const m = realLaya('original', id);
  if (!needRealModel(t, m)) return;
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(ctx.reason);
    t.skip(ctx.reason);
    return;
  }
  const spec = modernBertSpec(m.config);
  const r = residency(spec, await headerOf(m.weights), { head: 'laya' });
  assert.deepEqual(cataloged(id, 'original'), r, 'models/catalog.json gives this residency');
  const { encoder } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(m.weights, 1 << 20), head: 'laya' });
  check(t, encoder.stats, r);
  encoder.destroy();
});
