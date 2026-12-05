// The runtime catalog: which models the library may download, from where, and how to check them.
// Part of the separate configuration point (RFC-0001 §5): `configure({ catalog })` replaces it;
// without that call, the library uses the catalog published with the project's demo site.
//
// {
//   "schemaVersion": 1,
//   "models": [{
//     "id": "laya-multilingual", "tier": "laya-multilingual/original", "format": "laya", "languages": ["mul"],
//     "license": { "spdx": "Apache-2.0", "category": "permissive" }, "maxTokens": 8192, "rank": 1,
//     "files": {
//       "config": { "url": "…/config.json", "size": 1938, "sha256": "…" },
//       "agentConfig": { "url": "…/rl_agent_config.json", "size": 472, "sha256": "…" },
//       "tokenizer": { … }, "tokenizerConfig": { … },
//       "weights": { "url": "…/model.safetensors", "size": 643835514, "sha256": "…",
//                    "manifest": { "url": "…/original.manifest.json", "size": …, "sha256": "…" } }
//     }
//   }]
// }
// URLs are resolved against the catalog's own URL. `rank` orders the models from the smallest.
// Formats (ADR 0019): "laya" (the multilingual Laya, the model Google's MediaPipe Decision Maker ships:
// the encoder's config.json as `config`, plus `agentConfig`, its rl_agent_config.json); "crivo"
// (tardellirs/crivo-17m and crivo-68m: config.json with its "decision" block); "glide-encoder"
// (fastino/GLiDE-0.4B) and "glide-decoder" (GLiDE-0.8B and 2B), both with `decisionConfig`
// (decision_config.json) and `readout` (readout.safetensors, the 255-way decision readout).

/** The catalog of the project's demo site (P-13), the default when the application sets none. */
export const DEFAULT_CATALOG_URL = 'https://frederico-kluser.github.io/som-webcore/models/catalog.json';

/**
 * @typedef {{ url: string, size: number, sha256: string }} CatalogFile
 * @typedef {object} CatalogModel
 * @property {string} id
 * @property {string} tier
 * @property {'laya' | 'crivo' | 'glide-encoder' | 'glide-decoder'} format
 * @property {string} [name] the model's display name
 * @property {string} [attribution] the notice its license asks for (GLiDE: "Built with Fastino GLiDE")
 * @property {string[]} languages primary subtags, lower case
 * @property {{ spdx: string, category: 'permissive' | 'non-commercial' | 'custom' }} license
 * @property {number} maxTokens
 * @property {number} rank
 * @property {{ config: CatalogFile, agentConfig?: CatalogFile, decisionConfig?: CatalogFile, readout?: CatalogFile, tokenizer: CatalogFile, tokenizerConfig: CatalogFile, weights: CatalogFile & { manifest: CatalogFile } }} files
 * @property {Residency | null} memory what the model holds on the GPU (C-08), when the catalog says
 * @property {number} [bandTokens] the longest sequence the device's band leaves room for (set at load)
 */

/**
 * GPU bytes of one model, as the engine allocates them (C-08, @som-web/engine residency()); `layer` and
 * `layers` (one layer's matrices and how many) let it run out of core (C-07).
 * @typedef {{ weights: number, table: number, token: number, row: number, fixed: number, layer?: number, layers?: number }} Residency
 */

/** The embedding table stays off the GPU from this size up, when the weights are in the OPFS (C-03). */
export const OFF_GPU_TABLE_BYTES = 64 * 1024 * 1024;
/** The tokens a model must hold within the band to be chosen: a typical decision (C-08). */
export const BAND_CHECK_TOKENS = 512;

/** The model formats this version reads (ADR 0019). */
export const FORMATS = Object.freeze(['laya', 'crivo', 'glide-encoder', 'glide-decoder']);

/** The files each format needs besides config, tokenizer, tokenizerConfig and weights. */
const FORMAT_FILES = Object.freeze({ laya: ['agentConfig'], crivo: [], 'glide-encoder': ['decisionConfig', 'readout'], 'glide-decoder': ['decisionConfig', 'readout'] });

/**
 * Loads and checks a catalog: an object, or the URL of a JSON file. File URLs come back absolute.
 * @param {string | URL | object | undefined} source
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<CatalogModel[]>}
 */
