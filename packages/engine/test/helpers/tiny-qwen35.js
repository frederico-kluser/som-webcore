// A tiny random Qwen3.5 hybrid decoder in memory (BF16 weights, the GLiDE layout under
// model.language_model.), so every decoder kernel is checked against the f64 CPU reference without
// downloading a model: linear-attention and full-attention layers, two value heads per key head (the
// key heads are shared), grouped-query attention (two query heads per key/value head), partial rotary,
// an MLP width that is not a multiple of 64, and sequences longer than one key tile (64) and one query
// block (8).

import { toBf16Bits } from '../../src/half.js';
import { uniform } from './prng.js';

export const TINY_QWEN35 = Object.freeze({
  model_type: 'qwen3_5',
  text_config: Object.freeze({
    hidden_size: 64,
    intermediate_size: 96,
    num_hidden_layers: 4,
    layer_types: ['linear_attention', 'full_attention', 'linear_attention', 'full_attention'],
    num_attention_heads: 2,
    num_key_value_heads: 1,
    head_dim: 256,
    attn_output_gate: true,
    linear_num_key_heads: 1,
    linear_num_value_heads: 2,
    linear_key_head_dim: 128,
    linear_value_head_dim: 128,
    linear_conv_kernel_dim: 4,
    rms_norm_eps: 1e-6,
    vocab_size: 300,
    max_position_embeddings: 4096,
    rope_parameters: { rope_type: 'default', rope_theta: 10000000, partial_rotary_factor: 0.25, mrope_interleaved: true, mrope_section: [11, 11, 10] },
    hidden_act: 'silu',
  }),
});

/**
 * @param {number} [seed]
 * @param {Record<string, any>} [config]
 * @returns {Uint8Array} a safetensors file
 */
export function tinyQwen35(seed = 11, config = TINY_QWEN35) {
  const c = config.text_config;
  const H = c.hidden_size;
  const rand = uniform(seed);
  /** @type {[string, string, number[], Uint8Array][]} */
  const tensors = [];
  const bf16 = (/** @type {number[]} */ shape, /** @type {number} */ scale, /** @type {number} */ offset = 0) => {
    const n = shape.reduce((a, b) => a * b, 1);
    const out = new Uint16Array(n);
    for (let i = 0; i < n; i += 1) out[i] = toBf16Bits(offset + scale * rand());
    return new Uint8Array(out.buffer);
  };
  const add = (/** @type {string} */ name, /** @type {number[]} */ shape, /** @type {number} */ scale, /** @type {number} */ offset = 0) => tensors.push([`model.language_model.${name}`, 'BF16', shape, bf16(shape, scale, offset)]);
  const convDim = 2 * c.linear_num_key_heads * c.linear_key_head_dim + c.linear_num_value_heads * c.linear_value_head_dim;
  const nvdv = c.linear_num_value_heads * c.linear_value_head_dim;
  add('embed_tokens.weight', [c.vocab_size, H], 0.8);
  for (let l = 0; l < c.num_hidden_layers; l += 1) {
    const n = `layers.${l}.`;
    add(`${n}input_layernorm.weight`, [H], 0.3);
    add(`${n}post_attention_layernorm.weight`, [H], 0.3);
    if (c.layer_types[l] === 'linear_attention') {
      add(`${n}linear_attn.in_proj_qkv.weight`, [convDim, H], 0.25);
      add(`${n}linear_attn.in_proj_z.weight`, [nvdv, H], 0.25);
      add(`${n}linear_attn.in_proj_b.weight`, [c.linear_num_value_heads, H], 0.3);
      add(`${n}linear_attn.in_proj_a.weight`, [c.linear_num_value_heads, H], 0.3);
      add(`${n}linear_attn.conv1d.weight`, [convDim, 1, c.linear_conv_kernel_dim], 0.5);
      add(`${n}linear_attn.A_log`, [c.linear_num_value_heads], 0.5);
      add(`${n}linear_attn.dt_bias`, [c.linear_num_value_heads], 0.5);
      add(`${n}linear_attn.norm.weight`, [c.linear_value_head_dim], 0.2, 1);
      add(`${n}linear_attn.out_proj.weight`, [H, nvdv], 0.1);
    } else {
      const D = c.head_dim;
      add(`${n}self_attn.q_proj.weight`, [c.num_attention_heads * D * 2, H], 0.2);
      add(`${n}self_attn.k_proj.weight`, [c.num_key_value_heads * D, H], 0.2);
      add(`${n}self_attn.v_proj.weight`, [c.num_key_value_heads * D, H], 0.2);
      add(`${n}self_attn.o_proj.weight`, [H, c.num_attention_heads * D], 0.05);
      add(`${n}self_attn.q_norm.weight`, [D], 0.3);
      add(`${n}self_attn.k_norm.weight`, [D], 0.3);
    }
    add(`${n}mlp.gate_proj.weight`, [c.intermediate_size, H], 0.2);
    add(`${n}mlp.up_proj.weight`, [c.intermediate_size, H], 0.2);
    add(`${n}mlp.down_proj.weight`, [H, c.intermediate_size], 0.1);
  }
  add('norm.weight', [H], 0.3);
  // A tensor outside the language model (the vision tower in GLiDE): never loaded.
  tensors.push(['model.visual.patch_embed.proj.weight', 'BF16', [4, 4], bf16([4, 4], 0.1)]);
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
 * The embedding rows of an in-memory file, as the library's tableRows reads them from the OPFS.
 * @param {Uint8Array} file
 */
export function memoryRows(file) {
  return (/** @type {{ offset: number, rowBytes: number }} */ table) => ({
    /** @param {ArrayLike<number>} ids @param {Uint8Array} out */
    read(ids, out) {
      for (let k = 0; k < ids.length; k += 1) out.set(file.subarray(table.offset + ids[k] * table.rowBytes, table.offset + (ids[k] + 1) * table.rowBytes), k * table.rowBytes);
    },
    close() {},
  });
}
