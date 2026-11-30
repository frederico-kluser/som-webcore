// The ModernBERT encoder as the engine sees it: the shape read from a Hugging Face config.json, the
// tensor names, and where each weight goes. Covers the encoders of the decision checkpoints the
// project runs (TS-Ettin; ROADMAP §6.1): pre-norm layers, LayerNorm without bias, no linear biases,
// rotary embeddings ("rotate half"), global and sliding-window attention, GeGLU.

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
 * @property {number} maxTokens the model's limit (dinah.max_length, else max_position_embeddings)
 */

/**
 * @param {Record<string, any>} config
 * @returns {ModernBertSpec}
 */
export function modernBertSpec(config) {
  if ((config.model_type ?? 'modernbert') !== 'modernbert') throw new TypeError(`unsupported model_type ${config.model_type}`);
  if (config.norm_bias || config.attention_bias || config.mlp_bias) throw new TypeError('biases in norms or linear layers are not supported yet (TS-Ettin has none)');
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
    maxTokens: config.dinah?.max_length ?? config.max_position_embeddings ?? 8192,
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
 * The encoder prefix of a checkpoint: "encoder." (dinah.py), "model." (Hugging Face) or "".
 * @param {Iterable<string>} names
 */
export function detectPrefix(names) {
  const set = new Set(names);
  for (const p of ['encoder.', 'model.', '']) if (set.has(`${p}embeddings.tok_embeddings.weight`)) return p;
  throw new TypeError('no embeddings.tok_embeddings.weight under the prefixes encoder., model. or ""');
}

/**
 * Where every encoder tensor of a header goes, after checking names, shapes and dtypes.
 * Matrices: offsets in bytes inside one buffer, each aligned to 256 B (so a bind group can bind
 * the sub-range). Returns the tensors the encoder does not use (the decision head) as `extra`.
 * @param {ModernBertSpec} s
 * @param {import('./safetensors.js').SafetensorsHeader} header
 */
export function planWeights(s, header) {
  const prefix = detectPrefix(header.byName.keys());
  const get = (/** @type {string} */ name) => {
    const t = header.byName.get(prefix + name);
    if (!t) throw new TypeError(`missing weight ${prefix}${name}`);
    return t;
  };
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);

  const emb = get('embeddings.tok_embeddings.weight');
  if (!same(emb.shape, [s.vocab, s.H])) throw new TypeError(`embeddings: shape [${emb.shape}], want [${s.vocab}, ${s.H}]`);
  /** @type {'f32' | 'f16' | 'q8'} */
  let embDtype;
  let scale = null;
  if (emb.dtype === 'F32') embDtype = 'f32';
  else if (emb.dtype === 'F16') embDtype = 'f16';
  else if (emb.dtype === 'I8') {
    embDtype = 'q8';
    scale = header.byName.get(`${prefix}embeddings.tok_embeddings.weight_scale`);
    const block = Number(header.metadata.q8Block ?? 32);
    if (!scale || scale.dtype !== 'F16' || !same(scale.shape, [s.vocab, s.H / block])) throw new TypeError('q8 embeddings need an F16 weight_scale of [vocab, H / q8Block]');
  } else throw new TypeError(`embeddings: unsupported dtype ${emb.dtype}`);

  const shapes = layerMatrixShapes(s);
  /** @type {'f32' | 'f16' | null} */
  let matDtype = null;
  /** @type {Map<string, { offset: number, bytes: number, layer: number, which: string }>} */
  const matrices = new Map();
  let offset = 0;
  for (let l = 0; l < s.layers; l += 1) {
    for (const which of LAYER_MATRICES) {
      const t = get(`layers.${l}.${which}`);
      if (!same(t.shape, /** @type {number[]} */ (shapes[/** @type {keyof typeof shapes} */ (which)]))) throw new TypeError(`${t.name}: shape [${t.shape}]`);
      const dtype = t.dtype === 'F32' ? 'f32' : t.dtype === 'F16' ? 'f16' : null;
      if (!dtype) throw new TypeError(`${t.name}: unsupported dtype ${t.dtype}`);
      if (matDtype && dtype !== matDtype) throw new TypeError('every layer matrix must have the same dtype');
      matDtype = dtype;
      matrices.set(t.name, { offset, bytes: t.bytes, layer: l, which });
      offset += Math.ceil(t.bytes / 256) * 256;
    }
  }
  const slots = normSlots(s);
  /** @type {Map<string, number>} */
  const norms = new Map();
  for (const [name, slot] of slots) {
    const t = get(name);
    if (t.dtype !== 'F32' || !same(t.shape, [s.H])) throw new TypeError(`${t.name}: norms must be F32 [${s.H}]`);
    norms.set(t.name, slot);
  }
  const used = new Set([emb.name, ...(scale ? [scale.name] : []), ...matrices.keys(), ...norms.keys()]);
  const extra = header.tensors.filter((t) => !used.has(t.name));
  return {
    prefix,
    embDtype,
    emb,
    scale,
    q8Block: Number(header.metadata.q8Block ?? 32),
    matDtype: /** @type {'f32' | 'f16'} */ (matDtype),
    matrices,
    matrixBytes: offset,
    norms,
    normBytes: slots.size * s.H * 4,
    extra,
  };
}
