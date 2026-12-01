// The library end to end in Node with Dawn (K-05): DecisionModel → the engine backend → the decision
// engine, with the synthetic Laya of R-01 served by a fake network from the local model cache.
//   - the answers agree with the oracle (P-04) within the synthetic model's budget (Δp ≤ 1e-3: its
//     whole checkpoint is one F16 block, so only the GPU's own arithmetic rounds the answer);
//   - fifty create() of the same schema load the model once, and the GPU bytes do not grow with them;
//   - the last destroy() frees the model's GPU memory; a later create() loads it again.
// Skips without the generator's checkpoint, unless SOM_REQUIRE_MODEL=1.

import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';

import { create, globals } from 'webgpu';

import { configure, resetConfig } from '../src/config.js';
import { downloadBytes } from '../src/catalog.js';
import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';
import { createDownloadProgress } from '../src/progress.js';

const BASE = 'http://synthetic.test/models/';
/** The synthetic Laya's budget: the whole checkpoint is one F16 block (R-01), so the engine's own
 * arithmetic is all that separates it from the oracle. */
const MAX_DP = 1e-3;

/** scripts/synthetic-model.mjs: the checkpoint (R-01) and the oracle over the golden corpus. */
const syntheticModule = () => import('../../../scripts/synthetic-model.mjs');

/** The network: URLs under BASE are files of the synthetic checkpoint, as streams. @param {string} dir @returns {typeof fetch} */
const network = (dir) => async (url) => {
  const href = String(url);
  if (!href.startsWith(BASE)) return new Response('not found', { status: 404 });
  const path = join(dir, decodeURI(href.slice(BASE.length)));
  if (!existsSync(path)) return new Response('not found', { status: 404 });
  return new Response(/** @type {ReadableStream} */ (Readable.toWeb(createReadStream(path))), { status: 200 });
};

/** The checkpoint and the oracle, or the reason to skip. @param {import('node:test').TestContext} t */
async function setup(t) {
  const { synthetic, fixtures, syntheticCatalog } = await syntheticModule();
  const artifact = /** @type {any} */ (synthetic());
  const oracle = /** @type {any} */ (fixtures());
  const reason = artifact.reason ?? oracle.reason;
  if (reason) {
    if (process.env.SOM_REQUIRE_MODEL === '1') assert.fail(reason);
    t.skip(reason);
    return null;
  }
  return { artifact, oracle, catalog: await syntheticCatalog(), fetcher: network(artifact.dir) };
}

/** navigator.gpu from Dawn, with a ledger of GPU bytes over the device the library creates. */
function dawnWithLedger() {
  Object.assign(globalThis, globals);
  const gpu = create([]);
  const ledger = { live: 0, created: 0 };
  const power = process.env.SOM_WEBGPU_POWER;
  const navigatorGpu = {
    async requestAdapter(/** @type {any} */ options) {
      const adapter = await gpu.requestAdapter(power ? { powerPreference: /** @type {GPUPowerPreference} */ (power) } : options);
      if (!adapter) return null;
      return {
        info: adapter.info,
        features: adapter.features,
        limits: adapter.limits,
        async requestDevice(/** @type {any} */ d) {
          const device = await adapter.requestDevice(d);
          const make = device.createBuffer.bind(device);
          device.createBuffer = (/** @type {GPUBufferDescriptor} */ desc) => {
            const b = make(desc);
            ledger.live += desc.size;
            ledger.created += 1;
            const destroy = b.destroy.bind(b);
            let gone = false;
            b.destroy = () => {
              if (!gone) {
                gone = true;
                ledger.live -= desc.size;
              }
              destroy();
            };
            return b;
          };
          return device;
        },
      };
    },
  };
  Object.defineProperty(globalThis.navigator, 'gpu', { value: navigatorGpu, configurable: true });
  return ledger;
}

