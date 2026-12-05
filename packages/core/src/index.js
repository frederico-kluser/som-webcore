// @som-web/core — the public API: the Decisions API (`DecisionModel`), identical to Chrome's.
// Surface: docs/spec/decisions-api-surface.md (T-05). Contract: RFC-0001 (P-02). Backend: the
// decision engine of packages/engine, in a worker where WebGPU is exposed to workers (K-05).

import { createDecisionModelClass } from './decision-model.js';
import { createEngineBackend } from './engine-backend.js';
import { createDownloadProgress } from './progress.js';

export { DEFAULT_CATALOG_URL, loadCatalog, pickTier } from './catalog.js';
export { configure, getConfig } from './config.js';
export { createEngineBackend } from './engine-backend.js';
export { createDecisionModelClass } from './decision-model.js';
export { decodeDecision } from './decode.js';
export { DEFAULT_INTERVAL_MS, MIN_INTERVAL_MS } from './progress.js';

/**
 * The browser's own `DecisionModel`, when the scope exposes one. The library never replaces it:
 * an application that finds it uses it, and the library stays out of the way.
 * @param {object} [scope] the global object to look at (`globalThis` by default)
 * @returns {any}
 */
export function getNativeDecisionModel(scope = globalThis) {
  const candidate = /** @type {{ DecisionModel?: unknown }} */ (scope).DecisionModel;
  return typeof candidate === 'function' ? candidate : undefined;
}

/** The download-progress registry of RFC-0006: filled by the backend and by observeDownload(). */
const progress = createDownloadProgress();

/** The library's backend: the engine (packages/engine) with the catalog of the separate configuration point. */
export const defaultBackend = createEngineBackend({ progress: progress.sink });

/**
 * RFC-0006 §2.1: how much of the download of the model `availability()` would choose has finished,
 * as bytes and as a fraction, with the rate and the remaining time while it runs. It never
 * downloads, never asks for activation and never fetches the catalog.
 */
export const downloadProgress = progress.downloadProgress;

/**
 * RFC-0006 §2.2: calls back with the same snapshot immediately and then at most once per interval,
 * while the download runs (default 250 ms, minimum 100 ms). Returns the function that stops it.
 */
export const watchDownloadProgress = progress.watchDownloadProgress;

/**
 * RFC-0006 §2.3: the `CreateMonitorCallback` for a page that uses the browser's own DecisionModel;
 * it feeds `downloadProgress()` and `watchDownloadProgress()` with the monitor's events.
 */
export const observeDownload = progress.observeDownload;

/**
 * This library's DecisionModel, over the engine and the catalog, even where the browser has its own:
 * for a page that lets the user choose among the catalog's models (configure({ model }), ADR 0019) —
 * the browser's DecisionModel runs only the browser's model.
 */
export const LibraryDecisionModel = createDecisionModelClass(defaultBackend, { progress });

/** The browser's DecisionModel when there is one; otherwise this library's, over the engine (K-05). */
export const DecisionModel = getNativeDecisionModel() ?? LibraryDecisionModel;
