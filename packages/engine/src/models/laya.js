// Laya decision checkpoints (convaiinnovations/laya, Apache-2.0) over the engine's encoder: the
// decision head's weights, the translation from the Decisions API, and the model the core drives.
//
// The network (rl_common.py DecisionModel at the pinned revision): a ModernBERT encoder, the
// question-type embedding added to every position, two pre-norm nn.TransformerEncoderLayer (16 heads,
// ReLU, feed-forward 4H, LayerNorm with bias), the hidden state at each option's [MASK] marker, and the
// scorer LayerNorm → Linear(H, H) → GELU → Linear(H, 1). All of it runs on the GPU
// (webgpu/encoder.js, `head: 'laya'`); only the K logits come back.
//
// The framing is Chrome's `laya` backend (Chromium services/on_device_model/decision/
// laya_query_adapter.cc and chrome/browser/ai/ai_laya_decision_model.cc), so that the same question
// sends the model the same tokens:
//
//   [CLS] <type> question: <prompt> [SEP] [MASK] <option 0> … [MASK] <option k> [SEP] <input> [SEP]
//
//   boolean -> "noul" (qtype 2): options [true, false] with Laya's trained descriptions
//   choice  -> qtype 0: "<label>" or "<label>: <description>"
//   score   -> qtype 1: "level <i>: <description, or the label when it is blank>"
//   each option is cut to 48 tokens; the prefix gets max_seq_len − 8 tokens, with Chrome's uniform
//   option truncation when that is tight; literal special-token strings become a space and
//   special-token ids are dropped after encoding;
//   probabilities = softmax(logits / T[qtype]), one temperature per question type.
//
// Where Chrome cuts an input that does not fit, the library refuses it (QuotaExceededError), as for
// every model. The result decoder (label, confidence, expectedScore) is @som-web/core's, Chrome's.

import { MAX_CHUNK } from '../modernbert.js';

/** A quota error with the name the Decisions API uses (core turns it into a DOMException). */
export function quotaError(/** @type {number} */ needed, /** @type {number} */ limit) {
  const error = new Error(`The request needs ${needed} tokens, above the model limit of ${limit}.`);
  error.name = 'QuotaExceededError';
  return error;
}

/** Laya's question types (rl_common.py QTYPES; "noul" is its boolean). */
export const LAYA_QTYPE = Object.freeze({ choice: 0, score: 1, boolean: 2 });
const TYPE_NAME = Object.freeze({ choice: 'choice', score: 'score', boolean: 'noul' });
/** Laya's trained boolean descriptions, which Chrome sends instead of the schema's (ai_laya_decision_model.cc). */
export const BOOLEAN_DESCRIPTIONS = Object.freeze(['yes, the statement holds', 'no, the statement does not hold']);
const SPECIAL_STRINGS = ['[CLS]', '<bos>', '[SEP]', '<eos>', '[PAD]', '<pad>', '[MASK]', '<mask>'];
const DEFAULT_SCORE_LABELS = ['1', '2', '3', '4', '5'];
// laya_query_adapter.cc
const FRAMING_TOKENS = 4;
const MIN_INPUT_TOKENS = 4;
const MAX_OPTION_TOKENS = 48;
const MIN_OPTION_TOKENS = 4;
const TARGET_HEAD_TOKENS = 16;
const MIN_HEAD_TOKENS = 8;
/** Laya's option capacity in Chrome (the model's max_options). */
export const LAYA_MAX_OPTIONS = 16;
/** base::TrimWhitespaceASCII: only ASCII whitespace counts as blank. */
const asciiBlank = (/** @type {unknown} */ s) => typeof s !== 'string' || s.replace(/^[ \t\n\v\f\r]+|[ \t\n\v\f\r]+$/g, '') === '';

/**
 * Where every tensor of Laya's decision head goes on the GPU: the matrices (F16 or F32, as stored) in
 * buffers of at most `maxChunk` bytes ("hmat", "hmat1" …; Laya's 52 MB fit in one with WebGPU's default
 * limits), the vectors (biases, norms, the type embedding) widened to F32 in another ("hvec"), each at
 * a 256-byte boundary so a bind group can bind it alone.
 * @param {{ H: number }} s
 * @param {import('../safetensors.js').SafetensorsHeader} header
 * @param {{ maxChunk?: number }} [options]
 */
