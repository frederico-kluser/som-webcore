// WGSL kernels of the Qwen3.5 hybrid decoder (GLiDE-0.8B, GLiDE-2B): see ../qwen35.js for the network.
// Same rules as kernels.js: f32 arithmetic, weights as stored (F32, FP16, or BF16 widened exactly), no
// optional feature, at most 256 invocations and 16 KiB of workgroup memory per kernel, the sequence
// length read from the uniform `P`, and no `var` without an initializer inside a loop or a branch
// (test/wgsl-rules.test.js). The GEMMs are kernels.js gemmKernel.

import { BF16_WGSL, PARAMS_WGSL } from './kernels.js';

const SILU_WGSL = 'fn silu_(x: f32) -> f32 { return x / (1.0 + exp(-x)); }';

/** A tree reduction over `n` threads (a power of two) in workgroup memory. @param {number} n @param {string} name */
function sumWgsl(n, name = 'red') {
  return /* wgsl */ `
var<workgroup> ${name}: array<f32, ${n}>;
fn sum_${name}(v: f32, lid: u32) -> f32 {
  ${name}[lid] = v;
  workgroupBarrier();
  for (var s = ${n / 2}u; s > 0u; s = s >> 1u) {
    if (lid < s) { ${name}[lid] = ${name}[lid] + ${name}[lid + s]; }
    workgroupBarrier();
  }
  let r = ${name}[0];
  workgroupBarrier();
  return r;
}`;
}

/**
 * The embedding rows of one sequence (uploaded as stored) widened to f32: x[t, i] = rows[t, i].
 * Bindings: 0 P, 1 rows, 2 x [L, H].
 * @param {{ H: number, dtype: 'f32' | 'f16' | 'bf16' }} o
 */
export function widenRowsKernel({ H, dtype }) {
  const read = dtype === 'f32' ? 'rows[idx]' : dtype === 'f16' ? 'unpack2x16float(rows[idx / 2u])[idx % 2u]' : 'bf16at(rows[idx / 2u], (idx % 2u) == 1u)';
  return /* wgsl */ `${PARAMS_WGSL}
${dtype === 'bf16' ? BF16_WGSL : ''}
const H = ${H}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> rows: array<${dtype === 'f32' ? 'f32' : 'u32'}>;
@group(0) @binding(2) var<storage, read_write> x: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = g.x + g.y * nwg.x * 64u;
  if (idx >= P.L * H) { return; }
  x[idx] = ${read};
}`;
}

/**
 * RMSNorm of each row (zero-centred: · (1 + w), as Qwen3_5RMSNorm), one workgroup of 256 per row; with
 * `last`, only the sequence's last row, written at row P.outBase of `dst`.
 * Bindings: 0 P, 1 src [L, H], 2 w [H] (f32), 3 dst.
 * @param {{ H: number, eps: number, last?: boolean }} o
 */
export function rmsNormKernel({ H, eps, last = false }) {
  return /* wgsl */ `${PARAMS_WGSL}
const H = ${H}u;
const EPS = ${eps};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> nw: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<f32>;
${sumWgsl(256)}
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = ${last ? 'P.L - 1u' : 'wid.x'};
  if (t >= P.L) { return; }
  let base = t * H;
  var ss = 0.0;
  for (var i = lid; i < H; i = i + 256u) { let v = src[base + i]; ss = ss + v * v; }
  let inv = inverseSqrt(sum_red(ss, lid) / f32(H) + EPS);
  let ob = ${last ? 'P.outBase * H' : 'base'};
  for (var i = lid; i < H; i = i + 256u) { dst[ob + i] = src[base + i] * inv * (1.0 + nw[i]); }
}`;
}

/**
 * The causal depthwise convolution of linear attention, then SiLU: dst[t, c] = silu(Σ_j w[c, j] ·
 * src[t + j − (K − 1), c]), zero before the sequence. Bindings: 0 P, 1 src [L, C], 2 w [C, K] (f32), 3 dst [L, C].
 * @param {{ C: number, K: number }} o
 */
