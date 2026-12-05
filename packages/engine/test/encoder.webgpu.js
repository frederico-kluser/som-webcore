// Every WGSL kernel of the encoder against the CPU reference, on a tiny random model in each weight
// format (METHODOLOGY §6: "kernel WGSL contra o backend CPU do fork", absolute error ≤ 1e-4), plus
// the static plan's promises (K-02/K-04): no buffer or bind group per sequence after warm-up, the
// arena grows only for a longer sequence, and destroy() leaves zero live bytes.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CpuEncoder, readAllTensors } from '../src/cpu.js';
import { modernBertSpec } from '../src/modernbert.js';
import { loadWebGpuEncoder } from '../src/webgpu/encoder.js';
import { requestDawnDevice, webgpuRequired } from './helpers/dawn.js';
import { uniform } from './helpers/prng.js';
import { chunked, TINY_CONFIG, TINY_CONFIG_192, tinyModel } from './helpers/tiny-model.js';

const spec = modernBertSpec(TINY_CONFIG);

/** @param {number} L @param {number} K @param {number} seed */
function sequence(L, K, seed) {
  const r = uniform(seed);
  const ids = Array.from({ length: L }, () => Math.floor(((r() + 1) / 2) * TINY_CONFIG.vocab_size));
  const positions = Array.from({ length: K }, (_, k) => Math.min(L - 1, Math.floor((k * L) / K) + (k % 2)));
  return { ids, positions };
}

/** @param {import('node:test').TestContext} t */
async function device(t) {
  const ctx = await requestDawnDevice();
  if ('reason' in ctx) {
    if (webgpuRequired) assert.fail(`${ctx.reason} (SOM_REQUIRE_WEBGPU=1)`);
    t.skip(ctx.reason);
    return null;
  }
  t.diagnostic(`adapter: ${ctx.description}`);
  return ctx.device;
}

for (const variant of /** @type {const} */ (['f32', 'f16', 'bf16', 'q8', 'q8all'])) {
  test(`encoder (${variant} weights) matches the CPU reference within 1e-4`, async (t) => {
    const dev = await device(t);
    if (!dev) return;
    const bytes = tinyModel(variant);
    const { encoder } = await loadWebGpuEncoder({ device: dev, spec, source: chunked(bytes, 4093), initialTokens: 16 });
    const { header, tensors } = await readAllTensors(chunked(bytes, 1 << 20));
    const cpu = new CpuEncoder(spec, header, tensors);
    const sequences = [sequence(1, 1, 1), sequence(5, 2, 2), sequence(9, 3, 3), sequence(70, 4, 4), sequence(200, 5, 5)];
    const gpu = await encoder.run(sequences);
    const ref = cpu.run(sequences);
    assert.equal(gpu.length, ref.length);
    let max = 0;
    for (let i = 0; i < ref.length; i += 1) max = Math.max(max, Math.abs(gpu[i] - ref[i]));
    t.diagnostic(`max |gpu - cpu| = ${max.toExponential(2)} over ${ref.length} values`);
    assert.ok(max <= 1e-4, `max abs error ${max}`);
    encoder.destroy();
    assert.equal(encoder.stats.liveBytes, 0);
  });
}

for (const variant of /** @type {const} */ (['f32', 'f16', 'bf16', 'q8all'])) {
  test(`H/4 not a power of two and the embedding table in several buffers (${variant}) match the CPU reference`, async (t) => {
    const dev = await device(t);
    if (!dev) return;
    const spec192 = modernBertSpec(TINY_CONFIG_192);
    const bytes = tinyModel(variant, 9, TINY_CONFIG_192);
    // 1 MiB per buffer (256 KiB in 8 bits): every matrix fits, the 3,000 × 192 table (1.1 or 2.3 MB,
    // 576 kB in 8 bits) goes to 2 or 3 parts, as mmBERT's 393 MB (197 MB in 8 bits) do with the default limits.
    const maxChunk = variant === 'q8all' ? 1 << 18 : 1 << 20;
    const { encoder } = await loadWebGpuEncoder({ device: dev, spec: spec192, source: chunked(bytes, 4093), initialTokens: 16, maxChunk });
    assert.ok(encoder.layout.embChunks.length > 1, 'the table spans several buffers');
    const { header, tensors } = await readAllTensors(chunked(bytes, 1 << 20));
    const cpu = new CpuEncoder(spec192, header, tensors);
    // Token ids from the whole vocabulary, so every part of the table is read.
    const wide = (/** @type {{ ids: number[], positions: number[] }} */ q) => ({ ...q, ids: q.ids.map((id, i) => (id * 30 + i * 7) % TINY_CONFIG_192.vocab_size) });
    const sequences = [sequence(5, 2, 12), sequence(70, 4, 13), sequence(200, 5, 14)].map(wide);
    const gpu = await encoder.run(sequences);
    const ref = cpu.run(sequences);
    let max = 0;
    for (let i = 0; i < ref.length; i += 1) max = Math.max(max, Math.abs(gpu[i] - ref[i]));
    t.diagnostic(`${encoder.layout.embChunks.length} embedding buffers, ${encoder.layout.chunks.length} matrix buffers; max |gpu - cpu| = ${max.toExponential(2)}`);
    assert.ok(max <= 1e-4, `max abs error ${max}`);
    encoder.destroy();
    assert.equal(encoder.stats.liveBytes, 0);
  });
}

