// The engine backend of @som-web/core (K-05) without a GPU: the catalog, the tier choice and the
// availability states, over a fake engine host.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { covers, downloadBytes, loadCatalog, pickTier } from '../src/catalog.js';
import { unsupportedReason } from '../src/validate.js';
import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';
import { configure, getConfig, resetConfig } from '../src/config.js';

const sha = (/** @type {string} */ c) => c.repeat(64);
const file = (/** @type {string} */ url, /** @type {number} */ size, /** @type {string} */ c) => ({ url, size, sha256: sha(c) });
const model = (/** @type {string} */ id, /** @type {number} */ rank, /** @type {string} */ category = 'permissive', /** @type {number} */ weights = 1000) => ({
  id,
  tier: `${id}/original`,
  format: 'laya',
  languages: ['en'],
  license: { spdx: 'Apache-2.0', category },
  maxTokens: 8192,
  rank,
  files: {
    config: file(`${id}/config.json`, 10, 'a'),
    agentConfig: file(`${id}/rl_agent_config.json`, 15, 'f'),
    tokenizer: file(`${id}/tokenizer.json`, 20, 'b'),
    tokenizerConfig: file(`${id}/tokenizer_config.json`, 5, 'c'),
    weights: { ...file(`${id}/model.safetensors`, weights, 'd'), manifest: file(`${id}/original.manifest.json`, 7, 'e') },
  },
});
const catalog = { schemaVersion: 1, models: [model('big', 3), model('small', 1), model('mid', 2, 'non-commercial')] };

test('the catalog resolves URLs against its own URL and checks every file', async () => {
  const fetcher = /** @type {typeof fetch} */ (async (url) => new Response(JSON.stringify(catalog), { status: String(url).endsWith('/models/catalog.json') ? 200 : 404 }));
  const models = await loadCatalog('https://example.test/models/catalog.json', fetcher);
  assert.equal(models[0].files.weights.url, 'https://example.test/models/big/model.safetensors');
  assert.equal(downloadBytes(models[1]), 10 + 15 + 20 + 5 + 1000 + 7);
  await assert.rejects(loadCatalog('https://example.test/none.json', fetcher), /HTTP 404/);
  await assert.rejects(loadCatalog({ schemaVersion: 2, models: [] }), /schemaVersion 1/);
  await assert.rejects(loadCatalog({ schemaVersion: 1, models: [{ ...model('x', 1), files: {} }] }), /needs url, size and sha256/);
});

test('a catalog entry is a Laya: its agent config (temperatures) is required and absolute URLs stay as given', async () => {
  const laya = {
    ...model('laya-en', 4, 'permissive', 842609210),
    tier: 'laya-en/original',
    files: {
      ...model('laya-en', 4).files,
      agentConfig: file('https://huggingface.co/convaiinnovations/laya/resolve/abc/rl_agent_config.json', 745, 'f'),
      weights: { ...file('https://huggingface.co/convaiinnovations/laya/resolve/abc/model.safetensors', 842609210, 'd'), manifest: file('laya-en/abc/original.manifest.json', 14554, 'e') },
    },
  };
  const [m] = await loadCatalog({ schemaVersion: 1, models: [laya] }, /** @type {typeof fetch} */ (async () => new Response('', { status: 404 })));
  assert.equal(m.format, 'laya');
  assert.equal(m.files.agentConfig?.url, 'https://huggingface.co/convaiinnovations/laya/resolve/abc/rl_agent_config.json');
  assert.equal(m.files.weights.url, 'https://huggingface.co/convaiinnovations/laya/resolve/abc/model.safetensors');
  assert.equal(downloadBytes(m), 10 + 745 + 20 + 5 + 842609210 + 14554);
  const without = /** @type {Record<string, unknown>} */ ({ ...laya.files });
  delete without.agentConfig;
  await assert.rejects(loadCatalog({ schemaVersion: 1, models: [{ ...laya, files: without }] }), /agentConfig needs url, size and sha256/);
  await assert.rejects(loadCatalog({ schemaVersion: 1, models: [{ ...laya, format: 'gguf' }] }), /format gguf; this version reads laya/);
  // capability picks the largest rank, speed the smallest, among the fabricated Laya tiers.
  const all = await loadCatalog({ schemaVersion: 1, models: [...catalog.models, laya] });
  assert.equal(pickTier(all, { preference: 'capability', resident: [], licenses: ['permissive'] })?.id, 'laya-en');
  assert.equal(pickTier(all, { preference: 'speed', resident: [], licenses: ['permissive'] })?.id, 'small');
});