export function convSiluKernel({ C, K }) {
  return /* wgsl */ `${PARAMS_WGSL}
${SILU_WGSL}
const C = ${C}u;
const KW = ${K}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> w: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) g: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = g.x + g.y * nwg.x * 64u;
  if (idx >= P.L * C) { return; }
  let t = idx / C;
  let c = idx % C;
  var acc = 0.0;
  for (var j = 0u; j < KW; j = j + 1u) {
    let tt = i32(t) + i32(j) - i32(KW - 1u);
    if (tt >= 0) { acc = acc + w[c * KW + j] * src[u32(tt) * C + c]; }
  }
  dst[idx] = silu_(acc);
}`;
}

/**
 * L2 normalization of the linear-attention queries and keys, in place: x · rsqrt(Σx² + 1e-6), the
 * queries also scaled by `scale` (dk^-½). One workgroup of `dk` threads per (token, head); heads 0 … nk − 1
 * are the queries, nk … 2nk − 1 the keys (they follow each other at the start of each row).
 * Bindings: 0 P, 1 buf [L, C]. Grid: (L, 2·nk).
 * @param {{ C: number, nk: number, dk: number, scale: number }} o
 */
export function l2normKernel({ C, nk, dk, scale }) {
  if (dk > 256 || (dk & (dk - 1)) !== 0) throw new RangeError(`l2norm: head size ${dk} must be a power of two up to 256`);
  return /* wgsl */ `${PARAMS_WGSL}
const C = ${C}u;
const NK = ${nk}u;
const DK = ${dk}u;
const SCALE = ${scale};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read_write> buf: array<f32>;
${sumWgsl(dk)}
@compute @workgroup_size(${dk})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  let j = wid.y;
  if (t >= P.L) { return; }
  let i = t * C + j * DK + lid;
  let v = buf[i];
  let inv = inverseSqrt(sum_red(v * v, lid) + 1e-6);
  buf[i] = v * inv * select(1.0, SCALE, j < NK);
}`;
}

/**
 * The gated delta rule, token by token (the recurrent form of Gated DeltaNet): for each value head h,
 * S (dk × dv, zero at the start) ← S·e^g; S ← S + k ⊗ (v − Sᵀk)·β; o = Sᵀq — with β = σ(b[t, h]) and
 * g = −exp(A_log[h])·softplus(a[t, h] + dt_bias[h]) (softplus as torch: x above 20 stays x). One
 * workgroup of 128 threads per (value head, block of 32 columns of S): thread (part, col) keeps rows
 * 32·part … 32·part + 31 of column col in registers, and the column sums meet in workgroup memory.
 * Value head h reads key head h / (nv / nk). dk = dv = 128.
 * Bindings: 0 P, 1 conv [L, C] (q | k | v after the convolution, q and k normalized), 2 a [L, nv],
 * 3 b [L, nv], 4 A_log [nv], 5 dt_bias [nv], 6 out [L, nv·dv]. Grid: (nv, dv / 32).
 * @param {{ C: number, nk: number, nv: number, dk: number, dv: number }} o
 */
