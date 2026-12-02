// RFC-0003: a "score" question requires explicit options (2 to 11 levels), in availability() and in
// create(), with the message of Chrome 160.0.8195 ([REPORTADO]; helpers/chrome-160-8195.js). The
// result's score (Σ i·pᵢ over the 0-based positions) is tested in decode.test.js and conformance.test.js.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDecisionModelClass } from '../src/index.js';
import { fakeBackend } from './helpers/fake-backend.js';

const MESSAGE = 'Score DecisionModelQuestion requires between 2 and 11 levels.';
const levels = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ label: String(i + 1) }));
const schema = (/** @type {{ label: string }[] | undefined} */ options) => ({
  questions: [{ id: 'q', type: /** @type {const} */ ('score'), prompt: 'How urgent is the message?', ...(options === undefined ? {} : { options }) }],
});

/** @type {[string, { label: string }[] | undefined][]} */
const LEVELS = [
  ['without options', undefined],
  ['with an empty array', []],
  ['with 1 level', levels(1)],
  ['with 12 levels', levels(12)],
];

for (const [name, options] of LEVELS) {
  test(`a score question ${name} is a TypeError in availability() and create()`, async () => {
    const DecisionModel = createDecisionModelClass(fakeBackend());
    for (const method of /** @type {const} */ (['availability', 'create'])) {
      await assert.rejects(DecisionModel[method](schema(options)), (error) => {
        assert.equal(/** @type {Error} */ (error).name, 'TypeError');
        assert.equal(/** @type {Error} */ (error).message, `Failed to execute '${method}' on 'DecisionModel': ${MESSAGE}`);
        return true;
      });
    }
  });
}

test('a score question with 2 or with 11 explicit levels is accepted', async () => {
  const DecisionModel = createDecisionModelClass(fakeBackend(), { hasActivation: () => true });
  for (const n of [2, 11]) assert.equal(await DecisionModel.availability(schema(levels(n))), 'downloadable');
  const model = await DecisionModel.create(schema(levels(11)));
  const result = await model.decide('x');
  assert.deepEqual(Object.keys(result.q), ['confidence', 'id', 'label', 'probabilities', 'score']);
  assert.ok(/** @type {number} */ (result.q.score) >= 0 && /** @type {number} */ (result.q.score) <= 10, `score ${result.q.score}`);
  model.destroy();
});
