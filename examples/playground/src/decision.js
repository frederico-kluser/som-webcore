// The Decisions API side of the demo (R-05, extended by R-06, R-07 and the model picker): exactly the
// calls the project publishes, on the library's own DecisionModel (`LibraryDecisionModel`) over the
// engine and the catalog the local server builds from the model cache.
//
// The user picks the model. The page asks the library for it with the separate configuration point —
// `configure({ model, licenses, memoryBudgetBytes })` — and never through the browser's own
// DecisionModel: Chrome's class runs only Chrome's model, so a catalog model needs the library's class
// even where the browser has one. A new choice destroys the open session first (the last session of a
// model unloads it from the GPU), then asks `availability()` again for the new model.
//
// `availability()` is checked when the model is chosen and `create()` asks for the download on a click,
// as Chrome requires (a transient user activation). The four states of `availability()` are turned into
// the components of `download/`, each with its own animation (R-06). The download's numbers are the
// RFC-0006 ones of R-04: `downloadProgress()` after each check and `watchDownloadProgress()` while the
// download runs — percentage, bytes, rate and remaining time, never an estimate invented by the page.
//
// R-07 makes the schema a parameter: `run(text, { expectedInputs, questions }, session)` creates a
// session for the schema the editor shows (recreating it when the schema changed) and decides. The
// result carries the schema used, the model that decided and, outside the Decisions API, the library's
// diagnostics — where the engine ran, the device band and the out-of-core tiers
// (`defaultBackend.diagnostics()`), never a number the page made up.
//
// The interface of the demo is in English: every message this module puts on screen is English too.
import { useCallback, useEffect, useRef, useState } from 'react';

import { configure, defaultBackend, downloadProgress, getConfig, LibraryDecisionModel, watchDownloadProgress } from '@som-web/core';

import { gpuInfo } from './api.js';
import { formatBytes, formatMs, shouldAnnounce } from './format.js';
import {
  ALL_LICENSES,
  BAND_CHECK_TOKENS,
  bandRuleText,
  coversLanguages,
  defaultModelId,
  demotedTiers,
  deviceBand,
  documentLanguages,
  fitsBand,
  hasOpfs,
  languageList,
  languagesLabel,
  licensesFor,
  memoryNeed,
  modelFromSearch,
  nameOf,
  needsOpfs,
  runAnywayBudget,
  servedModels,
  skippedModels,
  urlWithModel,
} from './models.js';

/** Where the page remembers which model was downloading when it went away (sessionStorage, same tab). */
const DOWNLOAD_MARKER = 'som-webcore:downloading';

/** The interval of `watchDownloadProgress()`; the RFC-0006 minimum is 100 ms. */
const WATCH_INTERVAL_MS = 150;

/** The expected inputs of the demo when the caller does not pass the document's: pt-BR text. */
const DEFAULT_INPUTS = [{ type: 'text', languages: ['pt'] }];

/**
 * The question of the device checks: `availability()` and the RFC-0006 consults depend on the model,
 * the device and the expected languages, not on the questions (the editor validates those with the
 * same API, separately), so the checks ask with one fixed valid question and never fail on a schema
 * the user is still typing.
 */
const CHECK_QUESTIONS = Object.freeze([Object.freeze({ id: 'check', type: 'boolean', prompt: 'Is this a message?' })]);

/**
 * @typedef {'checking' | 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'deciding' | 'decided' | 'error'} Phase
 * @typedef {{ phase: Phase, text: string, error?: { name: string, message: string }, result?: Record<string, any>, elapsedMs?: number, downloadMs?: number, input?: string, questions?: any[] }} DecisionState
 * @typedef {{ state: 'none' | 'downloading' | 'complete' | 'error', fraction: number, bytes: { loaded: number, total: number } | null, model: string | null, bytesPerSecond?: number, remainingMs?: number, error?: string }} DownloadSnapshot
 * @typedef {{ id: string, label: string, warning?: string }} ReasonAction
 * @typedef {{ id: string, title: string, what: string, steps: string[], status: string, action?: ReasonAction }} UnavailableReason
 * @typedef {{ id: string, name: string, licenses: string[], memoryBudgetBytes: number | null, runAnyway: boolean, notice: string | null }} Selection
 * @typedef {{ availability: string, where: string | null, tier: string | null, band: { bytes: number | null, rule: string | null, outOfCore: Record<string, number> } | null, gpu: any, questions: number, model: any }} Diagnostic
 */

