// Out of core (C-07): the layer matrices read from the weights file at every pass, into a window of 1 or
// 2 slots, give the same outputs as the encoder with every layer resident — bit for bit, since the
// kernels and the weights are the same and only the submits differ. In Node with Dawn: TS-Ettin-17M
// (q8f16, its 8-bit matrices and their scales) in the CI; the two Laya checkpoints where they are in
// the model cache.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import { modernBertSpec } from '../src/modernbert.js';
import { residency } from '../src/residency.js';
import { parseHeader } from '../src/safetensors.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { catalogEntry, model, modelCache, needModel, streamFile } from './helpers/model.js';

/** The safetensors header of a file. @param {string} path */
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

/** Sequences of random tokens, with option rows and question types, the same every run. @param {number} vocab */
function sequences(vocab) {
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const ids = (/** @type {number} */ n) => Array.from({ length: n }, () => 1 + Math.floor(next() * (vocab - 2)));
  return [
    { ids: ids(200), positions: [10, 50, 100, 150], qtype: 0 },
    { ids: ids(37), positions: [5, 20], qtype: 1 },
  ];
}

/**
 * @param {any} t
 * @param {string} weights the weights file
 * @param {import('../src/modernbert.js').ModernBertSpec} spec
 * @param {'laya' | undefined} head
 */
async function compare(t, weights, spec, head) {
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(ctx.reason);
    t.skip(ctx.reason);
    return;
  }
  const r = residency(spec, await headerOf(weights), head ? { head } : {});
  const seqs = sequences(spec.vocab);
  const { encoder: resident } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(weights, 1 << 20), ...(head ? { head } : {}) });
  const expected = await resident.run(seqs);
  resident.destroy();
  for (const slots of [1, 2]) {
    const handle = await open(weights);
    /** @type {import('../src/webgpu/encoder.js').LayerSource} */
    const layerSource = {
      async read(offset, into) {
        const { bytesRead } = await handle.read(into, 0, into.length, offset);
        if (bytesRead !== into.length) throw new RangeError(`read ${bytesRead} of ${into.length} bytes at ${offset}`);
      },
      close: () => void handle.close(),
    };
    const { encoder: streamed } = await loadWebGpuEncoder({ device: ctx.device, spec, source: streamFile(weights, 1 << 20), ...(head ? { head } : {}), layerSource, layerSlots: slots });
    const got = await streamed.run(seqs);
    const st = streamed.stats;
    t.diagnostic(`${slots} slot(s): ${st.weightBytes} B of weights on the GPU (resident: ${r.weights + r.table}); ${st.layerWindow?.layerLoads} layer loads, ${st.layerWindow?.streamedBytes} B read; ${st.submits} submits`);
    assert.deepEqual(Array.from(got), Array.from(expected), `the same outputs, bit for bit, with ${slots} slot(s)`);
    assert.equal(st.weightBytes, r.weights - r.layers * r.layer + slots * r.layer + r.table, 'the window instead of every layer, as residency() says');
    assert.equal(st.layerWindow?.slotBytes, r.layer, 'one slot is one layer');
    assert.equal(st.layerWindow?.layerLoads, r.layers * seqs.length, 'every layer read again at every pass, the window smaller than the model');
    streamed.destroy();
    assert.equal(streamed.stats.liveBytes, 0, 'everything freed');
  }
}

test('out of core, TS-Ettin-17M (q8f16): the same outputs as with every layer resident', { timeout: 600_000 }, async (t) => {
  const m = model('q8f16');
  if (!needModel(t, m)) return;
  await compare(t, m.weights, modernBertSpec(m.config), undefined);
});

for (const id of ['laya-en', 'laya-multilingual']) test(`out of core, ${id}: the same outputs as with every layer resident`, { timeout: 900_000 }, async (t) => {
  const entry = catalogEntry(id);
  const folder = /** @type {string} */ (Object.keys(entry.files).find((n) => n.endsWith('rl_agent_config.json'))).slice(0, -'rl_agent_config.json'.length);
  const dir = join(modelCache(), entry.repo, entry.revision, folder);
  const weights = join(dir, 'model.safetensors');
  if (!existsSync(weights)) {
    t.skip(`${weights} is missing (python3 tools/fetch_model.py ${id})`);
    return;
  }
  await compare(t, weights, modernBertSpec(JSON.parse(readFileSync(join(dir, 'encoder', 'config.json'), 'utf8'))), 'laya');
});