export function planLayaHead(s, header, { maxChunk = MAX_CHUNK } = {}) {
  const H = s.H;
  const get = (/** @type {string} */ name) => {
    const t = header.byName.get(name);
    if (!t) throw new TypeError(`missing Laya head weight ${name}`);
    return t;
  };
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);
  let layers = 0;
  while (header.byName.has(`head.layers.${layers}.norm1.weight`)) layers += 1;
  if (layers === 0) throw new TypeError('not a Laya checkpoint: no head.layers.0.norm1.weight');
  const FF = get('head.layers.0.linear1.weight').shape[0];
  /** @type {[string, number[]][]} */
  const matrixShapes = [];
  /** @type {[string, number[]][]} */
  const vectorShapes = [['type_emb.weight', [3, H]]];
  for (let i = 0; i < layers; i += 1) {
    const n = `head.layers.${i}.`;
    matrixShapes.push([`${n}self_attn.in_proj_weight`, [3 * H, H]], [`${n}self_attn.out_proj.weight`, [H, H]], [`${n}linear1.weight`, [FF, H]], [`${n}linear2.weight`, [H, FF]]);
    vectorShapes.push(
      [`${n}norm1.weight`, [H]], [`${n}norm1.bias`, [H]], [`${n}norm2.weight`, [H]], [`${n}norm2.bias`, [H]],
      [`${n}self_attn.in_proj_bias`, [3 * H]], [`${n}self_attn.out_proj.bias`, [H]], [`${n}linear1.bias`, [FF]], [`${n}linear2.bias`, [H]],
    );
  }
  matrixShapes.push(['scorer.1.weight', [H, H]], ['scorer.3.weight', [1, H]]);
  vectorShapes.push(['scorer.0.weight', [H]], ['scorer.0.bias', [H]], ['scorer.1.bias', [H]], ['scorer.3.bias', [1]]);

  /** @type {'f32' | 'f16' | null} */
  let matDtype = null;
  /** @type {Map<string, { buffer: string, offset: number, bytes: number }>} */
  const matrices = new Map();
  /** @type {{ name: string, bytes: number }[]} */
  const chunks = [{ name: 'hmat', bytes: 0 }];
  let matrixBytes = 0;
  for (const [name, shape] of matrixShapes) {
    const t = get(name);
    if (!same(t.shape, shape)) throw new TypeError(`${name}: shape [${t.shape}], want [${shape}]`);
    const dtype = t.dtype === 'F32' ? 'f32' : t.dtype === 'F16' ? 'f16' : null;
    if (!dtype || (matDtype && dtype !== matDtype)) throw new TypeError(`${name}: dtype ${t.dtype}; the head's matrices must all be F16 or all F32`);
    matDtype = dtype;
    const size = Math.ceil(t.bytes / 256) * 256;
    if (size > maxChunk) throw new RangeError(`${name}: ${t.bytes} bytes, above the ${maxChunk} bytes one binding may hold`);
    let chunk = chunks[chunks.length - 1];
    if (chunk.bytes + size > maxChunk) {
      chunk = { name: `hmat${chunks.length}`, bytes: 0 };
      chunks.push(chunk);
    }
    matrices.set(name, { buffer: chunk.name, offset: chunk.bytes, bytes: t.bytes });
    chunk.bytes += size;
    matrixBytes += size;
  }
  /** @type {Map<string, { buffer: string, offset: number, count: number }>} */
  const vectors = new Map();
  let vectorBytes = 0;
  for (const [name, shape] of vectorShapes) {
    const t = get(name);
    if (!same(t.shape, shape)) throw new TypeError(`${name}: shape [${t.shape}], want [${shape}]`);
    if (t.dtype !== 'F32' && t.dtype !== 'F16') throw new TypeError(`${name}: dtype ${t.dtype}`);
    const count = shape.reduce((a, b) => a * b, 1);
    vectors.set(name, { buffer: 'hvec', offset: vectorBytes, count });
    vectorBytes += Math.ceil((count * 4) / 256) * 256;
  }
  return { kind: /** @type {const} */ ('laya'), layers, FF, eps: 1e-5, matDtype: /** @type {'f32' | 'f16'} */ (matDtype), matrices, chunks, matrixBytes, vectors, vectorBytes };
}

/**
 * @typedef {object} LayaQuestion
 * @property {string} id
 * @property {'boolean' | 'choice' | 'score'} type
 * @property {number} qtype Laya's question type
 * @property {string[]} labels result labels, in option order (the model's order too)
 * @property {number[]} prefix [CLS] … [SEP] [MASK] option … [SEP]
 * @property {number[]} positions index of each [MASK] in `prefix`
 */