test('the static plan creates nothing per sequence after warm-up', async (t) => {
  const dev = await device(t);
  if (!dev) return;
  const { encoder } = await loadWebGpuEncoder({ device: dev, spec, source: chunked(tinyModel('q8'), 65536), initialTokens: 64 });
  await encoder.run([sequence(60, 3, 9)]);
  const warm = encoder.stats;
  for (let i = 0; i < 50; i += 1) await encoder.run([sequence(5 + (i % 50), 2 + (i % 3), 100 + i), sequence(40, 2, 200 + i)]);
  const after = encoder.stats;
  assert.equal(after.buffersCreated, warm.buffersCreated, 'no GPUBuffer per sequence');
  assert.equal(after.bindGroupsCreated, warm.bindGroupsCreated, 'no bind group per sequence');
  assert.equal(after.liveBytes, warm.liveBytes, 'GPU bytes constant');
  // A longer sequence grows the arena once (to the next power of two), then nothing again.
  await encoder.run([sequence(100, 2, 7)]);
  const grown = encoder.stats;
  assert.equal(grown.capacity, 128);
  assert.ok(grown.buffersCreated > after.buffersCreated);
  await encoder.run([sequence(120, 2, 8)]);
  assert.equal(encoder.stats.buffersCreated, grown.buffersCreated);
  encoder.destroy();
  assert.equal(encoder.stats.liveBytes, 0);
  await assert.rejects(encoder.run([sequence(5, 2, 1)]), /destroyed/);
});

test('a sequence above the limit is a QuotaExceededError, and nothing is truncated', async (t) => {
  const dev = await device(t);
  if (!dev) return;
  const { encoder } = await loadWebGpuEncoder({ device: dev, spec, source: chunked(tinyModel('f16'), 65536), maxTokens: 64 });
  await assert.rejects(encoder.run([sequence(65, 2, 1)]), (e) => e instanceof Error && e.name === 'QuotaExceededError');
  encoder.destroy();
});

test('with a manifest, a corrupted block aborts the load and frees every GPU buffer', async (t) => {
  const dev = await device(t);
  if (!dev) return;
  const { createHash } = await import('node:crypto');
  const { IntegrityError } = await import('../src/integrity.js');
  const bytes = tinyModel('q8');
  const blockSize = 4096;
  const blocks = [];
  for (let i = 0; i < bytes.length; i += blockSize) blocks.push(createHash('sha256').update(bytes.subarray(i, i + blockSize)).digest('hex'));
  const manifest = { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), blockSize, blocks };
  const good = await loadWebGpuEncoder({ device: dev, spec, source: chunked(bytes, 1000), manifest });
  good.encoder.destroy();
  const bad = Uint8Array.from(bytes);
  bad[bytes.length - 100] ^= 0x40;
  /** @type {Record<string, number>} */
  const stats = {};
  await assert.rejects(loadWebGpuEncoder({ device: dev, spec, source: chunked(bad, 1000), manifest, stats }), (e) => e instanceof IntegrityError);
  assert.ok(stats.buffersCreated > 0, 'the load had started');
  assert.equal(stats.liveBytes, 0, 'every buffer freed');
});

