// The Qwen3.5 hybrid decoder as the engine sees it (GLiDE-0.8B and GLiDE-2B): the shape read from the
// checkpoint's config.json (its text_config), the tensor names, and where each weight goes. Text path
// only — the vision tower (model.visual.*) and anything outside the language model are not loaded.
//
// Each layer: x += mixer(RMSNorm(x)); x += MLP(RMSNorm(x)), with a SwiGLU MLP and zero-centred RMSNorms
// (x · rsqrt(mean(x²) + ε) · (1 + w)). The mixer is either
//   - linear attention (Gated DeltaNet): in_proj_qkv → causal depthwise conv (kernel 4) + SiLU → q, k
//     L2-normalized (q scaled by dk^-½); β = σ(b), g = −exp(A_log)·softplus(a + dt_bias); per head a
//     dk × dv state S: S ← S·e^g; S ← S + k ⊗ (v − Sᵀk)·β; o = Sᵀq; then RMSNorm(o)·w·SiLU(z) and out_proj;
//   - full attention: q_proj gives per head [query | gate]; q and k RMS-normalized per head (zero-centred),
//     rotary on the first `rotary` dims ("rotate half"), grouped-query softmax attention, scaled by
//     headDim^-½ — bidirectional, as GLiDE runs it — times σ(gate), then o_proj.
// Read from transformers 5.24 models/qwen3_5/modeling_qwen3_5.py (Apache-2.0).

/**
 * @typedef {object} Qwen35Spec
 * @property {number} H hidden size
 * @property {number} I MLP intermediate size
 * @property {number} layers
 * @property {('linear' | 'full')[]} types per layer
 * @property {number} heads full-attention query heads
 * @property {number} kvHeads full-attention key/value heads
 * @property {number} headDim full-attention head size
 * @property {boolean} gate whether q_proj carries an output gate per head (attn_output_gate)
 * @property {number} rotary dims of each head that rotate (head_dim × partial_rotary_factor)
 * @property {number} ropeTheta
 * @property {number} nk linear-attention key heads
 * @property {number} nv linear-attention value heads
 * @property {number} dk linear-attention key head size
 * @property {number} dv linear-attention value head size
 * @property {number} convK the causal convolution's kernel
 * @property {number} convDim channels of in_proj_qkv: 2·nk·dk + nv·dv
 * @property {number} eps RMSNorm epsilon
 * @property {number} vocab
 * @property {number} maxTokens the model's limit (max_position_embeddings)
 */

/**
 * @param {Record<string, any>} config the checkpoint's config.json (with or without text_config)
 * @returns {Qwen35Spec}
 */
export function qwen35Spec(config) {
  const c = config.text_config ?? config;
  const need = (/** @type {string} */ key) => {
    const v = c[key];
    if (!Number.isInteger(v) || v <= 0) throw new TypeError(`qwen3.5: config ${key} must be a positive integer`);
    return v;
  };
  const H = need('hidden_size');
  const layers = need('num_hidden_layers');
  const heads = need('num_attention_heads');
  const headDim = Number.isInteger(c.head_dim) ? c.head_dim : H / heads;
  const types = /** @type {string[]} */ (c.layer_types ?? []).map((t) => {
    if (t === 'linear_attention') return /** @type {const} */ ('linear');
    if (t === 'full_attention') return /** @type {const} */ ('full');
    throw new TypeError(`qwen3.5: unknown layer type ${t}`);
  });
  if (types.length !== layers) throw new TypeError('qwen3.5: layer_types must name every layer');
  if (c.attention_bias) throw new TypeError('qwen3.5: attention biases are not supported');
  if ((c.hidden_act ?? 'silu') !== 'silu') throw new TypeError(`qwen3.5: activation ${c.hidden_act} is not supported`);
  const rope = c.rope_parameters ?? {};
  const partial = Number(rope.partial_rotary_factor ?? c.partial_rotary_factor ?? 1);
  const rotary = Math.floor(headDim * partial);
  if (rotary % 2 !== 0 || rotary > headDim) throw new TypeError(`qwen3.5: ${rotary} rotary dims`);
  const nk = need('linear_num_key_heads');
  const nv = need('linear_num_value_heads');
  const dk = need('linear_key_head_dim');
  const dv = need('linear_value_head_dim');
  if (nv % nk !== 0) throw new TypeError('qwen3.5: linear value heads must be a multiple of the key heads');
  const convK = need('linear_conv_kernel_dim');
  return {
    H,
    I: need('intermediate_size'),
    layers,
    types,
    heads,
    kvHeads: need('num_key_value_heads'),
    headDim,
    gate: c.attn_output_gate !== false,
    rotary,
    ropeTheta: Number(rope.rope_theta ?? c.rope_theta ?? 10000),
    nk,
    nv,
    dk,
    dv,
    convK,
    convDim: 2 * nk * dk + nv * dv,
    eps: Number(c.rms_norm_eps ?? 1e-6),
    vocab: need('vocab_size'),
    maxTokens: Number(c.max_position_embeddings ?? 32768),
  };
}