export class LayaCodec {
  /**
   * @param {Record<string, any>} agentConfig the checkpoint's rl_agent_config.json
   * @param {{ encode(text: string, options?: object): { ids: number[] }, token_to_id(token: string): number | undefined }} tokenizer
   * @param {{ maxSeqLen: number, maxTokens?: number }} limits maxSeqLen: Chrome's max_seq_len (the
   *   model's largest sequence), which sets the prefix budget; maxTokens: the most tokens the engine
   *   runs (default maxSeqLen) — a longer request is refused
   */
  constructor(agentConfig, tokenizer, { maxSeqLen, maxTokens = maxSeqLen }) {
    const t = agentConfig.temperature;
    if (!Array.isArray(t) || t.length !== 3 || !t.every((v) => Number.isFinite(v) && v > 0)) throw new TypeError('rl_agent_config.json: temperature must be three positive numbers (choice, score, boolean)');
    this.temperature = t.map((v) => Math.max(v, 1e-3));
    this.tokenizer = tokenizer;
    const special = (/** @type {string} */ a, /** @type {string} */ b) => {
      const id = tokenizer.token_to_id(a) ?? tokenizer.token_to_id(b);
      if (id === undefined || id === null) throw new TypeError(`the tokenizer has no ${a} / ${b}`);
      return id;
    };
    this.clsId = special('[CLS]', '<bos>');
    this.sepId = special('[SEP]', '<eos>');
    this.padId = special('[PAD]', '<pad>');
    this.maskId = special('[MASK]', '<mask>');
    this.maxSeqLen = maxSeqLen;
    this.maxTokens = Math.min(maxTokens, maxSeqLen);
  }

  /**
   * Chrome's LayaQueryAdapter::Tokenizer::Tokenize: special-token strings become a space, and special
   * ids never come out (so untrusted text cannot forge framing or markers).
   * @param {string} text
   * @returns {number[]}
   */
  ids(text) {
    if (typeof text !== 'string' || text === '') return [];
    let clean = text;
    for (const token of SPECIAL_STRINGS) clean = clean.split(token).join(' ');
    const out = [];
    for (const id of this.tokenizer.encode(clean, { add_special_tokens: false }).ids) {
      if (id !== this.clsId && id !== this.sepId && id !== this.padId && id !== this.maskId) out.push(id);
    }
    return out;
  }

  /**
   * LayaQueryAdapter::Create for one question, done once at create().
   * @param {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: { label: string, description?: string }[] }} question
   * @returns {LayaQuestion}
   */
  compile(question) {
    const kind = question.type;
    /** @type {{ label: string, description: string }[]} */
    let options;
    if (kind === 'boolean') {
      options = [{ label: 'true', description: BOOLEAN_DESCRIPTIONS[0] }, { label: 'false', description: BOOLEAN_DESCRIPTIONS[1] }];
    } else {
      const given = kind === 'score' && !(question.options && question.options.length)
        ? DEFAULT_SCORE_LABELS.map((label) => ({ label, description: '' }))
        : /** @type {{ label: string, description?: string }[]} */ (question.options);
      options = given.map((o) => ({ label: o.label, description: o.description ?? '' }));
    }
    if (options.length > LAYA_MAX_OPTIONS) {
      const error = new Error(`Laya scores at most ${LAYA_MAX_OPTIONS} options; the question "${question.id}" has ${options.length}.`);
      error.name = 'NotSupportedError';
      throw error;
    }
    const render = (/** @type {{ label: string, description: string }} */ o, /** @type {number} */ i) => {
      if (kind === 'score') return `level ${i}: ${asciiBlank(o.description) ? o.label : o.description}`;
      return asciiBlank(o.description) ? o.label : `${o.label}: ${o.description}`;
    };
    const headMaxLen = this.maxSeqLen - FRAMING_TOKENS - MIN_INPUT_TOKENS;
    let head = this.ids(`${TYPE_NAME[kind]} question: ${question.prompt}`);
    let optionIds = options.map((o, i) => [this.maskId, ...this.ids(` ${render(o, i)}`).slice(0, MAX_OPTION_TOKENS)]);
    let total = optionIds.reduce((n, o) => n + o.length, 0);
    let remaining = Math.max(0, headMaxLen - total);
    if (remaining < TARGET_HEAD_TOKENS) {
      const reserved = headMaxLen >= TARGET_HEAD_TOKENS + optionIds.length * MIN_OPTION_TOKENS ? TARGET_HEAD_TOKENS : Math.min(headMaxLen, MIN_HEAD_TOKENS);
      const per = Math.max(MIN_OPTION_TOKENS, Math.floor((headMaxLen - reserved) / optionIds.length));
      optionIds = optionIds.map((o) => o.slice(0, per));
      total = optionIds.reduce((n, o) => n + o.length, 0);
      remaining = Math.max(0, headMaxLen - total);
    }
    if (remaining < Math.min(head.length, MIN_HEAD_TOKENS)) throw quotaError(total + Math.min(head.length, MIN_HEAD_TOKENS) + FRAMING_TOKENS + MIN_INPUT_TOKENS, this.maxSeqLen);
    head = head.slice(0, remaining);
    const prefix = [this.clsId, ...head, this.sepId];
    const positions = [];
    for (const o of optionIds) {
      if (prefix.length + 1 < this.maxSeqLen) positions.push(prefix.length);
      prefix.push(...o);
    }
    prefix.push(this.sepId);
    if (positions.length !== optionIds.length || prefix.length + 1 > this.maxSeqLen) throw quotaError(prefix.length + 1, this.maxSeqLen);
    // Even an empty input must fit in the engine: otherwise create() fails, as the request could never run.
    if (prefix.length + 1 > this.maxTokens) throw quotaError(prefix.length + 1, this.maxTokens);
    return { id: question.id, type: kind, qtype: LAYA_QTYPE[kind], labels: options.map((o) => o.label), prefix, positions };
  }

