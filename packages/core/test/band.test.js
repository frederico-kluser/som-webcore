// The device's memory band and the choice within it (C-08, src/band.js, src/catalog.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deviceBand } from '../src/band.js';
import { BAND_CHECK_TOKENS, OFF_GPU_TABLE_BYTES, bandTokens, fitOf, pickTier, residentBytes } from '../src/catalog.js';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

test('the band, decided without allocating', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.7.2 Mobile/15E148 Safari/604.1';
  assert.deepEqual(deviceBand({ userAgent: iphone }), { bytes: 400 * MiB, rule: 'ios' });
  // An iPad asks for the desktop site: a Mac with a touch screen.
  assert.equal(deviceBand({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', maxTouchPoints: 5 }).rule, 'ios');
  assert.deepEqual(deviceBand({ userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/160', deviceMemory: 4 }), { bytes: 1 * GiB, rule: 'android-device-memory' });
  assert.deepEqual(deviceBand({ userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/160' }), { bytes: 512 * MiB, rule: 'android' });
  assert.deepEqual(deviceBand({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/160', deviceMemory: 8 }), { bytes: 4 * GiB, rule: 'desktop-device-memory' });
  assert.deepEqual(deviceBand({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:160.0) Gecko/20100101 Firefox/160.0' }), { bytes: 1.5 * GiB, rule: 'desktop' });
  assert.equal(deviceBand({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 0 }).rule, 'desktop');
});

/**
 * The synthetic Laya of R-01 (scripts/synthetic-model.mjs): its residency is the fixture the band
 * checks use, so the numbers below stay the engine's own plan (packages/engine/src/residency.js).
 * @returns {Promise<import('../src/catalog.js').CatalogModel>}
 */
async function loadSynthetic() {
  const { syntheticCatalog } = await import('../../../scripts/synthetic-model.mjs');
  const catalog = await syntheticCatalog();
  if (/** @type {any} */ (catalog).reason) throw new Error(`the synthetic Laya is missing: ${/** @type {any} */ (catalog).reason}; run python3 tools/synthetic/generate.py`);
  return /** @type {import('../src/catalog.js').CatalogModel} */ (catalog.models[0]);
}
/** @type {Promise<import('../src/catalog.js').CatalogModel> | null} */
let syntheticEntry = null;
const synthetic = () => (syntheticEntry ??= loadSynthetic());

/** A catalog entry: the shape of src/catalog.js's CatalogModel, with the memory the band checks. */
const model = (/** @type {string} */ tier, /** @type {number} */ rank, /** @type {any} */ memory, languages = ['en']) => /** @type {any} */ ({
  id: tier.split('/')[0], tier, format: 'laya', languages, license: { spdx: 'Apache-2.0', category: 'permissive' }, maxTokens: 8192, rank, memory,
  files: { config: { size: 1 }, agentConfig: { size: 1 }, tokenizer: { size: 1 }, tokenizerConfig: { size: 1 }, weights: { size: 1, manifest: { size: 1 } } },
});

// The product's one model is the multilingual Laya (ADR 0014): the fixtures are the synthetic Laya,
// of the same architecture, and two larger invented Layas so the band has something to choose.
// The invented ones reuse the residencies the catalog had for the multilingual and English Laya
// (engine residency()).
async function fixtures() {
  const checkpoint = await synthetic();
  const small = model(checkpoint.tier, 1, checkpoint.memory, checkpoint.languages);
  const ml = model('laya-multilingual/original', 2, { weights: 250323712, table: 393216000, token: 35588, row: 1536, fixed: 201856 }, ['mul']);
  const en = model('laya-en/original', 3, { weights: 739088640, table: 103153664, token: 56580, row: 2048, fixed: 267392 });
  return { small, ml, en, all: [small, ml, en] };
}

/** @param {import('../src/catalog.js').CatalogModel[]} models @param {number | undefined} bandBytes */
const pickFrom = (models, bandBytes, preference = 'capability', languages = ['en'], offGpuTable = true) =>
  pickTier(models, { preference, resident: [], licenses: ['permissive'], languages, bandBytes, offGpuTable })?.tier;

test('what each Laya holds: the synthetic one, and the multilingual Laya without its table on the GPU', async () => {
  const { small, ml } = await fixtures();
  const m = /** @type {any} */ (small.memory);
  assert.ok(m.table < OFF_GPU_TABLE_BYTES, `${m.table} B of table: it stays on the GPU`);
  // A small table stays on the GPU, the OPFS or not.
  assert.equal(residentBytes(small, 512, true), m.weights + m.table + m.fixed + 512 * m.token);
  assert.equal(residentBytes(small, 512, false), m.weights + m.table + m.fixed + 512 * m.token);
  // 512 tokens, table off: the GPU bytes the harness measured in Canary (C-03, A-04): 269,533,056.
  assert.equal(residentBytes(ml, 512, true), 269533056);
  assert.equal(residentBytes(ml, 512, false), 250323712 + 393216000 + 201856 + 512 * 35588);
  assert.equal(residentBytes({ ...ml, memory: null }, 512, true), null);
});

test('capability: the largest Laya the band holds', async () => {
  const { all } = await fixtures();
  assert.equal(pickFrom(all, 4 * GiB), 'laya-en/original', 'a computer');
  assert.equal(pickFrom(all, 1 * GiB), 'laya-en/original', 'Android with 4 GB');
  assert.equal(pickFrom(all, 400 * MiB), 'laya-multilingual/original', 'an iPhone: the English Laya does not fit');
  assert.equal(pickFrom(all, 400 * MiB, 'capability', ['pt']), 'laya-multilingual/original');
  assert.equal(pickFrom(all, 400 * MiB, 'capability', ['en'], false), 'laya-synthetic/f16', 'without the OPFS the multilingual table is on the GPU: 662 MB');
  assert.equal(pickFrom(all, 1 * MiB), undefined, 'nothing fits');
  assert.equal(pickFrom(all, undefined), 'laya-en/original', 'no band: no filter');
});

test('speed: the smallest; the same application code, only the preference changes', async () => {
  const { all } = await fixtures();
  assert.equal(pickFrom(all, 4 * GiB, 'speed'), 'laya-synthetic/f16');
  assert.equal(pickFrom(all, 4 * GiB, 'speed', ['pt']), 'laya-synthetic/f16', 'the smallest that covers Portuguese');
});

test('the tokens of one sequence are capped where the band leaves room', async () => {
  const { ml, en } = await fixtures();
  const cap = /** @type {number} */ (bandTokens(ml, 400 * MiB, true));
  assert.ok(cap >= BAND_CHECK_TOKENS, `${cap} tokens`);
  assert.ok(/** @type {number} */ (residentBytes(ml, cap, true)) <= 400 * MiB);
  assert.ok(/** @type {number} */ (residentBytes(ml, cap + 1, true)) > 400 * MiB, 'and not one token more');
  assert.ok(/** @type {number} */ (bandTokens(en, 4 * GiB, true)) > 8192, 'a computer leaves room for the whole model limit');
  assert.equal(bandTokens(ml, undefined, true), null);
});

// Out of core (C-07): the same models with one layer's bytes and the count (the synthetic Laya's own
// residency, and the invented ones' from models/catalog.json).
async function layerFixtures() {
  const { small, ml, en } = await fixtures();
  const enL = { ...en, memory: { ...en.memory, layer: 24510464, layers: 28 } };
  const mlL = { ...ml, memory: { ...ml.memory, layer: 10027008, layers: 22 } };
  return { small, mlL, enL, all: [small, mlL, enL] };
}
/** @param {import('../src/catalog.js').CatalogModel[]} models @param {number} bandBytes */
const pickLayered = (models, bandBytes, preference = 'capability', languages = ['en'], opfs = true) =>
  pickTier(models, { preference, resident: [], licenses: ['permissive'], languages, bandBytes, offGpuTable: opfs })?.tier;

test('out of core: with "capability", the English Laya runs in the iPhone band one layer at a time', async () => {
  const { small, enL, all } = await layerFixtures();
  assert.deepEqual(fitOf(enL, 400 * MiB, true, 'capability'), { slots: 1 });
  assert.equal(fitOf(enL, 4 * GiB, true, 'capability'), 'whole', 'whole where it fits');
  assert.equal(pickLayered(all, 400 * MiB), 'laya-en/original', 'the strongest model, out of core');
  assert.equal(pickLayered(all, 400 * MiB, 'auto'), small.tier, '"auto" and "speed" never go out of core');
  assert.equal(fitOf(enL, 400 * MiB, true, 'auto'), null);
  assert.equal(pickLayered(all, 400 * MiB, 'capability', ['en'], false), small.tier, 'without the OPFS there is nothing to read the layers from');
  // One layer, the head, the norms and the arena: what the window holds.
  const streamed = /** @type {number} */ (residentBytes(enL, 512, true, 1));
  assert.equal(streamed, 739088640 - 27 * 24510464 + 267392 + 512 * (56580 + 2048));
  assert.ok(streamed < 400 * MiB);
  const cap = /** @type {number} */ (bandTokens(enL, 400 * MiB, true, 1));
  assert.ok(/** @type {number} */ (residentBytes(enL, cap, true, 1)) <= 400 * MiB && cap > 2000, `${cap} tokens out of core`);
});
