// The WebGPU encoder of the decision engine: a ModernBERT pass per sequence, on a static plan.
//
// What makes it different from a general tensor library (ADR 0008), and what K-04 measures:
//   - weights stream from the file into ONE reused block (blocks.js: a BYOB read where the source
//     allows), each block checked by SHA-256 when there is a manifest (integrity.js), and every
//     tensor piece is written to its GPU buffer straight from that block, in writes of at most
//     1 MiB; the file is never whole in JavaScript memory, and loading leaves no garbage (K-03);
//   - pipelines and bind groups are made once; per sequence there is one uniform write, the token
//     ids, one command buffer and no GPUBuffer or bind group creation (the arena only grows when a
//     longer sequence than ever before arrives);
//   - only the [OPT] rows come back (K × H floats), normalized on the GPU;
//   - destroy() frees every buffer, and the stats say how many bytes are alive.

import { blocksOf } from '../blocks.js';
import { verifiedBlocks } from '../integrity.js';
import { planWeights } from '../modernbert.js';
import { ropeTables } from '../math.js';
import { readSafetensors } from '../safetensors.js';
import {
  attentionKernel,
  embedLayerNormKernel,
  gatherNormKernel,
  gegluKernel,
  gemmKernel,
  grid1d,
  layerNormKernel,
  ropeKernel,
} from './kernels.js';

// Numeric usage flags, so the module does not depend on GPUBufferUsage being a global.
const STORAGE = 0x80;
const UNIFORM = 0x40;
const COPY_DST = 0x08;
const COPY_SRC = 0x04;
const MAP_READ = 0x01;
const MAP_MODE_READ = 0x01;

/** Upload block: below 4 MiB, because Chrome copies writes of 4 MiB or more through new shared memory (ROADMAP §6.2, decision 4). */
export const UPLOAD_BLOCK = 1 << 20;
/** Wait for the queue after this many bytes written, so staging memory does not pile up (K-03). */
export const DRAIN_EVERY = 64 << 20;
/** Command buffers (one per sequence) queued before waiting for the GPU (K-04). */
export const MAX_IN_FLIGHT = 2;

/**
 * @typedef {object} EncoderStats
 * @property {number} buffersCreated GPUBuffers created since the encoder was made
 * @property {number} bindGroupsCreated
 * @property {number} pipelines
 * @property {number} liveBytes bytes of every GPUBuffer still alive
 * @property {number} weightBytes
 * @property {number} arenaBytes
 * @property {number} capacity tokens the arena holds
 * @property {number} sequences sequences run
 * @property {number} submits
 * @property {number} uploadWrites queue.writeBuffer calls during the load
 */

/**
 * @typedef {object} Sequence
 * @property {ArrayLike<number>} ids token ids, [CLS] … [OPT] option …
 * @property {ArrayLike<number>} positions index of each [OPT] in `ids`
 */

/**
 * GPU buffers with bookkeeping. Kept apart from the loader so that a long-lived encoder never holds
 * the loader's scope (its block buffer, the head tensors) through these closures.
 * @param {GPUDevice} device
 * @param {EncoderStats} stats
 */
function allocator(device, stats) {
  /** @type {Set<GPUBuffer>} */
  const owned = new Set();
  return {
    owned,
    /** @param {number} size @param {number} usage @param {string} label */
    make(size, usage, label) {
      const padded = Math.max(16, Math.ceil(size / 16) * 16);
      const buffer = device.createBuffer({ size: padded, usage, label });
      stats.buffersCreated += 1;
      stats.liveBytes += padded;
      owned.add(buffer);
      return buffer;
    },
    /** @param {GPUBuffer} buffer */
    free(buffer) {
      if (!owned.delete(buffer)) return;
      stats.liveBytes -= buffer.size;
      buffer.destroy();
    },
  };
}

