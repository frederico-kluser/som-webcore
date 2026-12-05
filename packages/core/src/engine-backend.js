// The DecisionBackend of @som-web/core over @som-web/engine (activity K-05; RFC-0001 §2.6).
//
// Where the engine runs: in a module worker when the browser exposes WebGPU to workers (the
// decisions then never compete with the page's frames), else in the page. Either way there is one
// engine host per page, one GPU device and at most one loaded model per tier, shared by every
// session (the reference counting is decision-model.js's).
//
// availability(): "unavailable" without WebGPU, without a catalog, or when no model fits the
// policy; "available" when every file of the chosen tier is in the local store; "downloading"
// while this page downloads it; else "downloadable".

import { gpuGone } from './gpu-errors.js';
import { deviceBand } from './band.js';
import { bandTokens, downloadBytes, fitOf, loadCatalog, pickTier } from './catalog.js';
import { getConfig } from './config.js';

/** @typedef {import('./catalog.js').CatalogModel} CatalogModel */

/**
 * @typedef {object} EngineHost
 * @property {() => Promise<boolean>} probe
 * @property {(m: CatalogModel) => Promise<boolean>} isStored
 * @property {(m: CatalogModel, onProgress: (f: number) => void) => Promise<void>} load
 * @property {(tier: string, question: any) => any} compile
 * @property {(tier: string, compiled: any[], input: string) => Promise<ArrayLike<number>[]>} score
 * @property {(tier: string) => void | Promise<void>} unload
 * @property {(tier: string) => any} [stats]
 * @property {() => Promise<any[]>} [resources]
 * @property {() => any} [storeStats]
 * @property {() => any} [counters]
 */

/**
 * A host behind a worker's messages.
 * @param {Worker} worker
 * @returns {EngineHost & { init(urls: Record<string, string> | null): Promise<void>, terminate(): void }}
 */
function workerHost(worker) {
  let next = 1;
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: any) => void, onProgress?: (f: number) => void }>} */
  const pending = new Map();
  worker.addEventListener('message', (event) => {
    const { id, ok, value, error, progress } = /** @type {any} */ (event).data ?? {};
    const p = pending.get(id);
    if (!p) return;
    if (progress !== undefined) {
      p.onProgress?.(progress);
      return;
    }
    pending.delete(id);
    if (ok) p.resolve(value);
    else p.reject(Object.assign(new Error(error?.message ?? 'worker error'), { name: error?.name ?? 'Error' }));
  });
  worker.addEventListener('error', (event) => {
    const reason = Object.assign(new Error(`the decision worker failed: ${/** @type {ErrorEvent} */ (event).message ?? 'error'}`), { name: 'OperationError' });
    for (const p of pending.values()) p.reject(reason);
    pending.clear();
  });
  const call = (/** @type {string} */ op, /** @type {any[]} */ args, /** @type {Record<string, any>} */ extra = {}, /** @type {((f: number) => void) | undefined} */ onProgress = undefined) =>
    new Promise((resolve, reject) => {
      const id = next;
      next += 1;
      pending.set(id, { resolve, reject, onProgress });
      worker.postMessage({ id, op, args, ...extra });
    });
  return {
    async init(urls) {
      await call('init', [], urls ? { urls } : {});
    },
    probe: () => /** @type {Promise<boolean>} */ (call('probe', [])),
    isStored: (m) => /** @type {Promise<boolean>} */ (call('isStored', [m])),
    load: async (m, onProgress) => {
      await call('load', [m], {}, onProgress);
    },
    compile: (tier, q) => call('compile', [tier, q]),
    score: (tier, compiled, input) => /** @type {Promise<ArrayLike<number>[]>} */ (call('score', [tier, compiled, input])),
    unload: async (tier) => {
      await call('unload', [tier]);
    },
    stats: (tier) => call('stats', [tier]),
    resources: () => /** @type {Promise<any[]>} */ (call('resources', [])),
    storeStats: () => call('storeStats', []),
    counters: () => call('counters', []),
    terminate: () => worker.terminate(),
  };
}