export async function loadCatalog(source, fetcher = globalThis.fetch) {
  let base = typeof location === 'object' && location ? location.href : undefined;
  /** @type {any} */
  let data;
  if (source === undefined || typeof source === 'string' || source instanceof URL) {
    const url = new URL(String(source ?? DEFAULT_CATALOG_URL), base);
    const response = await fetcher(url.href);
    if (!response.ok) throw new Error(`catalog ${url.href}: HTTP ${response.status}`);
    data = await response.json();
    base = url.href;
  } else {
    data = source;
  }
  if (!data || data.schemaVersion !== 1 || !Array.isArray(data.models)) throw new TypeError('the catalog must have schemaVersion 1 and a models array');
  return data.models.map((/** @type {any} */ m) => {
    const file = (/** @type {any} */ f, /** @type {string} */ what) => {
      if (!f || typeof f.url !== 'string' || !Number.isSafeInteger(f.size) || !/^[0-9a-f]{64}$/.test(f.sha256)) throw new TypeError(`catalog: ${m.id} ${what} needs url, size and sha256`);
      // Relative URLs resolve against the catalog's URL (or the page); with neither, they stay as given.
      return { url: base ? new URL(f.url, base).href : f.url, size: f.size, sha256: f.sha256 };
    };
    if (!FORMATS.includes(m.format)) throw new TypeError(`catalog: ${m.id} has format ${m.format}; this version reads ${FORMATS.join(', ')}`);
    /** @type {Residency | null} */
    let memory = null;
    if (m.memory !== undefined && m.memory !== null) {
      const r = m.memory;
      if (!['weights', 'table', 'token', 'row', 'fixed'].every((k) => Number.isSafeInteger(r[k]) && r[k] >= 0) || r.token === 0) {
        throw new TypeError(`catalog: ${m.id} memory needs weights, table, token, row and fixed, in bytes`);
      }
      memory = { weights: r.weights, table: r.table, token: r.token, row: r.row, fixed: r.fixed };
      if (r.layer !== undefined || r.layers !== undefined) {
        if (!Number.isSafeInteger(r.layer) || r.layer <= 0 || !Number.isSafeInteger(r.layers) || r.layers <= 0) throw new TypeError(`catalog: ${m.id} memory.layer and memory.layers must be positive integers`);
        Object.assign(memory, { layer: r.layer, layers: r.layers });
      }
    }
    const extra = Object.fromEntries(/** @type {string[]} */ (FORMAT_FILES[/** @type {keyof typeof FORMAT_FILES} */ (m.format)]).map((key) => [key, file(m.files?.[key], key)]));
    return {
      id: String(m.id),
      tier: String(m.tier ?? m.id),
      format: m.format,
      ...(typeof m.name === 'string' ? { name: m.name } : {}),
      ...(typeof m.attribution === 'string' ? { attribution: m.attribution } : {}),
      languages: (m.languages ?? []).map((/** @type {string} */ l) => String(l).toLowerCase()),
      license: { spdx: String(m.license?.spdx ?? 'NOASSERTION'), category: m.license?.category ?? 'custom' },
      maxTokens: Number(m.maxTokens ?? 8192),
      rank: Number(m.rank ?? 1),
      files: {
        config: file(m.files?.config, 'config'),
        tokenizer: file(m.files?.tokenizer, 'tokenizer'),
        tokenizerConfig: file(m.files?.tokenizerConfig, 'tokenizerConfig'),
        ...extra,
        weights: { ...file(m.files?.weights, 'weights'), manifest: file(m.files?.weights?.manifest, 'weights.manifest') },
      },
      memory,
    };
  });
}

/**
 * GPU bytes a model holds with an arena of `tokens` (C-08), or null when the catalog does not say.
 * Out of core (C-07, `slots`), the layer matrices are a window of that many layers instead of all.
 * @param {CatalogModel} m
 * @param {number} tokens
 * @param {boolean} offGpu the weights live in the OPFS, so a large embedding table stays off the GPU
 * @param {number} [slots] out of core: the layers the window holds
 */
export function residentBytes(m, tokens, offGpu, slots) {
  const r = m.memory;
  if (!r) return null;
  const off = offGpu && r.table >= OFF_GPU_TABLE_BYTES;
  const weights = slots && r.layer && r.layers ? r.weights - (r.layers - Math.min(slots, r.layers)) * r.layer : r.weights;
  return weights + (off ? 0 : r.table) + r.fixed + tokens * (r.token + (off ? r.row : 0));
}

