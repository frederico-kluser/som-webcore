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
import { fromHalfBits, widenBf16 } from '../half.js';
import { verifiedBlocks } from '../integrity.js';
import { planLayaHead } from '../models/laya.js';
import { LAYER_MATRICES, MAX_CHUNK, planWeights } from '../modernbert.js';
import { ropeTables } from '../math.js';
import { readSafetensors } from '../safetensors.js';
import {
  addTypeKernel,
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
/** Option rows one sequence may have when the decision head runs on the GPU (Laya scores up to 16). */
export const HEAD_ROWS = 32;
/** The largest tensor the loader gathers on the host because it is off the 4-byte grid in the file. */
const STAGED_MAX = 16 << 20;

/**
 * F16 bytes widened to F32 bytes: norms and head vectors stored in F16 (Laya) are kept in F32 on the
 * GPU, where the kernels read them. Small tensors only (vectors of a few thousand values).
 * @param {Uint8Array} bytes
 */
function widenHalf(bytes) {
  const out = new Float32Array(bytes.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = fromHalfBits(bytes[2 * i] | (bytes[2 * i + 1] << 8));
  return new Uint8Array(out.buffer);
}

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
 * @property {boolean} [embeddingsOffGpu] the embedding table stays off the GPU (C-03)
 * @property {{ slots: number, slotBytes: number, layerLoads: number, streamedBytes: number }} [layerWindow]
 *   out of core (C-07): the window's slots and their size, the layers read into them and the bytes
 */

/**
 * Out of core (C-07): bytes of the weights file read at any offset (the store's reader of the stored
 * file); `close` frees what it holds.
 * @typedef {{ read(offset: number, into: Uint8Array): Promise<void> | void, close?(): void }} LayerSource
 */

/**
 * The window of layer slots (C-07): how many, the size of one, where each matrix (and its scales) sits
 * in a slot, the tensors that stay in the file, where each layer's tensors are in the file and in a
 * slot, and the slot buffers.
 * @typedef {object} LayerWindow
 * @property {number} count
 * @property {number} slotBytes
 * @property {Record<string, { offset: number, bytes: number, scaleOffset?: number, scaleBytes?: number }>} at
 * @property {Set<string>} streamed
 * @property {{ file: number, bytes: number, slot: number }[][]} reads
 * @property {GPUBuffer[]} slots
 */

/**
 * Where the embedding table sits in the weights file, for a reader of its rows (C-03).
 * @typedef {object} EmbeddingTable
 * @property {number} offset byte offset of row 0 in the file
 * @property {number} rowBytes
 * @property {number} rows
 * @property {'f32' | 'f16' | 'bf16' | 'q8'} dtype
 * @property {{ offset: number, rowBytes: number } | null} scale where the rows of an 8-bit table's scales sit
 */

/**
 * The rows of the embedding table, read off the GPU (C-03): `read` fills `out` with the rows of `ids`,
 * in order (and `outScale` with their scale rows, for an 8-bit table); `close` frees what it holds.
 * @typedef {{ read(ids: ArrayLike<number>, out: Uint8Array, outScale: Uint8Array | null): Promise<void> | void, close?(): void }} EmbeddingRows
 */

/**
 * @typedef {object} Sequence
 * @property {ArrayLike<number>} ids token ids, [CLS] … [OPT] option …
 * @property {ArrayLike<number>} positions index of each [OPT] in `ids`
 * @property {number} [qtype] the question type, for a head that embeds it (Laya)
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
 * @param {number} [o.maxChunk] the most bytes one matrix buffer holds (default and ceiling: the device's
 *   binding and buffer limits; tests set it lower to split a small model)
 * @param {'laya'} [o.head] a decision head that runs on the GPU after the encoder: then run() returns
 *   one logit per option instead of the [OPT] rows (Laya: type embedding, two transformer layers and
 *   the scorer, models/laya.js)
 * @param {(table: EmbeddingTable) => EmbeddingRows | null} [o.embeddingRows] the embedding table off the
 *   GPU (C-03): given where the table sits in the file, a reader of its rows — then the table takes no
 *   GPU memory, and before each sequence runs only its rows go up (the bytes still pass the manifest
 *   check while loading). Without it, or when it returns null, the table is on the GPU.
 * @param {LayerSource} [o.layerSource] out of core (C-07): the layer matrices stay in the file, read
 *   from here at every pass into a window of `layerSlots` buffers, one layer at a time — then the GPU
 *   holds the window instead of every layer. The bytes still pass the manifest check while loading.
 * @param {number} [o.layerSlots] the window: buffers of one layer's matrices each (default 1)
 * @returns {Promise<{ encoder: WebGpuEncoder, extra: Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>, metadata: Record<string, string> }>}
 */
export async function loadWebGpuEncoder({ device, spec, source, onProgress, maxRows = 16 * 26, initialTokens = 512, maxTokens = spec.maxTokens, manifest, stats: given, head, maxChunk: chunkCap, embeddingRows, layerSource, layerSlots = 1 }) {
  const stats = /** @type {EncoderStats} */ (Object.assign(given ?? {}, { buffersCreated: 0, bindGroupsCreated: 0, pipelines: 0, liveBytes: 0, weightBytes: 0, arenaBytes: 0, capacity: 0, sequences: 0, submits: 0, uploadWrites: 0 }));
  const alloc = allocator(device, stats);
  const maxChunk = Math.min(device.limits?.maxStorageBufferBindingSize ?? MAX_CHUNK, device.limits?.maxBufferSize ?? MAX_CHUNK, chunkCap ?? Infinity);
  /** @type {(ReturnType<typeof planWeights> & { head?: ReturnType<typeof planLayaHead> }) | null} */
  let plan = null;
  /** The embedding table's reader, when the table stays off the GPU (C-03). @type {EmbeddingRows | null} */
  let hostRows = null;
  /** Out of core (C-07): where each layer's matrices sit in the file and in a window slot. @type {LayerWindow | null} */
  let layerWin = null;
  /** @type {Record<string, GPUBuffer>} */
  const weights = {};
  /** @type {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} */
  const extra = new Map();
  /** @type {Record<string, string>} */
  let metadata = {};
  /** @type {Map<string, Uint8Array>} */
  const staged = new Map();
  let total = 0;
  let delivered = 0;
  let sinceDrain = 0;

  /**
   * Where a piece of a tensor goes; `widen`: F16 on the file, F32 on the GPU (offsets double).
   * @param {import('../safetensors.js').TensorInfo} t @param {number} within
   */
  const destination = (t, within) => {
    const pl = /** @type {NonNullable<typeof plan>} */ (plan);
    const widen = t.dtype === 'F16' || t.dtype === 'BF16';
    if (t.name === pl.emb.name) return hostRows ? null : { buffer: weights.emb, offset: within, widen: false };
    if (pl.scale && t.name === pl.scale.name) return hostRows ? null : { buffer: weights.scale, offset: within, widen: false };
    if (layerWin?.streamed.has(t.name)) return null;
    const sc = pl.scales.get(t.name);
    if (sc) return { buffer: weights[sc.buffer], offset: sc.offset + within, widen: false };
    const m = pl.matrices.get(t.name) ?? pl.head?.matrices.get(t.name);
    if (m) return { buffer: weights[m.buffer], offset: m.offset + within, widen: false };
    const slot = pl.norms.get(t.name);
    if (slot !== undefined) return { buffer: weights.norm, offset: slot * spec.H * 4 + (widen ? 2 * within : within), widen };
    const v = pl.head?.vectors.get(t.name);
    if (v) return { buffer: weights.hvec, offset: v.offset + (widen ? 2 * within : within), widen };
    return null;
  };

  // Blocks of the source, verified against the manifest when there is one. Tensor pieces inside a
  // block start and end on 4-byte boundaries when the tensors do (the data section starts at 8 + N
  // with N padded to 8), so each piece goes to the GPU straight from the block; the rare small tensor
  // off that grid is staged (see `staged`).
  const blocks = manifest ? verifiedBlocks(source, manifest) : blocksOf(source, UPLOAD_BLOCK);
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  try {
    await readSafetensors(blocks, {
      header(h) {
        if (h.dataOffset % 4 !== 0) throw new TypeError(`the data section starts at byte ${h.dataOffset}, not on a 4-byte boundary`);
        const pl = planWeights(spec, h, { maxChunk });
        // The table off the GPU (C-03): the caller reads its rows from the file, where it sits.
        hostRows = embeddingRows?.({
          offset: h.dataOffset + pl.emb.begin,
          rowBytes: pl.emb.bytes / spec.vocab,
          rows: spec.vocab,
          dtype: pl.embDtype,
          scale: pl.scale ? { offset: h.dataOffset + pl.scale.begin, rowBytes: pl.scale.bytes / spec.vocab } : null,
        }) ?? null;
        if (head === 'laya') {
          const hp = planLayaHead(spec, h, { maxChunk });
          pl.extra = pl.extra.filter((t) => !hp.matrices.has(t.name) && !hp.vectors.has(t.name));
          plan = Object.assign(pl, { head: hp });
        } else if (head !== undefined) {
          throw new TypeError(`unknown decision head ${head}`);
        } else {
          plan = pl;
        }
        metadata = h.metadata;
        total = h.dataOffset + h.dataBytes;
        if (layerSource) {
          const w = layerWindow(spec, pl, h, Math.max(1, Math.min(layerSlots, spec.layers)));
          w.slots = Array.from({ length: w.count }, (_, i) => alloc.make(w.slotBytes, STORAGE | COPY_DST | COPY_SRC, `weights: layer window ${i}`));
          layerWin = w;
        } else {
          for (const c of pl.chunks) weights[c.name] = alloc.make(c.bytes, STORAGE | COPY_DST | COPY_SRC, `weights: layer matrices (${c.name})`);
        }
        weights.norm = alloc.make(pl.normBytes, STORAGE | COPY_DST | COPY_SRC, 'weights: norms');
        if (!hostRows) for (const c of pl.embChunks) weights[c.name] = alloc.make(c.bytes, STORAGE | COPY_DST | COPY_SRC, `weights: token embeddings (${c.name})`);
        if (pl.scale && !hostRows) weights.scale = alloc.make(pl.scale.bytes, STORAGE | COPY_DST | COPY_SRC, 'weights: embedding scales');
        if (plan.head) {
          for (const c of plan.head.chunks) weights[c.name] = alloc.make(c.bytes, STORAGE | COPY_DST | COPY_SRC, `weights: head matrices (${c.name})`);
          weights.hvec = alloc.make(plan.head.vectorBytes, STORAGE | COPY_DST | COPY_SRC, 'weights: head vectors');
        }
        stats.weightBytes = stats.liveBytes;
        for (const t of plan.extra) extra.set(t.name, { dtype: t.dtype, shape: t.shape, bytes: new Uint8Array(t.bytes) });
        // A tensor that goes to the GPU as stored but does not sit on 4-byte boundaries in the file
        // (Laya's file ends with a 2-byte bias, which shifts the two tensors after it) is gathered on
        // the host and written once whole; only small tensors may need it.
        for (const t of h.tensors) {
          if (t.begin % 4 === 0 && t.bytes % 4 === 0) continue;
          const d = destination(t, 0);
          if (!d || d.widen) continue;
          if (t.bytes > STAGED_MAX) throw new RangeError(`${t.name}: ${t.bytes} bytes off the 4-byte grid; only tensors up to ${STAGED_MAX} bytes can be staged`);
          staged.set(t.name, new Uint8Array(Math.ceil(t.bytes / 4) * 4));
        }
        delivered = h.dataOffset;
      },
      async data(t, bytes, within) {
        delivered += bytes.length;
        const hostCopy = extra.get(t.name);
        const stage = staged.get(t.name);
        if (hostCopy) {
          hostCopy.bytes.set(bytes, within);
        } else if (stage) {
          stage.set(bytes, within);
          if (within + bytes.length === t.bytes) {
            const d = /** @type {{ buffer: GPUBuffer, offset: number }} */ (destination(t, 0));
            device.queue.writeBuffer(d.buffer, d.offset, stage);
            stats.uploadWrites += 1;
            staged.delete(t.name);
          }
        } else if (layerWin?.streamed.has(t.name)) {
          // Out of core: the bytes were checked against the manifest on the way; the passes read them.
        } else if (hostRows && (t.name === /** @type {NonNullable<typeof plan>} */ (plan).emb.name || t.name === /** @type {NonNullable<typeof plan>} */ (plan).scale?.name)) {
          // Off the GPU: the bytes were checked against the manifest on the way; nothing to write.
        } else if (t.name === /** @type {NonNullable<typeof plan>} */ (plan).emb.name && /** @type {NonNullable<typeof plan>} */ (plan).embChunks.length > 1) {
          // The embedding table in parts of whole rows: a piece that crosses a part boundary is split.
          const pl = /** @type {NonNullable<typeof plan>} */ (plan);
          const partBytes = pl.embRowsPerChunk * (t.bytes / spec.vocab);
          if (bytes.length % 4 !== 0 || within % 4 !== 0) throw new RangeError(`${t.name}: a piece of ${bytes.length} bytes at ${within} is not 4-byte aligned`);
          for (let at = 0; at < bytes.length;) {
            const pos = within + at;
            const part = Math.floor(pos / partBytes);
            const offset = pos - part * partBytes;
            const n = Math.min(bytes.length - at, partBytes - offset, UPLOAD_BLOCK);
            device.queue.writeBuffer(weights[pl.embChunks[part].name], offset, bytes, at, n);
            stats.uploadWrites += 1;
            at += n;
            sinceDrain += n;
            if (sinceDrain >= DRAIN_EVERY) {
              sinceDrain = 0;
              await device.queue.onSubmittedWorkDone();
            }
          }
        } else {
          const d = /** @type {{ buffer: GPUBuffer, offset: number, widen: boolean }} */ (destination(t, within));
          if (d.widen) {
            // F16 values are whole in every piece (tensors and blocks start on even bytes); widened, the write is 4-byte aligned.
            if (bytes.length % 2 !== 0 || within % 2 !== 0) throw new RangeError(`${t.name}: a piece of ${bytes.length} bytes at ${within} splits a 16-bit value`);
            device.queue.writeBuffer(d.buffer, d.offset, t.dtype === 'BF16' ? widenBf16(bytes) : widenHalf(bytes));
            stats.uploadWrites += 1;
            onProgress?.(total ? delivered / total : 0);
            return;
          }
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
    // Out of GPU memory is named, so the library can fall back to a smaller model (A-04).
    throw Object.assign(new Error(`WebGPU error while loading the weights: ${(oom ?? validation)?.message}`), oom ? { name: 'GPUOutOfMemoryError' } : {});
  }
  const encoder = new WebGpuEncoder({ device, spec, plan: /** @type {NonNullable<typeof plan>} */ (plan), weights, stats, alloc, maxRows, initialTokens, maxTokens, hostRows, window: layerWin ? { .../** @type {LayerWindow} */ (layerWin), source: layerSource } : null });
  return { encoder, extra, metadata };
}

/**
 * Out of core (C-07): every layer has the same matrices, so one slot layout serves them all — the four
 * matrices (and the scales of 8-bit ones) at offsets aligned to 256 B, as the bind groups need.
 * @param {import('../modernbert.js').ModernBertSpec} spec
 * @param {ReturnType<typeof planWeights>} pl
 * @param {import('../safetensors.js').SafetensorsHeader} h
 * @param {number} count
 * @returns {LayerWindow}
 */
function layerWindow(spec, pl, h, count) {
  /** @type {Record<string, { offset: number, bytes: number, scaleOffset?: number, scaleBytes?: number }>} */
  const at = {};
  let offset = 0;
  for (const which of LAYER_MATRICES) {
    const m = /** @type {{ bytes: number, scaleBytes?: number }} */ (pl.matrices.get(`${pl.prefix}layers.0.${which}`));
    at[which] = { offset, bytes: m.bytes };
    offset += Math.ceil(m.bytes / 256) * 256;
    if (m.scaleBytes !== undefined) {
      Object.assign(at[which], { scaleOffset: offset, scaleBytes: m.scaleBytes });
      offset += Math.ceil(m.scaleBytes / 256) * 256;
    }
  }
  /** @type {Set<string>} */
  const streamed = new Set();
  /** @type {{ file: number, bytes: number, slot: number }[][]} */
  const reads = [];
  for (let l = 0; l < spec.layers; l += 1) {
    const list = [];
    for (const which of LAYER_MATRICES) {
      const name = `${pl.prefix}layers.${l}.${which}`;
      const t = /** @type {import('../safetensors.js').TensorInfo} */ (h.byName.get(name));
      streamed.add(name);
      list.push({ file: h.dataOffset + t.begin, bytes: t.bytes, slot: at[which].offset });
      const sc = h.byName.get(`${name}_scale`);
      if (sc) {
        streamed.add(sc.name);
        list.push({ file: h.dataOffset + sc.begin, bytes: sc.bytes, slot: /** @type {number} */ (at[which].scaleOffset) });
      }
    }
    reads.push(list);
  }
  return { count, slotBytes: offset, at, streamed, reads, slots: [] };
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
  /** @type {ReturnType<typeof planLayaHead> | null} */
  #head = null;
  #mWidth = 0;
  /** The table's reader when it is off the GPU (C-03), its row sizes and the host buffers of one sequence. @type {EmbeddingRows | null} */
  #rows = null;
  #rowBytes = 0;
  #scaleRowBytes = 0;
  #embHost = new Uint8Array(0);
  /** @type {Uint8Array | null} */
  #scaleHost = null;
  /** Out of core (C-07): the window, its source, the layer each slot holds and the host copy of one layer. @type {(LayerWindow & { source: LayerSource }) | null} */
  #window = null;
  /** @type {number[]} */
  #slotLayer = [];
  #layerHost = new Uint8Array(0);
  /** Where each layer's steps end in #steps (the embedding before the first, the head after the last). @type {number[]} */
  #layerEnd = [];

  /** @param {any} o */
  constructor(o) {
    this.#device = /** @type {GPUDevice} */ (o.device);
    this.#spec = /** @type {import('../modernbert.js').ModernBertSpec} */ (o.spec);
    this.#plan = /** @type {ReturnType<typeof planWeights> & { head?: ReturnType<typeof planLayaHead> }} */ (o.plan);
    this.#w = o.weights;
    this.#stats = /** @type {EncoderStats} */ (o.stats);
    this.#make = o.alloc.make;
    this.#free = o.alloc.free;
    this.#owned = o.alloc.owned;
    this.#maxRows = o.maxRows;
    this.#head = this.#plan.head ?? null;
    this.#rows = o.hostRows ?? null;
    this.#stats.embeddingsOffGpu = !!this.#rows;
    this.#window = o.window ?? null;
    if (this.#window) {
      this.#slotLayer = this.#window.slots.map(() => -1);
      this.#layerHost = new Uint8Array(this.#window.slotBytes);
      this.#stats.layerWindow = { slots: this.#window.count, slotBytes: this.#window.slotBytes, layerLoads: 0, streamedBytes: 0 };
    }
    this.#rowBytes = this.#plan.emb.bytes / o.spec.vocab;
    this.#scaleRowBytes = this.#plan.scale ? this.#plan.scale.bytes / o.spec.vocab : 0;
    // The widest arena buffer must fit in one binding: that caps the tokens of one sequence below the
    // model's limit on large models with WebGPU's default limits (Laya: 2I = 5248 floats per token).
    const s = this.#spec;
    this.#mWidth = Math.max(2 * s.I, this.#head ? this.#head.FF : 0);
    const binding = Math.min(this.#device.limits?.maxStorageBufferBindingSize ?? MAX_CHUNK, this.#device.limits?.maxBufferSize ?? MAX_CHUNK);
    this.#maxTokens = Math.min(o.maxTokens, s.maxTokens, Math.floor(binding / (4 * Math.max(3 * s.H, this.#mWidth))));
    this.#posHost = new Uint32Array(this.#maxRows);
    this.#idsHost = new Uint32Array(0);
    this.#loss = lossOf(this.#device);
    this.#buildPipelines();
    this.#fixed.params = this.#make(256, UNIFORM | COPY_DST, 'per-sequence params');
    this.#fixed.pos = this.#make(this.#maxRows * 4, STORAGE | COPY_DST, '[OPT] positions');
    if (this.#head) {
      this.#fixed.srow = this.#make(HEAD_ROWS * s.H * 4, STORAGE, 'head: option rows');
      this.#fixed.sg = this.#make(HEAD_ROWS * s.H * 4, STORAGE, 'head: scorer hidden');
      this.#fixed.rows = this.#make(this.#maxRows * 4, STORAGE | COPY_SRC, 'head: logits');
      this.#fixed.staging = this.#make(this.#maxRows * 4, MAP_READ | COPY_DST, 'readback');
    } else {
      this.#fixed.rows = this.#make(this.#maxRows * s.H * 4, STORAGE | COPY_SRC, '[OPT] rows');
      this.#fixed.staging = this.#make(this.#maxRows * s.H * 4, MAP_READ | COPY_DST, 'readback');
    }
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
    // Off the GPU, the table's rows of each sequence sit in one buffer, read with the ids 0 … L − 1.
    make('embed', embedLayerNormKernel({ H: s.H, eps: s.eps, dtype: p.embDtype, normOffset: 0, block: p.q8Block, chunks: this.#rows ? 1 : p.embChunks.length, rowsPerChunk: p.embRowsPerChunk }));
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
    const hd = this.#head;
    if (!hd) {
      make('gather', gatherNormKernel({ H: s.H, eps: s.eps, normOffset: 0 }));
      return;
    }
    // Laya's decision head (models/laya.js): every weight read where it was loaded, every bias added
    // in a GEMM epilogue; the scorer runs over the K option rows of one sequence (rows 'K').
    const w = hd.matDtype;
    if (!this.#pipes.attnFull) make('attnFull', attentionKernel({ H: s.H, headDim: s.headDim, window: null, scale }));
    make('addType', addTypeKernel({ H: s.H }));
    make('hNorm', layerNormKernel({ H: s.H, eps: hd.eps, normOffset: 0, bias: true }));
    make('hQkv', gemmKernel({ N: 3 * s.H, K: s.H, wdtype: w, residual: false, wOffset: 0, bias: true }));
    make('hOut', gemmKernel({ N: s.H, K: s.H, wdtype: w, residual: true, wOffset: 0, bias: true }));
    make('hFf1', gemmKernel({ N: hd.FF, K: s.H, wdtype: w, residual: false, wOffset: 0, bias: true, act: 'relu' }));
    make('hFf2', gemmKernel({ N: s.H, K: hd.FF, wdtype: w, residual: true, wOffset: 0, bias: true }));
    make('hGather', gatherNormKernel({ H: s.H, eps: hd.eps, normOffset: 0, bias: true, base: false }));
    make('sc1', gemmKernel({ N: s.H, K: s.H, wdtype: w, residual: false, wOffset: 0, bias: true, act: 'gelu', rows: 'K' }));
    make('sc2', gemmKernel({ N: 1, K: s.H, wdtype: w, residual: false, wOffset: 0, bias: true, rows: 'K', outBase: true }));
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
      m: this.#make(T * this.#mWidth * f32, STORAGE, 'arena: mlp in'),
      g: this.#make(T * s.I * f32, STORAGE, 'arena: geglu'),
    };
    if (this.#rows) {
      // The rows of one sequence, in the table's dtype, and the ids 0 … T − 1 that read them in order.
      a.embRows = this.#make(Math.ceil((T * this.#rowBytes) / 4) * 4, STORAGE | COPY_DST, 'arena: embedding rows');
      if (this.#scaleRowBytes) a.embScales = this.#make(Math.ceil((T * this.#scaleRowBytes) / 4) * 4, STORAGE | COPY_DST, 'arena: embedding scales');
      this.#device.queue.writeBuffer(a.ids, 0, Uint32Array.from({ length: T }, (_, i) => i));
      this.#embHost = new Uint8Array(Math.ceil((T * this.#rowBytes) / 4) * 4);
      this.#scaleHost = this.#scaleRowBytes ? new Uint8Array(Math.ceil((T * this.#scaleRowBytes) / 4) * 4) : null;
    }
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
    const win = this.#window;
    const mat = (/** @type {number} */ l, /** @type {string} */ which) => {
      if (win) return range(win.slots[l % win.count], win.at[which].offset, win.at[which].bytes);
      const m = /** @type {{ buffer: string, offset: number, bytes: number }} */ (this.#plan.matrices.get(`${this.#plan.prefix}layers.${l}.${which}`));
      return range(this.#w[m.buffer], m.offset, m.bytes);
    };
    /**
     * The scales of an 8-bit matrix, at binding 5 of its GEMM (nothing for F32 and F16).
     * @param {number} l @param {string} which
     * @returns {Record<number, GPUBindingResource>}
     */
    const scl = (l, which) => {
      if (win) {
        const w = win.at[which];
        return w.scaleOffset === undefined ? {} : { 5: range(win.slots[l % win.count], w.scaleOffset, /** @type {number} */ (w.scaleBytes)) };
      }
      const m = /** @type {{ buffer: string, scaleOffset?: number, scaleBytes?: number }} */ (this.#plan.matrices.get(`${this.#plan.prefix}layers.${l}.${which}`));
      return m.scaleOffset === undefined ? {} : { 5: range(this.#w[m.buffer], m.scaleOffset, /** @type {number} */ (m.scaleBytes)) };
    };
    const rows = (/** @type {number} */ L) => [L, 1];
    const tiles = (/** @type {number} */ N) => (/** @type {number} */ L) => [Math.ceil(N / 64), Math.ceil(L / 64)];
    /** @type {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number, K: number) => [number, number] }[]} */
    const steps = [];
    const step = (/** @type {string} */ pipe, /** @type {Record<number, GPUBindingResource>} */ entries, /** @type {(L: number, K: number) => number[]} */ grid) => {
      steps.push({ pipe: this.#pipes[pipe], group: group(pipe, entries), grid: /** @type {any} */ (grid) });
    };

    /** @type {Record<number, GPUBindingResource>} */
    const embedEntries = { 0: P, 1: whole(a.ids), 2: whole(this.#rows ? a.embRows : this.#w.emb), 4: normRange(0), 5: whole(a.x) };
    if (!this.#rows) {
      this.#plan.embChunks.slice(1).forEach((c, k) => {
        embedEntries[6 + k] = whole(this.#w[c.name]);
      });
    }
    if (this.#plan.embDtype === 'q8') Object.assign(embedEntries, { 3: whole(this.#rows ? a.embScales : this.#w.scale) });
    step('embed', embedEntries, rows);
    this.#layerEnd = [];
    for (let l = 0; l < s.layers; l += 1) {
      const kind = s.types[l];
      const r = /** @type {{ cos: GPUBuffer, sin: GPUBuffer }} */ (rope.get(s.ropeBase[kind]));
      if (l > 0) step('norm', { 0: P, 1: whole(a.x), 2: normRange(l), 3: whole(a.h) }, rows);
      step('gemmQkv', { 0: P, 1: whole(l > 0 ? a.h : a.x), 2: mat(l, 'attn.Wqkv.weight'), 3: whole(a.qkv), ...scl(l, 'attn.Wqkv.weight') }, tiles(3 * H));
      step('rope', { 0: P, 1: whole(a.qkv), 2: whole(r.cos), 3: whole(r.sin) }, (L) => grid1d(Math.ceil((L * 2 * s.heads * (s.headDim / 2)) / 64)));
      step(kind === 'full' ? 'attnFull' : 'attnSliding', { 0: P, 1: whole(a.qkv), 2: whole(a.att) }, (L) => [Math.ceil(L / 16), s.heads]);
      step('gemmWo', { 0: P, 1: whole(a.att), 2: mat(l, 'attn.Wo.weight'), 3: whole(a.x), ...scl(l, 'attn.Wo.weight') }, tiles(H));
      step('norm', { 0: P, 1: whole(a.x), 2: normRange(s.layers + l), 3: whole(a.h) }, rows);
      step('gemmWi', { 0: P, 1: whole(a.h), 2: mat(l, 'mlp.Wi.weight'), 3: whole(a.m), ...scl(l, 'mlp.Wi.weight') }, tiles(2 * s.I));
      step('geglu', { 0: P, 1: whole(a.m), 2: whole(a.g) }, (L) => grid1d(Math.ceil((L * s.I) / 64)));
      step('gemmWo2', { 0: P, 1: whole(a.g), 2: mat(l, 'mlp.Wo.weight'), 3: whole(a.x), ...scl(l, 'mlp.Wo.weight') }, tiles(H));
      this.#layerEnd.push(steps.length);
    }
    const hd = this.#head;
    if (!hd) {
      step('gather', { 0: P, 1: whole(this.#fixed.pos), 2: whole(a.x), 3: normRange(2 * s.layers), 4: whole(this.#fixed.rows) }, (_L, K) => [K, 1]);
      this.#steps = steps;
      return;
    }
    // Laya: h = final_norm(x) + type_emb[qtype]; two pre-norm layers on h (scratch in x, qkv, att, m);
    // the option rows of h through the scorer; logits[P.outBase + k].
    const vec = (/** @type {string} */ name) => {
      const v = /** @type {{ offset: number, count: number }} */ (hd.vectors.get(name));
      return range(this.#w.hvec, v.offset, v.count * 4);
    };
    const hmat = (/** @type {string} */ name) => {
      const m = /** @type {{ buffer: string, offset: number, bytes: number }} */ (hd.matrices.get(name));
      return range(this.#w[m.buffer], m.offset, m.bytes);
    };
    const optionTiles = (/** @type {number} */ N) => (/** @type {number} */ _L, /** @type {number} */ K) => [Math.ceil(N / 64), Math.ceil(K / 64)];
    step('norm', { 0: P, 1: whole(a.x), 2: normRange(2 * s.layers), 3: whole(a.h) }, rows);
    step('addType', { 0: P, 1: vec('type_emb.weight'), 2: whole(a.h) }, (L) => grid1d(Math.ceil((L * H) / 64)));
    for (let i = 0; i < hd.layers; i += 1) {
      const n = `head.layers.${i}.`;
      step('hNorm', { 0: P, 1: whole(a.h), 2: vec(`${n}norm1.weight`), 3: whole(a.x), 4: vec(`${n}norm1.bias`) }, rows);
      step('hQkv', { 0: P, 1: whole(a.x), 2: hmat(`${n}self_attn.in_proj_weight`), 3: whole(a.qkv), 4: vec(`${n}self_attn.in_proj_bias`) }, tiles(3 * H));
      step('attnFull', { 0: P, 1: whole(a.qkv), 2: whole(a.att) }, (L) => [Math.ceil(L / 16), H / 64]);
      step('hOut', { 0: P, 1: whole(a.att), 2: hmat(`${n}self_attn.out_proj.weight`), 3: whole(a.h), 4: vec(`${n}self_attn.out_proj.bias`) }, tiles(H));
      step('hNorm', { 0: P, 1: whole(a.h), 2: vec(`${n}norm2.weight`), 3: whole(a.x), 4: vec(`${n}norm2.bias`) }, rows);
      step('hFf1', { 0: P, 1: whole(a.x), 2: hmat(`${n}linear1.weight`), 3: whole(a.m), 4: vec(`${n}linear1.bias`) }, tiles(hd.FF));
      step('hFf2', { 0: P, 1: whole(a.m), 2: hmat(`${n}linear2.weight`), 3: whole(a.h), 4: vec(`${n}linear2.bias`) }, tiles(H));
    }
    step('hGather', { 0: P, 1: whole(this.#fixed.pos), 2: whole(a.h), 3: vec('scorer.0.weight'), 4: whole(this.#fixed.srow), 5: vec('scorer.0.bias') }, (_L, K) => [K, 1]);
    step('sc1', { 0: P, 1: whole(this.#fixed.srow), 2: hmat('scorer.1.weight'), 3: whole(this.#fixed.sg), 4: vec('scorer.1.bias') }, optionTiles(H));
    step('sc2', { 0: P, 1: whole(this.#fixed.sg), 2: hmat('scorer.3.weight'), 3: whole(this.#fixed.rows), 4: vec('scorer.3.bias') }, optionTiles(1));
    this.#steps = steps;
  }

  /**
   * Runs the encoder on each sequence (one command buffer each) and returns the final-normed
   * [OPT] rows of all of them, in order: Float32Array of (Σ K) × H — or, with a head on the GPU
   * (Laya), one logit per option: Float32Array of Σ K.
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
      if (this.#head && q.positions.length > HEAD_ROWS) throw new RangeError(`${q.positions.length} options in one sequence, above ${HEAD_ROWS}`);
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
    // What comes back per option: its final-normed row (H floats), or its logit when the head runs here.
    const width = this.#head ? 1 : s.H;
    let base = 0;
    for (let i = 0; i < sequences.length; i += 1) {
      const q = sequences[i];
      const L = q.ids.length;
      const K = q.positions.length;
      this.#params[0] = L;
      this.#params[1] = K;
      this.#params[2] = base;
      this.#params[3] = /** @type {{ qtype?: number }} */ (q).qtype ?? 0;
      dev.queue.writeBuffer(this.#fixed.params, 0, this.#params);
      if (this.#rows) {
        // The rows of this sequence, read off the GPU (C-03); the ids buffer already holds 0 … T − 1.
        const n = L * this.#rowBytes;
        await this.#rows.read(q.ids, this.#embHost.subarray(0, n), this.#scaleHost ? this.#scaleHost.subarray(0, L * this.#scaleRowBytes) : null);
        dev.queue.writeBuffer(arena.embRows, 0, this.#embHost, 0, Math.ceil(n / 4) * 4);
        if (this.#scaleHost) dev.queue.writeBuffer(arena.embScales, 0, this.#scaleHost, 0, Math.ceil((L * this.#scaleRowBytes) / 4) * 4);
      } else {
        this.#idsHost.set(q.ids);
        dev.queue.writeBuffer(arena.ids, 0, this.#idsHost, 0, L);
      }
      this.#posHost.set(q.positions);
      dev.queue.writeBuffer(this.#fixed.pos, 0, this.#posHost, 0, K);
      if (this.#window) {
        await this.#runStreamed(steps, L, K, i === sequences.length - 1 ? base + K : 0, width);
        base += K;
        this.#stats.sequences += 1;
        continue;
      }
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
      if (i === sequences.length - 1) enc.copyBufferToBuffer(this.#fixed.rows, 0, this.#fixed.staging, 0, base * width * 4);
      dev.queue.submit([enc.finish()]);
      this.#stats.submits += 1;
      this.#stats.sequences += 1;
      // At most MAX_IN_FLIGHT command buffers queued: WebKit neither joins command buffers nor
      // passes, and a long run of submits can stall its queue (ROADMAP §6.2, decision 9).
      if ((i + 1) % MAX_IN_FLIGHT === 0 && i + 1 < sequences.length) await dev.queue.onSubmittedWorkDone();
    }
    const bytes = base * width * 4;
    await this.#fixed.staging.mapAsync(MAP_MODE_READ, 0, bytes);
    const out = new Float32Array(base * width);
    out.set(new Float32Array(this.#fixed.staging.getMappedRange(0, bytes)));
    this.#fixed.staging.unmap();
    if (this.#loss.message) throw new Error(`the GPU device was lost: ${this.#loss.message}`);
    return out;
  }

  /**
   * One sequence out of core (C-07): layer by layer, the layer's matrices read from the file into its
   * slot of the window (unless the slot already holds them), then the layer's steps in a submit of
   * their own. The queue keeps the order: a slot is rewritten only after the work that read it.
   * @param {{ pipe: GPUComputePipeline, group: GPUBindGroup, grid: (L: number, K: number) => [number, number] }[]} steps
   * @param {number} L @param {number} K @param {number} readRows the rows to copy back after the last layer (0: none) @param {number} width
   */
  async #runStreamed(steps, L, K, readRows, width) {
    const dev = this.#device;
    const win = /** @type {LayerWindow & { source: LayerSource }} */ (this.#window);
    const layers = this.#spec.layers;
    for (let l = 0; l < layers; l += 1) {
      const slot = l % win.count;
      if (this.#slotLayer[slot] !== l) {
        for (const r of win.reads[l]) await win.source.read(r.file, this.#layerHost.subarray(r.slot, r.slot + r.bytes));
        dev.queue.writeBuffer(win.slots[slot], 0, this.#layerHost, 0, win.slotBytes);
        this.#slotLayer[slot] = l;
        this.#stats.uploadWrites += 1;
        const lw = /** @type {NonNullable<EncoderStats['layerWindow']>} */ (this.#stats.layerWindow);
        lw.layerLoads += 1;
        lw.streamedBytes += win.slotBytes;
      }
      const from = l === 0 ? 0 : this.#layerEnd[l - 1];
      const to = l === layers - 1 ? steps.length : this.#layerEnd[l];
      const enc = dev.createCommandEncoder();
      const pass = enc.beginComputePass();
      for (let k = from; k < to; k += 1) {
        const [x, y] = steps[k].grid(L, K);
        pass.setPipeline(steps[k].pipe);
        pass.setBindGroup(0, steps[k].group);
        pass.dispatchWorkgroups(x, y);
      }
      pass.end();
      if (l === layers - 1 && readRows) enc.copyBufferToBuffer(this.#fixed.rows, 0, this.#fixed.staging, 0, readRows * width * 4);
      dev.queue.submit([enc.finish()]);
      this.#stats.submits += 1;
    }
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
    this.#rows?.close?.();
    this.#rows = null;
    this.#window?.source.close?.();
    this.#window = null;
  }
}
