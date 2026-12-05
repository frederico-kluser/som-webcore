// Rules every WGSL kernel of the engine keeps, checked on the generated source (no GPU needed).
//
// A function-scope `var` declared without an initializer is zero only when the function starts: inside
// a loop, Tint's SPIR-V output (Dawn's Vulkan backend, so Chrome on Android and Linux) does not clear it
// again on each iteration, while the D3D12 and Metal backends do. The decoder's attention kept one tile's
// scores into the next that way, beyond 64 tokens (found by the CI's lavapipe, then reproduced on Intel,
// NVIDIA and SwiftShader under Vulkan). So such a `var` lives only at the top level of a function, and
// a loop clears what it reuses by hand.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  attentionGqaKernel,
  convSiluKernel,
  deltaRuleKernel,
  gatedNormKernel,
  headNormRopeKernel,
  l2normKernel,
  rmsNormKernel,
  widenRowsKernel,
} from '../src/webgpu/decoder-kernels.js';
import {
  addTypeKernel,
  attentionKernel,
  embedLayerNormKernel,
  gatherNormKernel,
  gegluKernel,
  gemmKernel,
  layerNormKernel,
  ropeKernel,
} from '../src/webgpu/kernels.js';

/**
 * The `var` declarations without an initializer that sit inside a block nested in a function body
 * (a loop, a branch or a bare block), with their line.
 * @param {string} code
 */
export function nestedUninitializedVars(code) {
  /** @type {string[]} */
  const found = [];
  let depth = 0;
  let fnDepth = -1;
  code.split('\n').forEach((line, i) => {
    const text = line.replace(/\/\/.*$/, '');
    if (/^\s*fn\s/.test(text)) fnDepth = depth;
    const declared = /^\s*var\s+[A-Za-z_][A-Za-z0-9_]*\s*:[^=;]*;/.test(text);
    if (declared && fnDepth >= 0 && depth > fnDepth + 1) found.push(`${i + 1}: ${line.trim()}`);
    for (const ch of text) {
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === fnDepth) fnDepth = -1;
      }
    }
  });
  return found;
}

const KERNELS = {
  widenRows: [widenRowsKernel({ H: 64, dtype: 'bf16' }), widenRowsKernel({ H: 64, dtype: 'f16' }), widenRowsKernel({ H: 64, dtype: 'f32' })],
  rmsNorm: [rmsNormKernel({ H: 64, eps: 1e-6 }), rmsNormKernel({ H: 64, eps: 1e-6, last: true })],
  convSilu: [convSiluKernel({ C: 512, K: 4 })],
  l2norm: [l2normKernel({ C: 512, nk: 1, dk: 128, scale: 0.08 })],
  deltaRule: [deltaRuleKernel({ C: 512, nk: 1, nv: 2, dk: 128, dv: 128 })],
  gatedNorm: [gatedNormKernel({ nv: 2, dv: 128, eps: 1e-6 })],
  headNormRope: [headNormRopeKernel({ heads: 2, headDim: 256, rotary: 64, srcStride: 1024, srcHeadStride: 512, eps: 1e-6 })],
  attentionGqa: [attentionGqaKernel({ heads: 2, kvHeads: 1, headDim: 256, scale: 1 / 16, gate: true }), attentionGqaKernel({ heads: 2, kvHeads: 1, headDim: 256, scale: 1 / 16, gate: false })],
  gemm: /** @type {('f32' | 'f16' | 'bf16' | 'q8')[]} */ (['f32', 'f16', 'bf16', 'q8']).flatMap((wdtype) => [
    gemmKernel({ N: 96, K: 64, wdtype, residual: false, wOffset: 0, act: 'silu' }),
    gemmKernel({ N: 96, K: 64, wdtype, residual: true, wOffset: 0, bias: true }),
    gemmKernel({ N: 96, K: 64, wdtype, residual: false, wOffset: 0, mul: true, act: 'gelu' }),
  ]),
  embedLayerNorm: [embedLayerNormKernel({ H: 64, eps: 1e-5, dtype: 'f16', normOffset: 0 })],
  layerNorm: [layerNormKernel({ H: 64, eps: 1e-5, normOffset: 0 }), layerNormKernel({ H: 64, eps: 1e-5, normOffset: 0, bias: true })],
  rope: [ropeKernel({ H: 128, heads: 2, headDim: 64 })],
  attention: [attentionKernel({ H: 128, headDim: 64, window: 0, scale: 0.125 }), attentionKernel({ H: 128, headDim: 64, window: 128, scale: 0.125 })],
  geglu: [gegluKernel({ I: 128 })],
  gatherNorm: [gatherNormKernel({ H: 64, eps: 1e-5, normOffset: 0 })],
  addType: [addTypeKernel({ H: 64 })],
};

test('no kernel declares a var without an initializer inside a loop or a branch', () => {
  for (const [name, sources] of Object.entries(KERNELS)) {
    for (const code of sources) assert.deepEqual(nestedUninitializedVars(code), [], `${name}: a var without an initializer in a nested block`);
  }
});

test('the check finds a var without an initializer inside a loop, and accepts one at the top of a function', () => {
  const bad = 'fn main() {\n  for (var i = 0u; i < 4u; i = i + 1u) {\n    var acc: array<f32, 8>;\n  }\n}';
  assert.equal(nestedUninitializedVars(bad).length, 1);
  const good = 'fn main() {\n  var acc: array<f32, 8>;\n  for (var i = 0u; i < 4u; i = i + 1u) {\n    var x = 0.0;\n    acc[0] = x;\n  }\n}';
  assert.deepEqual(nestedUninitializedVars(good), []);
});
