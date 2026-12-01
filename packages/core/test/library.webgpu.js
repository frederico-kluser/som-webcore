// The library end to end in Node with Dawn (K-05): DecisionModel → the engine backend → the decision
// engine, with the real TS-Ettin-17M artifact served by a fake network from the local model cache.
//   - the answers agree with the oracle (P-04) within the default artifact's budget (Δp ≤ 0.03);
//   - fifty create() of the same schema load the model once, and the GPU bytes do not grow with them;
//   - the last destroy() frees the model's GPU memory; a later create() loads it again.
// Skips without the model, unless SOM_REQUIRE_MODEL=1.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { create, globals } from 'webgpu';

import { configure, resetConfig } from '../src/config.js';
import { createDecisionModelClass } from '../src/decision-model.js';
import { createEngineBackend } from '../src/engine-backend.js';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const CACHE = process.env.SOM_MODEL_CACHE ?? (process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'som-webcore', 'models') : join(process.env.HOME ?? '.', '.cache', 'som-webcore', 'models'));
const BASE = 'http://som.test/models/';

/** The runtime catalog of scripts/runtime-catalog.mjs (layout "cache"), built in memory. */
function runtimeCatalog() {
  const m = JSON.parse(readFileSync(join(ROOT, 'models', 'catalog.json'), 'utf8')).models[0];
  const dir = `${m.repo}/${m.revision}`;
  const art = `derived/${m.repo}/${m.revision}/som`;
  const manifestPath = join(CACHE, art, 'q8f16.manifest.json');
  if (!existsSync(manifestPath)) return null;
  const manifestBytes = readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const pinned = (/** @type {string} */ n) => ({ url: `${BASE}${dir}/${n}`, size: m.files[n].size, sha256: m.files[n].sha256 });
  return {
    schemaVersion: 1,
    models: [{
      id: m.id, tier: `${m.id}/q8f16`, format: 'ts-ettin', languages: ['en'], license: { spdx: 'Apache-2.0', category: 'permissive' }, maxTokens: 8192, rank: 1,
      files: {
        config: pinned('config.json'), tokenizer: pinned('tokenizer.json'), tokenizerConfig: pinned('tokenizer_config.json'),
        weights: { url: `${BASE}${art}/q8f16.safetensors`, size: manifest.size, sha256: manifest.sha256, manifest: { url: `${BASE}${art}/q8f16.manifest.json`, size: manifestBytes.length, sha256: createHash('sha256').update(manifestBytes).digest('hex') } },
      },
    }],
  };
}

/** The network: URLs under BASE come from the model cache, as streams. @type {typeof fetch} */
const fetcher = async (url) => {
  const path = join(CACHE, decodeURI(String(url).slice(BASE.length)));
  if (!String(url).startsWith(BASE) || !existsSync(path)) return new Response('not found', { status: 404 });
  return new Response(/** @type {ReadableStream} */ (Readable.toWeb(createReadStream(path))), { status: 200 });
};

test('the library decides with the engine, shares one model and frees it', { timeout: 600_000 }, async (t) => {
  const catalog = runtimeCatalog();
  if (!catalog) {
    if (process.env.SOM_REQUIRE_MODEL === '1') assert.fail('the q8f16 artifact is missing (tools/convert/convert.py)');
    t.skip('the q8f16 artifact is missing');
    return;
  }
  // navigator.gpu from Dawn, with a ledger of GPU bytes over the device the library creates.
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
  resetConfig();
  configure({ catalog, idleUnloadMs: Infinity });
  const backend = createEngineBackend({ mode: 'page', fetcher });
  const DecisionModel = createDecisionModelClass(backend, { hasActivation: () => true });

  const corpus = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'ts-ettin-17m', 'corpus.json'), 'utf8'));
  const reference = new Map(JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'ts-ettin-17m', 'reference.json'), 'utf8')).requests.map((/** @type {any} */ r) => [r.id, r]));
  const requests = corpus.requests.filter((/** @type {any} */ r) => r.apiValid && r.tokens <= Number(process.env.SOM_PARITY_MAX_TOKENS ?? 300)).slice(0, 120);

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
  for (const r of requests) {
    const session = await DecisionModel.create({ questions: [r.question] });
    const result = await session.decide(r.input);
    session.destroy();
    const got = Object.values(result[r.question.id].probabilities);
    const ref = reference.get(r.id).probabilities;
    for (let i = 0; i < ref.length; i += 1) {
      const d = Math.abs(got[i] - ref[i]);
      if (d > maxDp) {
        maxDp = d;
        worst = r.id;
      }
    }
  }
  t.diagnostic(`${requests.length} decisions through DecisionModel: max Δp ${maxDp.toExponential(2)} (${worst}), where the engine ran: ${await backend.where()}`);
  assert.ok(maxDp <= 0.03, `max Δp ${maxDp}`);
  assert.equal(ledger.live, afterFirst, 'GPU bytes after create()/decide()/destroy() of 120 more sessions');

  for (const s of sessions) s.destroy();
  await new Promise((r) => setTimeout(r, 10));
  t.diagnostic(`after the last destroy(): ${ledger.live} GPU bytes live`);
  assert.equal(ledger.live, 0, 'the last destroy() frees the model');
  const again = await DecisionModel.create(schema);
  assert.ok(ledger.live > 0, 'a later create() loads the model again');
  again.destroy();
  resetConfig();
});

test('a destroyed GPU device: the next decide() reloads the model on a new device and answers the same (A-04)', { timeout: 600_000 }, async (t) => {
  const catalog = runtimeCatalog();
  if (!catalog) {
    if (process.env.SOM_REQUIRE_MODEL === '1') assert.fail('the q8f16 artifact is missing (tools/convert/convert.py)');
    t.skip('the q8f16 artifact is missing');
    return;
  }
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
  const corpus = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'ts-ettin-17m', 'corpus.json'), 'utf8'));
  const r = corpus.requests.find((/** @type {any} */ x) => x.apiValid && x.question.type === 'choice');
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
  const base = runtimeCatalog();
  if (!base) {
    if (process.env.SOM_REQUIRE_MODEL === '1') assert.fail('the q8f16 artifact is missing (tools/convert/convert.py)');
    t.skip('the q8f16 artifact is missing');
    return;
  }
  // Two tiers over the same files: "capability" asks for the larger one first.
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
  const corpus = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'ts-ettin-17m', 'corpus.json'), 'utf8'));
  const reference = new Map(JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'ts-ettin-17m', 'reference.json'), 'utf8')).requests.map((/** @type {any} */ r) => [r.id, r]));
  const r = corpus.requests.find((/** @type {any} */ x) => x.apiValid && x.question.type === 'choice');
  const session = await DecisionModel.create({ questions: [r.question], preference: 'capability' });
  assert.equal(simulate, false, 'the larger tier ran out of memory');
  const got = Object.values((await session.decide(r.input))[r.question.id].probabilities);
  const ref = reference.get(r.id).probabilities;
  const maxDp = Math.max(...ref.map((/** @type {number} */ p, /** @type {number} */ i) => Math.abs(got[i] - p)));
  const diagnostics = await backend.diagnostics();
  t.diagnostic(`answered by ${diagnostics.tier}; max Δp ${maxDp.toExponential(2)}; counters ${JSON.stringify(diagnostics.counters)}`);
  assert.equal(diagnostics.tier, small.tier, 'the smaller tier answered');
  assert.ok(maxDp <= 0.03, `max Δp ${maxDp}`);
  assert.equal(diagnostics.counters.loads, 1, 'one model loaded: the smaller tier');
  session.destroy();
  resetConfig();
});
