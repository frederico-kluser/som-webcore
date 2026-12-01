// What a model holds on the GPU (C-08), without a GPU: from the config's spec and the weights header,
// with the encoder's own plans (planWeights, planLayaHead). The library checks it against the
// device's memory band before choosing a model, and caps the tokens of one sequence so that the arena
// never takes the model past the band.
//   weights — the layer matrices, the norms and the decision head, as loadWebGpuEncoder allocates them;
//   table   — the token embedding table (and its scales), on the GPU unless it stays off (C-03);
//   token   — the arena per token of sequence (encoder.js, WebGpuEncoder#grow), table on the GPU;
//   row     — per token more when the table is off the GPU (the rows of the sequence, uploaded);
//   fixed   — the buffers made once (parameters, positions, the head's rows, the readback);
//   layer   — one layer's matrices (and the scales of 8-bit ones), as a slot of the out-of-core window
//             holds them (C-07): `weights` holds `layers` of them, and out of core only the window's;
//   layers  — how many layers.

import { planLayaHead } from './models/laya.js';
import { LAYER_MATRICES, MAX_CHUNK, planWeights } from './modernbert.js';

/** Rows of the head's option buffers (encoder.js HEAD_ROWS). */
const HEAD_ROWS = 32;

/**
 * The arena's bytes per token of sequence, as WebGpuEncoder#grow makes it: ids, the residual
 * stream, the normed copy, qkv, attention, the MLP input (mWidth wide), the GeGLU output, and the
 * RoPE cos and sin tables of each base; with the table off the GPU, the token's row and scales.
 * @param {import('./modernbert.js').ModernBertSpec} spec
 * @param {{ mWidth: number, rowBytes?: number, scaleRowBytes?: number }} o
 */
export function arenaTokenBytes(spec, { mWidth, rowBytes = 0, scaleRowBytes = 0 }) {
  const bases = new Set(spec.types.map((t) => spec.ropeBase[t])).size;
  return 4 + 4 * spec.H * (1 + 1 + 3 + 1) + 4 * mWidth + 4 * spec.I + bases * 2 * (spec.headDim / 2) * 4 + rowBytes + scaleRowBytes;
}

/**
 * @param {import('./modernbert.js').ModernBertSpec} spec
 * @param {Parameters<typeof planWeights>[1]} header the safetensors header (parseHeader)
 * @param {{ head?: 'laya', maxChunk?: number, maxRows?: number }} [o]
 * @returns {{ weights: number, table: number, token: number, row: number, fixed: number, layer: number, layers: number }}
 */
export function residency(spec, header, { head, maxChunk = MAX_CHUNK, maxRows = 16 * 26 } = {}) {
  const pl = planWeights(spec, header, { maxChunk });
  const hp = head === 'laya' ? planLayaHead(spec, header, { maxChunk }) : null;
  const sum = (/** @type {{ bytes: number }[]} */ list) => list.reduce((n, c) => n + c.bytes, 0);
  const rowBytes = pl.emb.bytes / spec.vocab;
  const scaleRowBytes = pl.scale ? pl.scale.bytes / spec.vocab : 0;
  // One slot of the out-of-core window (encoder.js layerWindow): each matrix, and its scales, aligned to 256 B.
  let layer = 0;
  for (const which of LAYER_MATRICES) {
    const m = /** @type {{ bytes: number, scaleBytes?: number }} */ (pl.matrices.get(`${pl.prefix}layers.0.${which}`));
    layer += Math.ceil(m.bytes / 256) * 256 + (m.scaleBytes === undefined ? 0 : Math.ceil(m.scaleBytes / 256) * 256);
  }
  return {
    weights: sum(pl.chunks) + pl.normBytes + (hp ? sum(hp.chunks) + hp.vectorBytes : 0),
    table: sum(pl.embChunks) + (pl.scale ? pl.scale.bytes : 0),
    token: arenaTokenBytes(spec, { mWidth: Math.max(2 * spec.I, hp ? hp.FF : 0) }),
    row: rowBytes + scaleRowBytes,
    fixed: 256 + 4 * maxRows + (hp ? 2 * HEAD_ROWS * spec.H * 4 + 2 * 4 * maxRows : 2 * 4 * maxRows * spec.H),
    layer,
    layers: spec.layers,
  };
}
