// The Qwen3.5 hybrid decoder on WebGPU (GLiDE-0.8B, GLiDE-2B): see ../qwen35.js for the network and
// ./decoder-kernels.js for the kernels. Same plan as the encoder (encoder.js): the weights streamed
// once from the safetensors file (blocks verified against the manifest), a static arena of activations
// sized for the longest sequence seen (grown by doubling), every bind group made when the arena is,
// one command buffer per sequence, and nothing allocated per decision. The embedding table always stays
// off the GPU (C-03): 248,320 rows of 2 to 4 KiB, of which a sequence reads a few hundred; its rows are
// read from the stored file for each sequence. run() returns the final-normed state of each sequence's
// last token (H floats per sequence), which the GLiDE readout reads.

import { blocksOf } from '../blocks.js';
import { widenBf16, fromHalfBits } from '../half.js';
import { verifiedBlocks } from '../integrity.js';
import { ropeTables } from '../math.js';
import { decoderTokenFloats, planDecoderWeights } from '../qwen35.js';
import { readSafetensors } from '../safetensors.js';
import { attentionGqaKernel, convSiluKernel, deltaRuleKernel, gatedNormKernel, headNormRopeKernel, l2normKernel, rmsNormKernel, widenRowsKernel } from './decoder-kernels.js';
import { DRAIN_EVERY, MAX_IN_FLIGHT, UPLOAD_BLOCK } from './encoder.js';
import { gemmKernel, grid1d } from './kernels.js';

const STORAGE = 0x80;
const UNIFORM = 0x40;
const COPY_DST = 0x08;
const COPY_SRC = 0x04;
const MAP_READ = 0x01;
const MAP_MODE_READ = 0x01;
const MAX_BINDING = 128 * 1024 * 1024;