/** Device loss, watched once per device: no encoder is kept alive by the device's `lost` promise. */
const lostDevices = new WeakMap();
/** @param {GPUDevice} device @returns {{ message: string | null }} */
function lossOf(device) {
  let state = lostDevices.get(device);
  if (!state) {
    const record = { message: /** @type {string | null} */ (null) };
    state = record;
    lostDevices.set(device, record);
    device.lost?.then((info) => {
      record.message = info?.message || 'device lost';
    });
  }
  return state;
}

/**
 * Loads a ModernBERT encoder from a safetensors stream onto a GPU device.
 * @param {object} o
 * @param {GPUDevice} o.device
 * @param {import('../modernbert.js').ModernBertSpec} o.spec
 * @param {import('../blocks.js').ByteSource} o.source the weights file: fetch().body, a FileHandle-like reader, or chunks
 * @param {(fraction: number) => void} [o.onProgress]
 * @param {number} [o.maxRows] [OPT] rows one run may return (questions × options; default 16 × 26)
 * @param {number} [o.initialTokens] the arena's first capacity
 * @param {number} [o.maxTokens] the most tokens a sequence may have (default: the model's limit)
 * @param {import('../integrity.js').WeightsManifest} [o.manifest] when given, every block is checked
 *   by SHA-256 before it reaches the GPU, and a mismatch aborts the load and frees everything (K-03)
 * @param {Partial<EncoderStats>} [o.stats] an object to fill with the statistics (also after a failure)
 * @returns {Promise<{ encoder: WebGpuEncoder, extra: Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>, metadata: Record<string, string> }>}
 */
