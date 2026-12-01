// The device's memory band and the choice within it (C-08, src/band.js, src/catalog.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deviceBand } from '../src/band.js';
import { BAND_CHECK_TOKENS, bandTokens, fitOf, pickTier, residentBytes } from '../src/catalog.js';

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

// The residencies of models/catalog.json (packages/engine/src/residency.js, checked on Dawn).
const model = (/** @type {string} */ tier, /** @type {number} */ rank, /** @type {any} */ memory, languages = ['en']) => /** @type {any} */ ({
  id: tier, tier, format: 'laya', languages, license: { spdx: 'Apache-2.0', category: 'permissive' }, maxTokens: 8192, rank, memory,
  files: { config: { size: 1 }, tokenizer: { size: 1 }, tokenizerConfig: { size: 1 }, weights: { size: 1, manifest: { size: 1 } } },
});
const ts = model('ts-ettin-17m/q8f16', 16869762, { weights: 7814144, table: 13700368, token: 11012, row: 272, fixed: 853888 });
const en = model('laya-en/original', 395000000, { weights: 739088640, table: 103153664, token: 56580, row: 2048, fixed: 267392 });
const ml = model('laya-multilingual/original', 321710593, { weights: 250323712, table: 393216000, token: 35588, row: 1536, fixed: 201856 }, ['mul']);
const all = [ts, ml, en];
/** @param {number | undefined} bandBytes */
const pick = (bandBytes, preference = 'capability', languages = ['en'], offGpuTable = true) =>
  pickTier(all, { preference, resident: [], licenses: ['permissive'], languages, bandBytes, offGpuTable })?.tier;

test('what each Laya holds: the multilingual one with its table off the GPU is the 269.5 MB measured in the browser', () => {
  // 512 tokens, table off: the GPU bytes the harness measured in Canary (C-03, A-04): 269,533,056.
  assert.equal(residentBytes(ml, 512, true), 269533056);
  assert.equal(residentBytes(ml, 512, false), 250323712 + 393216000 + 201856 + 512 * 35588);
  assert.equal(residentBytes(ts, 512, true), 7814144 + 13700368 + 853888 + 512 * 11012, 'a small table stays on the GPU');
  assert.equal(residentBytes({ ...ml, memory: null }, 512, true), null);
});

test('capability: the largest Laya the band holds', () => {
  assert.equal(pick(4 * GiB), 'laya-en/original', 'a computer');
  assert.equal(pick(1 * GiB), 'laya-en/original', 'Android with 4 GB');
  assert.equal(pick(400 * MiB), 'laya-multilingual/original', 'an iPhone: the English Laya does not fit');
  assert.equal(pick(400 * MiB, 'capability', ['pt']), 'laya-multilingual/original');
  assert.equal(pick(400 * MiB, 'capability', ['en'], false), 'ts-ettin-17m/q8f16', 'without the OPFS the multilingual table is on the GPU: 662 MB');
  assert.equal(pick(16 * MiB), undefined, 'nothing fits');
  assert.equal(pick(undefined), 'laya-en/original', 'no band: no filter');
});

test('speed: the smallest; the same application code, only the preference changes', () => {
  assert.equal(pick(4 * GiB, 'speed'), 'ts-ettin-17m/q8f16');
  assert.equal(pick(4 * GiB, 'speed', ['pt']), 'laya-multilingual/original', 'the smallest that covers Portuguese');
});

test('the tokens of one sequence are capped where the band leaves room', () => {
  const cap = /** @type {number} */ (bandTokens(ml, 400 * MiB, true));
  assert.ok(cap >= BAND_CHECK_TOKENS, `${cap} tokens`);
  assert.ok(/** @type {number} */ (residentBytes(ml, cap, true)) <= 400 * MiB);
  assert.ok(/** @type {number} */ (residentBytes(ml, cap + 1, true)) > 400 * MiB, 'and not one token more');
  assert.ok(/** @type {number} */ (bandTokens(en, 4 * GiB, true)) > 8192, 'a computer leaves room for the whole model limit');
  assert.equal(bandTokens(ml, undefined, true), null);
});

// Out of core (C-07): the same models with one layer's bytes and the count (models/catalog.json).
const enL = { ...en, memory: { ...en.memory, layer: 24510464, layers: 28 } };
const mlL = { ...ml, memory: { ...ml.memory, layer: 10027008, layers: 22 } };
const tsL = { ...ts, memory: { ...ts.memory, layer: 1114112, layers: 7 } };
const pickL = (/** @type {number} */ bandBytes, preference = 'capability', languages = ['en'], opfs = true) =>
  pickTier([tsL, mlL, enL], { preference, resident: [], licenses: ['permissive'], languages, bandBytes, offGpuTable: opfs })?.tier;

test('out of core: with "capability", the English Laya runs in the iPhone band one layer at a time', () => {
  assert.deepEqual(fitOf(enL, 400 * MiB, true, 'capability'), { slots: 1 });
  assert.equal(fitOf(enL, 4 * GiB, true, 'capability'), 'whole', 'whole where it fits');
  assert.equal(pickL(400 * MiB), 'laya-en/original', 'the strongest model, out of core');
  assert.equal(pickL(400 * MiB, 'auto'), 'ts-ettin-17m/q8f16', '"auto" and "speed" never go out of core');
  assert.equal(fitOf(enL, 400 * MiB, true, 'auto'), null);
  assert.equal(pickL(400 * MiB, 'capability', ['en'], false), 'ts-ettin-17m/q8f16', 'without the OPFS there is nothing to read the layers from');
  // One layer, the head, the norms and the arena: what the window holds.
  const streamed = /** @type {number} */ (residentBytes(enL, 512, true, 1));
  assert.equal(streamed, 739088640 - 27 * 24510464 + 267392 + 512 * (56580 + 2048));
  assert.ok(streamed < 400 * MiB);
  const cap = /** @type {number} */ (bandTokens(enL, 400 * MiB, true, 1));
  assert.ok(/** @type {number} */ (residentBytes(enL, cap, true, 1)) <= 400 * MiB && cap > 2000, `${cap} tokens out of core`);
});
