// G1, functional: boolean, choice and score with the synthetic Laya of R-01, from 2 to 16 options, in
// sequences of up to 1,024 tokens, through the library's DecisionModel with WebGPU (Dawn in Node, the
// checkpoint from the local model cache). The input is built until it has at least 1,024 tokens,
// counted with the model's own tokenizer; every answer must be a well-formed distribution. An input
// beyond the model's limit is refused with a QuotaExceededError, never truncated.
// Skips without the generator's checkpoint, unless SOM_REQUIRE_MODEL=1.

import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { Tokenizer } from '@huggingface/tokenizers';
import { create, globals } from 'webgpu';

import { configure, resetConfig } from '../src/config.js';
import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';

const BASE = 'http://synthetic.test/models/';

/** The network: URLs under BASE are files of the synthetic checkpoint, as streams. @param {string} dir @returns {typeof fetch} */
const network = (dir) => async (url) => {
  const href = String(url);
  if (!href.startsWith(BASE)) return new Response('not found', { status: 404 });
  const path = join(dir, decodeURI(href.slice(BASE.length)));
  if (!existsSync(path)) return new Response('not found', { status: 404 });
  return new Response(/** @type {ReadableStream} */ (Readable.toWeb(createReadStream(path))), { status: 200 });
};

const PARAGRAPH = 'The customer wrote again about the order that arrived late, asked whether the invoice could be corrected, mentioned that the tracking page stopped updating on Monday, and said the support chat closed before anyone answered. ';

/** @param {Record<string, number>} probabilities @param {number} count */
function wellFormed(probabilities, count) {
  const values = Object.values(probabilities);
  assert.equal(values.length, count, `${count} options`);
  for (const p of values) assert.ok(Number.isFinite(p) && p >= 0 && p <= 1, `probability ${p}`);
  const sum = values.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6, `the probabilities sum to ${sum}`);
}

/** The synthetic Laya, Dawn and a DecisionModel over it, or the reason to skip. @param {import('node:test').TestContext} t */
async function setup(t) {
  const { synthetic, syntheticCatalog } = await import('../../../scripts/synthetic-model.mjs');
  const artifact = /** @type {any} */ (synthetic());
  if (artifact.reason) {
    if (process.env.SOM_REQUIRE_MODEL === '1') assert.fail(artifact.reason);
    t.skip(artifact.reason);
    return null;
  }
  Object.assign(globalThis, globals);
  const gpu = create([]);
  Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true });
  resetConfig();
  configure({ catalog: await syntheticCatalog(), idleUnloadMs: Infinity });
  const DecisionModel = createDecisionModelClass(createEngineBackend({ mode: 'page', fetcher: network(artifact.dir) }), { hasActivation: () => true });
  const tokenizer = new Tokenizer(artifact.tokenizerJson, artifact.tokenizerConfig);
  const count = (/** @type {string} */ text) => tokenizer.encode(text, { add_special_tokens: false }).ids.length;
  return { DecisionModel, count };
}

test('2 to 16 options and inputs of 1,024 tokens through DecisionModel', { timeout: 600_000 }, async (t) => {
  const setupData = await setup(t);
  if (!setupData) return;
  const { DecisionModel, count } = setupData;

  // An input of at least 1,024 tokens of the model's tokenizer.
  let input = '';
  while (count(input) < 1024) input += PARAGRAPH;
  const inputTokens = count(input);

  const sixteen = Array.from({ length: 16 }, (_, i) => ({ label: `option-${i + 1}`, description: `Reason number ${i + 1} for writing to support` }));
  const session = await DecisionModel.create({
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    questions: [
      { id: 'reason', type: 'choice', prompt: 'Which reason fits the message best?', options: sixteen },
      { id: 'two', type: 'choice', prompt: 'Is the message about delivery or billing?', options: [{ label: 'delivery' }, { label: 'billing' }] },
      { id: 'late', type: 'boolean', prompt: 'Did the order arrive late?' },
      { id: 'urgency', type: 'score', prompt: 'From 1 (low) to 5 (high), how urgent is the message?', options: Array.from({ length: 5 }, (_, i) => ({ label: String(i + 1) })) },
    ],
  });
  const t0 = performance.now();
  const result = await session.decide(input);
  const ms = performance.now() - t0;
  wellFormed(result.reason.probabilities, 16);
  wellFormed(result.two.probabilities, 2);
  wellFormed(result.late.probabilities, 2);
  wellFormed(result.urgency.probabilities, 5);
  // RFC-0003: score = Σ i·pᵢ over the 0-based levels, 0 … 4 for a five-level question.
  const score = result.urgency.score ?? Number.NaN;
  assert.ok(score >= 0 && score <= 4, `score ${score}`);
  assert.equal(result.reason.confidence, Math.max(...Object.values(/** @type {Record<string, number>} */ (result.reason.probabilities))));
  // The same input decided twice gives the same answer (no state leaks between decisions).
  const again = await session.decide(input);
  assert.deepEqual(again.reason.probabilities, result.reason.probabilities);
  session.destroy();
  t.diagnostic(`input of ${inputTokens} tokens, 4 questions (16, 2, 2 and 5 options): ${ms.toFixed(0)} ms; top reason ${result.reason.label} (${result.reason.confidence.toFixed(3)})`);
  resetConfig();
});

test('an input beyond the model limit is a QuotaExceededError, not a truncation', { timeout: 600_000 }, async (t) => {
  const setupData = await setup(t);
  if (!setupData) return;
  const { DecisionModel, count } = setupData;
  const schema = { questions: [{ id: 'late', type: /** @type {const} */ ('boolean'), prompt: 'Did the order arrive late?' }] };
  let short = '';
  while (count(short) < 64) short += PARAGRAPH;
  let long = short;
  // The synthetic model's limit is the checkpoint's 2,048 positions: twice that cannot fit any framing.
  while (count(long) < 2048 * 2) long += PARAGRAPH;
  const session = await DecisionModel.create(schema);
  const before = await session.decide(short);
  await assert.rejects(session.decide(long), { name: 'QuotaExceededError' }, 'the request does not fit');
  // Nothing was truncated and nothing leaked: the same short input answers as before.
  const after = await session.decide(short);
  assert.deepEqual(after.late.probabilities, before.late.probabilities);
  session.destroy();
  t.diagnostic(`input of ${count(long)} tokens refused; the ${count(short)}-token one still answers`);
  resetConfig();
});
