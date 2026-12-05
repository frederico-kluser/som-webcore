// The models of the playground's picker, as pure functions (tested in test/models.test.js): what the
// page says about each model the server serves — name, download, languages, licence, the GPU memory it
// needs and whether this device's budget holds it — and what the page asks of the library when the
// user picks one: `configure({ model, licenses, memoryBudgetBytes })`.
//
// The memory numbers are the library's own: `residentBytes()` and `fitOf()` of
// packages/core/src/catalog.js at BAND_CHECK_TOKENS (a typical decision), and the device band of
// packages/core/src/band.js — the same rules `availability()` applies, so the picker and the API never
// disagree. The package entry does not export them (only DEFAULT_CATALOG_URL, loadCatalog and pickTier),
// so the page imports the two modules by path; both are pure, with no imports of their own.
//
// The interface of the demo is in English: every text here is English.

import { BAND_CHECK_TOKENS, covers, fitOf, residentBytes } from '../../../packages/core/src/catalog.js';
import { deviceBand } from '../../../packages/core/src/band.js';
import { formatBytes } from './format.js';

export { BAND_CHECK_TOKENS, deviceBand };

const MiB = 1024 * 1024;

/** The licence categories of the library's policy (packages/core/src/config.js). */
export const ALL_LICENSES = Object.freeze(['permissive', 'non-commercial', 'custom']);

/** The localStorage key where the library keeps the tiers it leaves out for a week (packages/core/src/fallback.js). */
export const DEMOTED_KEY = 'som-webcore:demoted';
/** How long the library leaves a demoted tier out (fallback.js, KEEP_MS). */
export const DEMOTED_MS = 7 * 24 * 60 * 60 * 1000;

/** Display names of the SPDX ids of the catalog. */
const LICENSE_NAMES = Object.freeze({
  'Apache-2.0': 'Apache-2.0',
  MIT: 'MIT',
  'CC-BY-NC-4.0': 'CC BY-NC 4.0',
  'LicenseRef-Fastino-Community': 'Fastino Community License',
});

/** Language names for the catalog's primary subtags, without depending on the browser's Intl data. */
const LANGUAGE_NAMES = Object.freeze({ en: 'English', pt: 'Portuguese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian' });

/**
 * The English twin of each pt-BR example (schema.js), for a model that reads English only.
 * @type {Readonly<Record<string, string>>}
 */
export const ENGLISH_TWIN = Object.freeze({ atendimento: 'support', saude: 'healthcare', comercio: 'commerce', informal: 'casual' });

/**
 * @typedef {{ id: string, tier: string, name?: string, label?: string, attribution?: string | null, format?: string,
 *   languages: string[], license: { spdx: string, category: string }, maxTokens?: number | null,
 *   memory: { weights: number, table: number, token: number, row: number, fixed: number, layer?: number, layers?: number } | null,
 *   bytes: number, weightsSha256?: string, repo?: string | null, revision?: string | null }} ServedModel
 */

/** The name the page shows. @param {ServedModel | null | undefined} model */
export function nameOf(model) {
  if (!model) return 'the model';
  return model.name || model.label || model.id;
}

/** The models the server serves, in its order. @param {any} session @returns {ServedModel[]} */
export function servedModels(session) {
  const list = session?.model?.models;
  return Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string') : [];
}

/** The models of the catalog the server could not serve (not in the cache), with the fix. @param {any} session */
export function skippedModels(session) {
  const list = session?.model?.skipped;
  return Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string') : [];
}

/**
 * The model the page opens with when nothing else is asked: the server's default, else the first
 * permissive one (what the library's default policy, `licenses: ['permissive']`, would pick), else
 * the first. @param {ServedModel[]} models @param {string | null | undefined} [preferred]
 */
export function defaultModelId(models, preferred) {
  if (preferred && models.some((m) => m.id === preferred)) return preferred;
  return (models.find((m) => m.license?.category === 'permissive') ?? models[0])?.id ?? null;
}

/**
 * The model of the page address (`?model=<id>`): the requested one when the server serves it, else
 * the default, with a notice that says why.
 * @param {string} search location.search
 * @param {ServedModel[]} models
 * @param {Array<{ id: string, command?: string }>} skipped
 * @param {string | null} fallback
 * @returns {{ id: string | null, requested: string | null, notice: string | null }}
 */
