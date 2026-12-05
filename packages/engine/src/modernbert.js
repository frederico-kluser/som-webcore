// The ModernBERT encoder as the engine sees it: the shape read from a Hugging Face config.json, the
// tensor names, and where each weight goes. Covers the encoder of the model the project runs (Laya;
// ROADMAP §6.1), and any ModernBERT checkpoint with its layout: pre-norm layers, LayerNorm without
// bias, no linear biases, rotary embeddings ("rotate half"), global and sliding-window attention, GeGLU.

/**
 * @typedef {object} ModernBertSpec
 * @property {number} H hidden size
 * @property {number} I intermediate size (the MLP's Wi has 2I rows)
 * @property {number} layers
 * @property {number} heads
 * @property {number} headDim
 * @property {number} vocab
 * @property {number} eps
 * @property {number} window sliding layers see keys with |i - j| <= window (local_attention / 2)
 * @property {('full' | 'sliding')[]} types per layer
 * @property {{ full: number, sliding: number }} ropeBase
 * @property {number} maxTokens the model's limit (max_position_embeddings)
 */

/**
 * @param {Record<string, any>} config
 * @returns {ModernBertSpec}
 */
export function modernBertSpec(config) {
  if ((config.model_type ?? 'modernbert') !== 'modernbert') throw new TypeError(`unsupported model_type ${config.model_type}`);
  if (config.norm_bias || config.attention_bias || config.mlp_bias) throw new TypeError('biases in norms or linear layers are not supported yet (Laya has none)');
  if ((config.hidden_activation ?? 'gelu') !== 'gelu') throw new TypeError(`unsupported activation ${config.hidden_activation}`);
  const H = config.hidden_size;
  const heads = config.num_attention_heads;
  const layers = config.num_hidden_layers;
  if (!Number.isInteger(H) || !Number.isInteger(heads) || H % heads !== 0) throw new TypeError('hidden_size must be a multiple of num_attention_heads');
  const every = config.global_attn_every_n_layers ?? 3;
  const raw = config.layer_types ?? Array.from({ length: layers }, (_, i) => (i % every === 0 ? 'full_attention' : 'sliding_attention'));
  if (raw.length !== layers || raw.some((/** @type {string} */ t) => t !== 'full_attention' && t !== 'sliding_attention')) throw new TypeError('invalid layer_types');
  const rope = config.rope_parameters ?? {};
  for (const kind of ['full_attention', 'sliding_attention']) {
    if ((rope[kind]?.rope_type ?? 'default') !== 'default') throw new TypeError('only the default (unscaled) RoPE is supported');
  }
  return Object.freeze({
    H,
    I: config.intermediate_size,
    layers,
    heads,
    headDim: H / heads,
    vocab: config.vocab_size,
    eps: config.norm_eps ?? config.layer_norm_eps ?? 1e-5,
    window: Math.floor((config.local_attention ?? 128) / 2),
    types: Object.freeze(raw.map((/** @type {string} */ t) => (t === 'full_attention' ? 'full' : 'sliding'))),
    ropeBase: Object.freeze({
      full: Number(rope.full_attention?.rope_theta ?? config.global_rope_theta ?? 160000),
      sliding: Number(rope.sliding_attention?.rope_theta ?? config.local_rope_theta ?? 10000),
    }),
    maxTokens: config.max_position_embeddings ?? 8192,
  });
}

/** The four matrices of a layer, in the order they sit in the matrix buffer. */
export const LAYER_MATRICES = Object.freeze(['attn.Wqkv.weight', 'attn.Wo.weight', 'mlp.Wi.weight', 'mlp.Wo.weight']);

/**
 * Shapes of the four matrices of a layer ([rows, cols], row-major, y = x · W^T).
 * @param {ModernBertSpec} s
 */
export function layerMatrixShapes(s) {
  return { 'attn.Wqkv.weight': [3 * s.H, s.H], 'attn.Wo.weight': [s.H, s.H], 'mlp.Wi.weight': [2 * s.I, s.H], 'mlp.Wo.weight': [s.H, s.I] };
}

/**
 * Norm vectors in one f32 buffer, H values each: 0 = embeddings, 1..layers-1 = attn_norm of layers
 * 1..layers-1 (layer 0 has none), then mlp_norm of every layer, then final_norm.
 * @param {ModernBertSpec} s
 */
