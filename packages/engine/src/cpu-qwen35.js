// The CPU reference of the Qwen3.5 hybrid decoder (GLiDE-0.8B, GLiDE-2B): the same pass as the WGSL
// kernels (webgpu/decoder.js), in double precision, over the weights as stored — the second link of the
// oracle chain (METHODOLOGY §6): PyTorch FP32 → this → WGSL → browser. For Node tests: every weight is
// decoded to f64. The linear-attention mixer runs its recurrence token by token (the recurrent form of
// the gated delta rule, which PyTorch's chunked form computes in blocks).

import { decodeTensor } from './cpu.js';
import { ropeTables } from './math.js';
import { decoderPrefix } from './qwen35.js';

const silu = (/** @type {number} */ x) => x / (1 + Math.exp(-x));
const softplus = (/** @type {number} */ x) => (x > 20 ? x : Math.log1p(Math.exp(x)));

/** y[M, N] = x[M, K] · w[N, K]^T. @param {Float64Array} x @param {Float64Array} w @param {number} M @param {number} N @param {number} K */
function matmul(x, w, M, N, K) {
  const y = new Float64Array(M * N);
  for (let m = 0; m < M; m += 1) {
    for (let n = 0; n < N; n += 1) {
      let acc = 0;
      for (let k = 0; k < K; k += 1) acc += x[m * K + k] * w[n * K + k];
      y[m * N + n] = acc;
    }
  }
  return y;
}

/** Zero-centred RMSNorm of `count` rows of `width` at `src`, into `dst`. */
function rmsNorm(/** @type {Float64Array} */ src, /** @type {Float64Array} */ w, /** @type {number} */ width, /** @type {number} */ eps, /** @type {boolean} */ plusOne = true) {
  const out = new Float64Array(src.length);
  for (let r = 0; r < src.length / width; r += 1) {
    let ss = 0;
    for (let i = 0; i < width; i += 1) ss += src[r * width + i] ** 2;
    const inv = 1 / Math.sqrt(ss / width + eps);
    for (let i = 0; i < width; i += 1) out[r * width + i] = src[r * width + i] * inv * (plusOne ? 1 + w[i] : w[i]);
  }
  return out;
}

export class CpuDecoder {
  /**
   * @param {import('./qwen35.js').Qwen35Spec} spec
   * @param {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} tensors
   */
  constructor(spec, tensors) {
    this.spec = spec;
    const prefix = decoderPrefix(tensors.keys());
    /** @type {Map<string, Float64Array>} */
    this.cache = new Map();
    this.get = (/** @type {string} */ name) => {
      let v = this.cache.get(name);
      if (!v) {
        const t = tensors.get(prefix + name);
        if (!t) throw new TypeError(`missing ${prefix}${name}`);
        v = decodeTensor(t.dtype, t.bytes);
        this.cache.set(name, v);
      }
      return v;
    };
  }

  /**
   * The final-normed state of the last token (or of every token, with `all`), Float64Array of H (or L × H).
   * @param {ArrayLike<number>} ids
   * @param {{ all?: boolean, onStage?: (stage: string, x: Float64Array) => void }} [options]
   */
  run(ids, { all = false, onStage } = {}) {
    const s = this.spec;
    const L = ids.length;
    const H = s.H;
    const emb = this.get('embed_tokens.weight');
    const x = new Float64Array(L * H);
    for (let t = 0; t < L; t += 1) x.set(emb.subarray(ids[t] * H, (ids[t] + 1) * H), t * H);
    onStage?.('embeddings', x);
    const half = s.rotary / 2;
    const rope = half > 0 ? ropeTables(L, s.rotary, s.ropeTheta) : null;
    for (let l = 0; l < s.layers; l += 1) {
      const n = `layers.${l}.`;
      const h = rmsNorm(x, this.get(`${n}input_layernorm.weight`), H, s.eps);
      const mixed = s.types[l] === 'linear' ? this.#linear(n, h, L) : this.#full(n, h, L, /** @type {{ cos: Float32Array, sin: Float32Array }} */ (rope));
      for (let i = 0; i < x.length; i += 1) x[i] += mixed[i];
      const h2 = rmsNorm(x, this.get(`${n}post_attention_layernorm.weight`), H, s.eps);
      const g = matmul(h2, this.get(`${n}mlp.gate_proj.weight`), L, s.I, H);
      const u = matmul(h2, this.get(`${n}mlp.up_proj.weight`), L, s.I, H);
      for (let i = 0; i < g.length; i += 1) g[i] = silu(g[i]) * u[i];
      const d = matmul(g, this.get(`${n}mlp.down_proj.weight`), L, H, s.I);
      for (let i = 0; i < x.length; i += 1) x[i] += d[i];
      onStage?.(`layer.${l}`, x);
    }
    const out = rmsNorm(all ? x : x.subarray((L - 1) * H), this.get('norm.weight'), H, s.eps);
    onStage?.('final', out);
    return out;
  }

