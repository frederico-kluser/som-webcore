// The runtime catalog: which models the library may download, from where, and how to check them.
// Part of the separate configuration point (RFC-0001 §5): `configure({ catalog })` replaces it;
// without that call, the library uses the catalog published with the project's demo site.
//
// {
//   "schemaVersion": 1,
//   "models": [{
//     "id": "ts-ettin-17m", "tier": "ts-ettin-17m/q8f16", "format": "ts-ettin", "languages": ["en"],
//     "license": { "spdx": "Apache-2.0", "category": "permissive" }, "maxTokens": 8192, "rank": 1,
//     "files": {
//       "config": { "url": "…/config.json", "size": 2648, "sha256": "…" },
//       "tokenizer": { … }, "tokenizerConfig": { … },
//       "weights": { "url": "…/q8f16.safetensors", "size": 21789172, "sha256": "…",
//                    "manifest": { "url": "…/q8f16.manifest.json", "size": …, "sha256": "…" } }
//     }
//   }]
// }
// URLs are resolved against the catalog's own URL. `rank` orders the tiers from the smallest.
// Formats: "ts-ettin" (dinah.py checkpoints) and "laya" (convaiinnovations/laya: the encoder's
// config.json as `config`, plus `agentConfig`, its rl_agent_config.json with the temperatures).

/** The catalog of the project's demo site (P-13), the default when the application sets none. */
export const DEFAULT_CATALOG_URL = 'https://frederico-kluser.github.io/som-webcore/models/catalog.json';

/**
 * @typedef {{ url: string, size: number, sha256: string }} CatalogFile
 * @typedef {object} CatalogModel
 * @property {string} id
 * @property {string} tier
 * @property {string} format
 * @property {string[]} languages primary subtags, lower case
 * @property {{ spdx: string, category: 'permissive' | 'non-commercial' | 'custom' }} license
 * @property {number} maxTokens
 * @property {number} rank
 * @property {{ config: CatalogFile, agentConfig?: CatalogFile, tokenizer: CatalogFile, tokenizerConfig: CatalogFile, weights: CatalogFile & { manifest: CatalogFile } }} files
 */

/** The model formats this version reads. */
export const FORMATS = Object.freeze(['ts-ettin', 'laya']);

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
    return {
      id: String(m.id),
      tier: String(m.tier ?? m.id),
      format: m.format,
      languages: (m.languages ?? []).map((/** @type {string} */ l) => String(l).toLowerCase()),
      license: { spdx: String(m.license?.spdx ?? 'NOASSERTION'), category: m.license?.category ?? 'custom' },
      maxTokens: Number(m.maxTokens ?? 8192),
      rank: Number(m.rank ?? 1),
      files: {
        config: file(m.files?.config, 'config'),
        tokenizer: file(m.files?.tokenizer, 'tokenizer'),
        ...(m.format === 'laya' ? { agentConfig: file(m.files?.agentConfig, 'agentConfig') } : {}),
        tokenizerConfig: file(m.files?.tokenizerConfig, 'tokenizerConfig'),
        weights: { ...file(m.files?.weights, 'weights'), manifest: file(m.files?.weights?.manifest, 'weights.manifest') },
      },
    };
  });
}

/** Bytes a model downloads (all its files). @param {CatalogModel} m */
export function downloadBytes(m) {
  const f = m.files;
  return f.config.size + (f.agentConfig?.size ?? 0) + f.tokenizer.size + f.tokenizerConfig.size + f.weights.size + f.weights.manifest.size;
}

/** Whether a model covers every requested language ("mul": a model that covers any). @param {CatalogModel} m @param {readonly string[]} [languages] */
export function covers(m, languages) {
  return !languages?.length || m.languages.includes('mul') || languages.every((l) => m.languages.includes(l));
}

/**
 * The tier for a preference (RFC-0001 §2.4), among the models the policy admits and that cover the
 * expected languages: "speed" the smallest, "capability" the largest, "auto" the one already loaded,
 * else the smallest. (The measured device budget joins in C-08 and B-07.)
 * @param {CatalogModel[]} models
 * @param {{ preference: string, resident: string[], licenses: readonly string[], downloadBudgetBytes?: number, languages?: readonly string[], exclude?: readonly string[] }} request
 * @returns {CatalogModel | null}
 */
export function pickTier(models, request) {
  const allowed = models
    .filter((m) => !request.exclude?.includes(m.tier))
    .filter((m) => covers(m, request.languages))
    .filter((m) => request.licenses.includes(m.license.category))
    .filter((m) => request.downloadBudgetBytes === undefined || downloadBytes(m) <= request.downloadBudgetBytes)
    .sort((a, b) => a.rank - b.rank);
  if (allowed.length === 0) return null;
  if (request.preference === 'capability') return allowed[allowed.length - 1];
  if (request.preference === 'auto') return allowed.find((m) => request.resident.includes(m.tier)) ?? allowed[0];
  return allowed[0];
}