export function deltaRuleKernel({ C, nk, nv, dk, dv }) {
  if (dk !== 128 || dv % 32 !== 0) throw new RangeError(`delta rule: key head ${dk} (must be 128), value head ${dv} (a multiple of 32)`);
  return /* wgsl */ `${PARAMS_WGSL}
const C = ${C}u;
const NK = ${nk}u;
const NV = ${nv}u;
const DK = ${dk}u;
const DV = ${dv}u;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> conv: array<f32>;
@group(0) @binding(2) var<storage, read> aa: array<f32>;
@group(0) @binding(3) var<storage, read> bb: array<f32>;
@group(0) @binding(4) var<storage, read> alog: array<f32>;
@group(0) @binding(5) var<storage, read> dtb: array<f32>;
@group(0) @binding(6) var<storage, read_write> outp: array<f32>;
var<workgroup> ks: array<f32, 128>;
var<workgroup> qs: array<f32, 128>;
var<workgroup> r1: array<f32, 128>;
var<workgroup> r2: array<f32, 128>;
@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let h = wid.x;
  let kh = h / (NV / NK);
  let col = lid % 32u;
  let part = lid / 32u;
  let vi = wid.y * 32u + col;
  let A = -exp(alog[h]);
  let bias = dtb[h];
  var s: array<f32, 32>;
  for (var t = 0u; t < P.L; t = t + 1u) {
    let base = t * C;
    qs[lid] = conv[base + kh * DK + lid];
    ks[lid] = conv[base + NK * DK + kh * DK + lid];
    workgroupBarrier();
    let beta = 1.0 / (1.0 + exp(-bb[t * NV + h]));
    let x = aa[t * NV + h] + bias;
    let decay = exp(A * select(log(1.0 + exp(x)), x, x > 20.0));
    let v = conv[base + 2u * NK * DK + h * DV + vi];
    var pk = 0.0;
    for (var i = 0u; i < 32u; i = i + 1u) {
      s[i] = s[i] * decay;
      pk = pk + s[i] * ks[part * 32u + i];
    }
    r1[lid] = pk;
    workgroupBarrier();
    let delta = (v - (r1[col] + r1[32u + col] + r1[64u + col] + r1[96u + col])) * beta;
    var po = 0.0;
    for (var i = 0u; i < 32u; i = i + 1u) {
      s[i] = s[i] + ks[part * 32u + i] * delta;
      po = po + s[i] * qs[part * 32u + i];
    }
    r2[lid] = po;
    workgroupBarrier();
    if (part == 0u) { outp[t * NV * DV + h * DV + vi] = r2[col] + r2[32u + col] + r2[64u + col] + r2[96u + col]; }
  }
}`;
}

/**
 * The gated RMSNorm of linear attention, in place: o · rsqrt(mean(o²) + ε) · w · silu(z), per value head.
 * One workgroup of dv threads per (token, head). Bindings: 0 P, 1 o [L, nv·dv], 2 z [L, nv·dv], 3 w [dv].
 * Grid: (L, nv).
 * @param {{ nv: number, dv: number, eps: number }} o
 */
export function gatedNormKernel({ nv, dv, eps }) {
  if (dv > 256 || (dv & (dv - 1)) !== 0) throw new RangeError(`gated norm: head size ${dv} must be a power of two up to 256`);
  return /* wgsl */ `${PARAMS_WGSL}
${SILU_WGSL}
const NV = ${nv}u;
const DV = ${dv}u;
const EPS = ${eps};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read_write> o: array<f32>;
@group(0) @binding(2) var<storage, read> z: array<f32>;
@group(0) @binding(3) var<storage, read> nw: array<f32>;
${sumWgsl(dv)}
@compute @workgroup_size(${dv})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  if (t >= P.L) { return; }
  let i = t * NV * DV + wid.y * DV + lid;
  let v = o[i];
  let inv = inverseSqrt(sum_red(v * v, lid) / f32(DV) + EPS);
  o[i] = v * inv * nw[lid] * silu_(z[i]);
}`;
}

/**
 * Per-head RMSNorm (zero-centred) then rotary embedding ("rotate half") on the first `rotary` dims:
 * the full-attention queries (read from q_proj's output, `srcHeadStride` apart: [query | gate] per head)
 * or keys, written as dst [L, heads, headDim]. One workgroup of headDim / 4 threads per (token, head).
 * Bindings: 0 P, 1 src, 2 w [headDim] (f32), 3 dst, 4 cos [T, rotary / 2], 5 sin. Grid: (L, heads).
 * @param {{ heads: number, headDim: number, rotary: number, srcStride: number, srcHeadStride: number, eps: number }} o
 */
