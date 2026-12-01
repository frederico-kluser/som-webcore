// @som-web/core — the public API: the Decisions API (`DecisionModel`), identical to Chrome's.
// Surface: docs/spec/decisions-api-surface.md (T-05). Contract: RFC-0001 (P-02). Backend: the
// decision engine of packages/engine, in a worker where WebGPU is exposed to workers (K-05).

import { createDecisionModelClass } from './decision-model.js';
import { createEngineBackend } from './engine-backend.js';

export { DEFAULT_CATALOG_URL, loadCatalog, pickTier } from './catalog.js';
export { configure, getConfig } from './config.js';
export { createEngineBackend } from './engine-backend.js';
export { createDecisionModelClass } from './decision-model.js';
export { decodeDecision } from './decode.js';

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

/** The library's backend: the engine (packages/engine) with the catalog of the separate configuration point. */
export const defaultBackend = createEngineBackend();

/** The browser's DecisionModel when there is one; otherwise this library's, over the engine (K-05). */
export const DecisionModel = getNativeDecisionModel() ?? createDecisionModelClass(defaultBackend);
