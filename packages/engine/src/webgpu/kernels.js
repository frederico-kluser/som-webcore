// WGSL kernels of the decision engine (activity K-02): a ModernBERT encoder pass for one sequence.
//
// Rules (ROADMAP §6.2): arithmetic in f32 everywhere; weights read as stored — f32, or FP16 packed
// two per u32 and decoded with `unpack2x16float`, or 8-bit with an FP16 scale per block of 32
// (decoded with `extractBits`) — so no optional feature (`shader-f16`, `subgroups`) is needed; at
// most 256 invocations and 8 KiB of workgroup memory per kernel, inside the WebGPU defaults that
// every adapter grants. Every kernel reads the sequence length from the per-sequence uniform `P`.
//
// The erf polynomial in ERF_WGSL is copied from @johnhenry/backend-webgpu 0.6.0, src/kernels.ts
// (MIT, Copyright (c) 2026 John Henry; see packages/engine/ORIGIN.md); everything else is this
// project's (Apache-2.0).

/** Per-sequence uniform: one struct, written once per sequence. */
export const PARAMS_WGSL = /* wgsl */ `
struct Params {
  L: u32,       // tokens in the sequence
  K: u32,       // [OPT] rows to gather
  outBase: u32, // first output row of this sequence
  pad: u32,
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
 * Threads per LayerNorm row: H / 4, at most 256; each thread holds 4 values.
 * @param {number} H
 */
export function normThreads(H) {
  if (H % 4 !== 0 || H / 4 > 256 || ((H / 4) & (H / 4 - 1)) !== 0) throw new RangeError(`hidden size ${H}: LayerNorm kernels need H/4 to be a power of two up to 256`);
  return H / 4;
}

/**
 * LayerNorm body: `vals` (4 per thread) → normalized, scaled by w (and b) — two-pass mean/variance.
 * @param {number} H
 * @param {boolean} bias
 */
function normCore(H, bias) {
  return /* wgsl */ `
  let mean = rowSum(vals.x + vals.y + vals.z + vals.w, lid) / ${H}.0;
  let d = vals - vec4<f32>(mean);
  let variance = rowSum(dot(d, d), lid) / ${H}.0;
  let inv = inverseSqrt(variance + EPS);
  let wv = vec4<f32>(nw[NOFF + c], nw[NOFF + c + 1u], nw[NOFF + c + 2u], nw[NOFF + c + 3u]);
  var y = d * vec4<f32>(inv) * wv;
  ${bias ? 'y = y + vec4<f32>(nb[NOFF + c], nb[NOFF + c + 1u], nb[NOFF + c + 2u], nb[NOFF + c + 3u]);' : ''}`;
}

/**
 * Token embedding + LayerNorm, one workgroup per token.
 * Bindings: 0 P, 1 ids (u32), 2 table, 3 scales (q8 only: the binding does not exist otherwise), 4 norm weights (f32), 5 out x (f32).
 * @param {{ H: number, eps: number, dtype: 'f32' | 'f16' | 'q8', normOffset: number, block?: number }} o
 */
export function embedLayerNormKernel({ H, eps, dtype, normOffset, block = 32 }) {
  const T = normThreads(H);
  const table = dtype === 'f32' ? 'array<f32>' : 'array<u32>';
  let load;
  if (dtype === 'f32') {
    load = 'let base = row * H + c; vals = vec4<f32>(tab[base], tab[base + 1u], tab[base + 2u], tab[base + 3u]);';
  } else if (dtype === 'f16') {
    load = 'let w = (row * H + c) / 2u; let a = unpack2x16float(tab[w]); let b = unpack2x16float(tab[w + 1u]); vals = vec4<f32>(a.x, a.y, b.x, b.y);';
  } else {
    // 4 int8 in one u32 (little-endian), sign-extended by extractBits on an i32; one FP16 scale per block.
    load = `let q = bitcast<i32>(tab[(row * H + c) / 4u]);
    let blocks = H / ${block}u;
    let si = row * blocks + c / ${block}u;
    let s = unpack2x16float(sc[si / 2u])[si % 2u];
    vals = vec4<f32>(f32(extractBits(q, 0u, 8u)), f32(extractBits(q, 8u, 8u)), f32(extractBits(q, 16u, 8u)), f32(extractBits(q, 24u, 8u))) * s;`;
  }
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const EPS = ${eps};
const NOFF = ${normOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> ids: array<u32>;
@group(0) @binding(2) var<storage, read> tab: ${table};
${dtype === 'q8' ? '@group(0) @binding(3) var<storage, read> sc: array<u32>;' : ''}
@group(0) @binding(4) var<storage, read> nw: array<f32>;
@group(0) @binding(5) var<storage, read_write> x: array<f32>;
${reduceWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  if (t >= P.L) { return; }
  let row = ids[t];
  let c = lid * 4u;
  var vals: vec4<f32>;
  ${load}
  ${normCore(H, false)}
  let o = t * H + c;
  x[o] = y.x; x[o + 1u] = y.y; x[o + 2u] = y.z; x[o + 3u] = y.w;
}`;
}

