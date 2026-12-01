// A tiny random Laya checkpoint in memory, laid out like the real file (convaiinnovations/laya): F16
// everywhere, norms included (so the loader widens them to F32), the temperature buffer and the act
// head first (they stay on the host), the decision head after the encoder, and the scorer's 2-byte
// bias right before two tensors it pushes off the 4-byte grid (so the loader stages them) — the GPU
// head, the widening and the staging are checked in CI without the 842 MB file. Also: the f64 CPU
// reference of Laya's head (rl_common.py DecisionModel.forward), over the CPU encoder's output.

import { gelu, layerNormInPlace } from '../../src/math.js';
import { toHalfBits } from '../../src/half.js';
import { uniform } from './prng.js';
import { TINY_CONFIG } from './tiny-model.js';

export const TINY_LAYA_FF = 4 * TINY_CONFIG.hidden_size;

/**
 * @param {number} [seed]
 * @returns {Uint8Array} a safetensors file
 */
export function tinyLaya(seed = 11) {
  const c = TINY_CONFIG;
  const H = c.hidden_size;
  const I = c.intermediate_size;
  const FF = TINY_LAYA_FF;
  const rand = uniform(seed);
  /** @type {[string, string, number[], Uint8Array][]} */
  const tensors = [];
  const f16 = (/** @type {number[]} */ shape, /** @type {number} */ scale, /** @type {number} */ offset) => {
    const n = shape.reduce((a, b) => a * b, 1);
    const out = new Uint16Array(n);
    for (let i = 0; i < n; i += 1) out[i] = toHalfBits(offset + scale * rand());
    return new Uint8Array(out.buffer);
  };
  const t = (/** @type {string} */ name, /** @type {number[]} */ shape, /** @type {number} */ scale, offset = 0) => tensors.push([name, 'F16', shape, f16(shape, scale, offset)]);

  tensors.push(['temperature', 'F32', [3], new Uint8Array(Float32Array.of(1, 1, 1).buffer)]);
  t('act_head.0.bias', [16], 0.1);
  t('act_head.0.weight', [16, H + 4], 0.1);
  t('act_head.2.bias', [2], 0.1);
  t('act_head.2.weight', [2, 16], 0.1);
  t('encoder.embeddings.tok_embeddings.weight', [c.vocab_size, H], 0.5);
  t('encoder.embeddings.norm.weight', [H], 0.2, 1);
  for (let l = 0; l < c.num_hidden_layers; l += 1) {
    if (l > 0) t(`encoder.layers.${l}.attn_norm.weight`, [H], 0.2, 1);
    t(`encoder.layers.${l}.attn.Wqkv.weight`, [3 * H, H], 0.15);
    t(`encoder.layers.${l}.attn.Wo.weight`, [H, H], 0.15);
    t(`encoder.layers.${l}.mlp_norm.weight`, [H], 0.2, 1);
    t(`encoder.layers.${l}.mlp.Wi.weight`, [2 * I, H], 0.15);
    t(`encoder.layers.${l}.mlp.Wo.weight`, [H, I], 0.15);
  }
  t('encoder.final_norm.weight', [H], 0.2, 1);
  for (let i = 0; i < 2; i += 1) {
    const n = `head.layers.${i}.`;
    t(`${n}linear1.bias`, [FF], 0.05);
    t(`${n}linear1.weight`, [FF, H], 0.1);
    t(`${n}linear2.bias`, [H], 0.05);
    t(`${n}linear2.weight`, [H, FF], 0.05);
    t(`${n}norm1.bias`, [H], 0.1);
    t(`${n}norm1.weight`, [H], 0.2, 1);
    t(`${n}norm2.bias`, [H], 0.1);
    t(`${n}norm2.weight`, [H], 0.2, 1);
    t(`${n}self_attn.in_proj_bias`, [3 * H], 0.05);
    t(`${n}self_attn.in_proj_weight`, [3 * H, H], 0.1);
    t(`${n}self_attn.out_proj.bias`, [H], 0.05);
    t(`${n}self_attn.out_proj.weight`, [H, H], 0.1);
  }
  t('scorer.0.bias', [H], 0.1);
  t('scorer.0.weight', [H], 0.2, 1);
  t('scorer.1.bias', [H], 0.05);
  t('scorer.1.weight', [H, H], 0.1);
  t('scorer.3.bias', [1], 0.1); // 2 bytes: the two tensors after it start off the 4-byte grid, as in Laya's file
  t('scorer.3.weight', [1, H], 0.1);
  t('type_emb.weight', [3, H], 0.3);

  /** @type {Record<string, any>} */
  const header = { __metadata__: { format: 'pt' } };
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

/**
 * Laya's decision head in f64, from the encoder's residual stream (before the final norm).
 * @param {(name: string) => Float64Array} w decoded tensors by name
 * @param {Float64Array} x [L, H] the last encoder layer's output
 * @param {{ L: number, H: number, FF: number, eps: number, positions: number[], qtype: number, finalNorm: Float64Array }} o
 * @returns {number[]} one logit per position
 */
export function layaHeadCpu(w, x, { L, H, FF, eps, positions, qtype, finalNorm }) {
  const heads = H / 64;
  const h = new Float64Array(L * H);
  const type = w('type_emb.weight');
  for (let r = 0; r < L; r += 1) {
    const row = x.slice(r * H, (r + 1) * H);
    layerNormInPlace(row, finalNorm, null, eps);
    for (let d = 0; d < H; d += 1) h[r * H + d] = row[d] + type[qtype * H + d];
  }
  /** rows of `src` normalized with (weight, bias), eps 1e-5 (nn.LayerNorm). */
  const norm = (/** @type {Float64Array} */ src, /** @type {string} */ prefix) => {
    const out = new Float64Array(src.length);
    const nw = w(`${prefix}.weight`);
    const nb = w(`${prefix}.bias`);
    for (let r = 0; r < src.length / H; r += 1) {
      const row = src.slice(r * H, (r + 1) * H);
      layerNormInPlace(row, nw, nb, 1e-5);
      out.set(row, r * H);
    }
    return out;
  };
  /** y[M, N] = x · W^T + b (+ y with add). */
  const linear = (/** @type {Float64Array} */ src, /** @type {number} */ M, /** @type {number} */ N, /** @type {number} */ K, /** @type {Float64Array} */ W, /** @type {Float64Array} */ b) => {
    const y = new Float64Array(M * N);
    for (let m = 0; m < M; m += 1) {
      for (let n = 0; n < N; n += 1) {
        let acc = b[n];
        for (let k = 0; k < K; k += 1) acc += src[m * K + k] * W[n * K + k];
        y[m * N + n] = acc;
      }
    }
    return y;
  };
  for (let i = 0; i < 2; i += 1) {
    const n = `head.layers.${i}.`;
    const a = norm(h, `${n}norm1`);
    const qkv = linear(a, L, 3 * H, H, w(`${n}self_attn.in_proj_weight`), w(`${n}self_attn.in_proj_bias`));
    const att = new Float64Array(L * H);
    for (let hd = 0; hd < heads; hd += 1) {
      for (let q = 0; q < L; q += 1) {
        const scores = new Float64Array(L);
        let max = -Infinity;
        for (let k = 0; k < L; k += 1) {
          let s = 0;
          for (let d = 0; d < 64; d += 1) s += qkv[q * 3 * H + hd * 64 + d] * qkv[k * 3 * H + H + hd * 64 + d];
          scores[k] = s / 8;
          max = Math.max(max, scores[k]);
        }
        let sum = 0;
        for (let k = 0; k < L; k += 1) {
          scores[k] = Math.exp(scores[k] - max);
          sum += scores[k];
        }
        for (let d = 0; d < 64; d += 1) {
          let acc = 0;
          for (let k = 0; k < L; k += 1) acc += (scores[k] / sum) * qkv[k * 3 * H + 2 * H + hd * 64 + d];
          att[q * H + hd * 64 + d] = acc;
        }
      }
    }
    const o = linear(att, L, H, H, w(`${n}self_attn.out_proj.weight`), w(`${n}self_attn.out_proj.bias`));
    for (let j = 0; j < h.length; j += 1) h[j] += o[j];
    const b = norm(h, `${n}norm2`);
    const f = linear(b, L, FF, H, w(`${n}linear1.weight`), w(`${n}linear1.bias`)).map((v) => Math.max(v, 0));
    const g = linear(f, L, H, FF, w(`${n}linear2.weight`), w(`${n}linear2.bias`));
    for (let j = 0; j < h.length; j += 1) h[j] += g[j];
  }
  const rows = new Float64Array(positions.length * H);
  positions.forEach((p, k) => rows.set(h.slice(p * H, (p + 1) * H), k * H));
  const r = norm(rows, 'scorer.0');
  const g = linear(r, positions.length, H, H, w('scorer.1.weight'), w('scorer.1.bias')).map(gelu);
  return Array.from(linear(g, positions.length, 1, H, w('scorer.3.weight'), w('scorer.3.bias')));
}
