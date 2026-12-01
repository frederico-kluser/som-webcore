// TS-Ettin decision checkpoints (dinah.py format) over the engine's encoder: the translation from
// the Decisions API (RFC-0001, section 3.1 — the same rules as bench/spike-mobile/engines/ts-ettin.js
// and tools/reference/common.py) and the decision head, on the host, in double precision:
//
//   one question = one sequence: [CLS] prompt [SEP] input [SEP] [OPT] option_1 [OPT] option_2 ...
//   boolean -> "noul" (qtype 0): options ["The statement above is false.", prompt]; labels "true", "false"
//   choice  -> qtype 1; option text = description, or the label without one
//   score   -> qtype 2; options default to "1".."5"; option text = description or label
//   logit_k = Linear2(GELU(Linear1(LayerNorm(h[OPT_k] + type_embedding[qtype]))))   (dinah.py scorer)
//   probabilities = softmax(logits / T), T = calibration.temperature[qtype][min(max(k, 2), 9) - 2]
//
// The result decoder (label, confidence, expectedScore) is @som-web/core's, Chrome's; this module
// returns calibrated probabilities in the result's label order.

import { decodeTensor } from '../cpu.js';
import { gelu, layerNormInPlace } from '../math.js';

export const NOUL_FALSE_DEFAULT = 'The statement above is false.';
const DEFAULT_SCORE_LABELS = ['1', '2', '3', '4', '5'];
const QTYPE = { boolean: 0, choice: 1, score: 2 };
const isBlank = (/** @type {unknown} */ s) => typeof s !== 'string' || s.trim() === '';

/**
 * @typedef {object} CompiledQuestion
 * @property {string} id
 * @property {'boolean' | 'choice' | 'score'} type
 * @property {number} qtype
 * @property {string[]} labels result labels, in option order
 * @property {number[]} toModel for each label, its option index in the model's sequence
 * @property {number[]} promptIds
 * @property {number[][]} optionIds
 */

/** A quota error with the name the Decisions API uses (core turns it into a DOMException). */
export function quotaError(/** @type {number} */ needed, /** @type {number} */ limit) {
  const error = new Error(`The request needs ${needed} tokens, above the model limit of ${limit}.`);
  error.name = 'QuotaExceededError';
  return error;
}

export class TsEttinCodec {
  /**
   * @param {Record<string, any>} config the checkpoint's config.json
   * @param {{ encode(text: string, options?: object): { ids: number[] }, token_to_id(token: string): number | undefined }} tokenizer
   * @param {number} [maxTokens] the engine's limit, when lower than the model's
   */
  constructor(config, tokenizer, maxTokens) {
    const extra = config.dinah;
    if (!extra) throw new TypeError('not a TS-Ettin (dinah) checkpoint: config.json has no "dinah" section');
    this.tokenizer = tokenizer;
    this.optId = extra.opt_token_id;
    if (tokenizer.token_to_id(extra.opt_token) !== this.optId) throw new TypeError('the tokenizer does not match the model ([OPT] id)');
    this.clsId = config.cls_token_id;
    this.sepId = config.sep_token_id;
    this.maxTokens = Math.min(extra.max_length, maxTokens ?? Infinity);
    this.temperature = extra.calibration?.temperature ?? null;
  }

  /** Token ids of a text, without special tokens; blank → none (dinah.py strips the text). @param {string} text */
  ids(text) {
    const clean = typeof text === 'string' ? text.trim() : '';
    return clean ? Array.from(this.tokenizer.encode(clean, { add_special_tokens: false }).ids) : [];
  }

  /**
   * Everything that does not depend on the input, done once at create().
   * @param {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: { label: string, description?: string }[] }} question
   * @returns {CompiledQuestion}
   */
  compile(question) {
    let labels;
    let texts;
    let toModel;
    if (question.type === 'boolean') {
      labels = ['true', 'false'];
      texts = [NOUL_FALSE_DEFAULT, question.prompt];
      toModel = [1, 0];
    } else {
      const options = question.type === 'score' && !(question.options && question.options.length)
        ? DEFAULT_SCORE_LABELS.map((label) => ({ label, description: undefined }))
        : /** @type {{ label: string, description?: string }[]} */ (question.options);
      labels = options.map((o) => o.label);
      texts = options.map((o) => (isBlank(o.description) ? o.label : /** @type {string} */ (o.description)));
      toModel = labels.map((_, i) => i);
    }
    const compiled = {
      id: question.id,
      type: question.type,
      qtype: QTYPE[question.type],
      labels,
      toModel,
      promptIds: this.ids(question.prompt),
      optionIds: texts.map((t) => this.ids(t)),
    };
    // Even an empty input must fit: otherwise create() fails, as the request could never run.
    const minimum = 3 + compiled.promptIds.length + compiled.optionIds.reduce((n, o) => n + 1 + o.length, 0);
    if (minimum > this.maxTokens) throw quotaError(minimum, this.maxTokens);
    return compiled;
  }