export function normSlots(s) {
  /** @type {Map<string, number>} */
  const slots = new Map();
  slots.set('embeddings.norm.weight', 0);
  for (let l = 1; l < s.layers; l += 1) slots.set(`layers.${l}.attn_norm.weight`, l);
  for (let l = 0; l < s.layers; l += 1) slots.set(`layers.${l}.mlp_norm.weight`, s.layers + l);
  slots.set('final_norm.weight', 2 * s.layers);
  return slots;
}

/**
 * The encoder prefix of a checkpoint: "encoder." (Laya's file), "model." (Hugging Face) or "".
 * @param {Iterable<string>} names
 */
export function detectPrefix(names) {
  const set = new Set(names);
  for (const p of ['encoder.', 'model.', '']) if (set.has(`${p}embeddings.tok_embeddings.weight`)) return p;
  throw new TypeError('no embeddings.tok_embeddings.weight under the prefixes encoder., model. or ""');
}

/** The default size of one matrix buffer: the WebGPU default of maxStorageBufferBindingSize. */
export const MAX_CHUNK = 128 * 1024 * 1024;

/**
 * The stored dtypes a layer matrix may have, and the kernels' name for each: F32, FP16 and BF16
 * (GLiDE) read as stored, I8 with its F16 block scales (the `q8` artifact).
 * @type {Readonly<Record<string, 'f32' | 'f16' | 'bf16' | 'q8'>>}
 */
export const MATRIX_DTYPES = Object.freeze({ F32: 'f32', F16: 'f16', BF16: 'bf16', I8: 'q8' });

/** The name of matrix buffer `i`: "mat", then "mat1", "mat2" … @param {number} i */
export const chunkName = (i) => (i === 0 ? 'mat' : `mat${i}`);

/**
 * Where every encoder tensor of a header goes, after checking names, shapes and dtypes.
 * Matrices: offsets in bytes inside matrix buffers of at most `maxChunk` bytes each (a large model
 * does not fit in one: Laya's layers hold 686 MB in FP16, and WebGPU's default limits are 256 MiB
 * per buffer and 128 MiB per binding), each matrix whole in one buffer and aligned to 256 B (so a
 * bind group can bind the sub-range). 8-bit matrices (I8, the `q8` artifact) carry an F16
 * `<name>_scale` of [rows, cols / q8Block], placed right after the matrix in the same buffer. Norms
 * are F32, or F16 widened to F32 while loading. Returns the tensors the encoder does not use (the
 * decision head) as `extra`.
 * @param {ModernBertSpec} s
 * @param {import('./safetensors.js').SafetensorsHeader} header
 * @param {{ maxChunk?: number }} [options]
 */
