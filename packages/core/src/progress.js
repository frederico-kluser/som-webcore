// The download-progress extensions of RFC-0006 (docs/rfcs/0006-progresso-do-download.md): how much of
// the model download has finished, sampled at intervals, with and without the browser's own
// DecisionModel. Outside the Decisions API surface (docs/spec/decisions-api-surface.md, section 9):
// module exports, never members of the global DecisionModel, of the class or of its options.
//
// Where the numbers come from:
//   - the library's path: the engine backend reports the download of the model files as it streams
//     them to the local store (fractions of the total the catalog gives), and this module keeps the
//     per-page registry with bytes, rate and remaining time. When no download is running, the registry
//     and the backend's choice among the catalog already loaded answer the snapshot;
//   - the page with the native DecisionModel: the application hands the browser's CreateMonitor to
//     observeDownload(), and the downloadprogress events feed the same registry (fractions only: the
//     browser does not say how many bytes).
//
// Consulting never downloads: it reads the registry and the catalog already loaded, never a fetch.
// No timer survives stop(), the abort of the signal or pagehide.

import { convertOptions, languageTags, unsupportedReason, validateQuestions } from './validate.js';

/** @import { DownloadBytes, DownloadProgress } from '../types/download-progress.js' */
/** @import { NormalizedOptions } from './validate.js' */

/** The shortest interval watchDownloadProgress() uses (RFC-0006 §2.2). */
export const MIN_INTERVAL_MS = 100;
/** The default interval of watchDownloadProgress(). */
export const DEFAULT_INTERVAL_MS = 250;

/**
 * The registry of one page: one entry per model tier, plus the native monitor's single entry.
 * @typedef {object} Entry
 * @property {string} tier
 * @property {string | null} model
 * @property {number} total bytes of the model files; 0 when unknown (the native monitor)
 * @property {number} loaded bytes stored (library) or the fraction (native, total = 1)
 * @property {'downloading' | 'complete' | 'error'} state
 * @property {string | undefined} error
 * @property {number} lastAt
 * @property {number} lastLoaded
 * @property {number | undefined} rate bytes per second of the last samples
 */

/** The choice of the backend over the catalog already loaded; null when the catalog is not loaded. @typedef {{ tier: string, availability: 'unavailable' | 'downloadable' | 'downloading' | 'available', model?: string, bytes?: number } | null} Selection */

/**
 * @typedef {object} Binding
 * @property {(opts: NormalizedOptions, tags: string[]) => Promise<Selection>} selectedCached the choice for these options over the loaded catalog
 * @property {() => readonly string[]} languages the languages the loaded catalog covers
 * @property {() => boolean} catalogLoaded whether the catalog is already loaded (never fetch for a consult)
 */

const clamp01 = (/** @type {number} */ n) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/** @returns {DownloadProgress} */
const idle = () => ({ state: 'none', fraction: 0, bytes: null, model: null });

/** @param {Entry} entry @returns {DownloadProgress} */
function snapshotOf(entry) {
  const native = entry.total === 1 && entry.model === null;
  /** @type {DownloadBytes | null} */
  const bytes = native
    ? null
    : { loaded: Math.min(entry.loaded, entry.total), total: entry.total };
  /** @type {DownloadProgress} */
  const out = {
    state: entry.state,
    fraction: native
      ? clamp01(entry.loaded)
      : entry.total > 0 ? clamp01(entry.loaded / entry.total) : 0,
    bytes,
    model: entry.model,
  };
  if (entry.state === 'downloading' && out.bytes && entry.rate !== undefined && entry.rate > 0) {
    out.bytesPerSecond = entry.rate;
    out.remainingMs = Math.round((out.bytes.total - out.bytes.loaded) / entry.rate * 1000);
  }
  if (entry.state === 'error' && entry.error) out.error = entry.error;
  return out;
}

/**
 * Creates the page's download-progress registry and the three RFC-0006 exports.
 *
 * `bind()` is called by the library when it builds its DecisionModel class (the catalog's path);
 * without it — a page that uses the browser's native DecisionModel — the registry is fed only by
 * observeDownload(), and a consult answers `"none"` until a monitor arrives.
 */
