// WGSL kernels of the decision engine (activity K-02): a ModernBERT encoder pass for one sequence.
//
// Rules (ROADMAP §6.2): arithmetic in f32 everywhere; weights read as stored — f32, or FP16 packed
// two per u32 and decoded with `unpack2x16float`, or BF16 packed two per u32 and widened exactly with
// a shift (`bitcast<f32>(w << 16u)`, `bitcast<f32>(w & 0xffff0000u)`), or 8-bit with an FP16 scale per
// block of 32 (decoded with `extractBits`) — so no optional feature (`shader-f16`, `subgroups`) is needed; at
// most 256 invocations and 8 KiB of workgroup memory per kernel, inside the WebGPU defaults that
// every adapter grants. Every kernel reads the sequence length from the per-sequence uniform `P`.
//
// The erf polynomial in ERF_WGSL is copied from @johnhenry/backend-webgpu 0.6.0, src/kernels.ts, and
// the attention kernel is adapted from its sdpaFastKernel (MIT, Copyright (c) 2026 John Henry; see
// packages/engine/ORIGIN.md); everything else is this project's (Apache-2.0).

/** BF16 pairs in a u32 (the low half first, as stored little-endian): exact widening to f32. */
export const BF16_WGSL = /* wgsl */ `
fn bf16lo(w: u32) -> f32 { return bitcast<f32>(w << 16u); }
fn bf16hi(w: u32) -> f32 { return bitcast<f32>(w & 0xffff0000u); }
fn bf16at(w: u32, odd: bool) -> f32 { return bitcast<f32>(select(w << 16u, w & 0xffff0000u, odd)); }`;

/** Per-sequence uniform: one struct, written once per sequence. */
export const PARAMS_WGSL = /* wgsl */ `
struct Params {
  L: u32,       // tokens in the sequence
  K: u32,       // [OPT] rows to gather
  outBase: u32, // first output row of this sequence
  qtype: u32,   // the question type, for heads that embed it (Laya)
}`;

// erf with max abs error ~1.6e-7 in f32: odd polynomial on |x|<1, Numerical Recipes erfc form beyond.
// Copied verbatim from @johnhenry/backend-webgpu 0.6.0 (MIT) — see the header of this file.
export const ERF_WGSL = /* wgsl */ `
fn erf_(x: f32) -> f32 {
  let z = abs(x);
  if (z < 1.0) {
    let u = x * x;
    var p = 7.933111375e-5;
    p = fma(u, p, -8.034733209e-4);
    p = fma(u, p, 5.191205827e-3);
    p = fma(u, p, -2.685539311e-2);
    p = fma(u, p, 1.128362558e-1);
    p = fma(u, p, -3.761262987e-1);
    p = fma(u, p, 1.128379167);
    return x * p;
  }
  let t = 1.0 / (1.0 + 0.5 * z);
  var p = 0.17087277;
  p = fma(t, p, -0.82215223);
  p = fma(t, p, 1.48851587);
  p = fma(t, p, -1.13520398);
  p = fma(t, p, 0.27886807);
  p = fma(t, p, -0.18628806);
  p = fma(t, p, 0.09678418);
  p = fma(t, p, 0.37409196);
  p = fma(t, p, 1.00002368);
  p = fma(t, p, -1.26551223);
  let r = 1.0 - t * exp(-z * z + p);
  return select(r, -r, x < 0.0);
}
fn gelu_(x: f32) -> f32 { return 0.5 * x * (1.0 + erf_(x * 0.70710678118654752)); }`;

/**
 * Row reduction helpers for LayerNorm kernels with T threads, each holding V values of the row.
 * @param {number} T threads (a power of two)
 */
function reduceWgsl(T) {
  return /* wgsl */ `
var<workgroup> red: array<f32, ${T}>;
fn rowSum(v: f32, lid: u32) -> f32 {
  red[lid] = v;
  workgroupBarrier();
  for (var s = ${T / 2}u; s > 0u; s = s >> 1u) {
    if (lid < s) { red[lid] = red[lid] + red[lid + s]; }
    workgroupBarrier();
  }
  let r = red[0];
  workgroupBarrier();
  return r;
}`;
}

