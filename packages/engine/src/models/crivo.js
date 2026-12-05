// Crivo (tardellirs/crivo-17m and crivo-68m, CC BY-NC 4.0): a ModernBERT (Ettin) encoder with a typed
// decision head, read at one [OPT] marker per option. Rebuilt from the checkpoint's model.py and
// crivo.py at the pinned revisions (read, never run):
//
//     [CLS] instructions [SEP] state [SEP] [OPT] option 1 [OPT] option 2 … [OPT] option n
//
// No final [SEP]. Texts are `render`ed (strings stripped of surrounding whitespace, as Python's
// str.strip() does) and tokenized without special tokens. The option texts:
//   choice  "<key>: <description>", or "<key>" when the description is blank or equals the key;
//   noul    "No." then "Yes." (the probability of "true" is the second one);
//   score   "<i>: <level>" for the 0-based level i.
// The head: g = h[opt] + type_embedding[qtype] (h: the encoder's final-normed hidden state, qtype
// noul 0, choice 1, score 2), logit = Linear(GELU(Linear(LayerNorm(g)))), and a softmax over the
// options in double precision. The encoder runs on the GPU and returns the [OPT] rows; the head runs
// here, in f64 — a few thousand multiply-adds per option.
//
// The Decisions API's questions map onto Crivo's as the project's oracle maps them
// (tools/reference/crivo.py): the input is the state, the prompt the instructions; boolean → noul with
// no criteria; choice → criteria {label: description}; score → the levels, each the option's
// description when it is not blank, else its label. Results come back in the API's label order
// (boolean: "true" then "false").

import { decodeTensor } from '../cpu.js';
import { erf } from '../math.js';
import { quotaError } from './laya.js';

/** Crivo's question types (model.py QUESTION_TYPES). */
export const CRIVO_QTYPE = Object.freeze({ boolean: 0, choice: 1, score: 2 });

/** The most options one Crivo question scores here: the encoder's head rows (encoder.js HEAD_ROWS). */
export const CRIVO_MAX_OPTIONS = 32;

// Python's str.isspace() set: what str.strip() removes (JavaScript's trim() differs on U+001C–U+001F,
// U+0085 and U+FEFF).
const PY_SPACE = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]);

/** Python's str.strip() (no arguments). @param {string} s */
export function pyStrip(s) {
  let a = 0;
  let b = s.length;
  while (a < b && PY_SPACE.has(s.charCodeAt(a))) a += 1;
  while (b > a && PY_SPACE.has(s.charCodeAt(b - 1))) b -= 1;
  return s.slice(a, b);
}

/** Python's str.rstrip() (no arguments). @param {string} s */
export function pyRstrip(s) {
  let b = s.length;
  while (b > 0 && PY_SPACE.has(s.charCodeAt(b - 1))) b -= 1;
  return s.slice(0, b);
}

/** A description that says something (non-whitespace). @param {string | undefined} d */
export const hasText = (d) => typeof d === 'string' && pyStrip(d) !== '';

/**
 * The level texts of a score question, as the oracles read them: each option's description when it
 * is not blank, else its label.
 * @param {{ label: string, description?: string }[]} options
 */
export const levelTexts = (options) => options.map((o) => (hasText(o.description) ? /** @type {string} */ (o.description) : o.label));

/**
 * @typedef {object} CrivoQuestion
 * @property {string} id
 * @property {'boolean' | 'choice' | 'score'} type
 * @property {number} qtype Crivo's question type
 * @property {string[]} labels result labels, in the API's order
 * @property {number[]} order the model's option index of each result label
 * @property {number[]} instructions token ids of the rendered prompt
 * @property {number[][]} options token ids of each option text, in the model's order
 */

export class CrivoCodec {
  /**
   * @param {Record<string, any>} config the checkpoint's config.json (with its "decision" block)
   * @param {{ encode(text: string, options?: object): { ids: number[] }, token_to_id(token: string): number | undefined | null }} tokenizer
   * @param {{ maxTokens: number }} limits the most tokens the engine runs; a longer request is refused
   */
  constructor(config, tokenizer, { maxTokens }) {
    const d = config?.decision;
    if (!d || typeof d.opt_token_id !== 'number') throw new TypeError('crivo: config.json has no decision.opt_token_id');
    const types = d.question_types ?? {};
    if (types.noul !== 0 || types.choice !== 1 || types.score !== 2) throw new TypeError('crivo: unexpected decision.question_types');
    const id = (/** @type {string} */ token) => {
      const v = tokenizer.token_to_id(token);
      if (v === undefined || v === null) throw new TypeError(`crivo: the tokenizer has no ${token}`);
      return v;
    };
    this.tokenizer = tokenizer;
    this.clsId = id('[CLS]');
    this.sepId = id('[SEP]');
    this.optId = id(d.opt_token ?? '[OPT]');
    if (this.optId !== d.opt_token_id) throw new TypeError(`crivo: [OPT] is ${this.optId} in the tokenizer, ${d.opt_token_id} in the config`);
    this.maxTokens = Math.min(maxTokens, Number(config.max_position_embeddings ?? maxTokens));
  }

