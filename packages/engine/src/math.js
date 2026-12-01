// Double-precision helpers for the host side of the engine: the decision head and the CPU
// reference (the second link of the oracle chain, METHODOLOGY §6). Accuracy here is far below the
// tolerances (erf to ~1e-15), so the CPU reference measures the GPU, not its own rounding.

const TWO_OVER_SQRT_PI = 1.1283791670955126;
const INV_SQRT_PI = 0.5641895835477563;

/**
 * erf(x): Maclaurin series below |x| = 2.5, erfc continued fraction (modified Lentz) above.
 * @param {number} x
 * @returns {number}
 */
export function erf(x) {
  if (Number.isNaN(x)) return Number.NaN;
  const ax = Math.abs(x);
  if (ax < 2.5) {
    // erf(x) = 2/sqrt(pi) * sum_n (-1)^n x^(2n+1) / (n! (2n+1))
    const x2 = ax * ax;
    let term = ax;
    let sum = ax;
    for (let n = 1; n < 80; n += 1) {
      term *= -x2 / n;
      const add = term / (2 * n + 1);
      sum += add;
      if (Math.abs(add) < 1e-17 * Math.abs(sum)) break;
    }
    const r = TWO_OVER_SQRT_PI * sum;
    return x < 0 ? -r : r;
  }
  if (ax > 6) return x < 0 ? -1 : 1;
  // erfc(x) = exp(-x^2)/sqrt(pi) * 1/(x + (1/2)/(x + 1/(x + (3/2)/(x + 2/(x + ...)))))
  const tiny = 1e-300;
  let f = ax;
  let c = ax;
  let d = 0;
  for (let n = 1; n < 200; n += 1) {
    const a = n / 2;
    d = ax + a * d;
    d = Math.abs(d) < tiny ? tiny : d;
    c = ax + a / c;
    c = Math.abs(c) < tiny ? tiny : c;
    d = 1 / d;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  const erfc = (Math.exp(-ax * ax) * INV_SQRT_PI) / f;
  return x < 0 ? erfc - 1 : 1 - erfc;
}

/** GELU with the exact erf (PyTorch nn.GELU(approximate="none")). @param {number} x */
export function gelu(x) {
  return 0.5 * x * (1 + erf(x * Math.SQRT1_2));
}

/**
 * LayerNorm of one row in place (double precision), optional bias.
 * @param {Float64Array} row
 * @param {ArrayLike<number>} weight
 * @param {ArrayLike<number> | null} bias
 * @param {number} eps
 */
export function layerNormInPlace(row, weight, bias, eps) {
  const n = row.length;
  let mean = 0;
  for (let i = 0; i < n; i += 1) mean += row[i];
  mean /= n;
  let variance = 0;
  for (let i = 0; i < n; i += 1) variance += (row[i] - mean) ** 2;
  variance /= n;
  const inv = 1 / Math.sqrt(variance + eps);
  for (let i = 0; i < n; i += 1) row[i] = (row[i] - mean) * inv * weight[i] + (bias ? bias[i] : 0);
}

/**
 * Rotary tables exactly as PyTorch builds them in float32 (transformers 5.24, ModernBertRotaryEmbedding):
 * inv_freq = f32(1 / f32(base ** f32(2i / d))); angle = f32(t * inv_freq); cos and sin rounded to f32.
 * Returned as [tokens, d/2] (the two halves of `emb = cat(freqs, freqs)` are equal).
 * @param {number} tokens
 * @param {number} headDim
 * @param {number} base
 * @returns {{ cos: Float32Array, sin: Float32Array }}
 */
export function ropeTables(tokens, headDim, base) {
  const half = headDim / 2;
  const inv = new Float32Array(half);
  for (let i = 0; i < half; i += 1) {
    const exponent = Math.fround((2 * i) / headDim);
    inv[i] = Math.fround(1 / Math.fround(base ** exponent));
  }
  const cos = new Float32Array(tokens * half);
  const sin = new Float32Array(tokens * half);
  for (let t = 0; t < tokens; t += 1) {
    for (let i = 0; i < half; i += 1) {
      const angle = Math.fround(t * inv[i]);
      cos[t * half + i] = Math.cos(angle);
      sin[t * half + i] = Math.sin(angle);
    }
  }
  return { cos, sin };
}
