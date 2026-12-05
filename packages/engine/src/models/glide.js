// GLiDE (fastino/GLiDE-0.4B, 0.8B and 2B; Fastino Community License): one prompt per question, read
// by a 255-way decision readout at the final "(" of "Answer: (" — nothing is generated. Rebuilt from the
// checkpoints' glide/prompt.py, glide/model.py and glide/encoder.py at the pinned revisions (read,
// never run). Every size shares the prompt (prompt_format "quick-empty-think-medium-v1"):
//
//     <|im_start|>user
//     Context:
//     <state>
//
//     Question: <instructions>
//
//     Options:
//     (A) key: description
//     (B) …
//
//     Think it through briefly, then answer with the option letter only.<|im_end|>
//     <|im_start|>assistant
//     <think>
//
//     </think>
//
//     Answer: (
//
// The wrapper around the body is the chat template's rendering (enable_thinking, reasoning_effort
// "medium") plus the empty thought and the answer cue; it is the same for the three sizes (their
// templates hash alike) and is checked against the oracle's fixtures.
//   - 0.4B ("backbone": "encoder"): a ModernBERT (Ettin) encoder; the text is tokenized by the Ettin
//     tokenizer as [CLS] + ids + [SEP] (the chat markers are plain text there), a prompt longer than
//     max_len keeps its first trunc_head tokens and its last ones, and the readout reads the
//     final-normed state of the token before [SEP].
//   - 0.8B and 2B: a Qwen3.5 hybrid decoder (webgpu/decoder.js) with bidirectional full attention; the
//     Qwen tokenizer reads the chat markers as special tokens, and the readout reads the last token.
// Options: noul → ("true", "Yes"), ("false", "No"); choice → (key, description, or the key when the
// description is empty); score → ("<i>", level text). Probabilities: softmax(logits[:n] / temperature).
//
// The Decisions API's questions map onto GLiDE's as the project's oracle maps them
// (tools/reference/glide.py): input → state, prompt → instructions, boolean → noul, choice →
// criteria {label: description}, score → the levels, each the option's description when it is not
// blank, else its label.

import { decodeTensor } from '../cpu.js';
import { readSafetensors } from '../safetensors.js';
import { levelTexts, pyRstrip, softmax } from './crivo.js';
import { quotaError } from './laya.js';

/** The prompt formats this version builds, with the chat-template wrapper around the body. */
export const GLIDE_PROMPT_FORMATS = Object.freeze({
  'quick-empty-think-medium-v1': Object.freeze({
    pre: '<|im_start|>user\n',
    post: '<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\nAnswer: (',
  }),
});

const BODY_TAIL = '\n\nThink it through briefly, then answer with the option letter only.';

/** The most options one question has (the readout's width). */
export const GLIDE_MAX_OPTIONS = 255;

/**
 * @typedef {object} GlideQuestion
 * @property {string} id
 * @property {'boolean' | 'choice' | 'score'} type
 * @property {string[]} labels result labels, in the API's order (the model's order too)
 * @property {string} instructions
 * @property {string} lines the option lines, "(A) …\n(B) …"
 */