  /**
   * The sequence of one question with one input. Nothing is truncated.
   * @param {CompiledQuestion} compiled
   * @param {number[]} inputIds
   * @returns {{ ids: number[], positions: number[] }}
   */
  encode(compiled, inputIds) {
    const ids = [this.clsId, ...compiled.promptIds, this.sepId, ...inputIds, this.sepId];
    const positions = [];
    for (const option of compiled.optionIds) {
      positions.push(ids.length);
      ids.push(this.optId, ...option);
    }
    if (ids.length > this.maxTokens) throw quotaError(ids.length, this.maxTokens);
    return { ids, positions };
  }

  /**
   * Model logits (model option order) → calibrated probabilities in the result's label order.
   * @param {CompiledQuestion} compiled
   * @param {ArrayLike<number>} logits
   * @returns {Float64Array}
   */
  probabilities(compiled, logits) {
    const k = compiled.labels.length;
    const t = this.temperature ? this.temperature[compiled.qtype][Math.min(Math.max(k, 2), 9) - 2] : 1;
    const z = compiled.toModel.map((m) => logits[m] / t);
    const max = Math.max(...z);
    const p = new Float64Array(k);
    let sum = 0;
    for (let i = 0; i < k; i += 1) {
      p[i] = Math.exp(z[i] - max);
      sum += p[i];
    }
    for (let i = 0; i < k; i += 1) p[i] /= sum;
    return p;
  }
}

export class TsEttinHead {
  /**
   * @param {Map<string, { dtype: string, shape: number[], bytes: Uint8Array }>} tensors the head's tensors (F32 or F16)
   * @param {number} H
   */
  constructor(tensors, H) {
    const get = (/** @type {string} */ name) => {
      const t = tensors.get(name);
      if (!t) throw new TypeError(`missing head weight ${name}`);
      return decodeTensor(t.dtype, t.bytes);
    };
    this.H = H;
    this.type = get('type_embedding.weight');
    this.lnW = get('scorer.0.weight');
    this.lnB = get('scorer.0.bias');
    this.w1 = get('scorer.2.weight');
    this.b1 = get('scorer.2.bias');
    this.w2 = get('scorer.4.weight');
    this.b2 = get('scorer.4.bias')[0];
    this.x = new Float64Array(H);
    this.y = new Float64Array(H);
  }

  /**
   * One logit per [OPT] row (LayerNorm eps 1e-5, as nn.LayerNorm's default in dinah.py).
   * @param {ArrayLike<number>} rows K × H final-normed hidden states
   * @param {number} offset first row
   * @param {number} K
   * @param {number} qtype
   * @returns {Float64Array}
   */
  logits(rows, offset, K, qtype) {
    const { H, x, y } = this;
    const out = new Float64Array(K);
    for (let k = 0; k < K; k += 1) {
      const base = (offset + k) * H;
      for (let d = 0; d < H; d += 1) x[d] = rows[base + d] + this.type[qtype * H + d];
      layerNormInPlace(x, this.lnW, this.lnB, 1e-5);
      for (let o = 0; o < H; o += 1) {
        let u = this.b1[o];
        const r = o * H;
        for (let d = 0; d < H; d += 1) u += this.w1[r + d] * x[d];
        y[o] = gelu(u);
      }
      let logit = this.b2;
      for (let d = 0; d < H; d += 1) logit += this.w2[d] * y[d];
      out[k] = logit;
    }
    return out;
  }
}

/**
 * A loaded TS-Ettin model: compile() at create(), score() per decide(), unload().
 * The `encoder` is the WebGPU encoder or the CPU reference (both have `run(sequences)`).
 * @param {{ codec: TsEttinCodec, head: TsEttinHead, encoder: { run(s: { ids: number[], positions: number[] }[]): Promise<ArrayLike<number>> | ArrayLike<number>, destroy?(): void } }} parts
 */
export function createTsEttinModel({ codec, head, encoder }) {
  return {
    codec,
    /** @param {Parameters<TsEttinCodec['compile']>[0]} question */
    compile(question) {
      return codec.compile(question);
    },
    /**
     * @param {CompiledQuestion[]} compiled
     * @param {string} input
     * @returns {Promise<{ probabilities: Float64Array[], logits: Float64Array[] }>}
     */
    async score(compiled, input) {
      const inputIds = codec.ids(input);
      const sequences = compiled.map((c) => codec.encode(c, inputIds));
      const rows = await encoder.run(sequences);
      const logits = [];
      const probabilities = [];
      let at = 0;
      for (let i = 0; i < compiled.length; i += 1) {
        const K = sequences[i].positions.length;
        const l = head.logits(rows, at, K, compiled[i].qtype);
        at += K;
        logits.push(l);
        probabilities.push(codec.probabilities(compiled[i], l));
      }
      return { probabilities, logits };
    },
    unload() {
      encoder.destroy?.();
    },
    /** The encoder's statistics (diagnostics: GPU bytes alive, buffers and bind groups created). */
    get stats() {
      return /** @type {any} */ (encoder).stats ?? null;
    },
  };
}