/** 16-bit or 32-bit floats of a tensor piece, as F32 bytes. @param {string} dtype @param {Uint8Array} bytes */
function widen(dtype, bytes) {
  if (dtype === 'F32') return bytes;
  if (dtype === 'BF16') return widenBf16(bytes);
  const out = new Float32Array(bytes.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = fromHalfBits(bytes[2 * i] | (bytes[2 * i + 1] << 8));
  return new Uint8Array(out.buffer);
}

/**
 * @typedef {object} DecoderStats
 * @property {number} buffersCreated
 * @property {number} bindGroupsCreated
 * @property {number} pipelines
 * @property {number} liveBytes bytes of every GPUBuffer still alive
 * @property {number} weightBytes
 * @property {number} arenaBytes
 * @property {number} capacity tokens the arena holds
 * @property {number} sequences
 * @property {number} submits
 * @property {number} uploadWrites
 * @property {boolean} embeddingsOffGpu always true
 */

/**
 * Loads the decoder from a safetensors stream onto a GPU device.
 * @param {object} o
 * @param {GPUDevice} o.device
 * @param {import('../qwen35.js').Qwen35Spec} o.spec
 * @param {import('../blocks.js').ByteSource} o.source the weights file
 * @param {any} [o.manifest] the block manifest: every block is checked by SHA-256 on the way
 * @param {(table: { offset: number, rowBytes: number, rows: number, dtype: string, scale: null }) => { read(ids: ArrayLike<number>, out: Uint8Array, outScale: null): Promise<void> | void, close?(): void } | null} o.embeddingRows
 *   the reader of the embedding rows, from the stored file (required: the table never goes to the GPU)
 * @param {(fraction: number) => void} [o.onProgress]
 * @param {number} [o.maxTokens] the most tokens of one sequence (the device's band may set it lower)
 * @param {number} [o.initialTokens]
 * @param {number} [o.maxRows] sequences one run may hold
 * @param {Partial<DecoderStats>} [o.stats]
 * @returns {Promise<{ decoder: WebGpuDecoder, metadata: Record<string, string> }>}
 */
export async function loadWebGpuDecoder({ device, spec, source, manifest, embeddingRows, onProgress, maxTokens = spec.maxTokens, initialTokens = 256, maxRows = 64, stats: given }) {
  const stats = /** @type {DecoderStats} */ (Object.assign(given ?? {}, { buffersCreated: 0, bindGroupsCreated: 0, pipelines: 0, liveBytes: 0, weightBytes: 0, arenaBytes: 0, capacity: 0, sequences: 0, submits: 0, uploadWrites: 0, embeddingsOffGpu: true }));
  /** @type {Set<GPUBuffer>} */
  const owned = new Set();
  const make = (/** @type {number} */ size, /** @type {number} */ usage, /** @type {string} */ label) => {
    const padded = Math.max(16, Math.ceil(size / 16) * 16);
    const buffer = device.createBuffer({ size: padded, usage, label });
    stats.buffersCreated += 1;
    stats.liveBytes += padded;
    owned.add(buffer);
    return buffer;
  };
  const free = (/** @type {GPUBuffer} */ buffer) => {
    if (!owned.delete(buffer)) return;
    stats.liveBytes -= buffer.size;
    buffer.destroy();
  };
  const maxChunk = Math.min(device.limits?.maxStorageBufferBindingSize ?? MAX_BINDING, device.limits?.maxBufferSize ?? MAX_BINDING);
  /** @type {ReturnType<typeof planDecoderWeights> | null} */
  let plan = null;
  /** @type {ReturnType<typeof embeddingRows>} */
  let rows = null;
  /** @type {Record<string, GPUBuffer>} */
  const weights = {};
  /** @type {Record<string, string>} */
  let metadata = {};
  /** Pieces of tensors off the 4-byte grid, gathered on the host. @type {Map<string, Uint8Array>} */
  const staged = new Map();
  let total = 0;
  let delivered = 0;
  let sinceDrain = 0;

  const blocks = manifest ? verifiedBlocks(source, manifest) : blocksOf(source, UPLOAD_BLOCK);
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  try {
    await readSafetensors(blocks, {
      header(h) {
        const pl = planDecoderWeights(spec, h, { maxChunk });
        rows = embeddingRows?.({ offset: h.dataOffset + pl.emb.begin, rowBytes: pl.emb.bytes / spec.vocab, rows: spec.vocab, dtype: pl.embDtype, scale: null }) ?? null;
        if (!rows) throw Object.assign(new Error('The decoder reads its embedding rows from the stored weights, and no reader was given.'), { name: 'NotSupportedError' });
        for (const c of pl.chunks) weights[c.name] = make(c.bytes, STORAGE | COPY_DST, `weights: layer matrices (${c.name})`);
        weights.vec = make(pl.vectorBytes, STORAGE | COPY_DST, 'weights: vectors');
        stats.weightBytes = stats.liveBytes;
        for (const t of h.tensors) {
          const m = pl.matrices.get(t.name);
          if (m && (t.begin % 4 !== 0 || t.bytes % 4 !== 0)) staged.set(t.name, new Uint8Array(Math.ceil(t.bytes / 4) * 4));
        }
        metadata = h.metadata;
        total = h.dataOffset + h.dataBytes;
        delivered = h.dataOffset;
        plan = pl;
      },
      async data(t, bytes, within) {
        delivered += bytes.length;
        const pl = /** @type {NonNullable<typeof plan>} */ (plan);
        const m = pl.matrices.get(t.name);
        const v = pl.vectors.get(t.name);
        const stage = staged.get(t.name);
        if (stage && m) {
          stage.set(bytes, within);
          if (within + bytes.length === t.bytes) {
            device.queue.writeBuffer(weights[m.buffer], m.offset, stage);
            stats.uploadWrites += 1;
            staged.delete(t.name);
          }
        } else if (m) {
          if (bytes.length % 4 !== 0 || within % 4 !== 0) throw new RangeError(`${t.name}: a piece of ${bytes.length} bytes at ${within} is not 4-byte aligned`);
          for (let at = 0; at < bytes.length; at += UPLOAD_BLOCK) {
            const n = Math.min(UPLOAD_BLOCK, bytes.length - at);
            device.queue.writeBuffer(weights[m.buffer], m.offset + within + at, bytes, at, n);
            stats.uploadWrites += 1;
            sinceDrain += n;
            if (sinceDrain >= DRAIN_EVERY) {
              sinceDrain = 0;
              await device.queue.onSubmittedWorkDone();
            }
          }
        } else if (v) {
          const size = t.dtype === 'F32' ? 4 : 2;
          if (bytes.length % size !== 0 || within % size !== 0) throw new RangeError(`${t.name}: a piece of ${bytes.length} bytes at ${within} splits a value`);
          device.queue.writeBuffer(weights.vec, v.offset + (within / size) * 4, widen(t.dtype, bytes));
          stats.uploadWrites += 1;
        }
        // The embedding table and the tensors outside the language model: checked on the way, not uploaded.
        onProgress?.(total ? delivered / total : 0);
      },
    });
    await device.queue.onSubmittedWorkDone();
  } catch (error) {
    for (const b of [...owned]) free(b);
    /** @type {any} */ (rows)?.close?.();
    await device.popErrorScope().catch(() => null);
    await device.popErrorScope().catch(() => null);
    throw error;
  }
  const validation = await device.popErrorScope();
  const oom = await device.popErrorScope();
  if (validation || oom) {
    for (const b of [...owned]) free(b);
    /** @type {any} */ (rows)?.close?.();
    throw Object.assign(new Error(`WebGPU error while loading the weights: ${(oom ?? validation)?.message}`), oom ? { name: 'GPUOutOfMemoryError' } : {});
  }
  const decoder = new WebGpuDecoder({ device, spec, plan, weights, stats, make, free, owned, rows, maxTokens, initialTokens, maxRows });
  return { decoder, metadata };
}

export class WebGpuDecoder {
  #device;
  /** @type {import('../qwen35.js').Qwen35Spec} */
  #spec;
  /** @type {ReturnType<typeof planDecoderWeights>} */
  #plan;
  #w;
  /** @type {DecoderStats} */
  #stats;
  #make;
  #free;
  /** @type {Set<GPUBuffer>} */
  #owned;
  #rows;
  #rowBytes;
  #maxTokens;
  #maxRows;
  /** @type {Record<string, GPUComputePipeline>} */
  #pipes = {};
  /** @type {Record<string, GPUBuffer>} */
  #fixed = {};
  /** @type {Record<string, GPUBuffer> | null} */
  #arena = null;
  /** @type {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number) => number[] }[]} */
  #steps = [];
  #capacity = 0;
  #params = new Uint32Array(4);
  #embHost = new Uint8Array(0);
  #destroyed = false;
  /** @type {string | null} */
  #lost = null;

  /** @param {any} o */
  constructor(o) {
    this.#device = /** @type {GPUDevice} */ (o.device);
    this.#spec = o.spec;
    this.#plan = o.plan;
    this.#w = o.weights;
    this.#stats = o.stats;
    this.#make = o.make;
    this.#free = o.free;
    this.#owned = o.owned;
    this.#rows = o.rows;
    this.#rowBytes = this.#plan.emb.bytes / this.#spec.vocab;
    this.#maxRows = o.maxRows;
    const s = this.#spec;
    // The widest arena buffer must fit in one binding (WebGPU's default limits: 128 MiB).
    const binding = Math.min(this.#device.limits?.maxStorageBufferBindingSize ?? MAX_BINDING, this.#device.limits?.maxBufferSize ?? MAX_BINDING);
    const widest = Math.max(...Object.values(decoderTokenFloats(s)));
    this.#maxTokens = Math.min(o.maxTokens, s.maxTokens, Math.floor(binding / (4 * widest)), Math.floor(binding / this.#rowBytes));
    this.#device.lost?.then((info) => {
      this.#lost = info?.message || 'device lost';
    });
    this.#buildPipelines();
    this.#fixed.params = this.#make(256, UNIFORM | COPY_DST, 'per-sequence params');
    this.#fixed.out = this.#make(this.#maxRows * s.H * 4, STORAGE | COPY_SRC, 'last-token rows');
    this.#fixed.staging = this.#make(this.#maxRows * s.H * 4, MAP_READ | COPY_DST, 'readback');
    this.#grow(Math.min(o.initialTokens, this.#maxTokens));
  }

  /** The most tokens one sequence may have. */
  get maxTokens() {
    return this.#maxTokens;
  }

  /** @returns {Readonly<DecoderStats>} */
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
    const w = p.matDtype;
    const gemm = (/** @type {string} */ key, /** @type {number} */ N, /** @type {number} */ K, /** @type {object} */ more = {}) => make(key, gemmKernel({ N, K, wdtype: w, residual: false, wOffset: 0, ...more }));
    make('embed', widenRowsKernel({ H: s.H, dtype: p.embDtype }));
    make('norm', rmsNormKernel({ H: s.H, eps: s.eps }));
    make('normLast', rmsNormKernel({ H: s.H, eps: s.eps, last: true }));
    gemm('gate', s.I, s.H, { act: 'silu' });
    gemm('up', s.I, s.H, { mul: true });
    gemm('down', s.H, s.I, { residual: true });
    if (s.types.includes('linear')) {
      gemm('inQkv', s.convDim, s.H);
      gemm('inZ', s.nv * s.dv, s.H);
      gemm('inAB', s.nv, s.H);
      gemm('outLin', s.H, s.nv * s.dv, { residual: true });
      make('conv', convSiluKernel({ C: s.convDim, K: s.convK }));
      make('l2', l2normKernel({ C: s.convDim, nk: s.nk, dk: s.dk, scale: 1 / Math.sqrt(s.dk) }));
      make('delta', deltaRuleKernel({ C: s.convDim, nk: s.nk, nv: s.nv, dk: s.dk, dv: s.dv }));
      make('gnorm', gatedNormKernel({ nv: s.nv, dv: s.dv, eps: s.eps }));
    }
    if (s.types.includes('full')) {
      const qWidth = s.heads * s.headDim * (s.gate ? 2 : 1);
      gemm('q', qWidth, s.H);
      gemm('kv', s.kvHeads * s.headDim, s.H);
      gemm('outFull', s.H, s.heads * s.headDim, { residual: true });
      make('qNorm', headNormRopeKernel({ heads: s.heads, headDim: s.headDim, rotary: s.rotary, srcStride: qWidth, srcHeadStride: s.headDim * (s.gate ? 2 : 1), eps: s.eps }));
      make('kNorm', headNormRopeKernel({ heads: s.kvHeads, headDim: s.headDim, rotary: s.rotary, srcStride: s.kvHeads * s.headDim, srcHeadStride: s.headDim, eps: s.eps }));
      make('attn', attentionGqaKernel({ heads: s.heads, kvHeads: s.kvHeads, headDim: s.headDim, scale: 1 / Math.sqrt(s.headDim), gate: s.gate }));
    }
  }

  /** (Re)builds the arena for `tokens` and the bind groups over it. @param {number} tokens */
  #grow(tokens) {
    const s = this.#spec;
    if (this.#arena) for (const b of Object.values(this.#arena)) this.#free(b);
    const T = tokens;
    const floats = decoderTokenFloats(s);
    /** @type {Record<string, GPUBuffer>} */
    const a = {};
    for (const [name, width] of Object.entries(floats)) a[name] = this.#make(T * width * 4, STORAGE, `arena: ${name}`);
    a.embRows = this.#make(Math.ceil((T * this.#rowBytes) / 4) * 4, STORAGE | COPY_DST, 'arena: embedding rows');
    this.#embHost = new Uint8Array(Math.ceil((T * this.#rowBytes) / 4) * 4);
    const half = s.rotary / 2;
    if (half > 0) {
      const table = ropeTables(T, s.rotary, s.ropeTheta);
      a.cos = this.#make(T * half * 4, STORAGE | COPY_DST, 'arena: rope cos');
      a.sin = this.#make(T * half * 4, STORAGE | COPY_DST, 'arena: rope sin');
      this.#device.queue.writeBuffer(a.cos, 0, table.cos);
      this.#device.queue.writeBuffer(a.sin, 0, table.sin);
    }
    this.#arena = a;
    this.#capacity = T;
    this.#stats.arenaBytes = Object.values(a).reduce((n, b) => n + b.size, 0);

    const dev = this.#device;
    const P = { buffer: this.#fixed.params, offset: 0, size: 16 };
    const whole = (/** @type {GPUBuffer} */ b) => ({ buffer: b });
    const pfx = this.#plan.prefix;
    const mat = (/** @type {number} */ l, /** @type {string} */ name) => {
      const m = /** @type {{ buffer: string, offset: number, bytes: number }} */ (this.#plan.matrices.get(`${pfx}layers.${l}.${name}`));
      return { buffer: this.#w[m.buffer], offset: m.offset, size: m.bytes };
    };
    const vec = (/** @type {string} */ name) => {
      const v = /** @type {{ offset: number, count: number }} */ (this.#plan.vectors.get(`${pfx}${name}`));
      return { buffer: this.#w.vec, offset: v.offset, size: Math.max(16, v.count * 4) };
    };
    /** @type {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number) => number[] }[]} */
    const steps = [];
    const step = (/** @type {string} */ pipe, /** @type {Record<number, GPUBindingResource>} */ entries, /** @type {(L: number) => number[]} */ grid) => {
      this.#stats.bindGroupsCreated += 1;
      const group = dev.createBindGroup({
        layout: this.#pipes[pipe].getBindGroupLayout(0),
        entries: Object.entries(entries).map(([binding, resource]) => ({ binding: Number(binding), resource })),
      });
      steps.push({ pipe: this.#pipes[pipe], group, grid });
    };
    const tiles = (/** @type {number} */ N) => (/** @type {number} */ L) => [Math.ceil(N / 64), Math.ceil(L / 64)];
    const perRow = (/** @type {number} */ L) => [L, 1];
    const flat = (/** @type {number} */ width) => (/** @type {number} */ L) => grid1d(Math.ceil((L * width) / 64));

    step('embed', { 0: P, 1: whole(a.embRows), 2: whole(a.x) }, flat(s.H));
    for (let l = 0; l < s.layers; l += 1) {
      const n = `layers.${l}.`;
      step('norm', { 0: P, 1: whole(a.x), 2: vec(`${n}input_layernorm.weight`), 3: whole(a.h) }, perRow);
      if (s.types[l] === 'linear') {
        step('inQkv', { 0: P, 1: whole(a.h), 2: mat(l, 'linear_attn.in_proj_qkv.weight'), 3: whole(a.big) }, tiles(s.convDim));
        step('inZ', { 0: P, 1: whole(a.h), 2: mat(l, 'linear_attn.in_proj_z.weight'), 3: whole(a.z) }, tiles(s.nv * s.dv));
        step('inAB', { 0: P, 1: whole(a.h), 2: mat(l, 'linear_attn.in_proj_a.weight'), 3: whole(a.a) }, tiles(s.nv));
        step('inAB', { 0: P, 1: whole(a.h), 2: mat(l, 'linear_attn.in_proj_b.weight'), 3: whole(a.b) }, tiles(s.nv));
        step('conv', { 0: P, 1: whole(a.big), 2: vec(`${n}linear_attn.conv1d.weight`), 3: whole(a.conv) }, flat(s.convDim));
        step('l2', { 0: P, 1: whole(a.conv) }, (L) => [L, 2 * s.nk]);
        step('delta', { 0: P, 1: whole(a.conv), 2: whole(a.a), 3: whole(a.b), 4: vec(`${n}linear_attn.A_log`), 5: vec(`${n}linear_attn.dt_bias`), 6: whole(a.o) }, () => [s.nv, s.dv / 32]);
        step('gnorm', { 0: P, 1: whole(a.o), 2: whole(a.z), 3: vec(`${n}linear_attn.norm.weight`) }, (L) => [L, s.nv]);
        step('outLin', { 0: P, 1: whole(a.o), 2: mat(l, 'linear_attn.out_proj.weight'), 3: whole(a.x) }, tiles(s.H));
      } else {
        const qWidth = s.heads * s.headDim * (s.gate ? 2 : 1);
        step('q', { 0: P, 1: whole(a.h), 2: mat(l, 'self_attn.q_proj.weight'), 3: whole(a.big) }, tiles(qWidth));
        step('kv', { 0: P, 1: whole(a.h), 2: mat(l, 'self_attn.k_proj.weight'), 3: whole(a.kraw) }, tiles(s.kvHeads * s.headDim));
        step('kv', { 0: P, 1: whole(a.h), 2: mat(l, 'self_attn.v_proj.weight'), 3: whole(a.vraw) }, tiles(s.kvHeads * s.headDim));
        // Normed and rotated queries in `conv`, keys in `z` (free in a full-attention layer).
        step('qNorm', { 0: P, 1: whole(a.big), 2: vec(`${n}self_attn.q_norm.weight`), 3: whole(a.conv), 4: whole(a.cos), 5: whole(a.sin) }, (L) => [L, s.heads]);
        step('kNorm', { 0: P, 1: whole(a.kraw), 2: vec(`${n}self_attn.k_norm.weight`), 3: whole(a.z), 4: whole(a.cos), 5: whole(a.sin) }, (L) => [L, s.kvHeads]);
        step('attn', { 0: P, 1: whole(a.conv), 2: whole(a.z), 3: whole(a.vraw), 4: whole(a.big), 5: whole(a.o) }, (L) => [Math.ceil(L / 8), s.heads]);
        step('outFull', { 0: P, 1: whole(a.o), 2: mat(l, 'self_attn.o_proj.weight'), 3: whole(a.x) }, tiles(s.H));
      }
      step('norm', { 0: P, 1: whole(a.x), 2: vec(`${n}post_attention_layernorm.weight`), 3: whole(a.h) }, perRow);
      step('gate', { 0: P, 1: whole(a.h), 2: mat(l, 'mlp.gate_proj.weight'), 3: whole(a.m) }, tiles(s.I));
      step('up', { 0: P, 1: whole(a.h), 2: mat(l, 'mlp.up_proj.weight'), 3: whole(a.m) }, tiles(s.I));
      step('down', { 0: P, 1: whole(a.m), 2: mat(l, 'mlp.down_proj.weight'), 3: whole(a.x) }, tiles(s.H));
    }
    step('normLast', { 0: P, 1: whole(a.x), 2: vec('norm.weight'), 3: whole(this.#fixed.out) }, () => [1, 1]);
    this.#steps = steps;
  }

  /**
   * Runs the decoder on each sequence (one command buffer each) and returns the final-normed state of
   * each sequence's last token, in order: Float32Array of n × H.
   * @param {{ ids: ArrayLike<number> }[]} sequences
   * @returns {Promise<Float32Array>}
   */
  async run(sequences) {
    if (this.#destroyed) throw new Error('the decoder was destroyed');
    if (this.#lost) throw new Error(`the GPU device was lost: ${this.#lost}`);
    if (sequences.length > this.#maxRows) throw new RangeError(`${sequences.length} sequences in one run, above ${this.#maxRows}`);
    const s = this.#spec;
    let need = 0;
    for (const q of sequences) {
      if (q.ids.length === 0) throw new RangeError('an empty sequence');
      if (q.ids.length > this.#maxTokens) {
        const error = new Error(`The request needs ${q.ids.length} tokens, above the limit of ${this.#maxTokens}.`);
        error.name = 'QuotaExceededError';
        throw error;
      }
      need = Math.max(need, q.ids.length);
    }
    if (need > this.#capacity) {
      let T = Math.max(1, this.#capacity);
      while (T < need) T *= 2;
      this.#grow(Math.min(T, this.#maxTokens));
    }
    const dev = this.#device;
    const arena = /** @type {Record<string, GPUBuffer>} */ (this.#arena);
    for (let i = 0; i < sequences.length; i += 1) {
      const L = sequences[i].ids.length;
      this.#params[0] = L;
      this.#params[1] = 1;
      this.#params[2] = i;
      this.#params[3] = 0;
      dev.queue.writeBuffer(this.#fixed.params, 0, this.#params);
      const n = L * this.#rowBytes;
      await this.#rows.read(sequences[i].ids, this.#embHost.subarray(0, n), null);
      dev.queue.writeBuffer(arena.embRows, 0, this.#embHost, 0, Math.ceil(n / 4) * 4);
      const enc = dev.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (const st of this.#steps) {
        const [x, y = 1] = st.grid(L);
        pass.setPipeline(st.pipe);
        pass.setBindGroup(0, st.group);
        pass.dispatchWorkgroups(x, y);
      }
      pass.end();
      if (i === sequences.length - 1) enc.copyBufferToBuffer(this.#fixed.out, 0, this.#fixed.staging, 0, sequences.length * s.H * 4);
      dev.queue.submit([enc.finish()]);
      this.#stats.submits += 1;
      this.#stats.sequences += 1;
      if ((i + 1) % MAX_IN_FLIGHT === 0 && i + 1 < sequences.length) await dev.queue.onSubmittedWorkDone();
    }
    const bytes = sequences.length * s.H * 4;
    await this.#fixed.staging.mapAsync(MAP_MODE_READ, 0, bytes);
    const out = new Float32Array(sequences.length * s.H);
    out.set(new Float32Array(this.#fixed.staging.getMappedRange(0, bytes)));
    this.#fixed.staging.unmap();
    if (this.#lost) throw new Error(`the GPU device was lost: ${this.#lost}`);
    return out;
  }

  /** Frees every GPU buffer of the decoder and closes the embedding reader. Idempotent. */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    for (const b of [...this.#owned]) this.#free(b);
    this.#arena = null;
    this.#steps = [];
    this.#rows?.close?.();
  }
}