export function planWeights(s, header, { maxChunk = MAX_CHUNK } = {}) {
  const prefix = detectPrefix(header.byName.keys());
  const get = (/** @type {string} */ name) => {
    const t = header.byName.get(prefix + name);
    if (!t) throw new TypeError(`missing weight ${prefix}${name}`);
    return t;
  };
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);

  const emb = get('embeddings.tok_embeddings.weight');
  if (!same(emb.shape, [s.vocab, s.H])) throw new TypeError(`embeddings: shape [${emb.shape}], want [${s.vocab}, ${s.H}]`);
  /** @type {'f32' | 'f16' | 'bf16' | 'q8'} */
  let embDtype;
  let scale = null;
  if (emb.dtype === 'F32') embDtype = 'f32';
  else if (emb.dtype === 'F16') embDtype = 'f16';
  else if (emb.dtype === 'BF16') embDtype = 'bf16';
  else if (emb.dtype === 'I8') {
    embDtype = 'q8';
    scale = header.byName.get(`${prefix}embeddings.tok_embeddings.weight_scale`);
    const block = Number(header.metadata.q8Block ?? 32);
    if (!scale || scale.dtype !== 'F16' || !same(scale.shape, [s.vocab, s.H / block])) throw new TypeError('q8 embeddings need an F16 weight_scale of [vocab, H / q8Block]');
  } else throw new TypeError(`embeddings: unsupported dtype ${emb.dtype}`);
  // A table larger than one binding (mmBERT's 256k tokens: 393 MB in F16) goes to several buffers of
  // whole rows: "emb", "emb1", "emb2" …; the embed kernel picks the part by row.
  const rowBytes = emb.bytes / s.vocab;
  let embRowsPerChunk = s.vocab;
  /** @type {{ name: string, bytes: number }[]} */
  let embChunks = [{ name: 'emb', bytes: emb.bytes }];
  if (emb.bytes > maxChunk) {
    embRowsPerChunk = Math.floor(maxChunk / rowBytes);
    const parts = Math.ceil(s.vocab / embRowsPerChunk);
    if (parts > 5) throw new RangeError(`the embedding table needs ${parts} buffers; at most 5 fit in the default binding limits`);
    embChunks = Array.from({ length: parts }, (_, i) => ({ name: i === 0 ? 'emb' : `emb${i}`, bytes: Math.min(embRowsPerChunk, s.vocab - i * embRowsPerChunk) * rowBytes }));
  }

  const shapes = layerMatrixShapes(s);
  const q8Block = Number(header.metadata.q8Block ?? 32);
  /** @type {'f32' | 'f16' | 'bf16' | 'q8' | null} */
  let matDtype = null;
  /** @type {Map<string, { buffer: string, offset: number, bytes: number, layer: number, which: string, scaleOffset?: number, scaleBytes?: number }>} */
  const matrices = new Map();
  /** Where each 8-bit matrix's scales go: the tensor name → its buffer and offset. @type {Map<string, { buffer: string, offset: number }>} */
  const scales = new Map();
  /** @type {{ name: string, bytes: number }[]} */
  const chunks = [{ name: chunkName(0), bytes: 0 }];
  let total = 0;
  for (let l = 0; l < s.layers; l += 1) {
    for (const which of LAYER_MATRICES) {
      const t = get(`layers.${l}.${which}`);
      if (!same(t.shape, /** @type {number[]} */ (shapes[/** @type {keyof typeof shapes} */ (which)]))) throw new TypeError(`${t.name}: shape [${t.shape}]`);
      const dtype = MATRIX_DTYPES[t.dtype] ?? null;
      if (!dtype) throw new TypeError(`${t.name}: unsupported dtype ${t.dtype}`);
      if (matDtype && dtype !== matDtype) throw new TypeError('every layer matrix must have the same dtype');
      matDtype = dtype;
      let sc = null;
      if (dtype === 'q8') {
        sc = header.byName.get(`${t.name}_scale`);
        if (!sc || sc.dtype !== 'F16' || !same(sc.shape, [t.shape[0], t.shape[1] / q8Block])) throw new TypeError(`${t.name}: an 8-bit matrix needs an F16 ${t.name}_scale of [${t.shape[0]}, ${t.shape[1] / q8Block}]`);
      }
      const matSize = Math.ceil(t.bytes / 256) * 256;
      const size = matSize + (sc ? Math.ceil(sc.bytes / 256) * 256 : 0);
      if (size > maxChunk) throw new RangeError(`${t.name}: ${t.bytes} bytes, above the ${maxChunk} bytes one binding may hold`);
      let chunk = chunks[chunks.length - 1];
      if (chunk.bytes + size > maxChunk) {
        chunk = { name: chunkName(chunks.length), bytes: 0 };
        chunks.push(chunk);
      }
      matrices.set(t.name, { buffer: chunk.name, offset: chunk.bytes, bytes: t.bytes, layer: l, which, ...(sc ? { scaleOffset: chunk.bytes + matSize, scaleBytes: sc.bytes } : {}) });
      if (sc) scales.set(sc.name, { buffer: chunk.name, offset: chunk.bytes + matSize });
      chunk.bytes += size;
      total += size;
    }
  }
  const slots = normSlots(s);
  /** @type {Map<string, number>} */
  const norms = new Map();
  for (const [name, slot] of slots) {
    const t = get(name);
    if (!['F32', 'F16', 'BF16'].includes(t.dtype) || !same(t.shape, [s.H])) throw new TypeError(`${t.name}: norms must be F32, F16 or BF16 [${s.H}]`);
    norms.set(t.name, slot);
  }
  const used = new Set([emb.name, ...(scale ? [scale.name] : []), ...matrices.keys(), ...scales.keys(), ...norms.keys()]);
  const extra = header.tensors.filter((t) => !used.has(t.name));
  return {
    prefix,
    embDtype,
    emb,
    embChunks,
    embRowsPerChunk,
    scale,
    q8Block,
    matDtype: /** @type {'f32' | 'f16' | 'bf16' | 'q8'} */ (matDtype),
    matrices,
    scales,
    chunks,
    matrixBytes: total,
    norms,
    normBytes: slots.size * s.H * 4,
    extra,
  };
}