/**
 * Threads per LayerNorm row: the power of two at or above H / 4 (each thread holds 4 values), at
 * most 256. When H / 4 is not a power of two (mmBERT: H = 768, 192 values per thread group), the
 * threads past H / 4 hold zeros, take part in the reductions and write nothing.
 * @param {number} H
 */
export function normThreads(H) {
  if (H % 4 !== 0 || H / 4 > 256) throw new RangeError(`hidden size ${H}: LayerNorm kernels need H divisible by 4 and H/4 up to 256`);
  let T = 1;
  while (T < H / 4) T *= 2;
  return T;
}

/**
 * LayerNorm statistics over the row, with every thread of the workgroup (the reductions have
 * barriers): `vals` holds zeros in the threads past H / 4, and their deviation is zeroed too.
 * @param {number} H
 */
function normStats(H) {
  return /* wgsl */ `
  let mean = rowSum(vals.x + vals.y + vals.z + vals.w, lid) / ${H}.0;
  let d = select(vec4<f32>(0.0), vals - vec4<f32>(mean), inrow);
  let variance = rowSum(dot(d, d), lid) / ${H}.0;
  let inv = inverseSqrt(variance + EPS);`;
}

/**
 * The normalized values of this thread, scaled by w (and shifted by b); only in active threads.
 * @param {boolean} bias
 */
function normApply(bias) {
  return /* wgsl */ `
    let wv = vec4<f32>(nw[NOFF + c], nw[NOFF + c + 1u], nw[NOFF + c + 2u], nw[NOFF + c + 3u]);
    var y = d * vec4<f32>(inv) * wv;
    ${bias ? 'y = y + vec4<f32>(nb[NOFF + c], nb[NOFF + c + 1u], nb[NOFF + c + 2u], nb[NOFF + c + 3u]);' : ''}`;
}

/**
 * Token embedding + LayerNorm, one workgroup per token.
 * Bindings: 0 P, 1 ids (u32), 2 table, 3 scales (q8 only: the binding does not exist otherwise), 4 norm weights (f32), 5 out x (f32),
 * and, when the table is in several buffers (`chunks` > 1, `rowsPerChunk` rows each), 6, 7 … its other parts.
 * @param {{ H: number, eps: number, dtype: 'f32' | 'f16' | 'bf16' | 'q8', normOffset: number, block?: number, chunks?: number, rowsPerChunk?: number }} o
 */
