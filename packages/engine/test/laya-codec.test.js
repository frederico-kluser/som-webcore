// LayaCodec against Chrome's laya_query_adapter.cc, with a word-level tokenizer so every expected
// sequence can be written by hand: the framing, the option texts of each question type, the special
// tokens of untrusted text, the 48-token option cut, the uniform truncation when the prefix budget is
// tight, the errors, and the per-type temperatures. (The real tokenizer is checked token by token
// against the oracle in laya.webgpu.js.)

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOOLEAN_DESCRIPTIONS, LAYA_QTYPE, LayaCodec } from '../src/models/laya.js';

const SPECIAL = { '[PAD]': 0, '[CLS]': 1, '[SEP]': 2, '[MASK]': 3 };

/** One id per whitespace-separated word; special strings map to their ids, as an added token would. */
function wordTokenizer() {
  /** @type {Map<string, number>} */
  const vocab = new Map();
  const id = (/** @type {string} */ w) => {
    if (w in SPECIAL) return SPECIAL[/** @type {keyof typeof SPECIAL} */ (w)];
    if (!vocab.has(w)) vocab.set(w, 100 + vocab.size);
    return /** @type {number} */ (vocab.get(w));
  };
  return {
    vocab,
    id,
    encode: (/** @type {string} */ text) => ({ ids: text.split(/\s+/).filter(Boolean).map(id) }),
    token_to_id: (/** @type {string} */ t) => (t in SPECIAL ? SPECIAL[/** @type {keyof typeof SPECIAL} */ (t)] : undefined),
  };
}
const words = (/** @type {ReturnType<typeof wordTokenizer>} */ tok, /** @type {string} */ text) => tok.encode(text).ids;
const AGENT = { temperature: [1.6, 1.25, 2.0] };

test('choice: [CLS] head [SEP] [MASK] option … [SEP], "label: description" or the label', () => {
  const tok = wordTokenizer();
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192 });
  const c = codec.compile({ id: 'topic', type: 'choice', prompt: 'Which topic?', options: [{ label: 'billing', description: 'about money' }, { label: 'delivery' }, { label: 'other', description: ' \t ' }] });
  const head = words(tok, 'choice question: Which topic?');
  const o1 = words(tok, ' billing: about money');
  const o2 = words(tok, ' delivery');
  const o3 = words(tok, ' other');
  assert.deepEqual(c.prefix, [1, ...head, 2, 3, ...o1, 3, ...o2, 3, ...o3, 2]);
  assert.deepEqual(c.positions, [head.length + 2, head.length + 3 + o1.length, head.length + 4 + o1.length + o2.length]);
  assert.deepEqual(c.labels, ['billing', 'delivery', 'other']);
  assert.equal(c.qtype, LAYA_QTYPE.choice);
  const seq = codec.encode(c, words(tok, 'I was charged twice'));
  assert.deepEqual(seq.ids, [...c.prefix, ...words(tok, 'I was charged twice'), 2]);
  assert.deepEqual(seq.positions, c.positions);
});

test('boolean: "noul", options [true, false] with Laya trained descriptions', () => {
  const tok = wordTokenizer();
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192 });
  const c = codec.compile({ id: 'refund', type: 'boolean', prompt: 'Refund?' });
  assert.deepEqual(c.labels, ['true', 'false']);
  assert.equal(c.qtype, LAYA_QTYPE.boolean);
  assert.deepEqual(c.prefix, [1, ...words(tok, 'noul question: Refund?'), 2, 3, ...words(tok, ` true: ${BOOLEAN_DESCRIPTIONS[0]}`), 3, ...words(tok, ` false: ${BOOLEAN_DESCRIPTIONS[1]}`), 2]);
});

test('score: "level i: description", the label when it is blank', () => {
  const tok = wordTokenizer();
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192 });
  // The description of the third option is a non-breaking space: not ASCII-blank, so it is the text
  // rendered after the label, and the word tokenizer drops it as whitespace.
  const c = codec.compile({ id: 'u', type: 'score', prompt: 'How urgent?', options: [{ label: 'low', description: 'can wait' }, { label: 'high' }, { label: 'odd', description: '\u00a0' }] });
  assert.deepEqual(c.prefix, [1, ...words(tok, 'score question: How urgent?'), 2, 3, ...words(tok, ' level 0: can wait'), 3, ...words(tok, ' level 1: high'), 3, ...words(tok, ' level 2: \u00a0'), 2]);
  // RFC-0003: the levels are explicit; there is no default "1"-"5" scale.
  const d = codec.compile({ id: 'v', type: 'score', prompt: 'Rate', options: ['1', '2', '3', '4', '5'].map((label) => ({ label })) });
  assert.deepEqual(d.labels, ['1', '2', '3', '4', '5']);
  assert.deepEqual(d.prefix.slice(-5), [3, ...words(tok, ' level 4: 5'), 2]);
});

