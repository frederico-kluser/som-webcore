// The model picker's pure logic (src/models.js): the model list of the session, the model of the page
// address, the licence policy the library is configured with, the GPU memory each model needs on this
// device (the library's own residentBytes/fitOf), the "Run anyway" budget, the language coverage and
// the record of the tiers the library left out.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { residentBytes } from '../../../packages/core/src/catalog.js';
import {
  BAND_CHECK_TOKENS,
  coversLanguages,
  defaultModelId,
  DEMOTED_KEY,
  demotedTiers,
  describeModel,
  deviceBand,
  documentLanguages,
  ENGLISH_TWIN,
  errorAdvice,
  fitsBand,
  forgetDemotion,
  hasOpfs,
  howItDecides,
  languageList,
  languagesLabel,
  licenseInfo,
  licensesFor,
  memoryNeed,
  modelFromSearch,
  nameOf,
  needsOpfs,
  runAnywayBudget,
  servedModels,
  skippedModels,
  statementHint,
  urlWithModel,
} from '../src/models.js';
import { presetList } from '../src/schema.js';

const MiB = 1024 * 1024;
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };

/** The six models of the runtime catalog, with the GPU numbers of models/catalog.json (C-08). */
const LAYA = {
  id: 'laya-multilingual', tier: 'laya-multilingual/original', format: 'laya', name: 'Laya (multilingual)', languages: ['mul'],
  license: { spdx: 'Apache-2.0', category: 'permissive' }, bytes: 678212936,
  attribution: 'Multilingual Laya, by convaiinnovations (Apache-2.0)',
  memory: { weights: 250323712, table: 393216000, token: 35588, row: 1536, fixed: 201856, layer: 10027008, layers: 22 },
};
const CRIVO = {
  id: 'crivo-17m', tier: 'crivo-17m/original', format: 'crivo', name: 'Crivo 17M', languages: ['en'],
  license: { spdx: 'CC-BY-NC-4.0', category: 'non-commercial' }, bytes: 71053832,
  memory: { weights: 15612928, table: 51577856, token: 11012, row: 1024, fixed: 853888 },
};
const GLIDE_04 = {
  id: 'glide-0.4b', tier: 'glide-0.4b/original', format: 'glide-encoder', name: 'GLiDE 0.4B', languages: ['en'],
  license: { spdx: 'LicenseRef-Fastino-Community', category: 'custom' }, bytes: 792276914,
  attribution: 'Built with Fastino GLiDE. GLiDE 0.4B, by Fastino Inc.',
  memory: { weights: 686526464, table: 103153664, token: 56324, row: 2048, fixed: 3409792 },
};
const GLIDE_2 = {
  id: 'glide-2b', tier: 'glide-2b/original', format: 'glide-decoder', name: 'GLiDE 2B', languages: ['en'],
  license: { spdx: 'LicenseRef-Fastino-Community', category: 'custom' }, bytes: 3784797692,
  attribution: 'Built with Fastino GLiDE. GLiDE 2B, by Fastino Inc.',
  memory: { weights: 2747635712, table: 0, token: 115072, row: 0, fixed: 1048832 },
};

test('the model list comes from the session, in the server order, with the skipped ones apart', () => {
  const session = { model: { models: [LAYA, CRIVO, null, { name: 'no id' }], skipped: [{ id: 'glide-2b', command: 'python3 tools/fetch_model.py glide-2b' }, 7] } };
  assert.deepEqual(servedModels(session).map((m) => m.id), ['laya-multilingual', 'crivo-17m']);
  assert.deepEqual(skippedModels(session).map((m) => m.id), ['glide-2b']);
  assert.deepEqual(servedModels(null), []);
  assert.deepEqual(skippedModels({ model: {} }), []);
  assert.equal(nameOf(LAYA), 'Laya (multilingual)');
  assert.equal(nameOf({ id: 'laya-synthetic', label: 'Laya synthetic test model' }), 'Laya synthetic test model');
  assert.equal(nameOf({ id: 'bare' }), 'bare');
  assert.equal(nameOf(null), 'the model');
});

test('the default model is the server one, else the first permissive one, else the first', () => {
  assert.equal(defaultModelId([CRIVO, LAYA], 'crivo-17m'), 'crivo-17m');
  assert.equal(defaultModelId([CRIVO, LAYA], 'gone'), 'laya-multilingual');
  assert.equal(defaultModelId([CRIVO, GLIDE_2]), 'crivo-17m');
  assert.equal(defaultModelId([]), null);
});