export function headNormRopeKernel({ heads, headDim, rotary, srcStride, srcHeadStride, eps }) {
  const T = headDim / 4;
  if (headDim % 4 !== 0 || T > 256 || (T & (T - 1)) !== 0) throw new RangeError(`head norm: head size ${headDim} must be 4 × a power of two, at most 1024`);
  return /* wgsl */ `${PARAMS_WGSL}
const HEADS = ${heads}u;
const D = ${headDim}u;
const ROT = ${rotary}u;
const HALF = ${rotary / 2}u;
const SS = ${srcStride}u;
const SH = ${srcHeadStride}u;
const EPS = ${eps};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read> nw: array<f32>;
@group(0) @binding(3) var<storage, read_write> dst: array<f32>;
@group(0) @binding(4) var<storage, read> cosT: array<f32>;
@group(0) @binding(5) var<storage, read> sinT: array<f32>;
var<workgroup> nv: array<f32, ${headDim}>;
${sumWgsl(T)}
@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let t = wid.x;
  let hh = wid.y;
  if (t >= P.L) { return; }
  let sb = t * SS + hh * SH;
  let c = lid * 4u;
  let vals = vec4<f32>(src[sb + c], src[sb + c + 1u], src[sb + c + 2u], src[sb + c + 3u]);
  let inv = inverseSqrt(sum_red(dot(vals, vals), lid) / f32(D) + EPS);
  let y = vals * inv * (vec4<f32>(1.0) + vec4<f32>(nw[c], nw[c + 1u], nw[c + 2u], nw[c + 3u]));
  nv[c] = y.x; nv[c + 1u] = y.y; nv[c + 2u] = y.z; nv[c + 3u] = y.w;
  workgroupBarrier();
  let db = (t * HEADS + hh) * D;
  for (var j = 0u; j < 4u; j = j + 1u) {
    let d = c + j;
    var out = y[j];
    if (d < ROT) {
      let i = d % HALF;
      let cs = cosT[t * HALF + i];
      let sn = sinT[t * HALF + i];
      // rotate_half: the partner of dim d is d + HALF (taken with a minus) or d − HALF.
      let low = d < HALF;
      out = y[j] * cs + select(1.0, -1.0, low) * nv[select(d - HALF, d + HALF, low)] * sn;
    }
    dst[db + d] = out;
  }
}`;
}

/**
 * Full attention, bidirectional, grouped-query, head size 256, flash style (online softmax over key
 * tiles of 64): one workgroup of 64 threads per (block of 8 queries, query head). Thread t scores key
 * kt + t against the 8 queries (held in workgroup memory, pre-scaled), the softmax runs with 8 lanes per
 * row, and thread t accumulates dims 4t … 4t + 3 of the 8 outputs. The output is gated: o · σ(gate),
 * the gate read from q_proj's output (second half of each head's [query | gate]); without a gate,
 * `gateStride` is 0 and the binding is unused.
 * Bindings: 0 P, 1 q [L, heads, 256], 2 k [L, kvHeads, 256], 3 v [L, kvHeads, 256], 4 gate src, 5 out [L, heads·256].
 * Grid: (ceil(L / 8), heads).
 * @param {{ heads: number, kvHeads: number, headDim: number, scale: number, gate: boolean }} o
 */