export function embedLayerNormKernel({ H, eps, dtype, normOffset, block = 32, chunks = 1, rowsPerChunk = 0 }) {
  const T = normThreads(H);
  const table = dtype === 'f32' ? 'array<f32>' : 'array<u32>';
  if (chunks > 5) throw new RangeError(`an embedding table in ${chunks} buffers: at most 5 fit in the default binding limits`);
  const tabName = (/** @type {number} */ k) => (k === 0 ? 'tab' : `tab${k}`);
  /** One read per part of the table, chosen by the row's part (WGSL cannot index across bindings). @param {(name: string) => string} read */
  const byChunk = (read) => {
    if (chunks === 1) return read('tab');
    let code = '';
    for (let k = 0; k < chunks; k += 1) code += `${k === 0 ? '' : ' else '}${k < chunks - 1 ? `if (pidx == ${k}u) ` : ''}{ ${read(tabName(k))} }`;
    return `let pidx = row / ${rowsPerChunk}u; let lrow = row - pidx * ${rowsPerChunk}u;\n    ${code}`;
  };
  const rowExpr = chunks === 1 ? 'row' : 'lrow';
  let load;
  if (dtype === 'f32') {
    load = byChunk((t) => `let base = ${rowExpr} * H + c; vals = vec4<f32>(${t}[base], ${t}[base + 1u], ${t}[base + 2u], ${t}[base + 3u]);`);
  } else if (dtype === 'f16') {
    load = byChunk((t) => `let w = (${rowExpr} * H + c) / 2u; let a = unpack2x16float(${t}[w]); let b = unpack2x16float(${t}[w + 1u]); vals = vec4<f32>(a.x, a.y, b.x, b.y);`);
  } else if (dtype === 'bf16') {
    load = byChunk((t) => `let w = (${rowExpr} * H + c) / 2u; let a = ${t}[w]; let b = ${t}[w + 1u]; vals = vec4<f32>(bf16lo(a), bf16hi(a), bf16lo(b), bf16hi(b));`);
  } else {
    // 4 int8 in one u32 (little-endian), sign-extended by extractBits on an i32; one FP16 scale per block
    // (the scales of every row in one buffer, indexed by the row in the whole table).
    load = `var q = 0i;
    ${byChunk((t) => `q = bitcast<i32>(${t}[(${rowExpr} * H + c) / 4u]);`)}
    let blocks = H / ${block}u;
    let si = row * blocks + c / ${block}u;
    let s = unpack2x16float(sc[si / 2u])[si % 2u];
    vals = vec4<f32>(f32(extractBits(q, 0u, 8u)), f32(extractBits(q, 8u, 8u)), f32(extractBits(q, 16u, 8u)), f32(extractBits(q, 24u, 8u))) * s;`;
  }
  return /* wgsl */ `${PARAMS_WGSL}
${dtype === 'bf16' ? BF16_WGSL : ''}
const H = ${H}u;
const EPS = ${eps};
const NOFF = ${normOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> ids: array<u32>;
@group(0) @binding(2) var<storage, read> tab: ${table};
${dtype === 'q8' ? '@group(0) @binding(3) var<storage, read> sc: array<u32>;' : ''}
@group(0) @binding(4) var<storage, read> nw: array<f32>;
@group(0) @binding(5) var<storage, read_write> x: array<f32>;
${Array.from({ length: chunks - 1 }, (_, k) => `@group(0) @binding(${6 + k}) var<storage, read> ${tabName(k + 1)}: ${table};`).join('\n')}
${reduceWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  if (t >= P.L) { return; }
  let row = ids[t];
  let c = lid * 4u;
  let inrow = lid < ${H / 4}u;
  var vals = vec4<f32>(0.0);
  if (inrow) {
    ${load}
  }
  ${normStats(H)}
  if (inrow) {
    ${normApply(false)}
    let o = t * H + c;
    x[o] = y.x; x[o + 1u] = y.y; x[o + 2u] = y.z; x[o + 3u] = y.w;
  }
}`;
}

/**
 * LayerNorm over L rows, one workgroup per row. Bindings: 0 P, 1 in (f32), 2 norm weights (f32), 3 out (f32),
 * 4 norm bias (f32; only with `bias`).
 * @param {{ H: number, eps: number, normOffset: number, bias?: boolean }} o
 */
