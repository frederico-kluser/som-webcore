// A tiny random ModernBERT in memory, as a safetensors file in each of the engine's weight formats,
// so every WGSL kernel is checked against the CPU reference without downloading a model:
// two heads of 64 (multi-head), a sliding window of 4 with sequences longer than it, two RoPE
// bases (one per layer kind), an MLP width that is not a multiple of 64, and sequences longer
// than one 64-row tile.

import { toBf16Bits, toHalfBits } from '../../src/half.js';
import { uniform } from './prng.js';

export const TINY_CONFIG = Object.freeze({
  model_type: 'modernbert',
  hidden_size: 128,
  intermediate_size: 96,
  num_hidden_layers: 3,
  num_attention_heads: 2,
  vocab_size: 100,
  norm_eps: 1e-5,
  local_attention: 8,
  layer_types: ['full_attention', 'sliding_attention', 'sliding_attention'],
  rope_parameters: { full_attention: { rope_theta: 160000.0, rope_type: 'default' }, sliding_attention: { rope_theta: 10000.0, rope_type: 'default' } },
  max_position_embeddings: 512,
});

/**
 * The same tiny model with H = 192 (three heads of 64): H / 4 = 48 is not a power of two, as in
 * mmBERT (H = 768), so the LayerNorm kernels run with threads that hold no values; and a vocabulary
 * of 3,000 tokens, so its table (1.1 MB in F16) is larger than any matrix and can be split alone.
 */
export const TINY_CONFIG_192 = Object.freeze({ ...TINY_CONFIG, hidden_size: 192, num_attention_heads: 3, vocab_size: 3000 });

/**
 * Symmetric 8-bit per block of 32 values of a row, with the F16-rounded scale used to quantize — as
 * tools/convert/convert.py does.
 * @param {Float32Array} v [rows, cols], row-major
 * @param {number} rows
 * @param {number} cols
 */
export function quantizeRows(v, rows, cols) {
  const q = new Int8Array(v.length);
  const scales = new Uint16Array(rows * (cols / 32));
  for (let r = 0; r < rows; r += 1) {
    for (let blk = 0; blk < cols / 32; blk += 1) {
      let max = 0;
      for (let i = 0; i < 32; i += 1) max = Math.max(max, Math.abs(v[r * cols + blk * 32 + i]));
      const bits = toHalfBits(max / 127);
      scales[r * (cols / 32) + blk] = bits;
      const scale = halfValue(bits);
      for (let i = 0; i < 32; i += 1) q[r * cols + blk * 32 + i] = scale > 0 ? Math.max(-127, Math.min(127, Math.round(v[r * cols + blk * 32 + i] / scale))) : 0;
    }
  }
  return { q, scales };
}

/**
 * @param {'f32' | 'f16' | 'bf16' | 'q8' | 'q8all'} variant q8: 8-bit embeddings, F16 matrices; q8all: the
 *   embeddings and every layer matrix in 8 bits; bf16: every tensor in BF16 (GLiDE-0.4B), norms widened while loading
 * @param {number} [seed]
 * @param {Record<string, any>} [config] TINY_CONFIG or TINY_CONFIG_192
 * @returns {Uint8Array} a safetensors file
 */