/** The line of each state of `availability()`, for the model. @param {string} availability @param {any} entry */
function stateOf(availability, entry) {
  const name = nameOf(entry);
  if (availability === 'available') return { phase: /** @type {Phase} */ ('available'), text: `${name} is ready on this device.` };
  if (availability === 'downloadable') {
    return { phase: /** @type {Phase} */ ('downloadable'), text: `${name} is not on this device yet: it downloads once (${formatBytes(entry?.bytes)}).` };
  }
  if (availability === 'downloading') return { phase: /** @type {Phase} */ ('downloadable'), text: `${name} is downloading in another tab.` };
  return { phase: /** @type {Phase} */ ('unavailable'), text: `${name} does not run on this device.` };
}

/** sessionStorage, or nothing (a sandboxed frame). */
function session() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** localStorage, or nothing. */
function local() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Why `availability()` said "unavailable" (or why the page will not offer a download), from what the
 * page can see: the secure context, WebGPU and its adapter, the languages of the questions, the OPFS,
 * the library's record of models that ran out of memory here, and the device's memory band. The
 * component shows this, what to do about it and, when the user can act, the button that does it.
 * @param {{ gpu: Awaited<ReturnType<typeof gpuInfo>>, entry: any, languages: string[], opfs: boolean, runAnyway: boolean }} seen
 * @returns {UnavailableReason}
 */
function reasonOf({ gpu, entry, languages, opfs, runAnyway }) {
  const name = nameOf(entry);
  if (!isSecureContext) {
    return {
      id: 'context',
      title: 'The page is not in a secure context',
      what: 'WebGPU (and the model download) only work in a secure context: http://localhost or https://.',
      steps: ['Open the demo at http://localhost:5173/ on this computer, or at the HTTPS address of the QR code on the phone.'],
      status: 'This page is not in a secure context, so no model runs here.',
    };
  }
  if (typeof navigator.gpu === 'undefined') {
    return {
      id: 'webgpu',
      title: 'This browser has no WebGPU',
      what: `${name} runs on the GPU through WebGPU; without it, the Decisions API cannot decide on this device.`,
      steps: [
        'Use a recent Chrome or Edge on the computer or on Android, or Safari 26 on the iPhone.',
        'Check chrome://gpu to see whether WebGPU is available on this device.',
      ],
      status: 'This browser has no WebGPU, so no model runs here.',
    };
  }
  if (!gpu) {
    return {
      id: 'adapter',
      title: 'No WebGPU adapter on this device',
      what: 'The browser has WebGPU, but did not hand an adapter to the page — a driver may be missing, or the GPU may be reserved by another tab.',
      steps: [
        'Close the tabs that use the GPU and reload the page.',
        'Update the GPU driver, or try another browser/device with WebGPU.',
      ],
      status: 'The browser gave the page no WebGPU adapter.',
    };
  }
  if (!coversLanguages(entry, languages)) {
    const missing = languages.filter((tag) => !coversLanguages(entry, [tag]));
    return {
      id: 'language',
      title: `${name} reads ${languagesLabel(entry)}`,
      what: `The questions expect ${languageList(missing)} input, and ${name} does not read it. A multilingual model, such as Laya, reads Portuguese and more than 100 other languages.`,
      steps: [
        'Use the English version of the example (or questions and a message in English).',
        'Or pick a multilingual model in the model list.',
      ],
      status: `${name} does not read ${languageList(missing)}: switch to English questions or to a multilingual model.`,
      action: { id: 'english', label: 'Use the English example' },
    };
  }
  if (needsOpfs(entry) && !opfs) {
    return {
      id: 'opfs',
      title: `${name} needs the Origin Private File System (OPFS)`,
      what: `${name} reads its embedding rows from the stored weights at any offset, and this browser does not give the page the OPFS (navigator.storage.getDirectory). The library would download the model and then refuse to load it, so the page does not offer the download.`,
      steps: [
        'Use a current Chrome, Edge or Safari, outside a private window.',
        'Or pick a model that does not need it: Laya, Crivo or GLiDE 0.4B.',
      ],
      status: `${name} needs the OPFS, which this browser does not give the page.`,
    };
  }
  if (demotedTiers(local()).has(entry?.tier)) {
    return {
      id: 'demoted',
      title: `${name} ran out of memory on this device before`,
      what: 'Its last load ran out of GPU memory, or the tab died while loading it, so the library leaves this model out on this device for 7 days instead of risking another crash.',
      steps: ['Pick a smaller model in the model list.', 'Or try it again: the page reloads and the library forgets the failure.'],
      status: `${name} ran out of memory here before: the library leaves it out for 7 days.`,
      action: { id: 'allow-again', label: 'Try it again', warning: 'The tab may crash again if the model still does not fit.' },
    };
  }
  const band = deviceBand();
  if (!runAnyway && !fitsBand(entry, band.bytes, opfs)) {
    const need = memoryNeed(entry, opfs);
    return {
      id: 'memory',
      title: `${name} needs more GPU memory than this device's budget`,
      what: `It needs about ${formatBytes(need)} of GPU memory for a ${BAND_CHECK_TOKENS}-token decision; the library's budget for this device is ${formatBytes(band.bytes)} (${bandRuleText(band.rule)}).`,
      steps: ['Pick a smaller model in the model list.', 'Or run it anyway, if you accept the risk below.'],
      status: `${name} needs about ${formatBytes(need)} of GPU memory, over this device's ${formatBytes(band.bytes)} budget.`,
      action: {
        id: 'run-anyway',
        label: 'Run anyway',
        warning: `Over the budget the tab may crash (on the iPhone, Safari reloads it) or the load may run out of GPU memory; the library then leaves ${name} out on this device for 7 days.`,
      },
    };
  }
  return {
    id: 'model',
    title: `The Decisions API does not offer ${name} on this device`,
    what: 'The library answered "unavailable" for this model and the languages of the questions, with WebGPU available.',
    steps: [
      'Check that the demo server serves the model (its terminal lists the models of the local cache) and reload the page.',
      'If the local cache is incomplete, run python3 tools/fetch_model.py <model id> (once) and restart the demo.',
    ],
    status: `The Decisions API does not offer ${name} on this device.`,
  };
}

