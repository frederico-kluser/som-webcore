// The RFC-0006 download-progress extensions without a GPU: the snapshot over the library's catalog
// path (a fake engine host that reports the download fractions), the observed download, a stored
// model, a failed load, the native monitor and the timer discipline of watchDownloadProgress().

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';
import { createDownloadProgress } from '../src/progress.js';
import { configure, resetConfig } from '../src/config.js';

const sha = (/** @type {string} */ c) => c.repeat(64);
const file = (/** @type {string} */ url, /** @type {number} */ size, /** @type {string} */ c) => ({ url, size, sha256: sha(c) });
const model = () => ({
  id: 'laya-multilingual',
  tier: 'laya-multilingual/original',
  format: 'laya',
  languages: ['mul'],
  license: { spdx: 'Apache-2.0', category: 'permissive' },
  maxTokens: 8192,
  rank: 1,
  files: {
    config: file('m/config.json', 10, 'a'),
    agentConfig: file('m/rl_agent_config.json', 15, 'f'),
    tokenizer: file('m/tokenizer.json', 20, 'b'),
    tokenizerConfig: file('m/tokenizer_config.json', 5, 'c'),
    weights: { ...file('m/model.safetensors', 1000, 'd'), manifest: file('m/original.manifest.json', 50, 'e') },
  },
});
const catalog = { schemaVersion: 1, models: [model()] };
/** Every byte of the model: the block manifest is downloaded too. */
const TOTAL = 10 + 15 + 20 + 5 + 1000 + 50;
const schema = { expectedInputs: [{ type: /** @type {const} */ ('text'), languages: ['pt'] }], questions: [{ id: 'q', type: /** @type {const} */ ('boolean'), prompt: 'É?' }] };

/**
 * A fake engine host: the load reports 45% of the whole load (50% of the download) and then waits,
 * so a test can consult mid-download; release() finishes it and fail() rejects it. The model is
 * stored after a successful load, like the real store.
 */
function fakeHost() {
  /** @type {((value?: unknown) => void) | null} */ let release = null;
  /** @type {((error: Error) => void) | null} */ let reject = null;
  /** @type {Set<string>} */ const stored = new Set();
  const state = { holding: false };
  return {
    stored,
    state,
    release() {
      const done = release;
      release = null;
      reject = null;
      state.holding = false;
      done?.();
    },
    fail(/** @type {string} */ name = 'QuotaExceededError') {
      const no = reject;
      release = null;
      reject = null;
      state.holding = false;
      no?.(Object.assign(new Error('the load did not fit'), { name }));
    },
    host: {
      probe: async () => true,
      isStored: async (/** @type {any} */ m) => stored.has(m.tier),
      async load(/** @type {any} */ m, /** @type {(f: number) => void} */ onProgress) {
        onProgress(0.45);
        state.holding = true;
        await new Promise((resolve, /** @type {(error: Error) => void} */ no) => {
          release = () => resolve(undefined);
          reject = no;
        });
        stored.add(m.tier);
        onProgress(0.9);
        onProgress(1);
      },
      compile: (/** @type {string} */ tier, /** @type {any} */ q) => ({ tier, id: q.id }),
      score: async () => [],
      unload: () => {},
    },
  };
}

/** A page: the tracker, a backend over the fake host and the class the library builds. */
function page(fake = fakeHost()) {
  resetConfig();
  /** @type {string[]} */ const fetched = [];
  const tracker = createDownloadProgress();
  const backend = createEngineBackend({
    hostFactory: async () => fake.host,
    progress: tracker.sink,
    fetcher: /** @type {typeof fetch} */ (async (url) => {
      fetched.push(String(url));
      return new Response('', { status: 404 });
    }),
  });
  configure({ catalog, idleUnloadMs: Infinity });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true, progress: tracker });
  return { tracker, DecisionModel, fake, fetched };
}

/** Waits until the fake load is holding (the download mid-way). */
const holding = (/** @type {ReturnType<typeof fakeHost>} */ fake) => (async () => {
  while (!fake.state.holding) await new Promise((resolve) => setTimeout(resolve, 1));
})();

test('before the catalog is loaded a consult answers "none" and fetches nothing', async () => {
  resetConfig();
  const tracker = createDownloadProgress();
  /** @type {string[]} */ const fetched = [];
  const fake = fakeHost();
  const backend = createEngineBackend({
    hostFactory: async () => fake.host,
    progress: tracker.sink,
    fetcher: /** @type {typeof fetch} */ (async (url) => {
      fetched.push(String(url));
      return new Response('', { status: 404 });
    }),
  });
  createDecisionModelClass(backend, { hasActivation: () => true, progress: tracker });
  configure({ catalog });
  const snapshot = await tracker.downloadProgress(schema);
  assert.deepEqual(snapshot, { state: 'none', fraction: 0, bytes: null, model: null });
  assert.deepEqual(fetched, [], 'the consult never fetched the catalog');
  resetConfig();
});