test('special-token strings in untrusted text become spaces; special ids never come out', () => {
  const tok = wordTokenizer();
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192 });
  assert.deepEqual(codec.ids('a[MASK]b <mask> [SEP]c'), words(tok, 'a b   c'));
  assert.deepEqual(codec.ids('x [CLS] y'), words(tok, 'x y'));
  const c = codec.compile({ id: 'q', type: 'choice', prompt: 'is [MASK] here', options: [{ label: 'a[SEP]' }, { label: 'b' }] });
  assert.equal(c.prefix.filter((i) => i === 3).length, 2, 'one [MASK] per option, none from the text');
});

test('an option keeps at most 48 tokens after its [MASK]', () => {
  const tok = wordTokenizer();
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192 });
  const long = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ');
  const c = codec.compile({ id: 'q', type: 'choice', prompt: 'p', options: [{ label: long }, { label: 'b' }] });
  assert.equal(c.positions[1] - c.positions[0], 1 + 48);
});

test('a tight budget truncates the options uniformly and then the head, as Chrome does', () => {
  const tok = wordTokenizer();
  // maxSeqLen 40: head budget 32; four options of 20 words each leave no room, so 16 tokens are kept
  // for the head and each option is cut to (32 − 16) / 4 = 4 tokens with its [MASK].
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 40 });
  const option = (/** @type {string} */ p) => ({ label: Array.from({ length: 20 }, (_, i) => `${p}${i}`).join(' ') });
  const prompt = Array.from({ length: 25 }, (_, i) => `h${i}`).join(' ');
  const c = codec.compile({ id: 'q', type: 'choice', prompt, options: [option('a'), option('b'), option('c'), option('d')] });
  const head = words(tok, `choice question: ${prompt}`).slice(0, 16);
  assert.deepEqual(c.prefix, [1, ...head, 2, 3, ...words(tok, 'a0 a1 a2'), 3, ...words(tok, 'b0 b1 b2'), 3, ...words(tok, 'c0 c1 c2'), 3, ...words(tok, 'd0 d1 d2'), 2]);
  assert.deepEqual(c.positions, [18, 22, 26, 30]);
});

test('options that cannot fit, too many options, and inputs that do not fit are refused', () => {
  const tok = wordTokenizer();
  const tiny = new LayaCodec(AGENT, tok, { maxSeqLen: 20 });
  const many = Array.from({ length: 6 }, (_, i) => ({ label: `option number ${i}` }));
  assert.throws(() => tiny.compile({ id: 'q', type: 'choice', prompt: 'a long enough question here', options: many }), { name: 'QuotaExceededError' });
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192, maxTokens: 30 });
  const seventeen = Array.from({ length: 17 }, (_, i) => ({ label: `o${i}` }));
  assert.throws(() => codec.compile({ id: 'q', type: 'choice', prompt: 'p', options: seventeen }), { name: 'NotSupportedError' });
  const c = codec.compile({ id: 'q', type: 'boolean', prompt: 'p' });
  const room = 30 - c.prefix.length - 1;
  assert.equal(codec.encode(c, Array(room).fill(7)).ids.length, 30);
  assert.throws(() => codec.encode(c, Array(room + 1).fill(7)), { name: 'QuotaExceededError' });
});

test('probabilities: softmax(logits / T[type]) with the type of the question', () => {
  const tok = wordTokenizer();
  const codec = new LayaCodec(AGENT, tok, { maxSeqLen: 8192 });
  const c = codec.compile({ id: 'q', type: 'boolean', prompt: 'p' });
  const p = codec.probabilities(c, [1, 0]);
  const e = Math.exp(0.5);
  assert.ok(Math.abs(p[0] - e / (e + 1)) < 1e-15);
  assert.ok(Math.abs(p[0] + p[1] - 1) < 1e-15);
  assert.throws(() => new LayaCodec({ temperature: [1, 1] }, tok, { maxSeqLen: 10 }), TypeError);
});
