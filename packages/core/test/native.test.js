import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DecisionModel, getNativeDecisionModel, LibraryDecisionModel } from '../src/index.js';

test('no native DecisionModel in Node', () => {
  assert.equal(getNativeDecisionModel(), undefined);
});

test('finds a native DecisionModel on the given scope', () => {
  class DecisionModel {}
  assert.equal(getNativeDecisionModel({ DecisionModel }), DecisionModel);
  assert.equal(getNativeDecisionModel({ DecisionModel: {} }), undefined);
  assert.equal(getNativeDecisionModel({}), undefined);
});

test("the library's own DecisionModel is exported, and is the DecisionModel where the browser has none", () => {
  assert.equal(typeof LibraryDecisionModel, 'function');
  assert.equal(typeof LibraryDecisionModel.availability, 'function');
  assert.equal(typeof LibraryDecisionModel.create, 'function');
  assert.equal(DecisionModel, LibraryDecisionModel);
});