  /** Gated DeltaNet. @param {string} n @param {Float64Array} h @param {number} L */
  #linear(n, h, L) {
    const s = this.spec;
    const C = s.convDim;
    const qkv = matmul(h, this.get(`${n}linear_attn.in_proj_qkv.weight`), L, C, s.H);
    const z = matmul(h, this.get(`${n}linear_attn.in_proj_z.weight`), L, s.nv * s.dv, s.H);
    const b = matmul(h, this.get(`${n}linear_attn.in_proj_b.weight`), L, s.nv, s.H);
    const a = matmul(h, this.get(`${n}linear_attn.in_proj_a.weight`), L, s.nv, s.H);
    const w = this.get(`${n}linear_attn.conv1d.weight`);
    const c = new Float64Array(L * C);
    for (let t = 0; t < L; t += 1) {
      for (let ch = 0; ch < C; ch += 1) {
        let acc = 0;
        for (let j = 0; j < s.convK; j += 1) {
          const tt = t + j - (s.convK - 1);
          if (tt >= 0) acc += w[ch * s.convK + j] * qkv[tt * C + ch];
        }
        c[t * C + ch] = silu(acc);
      }
    }
    // q and k L2-normalized per head (q also scaled by dk^-½).
    for (let t = 0; t < L; t += 1) {
      for (let j = 0; j < 2 * s.nk; j += 1) {
        const base = t * C + j * s.dk;
        let ss = 0;
        for (let i = 0; i < s.dk; i += 1) ss += c[base + i] ** 2;
        const inv = (1 / Math.sqrt(ss + 1e-6)) * (j < s.nk ? 1 / Math.sqrt(s.dk) : 1);
        for (let i = 0; i < s.dk; i += 1) c[base + i] *= inv;
      }
    }
    const A = this.get(`${n}linear_attn.A_log`);
    const dt = this.get(`${n}linear_attn.dt_bias`);
    const o = new Float64Array(L * s.nv * s.dv);
    const group = s.nv / s.nk;
    for (let hv = 0; hv < s.nv; hv += 1) {
      const kh = Math.floor(hv / group);
      const S = new Float64Array(s.dk * s.dv);
      for (let t = 0; t < L; t += 1) {
        const q = c.subarray(t * C + kh * s.dk, t * C + (kh + 1) * s.dk);
        const k = c.subarray(t * C + s.nk * s.dk + kh * s.dk, t * C + s.nk * s.dk + (kh + 1) * s.dk);
        const v = c.subarray(t * C + 2 * s.nk * s.dk + hv * s.dv, t * C + 2 * s.nk * s.dk + (hv + 1) * s.dv);
        const beta = 1 / (1 + Math.exp(-b[t * s.nv + hv]));
        const decay = Math.exp(-Math.exp(A[hv]) * softplus(a[t * s.nv + hv] + dt[hv]));
        for (let i = 0; i < S.length; i += 1) S[i] *= decay;
        for (let vi = 0; vi < s.dv; vi += 1) {
          let kv = 0;
          for (let ki = 0; ki < s.dk; ki += 1) kv += S[ki * s.dv + vi] * k[ki];
          const delta = (v[vi] - kv) * beta;
          let acc = 0;
          for (let ki = 0; ki < s.dk; ki += 1) {
            S[ki * s.dv + vi] += k[ki] * delta;
            acc += S[ki * s.dv + vi] * q[ki];
          }
          o[t * s.nv * s.dv + hv * s.dv + vi] = acc;
        }
      }
    }
    // RMSNorm(o) · w · silu(z), per value head.
    const nw = this.get(`${n}linear_attn.norm.weight`);
    const normed = rmsNorm(o, nw, s.dv, s.eps, false);
    for (let i = 0; i < normed.length; i += 1) normed[i] *= silu(z[i]);
    return matmul(normed, this.get(`${n}linear_attn.out_proj.weight`), L, s.H, s.nv * s.dv);
  }

  /** Gated full attention, bidirectional. @param {string} n @param {Float64Array} h @param {number} L @param {{ cos: Float32Array, sin: Float32Array }} rope */
  #full(n, h, L, rope) {
    const s = this.spec;
    const D = s.headDim;
    const qw = s.heads * D * (s.gate ? 2 : 1);
    const qg = matmul(h, this.get(`${n}self_attn.q_proj.weight`), L, qw, s.H);
    const kr = matmul(h, this.get(`${n}self_attn.k_proj.weight`), L, s.kvHeads * D, s.H);
    const v = matmul(h, this.get(`${n}self_attn.v_proj.weight`), L, s.kvHeads * D, s.H);
    const half = s.rotary / 2;
    /** Per-head RMSNorm (zero-centred), then rotate-half rotary on the first `rotary` dims. */
    const normRope = (/** @type {Float64Array} */ src, /** @type {number} */ stride, /** @type {number} */ headStride, /** @type {number} */ heads, /** @type {Float64Array} */ w) => {
      const out = new Float64Array(L * heads * D);
      for (let t = 0; t < L; t += 1) {
        for (let hh = 0; hh < heads; hh += 1) {
          const base = t * stride + hh * headStride;
          let ss = 0;
          for (let d = 0; d < D; d += 1) ss += src[base + d] ** 2;
          const inv = 1 / Math.sqrt(ss / D + s.eps);
          const y = Float64Array.from({ length: D }, (_, d) => src[base + d] * inv * (1 + w[d]));
          for (let d = 0; d < D; d += 1) {
            let val = y[d];
            if (d < s.rotary) {
              const i = d % half;
              const cs = rope.cos[t * half + i];
              const sn = rope.sin[t * half + i];
              val = d < half ? y[d] * cs - y[d + half] * sn : y[d] * cs + y[d - half] * sn;
            }
            out[(t * heads + hh) * D + d] = val;
          }
        }
      }
      return out;
    };
    const q = normRope(qg, qw, D * (s.gate ? 2 : 1), s.heads, this.get(`${n}self_attn.q_norm.weight`));
    const k = normRope(kr, s.kvHeads * D, D, s.kvHeads, this.get(`${n}self_attn.k_norm.weight`));
    const att = new Float64Array(L * s.heads * D);
    const scale = 1 / Math.sqrt(D);
    const group = s.heads / s.kvHeads;
    const scores = new Float64Array(L);
    for (let hh = 0; hh < s.heads; hh += 1) {
      const kvh = Math.floor(hh / group);
      for (let i = 0; i < L; i += 1) {
        let max = -Infinity;
        for (let j = 0; j < L; j += 1) {
          let dot = 0;
          for (let d = 0; d < D; d += 1) dot += q[(i * s.heads + hh) * D + d] * k[(j * s.kvHeads + kvh) * D + d];
          scores[j] = dot * scale;
          max = Math.max(max, scores[j]);
        }
        let sum = 0;
        for (let j = 0; j < L; j += 1) {
          scores[j] = Math.exp(scores[j] - max);
          sum += scores[j];
        }
        for (let d = 0; d < D; d += 1) {
          let acc = 0;
          for (let j = 0; j < L; j += 1) acc += scores[j] * v[(j * s.kvHeads + kvh) * D + d];
          let y = acc / sum;
          if (s.gate) y *= 1 / (1 + Math.exp(-qg[i * qw + hh * 2 * D + D + d]));
          att[(i * s.heads + hh) * D + d] = y;
        }
      }
    }
    return matmul(att, this.get(`${n}self_attn.o_proj.weight`), L, s.H, s.heads * D);
  }
}
