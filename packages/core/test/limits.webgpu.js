// G1, functional: boolean, choice and score with TS-Ettin-17M, from 2 to 16 options, in sequences of
// up to 1,024 tokens, through the library's DecisionModel with WebGPU (Dawn in Node, the real
// artifact from the local model cache). The input is built until it has at least 1,024 tokens,
// counted with the model's own tokenizer; every answer must be a well-formed distribution.
// Skips without the model, unless SOM_REQUIRE_MODEL=1.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Tokenizer } from '@huggingface/tokenizers';
import { create, globals } from 'webgpu';

import { configure, resetConfig } from '../src/config.js';
import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const CACHE = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));
const BASE = 'http://som.test/models/';
const pinned = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8')).models[0];
const DIR = `${pinned.repo}/${pinned.revision}`;
const ART = `derived/${pinned.repo}/${pinned.revision}/som`;

function runtimeCatalog() {
  const manifestPath = join(CACHE, ART, 'q8f16.manifest.json');
  if (!existsSync(manifestPath)) return null;
  const manifestBytes = readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const file = (/** @type {string} */ n) => ({ url: `${BASE}${DIR}/${n}`, size: pinned.files[n].size, sha256: pinned.files[n].sha256 });
  return {
    schemaVersion: 1,
    models: [{
      id: pinned.id, tier: `${pinned.id}/q8f16`, format: 'ts-ettin', languages: ['en'], license: { spdx: 'Apache-2.0', category: 'permissive' }, maxTokens: pinned.architecture.maxTokens, rank: 1,
      files: {
        config: file('config.json'), tokenizer: file('tokenizer.json'), tokenizerConfig: file('tokenizer_config.json'),
        weights: { url: `${BASE}${ART}/q8f16.safetensors`, size: manifest.size, sha256: manifest.sha256, manifest: { url: `${BASE}${ART}/q8f16.manifest.json`, size: manifestBytes.length, sha256: createHash('sha256').update(manifestBytes).digest('hex') } },
      },
    }],
  };
}

/** @type {typeof fetch} */
const fetcher = async (url) => {
  const path = join(CACHE, decodeURI(String(url).slice(BASE.length)));
  if (!String(url).startsWith(BASE) || !existsSync(path)) return new Response('not found', { status: 404 });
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

test('2 to 16 options and inputs of 1,024 tokens through DecisionModel', { timeout: 600_000 }, async (t) => {
  const catalog = runtimeCatalog();
  if (!catalog) {
    if (process.env.SOM_REQUIRE_MODEL === '1') assert.fail('the q8f16 artifact is missing (tools/convert/convert.py)');
    t.skip('the q8f16 artifact is missing');
    return;
  }
  Object.assign(globalThis, globals);
  const gpu = create([]);
  Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true });
  resetConfig();
  configure({ catalog, idleUnloadMs: Infinity });
  const DecisionModel = createDecisionModelClass(createEngineBackend({ mode: 'page', fetcher }), { hasActivation: () => true });

  // An input of at least 1,024 tokens of the model's tokenizer.
  const tokenizer = new Tokenizer(JSON.parse(readFileSync(join(CACHE, DIR, 'tokenizer.json'), 'utf8')), JSON.parse(readFileSync(join(CACHE, DIR, 'tokenizer_config.json'), 'utf8')));
  const count = (/** @type {string} */ text) => tokenizer.encode(text, { add_special_tokens: false }).ids.length;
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
      { id: 'urgency', type: 'score', prompt: 'From 1 (low) to 5 (high), how urgent is the message?' },
    ],
  });
  const t0 = performance.now();
  const result = await session.decide(input);
  const ms = performance.now() - t0;
  wellFormed(result.reason.probabilities, 16);
  wellFormed(result.two.probabilities, 2);
  wellFormed(result.late.probabilities, 2);
  wellFormed(result.urgency.probabilities, 5);
  const score = result.urgency.expectedScore ?? Number.NaN;
  assert.ok(score >= 1 && score <= 5, `expected score ${score}`);
  assert.equal(result.reason.confidence, Math.max(...Object.values(/** @type {Record<string, number>} */ (result.reason.probabilities))));
  // The same input decided twice gives the same answer (no state leaks between decisions).
  const again = await session.decide(input);
  assert.deepEqual(again.reason.probabilities, result.reason.probabilities);
  session.destroy();
  t.diagnostic(`input of ${inputTokens} tokens, 4 questions (16, 2, 2 and 5 options): ${ms.toFixed(0)} ms; top reason ${result.reason.label} (${result.reason.confidence.toFixed(3)})`);
  resetConfig();
});