test('the page address chooses the model (?model=), and an unknown or missing one falls back with a notice', () => {
  const models = [LAYA, CRIVO, GLIDE_04];
  const skipped = [{ id: 'glide-2b', command: 'python3 tools/fetch_model.py glide-2b' }];
  assert.deepEqual(modelFromSearch('', models, skipped, 'laya-multilingual'), { id: 'laya-multilingual', requested: null, notice: null });
  assert.deepEqual(modelFromSearch('?model=glide-0.4b&autotest=x', models, skipped, 'laya-multilingual'), { id: 'glide-0.4b', requested: 'glide-0.4b', notice: null });
  const missing = modelFromSearch('?model=glide-2b', models, skipped, 'laya-multilingual');
  assert.equal(missing.id, 'laya-multilingual');
  assert.match(String(missing.notice), /not in this computer's model cache \(run python3 tools\/fetch_model\.py glide-2b and restart the demo\)\. Showing Laya \(multilingual\) instead\./);
  const unknown = modelFromSearch('?model=gpt', models, skipped, 'laya-multilingual');
  assert.equal(unknown.id, 'laya-multilingual');
  assert.match(String(unknown.notice), /does not serve \(gpt\)/);
});

test('the chosen model goes in ?model= and keeps the other parameters and the share hash', () => {
  assert.equal(urlWithModel('http://localhost:5173/', 'glide-0.8b'), '/?model=glide-0.8b');
  assert.equal(urlWithModel('http://localhost:5173/?autotest=run&model=crivo-17m#s=%7B%7D', 'glide-0.8b'), '/?autotest=run&model=glide-0.8b#s=%7B%7D');
});

test('the licence policy admits exactly the category of the chosen model (ADR 0019)', () => {
  assert.deepEqual(licensesFor(LAYA), ['permissive']);
  assert.deepEqual(licensesFor(CRIVO), ['permissive', 'non-commercial']);
  assert.deepEqual(licensesFor(GLIDE_2), ['permissive', 'custom']);
  assert.deepEqual(licensesFor(/** @type {any} */ ({ license: { category: 'weird' } })), ['permissive']);
});

test('each licence carries the line a user must know', () => {
  assert.deepEqual(licenseInfo(LAYA), { name: 'Apache-2.0', category: 'permissive', note: 'Commercial use allowed', tone: 'neutral' });
  assert.deepEqual(licenseInfo(CRIVO), { name: 'CC BY-NC 4.0', category: 'non-commercial', note: 'Non-commercial use only', tone: 'caution' });
  const glide = licenseInfo(GLIDE_04);
  assert.equal(glide.name, 'Fastino Community License');
  assert.match(glide.note, /Built with Fastino GLiDE/);
  assert.match(glide.note, /US\$10M/);
  assert.match(licenseInfo(/** @type {any} */ ({ id: 'x', license: { spdx: 'LicenseRef-Test', category: 'custom' } })).note, /read the model card/);
});

test('the languages: what a document expects, what a model reads, in words', () => {
  assert.deepEqual(documentLanguages([{ type: 'text', languages: ['pt-BR', 'pt'] }, { type: 'text', languages: ['EN'] }]), ['pt', 'en']);
  assert.deepEqual(documentLanguages([{ type: 'text' }]), []);
  assert.deepEqual(documentLanguages(/** @type {any} */ (null)), []);
  assert.equal(languagesLabel(LAYA), 'Multilingual');
  assert.equal(languagesLabel(CRIVO), 'English only');
  assert.equal(languagesLabel(/** @type {any} */ ({ languages: ['en', 'pt'] })), 'English, Portuguese');
  assert.equal(languageList(['pt']), 'Portuguese');
  assert.equal(languageList(['pt', 'es', 'en']), 'Portuguese, Spanish and English');
  assert.equal(coversLanguages(LAYA, ['pt']), true, 'mul covers any language');
  assert.equal(coversLanguages(CRIVO, ['pt']), false);
  assert.equal(coversLanguages(CRIVO, ['en']), true);
  assert.equal(coversLanguages(CRIVO, []), true);
  // Every pt-BR example has an English twin, so an English-only model is one click away.
  const ids = new Set(presetList().map((preset) => preset.id));
  for (const [pt, en] of Object.entries(ENGLISH_TWIN)) assert.ok(ids.has(pt) && ids.has(en), `${pt} → ${en}`);
});

test('the GPU memory each model needs is the library rule at a typical decision', () => {
  assert.equal(BAND_CHECK_TOKENS, 512);
  // Laya: with the OPFS its 393 MB embedding table stays off the GPU (C-03); without, it is resident.
  assert.equal(memoryNeed(LAYA, true), 269533056);
  assert.equal(memoryNeed(LAYA, false), 661962624);
  assert.equal(memoryNeed(LAYA, true), residentBytes(/** @type {any} */ (LAYA), 512, true));
  // Crivo 17M: a table under 64 MiB stays on the GPU either way.
  assert.equal(memoryNeed(CRIVO, true), 73682816);
  assert.equal(memoryNeed(CRIVO, false), 73682816);
  assert.equal(memoryNeed(GLIDE_04, true), 719822720);
  assert.equal(memoryNeed(GLIDE_2, true), 2807601408);
  assert.equal(memoryNeed(/** @type {any} */ ({ memory: null }), true), null);
});

test('the iPhone band holds Laya and Crivo, not GLiDE; a computer with 8 GB holds them all', () => {
  const iphone = deviceBand(IPHONE);
  assert.deepEqual(iphone, { bytes: 400 * MiB, rule: 'ios' });
  assert.equal(fitsBand(LAYA, iphone.bytes, true), true);
  assert.equal(fitsBand(LAYA, iphone.bytes, false), false, 'without the OPFS the table goes to the GPU');
  assert.equal(fitsBand(CRIVO, iphone.bytes, true), true);
  assert.equal(fitsBand(GLIDE_04, iphone.bytes, true), false);
  assert.equal(fitsBand(GLIDE_2, iphone.bytes, true), false);
  const computer = deviceBand({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', deviceMemory: 8 });
  assert.deepEqual(computer, { bytes: 4 * 1024 * MiB, rule: 'desktop-device-memory' });
  for (const model of [LAYA, CRIVO, GLIDE_04, GLIDE_2]) assert.equal(fitsBand(model, computer.bytes, true), true, model.id);
});

test('"Run anyway" raises the budget to exactly what the model needs, in whole MiB', () => {
  const budget = runAnywayBudget(GLIDE_2, true);
  assert.equal(budget, 2678 * MiB);
  assert.ok(Number.isSafeInteger(budget) && /** @type {number} */ (budget) >= /** @type {number} */ (memoryNeed(GLIDE_2, true)));
  assert.ok(/** @type {number} */ (budget) - /** @type {number} */ (memoryNeed(GLIDE_2, true)) < MiB);
  // With that budget the library's own rule admits the model.
  assert.equal(fitsBand(GLIDE_2, /** @type {number} */ (budget), true), true);
  assert.equal(runAnywayBudget(LAYA, true), 258 * MiB);
  assert.equal(runAnywayBudget(/** @type {any} */ ({ memory: null }), true), null);
});

test('the explanation follows the family of the chosen model', () => {
  assert.match(howItDecides(LAYA), /^Laya \(multilingual\) is a Laya model: for each question, a ModernBERT encoder reads/);
  assert.match(howItDecides(CRIVO), /^Crivo 17M is a Crivo model: .*cross-encoder.*one probability per option/);
  assert.match(howItDecides(GLIDE_04), /^GLiDE 0\.4B is a GLiDE model: .*an Ettin encoder.*nothing is generated/);
  assert.match(howItDecides(GLIDE_2), /a Qwen3\.5 hybrid decoder/);
  assert.match(howItDecides(null), /is a Laya model/);
});

test('the error advice tells a storage quota from an input too long', () => {
  const browser = errorAdvice({ name: 'QuotaExceededError', message: 'The operation failed because it would cause the application to exceed its storage quota.' }, GLIDE_2);
  assert.equal(browser.title, "There is no room for GLiDE 2B in this browser's storage");
  assert.match(browser.steps[0], /stored once \(3\.8 GB\)/);
  const library = errorAdvice({ name: 'QuotaExceededError', message: 'The model needs 3784797692 bytes of storage; 1000 are free.' }, GLIDE_2);
  assert.equal(library.title, browser.title);
  const tokens = errorAdvice({ name: 'QuotaExceededError', message: 'The request needs 9000 tokens, above the limit of 7999.' }, CRIVO);
  assert.equal(tokens.title, 'The message does not fit what the model can read here');
  assert.match(errorAdvice({ name: 'NotSupportedError', message: 'GLiDE 2B needs the OPFS' }, GLIDE_2).title, /needs the Origin Private File System/);
  assert.match(errorAdvice({ name: 'GPUOutOfMemoryError', message: '' }, GLIDE_2).title, /ran out of GPU memory/);
  assert.equal(errorAdvice({ name: 'NetworkError', message: 'fetch failed' }, LAYA).title, 'The demo server did not answer');
  assert.equal(errorAdvice(null, LAYA).title, 'Could not prepare Laya (multilingual)');
});

test('only the GLiDE decoders need the OPFS', () => {
  assert.equal(needsOpfs(GLIDE_2), true);
  assert.equal(needsOpfs(GLIDE_04), false);
  assert.equal(needsOpfs(LAYA), false);
  assert.equal(hasOpfs({ storage: { getDirectory() {} } }), true);
  assert.equal(hasOpfs({ storage: {} }), false);
  assert.equal(hasOpfs(undefined), false);
});

test('the record of the tiers the library left out: read, expired and forgotten', () => {
  /** @type {Map<string, string>} */
  const data = new Map();
  const storage = {
    getItem: (/** @type {string} */ key) => data.get(key) ?? null,
    setItem: (/** @type {string} */ key, /** @type {string} */ value) => { data.set(key, value); },
    removeItem: (/** @type {string} */ key) => { data.delete(key); },
  };
  const now = Date.UTC(2026, 11, 5);
  assert.deepEqual([...demotedTiers(storage, now)], []);
  data.set(DEMOTED_KEY, JSON.stringify({ 'glide-2b/original': now - 1000, 'laya-multilingual/original': now - 8 * 24 * 3600 * 1000 }));
  assert.deepEqual([...demotedTiers(storage, now)], ['glide-2b/original'], 'older than a week does not count');
  assert.equal(forgetDemotion(storage, 'crivo-17m/original'), false);
  assert.equal(forgetDemotion(storage, 'glide-2b/original'), true);
  assert.deepEqual(JSON.parse(String(data.get(DEMOTED_KEY))), { 'laya-multilingual/original': now - 8 * 24 * 3600 * 1000 });
  assert.equal(forgetDemotion(storage, 'laya-multilingual/original'), true);
  assert.equal(data.has(DEMOTED_KEY), false);
  data.set(DEMOTED_KEY, 'not json');
  assert.deepEqual([...demotedTiers(storage, now)], []);
  assert.deepEqual([...demotedTiers(null, now)], []);
});

test('the picker line of a model on this device', () => {
  const iphone = { bandBytes: 400 * MiB, opfs: true, languages: ['pt'] };
  const laya = describeModel(LAYA, { ...iphone, stored: 'stored' });
  assert.equal(laya.name, 'Laya (multilingual)');
  assert.equal(laya.download, '678 MB');
  assert.equal(laya.languages, 'Multilingual');
  assert.equal(laya.memory, '270 MB');
  assert.equal(laya.fits, true);
  assert.equal(laya.reads, true);
  assert.equal(laya.stored, 'stored');
  assert.deepEqual(laya.notes, []);

  const glide = describeModel(GLIDE_2, { ...iphone, opfs: false, demoted: new Set(['glide-2b/original']) });
  assert.equal(glide.memory, '2.8 GB');
  assert.equal(glide.fits, false);
  assert.equal(glide.opfsMissing, true);
  assert.deepEqual(glide.notes.map((note) => note.id), ['opfs', 'demoted', 'memory', 'language']);
  assert.match(glide.notes.find((note) => note.id === 'memory')?.text ?? '', /budget \(419 MB\)/);
  assert.match(glide.notes.find((note) => note.id === 'language')?.text ?? '', /Does not read Portuguese/);

  const crivo = describeModel(CRIVO, { bandBytes: 4 * 1024 * MiB, opfs: true, languages: ['en'] });
  assert.deepEqual(crivo.notes, []);
  assert.equal(crivo.license.note, 'Non-commercial use only');
});

test('the statement hint shows only with Crivo, and only on yes/no questions', () => {
  assert.equal(statementHint(CRIVO, 'boolean'), 'Crivo checks a statement, not a question: write the claim, for example "The customer is asking for their money back."');
  assert.equal(statementHint({ ...CRIVO, id: 'crivo-68m', name: 'Crivo 68M' }, 'boolean'), statementHint(CRIVO, 'boolean'));
  for (const type of ['choice', 'score']) assert.equal(statementHint(CRIVO, type), null);
  for (const model of [LAYA, GLIDE_04, GLIDE_2, null]) {
    for (const type of ['boolean', 'choice', 'score']) assert.equal(statementHint(model, type), null, `${model?.id ?? 'no model'} · ${type}`);
  }
});