export function layerNormKernel({ H, eps, normOffset, bias = false }) {
  const T = normThreads(H);
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const EPS = ${eps};
const NOFF = ${normOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> nw: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<f32>;
${bias ? '@group(0) @binding(4) var<storage, read> nb: array<f32>;' : ''}
${reduceWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  if (t >= P.L) { return; }
  let c = lid * 4u;
  let i = t * H + c;
  let inrow = lid < ${H / 4}u;
  var vals = vec4<f32>(0.0);
  if (inrow) { vals = vec4<f32>(src[i], src[i + 1u], src[i + 2u], src[i + 3u]); }
  ${normStats(H)}
  if (inrow) {
    ${normApply(bias)}
    dst[i] = y.x; dst[i + 1u] = y.y; dst[i + 2u] = y.z; dst[i + 3u] = y.w;
  }
}`;
}

/**
 * Y[M, N] = act(X[M, K] · W[N, K]^T + b) (+ R), tiles of 64×64 with steps of 16 along K and 256 threads, each
 * computing 4×4 outputs with vec4 arithmetic. Both tiles sit transposed in workgroup memory as
 * vec4 (k-major: 4 consecutive rows per vec4), so in the inner loop thread (tx, ty) reads
 * As[k][ty] and Bs[k][tx] — consecutive threads, consecutive 16-byte words, no bank conflicts;
 * 8 KiB of workgroup memory. Function-scope vectors are written by component; workgroup memory
 * only by whole vec4. W is f32, FP16 packed two per u32 along K (`unpack2x16float`), or 8-bit (`q8`:
 * four int8 per u32 along K, sign-extended by `extractBits`, times the FP16 scale of their block of 32
 * values of the row, from binding 5: [N, K / 32] packed two per u32), or BF16 packed two per u32 along K
 * (widened exactly by a shift).
 * With `residual`, Y is read and added in place (Y = R + X·W^T + b): each output is read and written
 * by the same thread. Bindings: 0 P, 1 X, 2 W, 3 Y, 4 bias (f32; only with `bias`). M = P.L rows (P.K
 * with rows 'K': the option rows of a head); N and K fixed. With `outBase`, output row r is written
 * at row P.outBase + r.
 * With `mul`, Y is multiplied in place (Y = Y ⊙ (X·W^T)): the SwiGLU of a decoder, after Y = silu(X·Wg^T).
 * @param {{ N: number, K: number, wdtype: 'f32' | 'f16' | 'bf16' | 'q8', residual: boolean, wOffset: number, bias?: boolean, act?: 'none' | 'relu' | 'gelu' | 'silu', rows?: 'L' | 'K', outBase?: boolean, mul?: boolean }} o
 *   wOffset: first element of W in its buffer (in f32 elements, or in u32 words for f16 and q8)
 */
export function gemmKernel({ N, K, wdtype, residual, wOffset, bias = false, act = 'none', rows = 'L', outBase = false, mul = false }) {
  if (mul && residual) throw new RangeError('gemm: mul and residual are two different epilogues');
  if (K % 16 !== 0) throw new RangeError(`gemm: K = ${K} must be a multiple of 16`);
  if (wdtype === 'q8' && K % 32 !== 0) throw new RangeError(`gemm: K = ${K} must be a multiple of 32 for 8-bit weights (one scale per block of 32)`);
  if (residual && act !== 'none') throw new RangeError('gemm: an activation and a residual in the same epilogue are not supported');
  const epilogue = [bias ? 'v = v + bv[c];' : '', act === 'relu' ? 'v = max(v, 0.0);' : act === 'gelu' ? 'v = gelu_(v);' : act === 'silu' ? 'v = silu_(v);' : ''].join(' ');
  const wArray = wdtype === 'f32' ? 'array<f32>' : 'array<u32>';
  // Thread lid loads column k = lid % 16 of rows 4·(lid / 16) … +3 of each tile — consecutive
  // threads read consecutive k of a row (coalesced) — and stores them as one vec4 (no partial writes).
  const loadW = wdtype === 'f32'
    ? `var wv = vec4<f32>(0.0);
      for (var c = 0u; c < 4u; c = c + 1u) {
        let r = n0 + r4 * 4u + c;
        if (r < N) { wv[c] = w[WOFF + r * K + k0 + kc]; }
      }`
    : wdtype === 'q8'
    ? `var wv = vec4<f32>(0.0);
      for (var c = 0u; c < 4u; c = c + 1u) {
        let r = n0 + r4 * 4u + c;
        if (r < N) {
          let e = r * K + k0 + kc;
          let si = r * (K / 32u) + (k0 + kc) / 32u;
          wv[c] = f32(extractBits(bitcast<i32>(w[WOFF + e / 4u]), 8u * (e % 4u), 8u)) * unpack2x16float(ws[si / 2u])[si % 2u];
        }
      }`
    : wdtype === 'bf16'
    ? `var wv = vec4<f32>(0.0);
      for (var c = 0u; c < 4u; c = c + 1u) {
        let r = n0 + r4 * 4u + c;
        if (r < N) { let e = r * K + k0 + kc; wv[c] = bf16at(w[WOFF + e / 2u], (e % 2u) == 1u); }
      }`
    : `var wv = vec4<f32>(0.0);
      for (var c = 0u; c < 4u; c = c + 1u) {
        let r = n0 + r4 * 4u + c;
        if (r < N) { let e = r * K + k0 + kc; wv[c] = unpack2x16float(w[WOFF + e / 2u])[e % 2u]; }
      }`;
  return /* wgsl */ `${PARAMS_WGSL}
${act === 'gelu' ? ERF_WGSL : ''}
${act === 'silu' ? 'fn silu_(x: f32) -> f32 { return x / (1.0 + exp(-x)); }' : ''}
${wdtype === 'bf16' ? BF16_WGSL : ''}
const N = ${N}u;
const K = ${K}u;
const WOFF = ${wOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> xin: array<f32>;
@group(0) @binding(2) var<storage, read> w: ${wArray};
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
${bias ? '@group(0) @binding(4) var<storage, read> bv: array<f32>;' : ''}
${wdtype === 'q8' ? '@group(0) @binding(5) var<storage, read> ws: array<u32>;' : ''}
var<workgroup> As: array<vec4<f32>, 256>;
var<workgroup> Bs: array<vec4<f32>, 256>;
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) l: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let M = ${rows === 'K' ? 'P.K' : 'P.L'};
  let m0 = wid.y * 64u;
  let n0 = wid.x * 64u;
  if (m0 >= M) { return; }
  let kc = lid % 16u;
  let r4 = lid / 16u;
  var acc: array<vec4<f32>, 4>;
  for (var k0 = 0u; k0 < K; k0 = k0 + 16u) {
    var xv = vec4<f32>(0.0);
    for (var c = 0u; c < 4u; c = c + 1u) {
      let r = m0 + r4 * 4u + c;
      if (r < M) { xv[c] = xin[r * K + k0 + kc]; }
    }
    ${loadW}
    As[kc * 16u + r4] = xv;
    Bs[kc * 16u + r4] = wv;
    workgroupBarrier();
    for (var kk = 0u; kk < 16u; kk = kk + 1u) {
      let a = As[kk * 16u + l.y];
      let b = Bs[kk * 16u + l.x];
      acc[0] = fma(vec4<f32>(a.x), b, acc[0]);
      acc[1] = fma(vec4<f32>(a.y), b, acc[1]);
      acc[2] = fma(vec4<f32>(a.z), b, acc[2]);
      acc[3] = fma(vec4<f32>(a.w), b, acc[3]);
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i = i + 1u) {
    let r = m0 + l.y * 4u + i;
    if (r >= M) { continue; }
    for (var j = 0u; j < 4u; j = j + 1u) {
      let c = n0 + l.x * 4u + j;
      if (c >= N) { continue; }
      let o = ${outBase ? '(P.outBase + r)' : 'r'} * N + c;
      var v = acc[i][j];
      ${epilogue}
      ${residual ? 'y[o] = y[o] + v;' : mul ? 'y[o] = y[o] * v;' : 'y[o] = v;'}
    }
  }
}`;
}

/**
 * Rotary embedding ("rotate half"), in place on the q and k parts of qkv [L, 3H]:
 * for i < D/2: x[i]' = x[i]·cos − x[i+D/2]·sin; x[i+D/2]' = x[i+D/2]·cos + x[i]·sin.
 * One thread per (token, q or k, head, pair). Bindings: 0 P, 1 qkv, 2 cos, 3 sin ([T, D/2], f32).
 * @param {{ H: number, heads: number, headDim: number }} o
 */
export function ropeKernel({ H, heads, headDim }) {
  const half = headDim / 2;
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const HEADS = ${heads}u;
const D = ${headDim}u;
const HALF = ${half}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read_write> qkv: array<f32>;
@group(0) @binding(2) var<storage, read> cosT: array<f32>;
@group(0) @binding(3) var<storage, read> sinT: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = g.x + g.y * nwg.x * 64u;
  let perToken = 2u * HEADS * HALF;
  if (idx >= P.L * perToken) { return; }
  let t = idx / perToken;
  let r = idx % perToken;
  let part = r / (HEADS * HALF);      // 0 = q, 1 = k
  let head = (r / HALF) % HEADS;
  let i = r % HALF;
  let base = t * 3u * H + part * H + head * D;
  let c = cosT[t * HALF + i];
  let s = sinT[t * HALF + i];
  let x1 = qkv[base + i];
  let x2 = qkv[base + i + HALF];
  qkv[base + i] = x1 * c - x2 * s;
  qkv[base + i + HALF] = x2 * c + x1 * s;
}`;
}

/**
 * Attention, flash style, register-blocked — adapted from `sdpaFastKernel` of
 * @johnhenry/backend-webgpu 0.6.0, src/kernels.ts (MIT, Copyright (c) 2026 John Henry; see
 * packages/engine/ORIGIN.md). Changes: 16 queries and 64 threads per workgroup instead of 32 and 128
 * (13.6 KiB of workgroup memory, inside the WebGPU default of 16 KiB); Q, K and V read straight from
 * the qkv buffer [L, 3H]; no mask buffer — the window is computed (|i − j| ≤ window in sliding
 * layers) and the key tiles outside it are never visited; head size 64.
 * One workgroup per (block of 16 queries, head). Scores: thread t takes rows 2·(t / 8) + {0, 1} and
 * keys 2·(t % 8) + {0, 1} of the tile, with vec4 dot products; online softmax with 4 lanes per row;
 * P·V: thread t accumulates rows 2·(t / 8) + {0, 1}, vec4 columns t % 8 and t % 8 + 8.
 * Bindings: 0 P, 1 qkv [L, 3H] (read as vec4), 2 out [L, H]. Grid: (ceil(L / 16), heads).
 * @param {{ H: number, headDim: number, window: number | null, scale: number }} o
 */
export function attentionKernel({ H, headDim, window, scale }) {
  if (headDim !== 64) throw new RangeError(`attention: head size ${headDim}; the kernel is written for 64`);
  const range = window === null
    ? 'let kLo = 0u; let kHi = P.L;'
    : `let kLo = (select(0u, q0 - ${window}u, q0 > ${window}u) / BKV) * BKV; let kHi = min(P.L, q0 + BQ + ${window}u);`;
  const visible = window === null ? 'true' : `abs(i32(qg) - i32(kg)) <= ${window}`;
  return /* wgsl */ `${PARAMS_WGSL}
const H4 = ${H / 4}u;
const D4 = 16u;
const KP = 17u;
const BQ = 16u;
const BKV = 16u;
const WG = 64u;
const SCALE = ${scale};
const NEG = -3.0e38;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> qkv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> outp: array<f32>;
var<workgroup> Qs: array<vec4<f32>, 256>;
var<workgroup> Ks: array<vec4<f32>, 272>;
var<workgroup> Vs: array<vec4<f32>, 256>;
var<workgroup> S: array<f32, 272>;
var<workgroup> red: array<f32, 64>;
var<workgroup> Ms: array<f32, 16>;
var<workgroup> Ls: array<f32, 16>;
var<workgroup> Al: array<f32, 16>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let q0 = wid.x * BQ;
  let h = wid.y;
  if (q0 >= P.L) { return; }
  let row4 = 3u * H4;
  let sr = (lid / 8u) * 2u;
  let sc = (lid % 8u) * 2u;
  let rr = lid / 4u;
  let lane = lid % 4u;
  let orow = (lid / 8u) * 2u;
  let ocol = lid % 8u;
  for (var t = lid; t < BQ * D4; t = t + WG) {
    var x = vec4<f32>(0.0);
    let qi = q0 + t / D4;
    if (qi < P.L) { x = qkv[qi * row4 + h * D4 + t % D4] * SCALE; }
    Qs[t] = x;
  }
  if (lid < BQ) { Ms[lid] = NEG; Ls[lid] = 0.0; }
  var o00 = vec4<f32>(0.0);
  var o01 = vec4<f32>(0.0);
  var o10 = vec4<f32>(0.0);
  var o11 = vec4<f32>(0.0);
  ${range}
  for (var kt = kLo; kt < kHi; kt = kt + BKV) {
    for (var t = lid; t < BKV * D4; t = t + WG) {
      let kj = t / D4;
      let d = t % D4;
      var kx = vec4<f32>(0.0);
      var vx = vec4<f32>(0.0);
      if (kt + kj < kHi) {
        let base = (kt + kj) * row4 + h * D4 + d;
        kx = qkv[base + H4];
        vx = qkv[base + 2u * H4];
      }
      Ks[kj * KP + d] = kx;
      Vs[t] = vx;
    }
    workgroupBarrier();
    var s00 = 0.0;
    var s01 = 0.0;
    var s10 = 0.0;
    var s11 = 0.0;
    for (var d = 0u; d < D4; d = d + 1u) {
      let qa = Qs[sr * D4 + d];
      let qb = Qs[(sr + 1u) * D4 + d];
      let ka = Ks[sc * KP + d];
      let kb = Ks[(sc + 1u) * KP + d];
      s00 = s00 + dot(qa, ka);
      s01 = s01 + dot(qa, kb);
      s10 = s10 + dot(qb, ka);
      s11 = s11 + dot(qb, kb);
    }
    for (var a = 0u; a < 2u; a = a + 1u) {
      for (var c = 0u; c < 2u; c = c + 1u) {
        let qg = q0 + sr + a;
        let kg = kt + sc + c;
        var s = select(select(s11, s10, c == 0u), select(s01, s00, c == 0u), a == 0u);
        if (qg >= P.L || kg >= kHi || !(${visible})) { s = NEG; }
        S[(sr + a) * 17u + sc + c] = s;
      }
    }
    workgroupBarrier();
    // Online softmax: 4 lanes per row, 4 keys per lane.
    let sb = rr * 17u + lane * 4u;
    var lm = NEG;
    for (var j = 0u; j < 4u; j = j + 1u) { lm = max(lm, S[sb + j]); }
    red[lid] = lm;
    workgroupBarrier();
    let mprev = Ms[rr];
    let mnew = max(mprev, max(max(red[rr * 4u], red[rr * 4u + 1u]), max(red[rr * 4u + 2u], red[rr * 4u + 3u])));
    let live = mnew > -1.0e38;
    var ls = 0.0;
    for (var j = 0u; j < 4u; j = j + 1u) {
      let s = S[sb + j];
      var p = 0.0;
      if (live && s > -1.0e38) { p = exp(s - mnew); }
      S[sb + j] = p;
      ls = ls + p;
    }
    workgroupBarrier();
    red[lid] = ls;
    workgroupBarrier();
    if (lane == 0u) {
      let alpha = select(1.0, exp(mprev - mnew), live);
      Ls[rr] = Ls[rr] * alpha + red[lid] + red[lid + 1u] + red[lid + 2u] + red[lid + 3u];
      Ms[rr] = mnew;
      Al[rr] = alpha;
    }
    workgroupBarrier();
    let al0 = Al[orow];
    let al1 = Al[orow + 1u];
    o00 = o00 * al0;
    o01 = o01 * al0;
    o10 = o10 * al1;
    o11 = o11 * al1;
    for (var j = 0u; j < BKV; j = j + 1u) {
      let p0 = S[orow * 17u + j];
      let p1 = S[(orow + 1u) * 17u + j];
      let v0 = Vs[j * D4 + ocol];
      let v1 = Vs[j * D4 + ocol + 8u];
      o00 = o00 + p0 * v0;
      o01 = o01 + p0 * v1;
      o10 = o10 + p1 * v0;
      o11 = o11 + p1 * v1;
    }
    workgroupBarrier();
  }
  for (var a = 0u; a < 2u; a = a + 1u) {
    let qg = q0 + orow + a;
    if (qg < P.L) {
      let inv = 1.0 / Ls[orow + a];
      let x0 = select(o10, o00, a == 0u) * inv;
      let x1 = select(o11, o01, a == 0u) * inv;
      let ob = qg * H4 * 4u + h * 64u;
      for (var c = 0u; c < 4u; c = c + 1u) {
        outp[ob + ocol * 4u + c] = x0[c];
        outp[ob + (ocol + 8u) * 4u + c] = x1[c];
      }
    }
  }
}`;
}

/**
 * GeGLU: g[t, i] = gelu(m[t, i]) · m[t, I + i] (transformers ModernBertMLP: act(input) * gate).
 * Bindings: 0 P, 1 m [L, 2I], 2 g [L, I].
 * @param {{ I: number }} o
 */
export function gegluKernel({ I }) {
  return /* wgsl */ `${PARAMS_WGSL}
${ERF_WGSL}
const I = ${I}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> m: array<f32>;
@group(0) @binding(2) var<storage, read_write> g: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = gid.x + gid.y * nwg.x * 64u;
  if (idx >= P.L * I) { return; }
  let t = idx / I;
  let i = idx % I;
  g[idx] = gelu_(m[t * 2u * I + i]) * m[t * 2u * I + I + i];
}`;
}

/**
 * The [OPT] rows: out[P.outBase + k] = LayerNorm_final(x[pos[k]]), one workgroup per option. Only
 * these K rows are normalized and read back (K × H floats, not [L, H]). Without `base`, row k is
 * written at k (a head that scores the rows of one sequence at a time).
 * Bindings: 0 P, 1 positions (u32), 2 x, 3 norm weights, 4 out rows, 5 norm bias (only with `bias`).
 * @param {{ H: number, eps: number, normOffset: number, bias?: boolean, base?: boolean }} o
 */
export function gatherNormKernel({ H, eps, normOffset, bias = false, base = true }) {
  const T = normThreads(H);
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const EPS = ${eps};
const NOFF = ${normOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> pos: array<u32>;
@group(0) @binding(2) var<storage, read> src: array<f32>;
@group(0) @binding(3) var<storage, read> nw: array<f32>;
@group(0) @binding(4) var<storage, read_write> rows: array<f32>;
${bias ? '@group(0) @binding(5) var<storage, read> nb: array<f32>;' : ''}
${reduceWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let k = wid.x;
  if (k >= P.K) { return; }
  let t = pos[k];
  let c = lid * 4u;
  let i = t * H + c;
  let inrow = lid < ${H / 4}u;
  var vals = vec4<f32>(0.0);
  if (inrow) { vals = vec4<f32>(src[i], src[i + 1u], src[i + 2u], src[i + 3u]); }
  ${normStats(H)}
  if (inrow) {
    ${normApply(bias)}
    let o = (${base ? 'P.outBase + ' : ''}k) * H + c;
    rows[o] = y.x; rows[o + 1u] = y.y; rows[o + 2u] = y.z; rows[o + 3u] = y.w;
  }
}`;
}

/**
 * x[t, :] += table[P.qtype, :] for every token t < P.L: Laya adds its question-type embedding to every
 * position before the decision head. Bindings: 0 P, 1 table [types, H] (f32), 2 x [L, H].
 * @param {{ H: number }} o
 */
export function addTypeKernel({ H }) {
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> table: array<f32>;
@group(0) @binding(2) var<storage, read_write> x: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = gid.x + gid.y * nwg.x * 64u;
  if (idx >= P.L * H) { return; }
  x[idx] = x[idx] + table[P.qtype * H + idx % H];
}`;
}

/** Workgroup grid for n one-dimensional workgroups (≤ 65,535 per dimension). @param {number} n */
export function grid1d(n) {
  if (n <= 65535) return [Math.max(1, n), 1];
  const y = Math.ceil(n / 65535);
  return [Math.ceil(n / y), y];
}
