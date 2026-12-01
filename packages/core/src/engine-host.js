// The engine side of the library: one GPU device and at most one loaded model per tier, in a
// worker when the browser exposes WebGPU to workers, else in the page (engine-backend.js decides).
// No static imports: the engine module and the Tokenizer class are handed in, so the same file runs
// in a module worker (where import maps do not apply) and in the page.
//
// Messages are plain data: questions in, compiled questions back (plain objects the session keeps:
// they stay valid when the model is unloaded and loaded again, and nothing piles up per create()),
// probabilities out.

import { createStore } from './store.js';

/**
 * @param {{ engine: any, Tokenizer: any, fetcher?: typeof fetch, store?: ReturnType<typeof createStore>, powerPreference?: GPUPowerPreference }} deps
 */
export function createEngineHost({ engine, Tokenizer, fetcher, store = createStore({ fetcher }), powerPreference = 'high-performance' }) {
  /** @type {Promise<GPUDevice> | null} */
  let devicePromise = null;
  /** @type {Map<string, { model: any }>} */
  const models = new Map();

  async function device() {
    if (!devicePromise) {
      devicePromise = (async () => {
        const gpu = /** @type {any} */ (globalThis.navigator)?.gpu;
        const adapter = gpu ? await gpu.requestAdapter({ powerPreference }) : null;
        if (!adapter) throw Object.assign(new Error('The model is not available on this device.'), { name: 'NotSupportedError' });
        // Only the WebGPU defaults: no optional feature, no raised limit (ROADMAP §6.2, decision 10).
        const dev = await adapter.requestDevice();
        dev.lost.then(() => {
          devicePromise = null; // the next load asks for a new device
          for (const entry of models.values()) entry.model.lost = true;
        });
        return dev;
      })();
      devicePromise.catch(() => {
        devicePromise = null;
      });
    }
    return devicePromise;
  }

  return {
    store,

    /** Whether this context has a WebGPU adapter. */
    async probe() {
      try {
        await device();
        return true;
      } catch {
        return false;
      }
    },

    /** @param {import('./catalog.js').CatalogModel} m */
    async isStored(m) {
      return store.has(m);
    },

    /**
     * Downloads (if needed) and loads one model; progress goes from 0 to 1 over download and load.
     * @param {import('./catalog.js').CatalogModel} m
     * @param {(fraction: number) => void} onProgress
     */
    async load(m, onProgress) {
      if (models.has(m.tier)) return;
      const stored = await store.has(m);
      const downloadShare = stored ? 0 : 0.9;
      if (!stored) await store.download(m, (f) => onProgress(f * downloadShare));
      const dev = await device();
      const [configBytes, tokBytes, tokConfigBytes, manifestBytes] = await Promise.all([
        store.bytes(m.files.config), store.bytes(m.files.tokenizer), store.bytes(m.files.tokenizerConfig), store.bytes(m.files.weights.manifest),
      ]);
      const decoder = new TextDecoder();
      const config = JSON.parse(decoder.decode(configBytes));
      const manifest = JSON.parse(decoder.decode(manifestBytes));
      if (manifest.sha256 !== m.files.weights.sha256 || manifest.size !== m.files.weights.size) throw Object.assign(new Error('the weights manifest does not match the catalog'), { name: 'IntegrityError' });
      const spec = engine.modernBertSpec(config);
      let loaded;
      try {
        loaded = await engine.loadWebGpuEncoder({
          device: dev,
          spec,
          source: await store.stream(m.files.weights),
          manifest,
          maxTokens: m.maxTokens,
          onProgress: (/** @type {number} */ f) => onProgress(downloadShare + f * (1 - downloadShare)),
        });
      } catch (error) {
        if (/** @type {Error} */ (error)?.name === 'IntegrityError') await store.forget(m); // corrupt: download again next time
        throw error;
      }
      const codec = new engine.TsEttinCodec(config, new Tokenizer(JSON.parse(decoder.decode(tokBytes)), JSON.parse(decoder.decode(tokConfigBytes))), m.maxTokens);
      const model = engine.createTsEttinModel({ codec, head: new engine.TsEttinHead(loaded.extra, spec.H), encoder: loaded.encoder });
      models.set(m.tier, { model });
      onProgress(1);
    },

    /**
     * Translates one question at create(); the result is plain data the session keeps. A request
     * that can never fit throws an error named QuotaExceededError.
     * @param {string} tier
     * @param {{ id: string, type: 'boolean' | 'choice' | 'score', prompt: string, options?: { label: string, description?: string }[] }} question
     */
    compile(tier, question) {
      const entry = models.get(tier);
      if (!entry) throw new Error(`model ${tier} is not loaded`);
      return entry.model.compile(question);
    },

    /**
     * One decision: calibrated probabilities per question, in each question's label order.
     * @param {string} tier
     * @param {any[]} compiled what compile() returned
     * @param {string} input
     * @returns {Promise<Float64Array[]>}
     */
    async score(tier, compiled, input) {
      const entry = models.get(tier);
      if (!entry) throw new Error(`model ${tier} is not loaded`);
      if (entry.model.lost) throw Object.assign(new Error('the GPU device was lost'), { name: 'OperationError' });
      const { probabilities } = await entry.model.score(compiled, input);
      return probabilities;
    },

    /** Frees the model's GPU memory; compiled questions stay valid for the next load. @param {string} tier */
    unload(tier) {
      const entry = models.get(tier);
      if (!entry) return;
      models.delete(tier);
      entry.model.unload();
    },
  };
}