export function attentionGqaKernel({ heads, kvHeads, headDim, scale, gate }) {
  if (headDim !== 256) throw new RangeError(`attention: head size ${headDim}; the kernel is written for 256`);
  if (heads % kvHeads !== 0) throw new RangeError('attention: query heads must be a multiple of the key/value heads');
  return /* wgsl */ `${PARAMS_WGSL}
const HEADS = ${heads}u;
const KVH = ${kvHeads}u;
const GROUP = ${heads / kvHeads}u;
const D4 = 64u;
const BQ = 8u;
const BK = 64u;
const SCALE = ${scale};
const NEG = -3.0e38;
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> q: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> k: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> v: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read> gsrc: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read_write> outp: array<vec4<f32>>;
var<workgroup> Qs: array<vec4<f32>, 512>;
var<workgroup> S: array<f32, 512>;
var<workgroup> red: array<f32, 64>;
var<workgroup> Ms: array<f32, 8>;
var<workgroup> Ls: array<f32, 8>;
var<workgroup> Al: array<f32, 8>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) lid: u32) {
  let q0 = wid.x * BQ;
  let h = wid.y;
  let kvh = h / GROUP;
  if (q0 >= P.L) { return; }
  for (var i = lid; i < BQ * D4; i = i + 64u) {
    let qi = q0 + i / D4;
    var x = vec4<f32>(0.0);
    if (qi < P.L) { x = q[(qi * HEADS + h) * D4 + i % D4] * SCALE; }
    Qs[i] = x;
  }
  if (lid < BQ) { Ms[lid] = NEG; Ls[lid] = 0.0; }
  var o: array<vec4<f32>, 8>;
  // Declared once, at the top of the function, and cleared by hand for each key tile: a var declared
  // without an initializer inside the loop is not re-zeroed per iteration in Tint's SPIR-V output
  // (Vulkan: Intel, NVIDIA, SwiftShader and lavapipe alike), so the scores of one tile leaked into
  // the next one beyond 64 tokens.
  var sc: array<f32, 8>;
  workgroupBarrier();
  let rr = lid / 8u;
  let lane = lid % 8u;
  for (var kt = 0u; kt < P.L; kt = kt + BK) {
    let kj = kt + lid;
    for (var r = 0u; r < BQ; r = r + 1u) { sc[r] = 0.0; }
    if (kj < P.L) {
      let kb = (kj * KVH + kvh) * D4;
      for (var d = 0u; d < D4; d = d + 1u) {
        let kv = k[kb + d];
        for (var r = 0u; r < BQ; r = r + 1u) { sc[r] = sc[r] + dot(Qs[r * D4 + d], kv); }
      }
    }
    for (var r = 0u; r < BQ; r = r + 1u) { S[r * BK + lid] = select(NEG, sc[r], kj < P.L); }
    workgroupBarrier();
    let sb = rr * BK + lane * 8u;
    var lm = NEG;
    for (var j = 0u; j < 8u; j = j + 1u) { lm = max(lm, S[sb + j]); }
    red[lid] = lm;
    workgroupBarrier();
    var rowmax = NEG;
    for (var j = 0u; j < 8u; j = j + 1u) { rowmax = max(rowmax, red[rr * 8u + j]); }
    let mprev = Ms[rr];
    let mnew = max(mprev, rowmax);
    var ls = 0.0;
    for (var j = 0u; j < 8u; j = j + 1u) {
      let s = S[sb + j];
      var p = 0.0;
      if (s > -1.0e38) { p = exp(s - mnew); }
      S[sb + j] = p;
      ls = ls + p;
    }
    workgroupBarrier();
    red[lid] = ls;
    workgroupBarrier();
    if (lane == 0u) {
      var tot = 0.0;
      for (var j = 0u; j < 8u; j = j + 1u) { tot = tot + red[rr * 8u + j]; }
      let alpha = select(1.0, exp(mprev - mnew), mprev > -1.0e38);
      Ls[rr] = Ls[rr] * alpha + tot;
      Ms[rr] = mnew;
      Al[rr] = alpha;
    }
    workgroupBarrier();
    for (var r = 0u; r < BQ; r = r + 1u) { o[r] = o[r] * Al[r]; }
    let kend = min(BK, P.L - kt);
    for (var j = 0u; j < kend; j = j + 1u) {
      let vv = v[((kt + j) * KVH + kvh) * D4 + lid];
      for (var r = 0u; r < BQ; r = r + 1u) { o[r] = o[r] + S[r * BK + j] * vv; }
    }
    workgroupBarrier();
  }
  for (var r = 0u; r < BQ; r = r + 1u) {
    let qi = q0 + r;
    if (qi < P.L) {
      var y = o[r] / Ls[r];
      ${gate ? 'let g = gsrc[(qi * HEADS + h) * 2u * D4 + D4 + lid]; y = y / (vec4<f32>(1.0) + exp(-g));' : ''}
      outp[(qi * HEADS + h) * D4 + lid] = y;
    }
  }
}`;
}