  /** Token ids of a text, without special tokens; none for an empty text. @param {string} text */
  ids(text) {
    return text ? Array.from(this.tokenizer.encode(text, { add_special_tokens: false }).ids) : [];
  }

  /**
   * One question, done once at create().
   * @param {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: { label: string, description?: string }[] }} question
   * @returns {CrivoQuestion}
   */
  compile(question) {
    const kind = question.type;
    /** @type {string[]} */
    let texts;
    /** @type {string[]} */
    let labels;
    /** @type {number[]} */
    let order;
    if (kind === 'boolean') {
      texts = ['No.', 'Yes.'];
      labels = ['true', 'false'];
      order = [1, 0];
    } else if (kind === 'choice') {
      const given = /** @type {{ label: string, description?: string }[]} */ (question.options);
      texts = given.map((o) => {
        const desc = pyStrip(o.description ?? '');
        return desc && desc !== o.label ? `${o.label}: ${desc}` : o.label;
      });
      labels = given.map((o) => o.label);
      order = given.map((_, i) => i);
    } else {
      const given = /** @type {{ label: string, description?: string }[]} */ (question.options);
      texts = levelTexts(given).map((level, i) => `${i}: ${pyStrip(level)}`);
      labels = given.map((o) => o.label);
      order = given.map((_, i) => i);
    }
    if (texts.length > CRIVO_MAX_OPTIONS) {
      const error = new Error(`Crivo scores at most ${CRIVO_MAX_OPTIONS} options here; the question "${question.id}" has ${texts.length}.`);
      error.name = 'NotSupportedError';
      throw error;
    }
    const compiled = { id: question.id, type: kind, qtype: CRIVO_QTYPE[kind], labels, order, instructions: this.ids(pyStrip(question.prompt ?? '')), options: texts.map((t) => this.ids(t)) };
    // Even an empty input must fit: otherwise create() fails, as the request could never run.
    const length = this.#length(compiled, 0);
    if (length > this.maxTokens) throw quotaError(length, this.maxTokens);
    return compiled;
  }

  /** @param {CrivoQuestion} c @param {number} stateTokens */
  #length(c, stateTokens) {
    return 1 + c.instructions.length + 1 + stateTokens + 1 + c.options.reduce((n, o) => n + 1 + o.length, 0);
  }

  /**
   * The sequence of one question for an input already tokenized (the questions share it).
   * @param {CrivoQuestion} c
   * @param {number[]} stateIds
   * @returns {{ ids: number[], positions: number[], qtype: number }}
   */
  encode(c, stateIds) {
    const length = this.#length(c, stateIds.length);
    if (length > this.maxTokens) throw quotaError(length, this.maxTokens);
    const ids = [this.clsId, ...c.instructions, this.sepId, ...stateIds, this.sepId];
    const positions = [];
    for (const o of c.options) {
      positions.push(ids.length);
      ids.push(this.optId, ...o);
    }
    return { ids, positions, qtype: c.qtype };
  }

  /**
   * Model-order logits → probabilities in the API's label order (softmax in double precision).
   * @param {CrivoQuestion} c
   * @param {ArrayLike<number>} logits
   */
  probabilities(c, logits) {
    const native = softmax(logits);
    return Float64Array.from(c.order, (i) => native[i]);
  }
}

/** @param {ArrayLike<number>} logits */
export function softmax(logits, temperature = 1) {
  const n = logits.length;
  const p = new Float64Array(n);
  let max = -Infinity;
  for (let i = 0; i < n; i += 1) max = Math.max(max, logits[i] / temperature);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    p[i] = Math.exp(logits[i] / temperature - max);
    sum += p[i];
  }
  for (let i = 0; i < n; i += 1) p[i] /= sum;
  return p;
}