export async function loadWebGpuEncoder({ device, spec, source, onProgress, maxRows = 16 * 26, initialTokens = 512, maxTokens = spec.maxTokens, manifest, stats: given }) {
  const stats = /** @type {EncoderStats} */ (Object.assign(given ?? {}, { buffersCreated: 0, bindGroupsCreated: 0, pipelines: 0, liveBytes: 0, weightBytes: 0, arenaBytes: 0, capacity: 0, sequences: 0, submits: 0, uploadWrites: 0 }));
  const alloc = allocator(device, stats);
  /** @type {ReturnType<typeof planWeights> | null} */
  let plan = null;
  /** @type {Record<string, GPUBuffer>} */
  const weights = {};
  /** @type {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} */
  const extra = new Map();
  /** @type {Record<string, string>} */
  let metadata = {};
  let total = 0;
  let delivered = 0;
  let sinceDrain = 0;

  /** @param {import('../safetensors.js').TensorInfo} t @param {number} within */
  const destination = (t, within) => {
    const pl = /** @type {NonNullable<typeof plan>} */ (plan);
    if (t.name === pl.emb.name) return { buffer: weights.emb, offset: within };
    if (pl.scale && t.name === pl.scale.name) return { buffer: weights.scale, offset: within };
    const m = pl.matrices.get(t.name);
    if (m) return { buffer: weights.mat, offset: m.offset + within };
    const slot = pl.norms.get(t.name);
    if (slot !== undefined) return { buffer: weights.norm, offset: slot * spec.H * 4 + within };
    return null;
  };

  // Blocks of the source, verified against the manifest when there is one. Tensor pieces inside a
  // block start and end on 4-byte boundaries (the data section starts at 8 + N with N padded to 8,
  // and every tensor size is a multiple of 4), so each piece goes to the GPU straight from the block.
  const blocks = manifest ? verifiedBlocks(source, manifest) : blocksOf(source, UPLOAD_BLOCK);
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  try {
    await readSafetensors(blocks, {
      header(h) {
        if (h.dataOffset % 4 !== 0) throw new TypeError(`the data section starts at byte ${h.dataOffset}, not on a 4-byte boundary`);
        plan = planWeights(spec, h);
        metadata = h.metadata;
        total = h.dataOffset + h.dataBytes;
        weights.mat = alloc.make(plan.matrixBytes, STORAGE | COPY_DST | COPY_SRC, 'weights: layer matrices');
        weights.norm = alloc.make(plan.normBytes, STORAGE | COPY_DST | COPY_SRC, 'weights: norms');
        weights.emb = alloc.make(plan.emb.bytes, STORAGE | COPY_DST | COPY_SRC, 'weights: token embeddings');
        if (plan.scale) weights.scale = alloc.make(plan.scale.bytes, STORAGE | COPY_DST | COPY_SRC, 'weights: embedding scales');
        stats.weightBytes = stats.liveBytes;
        for (const t of plan.extra) extra.set(t.name, { dtype: t.dtype, shape: t.shape, bytes: new Uint8Array(t.bytes) });
        delivered = h.dataOffset;
      },
      async data(t, bytes, within) {
        delivered += bytes.length;
        const hostCopy = extra.get(t.name);
        if (hostCopy) {
          hostCopy.bytes.set(bytes, within);
        } else {
          const d = /** @type {{ buffer: GPUBuffer, offset: number }} */ (destination(t, within));
          if (bytes.length % 4 !== 0 || d.offset % 4 !== 0) throw new RangeError(`${t.name}: a piece of ${bytes.length} bytes at ${within} is not 4-byte aligned`);
          for (let at = 0; at < bytes.length; at += UPLOAD_BLOCK) {
            const n = Math.min(UPLOAD_BLOCK, bytes.length - at);
            device.queue.writeBuffer(d.buffer, d.offset + at, bytes, at, n);
            stats.uploadWrites += 1;
            sinceDrain += n;
            if (sinceDrain >= DRAIN_EVERY) {
              sinceDrain = 0;
              await device.queue.onSubmittedWorkDone();
            }
          }
        }
        onProgress?.(total ? delivered / total : 0);
      },
    });
    await device.queue.onSubmittedWorkDone();
  } catch (error) {
    for (const b of [...alloc.owned]) alloc.free(b);
    await device.popErrorScope().catch(() => null);
    await device.popErrorScope().catch(() => null);
    throw error;
  }
  const validation = await device.popErrorScope();
  const oom = await device.popErrorScope();
  if (validation || oom) {
    for (const b of [...alloc.owned]) alloc.free(b);
    throw new Error(`WebGPU error while loading the weights: ${(validation ?? oom)?.message}`);
  }
  const encoder = new WebGpuEncoder({ device, spec, plan: /** @type {NonNullable<typeof plan>} */ (plan), weights, stats, alloc, maxRows, initialTokens, maxTokens });
  return { encoder, extra, metadata };
}

export class WebGpuEncoder {
  #device;
  #spec;
  #plan;
  #w;
  #stats;
  #make;
  #free;
  #owned;
  #maxRows;
  #maxTokens;
  /** @type {Record<string, GPUComputePipeline>} */
  #pipes = {};
  /** @type {Record<string, GPUBuffer>} */
  #fixed = {};
  /** @type {Record<string, GPUBuffer> | null} */
  #arena = null;
  /** @type {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number, K: number) => [number, number] }[] | null} */
  #steps = null;
  #capacity = 0;
  #params = new Uint32Array(4);
  #idsHost;
  #posHost;
  #destroyed = false;
  /** @type {{ message: string | null }} */
  #loss;