test('Crivo and GLiDE entries (ADR 0019): each format requires its own files, the agent config only Laya', async () => {
  const c = model('crivo-17m', 1, 'non-commercial', 67465180);
  const crivo = { ...c, format: 'crivo', files: /** @type {Record<string, any>} */ ({ ...c.files }) };
  delete crivo.files.agentConfig;
  const g = model('glide-0.8b', 5, 'custom', 1504827608);
  const glide = { ...g, format: 'glide-decoder', name: 'GLiDE-0.8B', attribution: 'Built with Fastino GLiDE', files: /** @type {Record<string, any>} */ ({ ...g.files, decisionConfig: file('glide-0.8b/decision_config.json', 4351, '1'), readout: file('glide-0.8b/readout.safetensors', 522320, '2') }) };
  delete glide.files.agentConfig;
  const [mc, mg] = await loadCatalog({ schemaVersion: 1, models: [crivo, glide] });
  assert.equal(mc.format, 'crivo');
  assert.equal(mc.files.agentConfig, undefined);
  assert.equal(mg.name, 'GLiDE-0.8B');
  assert.equal(mg.attribution, 'Built with Fastino GLiDE');
  assert.equal(downloadBytes(mg), 10 + 4351 + 522320 + 20 + 5 + 1504827608 + 7);
  const noReadout = { ...glide, files: { ...glide.files } };
  delete noReadout.files.readout;
  await assert.rejects(loadCatalog({ schemaVersion: 1, models: [noReadout] }), /readout needs url, size and sha256/);
  const noDecision = { ...glide, format: 'glide-encoder', files: { ...glide.files } };
  delete noDecision.files.decisionConfig;
  await assert.rejects(loadCatalog({ schemaVersion: 1, models: [noDecision] }), /decisionConfig needs url, size and sha256/);
});

test('configure({ model }) names the one candidate, and the licence policy, languages and budget still apply', async () => {
  const c = model('crivo-17m', 1, 'non-commercial');
  const g = model('glide-2b', 9, 'custom');
  const models = await loadCatalog({ schemaVersion: 1, models: [c, g, { ...model('laya-multilingual', 3), languages: ['mul'] }] });
  const pick = (/** @type {any} */ r) => pickTier(models, { preference: 'speed', resident: [], licenses: ['permissive'], ...r })?.id ?? null;
  assert.equal(pick({}), 'laya-multilingual');
  assert.equal(pick({ model: 'glide-2b' }), null, 'a custom licence the policy does not admit');
  assert.equal(pick({ model: 'glide-2b', licenses: ['permissive', 'custom'] }), 'glide-2b');
  assert.equal(pick({ model: 'crivo-17m', licenses: ['non-commercial'] }), 'crivo-17m');
  assert.equal(pick({ model: 'crivo-17m', licenses: ['non-commercial'], languages: ['pt'] }), null, 'Crivo is English only here');
  assert.equal(pick({ model: 'glide-2b', licenses: ['custom'], downloadBudgetBytes: 500 }), null);
  assert.equal(pick({ model: 'none', licenses: ['permissive', 'non-commercial', 'custom'] }), null);
  try {
    assert.equal(configure({ model: 'glide-2b', licenses: ['permissive', 'custom'] }).model, 'glide-2b');
    assert.equal(getConfig().model, 'glide-2b');
    assert.equal(configure({ model: undefined }).model, undefined);
    assert.throws(() => configure({ model: '' }), /model must be a catalog model id/);
    assert.throws(() => configure({ model: /** @type {any} */ (7) }), /model must be a catalog model id/);
  } finally {
    resetConfig();
  }
});

test('the tier covers the expected languages: Portuguese goes to a multilingual ("mul") model', async () => {
  const models = await loadCatalog({ schemaVersion: 1, models: [model('en-big', 3), { ...model('multi', 2), languages: ['mul'] }, model('small', 1)] });
  const pick = (/** @type {any} */ r) => pickTier(models, { resident: [], licenses: ['permissive'], ...r })?.id ?? null;
  assert.equal(pick({ preference: 'capability', languages: ['en'] }), 'en-big');
  assert.equal(pick({ preference: 'capability', languages: ['pt'] }), 'multi');
  assert.equal(pick({ preference: 'speed', languages: ['pt'] }), 'multi');
  assert.equal(pick({ preference: 'speed', languages: ['en', 'pt'] }), 'multi');
  assert.equal(pick({ preference: 'speed', languages: ['en'] }), 'small');
  assert.equal(pick({ preference: 'speed' }), 'small');
  assert.equal(covers(models[0], ['pt']), false);
  assert.equal(covers(models[1], ['pt', 'ja']), true);
  // The early check: Portuguese is "unavailable" only when no model of the catalog covers it.
  const text = { expectedInputs: [{ type: 'text', languages: ['pt'] }] };
  assert.equal(unsupportedReason(/** @type {any} */ (text), ['pt'], ['en']), 'language');
  assert.equal(unsupportedReason(/** @type {any} */ (text), ['pt-BR'], ['en', 'mul']), null);
});