/** The layer matrices of each mixer kind and of the MLP, with their shapes. @param {Qwen35Spec} s */
export function decoderMatrixShapes(s) {
  return {
    linear: {
      'linear_attn.in_proj_qkv.weight': [s.convDim, s.H],
      'linear_attn.in_proj_z.weight': [s.nv * s.dv, s.H],
      'linear_attn.in_proj_b.weight': [s.nv, s.H],
      'linear_attn.in_proj_a.weight': [s.nv, s.H],
      'linear_attn.out_proj.weight': [s.H, s.nv * s.dv],
    },
    full: {
      'self_attn.q_proj.weight': [s.heads * s.headDim * (s.gate ? 2 : 1), s.H],
      'self_attn.k_proj.weight': [s.kvHeads * s.headDim, s.H],
      'self_attn.v_proj.weight': [s.kvHeads * s.headDim, s.H],
      'self_attn.o_proj.weight': [s.H, s.heads * s.headDim],
    },
    mlp: {
      'mlp.gate_proj.weight': [s.I, s.H],
      'mlp.up_proj.weight': [s.I, s.H],
      'mlp.down_proj.weight': [s.H, s.I],
    },
  };
}

/** The vectors of each layer kind (kept in F32 on the GPU), with their element counts. @param {Qwen35Spec} s */
export function decoderVectorShapes(s) {
  return {
    any: { 'input_layernorm.weight': [s.H], 'post_attention_layernorm.weight': [s.H] },
    linear: { 'linear_attn.A_log': [s.nv], 'linear_attn.dt_bias': [s.nv], 'linear_attn.conv1d.weight': [s.convDim, 1, s.convK], 'linear_attn.norm.weight': [s.dv] },
    full: { 'self_attn.q_norm.weight': [s.headDim], 'self_attn.k_norm.weight': [s.headDim] },
  };
}

/** The prefix of the language model's tensors: "model.language_model." (GLiDE, Qwen3.5 VL layout) or "model.". @param {Iterable<string>} names */
export function decoderPrefix(names) {
  const list = [...names];
  for (const p of ['model.language_model.', 'model.']) if (list.includes(`${p}embed_tokens.weight`)) return p;
  throw new TypeError('qwen3.5: no embed_tokens.weight under model.language_model. or model.');
}

const MATRIX = /** @type {Record<string, 'f32' | 'f16' | 'bf16'>} */ ({ F32: 'f32', F16: 'f16', BF16: 'bf16' });

/**
 * Where every decoder tensor of a header goes: the layer matrices, as stored, in buffers of at most
 * `maxChunk` bytes (each matrix whole in one buffer, aligned to 256 B); the vectors (norms, the
 * convolution's taps, A_log, dt_bias), widened to F32, in one buffer at offsets aligned to 256 B; the
 * embedding table stays where it is in the file (its rows are read for each sequence). Tensors outside
 * the language model (vision, multi-token prediction) are listed in `skipped`; any other tensor of the
 * language model is an error, so a checkpoint the engine would run wrong is refused.
 * @param {Qwen35Spec} s
 * @param {import('./safetensors.js').SafetensorsHeader} header
 * @param {{ maxChunk?: number }} [options]
 */