test('the library decides with the engine, shares one model and frees it', { timeout: 600_000 }, async (t) => {
  const setupData = await setup(t);
  if (!setupData) return;
  const { artifact, oracle, catalog, fetcher } = setupData;
  const ledger = dawnWithLedger();
  resetConfig();
  configure({ catalog, idleUnloadMs: Infinity });
  const backend = createEngineBackend({ mode: 'page', fetcher });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });

  const corpus = oracle.corpus;
  const reference = new Map(/** @type {any[]} */ (oracle.reference.requests).map((/** @type {any} */ r) => [r.id, r]));
  // The whole corpus, unless a slow adapter asks for short requests (CI: SOM_PARITY_MAX_TOKENS).
  const maxTokens = Number(process.env.SOM_PARITY_MAX_TOKENS ?? Infinity);
  const requests = corpus.requests.filter((/** @type {any} */ r) => r.apiValid && r.tokens <= maxTokens);
  assert.ok(requests.length > 100, `${requests.length} requests of the corpus`);

  const schema = { questions: [requests[0].question] };
  assert.equal(await DecisionModel.availability(schema), 'downloadable');
  const first = await DecisionModel.create(schema);
  const afterFirst = ledger.live;
  const sessions = [first];
  for (let i = 0; i < 49; i += 1) sessions.push(await DecisionModel.create(schema));
  assert.equal(ledger.live, afterFirst, `GPU bytes grew with create(): ${afterFirst} → ${ledger.live}`);
  t.diagnostic(`50 create(): ${ledger.live} GPU bytes live, the same as after the first`);

  // Answers through the whole library against the oracle.
  let maxDp = 0;
  let worst = '';
  /** @param {boolean} compare */
  const decideCorpus = async (compare) => {
    for (const r of requests) {
      const session = await DecisionModel.create({ questions: [r.question] });
      const result = await session.decide(r.input);
      session.destroy();
      if (!compare) continue;
      // By label: the keys of a result are in option order, but "0", "1" and "2" enumerate first in
      // JavaScript, so the values' order would not be the oracle's for numeric score labels.
      const got = result[r.question.id].probabilities;
      const ref = reference.get(r.id).decision.probabilities;
      for (const [label, p] of Object.entries(got)) {
        const d = Math.abs(p - ref[label]);
        assert.ok(Number.isFinite(d), `${r.id}: the oracle has no probability for "${label}"`);
        if (d > maxDp) {
          maxDp = d;
          worst = r.id;
        }
      }
    }
  };
  await decideCorpus(true);
  t.diagnostic(`${requests.length} decisions through DecisionModel: max Δp ${maxDp.toExponential(2)} (${worst}), where the engine ran: ${await backend.where()}`);
  assert.ok(maxDp <= MAX_DP, `max Δp ${maxDp}`);
  // The engine's arena grew once, to the longest sequence of the corpus; the sessions of a second
  // pass create and destroy no buffer.
  const afterCorpus = ledger.live;
  await decideCorpus(false);
  assert.equal(ledger.live, afterCorpus, 'GPU bytes after a second pass over the corpus');

  for (const s of sessions) s.destroy();
  await new Promise((r) => setTimeout(r, 10));
  t.diagnostic(`after the last destroy(): ${ledger.live} GPU bytes live`);
  assert.equal(ledger.live, 0, 'the last destroy() frees the model');
  const again = await DecisionModel.create(schema);
  assert.ok(ledger.live > 0, 'a later create() loads the model again');
  again.destroy();
  resetConfig();
  t.diagnostic(`the checkpoint: ${artifact.pin.model} ${artifact.pin.revision}, deterministic seed ${artifact.pin.seed}`);
});

test('a destroyed GPU device: the next decide() reloads the model on a new device and answers the same (A-04)', { timeout: 600_000 }, async (t) => {
  const setupData = await setup(t);
  if (!setupData) return;
  const { oracle, catalog, fetcher } = setupData;
  Object.assign(globalThis, globals);
  const gpu = create([]);
  /** @type {GPUDevice[]} */
  const devices = [];
  const navigatorGpu = {
    async requestAdapter(/** @type {any} */ options) {
      const adapter = await gpu.requestAdapter(options);
      if (!adapter) return null;
      return {
        info: adapter.info,
        features: adapter.features,
        limits: adapter.limits,
        async requestDevice(/** @type {any} */ d) {
          const device = await adapter.requestDevice(d);
          devices.push(device);
          return device;
        },
      };
    },
  };
  Object.defineProperty(globalThis.navigator, 'gpu', { value: navigatorGpu, configurable: true });
  resetConfig();
  configure({ catalog, idleUnloadMs: Infinity });
  const backend = createEngineBackend({ mode: 'page', fetcher });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });
  const r = oracle.corpus.requests.find((/** @type {any} */ x) => x.apiValid && x.question.type === 'choice');
  const session = await DecisionModel.create({ questions: [r.question] });
  const before = await session.decide(r.input);
  assert.equal(devices.length, 1);
  devices[0].destroy(); // as a driver reset or a lost GPU process would
  await new Promise((res) => setTimeout(res, 50)); // device.lost settles
  const after = await session.decide(r.input);
  assert.equal(devices.length, 2, 'a new device');
  assert.deepEqual(Object.values(after[r.question.id].probabilities), Object.values(before[r.question.id].probabilities), 'the same answer on the new device');
  const diagnostics = await backend.diagnostics();
  t.diagnostic(`counters: ${JSON.stringify(diagnostics.counters)}`);
  assert.equal(diagnostics.counters.deviceLosses, 1);
  assert.equal(diagnostics.counters.loads, 2);
  session.destroy();
  resetConfig();
});