  /** @param {any} o */
  constructor(o) {
    this.#device = /** @type {GPUDevice} */ (o.device);
    this.#spec = /** @type {import('../modernbert.js').ModernBertSpec} */ (o.spec);
    this.#plan = /** @type {ReturnType<typeof planWeights>} */ (o.plan);
    this.#w = o.weights;
    this.#stats = /** @type {EncoderStats} */ (o.stats);
    this.#make = o.alloc.make;
    this.#free = o.alloc.free;
    this.#owned = o.alloc.owned;
    this.#maxRows = o.maxRows;
    this.#maxTokens = Math.min(o.maxTokens, this.#spec.maxTokens);
    this.#posHost = new Uint32Array(this.#maxRows);
    this.#idsHost = new Uint32Array(0);
    this.#loss = lossOf(this.#device);
    this.#buildPipelines();
    this.#fixed.params = this.#make(256, UNIFORM | COPY_DST, 'per-sequence params');
    this.#fixed.pos = this.#make(this.#maxRows * 4, STORAGE | COPY_DST, '[OPT] positions');
    this.#fixed.rows = this.#make(this.#maxRows * this.#spec.H * 4, STORAGE | COPY_SRC, '[OPT] rows');
    this.#fixed.staging = this.#make(this.#maxRows * this.#spec.H * 4, MAP_READ | COPY_DST, 'readback');
    this.#grow(Math.min(o.initialTokens, this.#maxTokens));
  }

  /** The most tokens one sequence may have. */
  get maxTokens() {
    return this.#maxTokens;
  }

  /** @returns {Readonly<EncoderStats>} */
  get stats() {
    return { ...this.#stats, capacity: this.#capacity };
  }

  #buildPipelines() {
    const s = this.#spec;
    const p = this.#plan;
    const make = (/** @type {string} */ key, /** @type {string} */ code) => {
      const module = this.#device.createShaderModule({ code, label: key });
      this.#pipes[key] = this.#device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' }, label: key });
      this.#stats.pipelines += 1;
    };
    make('embed', embedLayerNormKernel({ H: s.H, eps: s.eps, dtype: p.embDtype, normOffset: 0, block: p.q8Block }));
    make('norm', layerNormKernel({ H: s.H, eps: s.eps, normOffset: 0 }));
    make('gemmQkv', gemmKernel({ N: 3 * s.H, K: s.H, wdtype: p.matDtype, residual: false, wOffset: 0 }));
    make('gemmWo', gemmKernel({ N: s.H, K: s.H, wdtype: p.matDtype, residual: true, wOffset: 0 }));
    make('gemmWi', gemmKernel({ N: 2 * s.I, K: s.H, wdtype: p.matDtype, residual: false, wOffset: 0 }));
    make('gemmWo2', gemmKernel({ N: s.H, K: s.I, wdtype: p.matDtype, residual: true, wOffset: 0 }));
    make('rope', ropeKernel({ H: s.H, heads: s.heads, headDim: s.headDim }));
    const scale = s.headDim ** -0.5;
    if (s.types.includes('full')) make('attnFull', attentionKernel({ H: s.H, headDim: s.headDim, window: null, scale }));
    if (s.types.includes('sliding')) make('attnSliding', attentionKernel({ H: s.H, headDim: s.headDim, window: s.window, scale }));
    make('geglu', gegluKernel({ I: s.I }));
    make('gather', gatherNormKernel({ H: s.H, eps: s.eps, normOffset: 0 }));
  }