test('preference picks the tier, inside the licence policy and the download budget', async () => {
  const models = await loadCatalog(catalog);
  const pick = (/** @type {any} */ r) => pickTier(models, { resident: [], licenses: ['permissive'], ...r })?.id ?? null;
  assert.equal(pick({ preference: 'speed' }), 'small');
  assert.equal(pick({ preference: 'capability' }), 'big');
  assert.equal(pick({ preference: 'auto' }), 'small');
  assert.equal(pick({ preference: 'auto', resident: ['big/original'] }), 'big');
  assert.equal(pick({ preference: 'capability', licenses: ['permissive', 'non-commercial'] }), 'big');
  assert.equal(pick({ preference: 'capability', downloadBudgetBytes: 500 }), null);
  assert.equal(pick({ preference: 'speed', licenses: ['custom'] }), null);
});

/** A fake engine host: records calls, stores nothing until load(). */
function fakeHost() {
  const calls = /** @type {string[]} */ ([]);
  /** @type {Set<string>} */
  const stored = new Set();
  /** @type {(() => void) | null} */
  let release = null;
  return {
    calls,
    stored,
    hold() {
      return new Promise((resolve) => {
        release = () => resolve(undefined);
      });
    },
    host: {
      probe: async () => true,
      isStored: async (/** @type {any} */ m) => stored.has(m.tier),
      async load(/** @type {any} */ m, /** @type {(f: number) => void} */ onProgress) {
        calls.push(`load ${m.tier}`);
        onProgress(0.5);
        if (release === null) await Promise.resolve();
        else await new Promise((r) => setTimeout(r, 20));
        stored.add(m.tier);
        onProgress(1);
      },
      compile: (/** @type {string} */ tier, /** @type {any} */ q) => ({ tier, id: q.id, n: q.type === 'boolean' ? 2 : (q.options?.length ?? 5) }),
      async score(/** @type {string} */ _tier, /** @type {any[]} */ compiled) {
        return compiled.map((c) => Float64Array.from({ length: c.n }, (_, i) => (i === 0 ? 0.7 : 0.3 / (c.n - 1))));
      },
      unload: (/** @type {string} */ tier) => { calls.push(`unload ${tier}`); },
    },
  };
}

test('availability() goes downloadable → available, and one model serves every session', async () => {
  resetConfig();
  const fake = fakeHost();
  const backend = createEngineBackend({ hostFactory: async () => fake.host });
  const { configure } = await import('../src/config.js');
  configure({ catalog, idleUnloadMs: Infinity });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });
  const schema = { questions: [{ id: 'q', type: /** @type {const} */ ('boolean'), prompt: 'Is it?' }] };
  assert.equal(await DecisionModel.availability(schema), 'downloadable');
  assert.equal(await DecisionModel.availability({ ...schema, preference: 'capability' }), 'downloadable');
  const sessions = [];
  for (let i = 0; i < 20; i += 1) sessions.push(await DecisionModel.create(schema));
  assert.deepEqual(fake.calls, ['load small/original'], 'one load for twenty create()');
  assert.equal(await DecisionModel.availability(schema), 'available');
  const r = await sessions[0].decide('text');
  assert.equal(r.q.label, 'true');
  assert.ok(Math.abs(r.q.probabilities.true - 0.7) < 1e-6);
  for (const s of sessions) s.destroy();
  await new Promise((r) => setTimeout(r, 0)); // the unload runs right after the last destroy(), in a microtask
  assert.deepEqual(fake.calls, ['load small/original', 'unload small/original'], 'the last destroy() unloads');
  resetConfig();
});

test('a first request in Portuguese waits for the catalog and gets the multilingual model', async () => {
  resetConfig();
  const fake = fakeHost();
  const multilingual = { schemaVersion: 1, models: [model('en-only', 1), { ...model('multi', 2), languages: ['mul'] }] };
  const backend = createEngineBackend({ hostFactory: async () => fake.host });
  const { configure } = await import('../src/config.js');
  configure({ catalog: multilingual, idleUnloadMs: Infinity });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });
  const schema = { expectedInputs: [{ type: /** @type {const} */ ('text'), languages: ['pt'] }], questions: [{ id: 'q', type: /** @type {const} */ ('boolean'), prompt: 'É?' }] };
  // The very first call: the catalog has not been read yet, and English is not the answer.
  const session = await DecisionModel.create(schema);
  assert.deepEqual(fake.calls, ['load multi/original']);
  session.destroy();
  resetConfig();
});

test('availability() is "unavailable" without a catalog or without an admissible model', async () => {
  resetConfig();
  const { configure } = await import('../src/config.js');
  const fake = fakeHost();
  const fetcher = /** @type {typeof fetch} */ (async () => new Response('nope', { status: 404 }));
  const noCatalog = createDecisionModelClass(createEngineBackend({ hostFactory: async () => fake.host, fetcher }));
  configure({ catalog: 'https://example.test/missing.json' });
  assert.equal(await noCatalog.availability({}), 'unavailable');
  configure({ catalog: { schemaVersion: 1, models: [model('nc', 1, 'non-commercial')] } });
  const restricted = createDecisionModelClass(createEngineBackend({ hostFactory: async () => fake.host }));
  assert.equal(await restricted.availability({}), 'unavailable');
  resetConfig();
});