export function tinyModel(variant, seed = 7, config = TINY_CONFIG) {
  const c = config;
  const H = c.hidden_size;
  const I = c.intermediate_size;
  const rand = uniform(seed);
  const values = (/** @type {number} */ n, /** @type {number} */ scale, /** @type {number} */ offset = 0) => Float32Array.from({ length: n }, () => offset + scale * rand());
  /** @type {[string, string, number[], Uint8Array][]} */
  const tensors = [];
  const f32 = (/** @type {Float32Array} */ v) => new Uint8Array(v.buffer.slice(0));
  const f16 = (/** @type {Float32Array} */ v) => {
    const out = new Uint16Array(v.length);
    for (let i = 0; i < v.length; i += 1) out[i] = toHalfBits(v[i]);
    return new Uint8Array(out.buffer);
  };
  const bf16 = (/** @type {Float32Array} */ v) => {
    const out = new Uint16Array(v.length);
    for (let i = 0; i < v.length; i += 1) out[i] = toBf16Bits(v[i]);
    return new Uint8Array(out.buffer);
  };
  const matrix = (/** @type {string} */ name, /** @type {number[]} */ shape, /** @type {number} */ scale) => {
    const v = values(shape[0] * shape[1], scale);
    if (variant === 'bf16') {
      tensors.push([name, 'BF16', shape, bf16(v)]);
      return;
    }
    if (variant === 'q8all') {
      const { q, scales } = quantizeRows(v, shape[0], shape[1]);
      tensors.push([name, 'I8', shape, new Uint8Array(q.buffer)]);
      tensors.push([`${name}_scale`, 'F16', [shape[0], shape[1] / 32], new Uint8Array(scales.buffer)]);
      return;
    }
    tensors.push(variant === 'f32' ? [name, 'F32', shape, f32(v)] : [name, 'F16', shape, f16(v)]);
  };
  const norm = (/** @type {string} */ name) => tensors.push(variant === 'bf16' ? [name, 'BF16', [H], bf16(values(H, 0.2, 1))] : [name, 'F32', [H], f32(values(H, 0.2, 1))]);

  const emb = values(c.vocab_size * H, 0.5);
  if (variant === 'q8' || variant === 'q8all') {
    const { q, scales } = quantizeRows(emb, c.vocab_size, H);
    tensors.push(['encoder.embeddings.tok_embeddings.weight', 'I8', [c.vocab_size, H], new Uint8Array(q.buffer)]);
    tensors.push(['encoder.embeddings.tok_embeddings.weight_scale', 'F16', [c.vocab_size, H / 32], new Uint8Array(scales.buffer)]);
  } else {
    tensors.push(['encoder.embeddings.tok_embeddings.weight', variant === 'f32' ? 'F32' : variant === 'bf16' ? 'BF16' : 'F16', [c.vocab_size, H], variant === 'f32' ? f32(emb) : variant === 'bf16' ? bf16(emb) : f16(emb)]);
  }
  norm('encoder.embeddings.norm.weight');
  for (let l = 0; l < c.num_hidden_layers; l += 1) {
    if (l > 0) norm(`encoder.layers.${l}.attn_norm.weight`);
    matrix(`encoder.layers.${l}.attn.Wqkv.weight`, [3 * H, H], 0.15);
    matrix(`encoder.layers.${l}.attn.Wo.weight`, [H, H], 0.15);
    norm(`encoder.layers.${l}.mlp_norm.weight`);
    matrix(`encoder.layers.${l}.mlp.Wi.weight`, [2 * I, H], 0.15);
    matrix(`encoder.layers.${l}.mlp.Wo.weight`, [H, I], 0.15);
  }
  norm('encoder.final_norm.weight');
  tensors.push(['type_embedding.weight', 'F32', [3, H], f32(values(3 * H, 0.1))]);

  /** @type {Record<string, any>} */
  const header = { __metadata__: { format: 'som-weights', variant, q8Block: '32' } };
  let offset = 0;
  for (const [name, dtype, shape, bytes] of tensors) {
    header[name] = { dtype, shape, data_offsets: [offset, offset + bytes.length] };
    offset += bytes.length;
  }
  const text = new TextEncoder().encode(JSON.stringify(header));
  const padded = new Uint8Array(Math.ceil(text.length / 8) * 8).fill(32);
  padded.set(text);
  const out = new Uint8Array(8 + padded.length + offset);
  new DataView(out.buffer).setBigUint64(0, BigInt(padded.length), true);
  out.set(padded, 8);
  let at = 8 + padded.length;
  for (const [, , , bytes] of tensors) {
    out.set(bytes, at);
    at += bytes.length;
  }
  return out;
}

/** @param {number} bits */
function halfValue(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const e = (bits >>> 10) & 0x1f;
  const m = bits & 0x3ff;
  if (e === 0) return sign * m * 2 ** -24;
  return sign * (1 + m / 1024) * 2 ** (e - 15);
}

/**
 * Chunks of a byte array, like a network stream.
 * @param {Uint8Array} bytes
 * @param {number} size
 */
export async function* chunked(bytes, size) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}