export class GlideCodec {
  /**
   * @param {Record<string, any>} decisionConfig the checkpoint's decision_config.json
   * @param {{ encode(text: string, options?: object): { ids: number[] }, token_to_id(token: string): number | undefined | null }} tokenizer
   *   the tokenizer that reads the prompt: Ettin's for the encoder, Qwen's for the decoders
   * @param {{ maxTokens: number }} limits the most tokens the engine runs; a longer prompt is refused
   */
  constructor(decisionConfig, tokenizer, { maxTokens }) {
    const format = GLIDE_PROMPT_FORMATS[/** @type {keyof typeof GLIDE_PROMPT_FORMATS} */ (decisionConfig?.prompt_format)];
    if (!format) throw new TypeError(`glide: prompt format ${decisionConfig?.prompt_format} is not supported (this version builds ${Object.keys(GLIDE_PROMPT_FORMATS).join(', ')})`);
    if ((decisionConfig.prompt_layout ?? 'std') !== 'std') throw new TypeError(`glide: prompt layout ${decisionConfig.prompt_layout} is not supported`);
    if ((decisionConfig.pooling ?? 'last') !== 'last') throw new TypeError(`glide: pooling ${decisionConfig.pooling} is not supported`);
    const codes = decisionConfig.codes;
    if (!Array.isArray(codes) || codes.length !== GLIDE_MAX_OPTIONS) throw new TypeError(`glide: decision_config.json must list ${GLIDE_MAX_OPTIONS} codes`);
    this.codes = codes.map(String);
    this.format = format;
    this.temperature = Number(decisionConfig.temperature ?? 1);
    if (!(this.temperature > 0)) throw new TypeError('glide: the temperature must be positive');
    this.encoder = decisionConfig.backbone === 'encoder';
    this.tokenizer = tokenizer;
    /** [CLS] and [SEP] of the encoder's tokenizer, and the prompt limit and head kept on truncation. */
    this.clsId = 0;
    this.sepId = 0;
    this.maxLen = 0;
    this.truncHead = 0;
    if (this.encoder) {
      const id = (/** @type {string} */ token) => {
        const v = tokenizer.token_to_id(token);
        if (v === undefined || v === null) throw new TypeError(`glide: the encoder tokenizer has no ${token}`);
        return v;
      };
      this.clsId = id('[CLS]');
      this.sepId = id('[SEP]');
      this.maxLen = Number(decisionConfig.max_len ?? 7999);
      this.truncHead = Number(decisionConfig.trunc_head ?? 1024);
    } else {
      // glide/model.py refuses a prompt with len(ids) + 8 > max_len (40,000 by default).
      this.maxLen = 40000;
    }
    this.maxTokens = Math.min(maxTokens, this.maxLen);
  }

  /**
   * One question, done once at create(): the options in the model's order and their prompt lines.
   * @param {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: { label: string, description?: string }[] }} question
   * @returns {GlideQuestion}
   */
  compile(question) {
    const kind = question.type;
    /** @type {[string, string][]} */
    let options;
    if (kind === 'boolean') options = [['true', 'Yes'], ['false', 'No']];
    else if (kind === 'choice') options = /** @type {{ label: string, description?: string }[]} */ (question.options).map((o) => [o.label, o.description ? o.description : o.label]);
    else options = levelTexts(/** @type {{ label: string, description?: string }[]} */ (question.options)).map((level, i) => [String(i), level]);
    if (options.length > GLIDE_MAX_OPTIONS) {
      const error = new Error(`GLiDE scores at most ${GLIDE_MAX_OPTIONS} options; the question "${question.id}" has ${options.length}.`);
      error.name = 'NotSupportedError';
      throw error;
    }
    const lines = options.map(([k, d], i) => (d === k ? `(${this.codes[i]}) ${k}` : `(${this.codes[i]}) ${k}: ${d}`)).join('\n');
    const labels = kind === 'boolean' ? ['true', 'false'] : /** @type {{ label: string }[]} */ (question.options).map((o) => o.label);
    const compiled = { id: question.id, type: kind, labels, instructions: String(question.prompt ?? ''), lines };
    // Even an empty input must fit: otherwise create() fails, as the request could never run.
    this.encode(compiled, '');
    return compiled;
  }

  /**
   * The full prompt of one question (glide/prompt.py Prompter.text).
   * @param {GlideQuestion} c
   * @param {string} state
   */
  text(c, state) {
    const body = pyRstrip(`Context:\n${state}\n\nQuestion: ${c.instructions}\n\nOptions:\n${c.lines}`) + BODY_TAIL;
    return this.format.pre + body + this.format.post;
  }

