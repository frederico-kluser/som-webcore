/* Public benchmark page: SOM WebCore vs Google MediaPipe Decision Maker, same public Laya model,
 * same corpus, same order. The page measures in the browser, shows the public answer key and only
 * submits after a server-issued signed session; the server recomputes metrics from the raw samples.
 *
 * Interaction contract (UX overhaul, docs/ux-benchmark-page.md):
 *   - one run at a time: the budget and start controls are locked, a second start is refused with a
 *     visible reason, and the run + results live in a modal <dialog>;
 *   - the two engines never overlap: SOM WebCore's per-question sessions are destroyed and the page
 *     waits for the GPU worker to release the 644 MB model before the Google kit is loaded;
 *   - cancel aborts the in-flight SOM create()/decide() and closes the Google maker;
 *   - after a run the page asks for a reload before another budget, so the two runtimes never compete
 *     for memory in the same page (the downloaded models stay in the browser cache).
 *
 * Failure contract (2026-12-03, docs/benchmark-diagnostics.md):
 *   - every awaited stage has a bound: import, Wasm runtime, model download (with an idle timeout on
 *     the byte stream), model creation and each decision. A stalled stage fails the run with the
 *     stage name instead of leaving a pending promise forever;
 *   - the Google model is streamed into the Wasm heap (modelAssetBuffer + modelAssetSize) instead of
 *     being downloaded into a second 678 MB ArrayBuffer, halving the peak memory that killed the
 *     WebKit/iOS tab;
 *   - the run lock is verified against a live runner on page load and expires in 2 minutes, so a tab
 *     that died can never block the next attempt;
 *   - results are rendered as soon as SOM finishes, and the diagnostics stream (telemetry.js) records
 *     every stage in the database before the run ends.
 *
 * Two documents, crash-safe (2026-12-05, run-flow.js): SOM runs in the page the user started from;
 * the run and SOM's result are persisted and the same tab navigates to `?run=<id>&phase=google`, so
 * Google's 678 MB kit starts in a fresh document with no SOM worker, GPU device or JS heap left. A
 * phase marker written before each engine loads its model lets the next page load recognise a tab
 * the browser killed: it shows SOM's preserved results and an explicit Google result, never
 * restarts Google on its own, and offers "Try Google again".
 *
 * Automation contract: stable IDs/data-testid and window.__somBenchmark (see README.md).
 */

import { createTelemetry } from './telemetry.js';
import { createMonitor, mergeSnapshots } from './monitor.js';
import { TUTORIAL_KEY, budgetLabel, deviceLine, memoryAdvice, mobileGoogleWarning } from './tutorial.js';
import { cacheStatusLabel, deleteGoogleModelCache, googleModelCacheKey, openGoogleModel } from './model-cache.js';
import { cleanUrl, createRunStore, decideStartup, newRunId, parseRunUrl, phaseUrl } from './run-flow.js';

/** `?run=<id>&phase=google` marks the second document of a run; `?crash=<stage>` is the test hook. */
const RUN_URL = parseRunUrl(location.href);
// SOM WebCore's engine is imported only by the document that runs it: the Google document never
// parses or instantiates it, so the whole tab is left for Google's kit. Started at load, so the
// Start click does not wait for it.
const somCore = RUN_URL.phase === 'google' ? null : import('@som-web/core');
somCore?.catch(() => { /* reported by runSom as a som-import failure */ });

/** Optional self-hosting/local-demo overrides, set before this module loads (see demo-2/). */
const BENCHMARK_CONFIG = Object.freeze({ ...(globalThis.__SOM_BENCHMARK_CONFIG ?? {}) });
const LOCAL_MODELS = BENCHMARK_CONFIG.localModels === true;
const APPLE_MOBILE = (() => {
  try {
    return /iPhone|iPad|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  } catch { return false; }
})();
// Every device attempts Google (2026-12-05): it runs in its own document and a tab the browser
// kills is recovered with SOM's results kept (run-flow.js). iPhone/iPad only get a plain warning.
// `somOnly: true` forces a SOM-only run; `allowGoogleOnMobile: false` restores the old iPhone/iPad
// skip for a controlled demo (demo-2 config).
const SOM_ONLY = BENCHMARK_CONFIG.somOnly === true
  || (APPLE_MOBILE && BENCHMARK_CONFIG.allowGoogleOnMobile === false);
const KIT_VERSION = '1.2.3';
const KIT_CDN = BENCHMARK_CONFIG.kitCdn ?? `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-decision@${KIT_VERSION}`;
const KIT_MODEL = BENCHMARK_CONFIG.kitModel ?? 'https://huggingface.co/litert-community/MediaPipe-DecisionMaker-Laya/resolve/main/laya_s256.task';
const SOM_CATALOG = BENCHMARK_CONFIG.somCatalog ?? new URL('./models/catalog.json', import.meta.url).href;
const API = '/api/benchmark';
const WARMUP = 3;
const RUN_LOCK_KEY = 'som-webcore-benchmark-run-v1';
const RUN_LOCK_CHANNEL = 'som-webcore-benchmark-lock-v1';
const RUN_LOCK_STALE_MS = 2 * 60 * 1000;
const RUN_LOCK_HEARTBEAT_MS = 5 * 1000;
const RUN_LOCK_PROBE_MS = 1500;
const RELEASE_WAIT_MS = 1500;
// Stage bounds. The idle bounds catch a stalled transfer/GPU call quickly; the absolute bounds are
// the last resort for a promise that never settles at all.
const STALL_TIMEOUT_MS = 60 * 1000;
const SOM_CREATE_IDLE_MS = 120 * 1000;
const SOM_CREATE_TIMEOUT_MS = 20 * 60 * 1000;
const SOM_DECISION_TIMEOUT_MS = 90 * 1000;
const GOOGLE_IMPORT_TIMEOUT_MS = 90 * 1000;
const GOOGLE_WASM_TIMEOUT_MS = 120 * 1000;
const GOOGLE_DOWNLOAD_IDLE_MS = 45 * 1000;
const GOOGLE_MODEL_TIMEOUT_MS = 25 * 60 * 1000;
const GOOGLE_DECISION_TIMEOUT_MS = 45 * 1000;

/**
 * demo-2 runs offline: the Google kit contains its own usage logger (odml.pa.googleapis.com); a
 * local demo must not depend on the internet or send anything, so non-local fetch/sendBeacon/XHR
 * calls are answered with an empty local response instead of reaching the network. The public page
 * does not enable this guard (see the privacy notice for the kit's own logging).
 */
