import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decodeDecision, layoutOf } from '../src/decode.js';

const q = (/** @type {any} */ over) => ({ id: 'q', prompt: 'p', type: 'choice', options: undefined, ...over });
const levels = (/** @type {string[]} */ labels) => labels.map((label) => ({ label }));

test('labels come from the question; the layout no longer carries score values', () => {
  assert.deepEqual(layoutOf(q({ type: 'boolean' })).labels, ['true', 'false']);
  const score = layoutOf(q({ type: 'score', options: levels(['1', '2', '3', '4', '5']) }));
  assert.deepEqual(score.labels, ['1', '2', '3', '4', '5']);
  assert.equal('values' in score, false);
  assert.deepEqual(layoutOf(q({ type: 'score', options: levels(['low', 'high']) })).labels, ['low', 'high']);
  assert.deepEqual(layoutOf(q({ options: levels(['a', 'b']) })).labels, ['a', 'b']);
});

test("Chrome's example result decodes to the same decision (spec §6, RFC-0003)", () => {
  const layout = layoutOf(q({ id: 'urgency', type: 'score', options: levels(['1', '2', '3', '4', '5']) }));
  const d = decodeDecision(layout, [0.2351, 0.6892, 0.0454, 0.0114, 0.0189]);
  assert.deepEqual(Object.keys(d), ['confidence', 'id', 'label', 'probabilities', 'score']);
  assert.equal(d.label, '2');
  assert.equal(d.confidence, Math.fround(0.6892));
  // Σ i·pᵢ over the 0-based positions: 0.8898, one less than the old 1-based expectedScore.
  assert.ok(Math.abs(/** @type {number} */ (d.score) - 0.8898) < 1e-3);
  assert.deepEqual(Object.keys(d.probabilities), ['1', '2', '3', '4', '5']);
});

test('score = Σ i·pᵢ over the positions: the labels are display-only', () => {
  // The labels do not define the value: "0", "5" and "10" score by position, and so do words.
  const numeric = layoutOf(q({ id: 'n', type: 'score', options: levels(['0', '5', '10']) }));
  assert.ok(Math.abs(/** @type {number} */ (decodeDecision(numeric, [0, 1, 0]).score) - 1) < 1e-6);
  const words = layoutOf(q({ id: 'w', type: 'score', options: levels(['low', 'mid', 'high']) }));
  assert.ok(Math.abs(/** @type {number} */ (decodeDecision(words, [0, 1, 0]).score) - 1) < 1e-6);
  const first = layoutOf(q({ id: 'f', type: 'score', options: levels(['a', 'b']) }));
  assert.equal(decodeDecision(first, [1, 0]).score, 0);
  // Only score questions carry it.
  const choice = layoutOf(q({ options: levels(['a', 'b']) }));
  assert.equal('score' in decodeDecision(choice, [1, 1]), false);
});

test('negative and NaN scores count as zero; the vector is normalized; ties go to the first', () => {
  const layout = layoutOf(q({ options: levels(['a', 'b', 'c']) }));
  const d = decodeDecision(layout, [-1, Number.NaN, 3]);
  assert.deepEqual(d.probabilities, { a: 0, b: 0, c: 1 });
  assert.equal(d.label, 'c');
  const tie = decodeDecision(layout, [2, 2, 1]);
  assert.equal(tie.label, 'a');
  assert.equal(tie.confidence, Math.fround(0.4));
  assert.equal('score' in tie, false);
  const zeros = decodeDecision(layout, [0, 0, 0]);
  assert.equal(zeros.confidence, Math.fround(1 / 3));
  // A uniform score question: the expected position is the middle one, (N − 1) / 2.
  const uniform = decodeDecision(layoutOf(q({ type: 'score', options: levels(['1', '2', '3']) })), [0, 0, 0]);
  assert.equal(uniform.score, Math.fround(1));
  assert.throws(() => decodeDecision(layout, [1, 2]), RangeError);
});

test('every number is a float32', () => {
  const layout = layoutOf(q({ type: 'score', options: levels(['1', '2']) }));
  const d = decodeDecision(layout, [0.1, 0.2]);
  for (const v of [d.confidence, /** @type {number} */ (d.score), ...Object.values(d.probabilities)]) assert.equal(v, Math.fround(v));
});
