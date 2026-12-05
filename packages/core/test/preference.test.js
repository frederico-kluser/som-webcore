// One model, three preferences (RFC-0001 §2.4, ADR 0014): the multilingual Laya is the only permissive model, so
// "speed", "capability" and "auto" choose it alike; what the preference changes is how it runs within
// the device's band (C-07, C-08) — whole on the GPU, or out of core when only that fits ("capability"
// alone), or not at all ("unavailable", never a dead tab).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BAND_CHECK_TOKENS, fitOf, pickTier, residentBytes } from '../src/catalog.js';
import { configure, resetConfig } from '../src/config.js';
import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';

/** The synthetic Laya of R-01 (scripts/synthetic-model.mjs): the test model of the product's only Laya. */
async function syntheticModel() {
  const scripts = await import('../../../scripts/synthetic-model.mjs');
  const catalog = await scripts.syntheticCatalog();
  if (/** @type {any} */ (catalog).reason) throw new Error(`the synthetic Laya is missing: ${/** @type {any} */ (catalog).reason}; run python3 tools/synthetic/generate.py`);
  return catalog;
}

/** A backend with no model behind it: it only answers where the model would come from. */
const host = {
  probe: async () => true,
  isStored: async () => false,
  load: async () => {
    throw new Error('the availability tests never load');
  },
  compile: () => null,
  score: async () => [],
  unload: () => {},
};

/** The schema of the Decisions API surface tests: one boolean question. */
const schema = { questions: [{ id: 'q', type: /** @type {const} */ ('boolean'), prompt: 'Is it?' }] };

test('one model: the three preferences choose the same Laya, whole where the band holds it', async () => {
  const { models } = await syntheticModel();
  const [m] = models;
  const whole = /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, true));
  const pick = (/** @type {string} */ preference) => pickTier(models, { preference, resident: [], licenses: ['permissive'], languages: ['en'], bandBytes: whole, offGpuTable: true })?.tier;
  assert.equal(pick('speed'), m.tier);
  assert.equal(pick('capability'), m.tier);
  assert.equal(pick('auto'), m.tier);
  assert.equal(fitOf(m, whole, true, 'capability'), 'whole');
  // "auto" reuses the model already loaded at another tier only when there is one: with one model it is the same.
  assert.equal(pickTier(models, { preference: 'auto', resident: [m.tier], licenses: ['permissive'], languages: ['en'], bandBytes: whole, offGpuTable: true })?.tier, m.tier);
});

test('a band where only the out-of-core window fits: "capability" runs it, "speed" and "auto" do not', async () => {
  const { models } = await syntheticModel();
  const [m] = models;
  const whole = /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, true));
  const outOfCore = /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, true, 1));
  assert.ok(outOfCore < whole, `${outOfCore} < ${whole}: a band between the two exists`);
  const band = whole - 1; // fits out of core, not whole
  const pick = (/** @type {string} */ preference) => pickTier(models, { preference, resident: [], licenses: ['permissive'], languages: ['en'], bandBytes: band, offGpuTable: true })?.tier ?? null;
  assert.equal(pick('capability'), m.tier);
  assert.equal(pick('speed'), null);
  assert.equal(pick('auto'), null);
  // Without the OPFS there are no layers to read: no preference goes out of core.
  const withoutOpfs = (/** @type {string} */ preference) => pickTier(models, { preference, resident: [], licenses: ['permissive'], languages: ['en'], bandBytes: band, offGpuTable: false })?.tier ?? null;
  assert.equal(withoutOpfs('capability'), null);
});

test('nothing fits, not even out of core: no preference chooses it', async () => {
  const { models } = await syntheticModel();
  const [m] = models;
  const outOfCore = /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, true, 1));
  for (const preference of ['speed', 'capability', 'auto']) {
    assert.equal(pickTier(models, { preference, resident: [], licenses: ['permissive'], languages: ['en'], bandBytes: outOfCore - 1, offGpuTable: true }), null, preference);
  }
});

test('availability(): the same Laya whole for every preference, out of core for "capability" only, else "unavailable"', async () => {
  const catalog = await syntheticModel();
  const [m] = catalog.models;
  const whole = /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, true));
  const outOfCore = /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, true, 1));
  // The out-of-core window is read from the OPFS: the backend sees it through navigator.storage.
  Object.defineProperty(globalThis.navigator, 'storage', { value: { getDirectory: async () => null }, configurable: true });
  const backend = createEngineBackend({ hostFactory: async () => host });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });
  /** @param {number} memoryBudgetBytes @param {string} preference */
  const availability = async (memoryBudgetBytes, preference) => {
    resetConfig();
    configure({ catalog, memoryBudgetBytes });
    return DecisionModel.availability({ ...schema, preference: /** @type {any} */ (preference) });
  };
  // The band holds it whole: all three find the same model, not cached yet.
  for (const preference of ['speed', 'capability', 'auto']) assert.equal(await availability(whole, preference), 'downloadable', preference);
  // Only the out-of-core window fits: "capability" still has a model; the others answer "unavailable".
  assert.equal(await availability(whole - 1, 'capability'), 'downloadable');
  assert.equal(await availability(whole - 1, 'speed'), 'unavailable');
  assert.equal(await availability(whole - 1, 'auto'), 'unavailable');
  // Not even out of core fits: no preference has a model, and create() would answer NotSupportedError.
  for (const preference of ['speed', 'capability', 'auto']) assert.equal(await availability(outOfCore - 1, preference), 'unavailable', preference);
  resetConfig();
  Reflect.deleteProperty(globalThis.navigator, 'storage');
});