test('the download is reported in bytes and then complete; a stored model is 1 without a network', async () => {
  const { tracker, DecisionModel, fake, fetched } = page();
  assert.equal(await DecisionModel.availability(schema), 'downloadable');
  assert.equal((await tracker.downloadProgress(schema)).state, 'none');
  const creating = DecisionModel.create(schema);
  await holding(fake);
  const during = await tracker.downloadProgress(schema);
  assert.equal(during.state, 'downloading');
  assert.equal(during.model, 'laya-multilingual');
  assert.deepEqual(during.bytes, { loaded: Math.round(0.5 * TOTAL), total: TOTAL });
  assert.ok(Math.abs(during.fraction - 0.5) < 1e-9);
  assert.deepEqual(fetched, [], 'availability() served the catalog from the configuration; no network');
  fake.release();
  const session = await creating;
  const after = await tracker.downloadProgress(schema);
  assert.equal(after.state, 'complete');
  assert.equal(after.fraction, 1);
  assert.deepEqual(after.bytes, { loaded: TOTAL, total: TOTAL });
  assert.equal(after.bytesPerSecond, undefined);
  assert.equal(after.remainingMs, undefined);
  session.destroy();
  resetConfig();
});

test('a failed load is "error", with the error name and without a message', async () => {
  const { tracker, DecisionModel, fake } = page();
  const creating = DecisionModel.create(schema);
  await holding(fake);
  fake.fail('QuotaExceededError');
  await assert.rejects(creating, /did not fit/);
  const snapshot = await tracker.downloadProgress(schema);
  assert.equal(snapshot.state, 'error');
  assert.equal(snapshot.error, 'QuotaExceededError');
  assert.equal(snapshot.bytes?.total, TOTAL);
  assert.ok(snapshot.fraction < 1);
  assert.equal(snapshot.bytesPerSecond, undefined);
  resetConfig();
});

test('watchDownloadProgress: an immediate snapshot, then samples, then a single final "complete"', async () => {
  const { tracker, DecisionModel, fake } = page();
  await DecisionModel.availability(schema);
  /** @type {import('../types/download-progress.js').DownloadProgress[]} */
  const seen = [];
  const stop = tracker.watchDownloadProgress((snapshot) => seen.push(snapshot), { intervalMs: 100 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].state, 'none', 'without a download the callback runs once and the watch stops');
  stop();
  const creating = DecisionModel.create(schema);
  await holding(fake);
  const watching = tracker.watchDownloadProgress((snapshot) => seen.push(snapshot), { intervalMs: 100 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(seen.at(-1)?.state, 'downloading');
  fake.release();
  await creating;
  await new Promise((resolve) => setTimeout(resolve, 250));
  watching();
  assert.equal(seen.at(-1)?.state, 'complete');
  const fractions = seen.map((s) => s.fraction);
  assert.deepEqual(fractions, [...fractions].sort((a, b) => a - b), 'never goes back');
  resetConfig();
});

test('stop() leaves no timer; pagehide stops the observations that are running', async () => {
  // Node's globalThis is not a full EventTarget: capture the pagehide listener the tracker installs.
  /** @type {Map<string, (event: Event) => unknown>} */
  const listeners = new Map();
  const original = globalThis.addEventListener;
  globalThis.addEventListener = (/** @type {string} */ type, /** @type {any} */ listener) => listeners.set(type, listener);
  const { tracker, DecisionModel, fake } = page();
  await DecisionModel.availability(schema);
  const creating = DecisionModel.create(schema);
  await holding(fake);
  let calls = 0;
  const stop = tracker.watchDownloadProgress(() => {
    calls += 1;
  }, { intervalMs: 100 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls, 1, 'the immediate snapshot');
  stop();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(calls, 1, 'no callback after stop()');
  // A running observation receives one more sample (the timer fired) and pagehide stops it.
  const running = tracker.watchDownloadProgress(() => {
    calls += 1;
  }, { intervalMs: 100 });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const beforeHide = calls;
  listeners.get('pagehide')?.(new Event('pagehide'));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(calls, beforeHide, 'pagehide stopped the watch');
  running();
  fake.release();
  await creating;
  globalThis.addEventListener = original;
  resetConfig();
});

test('invalid options keep the validation of availability(): same errors, no download', async () => {
  const { tracker } = page();
  await assert.rejects(tracker.downloadProgress({ questions: [{ id: 'q', prompt: 'p', type: 'boolean' }, { id: 'q', prompt: 'p', type: 'boolean' }] }), /Duplicate DecisionModelQuestion id/);
  await assert.rejects(tracker.downloadProgress({ questions: [{ id: 'q', prompt: 'p', type: 'boolean', options: [{ label: 'a' }] }] }), /must not specify options/);
  await assert.rejects(tracker.downloadProgress({ expectedInputs: [{ type: 'text', languages: ['not a tag!'] }] }), RangeError);
  assert.throws(() => tracker.watchDownloadProgress(() => {}, { intervalMs: -1 }), RangeError);
  assert.throws(() => tracker.watchDownloadProgress(/** @type {any} */ (null)), TypeError);
  resetConfig();
});

test('over the native API: observeDownload feeds the snapshot, fractions only, no bytes', async () => {
  resetConfig();
  const tracker = createDownloadProgress();
  assert.deepEqual(await tracker.downloadProgress(schema), { state: 'none', fraction: 0, bytes: null, model: null });
  const monitor = new EventTarget();
  tracker.observeDownload(monitor);
  const emit = (/** @type {number} */ loaded) => {
    monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded, total: 1 }));
  };
  emit(0.25);
  const during = await tracker.downloadProgress(schema);
  assert.equal(during.state, 'downloading');
  assert.equal(during.fraction, 0.25);
  assert.equal(during.bytes, null, 'the browser monitor does not say how many bytes');
  assert.equal(during.model, null);
  emit(1);
  const done = await tracker.downloadProgress(schema);
  assert.equal(done.state, 'complete');
  assert.equal(done.fraction, 1);
  assert.equal(done.bytes, null);
  resetConfig();
});