  /**
   * The token sequence of one question and the position the readout reads.
   * @param {GlideQuestion} c
   * @param {string} state
   * @returns {{ ids: number[], positions: number[], qtype: number }}
   */
  encode(c, state) {
    let ids = Array.from(this.tokenizer.encode(this.text(c, state), { add_special_tokens: false }).ids);
    if (this.encoder) {
      // glide/encoder.py EncoderTokenizer._wrap: keep the head and the tail of a prompt that is too long.
      const n = this.maxLen - 2;
      if (ids.length > n) ids = [...ids.slice(0, this.truncHead), ...ids.slice(ids.length - (n - this.truncHead))];
      ids = [this.clsId, ...ids, this.sepId];
      if (ids.length > this.maxTokens) throw quotaError(ids.length, this.maxTokens);
      return { ids, positions: [ids.length - 2], qtype: 0 };
    }
    if (ids.length + 8 > this.maxLen) throw quotaError(ids.length + 8, this.maxLen);
    if (ids.length > this.maxTokens) throw quotaError(ids.length, this.maxTokens);
    return { ids, positions: [ids.length - 1], qtype: 0 };
  }

  /** softmax(logits[:n] / temperature), in the label order. @param {GlideQuestion} c @param {ArrayLike<number>} logits */
  probabilities(c, logits) {
    return softmax(Array.prototype.slice.call(logits, 0, c.labels.length), this.temperature);
  }
}

/**
 * The 255-way readout in double precision: readout.safetensors {"weight": [255, H]}.
 * @param {Uint8Array} bytes the file
 * @param {number} H
 * @returns {Promise<(row: ArrayLike<number>, n: number) => Float64Array>}
 */
export async function glideReadout(bytes, H) {
  /** @type {{ dtype: string, shape: number[], bytes: Uint8Array } | null} */
  let weight = null;
  await readSafetensors((async function* () { yield bytes; })(), {
    header(h) {
      const t = h.byName.get('weight');
      if (!t || t.shape.length !== 2 || t.shape[0] !== GLIDE_MAX_OPTIONS || t.shape[1] !== H) throw new TypeError(`glide: readout.safetensors needs weight [${GLIDE_MAX_OPTIONS}, ${H}]`);
      weight = { dtype: t.dtype, shape: t.shape, bytes: new Uint8Array(t.bytes) };
    },
    data(t, chunk, within) {
      if (t.name === 'weight') /** @type {any} */ (weight).bytes.set(chunk, within);
    },
  });
  const w = decodeTensor(/** @type {any} */ (weight).dtype, /** @type {any} */ (weight).bytes);
  return (row, n) => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      let acc = 0;
      for (let d = 0; d < H; d += 1) acc += w[i * H + d] * row[d];
      out[i] = acc;
    }
    return out;
  };
}

/**
 * A loaded GLiDE model: compile() at create(), score() per decide(), unload(). The `network` is the
 * WebGPU encoder without a head (0.4B) or the WebGPU decoder (0.8B, 2B): run(sequences) returns the
 * final-normed row each sequence's readout reads (H floats per sequence).
 * @param {{ codec: GlideCodec, network: { run(s: { ids: number[], positions: number[], qtype: number }[]): Promise<ArrayLike<number>>, destroy?(): void, stats?: any }, readout: (row: ArrayLike<number>, n: number) => Float64Array, H: number }} parts
 */
export function createGlideModel({ codec, network, readout, H }) {
  return {
    codec,
    /** @param {Parameters<GlideCodec['compile']>[0]} question */
    compile(question) {
      return codec.compile(question);
    },
    /**
     * @param {GlideQuestion[]} compiled
     * @param {string} input
     * @returns {Promise<{ probabilities: Float64Array[], logits: Float64Array[] }>}
     */
    async score(compiled, input) {
      const state = typeof input === 'string' ? input : JSON.stringify(input);
      const out = await network.run(compiled.map((c) => codec.encode(c, state)));
      /** @type {Float64Array[]} */
      const logits = [];
      /** @type {Float64Array[]} */
      const probabilities = [];
      compiled.forEach((c, k) => {
        const row = typeof (/** @type {any} */ (out)).subarray === 'function' ? /** @type {Float32Array} */ (out).subarray(k * H, (k + 1) * H) : Array.prototype.slice.call(out, k * H, (k + 1) * H);
        const l = readout(row, c.labels.length);
        logits.push(l);
        probabilities.push(codec.probabilities(c, l));
      });
      return { probabilities, logits };
    },
    unload() {
      network.destroy?.();
    },
    get stats() {
      return /** @type {any} */ (network).stats ?? null;
    },
  };
}