export function modelFromSearch(search, models, skipped, fallback) {
  const requested = new URLSearchParams(search || '').get('model');
  if (!requested) return { id: fallback, requested: null, notice: null };
  if (models.some((m) => m.id === requested)) return { id: requested, requested, notice: null };
  const fallbackName = nameOf(models.find((m) => m.id === fallback));
  const missing = skipped.find((m) => m.id === requested);
  if (missing) {
    return {
      id: fallback,
      requested,
      notice: `The link asks for ${requested}, which is not in this computer's model cache (run ${missing.command ?? `python3 tools/fetch_model.py ${requested}`} and restart the demo). Showing ${fallbackName} instead.`,
    };
  }
  return { id: fallback, requested, notice: `The link asks for a model this demo does not serve (${requested}). Showing ${fallbackName} instead.` };
}

/**
 * The page address with the chosen model in `?model=`, keeping every other parameter and the hash
 * (the share link of the schema lives there). @param {string} href @param {string} id
 */
export function urlWithModel(href, id) {
  const url = new URL(href);
  url.searchParams.set('model', id);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The licence categories the library must admit for a model: the default policy is `['permissive']`;
 * Crivo needs `non-commercial` and GLiDE `custom` as well (ADR 0019). @param {ServedModel} model
 */
export function licensesFor(model) {
  const category = model?.license?.category;
  if (!category || category === 'permissive' || !ALL_LICENSES.includes(category)) return ['permissive'];
  return ['permissive', category];
}

/** Whether the model is one of Fastino's GLiDE models (its licence asks for the "Built with Fastino GLiDE" notice). @param {ServedModel} model */
function isGlide(model) {
  return /^glide-/.test(model?.id ?? '') || /^Built with Fastino GLiDE/.test(model?.attribution ?? '');
}

/**
 * The licence as the picker writes it: the name, and the one line a user must know before using it.
 * @param {ServedModel} model
 * @returns {{ name: string, category: string, note: string, tone: 'neutral' | 'caution' }}
 */
export function licenseInfo(model) {
  const spdx = String(model?.license?.spdx ?? 'NOASSERTION');
  const category = String(model?.license?.category ?? 'custom');
  const name = LICENSE_NAMES[/** @type {keyof typeof LICENSE_NAMES} */ (spdx)] ?? spdx.replace(/^LicenseRef-/, '').replace(/-/g, ' ');
  if (category === 'permissive') return { name, category, note: 'Commercial use allowed', tone: 'neutral' };
  if (category === 'non-commercial') return { name, category, note: 'Non-commercial use only', tone: 'caution' };
  if (isGlide(model)) {
    return {
      name,
      category,
      note: 'Commercial use must show “Built with Fastino GLiDE”; production use above US$10M of yearly revenue needs an agreement with Fastino',
      tone: 'caution',
    };
  }
  return { name, category, note: 'Custom licence: read the model card before using it', tone: 'caution' };
}

/**
 * The primary language subtags a document expects (`expectedInputs[].languages`), lower case and
 * unique; empty when it declares none (any model covers it). @param {any[]} expectedInputs
 */
export function documentLanguages(expectedInputs) {
  const tags = (Array.isArray(expectedInputs) ? expectedInputs : []).flatMap((expected) => (Array.isArray(expected?.languages) ? expected.languages : []));
  return [...new Set(tags.map((tag) => String(tag).split('-')[0].toLowerCase()).filter(Boolean))];
}

/** A language subtag in English words. @param {string} tag */
export function languageName(tag) {
  if (tag === 'mul') return 'many languages';
  return LANGUAGE_NAMES[/** @type {keyof typeof LANGUAGE_NAMES} */ (tag)] ?? tag;
}

/** What a model reads, as the picker writes it: `Multilingual` or `English only`. @param {ServedModel} model */
export function languagesLabel(model) {
  const languages = Array.isArray(model?.languages) ? model.languages : [];
  if (languages.includes('mul')) return 'Multilingual';
  if (languages.length === 0) return 'Languages not declared';
  const names = languages.map(languageName);
  return names.length === 1 ? `${names[0]} only` : names.join(', ');
}

/** A list of languages in words: `Portuguese`, `Portuguese and English`. @param {string[]} languages */
export function languageList(languages) {
  const names = languages.map(languageName);
  if (names.length <= 1) return names[0] ?? 'any language';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Whether the model reads every language the document expects (the library's own rule). @param {ServedModel} model @param {string[]} languages */
export function coversLanguages(model, languages) {
  return covers(/** @type {any} */ ({ languages: Array.isArray(model?.languages) ? model.languages : [] }), languages);
}

/** Whether the model reads its embedding rows from the stored weights, so it needs the OPFS (GLiDE 0.8B and 2B). @param {ServedModel} model */
export function needsOpfs(model) {
  return model?.format === 'glide-decoder';
}

/**
 * How the chosen model reaches its probabilities, in one sentence per family — from the engine's own
 * notes (packages/engine/src/models/laya.js, crivo.js and glide.js) and ADR 0019. Every family reads
 * the message once per question, in one pass. @param {ServedModel | null} model
 */
export function howItDecides(model) {
  const name = nameOf(model);
  switch (model?.format) {
    case 'crivo':
      return `${name} is a Crivo model: for each question, an Ettin (ModernBERT) cross-encoder reads the question, the message and every option together, and a small head scores each option at its marker; a softmax turns the scores into one probability per option.`;
    case 'glide-encoder':
    case 'glide-decoder':
      return `${name} is a GLiDE model: each question becomes one prompt that ends in "Answer: (", read by ${model?.format === 'glide-decoder' ? 'a Qwen3.5 hybrid decoder' : 'an Ettin encoder'}, and a 255-way readout trained for decisions turns that last position into one probability per option — nothing is generated.`;
    default:
      return `${name} is a Laya model: for each question, a ModernBERT encoder reads the question, every option and the message together, and a decision head scores each option at its marker; the scores become one probability per option.`;
  }
}

/**
 * The hint of a question for the chosen model, or null. Crivo's yes/no type ("noul") scores a
 * statement — its model card defines it as the probability that the claim in the instructions is
 * true — so a yes/no question reads better there written as the claim. Only Crivo and only yes/no:
 * every other model and type shows nothing, and the page never rewrites the text.
 * @param {ServedModel | null} model @param {string} type
 */
export function statementHint(model, type) {
  if (model?.format !== 'crivo' || type !== 'boolean') return null;
  return 'Crivo checks a statement, not a question: write the claim, for example "The customer is asking for their money back."';
}

/**
 * What an error of the library means for the chosen model, and what to do next — by the error's name
 * and, for the two QuotaExceededErrors, its message: the storage one (the library's own check, or the
 * browser's) is about room on the device; the engine's one is about tokens (an input too long).
 * @param {{ name?: string, message?: string } | null} error @param {ServedModel | null} model
 * @returns {{ title: string, steps: string[] }}
 */
export function errorAdvice(error, model) {
  const name = nameOf(model);
  const message = String(error?.message ?? '');
  if (error?.name === 'NotSupportedError' && /OPFS/.test(message)) {
    return {
      title: `${name} needs the Origin Private File System (OPFS)`,
      steps: [
        'It reads its embedding rows from the stored weights at any offset, and this browser refused that access.',
        'Use a current Chrome, Edge or Safari outside a private window, or pick Laya, Crivo or GLiDE 0.4B.',
      ],
    };
  }
  if (error?.name === 'GPUOutOfMemoryError') {
    return {
      title: `${name} ran out of GPU memory on this device`,
      steps: [
        'The library leaves this model out on this device for 7 days, so the next try does not crash the tab.',
        'Pick a smaller model in the model list.',
      ],
    };
  }
  if (error?.name === 'QuotaExceededError' && /storage/i.test(message)) {
    const size = Number.isFinite(model?.bytes) ? ` (${formatBytes(Number(model?.bytes))})` : '';
    return {
      title: `There is no room for ${name} in this browser's storage`,
      steps: [
        `The model is stored once${size}, so that it decides without the network.`,
        'Free some disk space or leave the private window, then check again — or pick a smaller model.',
      ],
    };
  }
  if (error?.name === 'QuotaExceededError') {
    return {
      title: 'The message does not fit what the model can read here',
      steps: ['Shorten the message, or use fewer or shorter questions and options.'],
    };
  }
  if (error?.name === 'NetworkError') {
    return {
      title: 'The demo server did not answer',
      steps: ['Start it again with npm run playground and reload the page.'],
    };
  }
  return {
    title: `Could not prepare ${name}`,
    steps: [
      'Reload the page; the demo server has to be running (npm run playground).',
      'Check the demo terminal: the model must be in the local cache and verified by SHA-256.',
    ],
  };
}

/** Whether this browser gives the page the OPFS (`navigator.storage.getDirectory`). @param {any} [nav] */
export function hasOpfs(nav = globalThis.navigator) {
  return typeof nav?.storage?.getDirectory === 'function';
}

/**
 * The GPU bytes the model needs for a typical decision (BAND_CHECK_TOKENS tokens), as the library
 * counts them: weights, the embedding table unless the OPFS keeps a large one off the GPU, the fixed
 * buffers and the per-token arena. Null when the catalog does not say.
 * @param {ServedModel} model @param {boolean} opfs
 */
export function memoryNeed(model, opfs) {
  if (!model?.memory) return null;
  return residentBytes(/** @type {any} */ (model), BAND_CHECK_TOKENS, opfs);
}

/**
 * Whether the device's band holds the model, by the library's rule for the page's preference
 * ("auto": the whole model at BAND_CHECK_TOKENS). @param {ServedModel} model @param {number} bandBytes @param {boolean} opfs
 */
export function fitsBand(model, bandBytes, opfs) {
  return fitOf(/** @type {any} */ (model), bandBytes, opfs, 'auto') !== null;
}

/**
 * The memory budget of an explicit "Run anyway": the model's need, rounded up to a MiB, handed to
 * `configure({ memoryBudgetBytes })` so the library loads it over the device's band. Null when the
 * catalog gives no numbers. @param {ServedModel} model @param {boolean} opfs
 */
export function runAnywayBudget(model, opfs) {
  const need = memoryNeed(model, opfs);
  if (need === null || !Number.isFinite(need) || need <= 0) return null;
  const budget = Math.ceil(need / MiB) * MiB;
  return Number.isSafeInteger(budget) ? budget : null;
}

/** The rule of the device band in words. @param {string | null | undefined} rule */
export function bandRuleText(rule) {
  switch (rule) {
    case 'ios': return 'the iPhone and iPad rule';
    case 'android': return 'the Android rule, without the device memory';
    case 'android-device-memory': return 'a quarter of the device memory, on Android';
    case 'desktop': return 'the computer rule, without the device memory';
    case 'desktop-device-memory': return 'half of the device memory, on a computer';
    case 'config': return 'set by the page';
    default: return 'the library rule';
  }
}

/**
 * The tiers the library leaves out on this device (an earlier load ran out of GPU memory, or the tab
 * died loading it), from its record in localStorage; expired entries do not count.
 * @param {{ getItem(key: string): string | null } | null | undefined} storage
 * @param {number} [now]
 * @returns {Set<string>}
 */
export function demotedTiers(storage, now = Date.now()) {
  try {
    const raw = storage?.getItem(DEMOTED_KEY);
    const record = raw ? JSON.parse(raw) : null;
    if (!record || typeof record !== 'object') return new Set();
    return new Set(Object.entries(record).filter(([, at]) => Number.isFinite(Number(at)) && now - Number(at) < DEMOTED_MS).map(([tier]) => tier));
  } catch {
    return new Set();
  }
}

/**
 * Lets the library try a demoted tier again: removes it from the record (the page then reloads,
 * because the library reads the record once per page).
 * @param {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void } | null | undefined} storage
 * @param {string} tier
 */
export function forgetDemotion(storage, tier) {
  try {
    const raw = storage?.getItem(DEMOTED_KEY);
    const record = raw ? JSON.parse(raw) : {};
    if (!record || typeof record !== 'object' || !(tier in record)) return false;
    delete record[tier];
    if (Object.keys(record).length === 0) storage?.removeItem(DEMOTED_KEY);
    else storage?.setItem(DEMOTED_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/**
 * Everything the picker shows about one model on this device.
 * @param {ServedModel} model
 * @param {{ bandBytes: number, opfs: boolean, languages: string[], stored?: string, demoted?: Set<string> }} context
 */
export function describeModel(model, { bandBytes, opfs, languages, stored = 'unknown', demoted = new Set() }) {
  const need = memoryNeed(model, opfs);
  const fits = fitsBand(model, bandBytes, opfs);
  const license = licenseInfo(model);
  const reads = coversLanguages(model, languages);
  const opfsMissing = needsOpfs(model) && !opfs;
  /** @type {Array<{ id: string, tone: 'caution' | 'critical' | 'neutral', text: string }>} */
  const notes = [];
  if (opfsMissing) notes.push({ id: 'opfs', tone: 'critical', text: 'Needs the OPFS, which this browser does not give the page' });
  if (demoted.has(model.tier)) notes.push({ id: 'demoted', tone: 'critical', text: 'Ran out of memory here before: the library leaves it out for 7 days' });
  if (!fits) notes.push({ id: 'memory', tone: 'caution', text: `Needs more GPU memory than this device's budget (${formatBytes(bandBytes)})` });
  if (!reads) notes.push({ id: 'language', tone: 'neutral', text: `Does not read ${languageList(languages.filter((tag) => !coversLanguages(model, [tag])))}: use English questions` });
  return {
    id: model.id,
    name: nameOf(model),
    download: formatBytes(model.bytes),
    languages: languagesLabel(model),
    license,
    memory: need === null ? null : formatBytes(need),
    memoryBytes: need,
    fits,
    reads,
    opfsMissing,
    stored,
    notes,
  };
}