test('the streamed load puts every tensor on the GPU bit for bit', async (t) => {
  const dev = await device(t);
  if (!dev) return;
  const { readAllTensors: readAll } = await import('../src/cpu.js');
  for (const variant of /** @type {const} */ (['f32', 'f16', 'q8', 'q8all'])) {
    const bytes = tinyModel(variant);
    const { encoder } = await loadWebGpuEncoder({ device: dev, spec, source: chunked(bytes, 333) });
    const gpu = await encoder.readWeights();
    const { tensors } = await readAll(chunked(bytes, 1 << 20));
    const plan = encoder.layout;
    /** @param {Uint8Array} region @param {Uint8Array} want @param {string} what */
    const same = (region, want, what) => assert.ok(Buffer.from(region).equals(Buffer.from(want)), `${variant}: ${what}`);
    const bytesOf = (/** @type {string} */ name) => /** @type {{ bytes: Uint8Array }} */ (tensors.get(name)).bytes;
    same(gpu.emb.subarray(0, plan.emb.bytes), bytesOf(plan.emb.name), 'embeddings');
    if (plan.scale) same(gpu.scale.subarray(0, plan.scale.bytes), bytesOf(plan.scale.name), 'scales');
    for (const [name, m] of plan.matrices) same(gpu[m.buffer].subarray(m.offset, m.offset + m.bytes), bytesOf(name), name);
    for (const [name, sc] of plan.scales) same(gpu[sc.buffer].subarray(sc.offset, sc.offset + bytesOf(name).length), bytesOf(name), name);
    for (const [name, slot] of plan.norms) same(gpu.norm.subarray(slot * spec.H * 4, (slot + 1) * spec.H * 4), bytesOf(name), name);
    encoder.destroy();
  }
});

for (const variant of /** @type {const} */ (['f16', 'bf16', 'q8all'])) {
  test(`the embedding table off the GPU (${variant}) gives the same rows, without its GPU memory`, async (t) => {
    const dev = await device(t);
    if (!dev) return;
    const spec192 = modernBertSpec(TINY_CONFIG_192);
    const bytes = tinyModel(variant, 9, TINY_CONFIG_192);
    const wide = (/** @type {{ ids: number[], positions: number[] }} */ q) => ({ ...q, ids: q.ids.map((id, i) => (id * 30 + i * 7) % TINY_CONFIG_192.vocab_size) });
    const sequences = [sequence(5, 2, 12), sequence(70, 4, 13), sequence(200, 5, 14)].map(wide);
    const onGpu = await loadWebGpuEncoder({ device: dev, spec: spec192, source: chunked(bytes, 4093), initialTokens: 16 });
    const want = await onGpu.encoder.run(sequences);
    const gpuWeights = onGpu.encoder.stats.weightBytes;
    onGpu.encoder.destroy();
    // The rows straight from the file's bytes, as a store reads them from OPFS.
    /** @type {import('../src/webgpu/encoder.js').EmbeddingTable | null} */
    let seen = null;
    let reads = 0;
    let closed = false;
    const { encoder } = await loadWebGpuEncoder({
      device: dev,
      spec: spec192,
      source: chunked(bytes, 4093),
      initialTokens: 16,
      embeddingRows: (table) => {
        seen = table;
        return {
          read(ids, out, outScale) {
            reads += 1;
            for (let k = 0; k < ids.length; k += 1) {
              out.set(bytes.subarray(table.offset + ids[k] * table.rowBytes, table.offset + (ids[k] + 1) * table.rowBytes), k * table.rowBytes);
              if (outScale && table.scale) outScale.set(bytes.subarray(table.scale.offset + ids[k] * table.scale.rowBytes, table.scale.offset + (ids[k] + 1) * table.scale.rowBytes), k * table.scale.rowBytes);
            }
          },
          close() {
            closed = true;
          },
        };
      },
    });
    const table = /** @type {import('../src/webgpu/encoder.js').EmbeddingTable} */ (/** @type {unknown} */ (seen));
    assert.equal(table.rows, TINY_CONFIG_192.vocab_size);
    assert.equal(table.dtype, variant === 'q8all' ? 'q8' : variant);
    const got = await encoder.run(sequences);
    assert.deepEqual(Array.from(got), Array.from(want), 'the same values, bit for bit');
    assert.equal(reads, sequences.length, 'one read per sequence');
    const tableBytes = table.rows * table.rowBytes + (table.scale ? table.rows * table.scale.rowBytes : 0);
    t.diagnostic(`weights on the GPU: ${gpuWeights} B with the table, ${encoder.stats.weightBytes} B without (table: ${tableBytes} B)`);
    assert.ok(gpuWeights - encoder.stats.weightBytes >= tableBytes, 'the table takes no GPU memory');
    encoder.destroy();
    assert.equal(closed, true, 'destroy() closes the reader');
    assert.equal(encoder.stats.liveBytes, 0);
  });
}