function installLocalNetworkGuard() {
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const isExternal = (input) => {
    try {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
      if (!raw) return false;
      const url = new URL(raw, location.href);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== location.origin;
    } catch {
      return false;
    }
  };
  globalThis.fetch = (input, init) => {
    if (!isExternal(input)) return nativeFetch(input, init);
    try { console.info('[demo-2] blocked external request:', typeof input === 'string' ? input : input?.url); } catch { /* ignore */ }
    return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  const nativeBeacon = navigator.sendBeacon?.bind(navigator);
  if (nativeBeacon) {
    navigator.sendBeacon = (url, data) => (isExternal(url) ? true : nativeBeacon(url, data));
  }
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function open(method, url, ...rest) {
    this.__demo2Blocked = isExternal(url);
    if (this.__demo2Blocked) return;
    return nativeOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function send(...args) {
    if (this.__demo2Blocked) {
      try { this.dispatchEvent(new Event('load')); this.dispatchEvent(new Event('loadend')); } catch { /* ignore */ }
      return;
    }
    return nativeSend.apply(this, args);
  };
}
if (BENCHMARK_CONFIG.blockExternal === true) installLocalNetworkGuard();
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const dialog = /** @type {HTMLDialogElement} */ ($('run-dialog'));
const tutorialDialog = /** @type {HTMLDialogElement} */ ($('tutorial-dialog'));
/** `?diag=off`, Do Not Track and Global Privacy Control disable remote diagnostics (local only). */
const diagnosticsEnabled = (() => {
  try {
    if (BENCHMARK_CONFIG.diagnostics === false) return false;
    if (new URLSearchParams(location.search).get('diag') === 'off') return false;
    if (navigator.doNotTrack === '1' || globalThis.doNotTrack === '1') return false;
    if (globalThis.globalPrivacyControl === true) return false;
    return true;
  } catch {
    return true;
  }
})();
const telemetry = createTelemetry({ enabled: diagnosticsEnabled });
const runStore = createRunStore();
let earlyMonitorEvents = [];
const monitor = createMonitor({
  onEvent(event) {
    if (!diagnosticsEnabled) return;
    if (!telemetry.getAttempt()) {
      if (earlyMonitorEvents.length < 100) earlyMonitorEvents.push(event);
      return;
    }
    handleMonitorEvent(event);
  },
});

/** The monitor is transport-agnostic; the page decides how each event reaches the database. */
function handleMonitorEvent(event) {
  try {
    if (event.type === 'error') {
      telemetry.note(event.source ?? 'page', event.error, {
        source: event.source,
        phase: event.phase,
        url: event.error?.url,
        status: event.error?.status,
        line: event.error?.line,
        col: event.error?.col,
        tag: event.error?.tag,
      });
    } else if (event.type === 'lifecycle') {
      // Keep the current run stage (lifecycle is context, not a new stage); the stage regex on the
      // server does not accept ':'.
      telemetry.stage(state.stage || 'page', { message: `lifecycle:${event.name}`, ...(event.data ?? {}) });
    } else if (event.type === 'metric') {
      telemetry.metric(event.name, event.metrics);
    }
  } catch { /* diagnostics must never break the page */ }
}

const state = {
  phase: 'loading',
  corpus: null,
  health: null,
  environment: null,
  budgetSeconds: 60,
  session: null,
  som: null,
  google: null,
  cancelRequested: false,
  startedAt: null,
  finishedAt: null,
  finalMessage: '',
  finalOk: undefined,
  localOnly: false,
  error: null,
  deviceSupport: null,
  runLock: null,
  controller: null,
  activeMaker: null,
  attemptId: null,
  stage: 'boot',
  abortReason: null,
  recovered: null,
  liveLock: null,
  performance: null,
  downloads: {},
  tutorialMode: null,
  googleCache: null,
  // Two-document run (run-flow.js).
  runId: null,
  flow: 'fresh',
  documentPhase: RUN_URL.phase === 'google' ? 'google' : 'som',
  markerOwner: null,
  handingOff: false,
  simulatingCrash: false,
  interruption: null,
  googleAttempts: 0,
  googleStartedAt: null,
  somPerformance: null,
  recordStoredIn: null,
  submittedAt: null,
  runRecordPhase: null,
};
const SELECTORS = Object.freeze({
  start: '#start-benchmark',
  cancel: '#cancel-benchmark',
  budget: '#budget-form',
  deviceCheck: '#device-check',
  run: '#run',
  status: '#run-status',
  results: '#results-table',
  submit: '#submit-results',
  answerKey: '#answer-key',
  privacy: '#privacy',
  dialog: '#run-dialog',
  tutorial: '#tutorial-dialog',
  tour: '#open-tutorial',
  engine: (name) => `#engine-${name}`,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
const describeError = (error) => ({
  name: error?.name ?? typeof error,
  message: String(error?.message ?? error),
  ...(error?.stage ? { stage: error.stage } : {}),
});
const nowIso = () => new Date().toISOString();
const seconds = (ms) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);
const abortError = (reason = 'Canceled by the user') => new DOMException(reason, 'AbortError');

/** A failure with the stage that produced it; the UI and the diagnostics both show the stage. */
class StageError extends Error {
  constructor(stage, message, options = {}) {
    super(message, options);
    this.name = 'BenchmarkError';
    this.stage = stage;
    this.retryable = Boolean(options.retryable);
  }
}

const throwIfAborted = (signal) => {
  if (!signal?.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : abortError();
};

/** Races a promise against a timeout and the run's AbortSignal; the loser is always observed. */
function withTimeout(promise, ms, { stage, label, signal, onTimeout } = {}) {
  let timer;
  let onAbort = null;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const error = new StageError(stage ?? 'unknown', `${label ?? 'Stage'} timed out after ${Math.round(ms / 1000)} s`);
      try { onTimeout?.(error); } catch { /* ignore */ }
      reject(error);
    }, ms);
  });
  const aborted = new Promise((resolve, reject) => {
    if (!signal) return;
    if (signal.aborted) { reject(signal.reason); return; }
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([promise, timeout, aborted]).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

function setIdleWatch({ stage, idleMs, label, onIdle }) {
  let last = performance.now();
  const timer = setInterval(() => {
    if (performance.now() - last < idleMs) return;
    clearInterval(timer);
    onIdle(new StageError(stage, `${label} made no progress for ${Math.round(idleMs / 1000)} s`));
  }, 1000);
  return {
    touch() { last = performance.now(); },
    stop() { clearInterval(timer); },
  };
}

function setText(id, text) {
  const element = $(id);
  if (element) element.textContent = text;
}
function setStatus(text, ok) {
  const element = $('run-status');
  if (!element) return;
  element.textContent = text;
  if (ok === undefined) element.removeAttribute('data-ok');
  else element.dataset.ok = String(ok);
}
function setStartHint(text, ok) {
  const element = $('start-hint');
  if (!element) return;
  element.textContent = text;
  if (ok === undefined) element.removeAttribute('data-ok');
  else element.dataset.ok = String(ok);
}
function setDatabaseStatus(text, ok) {
  const element = $('database-status');
  element.textContent = text;
  if (ok === undefined) element.removeAttribute('data-ok');
  else element.dataset.ok = String(ok);
}
function setCard(engine, status, text) {
  const card = $(`engine-${engine}`);
  if (!card) return;
  card.dataset.state = status;
  if (text) {
    const counter = $(`counter-${engine}`);
    if (counter) counter.textContent = text;
  }
}
function setProgress(engine, value) {
  const bar = $(`progress-${engine}`);
  if (bar) bar.value = Math.max(0, Math.min(1, value));
}

function openDialog(title, eyebrow) {
  setText('run-title', title);
  setText('run-eyebrow', eyebrow);
  // The Google page opens over the hand-off card that mirrors this dialog: no second entrance.
  if (document.documentElement.dataset.flow === 'continuing') dialog.classList.add('no-enter');
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('dialog-open');
}

function closeDialog() {
  if (state.phase === 'running') return;
  if (dialog.open) dialog.close();
}

function readTutorialSeen() {
  try { return localStorage.getItem(TUTORIAL_KEY) === '1'; } catch { return false; }
}
function markTutorialSeen() {
  try { localStorage.setItem(TUTORIAL_KEY, '1'); } catch { /* private mode */ }
}

function renderTutorialDevice() {
  const advice = memoryAdvice(state.environment?.deviceMemory);
  const box = $('tutorial-device');
  if (!box) return;
  box.dataset.tone = advice.tone;
  setText('tutorial-memory-title', advice.title);
  setText('tutorial-memory-body', advice.body);
  setText('tutorial-device-line', deviceLine(state.environment));
}

/**
 * The pre-run tour: expectations + a memory-specific "close other apps" callout. `mode` is "start"
 * when the first Start click opened it (primary = start) and "info" when reopened from the link.
 */
function openTutorial(mode = 'info') {
  if (state.phase === 'running') return false;
  if (dialog.open) dialog.close();
  const canStart = state.phase === 'idle' && Boolean(state.deviceSupport?.ok);
  state.tutorialMode = mode;
  renderTutorialDevice();
  setText('tutorial-budget', budgetLabel(state.budgetSeconds));
  setText('tutorial-eyebrow', mode === 'start' ? 'Before you start' : 'How it works');
  setText(
    'tutorial-lead',
    mode === 'start'
      ? 'What will happen, what to close, and how long the first run takes.'
      : 'The essentials; the full details stay in the disclosures on the page.',
  );
  const primary = $('tutorial-primary');
  const secondary = $('tutorial-secondary');
  if (mode === 'start') {
    primary.textContent = 'Start benchmark';
    primary.disabled = !canStart;
    secondary.textContent = 'Not now';
    secondary.disabled = false;
  } else {
    primary.textContent = 'Got it';
    primary.disabled = false;
    secondary.textContent = 'Start benchmark';
    secondary.disabled = !canStart;
  }
  if (SOM_ONLY) {
    // Only a deliberate configuration (somOnly, or allowGoogleOnMobile: false) skips Google.
    if (mode === 'start') primary.textContent = 'Start SOM benchmark';
    else secondary.textContent = 'Start SOM benchmark';
    setText('tutorial-lead', 'This page is configured to measure SOM WebCore only; the Google kit is not loaded.');
    const step = $('tutorial-download-step');
    if (step) {
      step.innerHTML = '<strong>SOM WebCore only.</strong> This configuration skips the Google kit (~678 MB). Open the public page for the full two-engine comparison.';
    }
  }
  const warning = SOM_ONLY ? null : mobileGoogleWarning(APPLE_MOBILE);
  const mobileStep = $('tutorial-mobile-step');
  if (mobileStep) {
    mobileStep.hidden = !warning;
    if (warning) mobileStep.innerHTML = `<strong>${warning.title}.</strong> ${warning.body}`;
  }
  secondary.hidden = false;
  if (!tutorialDialog.open) tutorialDialog.showModal();
  document.body.classList.add('dialog-open');
  $('tutorial-title').focus();
  return true;
}

function closeTutorial({ mark = true } = {}) {
  if (!tutorialDialog.open) return;
  if (mark) markTutorialSeen();
  tutorialDialog.close();
}

function startFromTutorial() {
  markTutorialSeen();
  if (tutorialDialog.open) tutorialDialog.close();
  return startBenchmark();
}

/** The page's Start action: show the tour once, then run. The tour button is the user gesture. */
function requestStart() {
  if (state.phase !== 'idle') {
    setStartHint('A run already happened in this tab. Reload the page to run another budget.', false);
    return false;
  }
  if (!state.deviceSupport?.ok) {
    setStartHint('This device does not meet the benchmark requirements; see the device check above.', false);
    $('device-check-details').open = true;
    return false;
  }
  if (!readTutorialSeen()) return openTutorial('start');
  return startBenchmark();
}

/** Locks the page while a run is in flight; the dialog is the only interactive surface. */
function setRunningUI(running) {
  $('budget-fieldset').disabled = running;
  $('start-benchmark').disabled = running || state.phase !== 'idle';
  $('cancel-benchmark').hidden = !running;
  $('cancel-benchmark').disabled = false;
  $('close-run').hidden = running;
  $('close-run').disabled = running;
  $('close-run-x').disabled = running;
  $('download-diagnostics').hidden = running;
  if (running) {
    $('view-results').hidden = true;
    $('reload-benchmark').hidden = true;
    $('reload-run').hidden = true;
    $('retry-google').hidden = true;
    setRecoveryNotice(null);
  }
}

/** Promotes one dialog action to the filled (primary) style and the others to the quiet one. */
function setPrimaryAction(primaryId) {
  for (const id of ['retry-google', 'reload-run']) {
    const button = $(id);
    if (!button) continue;
    button.classList.toggle('btn-primary', id === primaryId);
    button.classList.toggle('btn-secondary', id !== primaryId);
  }
}

/**
 * "Try Google again" is offered after a run whose SOM half is saved and whose Google half did not
 * finish (killed tab, failure, cancel). It is always an explicit click, never automatic.
 */
function canRetryGoogle() {
  return !SOM_ONLY
    && state.phase === 'finished'
    && Boolean(state.runId)
    && state.som?.status === 'ok'
    && state.google?.status !== 'ok'
    && (state.recordStoredIn === 'session' || state.recordStoredIn === 'idb')
    && state.error?.name !== 'CorpusChanged'
    && Boolean(state.deviceSupport?.ok);
}

function syncRetryButton() {
  const button = $('retry-google');
  if (!button) return;
  const show = canRetryGoogle();
  button.hidden = !show;
  button.disabled = !show;
  setPrimaryAction(show ? 'retry-google' : 'reload-run');
}

/** The explanation shown above the results when the previous document of the run was killed. */
function setRecoveryNotice(interruption) {
  const box = $('recovery-notice');
  if (!box) return;
  box.hidden = !interruption;
  // The notice says what happened; the one-line status above it would only repeat it.
  $('run-status').hidden = Boolean(interruption);
  if (!interruption) return;
  box.dataset.reason = interruption.reason ?? 'killed';
  setText('recovery-title', interruption.phase === 'google'
    ? 'SOM WebCore finished. Google did not.'
    : 'The run did not finish.');
  const advice = interruption.reason === 'background'
    ? 'Keep this tab in front while Google loads; a background tab is the first one a browser closes.'
    : interruption.reason === 'closed'
      ? 'The page was left before Google finished.'
      : 'Close other apps and tabs to give the browser more memory, then try again.';
  const kept = interruption.phase === 'google' ? " SOM WebCore's results are kept below." : '';
  setText('recovery-body', `${interruption.message}${kept} ${advice}`);
}

/** Final state of a run: the page offers the results again and a reload for the next budget. */
function finishUI(title, message, ok) {
  state.phase = 'finished';
  state.finalMessage = message;
  state.finalOk = ok;
  setStatus(message, ok);
  setText('run-title', title);
  setText('run-eyebrow', state.interruption ? 'Benchmark · interrupted' : 'Benchmark · finished');
  $('budget-fieldset').disabled = true;
  $('start-benchmark').hidden = true;
  $('start-benchmark').disabled = true;
  $('cancel-benchmark').hidden = true;
  $('cancel-benchmark').disabled = false;
  $('close-run').hidden = false;
  $('close-run').disabled = false;
  $('close-run-x').disabled = false;
  $('reload-run').hidden = false;
  $('reload-benchmark').classList.add('btn-primary');
  $('reload-benchmark').classList.remove('btn-secondary');
  syncRetryButton();
  $('download-diagnostics').hidden = !(state.attemptId || state.performance);
  if (state.startedAt) {
    const elapsedMs = Math.max(0, Date.now() - new Date(state.startedAt).getTime());
    setText('elapsed', `Elapsed: ${seconds(elapsedMs)} s`);
  }
  const resultsExist = Boolean(state.som || state.google);
  $('results').hidden = !resultsExist;
  $('run').hidden = resultsExist;
  $('view-results').hidden = !resultsExist;
  $('reload-benchmark').hidden = false;
  setStartHint(
    ok
      ? 'Run finished. Reload the page to run another budget — the models stay cached.'
      : canRetryGoogle()
        ? "SOM WebCore's results are saved. Try Google again from the results, or reload the page for a new run."
        : 'The run stopped. Reload the page to try again — the models already downloaded stay cached.',
    ok,
  );
  (canRetryGoogle() ? $('retry-google') : $('close-run')).focus();
}

/** The results dialog, reopened from the page after the user closed it. */
function openResultsDialog() {
  if (!state.som && !state.google) return;
  openDialog('Benchmark results', 'Benchmark · finished');
  $('run').hidden = true;
  $('results').hidden = false;
  $('close-run').hidden = false;
  setStatus(state.finalMessage || 'Benchmark finished.', state.finalOk);
  $('cancel-benchmark').hidden = true;
  $('close-run').disabled = false;
  $('close-run-x').disabled = false;
  $('reload-run').hidden = false;
  syncRetryButton();
  setRecoveryNotice(state.interruption);
  $('download-diagnostics').hidden = !(state.attemptId || state.performance);
  renderSystemMetrics(state.performance ?? monitor.snapshot());
}

function readRunLock() {
  try {
    const raw = localStorage.getItem(RUN_LOCK_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value && typeof value.id === 'string' ? value : null;
  } catch {
    return null;
  }
}

function removeRunLock(id) {
  try {
    if (readRunLock()?.id === id) localStorage.removeItem(RUN_LOCK_KEY);
  } catch { /* private mode */ }
}

/**
 * A run is alive only if another tab answers on the lock channel. A timestamp alone is not evidence:
 * a tab killed for memory (the iOS case) leaves a recent lock behind and never heartbeats again.
 */
function isRunLockAlive(id, timeoutMs = RUN_LOCK_PROBE_MS) {
  if (typeof BroadcastChannel !== 'function') return Promise.resolve(false);
  return new Promise((resolve) => {
    let channel;
    const timer = setTimeout(() => {
      try { channel?.close(); } catch { /* ignore */ }
      resolve(false);
    }, timeoutMs);
    try {
      channel = new BroadcastChannel(RUN_LOCK_CHANNEL);
      channel.onmessage = (event) => {
        if (event.data?.type !== 'pong' || event.data.id !== id) return;
        clearTimeout(timer);
        try { channel.close(); } catch { /* ignore */ }
        resolve(true);
      };
      channel.postMessage({ type: 'ping', id });
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

/**
 * The lock of a run that may still be alive, or null. A lock is removed only when it is certainly
 * dead: its heartbeat stopped RUN_LOCK_STALE_MS ago, or it belongs to the run this tab's own marker
 * names (`ownRunId`) and nobody answers — a tab runs one document at a time, so the document that held
 * it is gone (killed or reloaded). Any other recent lock that does not answer is kept and treated as
 * alive: a tab busy in a long synchronous stage (MediaPipe's model setup) or suspended in the
 * background cannot answer, and a second tab must never "recover" a run that is still going.
 */
async function probeRunLock({ ownRunId = null } = {}) {
  const lock = readRunLock();
  if (!lock) return null;
  if (Date.now() - Number(lock.updatedAt || 0) >= RUN_LOCK_STALE_MS) {
    removeRunLock(lock.id);
    return null;
  }
  if (await isRunLockAlive(lock.id)) return lock;
  if (ownRunId && lock.runId === ownRunId) {
    removeRunLock(lock.id);
    return null;
  }
  return { ...lock, unanswered: true };
}

/** Writes the lock and keeps it fresh until released (a heartbeat restores it if it was removed). */
function holdRunLock(id, attemptId, runId) {
  const now = Date.now();
  try {
    localStorage.setItem(RUN_LOCK_KEY, JSON.stringify({ id, attemptId, runId, updatedAt: now }));
  } catch {
    return { id, release() {} };
  }
  // A simultaneous start in two tabs resolves deterministically: the last writer wins and the first
  // one sees a different id immediately.
  if (readRunLock()?.id !== id) return null;
  const heartbeat = setInterval(() => {
    try {
      const current = readRunLock();
      // Restored when missing (a tab that came back from a long background suspension), never taken
      // over from another run.
      if (!current || current.id === id) localStorage.setItem(RUN_LOCK_KEY, JSON.stringify({ ...(current ?? { id, attemptId, runId }), updatedAt: Date.now() }));
    } catch { /* storage can be unavailable in private modes */ }
  }, RUN_LOCK_HEARTBEAT_MS);
  return {
    id,
    release() {
      clearInterval(heartbeat);
      removeRunLock(id);
    },
  };
}

/**
 * This library's own DecisionModel. The `DecisionModel` export is the browser's built-in one wherever the
 * browser ships the Decisions API, and the SOM WebCore column would then measure the browser's engine.
 * Newer builds export `LibraryDecisionModel`; older ones export the class factory and the default
 * backend, which build the same class.
 * @param {any} core the `@som-web/core` module
 */
function libraryDecisionModel(core) {
  if (core.LibraryDecisionModel) return core.LibraryDecisionModel;
  const native = core.getNativeDecisionModel?.();
  if (native && core.DecisionModel === native && core.createDecisionModelClass && core.defaultBackend) {
    return core.createDecisionModelClass(core.defaultBackend);
  }
  return core.DecisionModel;
}

/** Best-effort cross-tab guard. It is synchronous so the first model download keeps the click's activation. */
function acquireRunLock(attemptId, runId = null) {
  const existing = readRunLock();
  if (existing && Date.now() - Number(existing.updatedAt || 0) < RUN_LOCK_STALE_MS) return null;
  const id = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return holdRunLock(id, attemptId, runId);
}

/**
 * The Google page of a run takes over the lock the previous page kept through the hand-off (same
 * id), so no other tab can start or "recover" a run in between. Null when another run holds it.
 */
function adoptRunLock(id, attemptId, runId) {
  if (typeof id !== 'string' || !id) return null;
  const existing = readRunLock();
  if (existing && existing.id !== id && Date.now() - Number(existing.updatedAt || 0) < RUN_LOCK_STALE_MS) return null;
  return holdRunLock(id, attemptId, runId);
}

function releaseRunLock() {
  state.runLock?.release();
  state.runLock = null;
}

function releaseRunLockOnPage() {
  releaseRunLock();
}

/** Answers a liveness probe from another tab. */
const lockChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(RUN_LOCK_CHANNEL) : null;
lockChannel?.addEventListener('message', (event) => {
  if (event.data?.type !== 'ping') return;
  if (!state.runLock || event.data.id !== state.runLock.id) return;
  try { lockChannel.postMessage({ type: 'pong', id: state.runLock.id }); } catch { /* ignore */ }
});

function evaluateDeviceSupport(environment) {
  const env = environment ?? {};
  const adapter = env.webgpu?.adapter ?? null;
  const memory = Number.isFinite(env.deviceMemory) ? env.deviceMemory : null;
  const checks = [
    { id: 'secure', label: 'Secure HTTPS context', pass: Boolean(env.isSecureContext), required: true },
    { id: 'webgpu', label: 'WebGPU API (navigator.gpu)', pass: Boolean(navigator.gpu), required: true },
    { id: 'adapter', label: 'WebGPU adapter available', pass: Boolean(adapter), required: true },
    { id: 'wasm', label: 'WebAssembly available', pass: typeof WebAssembly === 'object', required: true },
    { id: 'cores', label: 'At least 2 CPU cores reported', pass: Number(env.hardwareConcurrency) >= 2, required: true },
    {
      id: 'memory',
      label: 'Device memory reported (≥ 4 GB)',
      pass: memory === null ? null : memory >= 4,
      required: false,
      detail: memory === null ? 'Not exposed by this browser; proceeding with the WebGPU adapter check.' : `Reported: ${memory} GB`,
    },
  ];
  // iPhone/iPad: a warning, never a block. Google runs in its own page and a closed tab keeps SOM.
  const warning = SOM_ONLY ? null : mobileGoogleWarning(APPLE_MOBILE);
  if (warning) checks.push({ id: 'mobile-memory', label: warning.title, pass: null, required: false, informational: true, detail: warning.short });
  const requiredFailed = checks.filter((check) => check.required && check.pass !== true);
  return { ok: requiredFailed.length === 0, checks, requiredFailed };
}

function renderDeviceCheck(support) {
  const box = $('device-check');
  const list = $('device-check-list');
  if (!box || !list) return;
  box.hidden = false;
  box.dataset.state = support.ok ? 'pass' : 'fail';
  list.replaceChildren();
  for (const check of support.checks) {
    const item = document.createElement('li');
    item.dataset.state = check.pass === true ? 'pass' : check.pass === false ? 'fail' : 'warn';
    item.textContent = check.detail ? `${check.label} — ${check.detail}` : check.label;
    list.append(item);
  }
  const counted = support.checks.filter((check) => !check.informational);
  const passed = counted.filter((check) => check.pass === true).length;
  const memoryCheck = support.checks.find((check) => check.id === 'memory');
  const memoryNote = memoryCheck?.pass === null ? ' · memory not reported' : memoryCheck?.pass === false ? ' · low memory' : '';
  const mobileNote = support.checks.some((check) => check.id === 'mobile-memory') ? ' · iPhone/iPad note' : '';
  setText(
    'device-check-summary',
    `Device check · ${support.ok ? 'ready' : 'failed'} · ${passed}/${counted.length} checks${memoryNote}${mobileNote}`,
  );
  const message = $('device-check-message');
  if (message) {
    const base = support.ok
      ? 'Device supports the benchmark. The two engines run one at a time, each in its own page: Google starts in a fresh page after SOM WebCore finishes.'
      : `This device is missing a required capability: ${support.requiredFailed.map((check) => check.label).join(', ')}. The benchmark is disabled.`;
    message.textContent = `${base}${SOM_ONLY ? ' This page is configured to measure SOM WebCore only.' : ''}`;
  }
  if (!support.ok) $('device-check-details').open = true;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function stats(samples) {
  const values = samples.map((sample) => sample.ms).filter(Number.isFinite).sort((a, b) => a - b);
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    n: values.length,
    p50: quantile(values, 0.5),
    p95: quantile(values, 0.95),
    mean: values.length ? sum / values.length : null,
    min: values[0] ?? null,
    max: values[values.length - 1] ?? null,
  };
}

// The progress bars show corpus coverage, not elapsed time: a fast device finishes the 311-item
// corpus (308 measured after 3 warm-ups) in seconds, so `elapsed / budget` made the bar stop near
// zero and look stuck. Load/GPU preparation gets the first 15 % of each bar; measurements fill it.
const COVERAGE_LOAD_SHARE = 0.15;
function corpusCoverage(run, fallbackTotal = 0) {
  if (!run) return null;
  const total = run.corpusTotal ?? fallbackTotal ?? 0;
  const measured = run.samples?.length ?? 0;
  const processed = run.processed ?? measured + (run.warmups ?? 0);
  return { processed, total, measured, complete: total > 0 ? processed >= total : Boolean(run.exhausted === false) };
}
function coverageLabel(run) {
  const coverage = corpusCoverage(run, state.corpus?.items?.length ?? 0);
  if (!coverage?.total) return run?.samples?.length ? `${run.samples.length} decisions` : '';
  return coverage.complete
    ? `corpus complete · ${coverage.measured} measured`
    : `${coverage.processed}/${coverage.total} corpus · ${coverage.measured} measured`;
}
function corpusProgress(processed, total) {
  return total > 0 ? Math.min(1, Math.max(0, processed / total)) : 0;
}

async function probeEnvironment() {
  const nav = navigator;
  // Low-entropy client hints only: enough to name the browser without the high-entropy
  // architecture/model/platform-version fingerprint.
  const uaData = nav.userAgentData
    ? { brands: nav.userAgentData.brands ?? [], mobile: Boolean(nav.userAgentData.mobile), platform: nav.userAgentData.platform ?? null }
    : null;
  const connection = nav.connection
    ? {
        effectiveType: nav.connection.effectiveType ?? null,
        downlink: Number.isFinite(nav.connection.downlink) ? nav.connection.downlink : null,
        rtt: Number.isFinite(nav.connection.rtt) ? nav.connection.rtt : null,
        saveData: Boolean(nav.connection.saveData),
      }
    : null;
  const env = {
    userAgent: nav.userAgent,
    language: nav.language,
    platform: nav.platform,
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
    deviceMemory: nav.deviceMemory ?? null,
    isSecureContext: isSecureContext,
    crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    onLine: nav.onLine,
    uaData,
    connection,
    screen: {
      width: screen.width,
      height: screen.height,
      pixelRatio: window.devicePixelRatio ?? null,
    },
    viewport: { width: innerWidth, height: innerHeight },
    maxTouchPoints: nav.maxTouchPoints ?? null,
    webgpu: { hasNavigatorGpu: !!nav.gpu, adapter: null, error: null },
  };
  if (nav.gpu) {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const limits = {};
      if (adapter?.limits) {
        for (const key of ['maxBufferSize', 'maxStorageBufferBindingSize', 'maxComputeWorkgroupStorageSize', 'maxComputeInvocationsPerWorkgroup', 'maxTextureDimension2D', 'maxBindGroups']) {
          const value = adapter.limits[key];
          if (Number.isFinite(value)) limits[key] = value;
        }
      }
      env.webgpu.adapter = adapter
        ? {
            info: adapter.info
              ? {
                  vendor: adapter.info.vendor,
                  architecture: adapter.info.architecture,
                  device: adapter.info.device,
                  description: adapter.info.description,
                  isFallbackAdapter: adapter.info.isFallbackAdapter,
                }
              : null,
            features: [...adapter.features].slice(0, 32),
            limits,
          }
        : null;
    } catch (error) {
      env.webgpu.error = describeError(error);
    }
  }
  return env;
}

/** A short, stable summary sent to the API; the API recomputes everything it can. */
function summarizeRun(run) {
  if (!run) return { status: 'missing' };
  const timing = stats(run.samples);
  const correct = run.samples.filter((sample) => sample.correct).length;
  const warmups = run.warmups ?? 0;
  const processed = run.processed ?? run.samples.length + warmups;
  const corpusTotal = run.corpusTotal ?? null;
  const corpusComplete = corpusTotal ? processed >= corpusTotal : !run.exhausted;
  return {
    status: run.status,
    engine: run.engine,
    model: run.model,
    loadMs: run.loadMs,
    durationMs: run.durationMs,
    decisions: run.samples.length,
    warmups,
    processed,
    corpusTotal,
    corpusComplete,
    exhausted: run.exhausted,
    cache: run.cache ?? null,
    stats: timing,
    accuracy: run.samples.length ? correct / run.samples.length : null,
    samples: run.samples.map((sample) => ({ id: sample.id, ms: sample.ms, label: sample.label })),
    error: run.error ?? null,
    stage: run.stage ?? null,
  };
}

async function fetchCorpus() {
  const response = await fetch(`${API}/corpus`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`corpus API: HTTP ${response.status}`);
  return response.json();
}

async function fetchLocalCorpus() {
  const response = await fetch('./corpus.json', { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`local corpus: HTTP ${response.status}`);
  return response.json();
}

async function fetchHealth() {
  try {
    const response = await fetch(`${API}/health`, { headers: { Accept: 'application/json' } });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok, ...body };
  } catch (error) {
    return { ok: false, database: 'unreachable', error: describeError(error) };
  }
}

async function requestSession(budgetSeconds) {
  const response = await fetch(`${API}/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ budgetSeconds, protocol: state.corpus.protocol, corpusHash: state.corpus.hash }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `session API: HTTP ${response.status}`);
  return body;
}

/**
 * Runs SOM WebCore over the corpus: one session per public question, all kept open so the core
 * shares one 644 MB model per page/tier (the weights download once). The caller's AbortSignal
 * aborts an in-flight create()/decide(); the finally block destroys every session and yields a task
 * so the worker can release the model before the Google engine is loaded.
 */
async function runSom(corpus, budgetMs, onProgress, shouldCancel, signal) {
  const samples = [];
  const failures = [];
  let loadMs = 0;
  let warmups = 0;
  let startedAt = null;
  let durationMs = 0;
  let exhausted = false;
  const models = new Map();
  const somController = new AbortController();
  const runSignal = signal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, somController.signal])
    : (signal ?? somController.signal);
  const idle = setIdleWatch({
    stage: 'som-download',
    idleMs: SOM_CREATE_IDLE_MS,
    label: 'SOM model download',
    onIdle: (error) => somController.abort(error),
  });
  try {
    const imported = (somCore ?? import('@som-web/core')).catch((error) => {
      throw new StageError('som-import', `SOM WebCore import failed: ${error?.message ?? error}`, { cause: error });
    });
    const core = await withTimeout(imported, GOOGLE_IMPORT_TIMEOUT_MS, {
      stage: 'som-import', label: 'SOM WebCore import', signal: runSignal,
    });
    const { configure } = core;
    const DecisionModel = libraryDecisionModel(core);
    configure({ catalog: SOM_CATALOG });
    const t0 = performance.now();
    for (const [key, question] of Object.entries(corpus.questions)) {
      const model = await withTimeout(DecisionModel.create({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        questions: [{ ...question, id: key }],
        signal: runSignal,
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (event) => {
            idle.touch();
            onProgress({ engine: 'som', phase: 'download', loaded: event.loaded });
          });
        },
      }), SOM_CREATE_TIMEOUT_MS, { stage: 'som-download', label: 'SOM model load', signal: runSignal });
      models.set(key, model);
    }
    idle.stop();
    loadMs = performance.now() - t0;
    for (const item of corpus.items) {
      if (shouldCancel()) break;
      throwIfAborted(signal);
      if (startedAt !== null && performance.now() - startedAt >= budgetMs) { exhausted = true; break; }
      const model = models.get(item.question);
      if (!model) continue;
      const t = performance.now();
      const result = await withTimeout(model.decide(item.input, { signal: runSignal }), SOM_DECISION_TIMEOUT_MS, {
        stage: 'som-decisions',
        label: `SOM decision #${samples.length + warmups + 1}`,
        signal: runSignal,
      });
      const ms = performance.now() - t;
      if (warmups < WARMUP) { warmups += 1; continue; }
      if (startedAt === null) startedAt = performance.now() - ms;
      const decision = result[item.question];
      const label = decision?.label ?? null;
      samples.push({ id: item.id, ms, label, expected: item.expected, correct: label === item.expected });
      onProgress({
        engine: 'som',
        phase: 'running',
        decisions: samples.length,
        warmups,
        processed: Math.min(corpus.items.length, samples.length + warmups),
        elapsedMs: performance.now() - startedAt,
      });
    }
    if (startedAt !== null) durationMs = performance.now() - startedAt;
    return {
      status: failures.length ? 'failed' : 'ok',
      engine: 'som',
      model: 'laya-multilingual',
      loadMs,
      durationMs,
      samples,
      failures,
      exhausted,
      warmups,
      processed: Math.min(corpus.items.length, samples.length + warmups),
      corpusTotal: corpus.items.length,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      status: 'failed',
      engine: 'som',
      model: 'laya-multilingual',
      loadMs,
      durationMs,
      samples,
      failures: [describeError(error)],
      error: describeError(error),
      stage: error?.stage ?? 'som',
      exhausted,
      warmups,
      processed: Math.min(corpus.items.length, samples.length + warmups),
      corpusTotal: corpus.items.length,
    };
  } finally {
    idle.stop();
    for (const model of models.values()) {
      try { model.destroy(); } catch { /* ignore */ }
    }
    await nextTask();
  }
}

function createGoogleMaker(module, fileset, baseOptions) {
  return module.DecisionMaker.createFromOptions(fileset, {
    baseOptions: { delegate: 'GPU', ...baseOptions },
    maxNumTokens: 256,
  });
}

/**
 * Loads the Google model through the explicit Cache Storage cache (the Hugging Face response is
 * `cache-control: no-store`, so the HTTP cache never keeps the 678 MB file). A cache hit avoids the
 * network entirely; a miss downloads once into the cache and then streams the cached body into the
 * Wasm heap. The kit's default path does `arrayBuffer()` plus a heap copy (~1.36 GB peak), so both
 * the cached and the network streams still use `modelAssetBuffer` + `modelAssetSize`.
 */
async function loadGoogleModel(module, fileset, { signal, onProgress }) {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal.reason ?? abortError());
  if (signal?.aborted) throw signal.reason;
  signal?.addEventListener('abort', forwardAbort, { once: true });
  let idle = null;
  let loaded = 0;
  let total = 0;
  const t0 = performance.now();
  const cacheKey = googleModelCacheKey(location.href);
  const report = (event) => {
    try { onProgress({ engine: 'google', ...event }); } catch { /* the UI must never break the run */ }
  };
  try {
    report({ phase: 'stage', stage: LOCAL_MODELS ? 'google-local-model' : 'google-cache' });
    idle = setIdleWatch({
      stage: 'google-download',
      idleMs: GOOGLE_DOWNLOAD_IDLE_MS,
      label: 'Google model download',
      onIdle: (error) => controller.abort(error),
    });
    let opened;
    try {
      opened = await openGoogleModel({
        url: KIT_MODEL,
        cacheKey,
        local: LOCAL_MODELS,
        signal: controller.signal,
        localStorageImpl: globalThis.localStorage,
        storage: globalThis.navigator?.storage,
        onProgress(event) {
          idle?.touch();
          if (event.phase === 'download') {
            loaded = event.loaded;
            total = event.total;
            report({ phase: 'download', loaded: event.loaded, total: event.total, caching: event.caching });
          } else if (event.phase === 'stage') {
            report({ phase: 'stage', ...event });
          }
        },
      });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      throw new StageError('google-download', `Google model download failed: ${error?.message ?? error}`, { cause: error, retryable: true });
    }
    idle?.stop();
    idle = null;
    const cache = {
      status: opened.status,
      cached: opened.cached,
      size: opened.size,
      savedAt: opened.savedAt ?? null,
    };
    state.googleCache = cache;
    report({
      phase: 'stage',
      stage: opened.status === 'local'
        ? 'google-local-model'
        : opened.status === 'hit'
          ? 'google-cache-hit'
          : opened.status === 'stored' ? 'google-cache-saved' : 'google-cache-unavailable',
      cache,
    });
    const response = opened.response;
    const size = opened.size || Number(response?.headers?.get('content-length') || 0);
    const encoding = String(response?.headers?.get('content-encoding') || 'identity').toLowerCase();
    if (!response?.body || !(size > 0) || (encoding && encoding !== 'identity')) {
      // No usable length (or a compressed body): the kit has to download it itself. There is no
      // byte progress in that path, so the stage keeps a hard bound only.
      try { controller.abort(); } catch { /* ignore */ }
      report({ phase: 'stage', stage: 'google-create', cache });
      const maker = await withTimeout(createGoogleMaker(module, fileset, { modelAssetPath: KIT_MODEL }), GOOGLE_MODEL_TIMEOUT_MS, {
        stage: 'google-create',
        label: 'Google model load',
        signal,
      });
      return { maker, size: 0, loadMs: performance.now() - t0, cache };
    }
    if (cache.status === 'hit' || cache.status === 'stored') {
      report({ phase: 'stage', stage: 'google-create', cache });
      const maker = await withTimeout(createGoogleMaker(module, fileset, { modelAssetBuffer: response.body.getReader(), modelAssetSize: size }), GOOGLE_MODEL_TIMEOUT_MS, {
        stage: 'google-create',
        label: 'Google model load',
        signal,
      });
      return { maker, size, loadMs: performance.now() - t0, cache };
    }
    // Quota/no-cache/store-failed: the response is a live network stream. Wrap it to report bytes
    // and to keep the idle watch working until the last byte.
    let announcedCreate = false;
    const stream = response.body.pipeThrough(new TransformStream({
      transform(chunk, streamController) {
        loaded += chunk.byteLength;
        idle?.touch();
        report({ phase: 'download', loaded, total: size || total, caching: false });
        if (!announcedCreate && size > 0 && loaded >= size) {
          announcedCreate = true;
          report({ phase: 'stage', stage: 'google-create', total: size, cache });
        }
        streamController.enqueue(chunk);
      },
    }));
    idle = setIdleWatch({
      stage: 'google-download',
      idleMs: GOOGLE_DOWNLOAD_IDLE_MS,
      label: `Google model download (${(loaded / 1e6).toFixed(1)} of ${(size / 1e6).toFixed(1)} MB)`,
      onIdle: (error) => controller.abort(error),
    });
    const maker = await withTimeout(createGoogleMaker(module, fileset, { modelAssetBuffer: stream.getReader(), modelAssetSize: size }), GOOGLE_MODEL_TIMEOUT_MS, {
      stage: 'google-create',
      label: 'Google model load',
      signal,
      onTimeout: () => controller.abort(new StageError('google-create', 'Google model load timed out')),
    });
    idle?.stop();
    idle = null;
    if (loaded !== size) {
      try { maker.close(); } catch { /* ignore */ }
      throw new StageError('google-download', `Google model stream ended at ${loaded} of ${size} bytes`);
    }
    return { maker, size, loadMs: performance.now() - t0, cache };
  } finally {
    idle?.stop();
    signal?.removeEventListener('abort', forwardAbort);
  }
}

async function runGoogle(corpus, budgetMs, onProgress, shouldCancel, signal) {
  let maker = null;
  const samples = [];
  let loadMs = 0;
  let warmups = 0;
  let startedAt = null;
  let durationMs = 0;
  let exhausted = false;
  let cache = null;
  const stageReporter = (stage, extra = {}) => onProgress({ engine: 'google', phase: 'stage', stage, ...extra });
  try {
    stageReporter('google-import');
    const module = await withTimeout(import(`${KIT_CDN}/decision_bundle.mjs`), GOOGLE_IMPORT_TIMEOUT_MS, {
      stage: 'google-import', label: 'Google kit import', signal,
    });
    throwIfAborted(signal);
    stageReporter('google-wasm');
    const fileset = await withTimeout(module.FilesetResolver.forDecisionTasks(`${KIT_CDN}/wasm`), GOOGLE_WASM_TIMEOUT_MS, {
      stage: 'google-wasm', label: 'Google Wasm runtime', signal,
    });
    throwIfAborted(signal);
    const loaded = await loadGoogleModel(module, fileset, { signal, onProgress });
    maker = loaded.maker;
    cache = loaded.cache;
    state.activeMaker = maker;
    loadMs = loaded.loadMs;
    throwIfAborted(signal);
    stageReporter('google-decisions');
    for (const item of corpus.items) {
      if (shouldCancel()) break;
      throwIfAborted(signal);
      if (startedAt !== null && performance.now() - startedAt >= budgetMs) { exhausted = true; break; }
      const question = corpus.questions[item.question];
      const t = performance.now();
      const raw = await withTimeout(maker.evaluate(item.input, { questions: [question] }), GOOGLE_DECISION_TIMEOUT_MS, {
        stage: 'google-decisions',
        label: `Google decision #${samples.length + warmups + 1}`,
        signal,
        onTimeout: () => { try { maker?.close(); } catch { /* ignore */ } },
      });
      const ms = performance.now() - t;
      if (warmups < WARMUP) { warmups += 1; continue; }
      if (startedAt === null) startedAt = performance.now() - ms;
      const decision = raw[question.id];
      const label = decision?.label ?? null;
      samples.push({ id: item.id, ms, label, expected: item.expected, correct: label === item.expected });
      onProgress({
        engine: 'google',
        phase: 'running',
        decisions: samples.length,
        warmups,
        processed: Math.min(corpus.items.length, samples.length + warmups),
        elapsedMs: performance.now() - startedAt,
      });
    }
    if (startedAt !== null) durationMs = performance.now() - startedAt;
    return {
      status: 'ok',
      engine: 'google',
      model: `@mediapipe/tasks-decision@${KIT_VERSION}`,
      loadMs,
      durationMs,
      samples,
      failures: [],
      exhausted,
      cache,
      warmups,
      processed: Math.min(corpus.items.length, samples.length + warmups),
      corpusTotal: corpus.items.length,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      status: 'failed',
      engine: 'google',
      model: `@mediapipe/tasks-decision@${KIT_VERSION}`,
      loadMs,
      durationMs,
      samples,
      failures: [describeError(error)],
      error: describeError(error),
      stage: error?.stage ?? 'google-run',
      exhausted,
      cache,
      warmups,
      processed: Math.min(corpus.items.length, samples.length + warmups),
      corpusTotal: corpus.items.length,
    };
  } finally {
    try { maker?.close(); } catch { /* ignore */ }
    if (state.activeMaker === maker) state.activeMaker = null;
    await nextTask();
  }
}

/**
 * SOM WebCore destroyed its sessions; give the browser time to run the queued worker unload before
 * Google's model is created. The stage is visible in the dialog, so the wait is not a silent pause.
 */
async function waitForSomRelease() {
  await nextTask();
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  await sleep(RELEASE_WAIT_MS);
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
}

function renderQuestions(corpus) {
  const body = $('questions-body');
  const keyBody = $('corpus-body');
  body.replaceChildren();
  keyBody.replaceChildren();
  for (const [key, question] of Object.entries(corpus.questions)) {
    const row = document.createElement('tr');
    const options = (question.options ?? []).map((option) => option.label).join(', ') || (question.type === 'boolean' ? 'true, false' : '—');
    for (const value of [key, question.type, question.prompt, options]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }
  const fragment = document.createDocumentFragment();
  for (const item of corpus.items) {
    const row = document.createElement('tr');
    row.dataset.itemId = item.id;
    const id = document.createElement('td');
    id.textContent = item.id;
    const input = document.createElement('td');
    input.textContent = item.input;
    const question = document.createElement('td');
    question.textContent = item.question;
    const expected = document.createElement('td');
    expected.textContent = item.expected;
    row.append(id, input, question, expected);
    fragment.append(row);
  }
  keyBody.append(fragment);
  setText('corpus-version', corpus.version);
  setText('corpus-hash', corpus.hash);
}

function formatMetric(value, digits = 0, suffix = '') {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toFixed(digits)}${suffix}`;
}

function metricCell(value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  cell.className = 'numeric';
  return cell;
}

/** The "system impact" table: what the run cost the browser and the machine, per engine. */
function renderSystemMetrics(performance) {
  const section = $('system');
  const body = $('system-body');
  if (!section || !body) return;
  const total = performance?.total;
  if (!total) { section.hidden = true; return; }
  const groups = [total, performance.phases?.som, performance.phases?.google];
  const blocking = (group) => {
    if (performance.supported?.longtask) return formatMetric(group?.longTasks?.blockingMs, 0, ' ms');
    if (performance.supported?.loaf) return formatMetric(group?.loaf?.blockingMs, 0, ' ms');
    return '—';
  };
  const rows = [
    ['Main-thread blocking', ...groups.map(blocking)],
    ['Long tasks ≥ 50 ms', ...groups.map((g) => {
      if (!performance.supported?.longtask) return '—';
      return g?.longTasks?.count ? `${g.longTasks.count} (max ${formatMetric(g.longTasks.maxMs, 0, ' ms')})` : '0';
    })],
    ['Long animation frames', ...groups.map((g) => {
      if (!performance.supported?.loaf) return '—';
      return g?.loaf?.count ? `${g.loaf.count} (blocking ${formatMetric(g.loaf.blockingMs, 0, ' ms')})` : '0';
    })],
    ['Event-loop lag p95', ...groups.map((g) => formatMetric(g?.lag?.p95, 0, ' ms'))],
    ['Frames / FPS (avg · min)', ...groups.map((g) => {
      const frames = g?.frames;
      if (!frames?.frames) return '—';
      if (frames.frames < 10) return `${frames.frames} frames`;
      return `${frames.frames} · ${formatMetric(frames.fpsAvg, 0)} · ${formatMetric(frames.fpsMin, 0)}`;
    })],
    ['Jank frames (≥ 50 ms)', ...groups.map((g) => formatMetric(g?.frames?.jankPct, 1, ' %'))],
    ['CPU pressure (worst)', ...groups.map((g) => (g?.pressure?.supported ? (g.pressure.samples ? (g.pressure.worst ?? 'unknown') : '—') : 'n/a'))],
    ['JS heap peak', ...groups.map((g) => (g?.memory?.supported ? formatMetric(g.memory.usedHeapPeakMb, 0, ' MB') : 'n/a'))],
    ['Network during decisions', ...groups.map((g) => (Number.isFinite(g?.network?.duringDecisions) ? `${g.network.duringDecisions} request${g.network.duringDecisions === 1 ? '' : 's'}` : '—'))],
    ['Errors captured', ...groups.map((g) => formatMetric(g?.errors?.count, 0))],
  ];
  body.replaceChildren();
  for (const [label, all, som, google] of rows) {
    const row = document.createElement('tr');
    const head = document.createElement('th');
    head.scope = 'row';
    head.textContent = label;
    row.append(head, metricCell(all), metricCell(som), metricCell(google));
    body.append(row);
  }
  section.hidden = false;
  setText('system-note', `Measured in this browser during the run (${performance.supported?.longtask ? 'Long Tasks' : 'event-loop lag and frames'} API). Self-reported, one run; read it as a cost indicator, not a certified measurement.`);
  const cache = performance?.cache?.googleModel ?? state.googleCache;
  setText('cache-note', cache
    ? `Google model cache: ${cacheStatusLabel(cache.status, cache.size)}${cache.savedAt ? ` · saved ${new Date(cache.savedAt).toLocaleString()}` : ''}.`
    : '');
}

const ENGINE_NAMES = Object.freeze({ som: 'SOM WebCore', google: 'Google MediaPipe' });

/** The state a result tile shows: measured, running, failed, closed by the browser or not run. */
function engineState(run, partial) {
  if (!run) return partial ? 'running' : 'missing';
  if (run.status === 'ok') return 'ok';
  return run.interrupted ? 'crashed' : 'failed';
}

/**
 * The comparison tiles: one hero number per engine (the median decision) and a one-line verdict.
 * The table below keeps every number; the tiles answer "which one is faster here?" first.
 */
/** The tile's one line about a closed tab (the recovery notice above it has the full story). */
function interruptionLine(interruption) {
  if (!interruption) return 'The browser closed the tab before this engine finished.';
  if (interruption.reason === 'background') return 'Closed by the browser while the tab was in the background.';
  if (interruption.reason === 'closed') return 'The page was closed before this engine finished.';
  if (interruption.reason === 'killed') {
    return /decisions$/.test(String(interruption.stage ?? ''))
      ? 'The browser closed the tab while the model ran (out of memory).'
      : 'The browser closed the tab while loading the model (out of memory).';
  }
  return 'The page was left before this engine finished.';
}

function renderTiles({ partial = false } = {}) {
  // While the second engine still runs, its progress card is the live view: the tiles and the
  // verdict appear once both engines have a result (the table already shows the first one).
  $('results-tiles').hidden = partial;
  for (const engine of ['som', 'google']) {
    const run = state[engine];
    const tile = $(`tile-${engine}`);
    if (!tile) continue;
    const status = engineState(run, partial);
    const timing = stats(run?.samples ?? []);
    tile.dataset.state = status;
    tile.dataset.winner = 'false';
    setText(`tile-${engine}-value`, status === 'ok' && timing.p50 !== null ? timing.p50.toFixed(1) : '—');
    const correct = (run?.samples ?? []).filter((sample) => sample.correct).length;
    const accuracy = run?.samples?.length ? `${((correct / run.samples.length) * 100).toFixed(1)}% correct` : null;
    let detail;
    if (status === 'ok') {
      detail = [`${timing.n} decisions`, timing.p95 !== null ? `p95 ${timing.p95.toFixed(1)} ms` : null, accuracy].filter(Boolean).join(' · ');
    } else if (status === 'running') {
      detail = engine === 'google' ? 'Measuring in a fresh page…' : 'Measuring…';
    } else if (status === 'crashed') {
      detail = interruptionLine(state.interruption);
    } else if (status === 'failed') {
      detail = run.error?.name === 'AbortError' ? 'Canceled.' : `Failed at ${run.error?.stage ?? run.stage ?? 'an unknown stage'}: ${run.error?.message ?? 'unknown error'}`;
    } else {
      detail = engine === 'google' && SOM_ONLY ? 'Not run (SOM-only configuration).' : 'Not run.';
    }
    setText(`tile-${engine}-detail`, detail);
  }
  const som = stats(state.som?.samples ?? []);
  const google = stats(state.google?.samples ?? []);
  let verdict = '';
  if (state.som?.status === 'ok' && state.google?.status === 'ok' && som.p50 && google.p50) {
    const ratio = google.p50 / som.p50;
    const winner = ratio >= 1.05 ? 'som' : ratio <= 1 / 1.05 ? 'google' : null;
    if (winner) $(`tile-${winner}`).dataset.winner = 'true';
    verdict = ratio >= 1.05
      ? `SOM WebCore is ${ratio.toFixed(1)}× faster at the median on this device.`
      : ratio <= 1 / 1.05
        ? `Google MediaPipe is ${(1 / ratio).toFixed(1)}× faster at the median on this device.`
        : 'Both engines are within 5% of each other at the median on this device.';
  } else if (partial || state.google?.interrupted) {
    // Partial: the progress cards are live. Interrupted: the recovery notice explains it.
    verdict = '';
  } else if (state.som?.status === 'ok' && !state.google) {
    verdict = SOM_ONLY ? 'SOM WebCore is measured (SOM-only configuration).' : 'SOM WebCore is measured. Google did not run.';
  } else if (state.som?.status === 'ok') {
    verdict = 'SOM WebCore is measured. Google did not finish.';
  }
  setText('results-verdict', verdict);
}

/** `partial` renders the engine that already finished while the other one is still measuring. */
function renderResults({ partial = false } = {}) {
  const body = $('results-body');
  body.replaceChildren();
  renderTiles({ partial });
  for (const [engine, run] of [['som', state.som], ['google', state.google]]) {
    const row = document.createElement('tr');
    const timing = stats(run?.samples ?? []);
    const correct = (run?.samples ?? []).filter((sample) => sample.correct).length;
    const accuracy = run?.samples?.length ? `${((correct / run.samples.length) * 100).toFixed(1)}%` : '—';
    const status = engineState(run, partial);
    const values = [
      ENGINE_NAMES[engine],
      status === 'ok' ? String(timing.n)
        : status === 'crashed' ? 'tab closed'
          : status === 'failed' ? `failed (${run.samples?.length ?? 0})`
            : status === 'running' ? 'measuring…' : 'not run',
      timing.p50?.toFixed(1) ?? '—',
      timing.p95?.toFixed(1) ?? '—',
      timing.mean?.toFixed(1) ?? '—',
      accuracy,
      run?.loadMs ? seconds(run.loadMs) : '—',
    ];
    values.forEach((value, index) => {
      const cell = document.createElement(index === 0 ? 'th' : 'td');
      cell.textContent = value;
      if (index === 0) cell.scope = 'row';
      else cell.className = 'numeric';
      row.append(cell);
    });
    body.append(row);
  }
  const common = new Set((state.som?.samples ?? []).map((sample) => sample.id));
  const commonIds = new Set((state.google?.samples ?? []).map((sample) => sample.id).filter((id) => common.has(id)));
  const somLabels = new Map((state.som?.samples ?? []).map((sample) => [sample.id, sample.label]));
  const googleLabels = new Map((state.google?.samples ?? []).map((sample) => [sample.id, sample.label]));
  let agree = 0;
  for (const id of commonIds) if (somLabels.get(id) === googleLabels.get(id)) agree += 1;
  const note = $('results-note');
  if (partial) {
    note.textContent = state.som
      ? `SOM WebCore finished with ${state.som.samples.length} measured decisions; Google MediaPipe is still running. The cross-engine agreement appears when both finish.`
      : 'Waiting for the first engine to finish.';
  } else {
    note.textContent = commonIds.size
      ? `${commonIds.size} corpus items measured by both engines; label agreement on those: ${((agree / commonIds.size) * 100).toFixed(2)}%. Accuracy is computed from the public answer key.`
      : 'One of the engines did not complete, so there is no cross-engine agreement to report; the rows below show what was measured. Accuracy is computed from the public answer key.';
  }
  const corpusTotal = state.corpus?.items?.length ?? 0;
  const coverage = (run, label) => {
    if (!run) return `${label}: ${partial ? 'still measuring' : 'not run'}`;
    if (run.interrupted) return `${label}: the browser closed the tab before it finished`;
    if (run.status !== 'ok' && !run.samples?.length) return `${label}: failed at ${run.error?.stage ?? run.stage ?? 'an unknown stage'}`;
    const value = corpusCoverage(run, corpusTotal);
    if (!value?.total) return `${label}: ${value?.measured ?? 0} measured`;
    return value.complete
      ? `${label}: ${value.measured} measured — corpus complete`
      : `${label}: ${value.processed}/${value.total} items — budget reached`;
  };
  setText(
    'coverage-note',
    `Corpus: ${corpusTotal} items; ${Math.max(0, corpusTotal - WARMUP)} are measured after ${WARMUP} warm-ups. ${coverage(state.som, 'SOM')}; ${coverage(state.google, 'Google')}. The budget is a ceiling, not a target: a corpus-complete engine stops before it.`,
  );
  $('results').hidden = false;
  // While the second engine runs, the dialog shows progress and the first engine's row only: the
  // system impact, the JSON download and the submission belong to the finished run.
  $('results').querySelector('.send').hidden = partial;
  if (partial) {
    $('consent-box').hidden = true;
    $('submit-results').hidden = true;
    $('system').hidden = true;
  } else {
    syncSubmitState();
    renderSystemMetrics(state.performance ?? monitor.snapshot());
  }
  setText('submit-status', '');
}

/**
 * The Send button needs both engines, a configured database, an unused session and the privacy
 * consent. When a result cannot be sent at all, the consent and the button are not shown.
 */
function syncSubmitState() {
  const canSubmit = Boolean(state.session) && !state.submittedAt && state.som?.status === 'ok' && state.google?.status === 'ok' && state.som.samples.length > 0 && state.google.samples.length > 0;
  const consent = /** @type {HTMLInputElement} */ ($('consent'));
  const submit = /** @type {HTMLButtonElement} */ ($('submit-results'));
  // A sent result keeps its confirmation visible; the button stays disabled.
  $('consent-box').hidden = !canSubmit && !state.submittedAt;
  submit.hidden = !canSubmit && !state.submittedAt;
  submit.disabled = !canSubmit || !consent.checked;
  submit.title = !canSubmit
    ? 'Submission requires both engines to complete and the result database to be configured.'
    : !consent.checked ? 'Accept the privacy notice to send the result.' : '';
}

function buildPayload() {
  return {
    protocol: state.corpus.protocol,
    version: state.corpus.version,
    corpusHash: state.corpus.hash,
    budgetSeconds: state.budgetSeconds,
    sessionId: state.session?.sessionId ?? null,
    token: state.session?.token ?? null,
    attemptId: state.attemptId,
    startedAt: state.startedAt,
    finishedAt: nowIso(),
    order: ['som', 'google'],
    environment: state.environment,
    engines: { som: summarizeRun(state.som), google: summarizeRun(state.google) },
    performance: state.performance ?? monitor.snapshot(),
    diagnostics: {
      attemptId: state.attemptId,
      stage: state.stage,
      error: state.error,
      recovered: state.recovered ? { id: state.recovered.id, stage: state.recovered.stage, interrupted: state.recovered.interrupted } : null,
      run: {
        id: state.runId,
        documents: state.somPerformance ? 2 : 1,
        googleAttempts: state.googleAttempts,
        interruption: state.interruption,
      },
    },
  };
}

function downloadResults() {
  if (!state.som && !state.google) return;
  const payload = buildPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const suffix = state.som?.status === 'ok' && state.google?.status === 'ok' ? 'results' : `partial-${state.stage || 'run'}`;
  link.download = `som-webcore-benchmark-${suffix}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** The run's diagnostics as measured and sent by this page — works even when the run failed. */
function downloadDiagnostics() {
  const diagnostics = telemetry.export();
  const payload = {
    generatedAt: nowIso(),
    page: 'som-webcore-benchmark',
    attempt: diagnostics.attempt,
    terminal: diagnostics.terminal,
    events: diagnostics.events,
    state: {
      phase: state.phase,
      stage: state.stage,
      budgetSeconds: state.budgetSeconds,
      som: state.som ? summarizeRun(state.som) : null,
      google: state.google ? summarizeRun(state.google) : null,
      error: state.error,
      recovered: state.recovered,
      environment: state.environment,
      performance: state.performance ?? monitor.snapshot(),
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `som-webcore-benchmark-diagnostics-${state.attemptId ?? 'run'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function submitResults() {
  if (!state.session || !state.corpus) return;
  const consent = /** @type {HTMLInputElement} */ ($('consent'));
  if (!consent.checked) { setText('submit-status', 'Please read and accept the privacy notice before sending.'); return; }
  const button = /** @type {HTMLButtonElement} */ ($('submit-results'));
  button.disabled = true;
  setText('submit-status', 'Sending…');
  try {
    const response = await fetch(`${API}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(buildPayload()),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    state.submittedAt = nowIso();
    void persistRun(state.runRecordPhase ?? 'done');
    setText('submit-status', `Received. Run id: ${body.id ?? body.runId ?? 'unknown'}. Thank you — the aggregated comparison becomes more reliable with every run.`);
    button.disabled = true;
  } catch (error) {
    const problem = describeError(error);
    setText('submit-status', `Could not send: ${problem.message}. You can still download the JSON.`);
    button.disabled = false;
  }
}

const BUDGET_NOTES = Object.freeze({
  60: 'Full corpus on most devices.',
  180: 'Recommended.',
  300: 'For slower devices.',
  600: 'For very slow devices.',
});

function updateBudget() {
  const checked = document.querySelector('input[name="budget"]:checked');
  state.budgetSeconds = Number(checked?.value ?? 60);
  // Only the selected option's note is shown under the segmented control.
  setText('budget-note', BUDGET_NOTES[state.budgetSeconds] ?? '');
}

/** Deep links to the collapsed supporting sections (e.g. #privacy from the consent text). */
function openAnchoredDisclosure() {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (target instanceof HTMLDetailsElement) target.open = true;
}

/** The self-hosted demo-2 sets `localModels`; the public page is unchanged. */
function applyLocalDemoUI() {
  if (!LOCAL_MODELS) return;
  document.title = 'SOM Benchmark — SOM WebCore vs Google MediaPipe';
  // Said once each: the eyebrow names the demo, the lede says what runs, the note says where from.
  const eyebrow = document.querySelector('.eyebrow');
  if (eyebrow) eyebrow.textContent = 'SOM Benchmark · live demo';
  setText('hero-lede', 'SOM WebCore and Google MediaPipe run the same multilingual Laya model on the same public questions — both served from this machine, with no internet download.');
  setText('hero-model-note', 'Both models (≈ 644 MB + 678 MB) are inside this folder. Results stay on this device.');
  const notice = $('local-notice');
  if (notice) {
    notice.hidden = false;
    notice.textContent = 'No API, database or internet connection is used during a run.'
      + (SOM_ONLY ? ' This demo is configured to measure SOM WebCore only.' : '');
  }
  const step = $('tutorial-download-step');
  if (step) {
    step.innerHTML = '<strong>Both models are bundled in this demo.</strong> SOM WebCore (~644 MB) and the Google kit (~678 MB) are served from this folder, so there is no internet download. The budget is a ceiling, not a target: a fast device finishes the 311-item corpus (308 measured) before even 1 minute.';
  }
}

function messageForFailure(engineLabel, run) {
  const stage = run?.error?.stage ?? run?.stage ?? 'unknown';
  const detail = run?.error?.message ?? 'unknown error';
  return `${engineLabel} failed at ${stage}: ${detail}`;
}

/** Freezes the performance snapshot once; later calls return the same object. */
function finalizePerformance() {
  if (!state.performance) {
    try {
      monitor.mark('done');
      const own = monitor.stop();
      // One run, two documents: the SOM page's snapshot (saved at the handoff) plus this page's.
      state.performance = state.somPerformance ? mergeSnapshots(state.somPerformance, own) : own;
      if (state.googleCache) {
        state.performance.cache = { googleModel: state.googleCache };
      }
      // Keep a queued copy of the final snapshot (the terminal event also carries it as a beacon).
      telemetry.metric('run-summary', state.performance, { stage: state.stage || 'done' });
    } catch {
      state.performance = state.somPerformance ?? null;
    }
  }
  return state.performance;
}

/* ------------------------------------------------------------------------------------------------
 * Two documents, one run (run-flow.js). The record carries the run from the SOM page to the Google
 * page; the phase marker tells the next page load whether the previous one was killed mid-phase.
 * --------------------------------------------------------------------------------------------- */

function attemptSnapshot() {
  const attempt = telemetry.getAttempt();
  return attempt ? { id: attempt.id, seq: attempt.seq, stage: attempt.stage, startedAt: attempt.startedAt } : null;
}

/** Everything the next document needs to continue the run or to explain how it ended. */
function buildRunRecord(phase) {
  return {
    id: state.runId,
    phase,
    attemptId: state.attemptId,
    budgetSeconds: state.budgetSeconds,
    startedAt: state.startedAt,
    googleStartedAt: state.googleStartedAt,
    finishedAt: state.finishedAt,
    corpus: state.corpus
      ? { protocol: state.corpus.protocol, version: state.corpus.version, hash: state.corpus.hash, items: state.corpus.items.length }
      : null,
    session: state.session,
    environment: state.environment,
    som: state.som,
    google: state.google,
    somPerformance: state.somPerformance,
    performance: state.performance,
    googleCache: state.googleCache,
    googleAttempts: state.googleAttempts,
    interruption: state.interruption,
    error: state.error,
    finalMessage: state.finalMessage,
    finalOk: state.finalOk ?? null,
    submittedAt: state.submittedAt,
    telemetry: attemptSnapshot(),
  };
}

/** Saves the run record; the sessionStorage copy is written before the first await. */
async function persistRun(phase) {
  if (!state.runId || state.simulatingCrash) return { storedIn: 'none' };
  state.runRecordPhase = phase;
  try {
    const result = await runStore.save(buildRunRecord(phase));
    state.recordStoredIn = result.storedIn;
    return result;
  } catch {
    state.recordStoredIn = 'none';
    return { storedIn: 'none' };
  }
}

function restoreRun(record) {
  state.runId = record.id;
  state.attemptId = record.attemptId ?? state.attemptId;
  state.budgetSeconds = Number(record.budgetSeconds) || state.budgetSeconds;
  state.startedAt = record.startedAt ?? null;
  state.googleStartedAt = record.googleStartedAt ?? null;
  state.finishedAt = record.finishedAt ?? null;
  state.session = record.session ?? null;
  state.som = record.som ?? null;
  state.google = record.google ?? null;
  state.somPerformance = record.somPerformance ?? null;
  state.performance = record.performance ?? null;
  state.googleCache = record.googleCache ?? null;
  state.googleAttempts = Number(record.googleAttempts) || 0;
  state.interruption = record.interruption ?? null;
  state.error = record.error ?? null;
  state.finalMessage = record.finalMessage ?? '';
  state.finalOk = record.finalOk ?? undefined;
  state.submittedAt = record.submittedAt ?? null;
  state.runRecordPhase = record.phase ?? null;
  state.recordStoredIn = record.storedIn === 'idb' ? 'idb' : 'session';
  // The budget control shows the run's budget (it stays locked after a run).
  const radio = /** @type {HTMLInputElement | null} */ (document.querySelector(`input[name="budget"][value="${state.budgetSeconds}"]`));
  if (radio) radio.checked = true;
}

/** This document now owns the run's phase marker: its pagehide can say "closed", not "killed". */
function claimMarker(marker, options) {
  if (!runStore.writeMarker(marker, options)) return false;
  state.markerOwner = marker.runId;
  return true;
}

/** The phase ended normally (finished, failed or canceled): nothing is left to recover. */
function releaseMarker() {
  // A simulated kill (?crash=) leaves the marker exactly as a dead tab would.
  if (!state.markerOwner || state.simulatingCrash) return;
  runStore.clearMarker(state.markerOwner);
  state.markerOwner = null;
}

function markStage(stage) {
  if (state.markerOwner && !state.simulatingCrash) runStore.patchMarker(state.markerOwner, { stage, attemptId: state.attemptId });
}

/**
 * `?crash=<stage>` test hook: when the run reaches <stage>, the page reloads itself without any of
 * its pagehide bookkeeping (no "closed" mark, no abandoned event, no lock release) — exactly what a
 * tab killed by the browser leaves behind — so the recovery path can be exercised on any device.
 * The recovery page drops the hook from the URL, and "Try Google again" never carries it.
 */
function simulateCrashIfRequested(stage) {
  if (!RUN_URL.crashTest || state.simulatingCrash || stage !== RUN_URL.crashTest || !state.markerOwner) return;
  runStore.patchMarker(state.markerOwner, { simulated: stage });
  // From here on the page behaves like a dead tab until the reload commits (a long synchronous
  // stage can delay it): no marker update, no record update, no diagnostics event.
  state.simulatingCrash = true;
  telemetry.freeze();
  try { console.info(`[benchmark] ?crash=${stage}: simulating a tab closed by the browser`); } catch { /* ignore */ }
  location.reload();
}

/** Timers and the stage tracker of one document's share of a run. */
function createRunContext({ elapsedSinceMs = 0 } = {}) {
  const t0 = performance.now() - Math.max(0, elapsedSinceMs);
  let lastActivity = performance.now();
  const touch = (stage) => {
    lastActivity = performance.now();
    if (stage && stage !== state.stage) {
      state.stage = stage;
      telemetry.stage(stage);
      markStage(stage);
      simulateCrashIfRequested(stage);
    }
  };
  setText('elapsed', `Elapsed: ${seconds(performance.now() - t0)} s`);
  const elapsedTimer = setInterval(() => {
    setText('elapsed', `Elapsed: ${seconds(performance.now() - t0)} s`);
  }, 1000);
  // Performance snapshots update the attempt row without waiting for the submission (and without
  // one read of the whole metric tree per decision).
  const metricsTimer = setInterval(() => {
    try { telemetry.metric('progress', monitor.snapshot(), { stage: state.stage }); } catch { /* ignore */ }
  }, 15_000);
  // Last-resort watchdog: a stage that stops reporting progress for STALL_TIMEOUT_MS aborts the run
  // with the stage name, so the dialog, the lock and the database never stay stuck.
  const watchdog = setInterval(() => {
    if (state.phase !== 'running') return;
    const idleMs = performance.now() - lastActivity;
    if (idleMs < STALL_TIMEOUT_MS) return;
    const stage = state.stage || 'run';
    if (state.abortReason) return;
    state.abortReason = new StageError(stage, `No progress for ${Math.round(idleMs / 1000)} s`);
    try { state.controller?.abort(state.abortReason); } catch { /* ignore */ }
  }, 2000);
  return {
    touch,
    dispose() {
      clearInterval(elapsedTimer);
      clearInterval(metricsTimer);
      clearInterval(watchdog);
    },
  };
}

/** Google's kit over the corpus in the current document, with the live dialog updates. */
async function runGooglePhase(ctx, budgetMs) {
  const corpusTotal = state.corpus.items.length;
  const { touch } = ctx;
  setStatus(LOCAL_MODELS
    ? 'Local demo: loading the Google kit and the bundled model from this folder…'
    : 'Loading the Google kit and model — checking the browser cache before downloading ≈ 678 MB…');
  monitor.mark('google');
  monitor.setDeciding(false);
  const google = await runGoogle(state.corpus, budgetMs, (progress) => {
    if (progress.phase === 'download') {
      monitor.setDeciding(false);
      const percent = progress.total > 0 ? Math.round((progress.loaded / progress.total) * 100) : null;
      if (progress.total > 0) {
        if (!state.downloads.googleModel) {
          state.downloads.googleModel = true;
          monitor.recordDownload('google-model', progress.total, false);
        }
        touch('google-download');
        telemetry.progress({ engine: 'google', stage: 'google-download', loaded: progress.loaded, total: progress.total });
        setCard('google', 'running', progress.caching
          ? `Saving model… ${percent}% (${(progress.loaded / 1e6).toFixed(0)} / ${(progress.total / 1e6).toFixed(0)} MB)`
          : `Downloading model… ${percent}%`);
        setProgress('google', COVERAGE_LOAD_SHARE * Math.min(1, progress.loaded / progress.total));
      } else {
        touch('google-create');
        setCard('google', 'running', 'Loading kit and model…');
        setProgress('google', COVERAGE_LOAD_SHARE);
      }
    } else if (progress.phase === 'stage') {
      monitor.setDeciding(false);
      const stage = progress.stage ?? 'google';
      touch(stage);
      if (stage === 'google-import') {
        setStatus(LOCAL_MODELS ? 'Loading the Google kit from this folder…' : 'Loading the Google kit from the CDN…');
        setCard('google', 'running', 'Loading the kit…');
      } else if (stage === 'google-wasm') {
        setStatus('Loading the Google Wasm runtime…');
        setCard('google', 'running', 'Loading the Wasm runtime…');
      } else if (stage === 'google-cache') {
        setStatus('Checking the browser cache for the Google model…');
        setCard('google', 'running', 'Checking the cache…');
      } else if (stage === 'google-cache-hit') {
        const size = progress.cache?.size ?? progress.size ?? 0;
        state.googleCache = progress.cache ?? null;
        if (!state.downloads.googleModel) {
          state.downloads.googleModel = true;
          monitor.recordDownload('google-model', size, true);
        }
        setStatus(`Using the cached Google model (${(size / 1e6).toFixed(0)} MB) — no download this run. Loading it into the GPU…`);
        setCard('google', 'running', `Cached model (${(size / 1e6).toFixed(0)} MB)`);
        setProgress('google', COVERAGE_LOAD_SHARE);
      } else if (stage === 'google-cache-saved') {
        const size = progress.cache?.size ?? progress.size ?? 0;
        state.googleCache = progress.cache ?? null;
        setStatus(`Google model downloaded and saved for next time (${(size / 1e6).toFixed(0)} MB). Loading it into the GPU…`);
        setCard('google', 'running', 'Saved · loading into the GPU…');
        setProgress('google', COVERAGE_LOAD_SHARE);
      } else if (stage === 'google-local-model') {
        const size = progress.cache?.size ?? progress.size ?? 0;
        state.googleCache = progress.cache ?? { status: 'local', size };
        setStatus(`Local demo: loading the bundled Google model${size ? ` (${(size / 1e6).toFixed(0)} MB)` : ''} from this folder — no internet download…`);
        setCard('google', 'running', size ? `Bundled model (${(size / 1e6).toFixed(0)} MB)` : 'Bundled local model');
        setProgress('google', COVERAGE_LOAD_SHARE);
      } else if (stage === 'google-cache-unavailable') {
        const reason = progress.reason ?? progress.cache?.status ?? 'unknown';
        state.googleCache = progress.cache ?? { status: reason, size: progress.size ?? 0 };
        setStatus(reason === 'quota'
          ? 'Browser storage is full, so the Google model cannot be cached; it will download again next run. Free some site storage to avoid that.'
          : 'The Google model could not be cached in this browser; it will download again next run.');
        setCard('google', 'running', reason === 'quota' ? 'Storage full — no cache' : 'No cache — downloading');
        setProgress('google', COVERAGE_LOAD_SHARE);
      } else if (stage === 'google-download') {
        setStatus('Downloading the Google model — the first run transfers ≈ 678 MB and saves it for next time; keep the tab visible…');
        setCard('google', 'running', 'Downloading and caching…');
        setProgress('google', COVERAGE_LOAD_SHARE);
      } else if (stage === 'google-create') {
        const cached = progress.cache?.status === 'hit' || progress.cache?.status === 'stored';
        setStatus(cached
          ? 'Loading the cached Google model into the GPU — allocating it in the Wasm heap…'
          : 'Loading the Google model into the GPU — allocating it in the Wasm heap…');
        setCard('google', 'running', 'Preparing the GPU…');
        setProgress('google', COVERAGE_LOAD_SHARE);
      }
    } else {
      monitor.setDeciding(true);
      touch('google-decisions');
      if (progress.decisions === 1) setStatus('Measuring Google MediaPipe decisions…');
      telemetry.progress({ engine: 'google', stage: 'google-decisions', decisions: progress.decisions, elapsedMs: progress.elapsedMs });
      const processed = progress.processed ?? progress.decisions;
      setCard('google', 'running', `${processed}/${corpusTotal} · ${progress.decisions} measured · ${seconds(progress.elapsedMs ?? 0)} s`);
      setProgress('google', COVERAGE_LOAD_SHARE + (1 - COVERAGE_LOAD_SHARE) * corpusProgress(processed, corpusTotal));
    }
  }, () => state.cancelRequested, state.controller.signal);
  state.google = google;
  setCard('google', google.status === 'ok' ? 'done' : 'failed', google.status === 'ok' ? `${coverageLabel(google)} · ${seconds(google.durationMs)} s` : `failed: ${google.error?.message ?? 'unknown'}`);
  if (google.status === 'ok') {
    setProgress('google', COVERAGE_LOAD_SHARE + (1 - COVERAGE_LOAD_SHARE) * corpusProgress(google.processed ?? google.samples.length, google.corpusTotal ?? corpusTotal));
    const coverage = corpusCoverage(google, corpusTotal);
    setStatus(coverage.complete
      ? `Google MediaPipe completed the whole ${coverage.total}-item corpus (${coverage.measured} measured + ${WARMUP} warm-up) in ${seconds(google.durationMs)} s — the ${state.budgetSeconds} s budget was not reached.`
      : `Google MediaPipe used the ${state.budgetSeconds} s budget: ${coverage.processed} of ${coverage.total} corpus items.`);
  }
  return google;
}

/** The end of a run in the document that ran Google: results, diagnostics and the saved record. */
async function completeRun(google) {
  if (state.cancelRequested) throw abortError();
  state.finishedAt = nowIso();
  const performance = finalizePerformance();
  renderResults();
  const both = state.som?.status === 'ok' && state.google?.status === 'ok';
  if (google.status !== 'ok') {
    state.error = { stage: google.error?.stage ?? 'google', ...(google.error ?? { name: 'Error', message: 'Google MediaPipe failed' }) };
    telemetry.error(state.error.stage, google.error ?? new Error('Google MediaPipe failed'), {
      engine: 'google',
      progress: { decisions: google.samples.length, loadMs: google.loadMs },
      metrics: performance,
    });
  } else {
    telemetry.finish('finished', {
      progress: { som: state.som.samples.length, google: google.samples.length },
      metrics: performance,
    });
  }
  // Without a signed session (no result database, or a static copy of the page with no /api) the
  // Send button stays hidden, so the final line says why instead of inviting a submission.
  const submitLine = state.session
    ? 'Review the results and submit if you agree.'
    : 'Submission is off for this run (no result database or signed session), so nothing is sent: download the JSON to keep the results.';
  finishUI(
    both ? 'Benchmark results' : 'Benchmark finished with a failed engine',
    both
      ? `Benchmark finished. ${submitLine}`
      : `${messageForFailure('Google MediaPipe', google)}. Submission is disabled; SOM WebCore's results are kept.`,
    both,
  );
  await settleRun();
}

/** A run that stopped on an error or a cancel, in either document. */
function failRun(error) {
  const performance = finalizePerformance();
  const canceled = state.cancelRequested;
  const reason = state.abortReason ?? error;
  const problem = canceled ? { name: 'AbortError', message: 'Canceled by the user' } : describeError(reason);
  const stage = reason?.stage ?? state.stage ?? 'run';
  state.error = { stage, ...problem };
  state.finishedAt = nowIso();
  const engine = stage.startsWith('som') ? 'som' : stage.startsWith('google') ? 'google' : null;
  if (canceled) telemetry.cancel({ stage, engine, metrics: performance });
  else telemetry.error(stage, reason, { engine, metrics: performance });
  if (state.som || state.google) renderResults();
  finishUI(
    canceled ? 'Benchmark canceled' : 'Benchmark stopped',
    canceled
      ? 'Run canceled. Reload the page to start a new budget.'
      : `Benchmark stopped at ${stage}: ${problem.message}. Reload the page to try again; the models already downloaded stay cached.`,
    false,
  );
}

/**
 * A run's last state is saved before its marker is cleared (a kill in between is then shown as the
 * finished run it was), and the URL becomes `?run=<id>` so a reload shows the same results.
 */
async function settleRun(phase = 'done') {
  if (!state.runId) return;
  await persistRun(phase);
  releaseMarker();
  try { history.replaceState(null, '', cleanUrl(location.href, { keepRun: state.runId })); } catch { /* ignore */ }
  syncRetryButton();
}

/** Timers off, lock released, the Google maker closed: the document's share of the run is over. */
function endRunDocument(ctx) {
  ctx?.dispose();
  // A hand-off keeps the lock: the next page of the run adopts it (see handOffToGoogle).
  if (!state.handingOff) releaseRunLock();
  try { state.activeMaker?.close(); } catch { /* ignore */ }
  state.activeMaker = null;
  state.controller = null;
  if (state.phase === 'running') {
    const performance = finalizePerformance();
    telemetry.error(state.stage || 'run', new Error('The run stopped unexpectedly'), { metrics: performance });
    finishUI('Benchmark stopped', 'The run stopped unexpectedly. Reload the page to try again.', false);
  }
}

/**
 * SOM is done: the run is saved and continues in a fresh document of the same tab, where Google's
 * 678 MB kit gets a page with no SOM worker, GPU device or JS heap. Returns false when this browser
 * cannot keep the run across a navigation (no usable storage); the caller then runs Google here.
 */
async function handOffToGoogle(ctx) {
  if (!state.runId || BENCHMARK_CONFIG.singleDocument === true) return false;
  ctx.touch('google-handoff');
  monitor.setDeciding(false);
  setStatus("SOM WebCore done. Opening a fresh page for Google MediaPipe — SOM's 644 MB model is released with this page…");
  setCard('google', 'pending', 'Opening a fresh page…');
  try {
    state.somPerformance = monitor.snapshot();
    telemetry.metric('som-summary', state.somPerformance, { stage: 'google-handoff' });
  } catch {
    state.somPerformance = null;
  }
  state.googleStartedAt = nowIso();
  const saved = await persistRun('google-pending');
  // A cancel pressed while the record was being saved (IndexedDB) still wins: nothing was handed off.
  if (state.cancelRequested) throw abortError();
  if (saved.storedIn === 'none') return false;
  // From here on the hand-off completes: no cancel, no second start.
  state.phase = 'handoff';
  $('cancel-benchmark').disabled = true;
  // Pending, not running: only the next document of this tab, at this URL, may start Google, and it
  // flips the marker to running before it awaits anything. The lock is kept through the navigation
  // (`lockId`): the Google page adopts it, so no other tab can start or "recover" the run in between.
  const marker = {
    runId: state.runId,
    attemptId: state.attemptId,
    phase: 'google',
    status: 'pending',
    stage: 'google-handoff',
    startedAt: state.googleStartedAt,
    lockId: state.runLock?.id ?? null,
  };
  if (!runStore.writeMarker(marker, { requireSession: true })) {
    // This tab's copy of the marker is what the next page continues from: without it, Google runs here.
    state.phase = 'running';
    $('cancel-benchmark').disabled = false;
    return false;
  }
  state.markerOwner = null;
  telemetry.handoff({ runId: state.runId, progress: { som: state.som?.samples?.length ?? 0, storedIn: saved.storedIn } });
  // Saved again after the handoff event, so the record carries the attempt's final sequence number.
  await persistRun('google-pending');
  state.handingOff = true;
  location.replace(phaseUrl(location.href, { runId: state.runId }));
  return true;
}

async function startBenchmark() {
  if (state.phase !== 'idle') {
    setStartHint('A run already happened in this tab. Reload the page to run another budget.', false);
    return false;
  }
  if (!state.deviceSupport?.ok) {
    setStartHint('This device does not meet the benchmark requirements; see the device check above.', false);
    $('device-check-details').open = true;
    return false;
  }
  // The page session (created at init) is the attempt: the row already holds the device and any
  // error seen while the page loaded. A page without a session gets a fresh id.
  const attemptId = telemetry.getAttempt()?.id ?? telemetry.createAttemptId();
  const runId = newRunId();
  const runLock = acquireRunLock(attemptId, runId);
  if (!runLock) {
    setStartHint('Another benchmark run is active in this browser. If no other tab is running one, its lock clears by itself within 2 minutes; then start again.', false);
    return false;
  }
  state.runLock = runLock;
  state.phase = 'running';
  state.cancelRequested = false;
  state.controller = new AbortController();
  state.abortReason = null;
  state.activeMaker = null;
  state.session = null;
  state.som = null;
  state.google = null;
  state.error = null;
  state.finalMessage = '';
  state.finalOk = undefined;
  state.startedAt = nowIso();
  state.finishedAt = null;
  state.attemptId = attemptId;
  state.stage = 'session';
  state.performance = null;
  state.downloads = {};
  state.googleCache = null;
  state.runId = runId;
  state.interruption = null;
  state.googleAttempts = 0;
  state.googleStartedAt = null;
  state.somPerformance = null;
  state.submittedAt = null;
  updateBudget();
  telemetry.beginRun({
    budgetSeconds: state.budgetSeconds,
    protocol: state.corpus.protocol,
    corpusVersion: state.corpus.version,
    corpusHash: state.corpus.hash,
    environment: state.environment,
  });
  state.attemptId = telemetry.getAttempt()?.id ?? attemptId;
  // The phase marker is written before the first model byte is requested: if the browser kills
  // this tab while SOM loads, the next page load knows it.
  runStore.pruneSession(runId);
  claimMarker({ runId, attemptId: state.attemptId, phase: 'som', status: 'running', stage: 'session', startedAt: state.startedAt });
  void persistRun('som-running');
  monitor.mark('som');
  monitor.setDeciding(false);
  const budgetMs = state.budgetSeconds * 1000;
  setRunningUI(true);
  $('results').hidden = true;
  $('results-body').replaceChildren();
  $('consent-box').hidden = true;
  setText('submit-status', '');
  setCard('som', 'pending', 'Waiting…');
  setCard('google', 'pending', 'Waiting…');
  setProgress('som', 0);
  setProgress('google', 0);
  openDialog('Running the benchmark', 'Benchmark · measuring');
  setStatus(`Preparing the run — the corpus has ${state.corpus.items.length} items (${state.corpus.items.length - WARMUP} measured after ${WARMUP} warm-ups).`);
  setStartHint('');
  const shouldCancel = () => state.cancelRequested;
  const ctx = createRunContext();
  const { touch } = ctx;
  try {
    // The signed session is requested in parallel with the first model load; without a database the
    // page still measures and offers the JSON download, while the submit button stays hidden.
    const sessionPromise = state.health?.ok && state.health?.database === 'configured'
      ? requestSession(state.budgetSeconds).catch((error) => ({ error: describeError(error) }))
      : Promise.resolve(null);
    const corpusTotal = state.corpus.items.length;
    touch('som-download');
    const somPromise = runSom(state.corpus, budgetMs, (progress) => {
      if (progress.phase === 'download') {
        monitor.setDeciding(false);
        touch('som-download');
        telemetry.progress({ engine: 'som', stage: 'som-download', loaded: progress.loaded });
        setCard('som', 'running', `Loading model… ${Math.round((progress.loaded ?? 0) * 100)}%`);
        setProgress('som', COVERAGE_LOAD_SHARE * Math.min(1, progress.loaded ?? 0));
      } else {
        monitor.setDeciding(true);
        touch('som-decisions');
        if (progress.decisions === 1) setStatus('Measuring SOM WebCore decisions…');
        telemetry.progress({ engine: 'som', stage: 'som-decisions', decisions: progress.decisions, elapsedMs: progress.elapsedMs });
        const processed = progress.processed ?? progress.decisions;
        setCard('som', 'running', `${processed}/${corpusTotal} · ${progress.decisions} measured · ${seconds(progress.elapsedMs ?? 0)} s`);
        setProgress('som', COVERAGE_LOAD_SHARE + (1 - COVERAGE_LOAD_SHARE) * corpusProgress(processed, corpusTotal));
      }
    }, shouldCancel, state.controller.signal);
    const session = await sessionPromise;
    if (session?.token) {
      state.session = session;
      telemetry.stage('session', { sessionId: session.sessionId, message: 'signed session issued' });
    } else if (session?.error) {
      state.error = { stage: 'session', ...session.error };
      telemetry.stage('session-unavailable', { message: session.error.message });
    }
    const som = await somPromise;
    state.som = som;
    setCard('som', som.status === 'ok' ? 'done' : 'failed', som.status === 'ok' ? `${coverageLabel(som)} · ${seconds(som.durationMs)} s` : `failed: ${som.error?.message ?? 'unknown'}`);
    if (som.status === 'ok') {
      setProgress('som', COVERAGE_LOAD_SHARE + (1 - COVERAGE_LOAD_SHARE) * corpusProgress(som.processed ?? som.samples.length, som.corpusTotal ?? corpusTotal));
      const coverage = corpusCoverage(som, corpusTotal);
      setStatus(coverage.complete
        ? `SOM WebCore completed the whole ${coverage.total}-item corpus (${coverage.measured} measured + ${WARMUP} warm-up) in ${seconds(som.durationMs)} s — the ${state.budgetSeconds} s budget was not reached.`
        : `SOM WebCore used the ${state.budgetSeconds} s budget: ${coverage.processed} of ${coverage.total} corpus items.`);
    }
    if (state.cancelRequested) throw abortError();
    if (som.status !== 'ok') {
      const performance = finalizePerformance();
      state.error = { stage: som.error?.stage ?? 'som', ...(som.error ?? { name: 'Error', message: 'SOM WebCore failed' }) };
      state.finishedAt = nowIso();
      telemetry.error(state.error.stage, som.error ?? new Error('SOM WebCore failed'), {
        engine: 'som',
        progress: { decisions: som.samples.length },
        metrics: performance,
      });
      renderResults();
      finishUI('Benchmark stopped', `${messageForFailure('SOM WebCore', som)}. Google was not started, so the two models never compete for memory. Reload the page to try again.`, false);
      await settleRun();
      return;
    }
    if (SOM_ONLY) {
      // A deliberate configuration (somOnly, or allowGoogleOnMobile: false): Google is not loaded.
      state.finishedAt = nowIso();
      const performance = finalizePerformance();
      renderResults();
      try {
        telemetry.finish('finished', { progress: { som: som.samples.length }, metrics: performance, somOnly: true });
      } catch { /* the local demo has diagnostics off */ }
      finishUI(
        'SOM-only results',
        'This page is configured to measure SOM WebCore only, so Google was not loaded. Open the public page for the full two-engine comparison.',
        true,
      );
      await settleRun();
      return;
    }
    // Partial results are shown immediately: SOM already measured, and a Google failure must not hide it.
    renderResults({ partial: true });
    if (await handOffToGoogle(ctx)) return;
    // Fallback: this browser cannot keep the run across a navigation (no usable storage), so Google
    // runs in this document after an explicit release wait, as before 2026-12-05. Give the worker
    // time to unload the 644 MB model before Google's kit is imported and its model is loaded.
    touch('som-release');
    setStatus('SOM WebCore done. Releasing its 644 MB model from the GPU before Google loads…');
    monitor.setDeciding(false);
    await waitForSomRelease();
    touch('som-release');
    if (state.cancelRequested) throw abortError();
    if (state.markerOwner) runStore.patchMarker(state.markerOwner, { phase: 'google', stage: 'google-import' });
    state.googleStartedAt = nowIso();
    const google = await runGooglePhase(ctx, budgetMs);
    await completeRun(google);
  } catch (error) {
    failRun(error);
    await settleRun();
  } finally {
    endRunDocument(ctx);
  }
}

/**
 * The second document of a run: SOM's result is restored from the record and Google runs in a page
 * that never loaded SOM's engine. The marker was already flipped to running by init (synchronously,
 * before any await), so a kill from here on is recovered, never restarted.
 */
async function continueGoogleRun(record) {
  restoreRun(record);
  state.documentPhase = 'google';
  const corpusChanged = Boolean(record.corpus?.hash && state.corpus?.hash && record.corpus.hash !== state.corpus.hash);
  // The lock was adopted at boot (resolveStartup); a hand-off without one acquires it here.
  const runLock = corpusChanged ? null : (state.runLock ?? acquireRunLock(state.attemptId, state.runId));
  if (!runLock) {
    releaseRunLock();
    const message = corpusChanged
      ? 'The public corpus changed between the two pages (a new version was deployed), so Google was not measured against SOM\'s corpus. Reload the page for a new run.'
      : 'Another benchmark run is active in another tab, so Google was not started here. Finish or close that run, then try Google again.';
    state.error = { stage: 'google-start', name: corpusChanged ? 'CorpusChanged' : 'RunLocked', message };
    state.finishedAt = nowIso();
    telemetry.error('google-start', state.error, { engine: 'google' });
    presentRun({ title: 'Google was not started', message, ok: false });
    await settleRun();
    return;
  }
  state.runLock = runLock;
  state.phase = 'running';
  state.cancelRequested = false;
  state.controller = new AbortController();
  state.abortReason = null;
  state.activeMaker = null;
  state.google = null;
  state.error = null;
  state.interruption = null;
  state.performance = null;
  state.downloads = {};
  state.finalMessage = '';
  state.finalOk = undefined;
  state.stage = 'google-boot';
  monitor.setDeciding(false);
  setRunningUI(true);
  $('results').hidden = true;
  $('consent-box').hidden = true;
  setText('submit-status', '');
  setCard('som', 'done', `${coverageLabel(state.som)} · ${seconds(state.som.durationMs ?? 0)} s`);
  setProgress('som', COVERAGE_LOAD_SHARE + (1 - COVERAGE_LOAD_SHARE) * corpusProgress(state.som.processed ?? state.som.samples.length, state.som.corpusTotal ?? state.corpus.items.length));
  setCard('google', 'running', 'Fresh page · starting…');
  setProgress('google', 0);
  // Same eyebrow as the hand-off card this dialog replaces.
  openDialog('Running the benchmark', state.googleAttempts > 0 ? `Benchmark · Google, attempt ${state.googleAttempts + 1}` : 'Benchmark · Google');
  delete document.documentElement.dataset.flow;
  renderResults({ partial: true });
  setStatus("SOM WebCore finished. Google MediaPipe now runs in this fresh page, with none of SOM's memory left in the tab…");
  setStartHint('');
  const since = Date.parse(state.googleAttempts > 0 ? state.googleStartedAt : state.startedAt);
  const ctx = createRunContext({ elapsedSinceMs: Number.isFinite(since) ? Date.now() - since : 0 });
  void persistRun('google-running');
  try {
    const google = await runGooglePhase(ctx, state.budgetSeconds * 1000);
    await completeRun(google);
  } catch (error) {
    failRun(error);
    await settleRun();
  } finally {
    endRunDocument(ctx);
  }
}

/** A run restored from its record (no engine loaded): the results dialog in its final state. */
function presentRun({ title, message, ok }) {
  state.phase = 'finished';
  openDialog(title, state.interruption ? 'Benchmark · interrupted' : 'Benchmark · finished');
  delete document.documentElement.dataset.flow;
  const somState = engineState(state.som, false);
  const googleState = engineState(state.google, false);
  setCard('som', somState === 'ok' ? 'done' : somState === 'missing' ? 'pending' : 'failed', state.som?.status === 'ok' ? `${coverageLabel(state.som)} · ${seconds(state.som.durationMs ?? 0)} s` : '');
  setCard('google', googleState === 'ok' ? 'done' : googleState === 'missing' ? 'pending' : 'failed', state.google?.status === 'ok' ? `${coverageLabel(state.google)} · ${seconds(state.google.durationMs ?? 0)} s` : '');
  renderResults();
  setRecoveryNotice(state.interruption);
  finishUI(title, message, ok);
}

/** Google's document died mid-phase: SOM's result is shown with an explicit Google result. */
async function recoverInterruptedRun(record, interruption) {
  restoreRun(record);
  if (record.phase === 'done') {
    // The run had finished; only its marker was left behind.
    presentRun({ title: record.finalOk ? 'Benchmark results' : 'Benchmark finished', message: record.finalMessage || 'Benchmark finished.', ok: Boolean(record.finalOk) });
    return;
  }
  state.interruption = { ...interruption, at: nowIso() };
  state.google = {
    status: 'failed',
    interrupted: true,
    engine: 'google',
    model: `@mediapipe/tasks-decision@${KIT_VERSION}`,
    loadMs: 0,
    durationMs: 0,
    samples: [],
    failures: [{ name: interruption.name, message: interruption.message, stage: interruption.stage }],
    error: { name: interruption.name, message: interruption.message, stage: interruption.stage },
    stage: interruption.stage,
    exhausted: false,
    warmups: 0,
    processed: 0,
    corpusTotal: state.corpus?.items?.length ?? record.corpus?.items ?? 0,
  };
  state.error = { stage: interruption.stage, name: interruption.name, message: interruption.message };
  state.finishedAt = nowIso();
  // The killed document's measurements died with it; the SOM page's snapshot is what is left.
  state.performance = state.somPerformance;
  await persistRun('google-interrupted');
  // Saved: the record now carries the interruption, so the marker can go (see resolveStartup).
  runStore.clearMarker(state.runId);
  try { history.replaceState(null, '', cleanUrl(location.href, { keepRun: state.runId })); } catch { /* ignore */ }
  presentRun({ title: 'Google did not finish', message: `${interruption.message} SOM WebCore's results were kept.`, ok: false });
}

/** A reload of `?run=<id>`: the saved results again, without loading any engine. */
function showSavedRun(record) {
  restoreRun(record);
  if (!state.google && (record.phase === 'google-pending' || record.phase === 'google-running')) {
    // The record says Google was about to run, but no marker survived: the page cannot tell why.
    state.interruption = {
      reason: 'unknown', name: 'InterruptedRun', phase: 'google', stage: record.phase,
      title: 'Google did not finish', message: 'The page was left before Google MediaPipe finished.',
    };
    state.google = { status: 'failed', interrupted: true, engine: 'google', samples: [], failures: [], error: { name: 'InterruptedRun', message: state.interruption.message, stage: record.phase }, stage: record.phase, loadMs: 0, durationMs: 0, warmups: 0, processed: 0 };
  }
  const ok = Boolean(record.finalOk) && state.som?.status === 'ok' && state.google?.status === 'ok';
  presentRun({
    title: ok ? 'Benchmark results' : state.interruption ? 'Google did not finish' : 'Benchmark finished',
    message: record.finalMessage || (state.interruption ? `${state.interruption.message} SOM WebCore's results were kept.` : 'Benchmark finished.'),
    ok,
  });
}

/**
 * "Try Google again": an explicit click after a killed, failed or canceled Google phase. The run
 * keeps SOM's result; Google gets a new fresh page and a new diagnostics attempt.
 */
async function retryGoogle() {
  if (!canRetryGoogle() || state.retrying) return false;
  state.retrying = true;
  const button = /** @type {HTMLButtonElement} */ ($('retry-google'));
  button.disabled = true;
  const fail = (message) => {
    state.retrying = false;
    button.disabled = false;
    // The recovery notice hides the status line; this message must be seen.
    $('run-status').hidden = false;
    setStatus(message, false);
    return false;
  };
  // The lock is taken now, kept through the navigation and adopted by the Google page.
  const runLock = acquireRunLock(state.attemptId, state.runId);
  if (!runLock) {
    return fail('Another benchmark run is active in this browser, so Google was not started. Finish or close that run, then try again.');
  }
  const previous = {
    googleAttempts: state.googleAttempts,
    google: state.google,
    error: state.error,
    interruption: state.interruption,
    performance: state.performance,
    finalMessage: state.finalMessage,
    finalOk: state.finalOk,
    finishedAt: state.finishedAt,
    googleStartedAt: state.googleStartedAt,
  };
  const previousPhase = state.runRecordPhase ?? 'done';
  state.googleAttempts += 1;
  state.google = null;
  state.error = null;
  state.interruption = null;
  state.performance = null;
  state.finalMessage = '';
  state.finalOk = undefined;
  state.finishedAt = null;
  state.googleStartedAt = nowIso();
  const saved = await persistRun('google-pending');
  const marker = {
    runId: state.runId,
    attemptId: state.attemptId,
    phase: 'google',
    status: 'pending',
    stage: 'google-handoff',
    startedAt: state.googleStartedAt,
    lockId: runLock.id,
  };
  if (saved.storedIn === 'none' || !runStore.writeMarker(marker, { requireSession: true })) {
    // Nothing was handed off: the run is put back exactly as it was shown.
    runLock.release();
    Object.assign(state, previous);
    await persistRun(previousPhase);
    return fail('This browser could not save the run for a fresh page, so Google cannot be retried here. Reload the page for a new run.');
  }
  // Diagnostics only once the hand-off is certain: a new attempt for the new Google page.
  const attemptId = telemetry.beginRun({
    budgetSeconds: state.budgetSeconds,
    protocol: state.corpus.protocol,
    corpusVersion: state.corpus.version,
    corpusHash: state.corpus.hash,
    environment: state.environment,
    stage: 'google-retry',
    message: `try Google again (attempt ${state.googleAttempts + 1})`,
  });
  if (attemptId) {
    state.attemptId = attemptId;
    runStore.patchMarker(state.runId, { attemptId });
  }
  telemetry.handoff({ runId: state.runId, message: `try Google again (attempt ${state.googleAttempts + 1})` });
  state.runLock = runLock;
  state.handingOff = true;
  state.phase = 'handoff';
  // Saved again after the handoff event, so the record carries the new attempt and its sequence.
  await persistRun('google-pending');
  setStatus('Opening a fresh page for Google MediaPipe…');
  location.replace(phaseUrl(location.href, { runId: state.runId, keepCrashTest: false }));
  return true;
}

/** "Reload for another run": a fresh page without the run in its URL (the models stay cached). */
function startFreshPage() {
  location.replace(cleanUrl(location.href));
}

function cancelBenchmark() {
  if (state.phase !== 'running') return;
  state.cancelRequested = true;
  state.abortReason = null;
  const error = abortError();
  try { state.controller?.abort(error); } catch { /* ignore */ }
  // Closing the Google maker is what unblocks a pending evaluate() on the GPU path.
  try { state.activeMaker?.close(); } catch { /* ignore */ }
  setStatus('Cancel requested — stopping the current step…');
  $('cancel-benchmark').disabled = true;
}

/**
 * What this page load is, decided before anything else: the second document of a run (claimed
 * synchronously), the recovery of a killed one, a reload of finished results, or a fresh page.
 */
async function resolveStartup() {
  const boot = runStore.readMarker();
  // index.html's inline boot script claims a pending handoff while the HTML is still parsing, before
  // any module loads; this module repeats the claim when that script did not run.
  const claimedRunId = globalThis.__somRunClaim?.runId ?? null;
  let decision = decideStartup({ url: RUN_URL, marker: boot.marker, source: boot.source, claimedRunId });
  let claimed = false;
  if (decision.action === 'continue-google') {
    // pending → running before any await: a reload or kill from here on is recovered, never re-run.
    if (decision.claimed) {
      state.markerOwner = decision.runId;
      claimed = true;
    } else {
      claimed = claimMarker({
        ...boot.marker,
        ...(document.visibilityState === 'hidden' ? { hiddenAt: nowIso() } : {}),
        status: 'running',
        stage: 'google-boot',
        claimedAt: nowIso(),
        attemptId: boot.marker.attemptId ?? null,
      }, { requireSession: true });
    }
  }
  if (decision.action === 'continue-google' && claimed) {
    // The lock the previous page kept through the hand-off is this page's from now on.
    state.runLock = adoptRunLock(boot.marker.lockId, boot.marker.attemptId ?? null, decision.runId);
    state.liveLock = null;
  } else {
    const unclaimed = decision.action === 'continue-google';
    state.liveLock = await probeRunLock({ ownRunId: boot.source === 'session' ? boot.marker?.runId ?? null : null });
    if (unclaimed) {
      // This tab could not keep its copy of the claim: the run is shown, never continued.
      decision = { action: 'show-run', runId: decision.runId };
    } else {
      const liveOwner = Boolean(state.liveLock && boot.marker && state.liveLock.runId === boot.marker.runId);
      decision = decideStartup({ url: RUN_URL, marker: boot.marker, source: boot.source, liveRunner: liveOwner });
    }
  }
  // Diagnostics: report the attempt a previous page left open, unless a live tab still owns it (a
  // second tab must not close the first tab's run).
  const stored = telemetry.peek();
  const liveAttempt = Boolean(state.liveLock && stored && state.liveLock.attemptId === stored.id);
  if (!liveAttempt) {
    const crash = decision.action === 'recover' && (!boot.marker?.attemptId || boot.marker.attemptId === stored?.id)
      ? decision.interruption
      : null;
    try {
      state.recovered = telemetry.recover({ userAgent: navigator.userAgent, page: location.pathname }, {
        continueRunId: decision.action === 'continue-google' ? decision.runId : null,
        crash,
      });
    } catch { state.recovered = null; }
    if (state.recovered?.interrupted) {
      const stale = readRunLock();
      if (stale && stale.attemptId === state.recovered.id) removeRunLock(stale.id);
    }
  }
  let record = null;
  if (decision.runId && decision.action !== 'busy') record = await runStore.load(decision.runId);
  // A recovered Google phase keeps its marker until the interruption is saved with the run
  // (recoverInterruptedRun): a reload or a failed start in between still says what happened.
  const savesInterruption = decision.action === 'recover' && decision.phase === 'google' && Boolean(record?.som) && record.phase !== 'done';
  if (decision.action === 'recover' && !savesInterruption) runStore.clearMarker(decision.runId);
  if (decision.stalePending && boot.source === 'session') runStore.clearMarker(decision.stalePending);
  if (decision.action === 'continue-google' && !record?.som) {
    // Nothing to continue (the record is gone): never start Google without SOM's result.
    releaseMarker();
    releaseRunLock();
    decision = { action: 'fresh', lost: true };
  }
  void runStore.prune();
  return { decision, record };
}

async function init() {
  document.body.dataset.state = 'loading';
  updateBudget();
  applyLocalDemoUI();
  // Start observing before anything else: page-load errors, long tasks and the navigation timing
  // belong to the page session and are buffered until the page session row exists.
  try { monitor.start({ deviceMemory: navigator.deviceMemory }); } catch { /* ignore */ }
  const { decision, record } = await resolveStartup();
  state.flow = decision.action;
  const [health, corpus] = await Promise.all([
    fetchHealth(),
    fetchCorpus().catch(async (apiError) => {
      state.localOnly = true;
      return fetchLocalCorpus().catch(() => { throw apiError; });
    }),
  ]);
  state.health = health;
  state.corpus = corpus;
  state.environment = await probeEnvironment();
  try {
    if (decision.action === 'continue-google') {
      // The run's attempt continues here (same id, same sequence); a new one only if it is gone.
      state.stage = 'google-boot';
      const resumed = telemetry.resume({ runId: decision.runId, attempt: record.telemetry });
      if (!resumed) {
        telemetry.beginRun({
          budgetSeconds: record.budgetSeconds,
          protocol: corpus.protocol,
          corpusVersion: corpus.version,
          corpusHash: corpus.hash,
          environment: state.environment,
          stage: 'google-resume',
          message: 'continued in a fresh document without the handed-off attempt',
        });
      }
      state.attemptId = telemetry.getAttempt()?.id ?? record.attemptId ?? null;
      if (state.attemptId && state.markerOwner) runStore.patchMarker(state.markerOwner, { attemptId: state.attemptId });
      record.attemptId = state.attemptId;
    } else {
      // One diagnostics row per page load (mode "page"); a run upgrades it to mode "run" with the
      // same id, so the device and the errors seen while loading stay attached to the run.
      telemetry.startPage({
        environment: state.environment,
        page: { path: location.pathname, viewport: { width: innerWidth, height: innerHeight } },
        protocol: corpus.protocol,
        corpusVersion: corpus.version,
        corpusHash: corpus.hash,
      });
      state.attemptId = telemetry.getAttempt()?.id ?? null;
    }
    for (const event of earlyMonitorEvents) handleMonitorEvent(event);
    earlyMonitorEvents = [];
  } catch { /* diagnostics never block the page */ }
  renderQuestions(corpus);
  state.deviceSupport = evaluateDeviceSupport(state.environment);
  renderDeviceCheck(state.deviceSupport);
  const webgpuOk = Boolean(state.environment.webgpu.adapter);
  const badge = $('environment-badge');
  badge.textContent = webgpuOk
    ? `WebGPU ready · ${state.environment.webgpu.adapter.info?.vendor ?? 'adapter'} · ${state.environment.webgpu.adapter.info?.architecture ?? 'unknown'}`
    : 'WebGPU unavailable — this benchmark needs a WebGPU adapter';
  badge.dataset.ok = String(webgpuOk);
  $('start-benchmark').disabled = !(webgpuOk && state.deviceSupport.ok);
  const interruption = decision.action === 'recover' ? decision.interruption : null;
  const recoveredHint = interruption && !(interruption.phase === 'google' && record?.som)
    ? ` The previous run did not finish: ${interruption.message}`
    : state.recovered?.interrupted && !interruption
      ? ` The previous run was interrupted at ${state.recovered.stage || 'an unknown stage'}; its diagnostics were recorded in the database.`
      : decision.lost
        ? ' The previous run could not continue in a fresh page (its saved state was not found); start a new run.'
        : '';
  const tourHint = readTutorialSeen() ? '' : ' The 30-second tour opens on your first start.';
  const modelHint = LOCAL_MODELS
    ? 'Both models are served from this local folder; no internet download.'
    : 'The first run downloads both models; they stay in the browser cache.';
  const mobileWarning = SOM_ONLY ? null : mobileGoogleWarning(APPLE_MOBILE);
  const deviceHint = SOM_ONLY
    ? ' This page is configured to measure SOM WebCore only.'
    : mobileWarning ? ` ${mobileWarning.title}; ${mobileWarning.short}` : '';
  setStartHint(
    !webgpuOk || !state.deviceSupport.ok
      ? 'The benchmark is disabled on this device; open the device check for the failing requirement.'
      : state.liveLock
        ? 'Another benchmark run is active in another tab. Close it or wait for it to finish; a lock left by a closed tab clears within 2 minutes.'
        : `One engine at a time, each in its own page. ${modelHint}${tourHint}${deviceHint}${recoveredHint}`,
    webgpuOk && state.deviceSupport.ok && !state.liveLock && !recoveredHint,
  );
  const dbOk = health?.ok === true && health?.database === 'configured';
  setDatabaseStatus(dbOk ? 'Submission ready' : 'Submission off', dbOk ? true : undefined);
  const privacyBadge = $('privacy-badge');
  if (privacyBadge) {
    privacyBadge.textContent = diagnosticsEnabled ? 'No IP stored · diagnostics on' : 'Diagnostics off · local only';
    // Off is a choice, not an error: a neutral dot, not a red one.
    if (diagnosticsEnabled) privacyBadge.dataset.ok = 'true';
    else privacyBadge.removeAttribute('data-ok');
    privacyBadge.title = diagnosticsEnabled
      ? 'Anonymous diagnostics while the run progresses. No IP address is stored. Add ?diag=off to disable.'
      : 'Remote diagnostics are disabled by your browser signal or ?diag=off. The run still measures locally.';
  }
  const dbStatus = $('database-status');
  dbStatus.title = dbOk
    ? 'The result database is configured. You can submit after consenting in the results dialog; anonymous run diagnostics are recorded while the benchmark runs.'
    : 'The result database is not configured. You can still measure and download the JSON; submission stays disabled until the site owner configures DATABASE_URL.';
  document.body.dataset.state = 'ready';
  state.phase = 'idle';
  $('start-benchmark').hidden = false;
  if (SOM_ONLY) $('start-benchmark').textContent = 'Run SOM benchmark';
  if (location.hash) openAnchoredDisclosure();
  // Stable automation hook: the functions and selectors are the contract.
  window.__somBenchmark = Object.freeze({
    start: () => requestStart(),
    cancel: () => cancelBenchmark(),
    retryGoogle: () => retryGoogle(),
    getState: () => JSON.parse(JSON.stringify({
      phase: state.phase,
      stage: state.stage,
      attemptId: state.attemptId,
      budgetSeconds: state.budgetSeconds,
      environment: state.environment,
      health: state.health,
      deviceSupport: state.deviceSupport,
      som: state.som ? summarizeRun(state.som) : null,
      google: state.google ? { ...summarizeRun(state.google), interrupted: Boolean(state.google.interrupted) } : null,
      localOnly: state.localOnly,
      finalMessage: state.finalMessage,
      error: state.error,
      recovered: state.recovered ? { id: state.recovered.id, stage: state.recovered.stage, interrupted: state.recovered.interrupted } : null,
      runLock: state.runLock ? { id: state.runLock.id } : null,
      liveLock: Boolean(state.liveLock),
      performance: state.performance,
      googleCache: state.googleCache,
      somOnly: SOM_ONLY,
      appleMobile: APPLE_MOBILE,
      run: {
        id: state.runId,
        flow: state.flow,
        document: state.documentPhase,
        record: state.runRecordPhase,
        storedIn: state.recordStoredIn,
        googleAttempts: state.googleAttempts,
        interruption: state.interruption,
        canRetryGoogle: canRetryGoogle(),
      },
      tutorialSeen: readTutorialSeen(),
      tutorialOpen: tutorialDialog.open,
    })),
    getDeviceSupport: () => JSON.parse(JSON.stringify(state.deviceSupport)),
    getResults: () => (state.som || state.google ? buildPayload() : null),
    getDiagnostics: () => JSON.parse(JSON.stringify({
      ...telemetry.export(),
      recovered: state.recovered,
      stage: state.stage,
      error: state.error,
      performance: state.performance ?? monitor.snapshot(),
    })),
    download: () => downloadResults(),
    downloadDiagnostics: () => downloadDiagnostics(),
    submit: () => submitResults(),
    closeResults: () => closeDialog(),
    clearModelCache: async () => {
      await deleteGoogleModelCache({ cacheKey: googleModelCacheKey(location.href) });
      state.googleCache = null;
    },
    openTutorial: (mode = 'info') => openTutorial(mode),
    closeTutorial: (mark = true) => closeTutorial({ mark }),
    hasSeenTutorial: () => readTutorialSeen(),
    corpus: () => state.corpus,
    selectors: SELECTORS,
  });
  if (decision.action === 'continue-google') {
    void continueGoogleRun(record);
    return;
  }
  if (decision.action === 'recover' && decision.phase === 'google' && record?.som) {
    await recoverInterruptedRun(record, decision.interruption);
  } else if (decision.action === 'show-run' && record?.som) {
    showSavedRun(record);
  } else if (RUN_URL.runId || RUN_URL.phase || (decision.action === 'recover' && RUN_URL.crashTest)) {
    // Nothing of that run is left in this tab: a plain page (the crash hook never survives a recovery).
    try { history.replaceState(null, '', cleanUrl(location.href, { keepCrashTest: decision.action !== 'recover' })); } catch { /* ignore */ }
  }
  delete document.documentElement.dataset.flow;
}

$('start-benchmark').addEventListener('click', () => requestStart());
$('open-tutorial').addEventListener('click', () => openTutorial('info'));
$('tutorial-primary').addEventListener('click', () => {
  if (state.tutorialMode === 'start') startFromTutorial();
  else closeTutorial();
});
$('tutorial-secondary').addEventListener('click', () => {
  if (state.tutorialMode === 'info') startFromTutorial();
  else closeTutorial({ mark: false });
});
$('close-tutorial-x').addEventListener('click', () => closeTutorial());
$('tutorial-privacy').addEventListener('click', () => {
  markTutorialSeen();
  if (tutorialDialog.open) tutorialDialog.close();
  const privacy = $('privacy');
  if (privacy) {
    privacy.open = true;
    privacy.scrollIntoView({ block: 'start' });
  }
  location.hash = '#privacy';
});
$('tutorial-details').addEventListener('click', () => {
  markTutorialSeen();
  if (tutorialDialog.open) tutorialDialog.close();
  const how = $('how');
  if (how) {
    how.open = true;
    how.scrollIntoView({ block: 'start' });
  }
  location.hash = '#how';
});
$('tutorial-dialog').addEventListener('cancel', () => markTutorialSeen());
$('tutorial-dialog').addEventListener('close', () => {
  if (!dialog.open) document.body.classList.remove('dialog-open');
  const target = state.tutorialMode === 'start' ? $('start-benchmark') : $('open-tutorial');
  state.tutorialMode = null;
  target?.focus();
});
$('cancel-benchmark').addEventListener('click', () => cancelBenchmark());
$('retry-google').addEventListener('click', () => { void retryGoogle(); });
$('download-results').addEventListener('click', () => downloadResults());
$('download-diagnostics').addEventListener('click', () => downloadDiagnostics());
$('submit-results').addEventListener('click', () => submitResults());
$('budget-form').addEventListener('change', () => updateBudget());
$('consent').addEventListener('change', () => syncSubmitState());
window.addEventListener('hashchange', () => openAnchoredDisclosure());
$('view-results').addEventListener('click', () => openResultsDialog());
$('reload-benchmark').addEventListener('click', () => startFreshPage());
$('reload-run').addEventListener('click', () => startFreshPage());
$('close-run').addEventListener('click', () => closeDialog());
$('close-run-x').addEventListener('click', () => closeDialog());
dialog.addEventListener('cancel', (event) => {
  if (state.phase === 'running' || state.phase === 'handoff') event.preventDefault();
});
dialog.addEventListener('close', () => {
  document.body.classList.remove('dialog-open');
  if (state.phase === 'running') return;
  const target = $('view-results').hidden ? $('start-benchmark') : $('view-results');
  target.focus();
});
// A tab sent to the background is the first one a phone closes: the marker remembers it, so the
// recovery can say so (and forgets it when the tab is visible again).
document.addEventListener('visibilitychange', () => {
  if (!state.markerOwner || state.simulatingCrash) return;
  runStore.patchMarker(state.markerOwner, { hiddenAt: document.visibilityState === 'hidden' ? nowIso() : null });
});
// `pagehide` is the reliable event on iOS Safari (it does not always fire `beforeunload`). Both are
// idempotent: the run is reported as abandoned and the lock released exactly once. A handoff to the
// Google page and a simulated kill (?crash=) leave everything in place for the next document.
function onPageLeave() {
  if (state.handingOff || state.simulatingCrash) return;
  if (state.phase === 'running') state.leftDuringRun = true;
  if (state.markerOwner) runStore.patchMarker(state.markerOwner, { closedAt: nowIso() });
  try { telemetry.pagehide(undefined, monitor.snapshot()); } catch { /* ignore */ }
  releaseRunLockOnPage();
  try { state.controller?.abort(abortError('The page is unloading')); } catch { /* ignore */ }
}
window.addEventListener('pagehide', onPageLeave);
window.addEventListener('beforeunload', onPageLeave);
// A document restored from the back/forward cache is a frozen copy of a page whose run moved on
// (handed off to the next page, or stopped by its own pagehide): it reloads to show the current state.
window.addEventListener('pageshow', (event) => {
  if (event.persisted && (state.handingOff || state.leftDuringRun || state.phase === 'running' || state.phase === 'handoff')) location.reload();
});
init().catch((error) => {
  state.phase = 'failed';
  state.error = describeError(error);
  // A Google page that adopted the run lock and then failed to start must not block other tabs.
  releaseRunLock();
  document.body.dataset.state = 'failed';
  delete document.documentElement.dataset.flow;
  setStatus(`Could not start the benchmark: ${describeError(error).message}`, false);
  setStartHint('The page failed to initialize. Reload to retry.', false);
  const badge = $('environment-badge');
  badge.textContent = 'Page failed to initialize';
  badge.dataset.ok = 'false';
});
