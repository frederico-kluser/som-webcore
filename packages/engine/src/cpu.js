// The CPU reference of the decision engine: the same ModernBERT pass as the WGSL kernels, in
// double precision, over the same weights as stored in the artifact (f32, FP16 or 8-bit). It is
// the second link of the oracle chain (METHODOLOGY §6): PyTorch FP32 → this → WGSL → browser.
// Made for Node tests, not for the browser: it decodes every weight to f64 (≈ 8 bytes per parameter).

import { fromBf16Bits, fromHalfBits } from './half.js';
import { gelu, layerNormInPlace, ropeTables } from './math.js';
import { planWeights } from './modernbert.js';
import { readSafetensors } from './safetensors.js';

/**
 * Decodes a stored tensor to f64.
 * @param {string} dtype
 * @param {Uint8Array} bytes
 * @returns {Float64Array}
 */
export function decodeTensor(dtype, bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dtype === 'F32') {
    const out = new Float64Array(bytes.byteLength / 4);
    for (let i = 0; i < out.length; i += 1) out[i] = view.getFloat32(i * 4, true);
    return out;
  }
  if (dtype === 'F16') {
    const out = new Float64Array(bytes.byteLength / 2);
    for (let i = 0; i < out.length; i += 1) out[i] = fromHalfBits(view.getUint16(i * 2, true));
    return out;
  }
  if (dtype === 'BF16') {
    const out = new Float64Array(bytes.byteLength / 2);
    for (let i = 0; i < out.length; i += 1) out[i] = fromBf16Bits(view.getUint16(i * 2, true));
    return out;
  }
  if (dtype === 'I8') {
    const out = new Float64Array(bytes.byteLength);
    for (let i = 0; i < out.length; i += 1) out[i] = view.getInt8(i);
    return out;
  }
  throw new TypeError(`decodeTensor: unsupported dtype ${dtype}`);
}

/**
 * Reads a whole safetensors stream into host tensors (tests only).
 * @param {AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>} source
 */
export async function readAllTensors(source) {
  /** @type {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} */
  const tensors = new Map();
  /** @type {import('./safetensors.js').SafetensorsHeader | null} */
  let header = null;
  await readSafetensors(source, {
    header(h) {
      header = h;
      for (const t of h.tensors) tensors.set(t.name, { dtype: t.dtype, shape: t.shape, bytes: new Uint8Array(t.bytes) });
    },
    data(t, bytes, within) {
      /** @type {{ bytes: Uint8Array }} */ (tensors.get(t.name)).bytes.set(bytes, within);
    },
  });
  return { header: /** @type {import('./safetensors.js').SafetensorsHeader} */ (/** @type {unknown} */ (header)), tensors };
}

export class CpuEncoder {
  /**
   * @param {import('./modernbert.js').ModernBertSpec} spec
   * @param {import('./safetensors.js').SafetensorsHeader} header
   * @param {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} tensors
   */
  constructor(spec, header, tensors) {
    this.spec = spec;
    const plan = planWeights(spec, header);
    this.plan = plan;
    const get = (/** @type {string} */ name) => /** @type {{ dtype: string, bytes: Uint8Array }} */ (tensors.get(name));
    const p = plan.prefix;
    const emb = get(plan.emb.name);
    this.embDtype = plan.embDtype;
    this.embTable = emb.dtype === 'I8' ? new Int8Array(emb.bytes.buffer, emb.bytes.byteOffset, emb.bytes.byteLength) : decodeTensor(emb.dtype, emb.bytes);
    this.embScale = plan.scale ? decodeTensor('F16', get(plan.scale.name).bytes) : null;
    this.q8Block = plan.q8Block;
    // Norms as stored: F32, or F16 (Laya's file, widened here to f64).
    const vec = (/** @type {string} */ name) => { const t = get(p + name); return decodeTensor(t.dtype, t.bytes); };
    // Matrices as stored, or 8-bit with an F16 scale per block of `q8Block` values of a row (the q8 artifact).
    const mat = (/** @type {string} */ name) => {
      const t = get(p + name);
      const v = decodeTensor(t.dtype, t.bytes);
      if (t.dtype !== 'I8') return v;
      const sc = decodeTensor('F16', get(`${p}${name}_scale`).bytes);
      const cols = /** @type {{ shape: number[] }} */ (/** @type {unknown} */ (tensors.get(p + name))).shape[1];
      const blocks = cols / plan.q8Block;
      for (let i = 0; i < v.length; i += 1) v[i] *= sc[Math.floor(i / cols) * blocks + Math.floor((i % cols) / plan.q8Block)];
      return v;
    };
    this.embNorm = vec('embeddings.norm.weight');
    this.finalNorm = vec('final_norm.weight');
    this.layers = [];
    for (let l = 0; l < spec.layers; l += 1) {
      this.layers.push({
        attnNorm: l > 0 ? vec(`layers.${l}.attn_norm.weight`) : null,
        qkv: mat(`layers.${l}.attn.Wqkv.weight`),
        wo: mat(`layers.${l}.attn.Wo.weight`),
        mlpNorm: vec(`layers.${l}.mlp_norm.weight`),
        wi: mat(`layers.${l}.mlp.Wi.weight`),
        wo2: mat(`layers.${l}.mlp.Wo.weight`),
      });
    }
    /** @type {Map<number, { cos: Float32Array, sin: Float32Array, tokens: number }>} */
    this.rope = new Map();
  }