/**
 * @param {{ mode?: 'auto' | 'worker' | 'page', fetcher?: typeof fetch, hostFactory?: () => Promise<EngineHost>, progress?: { begin?: (file: { tier: string, model: string, bytes: number, stored: boolean }) => void, update?: (tier: string, fraction: number, stored: boolean) => void, complete?: (tier: string) => void, error?: (tier: string, name: string) => void } }} [options]
 *   mode: where the engine runs (default "auto": a worker if WebGPU is there, else the page);
 *   hostFactory: replaces the host (tests)
 *   progress: the download-progress registry of RFC-0006 (the library's page); it never changes
 *   the decision path, and a page without it (the tests, the bench) behaves as before
 */
export function createEngineBackend(options = {}) {
  const progress = options.progress;
  const mode = options.mode ?? 'auto';
  /** @type {Promise<{ host: EngineHost, where: 'worker' | 'page' } | null> | null} */
  let hostPromise = null;
  /** @type {{ source: unknown, models: Promise<CatalogModel[]> } | null} */
  let catalog = null;
  /** The catalog already loaded: the only one a progress consult may use (it never fetches). @type {CatalogModel[] | null} */
  let catalogList = null;
  /** @type {string[] | null} */
  let catalogLanguages = null;
  /** @type {Set<string>} */
  const loading = new Set();
  /** @type {Set<string>} */
  const loaded = new Set();
  /** @type {string | null} */
  let lastTier = null;
  /** Workers replaced after the GPU went away under them (A-04). */
  let workerResets = 0;
  /** The device's memory band and how it was decided (C-08). @type {{ bytes: number, rule: string } | null} */
  let lastBand = null;
  /** The cap on one sequence the band gave each loaded tier (C-08). @type {Record<string, number>} */
  const tokenCaps = {};
  /** The tiers loaded out of core, and their window (C-07). @type {Record<string, number>} */
  const streamed = {};
  /** The preference of the last choice: out of core is for "capability" only (C-07). */
  let lastPreference = 'auto';
  /**
   * The band: the application's, or the device's, decided without allocating (band.js). And whether a
   * large embedding table stays off the GPU: it does where the weights live in the OPFS (C-03).
   * @param {Readonly<import('../types/config.js').DecisionModelLibraryConfig>} config
   */
  const bandOf = (config) => {
    lastBand = config.memoryBudgetBytes ? { bytes: config.memoryBudgetBytes, rule: 'config' } : deviceBand();
    const storage = /** @type {any} */ (globalThis.navigator)?.storage;
    return { band: lastBand, offGpuTable: typeof storage?.getDirectory === 'function' };
  };

  async function pageHost() {
    if (options.hostFactory) return options.hostFactory();
    const [engine, tokenizers, hostModule] = await Promise.all([
      import('@som-web/engine'),
      import('@huggingface/tokenizers'),
      import('./engine-host.js'),
    ]);
    return hostModule.createEngineHost({ engine, Tokenizer: tokenizers.Tokenizer, fetcher: options.fetcher });
  }

  /**
   * The URLs the worker imports its modules from, where the page resolves them (an import map,
   * unbundled); null under a bundler, whose worker chunk imports them by name (worker.js).
   */
  function moduleUrls() {
    // Only import.meta.resolve, read as a property: a bundler that sees import.meta.url, or the whole
    // import.meta object, writes the developer's file:// path into the bundle (webpack), or copies
    // the file as an asset; and under a bundler these URLs are never used.
    try {
      const resolve = /** @type {any} */ (import.meta).resolve;
      if (typeof resolve !== 'function') return null;
      return { engine: resolve('@som-web/engine'), tokenizers: resolve('@huggingface/tokenizers'), host: resolve('./engine-host.js') };
    } catch {
      return null; // a bare name without an import map: bundled
    }
  }

  async function startWorker() {
    if (typeof Worker !== 'function') return null;
    let worker;
    try {
      const urls = moduleUrls();
      // The literal pattern new Worker(new URL('./worker.js', import.meta.url)) is the one Vite,
      // webpack and Next recognize: they build the worker as a chunk of its own.
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'som-decisions' });
      const proxy = workerHost(worker);
      await proxy.init(urls);
      if (!(await proxy.probe())) {
        proxy.terminate();
        return null;
      }
      return proxy;
    } catch {
      worker?.terminate();
      return null;
    }
  }

  function getHost() {
    if (!hostPromise) {
      hostPromise = (async () => {
        if (mode !== 'page' && !options.hostFactory) {
          const viaWorker = await startWorker();
          if (viaWorker) return { host: viaWorker, where: /** @type {const} */ ('worker') };
          if (mode === 'worker') return null;
        }
        const host = await pageHost();
        return (await host.probe()) ? { host, where: /** @type {const} */ ('page') } : null;
      })().catch(() => null);
    }
    return hostPromise;
  }

  /** @param {unknown} source */
  function getCatalog(source) {
    if (!catalog || catalog.source !== source) {
      const models = loadCatalog(/** @type {any} */ (source), options.fetcher);
      catalog = { source, models };
      models.then((list) => {
        catalogLanguages = [...new Set(list.flatMap((m) => m.languages))];
        catalogList = list;
      }, () => {});
    }
    return catalog.models;
  }

  /** @param {string} tier */
  async function modelOf(tier) {
    const list = await /** @type {NonNullable<typeof catalog>} */ (catalog).models;
    const m = list.find((x) => x.tier === tier);
    if (!m) throw new Error(`unknown tier ${tier}`);
    return m;
  }

  /** The unavailable answer of the catalog's choice. */
  const unavailable = { tier: 'none', availability: /** @type {const} */ ('unavailable') };

  /**
   * The choice over an already loaded catalog: the same rules as select(), without loading the
   * catalog (a progress consult must never fetch) and without touching the preference of the last
   * real choice (load() reads it for the out-of-core decision).
   * @param {import('../types/backend.js').SelectRequest} request
   * @param {CatalogModel[]} models
   */
  async function choose(request, models) {
    const { band, offGpuTable } = bandOf(request.config);
    const m = pickTier(models, {
      preference: request.preference,
      languages: request.languages,
      resident: request.resident,
      licenses: request.config.licenses ?? ['permissive'],
      model: request.config.model,
      downloadBudgetBytes: request.config.downloadBudgetBytes,
      exclude: request.exclude,
      bandBytes: band.bytes,
      offGpuTable,
    });
    if (!m) return unavailable;
    const got = await getHost();
    if (!got) return unavailable;
    const described = { model: m.id, bytes: downloadBytes(m) };
    if (await got.host.isStored(m)) return { tier: m.tier, availability: /** @type {const} */ ('available'), ...described };
    return { tier: m.tier, availability: loading.has(m.tier) ? /** @type {const} */ ('downloading') : /** @type {const} */ ('downloadable'), ...described };
  }

  return {
    /** Languages the catalog's models declare (English until a catalog says otherwise). */
    get languages() {
      return catalogLanguages ?? ['en'];
    },

    /** Whether the configured catalog is already loaded (a progress consult never fetches it). */
    get catalogLoaded() {
      return catalogList !== null;
    },

    /**
     * The languages of the configured catalog, loading it first: the language check of the first
     * availability() or create() must not see the English default before the catalog arrives (a
     * first request in Portuguese, with a multilingual model in the catalog, would be refused).
     * @param {Readonly<import('../types/config.js').DecisionModelLibraryConfig>} config
     * @returns {Promise<readonly string[]>}
     */
    async languagesOf(config) {
      try {
        const list = await getCatalog(config.catalog);
        return [...new Set(list.flatMap((m) => m.languages))];
      } catch {
        return catalogLanguages ?? ['en'];
      }
    },

    /** Where the engine runs, once it started: "worker", "page" or null (diagnostics). */
    async where() {
      return (await getHost())?.where ?? null;
    },

    /**
     * Diagnostics, outside the Decisions API: where the engine runs, the statistics of each loaded
     * tier (GPU bytes alive: 0 when no tier is loaded) and, when it runs in a worker, what the worker
     * fetched (the page's Resource Timing does not see it).
     */
    async diagnostics() {
      const got = await getHost();
      /** @type {Record<string, any>} */
      const stats = {};
      let gpuLiveBytes = got?.host.stats ? 0 : null;
      for (const tier of loaded) {
        stats[tier] = got?.host.stats ? await got.host.stats(tier) : null;
        if (gpuLiveBytes !== null) gpuLiveBytes += stats[tier]?.liveBytes ?? 0;
      }
      const resources = got?.where === 'worker' && got.host.resources ? await got.host.resources() : [];
      const store = got?.host.storeStats ? await got.host.storeStats() : null;
      const counters = { ...(got?.host.counters ? await got.host.counters() : {}), workerResets };
      return { where: got?.where ?? null, tier: lastTier, band: lastBand ? { ...lastBand, tokens: { ...tokenCaps }, outOfCore: { ...streamed } } : null, stats, gpuLiveBytes, store, counters, resources };
    },

    /** @param {import('../types/backend.js').SelectRequest} request */
    async select(request) {
      let models;
      try {
        models = await getCatalog(request.config.catalog);
      } catch {
        return unavailable;
      }
      lastPreference = request.preference;
      return choose(request, models);
    },

    /**
     * The same choice, over the catalog already loaded: for the RFC-0006 consult, which must not
     * fetch. Null when the catalog has not been loaded yet (the page has never asked the library
     * anything): there is nothing to say without a network.
     * @param {import('../types/backend.js').SelectRequest} request
     * @returns {Promise<{ tier: string, availability: 'unavailable' | 'downloadable' | 'downloading' | 'available', model?: string, bytes?: number } | null>}
     */
    async cachedSelect(request) {
      if (!catalogList) return null;
      return choose(request, catalogList);
    },

    /** @param {{ tier: string, onProgress: (fraction: number) => void }} request */
    async load({ tier, onProgress }) {
      let got = await getHost();
      if (!got) throw Object.assign(new Error('The model is not available on this device.'), { name: 'NotSupportedError' });
      const chosen = await modelOf(tier);
      // Whole on the GPU, or out of core when only that fits (C-07, "capability"); one sequence is
      // capped where the band leaves room (C-08): the arena never takes the model past it.
      const { band, offGpuTable } = bandOf(getConfig());
      const fit = fitOf(chosen, band.bytes, offGpuTable, lastPreference);
      const stream = fit && fit !== 'whole' ? fit : null;
      const cap = bandTokens(chosen, band.bytes, offGpuTable, stream?.slots);
      const m = { ...chosen, ...(cap === null ? {} : { bandTokens: cap }), ...(stream ? { stream } : {}) };
      if (cap !== null) tokenCaps[tier] = Math.min(cap, chosen.maxTokens);
      if (stream) streamed[tier] = stream.slots;
      const stored = await got.host.isStored(chosen);
      progress?.begin?.({ tier, model: chosen.id, bytes: downloadBytes(chosen), stored });
      loading.add(tier);
      let done = false;
      try {
        try {
          await got.host.load(m, (fraction) => {
            progress?.update?.(tier, fraction, stored);
            onProgress(fraction);
          });
        } catch (error) {
          if (!gpuGone(error) || got.where !== 'worker') throw error;
          // The worker's WebGPU went away with the GPU process: a new worker has a new one, and the
          // model comes back from the local storage (A-04).
          workerResets += 1;
          /** @type {any} */ (got.host).terminate?.();
          hostPromise = null;
          loaded.clear();
          got = await getHost();
          if (!got) throw error;
          await got.host.load(m, (fraction) => {
            progress?.update?.(tier, fraction, stored);
            onProgress(fraction);
          });
        }
        done = true;
      } catch (error) {
        progress?.error?.(tier, /** @type {Error} */ (error)?.name || 'Error');
        throw error;
      } finally {
        loading.delete(tier);
        if (done) progress?.complete?.(tier);
      }
      const { host } = got;
      loaded.add(tier);
      lastTier = tier;
      return {
        /** @param {any} question */
        compile: (question) => host.compile(tier, question),
        /** @param {any[]} compiled @param {string} input */
        score: (compiled, input) => host.score(tier, compiled, input),
        unload: () => {
          loaded.delete(tier);
          return host.unload(tier);
        },
      };
    },
  };
}