  /**
   * LayaQueryAdapter::ProcessInput, without the truncation: the prefix, the input and [SEP].
   * @param {LayaQuestion} compiled
   * @param {number[]} inputIds
   * @returns {{ ids: number[], positions: number[], qtype: number }}
   */
  encode(compiled, inputIds) {
    const length = compiled.prefix.length + inputIds.length + 1;
    if (length > this.maxTokens) throw quotaError(length, this.maxTokens);
    return { ids: [...compiled.prefix, ...inputIds, this.sepId], positions: compiled.positions, qtype: compiled.qtype };
  }

  /**
   * Logits → softmax(logits / T[qtype]) in double precision, in the result's label order.
   * @param {LayaQuestion} compiled
   * @param {ArrayLike<number>} logits
   * @returns {Float64Array}
   */
  probabilities(compiled, logits) {
    const k = compiled.labels.length;
    const t = this.temperature[compiled.qtype];
    const p = new Float64Array(k);
    let max = -Infinity;
    for (let i = 0; i < k; i += 1) max = Math.max(max, logits[i] / t);
    let sum = 0;
    for (let i = 0; i < k; i += 1) {
      p[i] = Math.exp(logits[i] / t - max);
      sum += p[i];
    }
    for (let i = 0; i < k; i += 1) p[i] /= sum;
    return p;
  }
}

/**
 * A loaded Laya model: compile() at create(), score() per decide(), unload(). The `encoder` is the
 * WebGPU encoder loaded with `head: 'laya'`: run(sequences) returns one logit per option.
 * @param {{ codec: LayaCodec, encoder: { run(s: { ids: number[], positions: number[], qtype: number }[]): Promise<ArrayLike<number>>, destroy?(): void } }} parts
 */
export function createLayaModel({ codec, encoder }) {
  return {
    codec,
    /** @param {Parameters<LayaCodec['compile']>[0]} question */
    compile(question) {
      return codec.compile(question);
    },
    /**
     * @param {LayaQuestion[]} compiled
     * @param {string} input
     * @returns {Promise<{ probabilities: Float64Array[], logits: Float64Array[] }>}
     */
    async score(compiled, input) {
      const inputIds = codec.ids(input);
      const sequences = compiled.map((c) => codec.encode(c, inputIds));
      const out = await encoder.run(sequences);
      const logits = [];
      const probabilities = [];
      let at = 0;
      for (const c of compiled) {
        const l = Float64Array.from({ length: c.labels.length }, (_, i) => out[at + i]);
        at += c.labels.length;
        logits.push(l);
        probabilities.push(codec.probabilities(c, l));
      }
      return { probabilities, logits };
    },
    unload() {
      encoder.destroy?.();
    },
    /** The encoder's statistics (diagnostics). */
    get stats() {
      return /** @type {any} */ (encoder).stats ?? null;
    },
  };
}