  /** (Re)builds the arena for `tokens` and the bind groups over it. @param {number} tokens */
  #grow(tokens) {
    const s = this.#spec;
    if (this.#arena) for (const b of Object.values(this.#arena)) this.#free(b);
    const T = tokens;
    const half = s.headDim / 2;
    const f32 = 4;
    /** @type {Record<string, GPUBuffer>} */
    const a = {
      ids: this.#make(T * 4, STORAGE | COPY_DST, 'arena: ids'),
      x: this.#make(T * s.H * f32, STORAGE, 'arena: residual stream'),
      h: this.#make(T * s.H * f32, STORAGE, 'arena: normed'),
      qkv: this.#make(T * 3 * s.H * f32, STORAGE, 'arena: qkv'),
      att: this.#make(T * s.H * f32, STORAGE, 'arena: attention'),
      m: this.#make(T * 2 * s.I * f32, STORAGE, 'arena: mlp in'),
      g: this.#make(T * s.I * f32, STORAGE, 'arena: geglu'),
    };
    const bases = [...new Set(s.types.map((t) => s.ropeBase[t]))];
    /** @type {Map<number, { cos: GPUBuffer, sin: GPUBuffer }>} */
    const rope = new Map();
    for (const base of bases) {
      const table = ropeTables(T, s.headDim, base);
      const cos = this.#make(T * half * f32, STORAGE | COPY_DST, `arena: rope cos ${base}`);
      const sin = this.#make(T * half * f32, STORAGE | COPY_DST, `arena: rope sin ${base}`);
      this.#device.queue.writeBuffer(cos, 0, table.cos);
      this.#device.queue.writeBuffer(sin, 0, table.sin);
      a[`cos${base}`] = cos;
      a[`sin${base}`] = sin;
      rope.set(base, { cos, sin });
    }
    this.#arena = a;
    this.#capacity = T;
    this.#idsHost = new Uint32Array(T);
    this.#stats.arenaBytes = Object.values(a).reduce((n, b) => n + b.size, 0);

    const dev = this.#device;
    const P = { buffer: this.#fixed.params, offset: 0, size: 16 };
    const whole = (/** @type {GPUBuffer} */ b) => ({ buffer: b });
    const range = (/** @type {GPUBuffer} */ b, /** @type {number} */ offset, /** @type {number} */ size) => ({ buffer: b, offset, size });
    const group = (/** @type {string} */ pipe, /** @type {Record<number, GPUBindingResource>} */ entries) => {
      this.#stats.bindGroupsCreated += 1;
      return dev.createBindGroup({
        layout: this.#pipes[pipe].getBindGroupLayout(0),
        entries: Object.entries(entries).map(([binding, resource]) => ({ binding: Number(binding), resource })),
      });
    };
    const H = s.H;
    const normRange = (/** @type {number} */ slot) => range(this.#w.norm, slot * H * 4, H * 4);
    const mat = (/** @type {number} */ l, /** @type {string} */ which) => {
      const m = /** @type {{ offset: number, bytes: number }} */ (this.#plan.matrices.get(`${this.#plan.prefix}layers.${l}.${which}`));
      return range(this.#w.mat, m.offset, m.bytes);
    };
    const rows = (/** @type {number} */ L) => [L, 1];
    const tiles = (/** @type {number} */ N) => (/** @type {number} */ L) => [Math.ceil(N / 64), Math.ceil(L / 64)];
    /** @type {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number, K: number) => [number, number] }[]} */
    const steps = [];
    const step = (/** @type {string} */ pipe, /** @type {Record<number, GPUBindingResource>} */ entries, /** @type {(L: number, K: number) => number[]} */ grid) => {
      steps.push({ pipe: this.#pipes[pipe], group: group(pipe, entries), grid: /** @type {any} */ (grid) });
    };

    const embedEntries = { 0: P, 1: whole(a.ids), 2: whole(this.#w.emb), 4: normRange(0), 5: whole(a.x) };
    if (this.#plan.embDtype === 'q8') Object.assign(embedEntries, { 3: whole(this.#w.scale) });
    step('embed', embedEntries, rows);
    for (let l = 0; l < s.layers; l += 1) {
      const kind = s.types[l];
      const r = /** @type {{ cos: GPUBuffer, sin: GPUBuffer }} */ (rope.get(s.ropeBase[kind]));
      if (l > 0) step('norm', { 0: P, 1: whole(a.x), 2: normRange(l), 3: whole(a.h) }, rows);
      step('gemmQkv', { 0: P, 1: whole(l > 0 ? a.h : a.x), 2: mat(l, 'attn.Wqkv.weight'), 3: whole(a.qkv) }, tiles(3 * H));
      step('rope', { 0: P, 1: whole(a.qkv), 2: whole(r.cos), 3: whole(r.sin) }, (L) => grid1d(Math.ceil((L * 2 * s.heads * (s.headDim / 2)) / 64)));
      step(kind === 'full' ? 'attnFull' : 'attnSliding', { 0: P, 1: whole(a.qkv), 2: whole(a.att) }, (L) => [Math.ceil(L / 16), s.heads]);
      step('gemmWo', { 0: P, 1: whole(a.att), 2: mat(l, 'attn.Wo.weight'), 3: whole(a.x) }, tiles(H));
      step('norm', { 0: P, 1: whole(a.x), 2: normRange(s.layers + l), 3: whole(a.h) }, rows);
      step('gemmWi', { 0: P, 1: whole(a.h), 2: mat(l, 'mlp.Wi.weight'), 3: whole(a.m) }, tiles(2 * s.I));
      step('geglu', { 0: P, 1: whole(a.m), 2: whole(a.g) }, (L) => grid1d(Math.ceil((L * s.I) / 64)));
      step('gemmWo2', { 0: P, 1: whole(a.g), 2: mat(l, 'mlp.Wo.weight'), 3: whole(a.x) }, tiles(H));
    }
    step('gather', { 0: P, 1: whole(this.#fixed.pos), 2: whole(a.x), 3: normRange(2 * s.layers), 4: whole(this.#fixed.rows) }, (_L, K) => [K, 1]);
    this.#steps = steps;
  }

  /**
   * Runs the encoder on each sequence (one command buffer each) and returns the final-normed
   * [OPT] rows of all of them, in order: Float32Array of (Σ K) × H.
   * @param {Sequence[]} sequences
   * @returns {Promise<Float32Array>}
   */
  async run(sequences) {
    if (this.#destroyed) throw new Error('the encoder was destroyed');
    if (this.#loss.message) throw new Error(`the GPU device was lost: ${this.#loss.message}`);
    const s = this.#spec;
    let need = 0;
    let rowsTotal = 0;
    for (const q of sequences) {
      if (q.ids.length > this.#maxTokens) {
        const error = new Error(`The request needs ${q.ids.length} tokens, above the limit of ${this.#maxTokens}.`);
        error.name = 'QuotaExceededError';
        throw error;
      }
      need = Math.max(need, q.ids.length);
      rowsTotal += q.positions.length;
    }
    if (rowsTotal > this.#maxRows) throw new RangeError(`${rowsTotal} [OPT] rows in one run, above ${this.#maxRows}`);
    if (need > this.#capacity) {
      let T = this.#capacity;
      while (T < need) T *= 2;
      this.#grow(Math.min(T, this.#maxTokens));
    }
    const dev = this.#device;
    const steps = /** @type {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number, K: number) => [number, number] }[]} */ (this.#steps);
    const arena = /** @type {Record<string, GPUBuffer>} */ (this.#arena);
    let base = 0;
    for (let i = 0; i < sequences.length; i += 1) {
      const q = sequences[i];
      const L = q.ids.length;
      const K = q.positions.length;
      this.#params[0] = L;
      this.#params[1] = K;
      this.#params[2] = base;
      dev.queue.writeBuffer(this.#fixed.params, 0, this.#params);
      this.#idsHost.set(q.ids);
      dev.queue.writeBuffer(arena.ids, 0, this.#idsHost, 0, L);
      this.#posHost.set(q.positions);
      dev.queue.writeBuffer(this.#fixed.pos, 0, this.#posHost, 0, K);
      const enc = dev.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (const st of steps) {
        const [x, y] = st.grid(L, K);
        pass.setPipeline(st.pipe);
        pass.setBindGroup(0, st.group);
        pass.dispatchWorkgroups(x, y);
      }
      pass.end();
      base += K;
      if (i === sequences.length - 1) enc.copyBufferToBuffer(this.#fixed.rows, 0, this.#fixed.staging, 0, base * s.H * 4);
      dev.queue.submit([enc.finish()]);
      this.#stats.submits += 1;
      this.#stats.sequences += 1;
      // At most MAX_IN_FLIGHT command buffers queued: WebKit neither joins command buffers nor
      // passes, and a long run of submits can stall its queue (ROADMAP §6.2, decision 9).
      if ((i + 1) % MAX_IN_FLIGHT === 0 && i + 1 < sequences.length) await dev.queue.onSubmittedWorkDone();
    }
    const bytes = base * s.H * 4;
    await this.#fixed.staging.mapAsync(MAP_MODE_READ, 0, bytes);
    const out = new Float32Array(base * s.H);
    out.set(new Float32Array(this.#fixed.staging.getMappedRange(0, bytes)));
    this.#fixed.staging.unmap();
    if (this.#loss.message) throw new Error(`the GPU device was lost: ${this.#loss.message}`);
    return out;
  }

  /**
   * GPU time per kernel for one sequence (diagnostics; needs the device's `timestamp-query`
   * feature): each step runs in its own pass between two timestamps. Returns { name: ms } summed
   * over the layers. Allocates, so never on the decision path.
   * @param {Sequence} q
   * @returns {Promise<Record<string, number>>}
   */
  async profile(q) {
    const dev = this.#device;
    if (!dev.features.has('timestamp-query')) throw new Error('profile() needs a device with the timestamp-query feature');
    await this.run([q]); // sizes the arena and fills the params
    const steps = /** @type {any[]} */ (this.#steps);
    const n = steps.length;
    const set = dev.createQuerySet({ type: 'timestamp', count: 2 * n });
    const resolve = dev.createBuffer({ size: 16 * n, usage: 0x200 | COPY_SRC });
    const read = dev.createBuffer({ size: 16 * n, usage: MAP_READ | COPY_DST });
    const enc = dev.createCommandEncoder();
    steps.forEach((st, i) => {
      const pass = enc.beginComputePass({ timestampWrites: { querySet: set, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } });
      const [x, y] = st.grid(q.ids.length, q.positions.length);
      pass.setPipeline(st.pipe);
      pass.setBindGroup(0, st.group);
      pass.dispatchWorkgroups(x, y);
      pass.end();
    });
    enc.resolveQuerySet(set, 0, 2 * n, resolve, 0);
    enc.copyBufferToBuffer(resolve, 0, read, 0, 16 * n);
    dev.queue.submit([enc.finish()]);
    await read.mapAsync(MAP_MODE_READ);
    const t = new BigUint64Array(read.getMappedRange().slice(0));
    read.unmap();
    for (const b of [read, resolve]) b.destroy();
    set.destroy();
    /** @type {Record<string, number>} */
    const out = {};
    steps.forEach((st, i) => {
      const name = st.pipe.label || `step${i}`;
      out[name] = (out[name] ?? 0) + Number(t[2 * i + 1] - t[2 * i]) / 1e6;
    });
    return out;
  }

  /**
   * The weight buffers as the GPU holds them, read back (tests: the streamed load must give the
   * same bytes as the file). Not for production use: it allocates staging buffers.
   * @returns {Promise<Record<string, Uint8Array>>}
   */
  async readWeights() {
    /** @type {Record<string, Uint8Array>} */
    const out = {};
    for (const [name, buffer] of Object.entries(this.#w)) {
      const staging = this.#device.createBuffer({ size: buffer.size, usage: MAP_READ | COPY_DST });
      const enc = this.#device.createCommandEncoder();
      enc.copyBufferToBuffer(buffer, 0, staging, 0, buffer.size);
      this.#device.queue.submit([enc.finish()]);
      await staging.mapAsync(MAP_MODE_READ);
      out[name] = new Uint8Array(staging.getMappedRange().slice(0));
      staging.unmap();
      staging.destroy();
    }
    return out;
  }

  /** Where each weight tensor sits in the weight buffers (tests). */
  get layout() {
    return this.#plan;
  }

  /** Frees every GPU buffer of the encoder (weights, arena, fixed buffers). Idempotent. */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    for (const b of [...this.#owned]) this.#free(b);
    this.#arena = null;
    this.#steps = null;
  }
}