/**
 * The state machine of the demo: the model the user picked, the device check, the download on a click
 * (reporting the RFC-0006 progress), a session per schema, the decision, the time and the diagnostics.
 * `configure()` points the library at the catalog the local server publishes from the cache.
 * @param {{ session: any, sessionError?: string, expectedInputs?: any[] }} props
 */
export function useDecisionModel({ session: served, sessionError = '', expectedInputs = DEFAULT_INPUTS }) {
  /** @type {[DecisionState, (state: DecisionState) => void]} */
  const [state, setState] = useState(/** @type {DecisionState} */ ({ phase: 'checking', text: 'Connecting to the local server…' }));
  /** @type {[DownloadSnapshot | null, (snapshot: DownloadSnapshot | null) => void]} */
  const [progress, setProgress] = useState(/** @type {DownloadSnapshot | null} */ (null));
  /** @type {[UnavailableReason | null, (reason: UnavailableReason | null) => void]} */
  const [reason, setReason] = useState(/** @type {UnavailableReason | null} */ (null));
  const [resume, setResume] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  /** @type {[any[], (decisions: any[]) => void]} */
  const [decisions, setDecisions] = useState(/** @type {any[]} */ ([]));
  /** @type {[Diagnostic | null, (diagnostic: Diagnostic | null) => void]} */
  const [diagnostic, setDiagnostic] = useState(/** @type {Diagnostic | null} */ (null));
  /** The model the user picked and what the library was configured with. */
  const [selection, setSelection] = useState(/** @type {Selection | null} */ (null));
  /** Which models are already in this browser's storage: id → stored | missing | downloading | unknown. */
  const [stored, setStored] = useState(/** @type {Record<string, string>} */ ({}));
  /** The last decision time of each model on this page (ms), measured here: id → elapsedMs. */
  const [timings, setTimings] = useState(/** @type {Record<string, number>} */ ({}));

  /** @type {ReturnType<typeof useRef<any>>} */
  const model = useRef(null);
  /** The model and schema of the current session (a JSON signature): a change needs a new session. */
  const modelKey = useRef('');
  const busy = useRef(false);
  /** The availability the library last gave: "available" means create() only loads the model, no download. */
  const availability = useRef('checking');
  /** Every snapshot of the download, for the automated test (bench/results/) and for the render. */
  /** @type {ReturnType<typeof useRef<Array<DownloadSnapshot & { at: string }>>>} */
  const snapshots = useRef([]);
  /** Every text that went to the aria-live region, for the automated test (it must not flood). */
  /** @type {ReturnType<typeof useRef<string[]>>} */
  const said = useRef([]);
  /** @type {ReturnType<typeof useRef<DownloadSnapshot | null>>} */
  const lastSnapshot = useRef(null);
  /** The decisions of this session, below the React state: the test reads it without a render race. */
  /** @type {ReturnType<typeof useRef<any[]>>} */
  const decisionsRef = useRef([]);
  /** The GPU adapter of the page, asked once. */
  /** @type {ReturnType<typeof useRef<any>>} */
  const gpu = useRef(undefined);
  /** The served models and the current selection, for the callbacks (no stale closures). */
  const modelsRef = useRef(/** @type {any[]} */ ([]));
  const selectionRef = useRef(/** @type {Selection | null} */ (null));
  /** The expected inputs of the document on screen: the checks ask for its languages. */
  const inputsRef = useRef(expectedInputs);
  inputsRef.current = expectedInputs;
  /** Whether the chosen model reads the languages of the document, as last checked. */
  const coveredRef = useRef(/** @type {boolean | null} */ (null));
  /** The number of the latest check: an older answer that arrives late is dropped. */
  const checkSeq = useRef(0);

  const models = servedModels(served);
  modelsRef.current = models;

  /** The options of the device checks: the document's languages and the fixed check question. */
  const checkOptions = useCallback(() => ({ expectedInputs: inputsRef.current ?? DEFAULT_INPUTS, questions: CHECK_QUESTIONS.map((question) => ({ ...question })) }), []);
  const current = useCallback(() => modelsRef.current.find((m) => m.id === selectionRef.current?.id) ?? null, []);

  /** Keeps the snapshot, the history and the polite announcement (one per state, one per 10%). @param {DownloadSnapshot} snapshot */
  const record = useCallback((snapshot) => {
    setProgress(snapshot);
    snapshots.current.push({ ...snapshot, at: new Date().toISOString() });
    if (snapshots.current.length > 1000) snapshots.current.splice(0, snapshots.current.length - 1000);
    const message = shouldAnnounce(lastSnapshot.current, snapshot);
    lastSnapshot.current = snapshot;
    if (message) {
      said.current.push(message);
      setAnnouncement(message);
    }
  }, []);

  /** Marks a model (and every model with the same weights, which the store keeps once) as stored. @param {any} entry */
  const markStored = useCallback((entry) => {
    if (!entry) return;
    setStored((before) => {
      const next = { ...before };
      for (const m of modelsRef.current) {
        if (m.id === entry.id || (entry.weightsSha256 && m.weightsSha256 === entry.weightsSha256)) next[m.id] = 'stored';
      }
      return next;
    });
  }, []);

  /**
   * Which served models this browser already stores, asked of the library's backend with each model
   * named and no band, licence or language filter (a consult: nothing is downloaded or loaded). It
   * runs before the device check, which then sets the backend's band back from the real configuration.
   */
  const probeStored = useCallback(async () => {
    const config = getConfig();
    /** @type {Record<string, string>} */
    const next = {};
    for (const m of modelsRef.current) {
      try {
        const answer = await defaultBackend.select({
          preference: 'auto',
          resident: [],
          languages: [],
          exclude: [],
          config: { ...config, model: m.id, licenses: /** @type {any} */ ([...ALL_LICENSES]), memoryBudgetBytes: Number.MAX_SAFE_INTEGER },
        });
        next[m.id] = answer.availability === 'available' ? 'stored' : answer.availability === 'downloading' ? 'downloading' : answer.availability === 'downloadable' ? 'missing' : 'unknown';
      } catch {
        next[m.id] = 'unknown';
      }
    }
    setStored(next);
  }, []);

  /**
   * Asks `availability()` for the chosen model and the document's languages, and turns the answer into
   * a state (and, for "unavailable", a reason). A newer check makes an older one moot.
   * @param {{ probe?: boolean }} [options]
   */
  const check = useCallback(async ({ probe = false } = {}) => {
    const entry = current();
    if (!entry) return;
    const seq = ++checkSeq.current;
    availability.current = 'checking';
    setState({ phase: 'checking', text: `Checking whether ${nameOf(entry)} runs on this device…` });
    const options = checkOptions();
    const languages = documentLanguages(options.expectedInputs);
    coveredRef.current = coversLanguages(entry, languages);
    const interrupted = session()?.getItem(DOWNLOAD_MARKER) === entry.id;
    try {
      if (probe) await probeStored().catch(() => {});
      if (seq !== checkSeq.current) return;
      const answer = await LibraryDecisionModel.availability(options);
      if (seq !== checkSeq.current) return;
      availability.current = answer;
      const opfs = hasOpfs();
      // The GLiDE decoders read their embedding rows from the OPFS: without it the library would
      // download them and only then refuse to load (NotSupportedError), so the page stops here.
      const blocked = answer !== 'unavailable' && needsOpfs(entry) && !opfs;
      if (answer === 'unavailable' || blocked) {
        if (gpu.current === undefined) gpu.current = await gpuInfo().catch(() => null);
        if (seq !== checkSeq.current) return;
        const why = reasonOf({ gpu: gpu.current, entry, languages, opfs, runAnyway: selectionRef.current?.runAnyway === true });
        setReason(why);
        setResume(false);
        setState({ phase: 'unavailable', text: why.status });
      } else {
        setReason(null);
        setState(stateOf(answer, entry));
        if (answer === 'available') {
          session()?.removeItem(DOWNLOAD_MARKER);
          markStored(entry);
        }
        setResume(answer === 'downloadable' && interrupted);
      }
      // RFC-0006 §2.1: the snapshot of the chosen model — it never downloads and never asks for a gesture.
      const snapshot = await downloadProgress(options).catch(() => null);
      if (seq === checkSeq.current && snapshot) record(/** @type {DownloadSnapshot} */ (snapshot));
    } catch (error) {
      if (seq !== checkSeq.current) return;
      const failure = /** @type {Error} */ (error);
      availability.current = 'error';
      setState({ phase: 'error', text: `${failure.name}: ${failure.message}`, error: { name: failure.name, message: failure.message } });
    }
  }, [checkOptions, current, markStored, probeStored, record]);

  /**
   * Points the library at a model: the open session leaves first (the last session of a model unloads
   * it from the GPU), then `configure({ model, licenses, memoryBudgetBytes })` and a new check. With
   * `runAnyway`, the budget is the model's own need, over the device's band — the user asked for it.
   * @param {string} id
   * @param {{ runAnyway?: boolean, notice?: string | null, probe?: boolean }} [options]
   */
  const apply = useCallback(async (id, { runAnyway = false, notice = null, probe = false } = {}) => {
    const entry = modelsRef.current.find((m) => m.id === id);
    if (!entry || busy.current) return false;
    const previous = model.current;
    model.current = null;
    modelKey.current = '';
    if (previous) previous.destroy();
    const budget = runAnyway ? runAnywayBudget(entry, hasOpfs()) : null;
    const licenses = licensesFor(entry);
    configure({ model: entry.id, licenses: /** @type {any} */ (licenses), memoryBudgetBytes: budget ?? undefined });
    /** @type {Selection} */
    const next = { id: entry.id, name: nameOf(entry), licenses, memoryBudgetBytes: budget, runAnyway: budget !== null, notice };
    selectionRef.current = next;
    setSelection(next);
    setProgress(null);
    setReason(null);
    setResume(false);
    lastSnapshot.current = null;
    await check({ probe });
    return true;
  }, [check]);

  // The library reads the catalog the local server publishes (built from the model cache), once.
  useEffect(() => {
    configure({ catalog: new URL('/models/catalog.json', location.origin).href });
    return () => {
      model.current?.destroy();
      model.current = null;
    };
  }, []);

  // The first model: the one of the page address (?model=), else the server's default.
  const modelIds = models.map((m) => m.id).join(',');
  useEffect(() => {
    if (selectionRef.current || modelIds === '') return;
    const list = modelsRef.current;
    const fallback = defaultModelId(list, served?.model?.default);
    const pick = modelFromSearch(location.search, list, skippedModels(served), fallback);
    if (pick.id) apply(pick.id, { notice: pick.notice, probe: true }).catch((error) => console.error(error));
  }, [modelIds, served, apply]);

  // A server that did not answer: no catalog, no model.
  useEffect(() => {
    if (!sessionError || selectionRef.current) return;
    availability.current = 'error';
    setState({ phase: 'error', text: `The local server did not answer: ${sessionError}`, error: { name: 'NetworkError', message: sessionError } });
  }, [sessionError]);

  // The languages of the document decide whether an English-only model can answer: when that changes
  // (an English example for a Portuguese one, an import), the page asks availability() again.
  const languagesKey = JSON.stringify(documentLanguages(expectedInputs));
  const syncCoverage = useCallback(() => {
    const entry = current();
    if (!entry || busy.current || coveredRef.current === null) return;
    const covered = coversLanguages(entry, documentLanguages(inputsRef.current));
    if (covered !== coveredRef.current) check().catch((error) => console.error(error));
  }, [check, current]);
  useEffect(() => {
    syncCoverage();
  }, [languagesKey, syncCoverage]);

  // RFC-0006 §2.2: the download observed every interval while the page knows it is downloading. The
  // first snapshot can arrive before the library's own `begin()` (create() validates first); a "none"
  // answer re-arms the observation shortly, which is what keeps the bar smooth from the first byte.
  useEffect(() => {
    if (state.phase !== 'downloading') return () => {};
    const options = checkOptions();
    let stopped = false;
    /** @type {() => void} */
    let stop = () => {};
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    const arm = () => {
      if (stopped) return;
      stop = watchDownloadProgress((snapshot) => {
        if (stopped) return;
        record(/** @type {DownloadSnapshot} */ (snapshot));
        if (snapshot.state === 'none') {
          timer = setTimeout(arm, WATCH_INTERVAL_MS);
        }
      }, { ...options, intervalMs: WATCH_INTERVAL_MS });
    };
    arm();
    return () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      stop();
    };
  }, [state.phase, record, checkOptions]);

  /**
   * The diagnostics of a decision, outside the Decisions API: where the engine ran, the tier, the
   * device band and the out-of-core tiers, from the library's own backend; the GPU adapter from the
   * page; the model the user picked, from the server's session.
   * @param {{ expectedInputs: any[], questions: any[] }} options
   * @param {any} entry
   * @returns {Promise<Diagnostic>}
   */
  const readDiagnostic = useCallback(async (options, entry) => {
    if (gpu.current === undefined) gpu.current = await gpuInfo().catch(() => null);
    const engine = await defaultBackend.diagnostics().catch(() => null);
    return {
      availability: availability.current,
      where: engine?.where ?? null,
      tier: engine?.tier ?? null,
      band: engine?.band ? {
        bytes: Number.isFinite(Number(engine.band.bytes)) ? Number(engine.band.bytes) : null,
        rule: typeof engine.band.rule === 'string' ? engine.band.rule : null,
        outOfCore: engine.band.outOfCore && typeof engine.band.outOfCore === 'object' ? { ...engine.band.outOfCore } : {},
      } : null,
      gpu: gpu.current,
      questions: options.questions.length,
      model: entry ? {
        id: entry.id,
        label: nameOf(entry),
        tier: entry.tier ?? null,
        bytes: entry.bytes ?? null,
        weightsSha256: entry.weightsSha256 ?? null,
        license: entry.license ?? null,
        attribution: entry.attribution ?? null,
        memoryBudgetBytes: selectionRef.current?.memoryBudgetBytes ?? null,
      } : null,
    };
  }, []);

  /**
   * Creates the session of a schema (or reuses the one that is already open) and decides the text.
   * A click of the visitor is the gesture the download requires, so nothing is awaited before
   * create(): the activation is read when the call is made.
   * @param {string} text
   * @param {{ expectedInputs?: any[], questions?: any[] }} [options]
   * @returns {Promise<any>} the decision entry, or null when the call failed (the state has the error)
   */
  const run = useCallback(async (text, options = {}) => {
    const entry = current();
    if (busy.current || !entry) return null;
    busy.current = true;
    const expectedInputs = options.expectedInputs ?? DEFAULT_INPUTS;
    const questions = options.questions ?? [];
    const input = String(text ?? '');
    const name = nameOf(entry);
    try {
      const key = JSON.stringify({ model: entry.id, budget: selectionRef.current?.memoryBudgetBytes ?? null, expectedInputs, questions });
      let downloadMs;
      if (!model.current || modelKey.current !== key) {
        const needsDownload = availability.current !== 'available';
        if (needsDownload) {
          session()?.setItem(DOWNLOAD_MARKER, entry.id);
          setStored((before) => ({ ...before, [entry.id]: 'downloading' }));
          setState({ phase: 'downloading', text: `Downloading ${name} from the local server…` });
        } else {
          setState({ phase: 'available', text: `Preparing ${name} on this device…` });
        }
        const startedDownload = performance.now();
        const next = await LibraryDecisionModel.create({ expectedInputs, questions });
        // The new session is attached before the old one leaves: the shared model stays in the GPU
        // between two schemas (the host unloads when the last session of the tier leaves).
        const previous = model.current;
        model.current = next;
        modelKey.current = key;
        if (previous) previous.destroy();
        downloadMs = performance.now() - startedDownload;
        if (needsDownload) {
          // The final snapshot of the download: "complete", with the bytes of the whole model.
          const final = await downloadProgress(checkOptions()).catch(() => null);
          if (final) record(/** @type {DownloadSnapshot} */ (final));
        }
        session()?.removeItem(DOWNLOAD_MARKER);
        availability.current = 'available';
        markStored(entry);
        if (needsDownload) setState({ phase: 'available', text: `${name} is on this device. You can decide.` });
      }

      setState({ phase: 'deciding', text: `Deciding on this device with ${name}…` });
      const started = performance.now();
      const result = await model.current.decide(input);
      const elapsedMs = performance.now() - started;
      const info = await readDiagnostic({ expectedInputs, questions }, entry).catch(() => null);
      /** @type {any} */
      const decision = {
        at: new Date().toISOString(),
        input,
        questions,
        result,
        elapsedMs,
        downloadMs,
        diagnostic: info,
        model: { id: entry.id, name, tier: entry.tier ?? null, attribution: entry.attribution ?? null },
      };
      decisionsRef.current.push(decision);
      setDecisions([...decisionsRef.current]);
      setTimings((before) => ({ ...before, [entry.id]: elapsedMs }));
      setDiagnostic(info);
      setState({
        phase: 'decided',
        text: `Decided in ${formatMs(elapsedMs)} by ${name}, with no network request.`,
        result,
        elapsedMs,
        downloadMs,
        input,
        questions,
      });
      return decision;
    } catch (error) {
      const failure = /** @type {Error} */ (error);
      setStored((before) => (before[entry.id] === 'downloading' ? { ...before, [entry.id]: 'missing' } : before));
      setState({ phase: 'error', text: `${failure.name}: ${failure.message}`, error: { name: failure.name, message: failure.message } });
      return null;
    } finally {
      busy.current = false;
      // The document may have changed language while the model was busy.
      queueMicrotask(syncCoverage);
    }
  }, [checkOptions, current, markStored, readDiagnostic, record, syncCoverage]);

  /**
   * The user's choice of model, from the picker: it goes to the page address (?model=) and to the
   * library. @param {string} id @param {{ runAnyway?: boolean }} [options]
   */
  const selectModel = useCallback(async (id, { runAnyway = false } = {}) => {
    if (busy.current) return false;
    try {
      globalThis.history.replaceState(globalThis.history.state, '', urlWithModel(location.href, id));
    } catch {
      /* the address is a convenience */
    }
    return apply(id, { runAnyway });
  }, [apply]);

  /** Asks availability() again for the same model (the "Check again" of the error state). */
  const retry = useCallback(() => {
    const id = selectionRef.current?.id;
    if (!id) return Promise.resolve(false);
    return apply(id, { runAnyway: selectionRef.current?.runAnyway === true });
  }, [apply]);

  /** The decisions of an imported document, back into the session history. @param {any[]} entries */
  const restoreDecisions = useCallback((entries) => {
    decisionsRef.current = Array.isArray(entries) ? entries.slice() : [];
    setDecisions([...decisionsRef.current]);
  }, []);

  return {
    state,
    progress,
    reason,
    resume,
    announcement,
    history: snapshots.current,
    announcements: said.current,
    decisions,
    diagnostic,
    selection,
    stored,
    timings,
    run,
    retry,
    selectModel,
    restoreDecisions,
  };
}