test('a load out of GPU memory steps down to the next tier, with the real engine (A-04)', { timeout: 600_000 }, async (t) => {
  const setupData = await setup(t);
  if (!setupData) return;
  const { oracle, catalog: base, fetcher } = setupData;
  // Two tiers over the same files: "capability" asks for the larger one first, then the fallback of
  // one model (ADR 0014) leaves the tier that ran out of memory out and the smaller one answers.
  const small = base.models[0];
  const catalog = { ...base, models: [small, { ...small, id: `${small.id}-big`, tier: `${small.id}/big`, rank: 2 }] };
  Object.assign(globalThis, globals);
  const gpu = create([]);
  let simulate = true; // the first load's out-of-memory scope reports an error, as a device without the memory would
  const navigatorGpu = {
    async requestAdapter(/** @type {any} */ options) {
      const adapter = await gpu.requestAdapter(options);
      if (!adapter) return null;
      return {
        info: adapter.info,
        features: adapter.features,
        limits: adapter.limits,
        async requestDevice(/** @type {any} */ d) {
          const device = await adapter.requestDevice(d);
          /** @type {string[]} */
          const scopes = [];
          const push = device.pushErrorScope.bind(device);
          const pop = device.popErrorScope.bind(device);
          device.pushErrorScope = (/** @type {GPUErrorFilter} */ filter) => {
            scopes.push(filter);
            push(filter);
          };
          device.popErrorScope = async () => {
            const filter = scopes.pop();
            const error = await pop();
            if (filter === 'out-of-memory' && simulate) {
              simulate = false;
              return /** @type {any} */ ({ message: 'simulated: not enough GPU memory for the weights' });
            }
            return error;
          };
          return device;
        },
      };
    },
  };
  Object.defineProperty(globalThis.navigator, 'gpu', { value: navigatorGpu, configurable: true });
  resetConfig();
  configure({ catalog, idleUnloadMs: Infinity });
  const backend = createEngineBackend({ mode: 'page', fetcher });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });
  const reference = new Map(/** @type {any[]} */ (oracle.reference.requests).map((/** @type {any} */ r) => [r.id, r]));
  const r = oracle.corpus.requests.find((/** @type {any} */ x) => x.apiValid && x.question.type === 'choice');
  const session = await DecisionModel.create({ questions: [r.question], preference: 'capability' });
  assert.equal(simulate, false, 'the larger tier ran out of memory');
  const got = (await session.decide(r.input))[r.question.id].probabilities;
  const ref = reference.get(r.id).decision.probabilities;
  const maxDp = Math.max(...Object.entries(got).map(([label, p]) => Math.abs(p - ref[label])));
  const diagnostics = await backend.diagnostics();
  t.diagnostic(`answered by ${diagnostics.tier}; max Δp ${maxDp.toExponential(2)}; counters ${JSON.stringify(diagnostics.counters)}`);
  assert.equal(diagnostics.tier, small.tier, 'the smaller tier answered');
  assert.ok(maxDp <= MAX_DP, `max Δp ${maxDp}`);
  assert.equal(diagnostics.counters.loads, 1, 'one model loaded: the smaller tier');
  session.destroy();
  resetConfig();
});