export function planDecoderWeights(s, header, { maxChunk = 128 * 1024 * 1024 } = {}) {
  const prefix = decoderPrefix(header.byName.keys());
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const get = (/** @type {string} */ name, /** @type {number[]} */ shape) => {
    const t = header.byName.get(prefix + name);
    if (!t) throw new TypeError(`qwen3.5: missing weight ${prefix}${name}`);
    if (!same(t.shape, shape)) throw new TypeError(`qwen3.5: ${t.name} has shape [${t.shape}], want [${shape}]`);
    return t;
  };
  const emb = get('embed_tokens.weight', [s.vocab, s.H]);
  const embDtype = MATRIX[emb.dtype];
  if (!embDtype) throw new TypeError(`qwen3.5: embeddings in ${emb.dtype} are not supported`);
  const shapes = decoderMatrixShapes(s);
  const vshapes = decoderVectorShapes(s);
  /** @type {'f32' | 'f16' | 'bf16' | null} */
  let matDtype = null;
  /** @type {Map<string, { buffer: string, offset: number, bytes: number }>} */
  const matrices = new Map();
  /** @type {{ name: string, bytes: number }[]} */
  const chunks = [{ name: 'mat', bytes: 0 }];
  /** @type {Map<string, { offset: number, count: number }>} */
  const vectors = new Map();
  let vectorBytes = 0;
  const vector = (/** @type {string} */ name, /** @type {number[]} */ shape) => {
    const t = get(name, shape);
    if (!['F32', 'F16', 'BF16'].includes(t.dtype)) throw new TypeError(`qwen3.5: ${t.name} in ${t.dtype} is not supported`);
    const count = shape.reduce((a, b) => a * b, 1);
    vectors.set(t.name, { offset: vectorBytes, count });
    vectorBytes += Math.ceil((count * 4) / 256) * 256;
  };
  const matrix = (/** @type {string} */ name, /** @type {number[]} */ shape) => {
    const t = get(name, shape);
    const dtype = MATRIX[t.dtype];
    if (!dtype) throw new TypeError(`qwen3.5: ${t.name} in ${t.dtype} is not supported`);
    if (matDtype && dtype !== matDtype) throw new TypeError('qwen3.5: every layer matrix must have the same dtype');
    matDtype = dtype;
    const size = Math.ceil(t.bytes / 256) * 256;
    if (size > maxChunk) throw new RangeError(`${t.name}: ${t.bytes} bytes, above the ${maxChunk} bytes one binding may hold`);
    let chunk = chunks[chunks.length - 1];
    if (chunk.bytes + size > maxChunk) {
      chunk = { name: `mat${chunks.length}`, bytes: 0 };
      chunks.push(chunk);
    }
    matrices.set(t.name, { buffer: chunk.name, offset: chunk.bytes, bytes: t.bytes });
    chunk.bytes += size;
  };
  for (let l = 0; l < s.layers; l += 1) {
    const kind = s.types[l];
    for (const [name, shape] of Object.entries(shapes[kind])) matrix(`layers.${l}.${name}`, shape);
    for (const [name, shape] of Object.entries(shapes.mlp)) matrix(`layers.${l}.${name}`, shape);
    for (const [name, shape] of Object.entries(vshapes.any)) vector(`layers.${l}.${name}`, shape);
    for (const [name, shape] of Object.entries(vshapes[kind])) vector(`layers.${l}.${name}`, shape);
  }
  vector('norm.weight', [s.H]);
  const used = new Set([emb.name, ...matrices.keys(), ...vectors.keys()]);
  const unknown = header.tensors.filter((t) => t.name.startsWith(prefix) && !used.has(t.name) && !(prefix === 'model.' && (t.name.startsWith('model.visual.') || t.name.startsWith('model.language_model.'))));
  if (unknown.length) throw new TypeError(`qwen3.5: tensors the engine would not use: ${unknown.slice(0, 3).map((t) => t.name).join(', ')}${unknown.length > 3 ? ' …' : ''}`);
  const skipped = header.tensors.filter((t) => !used.has(t.name));
  return {
    prefix,
    emb,
    embDtype,
    matDtype: /** @type {'f32' | 'f16' | 'bf16'} */ (/** @type {unknown} */ (matDtype)),
    matrices,
    chunks,
    matrixBytes: chunks.reduce((n, c) => n + c.bytes, 0),
    vectors,
    vectorBytes,
    skipped,
  };
}

/**
 * Activation floats per token of sequence, as WebGpuDecoder#grow makes its arena: the residual stream,
 * its normed copy, the input projections (the widest of in_proj_qkv and q_proj), the convolution's
 * output (also the normed queries), z (also the normed keys), a and b, the raw keys and values, the
 * mixer's output and the MLP's.
 * @param {Qwen35Spec} s
 */
export function decoderTokenFloats(s) {
  const big = Math.max(s.convDim, s.heads * s.headDim * (s.gate ? 2 : 1));
  const conv = Math.max(s.convDim, s.heads * s.headDim);
  const z = Math.max(s.nv * s.dv, s.kvHeads * s.headDim);
  const o = Math.max(s.nv * s.dv, s.heads * s.headDim);
  return { x: s.H, h: s.H, big, conv, z, a: s.nv, b: s.nv, kraw: s.kvHeads * s.headDim, vraw: s.kvHeads * s.headDim, o, m: s.I };
}

/**
 * What the decoder holds on the GPU (C-08), without a GPU: weights (matrices and vectors), the table
 * (0: it never goes to the GPU), per token of sequence (the arena, the RoPE tables and the token's
 * embedding row, always uploaded — so `row` is 0: it is already in `token`), and the fixed buffers.
 * webgpu/decoder.js allocates exactly this, each buffer padded to 16 bytes (qwen35.webgpu.js checks it).
 * @param {Qwen35Spec} s
 * @param {import('./safetensors.js').SafetensorsHeader} header
 * @param {{ maxChunk?: number, maxRows?: number }} [o]
 */
export function decoderResidency(s, header, { maxChunk, maxRows = 64 } = {}) {
  const pl = planDecoderWeights(s, header, { maxChunk });
  const floats = Object.values(decoderTokenFloats(s)).reduce((a, b) => a + b, 0);
  const rowBytes = pl.emb.bytes / s.vocab;
  return {
    weights: pl.matrixBytes + pl.vectorBytes,
    table: 0,
    token: 4 * floats + rowBytes + (s.rotary / 2) * 4 * 2,
    row: 0,
    fixed: 256 + 2 * 4 * maxRows * s.H,
  };
}