/**
 * LayerNorm over L rows, one workgroup per row. Bindings: 0 P, 1 in (f32), 2 norm weights (f32), 3 out (f32).
 * @param {{ H: number, eps: number, normOffset: number }} o
 */
export function layerNormKernel({ H, eps, normOffset }) {
  const T = normThreads(H);
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const EPS = ${eps};
const NOFF = ${normOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> nw: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<f32>;
${reduceWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  if (t >= P.L) { return; }
  let c = lid * 4u;
  let i = t * H + c;
  let vals = vec4<f32>(src[i], src[i + 1u], src[i + 2u], src[i + 3u]);
  ${normCore(H, false)}
  dst[i] = y.x; dst[i + 1u] = y.y; dst[i + 2u] = y.z; dst[i + 3u] = y.w;
}`;
}

/**
 * Y[M, N] = X[M, K] · W[N, K]^T (+ R), tiles of 64×64 with steps of 16 along K, 256 threads each
 * computing 4×4 outputs; 8 KiB of workgroup memory. W is f32, or FP16 packed two per u32 along K.
 * With `residual`, Y is read and added in place (Y = R + X·W^T): each output is read and written by
 * the same thread. Bindings: 0 P, 1 X, 2 W, 3 Y. M = P.L rows; N and K fixed.
 * @param {{ N: number, K: number, wdtype: 'f32' | 'f16', residual: boolean, wOffset: number }} o
 *   wOffset: first element of W in its buffer (in f32 elements, or in u32 words for f16)
 */
export function gemmKernel({ N, K, wdtype, residual, wOffset }) {
  if (K % 16 !== 0) throw new RangeError(`gemm: K = ${K} must be a multiple of 16`);
  const wArray = wdtype === 'f32' ? 'array<f32>' : 'array<u32>';
  // Each thread loads 4 values of the 64×16 W tile: rows (lid / 4), k offset (lid % 4) * 4.
  const loadW = wdtype === 'f32'
    ? `let wr = n0 + br; let wk = k0 + bk;
      if (wr < N) {
        let wi = WOFF + wr * K + wk;
        Bs[br][bk] = w[wi]; Bs[br][bk + 1u] = w[wi + 1u]; Bs[br][bk + 2u] = w[wi + 2u]; Bs[br][bk + 3u] = w[wi + 3u];
      } else {
        Bs[br][bk] = 0.0; Bs[br][bk + 1u] = 0.0; Bs[br][bk + 2u] = 0.0; Bs[br][bk + 3u] = 0.0;
      }`
    : `let wr = n0 + br; let wk = k0 + bk;
      if (wr < N) {
        let wi = WOFF + (wr * K + wk) / 2u;
        let a = unpack2x16float(w[wi]); let b = unpack2x16float(w[wi + 1u]);
        Bs[br][bk] = a.x; Bs[br][bk + 1u] = a.y; Bs[br][bk + 2u] = b.x; Bs[br][bk + 3u] = b.y;
      } else {
        Bs[br][bk] = 0.0; Bs[br][bk + 1u] = 0.0; Bs[br][bk + 2u] = 0.0; Bs[br][bk + 3u] = 0.0;
      }`;
  return /* wgsl */ `${PARAMS_WGSL}
const N = ${N}u;
const K = ${K}u;
const WOFF = ${wOffset}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> xin: array<f32>;
@group(0) @binding(2) var<storage, read> w: ${wArray};
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
var<workgroup> As: array<array<f32, 16>, 64>;
var<workgroup> Bs: array<array<f32, 16>, 64>;
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) l: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let M = P.L;
  let m0 = wid.y * 64u;
  let n0 = wid.x * 64u;
  if (m0 >= M) { return; }
  let br = lid / 4u;
  let bk = (lid % 4u) * 4u;
  var acc: array<array<f32, 4>, 4>;
  for (var k0 = 0u; k0 < K; k0 = k0 + 16u) {
    let ar = m0 + br; let ak = k0 + bk;
    if (ar < M) {
      let ai = ar * K + ak;
      As[br][bk] = xin[ai]; As[br][bk + 1u] = xin[ai + 1u]; As[br][bk + 2u] = xin[ai + 2u]; As[br][bk + 3u] = xin[ai + 3u];
    } else {
      As[br][bk] = 0.0; As[br][bk + 1u] = 0.0; As[br][bk + 2u] = 0.0; As[br][bk + 3u] = 0.0;
    }
    ${loadW}
    workgroupBarrier();
    for (var kk = 0u; kk < 16u; kk = kk + 1u) {
      var a: array<f32, 4>;
      var b: array<f32, 4>;
      for (var i = 0u; i < 4u; i = i + 1u) { a[i] = As[l.y * 4u + i][kk]; b[i] = Bs[l.x * 4u + i][kk]; }
      for (var i = 0u; i < 4u; i = i + 1u) {
        for (var j = 0u; j < 4u; j = j + 1u) { acc[i][j] = fma(a[i], b[j], acc[i][j]); }
      }
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i = i + 1u) {
    let r = m0 + l.y * 4u + i;
    if (r >= M) { continue; }
    for (var j = 0u; j < 4u; j = j + 1u) {
      let c = n0 + l.x * 4u + j;
      if (c >= N) { continue; }
      let o = r * N + c;
      ${residual ? 'y[o] = y[o] + acc[i][j];' : 'y[o] = acc[i][j];'}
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
 * Attention for one query row and one head per workgroup (D threads, D = head size), online
 * softmax over tiles of D keys: no L×L matrix, any length. Keys visible: every valid token
 * (global layers) or |i − j| ≤ window (sliding layers) — the mask is computed, never stored.
 * Bindings: 0 P, 1 qkv [L, 3H], 2 out [L, H].
 * @param {{ H: number, headDim: number, window: number | null, scale: number }} o
 */
export function attentionKernel({ H, headDim, window, scale }) {
  if (headDim > 256 || (headDim & (headDim - 1)) !== 0) throw new RangeError(`attention: head size ${headDim} must be a power of two up to 256`);
  const D = headDim;
  const range = window === null
    ? 'let jStart = 0u; let jEnd = P.L;'
    : `let jStart = select(0u, t - ${window}u, t > ${window}u); let jEnd = min(P.L, t + ${window + 1}u);`;
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const D = ${D}u;
const SCALE = ${scale};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> qkv: array<f32>;
@group(0) @binding(2) var<storage, read_write> outp: array<f32>;
var<workgroup> qv: array<f32, ${D}>;
var<workgroup> sc: array<f32, ${D}>;
var<workgroup> red: array<f32, ${D}>;
fn reduceMax(v: f32, lid: u32) -> f32 {
  red[lid] = v;
  workgroupBarrier();
  for (var s = ${D / 2}u; s > 0u; s = s >> 1u) {
    if (lid < s) { red[lid] = max(red[lid], red[lid + s]); }
    workgroupBarrier();
  }
  let r = red[0];
  workgroupBarrier();
  return r;
}
fn reduceSum(v: f32, lid: u32) -> f32 {
  red[lid] = v;
  workgroupBarrier();
  for (var s = ${D / 2}u; s > 0u; s = s >> 1u) {
    if (lid < s) { red[lid] = red[lid] + red[lid + s]; }
    workgroupBarrier();
  }
  let r = red[0];
  workgroupBarrier();
  return r;
}
@compute @workgroup_size(${D})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  let head = wid.y;
  if (t >= P.L) { return; }
  let row3 = 3u * H;
  qv[lid] = qkv[t * row3 + head * D + lid];
  workgroupBarrier();
  ${range}
  var m = -3.0e38;
  var l = 0.0;
  var o = 0.0;
  for (var j0 = jStart; j0 < jEnd; j0 = j0 + D) {
    let j = j0 + lid;
    var s = -3.0e38;
    if (j < jEnd) {
      let kb = j * row3 + H + head * D;
      var acc = 0.0;
      for (var d = 0u; d < D; d = d + 1u) { acc = fma(qv[d], qkv[kb + d], acc); }
      s = acc * SCALE;
    }
    let mTile = reduceMax(s, lid);
    let mNew = max(m, mTile);
    let alpha = exp(m - mNew);
    var p = 0.0;
    if (j < jEnd) { p = exp(s - mNew); }
    sc[lid] = p;
    let lTile = reduceSum(p, lid);
    l = l * alpha + lTile;
    o = o * alpha;
    let n = min(D, jEnd - j0);
    for (var u = 0u; u < n; u = u + 1u) {
      o = fma(sc[u], qkv[(j0 + u) * row3 + 2u * H + head * D + lid], o);
    }
    m = mNew;
    workgroupBarrier();
  }
  outp[t * H + head * D + lid] = o / l;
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
 * these K rows are normalized and read back (K × H floats, not [L, H]).
 * Bindings: 0 P, 1 positions (u32), 2 x, 3 norm weights, 4 out rows.
 * @param {{ H: number, eps: number, normOffset: number }} o
 */
export function gatherNormKernel({ H, eps, normOffset }) {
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
${reduceWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let k = wid.x;
  if (k >= P.K) { return; }
  let t = pos[k];
  let c = lid * 4u;
  let i = t * H + c;
  let vals = vec4<f32>(src[i], src[i + 1u], src[i + 2u], src[i + 3u]);
  ${normCore(H, false)}
  let o = (P.outBase + k) * H + c;
  rows[o] = y.x; rows[o + 1u] = y.y; rows[o + 2u] = y.z; rows[o + 3u] = y.w;
}`;
}

/** Workgroup grid for n one-dimensional workgroups (≤ 65,535 per dimension). @param {number} n */
export function grid1d(n) {
  if (n <= 65535) return [Math.max(1, n), 1];
  const y = Math.ceil(n / 65535);
  return [Math.ceil(n / y), y];
}