  /** @param {number} base @param {number} tokens */
  #table(base, tokens) {
    const hit = this.rope.get(base);
    if (hit && hit.tokens >= tokens) return hit;
    const t = { ...ropeTables(tokens, this.spec.headDim, base), tokens };
    this.rope.set(base, t);
    return t;
  }

  /** One embedding row in f64. @param {number} id @param {Float64Array} out */
  #embed(id, out) {
    const H = this.spec.H;
    const table = /** @type {Float64Array | Int8Array} */ (this.embTable);
    if (this.embDtype === 'q8') {
      const blocks = H / this.q8Block;
      const scale = /** @type {Float64Array} */ (this.embScale);
      for (let d = 0; d < H; d += 1) out[d] = table[id * H + d] * scale[id * blocks + Math.floor(d / this.q8Block)];
    } else {
      for (let d = 0; d < H; d += 1) out[d] = table[id * H + d];
    }
  }

  /**
   * Final-normed hidden states at the [OPT] positions of each sequence, in order: Float64Array of (Σ K) × H.
   * @param {import('./webgpu/encoder.js').Sequence[]} sequences
   * @param {{ onStage?: (name: string, x: Float64Array, L: number) => void }} [options]
   */
  run(sequences, options = {}) {
    const H = this.spec.H;
    const rows = [];
    for (const q of sequences) {
      const r = this.#forward(Array.from(q.ids), Array.from(q.positions), options.onStage);
      rows.push(r);
    }
    const out = new Float64Array(rows.reduce((n, r) => n + r.length, 0));
    let at = 0;
    for (const r of rows) {
      out.set(r, at);
      at += r.length;
    }
    void H;
    return out;
  }

  /**
   * @param {number[]} ids
   * @param {number[]} positions
   * @param {((name: string, x: Float64Array, L: number) => void) | undefined} onStage
   */
  #forward(ids, positions, onStage) {
    const s = this.spec;
    const { H, I, heads, headDim: D } = s;
    const L = ids.length;
    const x = new Float64Array(L * H);
    const row = new Float64Array(H);
    for (let t = 0; t < L; t += 1) {
      this.#embed(ids[t], row);
      layerNormInPlace(row, this.embNorm, null, s.eps);
      x.set(row, t * H);
    }
    onStage?.('embeddings', x, L);
    const h = new Float64Array(L * H);
    const qkv = new Float64Array(L * 3 * H);
    const att = new Float64Array(L * H);
    const m = new Float64Array(L * 2 * I);
    const g = new Float64Array(L * I);
    const scores = new Float64Array(L);
    const half = D / 2;
    for (let l = 0; l < s.layers; l += 1) {
      const w = this.layers[l];
      const kind = s.types[l];
      // pre-attention norm (layer 0: identity)
      for (let t = 0; t < L; t += 1) {
        row.set(x.subarray(t * H, (t + 1) * H));
        if (w.attnNorm) layerNormInPlace(row, w.attnNorm, null, s.eps);
        h.set(row, t * H);
      }
      matmul(h, w.qkv, qkv, L, 3 * H, H);
      const { cos, sin } = this.#table(s.ropeBase[kind], L);
      for (let t = 0; t < L; t += 1) {
        for (let part = 0; part < 2; part += 1) {
          for (let hd = 0; hd < heads; hd += 1) {
            const b = t * 3 * H + part * H + hd * D;
            for (let i = 0; i < half; i += 1) {
              const c = cos[t * half + i];
              const sn = sin[t * half + i];
              const x1 = qkv[b + i];
              const x2 = qkv[b + i + half];
              qkv[b + i] = x1 * c - x2 * sn;
              qkv[b + i + half] = x2 * c + x1 * sn;
            }
          }
        }
      }
      const scale = D ** -0.5;
      for (let hd = 0; hd < heads; hd += 1) {
        for (let t = 0; t < L; t += 1) {
          const j0 = kind === 'full' ? 0 : Math.max(0, t - s.window);
          const j1 = kind === 'full' ? L : Math.min(L, t + s.window + 1);
          let max = -Infinity;
          for (let j = j0; j < j1; j += 1) {
            let acc = 0;
            for (let d = 0; d < D; d += 1) acc += qkv[t * 3 * H + hd * D + d] * qkv[j * 3 * H + H + hd * D + d];
            scores[j] = acc * scale;
            if (scores[j] > max) max = scores[j];
          }
          let sum = 0;
          for (let j = j0; j < j1; j += 1) {
            scores[j] = Math.exp(scores[j] - max);
            sum += scores[j];
          }
          for (let d = 0; d < D; d += 1) {
            let acc = 0;
            for (let j = j0; j < j1; j += 1) acc += scores[j] * qkv[j * 3 * H + 2 * H + hd * D + d];
            att[t * H + hd * D + d] = acc / sum;
          }
        }
      }
      matmulAdd(att, w.wo, x, L, H, H);
      for (let t = 0; t < L; t += 1) {
        row.set(x.subarray(t * H, (t + 1) * H));
        layerNormInPlace(row, w.mlpNorm, null, s.eps);
        h.set(row, t * H);
      }
      matmul(h, w.wi, m, L, 2 * I, H);
      for (let t = 0; t < L; t += 1) {
        for (let i = 0; i < I; i += 1) g[t * I + i] = gelu(m[t * 2 * I + i]) * m[t * 2 * I + I + i];
      }
      matmulAdd(g, w.wo2, x, L, H, I);
      onStage?.(`layers.${l}`, x, L);
    }
    const out = new Float64Array(positions.length * H);
    for (let k = 0; k < positions.length; k += 1) {
      row.set(x.subarray(positions[k] * H, (positions[k] + 1) * H));
      layerNormInPlace(row, this.finalNorm, null, s.eps);
      out.set(row, k * H);
    }
    return out;
  }
}

/** y[M, N] = x[M, K] · w[N, K]^T @param {Float64Array} x @param {Float64Array} w @param {Float64Array} y @param {number} M @param {number} N @param {number} K */
function matmul(x, w, y, M, N, K) {
  for (let r = 0; r < M; r += 1) {
    const xr = r * K;
    for (let c = 0; c < N; c += 1) {
      const wc = c * K;
      let acc = 0;
      for (let k = 0; k < K; k += 1) acc += x[xr + k] * w[wc + k];
      y[r * N + c] = acc;
    }
  }
}

/** y[M, N] += x[M, K] · w[N, K]^T @param {Float64Array} x @param {Float64Array} w @param {Float64Array} y @param {number} M @param {number} N @param {number} K */
function matmulAdd(x, w, y, M, N, K) {
  for (let r = 0; r < M; r += 1) {
    const xr = r * K;
    for (let c = 0; c < N; c += 1) {
      const wc = c * K;
      let acc = 0;
      for (let k = 0; k < K; k += 1) acc += x[xr + k] * w[wc + k];
      y[r * N + c] += acc;
    }
  }
}