/** A minimal in-memory Cache Storage: the Web API the legacy store uses (the Node test has none). */
function fakeCacheStorage() {
  /** @type {Map<string, Map<string, Uint8Array>>} */
  const caches = new Map();
  /** @param {string} name */
  const entriesOf = (name) => {
    let entries = caches.get(name);
    if (!entries) {
      entries = new Map();
      caches.set(name, entries);
    }
    return entries;
  };
  return {
    caches,
    /** @param {string} name */
    async open(name) {
      const entries = entriesOf(name);
      return {
        /** @param {string} url */
        async match(url) {
          const data = entries.get(String(url));
          return data ? new Response(data.slice()) : undefined;
        },
        /** @param {string} url @param {Response} response */
        async put(url, response) {
          entries.set(String(url), new Uint8Array(await response.arrayBuffer()));
        },
        /** @param {string} url */
        async delete(url) {
          return entries.delete(String(url));
        },
      };
    },
  };
}

test('RFC-0006: the download is watched in bytes, then a stored model is 1 without a network (R-04)', { timeout: 600_000 }, async (t) => {
  const setupData = await setup(t);
  if (!setupData) return;
  const { artifact, catalog, fetcher, oracle } = setupData;
  dawnWithLedger();
  resetConfig();
  configure({ catalog, idleUnloadMs: Infinity });
  const storage = fakeCacheStorage();
  Object.defineProperty(globalThis, 'caches', { value: storage, configurable: true });
  // The network counts every byte it served: the whole model once, and nothing after it is stored.
  let served = 0;
  const counting = /** @type {typeof fetch} */ (async (url) => {
    const response = await fetcher(url);
    if (!response.ok || !response.body) return response;
    const reader = response.body.getReader();
    return new Response(new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 5)); // a download that takes long enough to be watched
        served += value.byteLength;
        controller.enqueue(value);
      },
    }), { status: response.status });
  });
  const tracker = createDownloadProgress();
  const backend = createEngineBackend({ mode: 'page', fetcher: counting, progress: tracker.sink });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true, progress: tracker });
  const request = oracle.corpus.requests.find((/** @type {any} */ x) => x.apiValid && x.question.type === 'choice');
  const schema = { expectedInputs: [{ type: /** @type {const} */ ('text'), languages: ['pt'] }], questions: [request.question] };
  const total = downloadBytes(catalog.models[0]);
  assert.equal((await tracker.downloadProgress(schema)).state, 'none');
  /** @type {import('../types/download-progress.js').DownloadProgress[]} */
  const seen = [];
  // The watch joins the download while it runs (it answers once and stops when there is none).
  const creating = DecisionModel.create(schema);
  while (!tracker.stats().some((entry) => entry.state === 'downloading')) await new Promise((resolve) => setTimeout(resolve, 1));
  const stop = tracker.watchDownloadProgress((snapshot) => seen.push(snapshot), { intervalMs: 100 });
  const session = await creating;
  await new Promise((resolve) => setTimeout(resolve, 250));
  stop();
  const last = /** @type {import('../types/download-progress.js').DownloadProgress} */ (seen.at(-1));
  t.diagnostic(`snapshots: ${seen.map((s) => `${s.state}@${s.fraction.toFixed(2)}`).join(' ')}, served ${served} B of ${total}`);
  assert.equal(last.state, 'complete');
  assert.equal(last.fraction, 1);
  assert.deepEqual(last.bytes, { loaded: total, total });
  assert.equal(last.model, catalog.models[0].id);
  assert.equal(served, total, 'the bytes accounted for are the bytes served');
  assert.ok(seen.some((s) => s.state === 'downloading'), 'the watch saw the download running');
  const fractions = seen.map((s) => s.fraction);
  assert.deepEqual(fractions, [...fractions].sort((a, b) => a - b), 'never goes back');
  // A stored model: complete at once, and a second create() reads it from the store, no new network.
  const stored = await tracker.downloadProgress(schema);
  assert.equal(stored.state, 'complete');
  assert.equal(stored.fraction, 1);
  const before = served;
  const again = await DecisionModel.create(schema);
  assert.equal(served, before, 'no byte from the network after the model is stored');
  again.destroy();
  session.destroy();
  delete (/** @type {any} */ (globalThis)).caches;
  resetConfig();
  t.diagnostic(`checkpoint: ${artifact.pin.model} ${artifact.pin.revision}`);
});