/**
 * How a model runs within a band (C-07, C-08): whole on the GPU when it fits there with a typical
 * decision; else out of core, one layer at a time from the OPFS, when the preference is "capability",
 * the weights are in the OPFS and that fits; else not at all. Without a band, or without the model's
 * residency, whole.
 *
 * With one model the preference no longer chooses among models: it decides only how the same Laya runs
 * — "capability" may go out of core, "speed" and "auto" never do. Where not even the out-of-core
 * window fits, fitOf returns null, so the model is not chosen and availability() answers "unavailable".
 * @param {CatalogModel} m @param {number | undefined} bandBytes @param {boolean} opfs @param {string} preference
 * @returns {{ slots: number } | 'whole' | null}
 */
export function fitOf(m, bandBytes, opfs, preference) {
  if (!bandBytes || !m.memory) return 'whole';
  if (/** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, opfs)) <= bandBytes) return 'whole';
  if (preference !== 'capability' || !opfs || !m.memory.layer) return null;
  return /** @type {number} */ (residentBytes(m, BAND_CHECK_TOKENS, opfs, 1)) <= bandBytes ? { slots: 1 } : null;
}

/**
 * The longest sequence a band leaves room for: the engine caps one sequence there, so that the arena
 * never takes the model past the band (a longer input is a QuotaExceededError). Null without a band
 * or without the model's residency.
 * @param {CatalogModel} m @param {number | undefined} bandBytes @param {boolean} offGpu @param {number} [slots] out of core
 */
export function bandTokens(m, bandBytes, offGpu, slots) {
  const base = residentBytes(m, 0, offGpu, slots);
  if (!bandBytes || base === null) return null;
  const perToken = /** @type {number} */ (residentBytes(m, 1, offGpu, slots)) - base;
  return Math.max(0, Math.floor((bandBytes - base) / perToken));
}

/** Bytes a model downloads (all its files). @param {CatalogModel} m */
export function downloadBytes(m) {
  const f = m.files;
  return f.config.size + (f.agentConfig?.size ?? 0) + (f.decisionConfig?.size ?? 0) + (f.readout?.size ?? 0) + f.tokenizer.size + f.tokenizerConfig.size + f.weights.size + f.weights.manifest.size;
}

/** Whether a model covers every requested language ("mul": a model that covers any). @param {CatalogModel} m @param {readonly string[]} [languages] */
export function covers(m, languages) {
  return !languages?.length || m.languages.includes('mul') || languages.every((l) => m.languages.includes(l));
}

/**
 * The model for a preference (RFC-0001 §2.4), among the models the policy admits, that cover the
 * expected languages and that fit the device's memory band with a typical decision (C-08): "speed"
 * the smallest, "capability" the largest, "auto" the one already loaded, else the smallest. A model
 * whose residency the catalog does not give is not held to the band.
 *
 * Within the default license policy (["permissive"]) the multilingual Laya is the one candidate, and the
 * three preferences choose that same model; what changes is how it runs: "capability" still counts it
 * when it is too large for the band but fits out of core (C-07, fitOf), while "speed" and "auto" never
 * go out of core. Where no model fits it is not chosen (null), and availability() answers
 * "unavailable" instead of risking a dead tab.
 * @param {CatalogModel[]} models
 *
 * With `model` (configure({ model }), ADR 0019), only that catalog id is a candidate: the application
 * chose it; the license policy, the languages, the download budget and the band still apply.
 * @param {{ preference: string, resident: string[], licenses: readonly string[], downloadBudgetBytes?: number, languages?: readonly string[], exclude?: readonly string[], bandBytes?: number, offGpuTable?: boolean, model?: string }} request
 * @returns {CatalogModel | null}
 */
export function pickTier(models, request) {
  const allowed = models
    .filter((m) => !request.model || m.id === request.model)
    .filter((m) => !request.exclude?.includes(m.tier))
    .filter((m) => covers(m, request.languages))
    .filter((m) => request.licenses.includes(m.license.category))
    .filter((m) => request.downloadBudgetBytes === undefined || downloadBytes(m) <= request.downloadBudgetBytes)
    .filter((m) => fitOf(m, request.bandBytes, !!request.offGpuTable, request.preference) !== null)
    .sort((a, b) => a.rank - b.rank);
  if (allowed.length === 0) return null;
  if (request.preference === 'capability') return allowed[allowed.length - 1];
  if (request.preference === 'auto') return allowed.find((m) => request.resident.includes(m.tier)) ?? allowed[0];
  return allowed[0];
}