/**
 * Crivo's decision head in double precision, from the tensors the encoder does not use (`extra` of
 * loadWebGpuEncoder): type_embedding.weight [3, H], scorer.0 (LayerNorm, eps 1e-5), scorer.1 (Linear
 * H → H), scorer.3 (Linear H → 1). Returns logits(rows, qtype) for K rows of H floats.
 * @param {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} extra
 * @param {number} H
 */
export function crivoHead(extra, H) {
  const get = (/** @type {string} */ name, /** @type {number[]} */ shape) => {
    const t = extra.get(name);
    if (!t) throw new TypeError(`crivo: missing head tensor ${name}`);
    if (t.shape.length !== shape.length || t.shape.some((v, i) => v !== shape[i])) throw new TypeError(`crivo: ${name} has shape [${t.shape}], want [${shape}]`);
    return decodeTensor(t.dtype, t.bytes);
  };
  const type = get('type_embedding.weight', [3, H]);
  const lnW = get('scorer.0.weight', [H]);
  const lnB = get('scorer.0.bias', [H]);
  const w1 = get('scorer.1.weight', [H, H]);
  const b1 = get('scorer.1.bias', [H]);
  const w2 = get('scorer.3.weight', [1, H]);
  const b2 = get('scorer.3.bias', [1]);
  const g = new Float64Array(H);
  const u = new Float64Array(H);
  /**
   * @param {ArrayLike<number>} rows K × H
   * @param {number} qtype
   */
  return (rows, qtype) => {
    const K = rows.length / H;
    const out = new Float64Array(K);
    for (let k = 0; k < K; k += 1) {
      let mean = 0;
      for (let d = 0; d < H; d += 1) {
        g[d] = rows[k * H + d] + type[qtype * H + d];
        mean += g[d];
      }
      mean /= H;
      let variance = 0;
      for (let d = 0; d < H; d += 1) variance += (g[d] - mean) ** 2;
      const inv = 1 / Math.sqrt(variance / H + 1e-5);
      for (let d = 0; d < H; d += 1) g[d] = (g[d] - mean) * inv * lnW[d] + lnB[d];
      for (let i = 0; i < H; i += 1) {
        let acc = b1[i];
        for (let d = 0; d < H; d += 1) acc += w1[i * H + d] * g[d];
        u[i] = 0.5 * acc * (1 + erf(acc / Math.SQRT2));
      }
      let logit = b2[0];
      for (let d = 0; d < H; d += 1) logit += w2[d] * u[d];
      out[k] = logit;
    }
    return out;
  };
}

/**
 * A loaded Crivo model: compile() at create(), score() per decide(), unload(). The encoder is the
 * WebGPU ModernBERT encoder without a head: run(sequences) returns the final-normed [OPT] rows.
 * @param {{ codec: CrivoCodec, encoder: { run(s: { ids: number[], positions: number[], qtype: number }[]): Promise<ArrayLike<number>>, destroy?(): void, stats?: any }, head: (rows: ArrayLike<number>, qtype: number) => Float64Array, H: number }} parts
 */
export function createCrivoModel({ codec, encoder, head, H }) {
  return {
    codec,
    /** @param {Parameters<CrivoCodec['compile']>[0]} question */
    compile(question) {
      return codec.compile(question);
    },
    /**
     * @param {CrivoQuestion[]} compiled
     * @param {string} input
     * @returns {Promise<{ probabilities: Float64Array[], logits: Float64Array[] }>}
     */
    async score(compiled, input) {
      const stateIds = codec.ids(pyStrip(input ?? ''));
      const out = await encoder.run(compiled.map((c) => codec.encode(c, stateIds)));
      /** @type {Float64Array[]} */
      const logits = [];
      /** @type {Float64Array[]} */
      const probabilities = [];
      let at = 0;
      for (const c of compiled) {
        const K = c.options.length;
        const rows = typeof (/** @type {any} */ (out)).subarray === 'function' ? /** @type {Float32Array} */ (out).subarray(at * H, (at + K) * H) : Array.prototype.slice.call(out, at * H, (at + K) * H);
        const native = head(rows, c.qtype);
        at += K;
        logits.push(Float64Array.from(c.order, (i) => native[i]));
        probabilities.push(codec.probabilities(c, native));
      }
      return { probabilities, logits };
    },
    unload() {
      encoder.destroy?.();
    },
    get stats() {
      return /** @type {any} */ (encoder).stats ?? null;
    },
  };
}