export function createDownloadProgress() {
  /** @type {Map<string, Entry>} */
  const entries = new Map();
  /** @type {Set<{ stop: () => void }>} */
  const watchers = new Set();
  /** @type {Binding | null} */
  let binding = null;
  let listensPagehide = false;

  /** The native monitor's single entry. */
  const nativeEntry = () => {
    const found = entries.get('native');
    let entry = found;
    if (!entry) {
      entry = { tier: 'native', model: null, total: 1, loaded: 0, state: 'downloading', error: undefined, lastAt: 0, lastLoaded: 0, rate: undefined };
      entries.set('native', entry);
    }
    return entry;
  };

  const stopAll = () => {
    for (const watcher of [...watchers]) watcher.stop();
  };

  const listenPagehide = () => {
    if (listensPagehide || typeof globalThis.addEventListener !== 'function') return;
    listensPagehide = true;
    globalThis.addEventListener('pagehide', stopAll);
  };

  /**
   * The snapshot for these options, from the registry and the loaded catalog (never a fetch).
   * @param {NormalizedOptions} opts
   * @param {string[]} tags
   * @returns {Promise<DownloadProgress>}
   */
  async function snapshotFor(opts, tags) {
    if (!binding) {
      const native = entries.get('native');
      return native ? snapshotOf(native) : idle();
    }
    const bound = binding;
    if (!bound.catalogLoaded()) return idle();
    if (unsupportedReason(opts, tags, bound.languages())) return idle();
    const selection = await bound.selectedCached(opts, tags);
    if (!selection || selection.availability === 'unavailable') return idle();
    const entry = selection.tier === 'native' ? nativeEntry() : entries.get(selection.tier);
    if (entry) return snapshotOf(entry);
    if (selection.availability === 'available') {
      const total = selection.bytes ?? 0;
      return { state: 'complete', fraction: 1, bytes: { loaded: total, total }, model: selection.model ?? null };
    }
    return idle();
  }

  /**
   * The interval of watchDownloadProgress(): the default, the minimum, or a RangeError.
   * @param {unknown} value
   */
  function intervalOf(value) {
    if (value === undefined) return DEFAULT_INTERVAL_MS;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError('intervalMs must be a non-negative finite number');
    }
    return Math.max(MIN_INTERVAL_MS, Math.floor(value));
  }

  /**
   * @param {unknown} options
   * @returns {{ opts: NormalizedOptions, tags: string[], intervalMs: number, signal: AbortSignal | undefined }}
   */
  function watchOptions(options) {
    if (options === null || typeof options !== 'object') throw new TypeError("Failed to execute 'watchDownloadProgress' on '@som-web/core': The provided value is not of type 'object'.");
    const o = /** @type {{ intervalMs?: unknown, signal?: unknown }} */ (options);
    const intervalMs = intervalOf(o.intervalMs);
    const signal = o.signal;
    if (signal !== undefined && !(signal instanceof AbortSignal)) {
      throw new TypeError("Failed to execute 'watchDownloadProgress' on '@som-web/core': Failed to convert value to 'AbortSignal'.");
    }
    const opts = convertOptions(options, 'availability');
    validateQuestions(opts.questions, false, 'availability');
    const tags = languageTags(opts, 'availability');
    return { opts, tags, intervalMs, signal: /** @type {AbortSignal | undefined} */ (signal) };
  }

  return {
    /** The sink of the engine backend (library path): download bytes as they are stored. */
    sink: {
      /** @param {{ tier: string, model: string, bytes: number, stored: boolean }} file */
      begin(file) {
        const previous = entries.get(file.tier);
        if (file.stored) {
          entries.set(file.tier, { tier: file.tier, model: file.model, total: file.bytes, loaded: file.bytes, state: 'complete', error: undefined, lastAt: Date.now(), lastLoaded: file.bytes, rate: undefined });
        } else {
          // A new download of a model whose entry was complete or failed: start it over.
          entries.set(file.tier, { tier: file.tier, model: file.model, total: file.bytes, loaded: Math.min(previous?.loaded ?? 0, file.bytes), state: 'downloading', error: undefined, lastAt: Date.now(), lastLoaded: 0, rate: undefined });
        }
      },
      /**
       * The engine host's fraction: download up to 0.9 of it, the GPU load after (see engine-host.js).
       * @param {string} tier @param {number} fraction @param {boolean} stored
       */
      update(tier, fraction, stored) {
        if (stored) return;
        const entry = entries.get(tier);
        if (!entry || entry.state !== 'downloading') return;
        // The download ends at the engine host's 0.9 (its download share); the rest is the model load.
        const downloaded = fraction >= 0.9 ? 1 : fraction / 0.9;
        const now = Date.now();
        if (downloaded >= 1) {
          entry.loaded = entry.total;
          entry.state = 'complete';
          entry.rate = undefined;
          return;
        }
        entry.loaded = Math.round(clamp01(downloaded) * entry.total);
        const elapsed = now - entry.lastAt;
        if (entry.lastAt > 0 && elapsed >= 50) {
          const sample = ((entry.loaded - entry.lastLoaded) * 1000) / elapsed;
          entry.rate = entry.rate === undefined ? sample : 0.6 * entry.rate + 0.4 * sample;
          entry.lastAt = now;
          entry.lastLoaded = entry.loaded;
        }
      },
      /** @param {string} tier */
      complete(tier) {
        const entry = entries.get(tier);
        if (!entry) return;
        entry.loaded = entry.total;
        entry.state = 'complete';
        entry.rate = undefined;
      },
      /** @param {string} tier @param {string} name */
      error(tier, name) {
        const entry = entries.get(tier);
        if (!entry) return;
        entry.state = 'error';
        entry.error = name;
        entry.rate = undefined;
      },
    },

    /**
     * Makes the library's catalog path available to the exports (called once by the class).
     * @param {Binding} next
     */
    bind(next) {
      binding = next;
    },

    /**
     * RFC-0006 §2.1: the snapshot for the model `availability()` would choose, with its options and
     * its validation. It never downloads, never asks for activation and never fetches the catalog.
     * @param {unknown} [options]
     * @returns {Promise<DownloadProgress>}
     */
    async downloadProgress(options = {}) {
      const opts = convertOptions(options, 'availability');
      validateQuestions(opts.questions, false, 'availability');
      const tags = languageTags(opts, 'availability');
      return snapshotFor(opts, tags);
    },

    /**
     * RFC-0006 §2.2: calls back with the snapshot immediately and then at most once per interval while
     * the state is "downloading"; stops on "complete", on "error", on the signal, on pagehide or when
     * the returned function is called. No timer survives.
     * @param {(progress: DownloadProgress) => unknown} callback
     * @param {unknown} [options]
     * @returns {() => void}
     */
    watchDownloadProgress(callback, options = {}) {
      if (typeof callback !== 'function') throw new TypeError("Failed to execute 'watchDownloadProgress' on '@som-web/core': The provided value is not a function.");
      const { opts, tags, intervalMs, signal } = watchOptions(options);
      listenPagehide();
      /** @type {ReturnType<typeof setInterval> | null} */
      let timer = null;
      let stopped = false;
      /** @type {string | null} */ let tier = null;
      let lastFraction = -1;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        if (timer !== null) clearInterval(timer);
        timer = null;
        watchers.delete(record);
      };
      const record = { stop };
      watchers.add(record);
      const deliver = (/** @type {DownloadProgress} */ snapshot) => {
        if (stopped) return;
        if (snapshot.state === 'downloading' && snapshot.fraction < lastFraction) return; // never goes back
        lastFraction = snapshot.fraction;
        callback(snapshot);
      };
      if (signal?.aborted) {
        stop();
        return stop;
      }
      signal?.addEventListener('abort', stop, { once: true });
      void (async () => {
        if (binding && binding.catalogLoaded()) {
          const selection = await binding.selectedCached(opts, tags);
          tier = selection?.tier ?? null;
        }
        const first = await snapshotFor(opts, tags);
        if (stopped) return;
        deliver(first);
        if (first.state !== 'downloading' || tier === null) {
          stop();
          return;
        }
        timer = setInterval(() => {
          const entry = tier === null ? undefined : entries.get(tier);
          const next = entry ? snapshotOf(entry) : idle();
          deliver(next);
          if (next.state !== 'downloading') stop();
        }, intervalMs);
      })();
      return stop;
    },

    /**
     * RFC-0006 §2.3: the `CreateMonitorCallback` a page with the browser's DecisionModel passes to
     * `create()`; the monitor's events feed downloadProgress() and watchDownloadProgress().
     * @param {EventTarget} monitor
     */
    observeDownload(monitor) {
      if (!monitor || typeof monitor.addEventListener !== 'function') {
        throw new TypeError("Failed to execute 'observeDownload' on '@som-web/core': The provided value is not a 'CreateMonitor'.");
      }
      monitor.addEventListener('downloadprogress', (event) => {
        const data = /** @type {{ loaded?: number, total?: number }} */ (event);
        const total = Number(data.total) > 0 ? Number(data.total) : 1;
        const fraction = clamp01(Number(data.loaded) / total);
        const entry = nativeEntry();
        if (entry.state === 'complete') return;
        entry.loaded = fraction * entry.total;
        entry.state = fraction >= 1 ? 'complete' : 'downloading';
      });
    },

    /** Diagnostics (not part of RFC-0006): the entries of this page. */
    stats() {
      return [...entries.values()].map((entry) => ({ tier: entry.tier, model: entry.model, state: entry.state, loaded: entry.loaded, total: entry.total }));
    },
  };
}
