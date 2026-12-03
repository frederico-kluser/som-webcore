/* Public benchmark page: SOM WebCore vs Google MediaPipe Decision Maker, same public Laya model,
 * same corpus, same order. The page measures in the browser, shows the public answer key and only
 * submits after a server-issued signed session; the server recomputes metrics from the raw samples.
 *
 * Automation contract: stable IDs/data-testid and window.__somBenchmark (see README.md).
 */

import { configure, DecisionModel } from '@som-web/core';

const KIT_VERSION = '1.2.3';
const KIT_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-decision@${KIT_VERSION}`;
const KIT_MODEL = 'https://huggingface.co/litert-community/MediaPipe-DecisionMaker-Laya/resolve/main/laya_s256.task';
const API = '/api/benchmark';
const WARMUP = 3;
const RUN_LOCK_KEY = 'som-webcore-benchmark-run-v1';
const RUN_LOCK_STALE_MS = 10 * 60 * 1000;
const RUN_LOCK_HEARTBEAT_MS = 10 * 1000;
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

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
  localOnly: false,
  error: null,
  deviceSupport: null,
  runLock: null,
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
  engine: (name) => `#engine-${name}`,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const describeError = (error) => ({ name: error?.name ?? typeof error, message: String(error?.message ?? error) });
const nowIso = () => new Date().toISOString();
const seconds = (ms) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);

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

/** Best-effort cross-tab guard. It is synchronous so the first model download keeps the click's activation. */
function acquireRunLock() {
  const existing = readRunLock();
  const now = Date.now();
  if (existing && now - Number(existing.updatedAt || 0) < RUN_LOCK_STALE_MS) return null;
  const id = crypto.randomUUID?.() ?? `${now}-${Math.random().toString(36).slice(2)}`;
  try {
    localStorage.setItem(RUN_LOCK_KEY, JSON.stringify({ id, updatedAt: now }));
  } catch {
    return { id, release() {} };
  }
  const heartbeat = setInterval(() => {
    try {
      const current = readRunLock();
      if (current?.id === id) localStorage.setItem(RUN_LOCK_KEY, JSON.stringify({ id, updatedAt: Date.now() }));
    } catch { /* storage can be unavailable in private modes */ }
  }, RUN_LOCK_HEARTBEAT_MS);
  return {
    id,
    release() {
      clearInterval(heartbeat);
      try {
        if (readRunLock()?.id === id) localStorage.removeItem(RUN_LOCK_KEY);
      } catch { /* ignore */ }
    },
  };
}

function releaseRunLock() {
  state.runLock?.release();
  state.runLock = null;
}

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
  const message = $('device-check-message');
  if (message) {
    message.textContent = support.ok
      ? 'Device supports the benchmark. It runs SOM WebCore and then Google sequentially — never both engines at the same time.'
      : `This device is missing a required capability: ${support.requiredFailed.map((check) => check.label).join(', ')}. The benchmark is disabled.`;
  }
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

async function probeEnvironment() {
  const nav = navigator;
  const env = {
    userAgent: nav.userAgent,
    language: nav.language,
    platform: nav.platform,
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
    deviceMemory: nav.deviceMemory ?? null,
    isSecureContext: isSecureContext,
    crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    webgpu: { hasNavigatorGpu: !!nav.gpu, adapter: null, error: null },
  };
  if (nav.gpu) {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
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
  return {
    status: run.status,
    engine: run.engine,
    model: run.model,
    loadMs: run.loadMs,
    durationMs: run.durationMs,
    decisions: run.samples.length,
    exhausted: run.exhausted,
    stats: timing,
    accuracy: run.samples.length ? correct / run.samples.length : null,
    samples: run.samples.map((sample) => ({ id: sample.id, ms: sample.ms, label: sample.label })),
    error: run.error ?? null,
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

function corpusByQuestion(corpus) {
  const groups = new Map();
  for (const item of corpus.items) {
    if (!groups.has(item.question)) groups.set(item.question, []);
    groups.get(item.question).push(item);
  }
  return groups;
}

async function runSom(corpus, budgetMs, onProgress, shouldCancel) {
  configure({ catalog: new URL('./models/catalog.json', import.meta.url).href });
  const samples = [];
  const failures = [];
  let loadMs = 0;
  let warmups = 0;
  let startedAt = null;
  let durationMs = 0;
  let exhausted = false;
  const models = new Map();
  try {
    const t0 = performance.now();
    // One session per public question, all kept open. The core shares one 644 MB model per page/tier,
    // so this measures a single-question decision while creating (and downloading) the model once.
    // The public corpus keys are unique (support-topic, health-topic, …); some question definitions
    // share a semantic id ("topic") across themes, so each schema uses the unique key.
    for (const [key, question] of Object.entries(corpus.questions)) {
      const model = await DecisionModel.create({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        questions: [{ ...question, id: key }],
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (event) => onProgress({ engine: 'som', phase: 'download', loaded: event.loaded }));
        },
      });
      models.set(key, model);
    }
    loadMs = performance.now() - t0;
    for (const item of corpus.items) {
      if (shouldCancel()) break;
      if (startedAt !== null && performance.now() - startedAt >= budgetMs) { exhausted = true; break; }
      const model = models.get(item.question);
      if (!model) continue;
      const t = performance.now();
      const result = await model.decide(item.input);
      const ms = performance.now() - t;
      if (warmups < WARMUP) { warmups += 1; continue; }
      if (startedAt === null) startedAt = performance.now() - ms;
      const decision = result[item.question];
      const label = decision?.label ?? null;
      samples.push({ id: item.id, ms, label, expected: item.expected, correct: label === item.expected });
      onProgress({ engine: 'som', phase: 'running', decisions: samples.length, elapsedMs: performance.now() - startedAt });
    }
    if (startedAt !== null) durationMs = performance.now() - startedAt;
    return { status: failures.length ? 'failed' : 'ok', engine: 'som', model: 'laya-multilingual', loadMs, durationMs, samples, failures, exhausted };
  } catch (error) {
    return { status: 'failed', engine: 'som', model: 'laya-multilingual', loadMs, durationMs, samples, failures: [describeError(error)], error: describeError(error), exhausted };
  } finally {
    for (const model of models.values()) {
      try { model.destroy(); } catch { /* ignore */ }
    }
  }
}

async function runGoogle(corpus, budgetMs, onProgress, shouldCancel) {
  let maker = null;
  const samples = [];
  let loadMs = 0;
  let warmups = 0;
  let startedAt = null;
  let durationMs = 0;
  let exhausted = false;
  try {
    onProgress({ engine: 'google', phase: 'download', loaded: 0 });
    const t0 = performance.now();
    const module = await import(`${KIT_CDN}/decision_bundle.mjs`);
    const fileset = await module.FilesetResolver.forDecisionTasks(`${KIT_CDN}/wasm`);
    maker = await module.DecisionMaker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: KIT_MODEL, delegate: 'GPU' },
      maxNumTokens: 256,
    });
    loadMs = performance.now() - t0;
    for (const item of corpus.items) {
      if (shouldCancel()) break;
      if (startedAt !== null && performance.now() - startedAt >= budgetMs) { exhausted = true; break; }
      const question = corpus.questions[item.question];
      const t = performance.now();
      const raw = await maker.evaluate(item.input, { questions: [question] });
      const ms = performance.now() - t;
      if (warmups < WARMUP) { warmups += 1; continue; }
      if (startedAt === null) startedAt = performance.now() - ms;
      const decision = raw[question.id];
      const label = decision?.label ?? null;
      samples.push({ id: item.id, ms, label, expected: item.expected, correct: label === item.expected });
      onProgress({ engine: 'google', phase: 'running', decisions: samples.length, elapsedMs: performance.now() - startedAt });
    }
    if (startedAt !== null) durationMs = performance.now() - startedAt;
    return { status: 'ok', engine: 'google', model: `@mediapipe/tasks-decision@${KIT_VERSION}`, loadMs, durationMs, samples, failures: [], exhausted };
  } catch (error) {
    return { status: 'failed', engine: 'google', model: `@mediapipe/tasks-decision@${KIT_VERSION}`, loadMs, durationMs, samples, failures: [describeError(error)], error: describeError(error), exhausted };
  } finally {
    try { maker?.close(); } catch { /* ignore */ }
  }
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

function renderResults() {
  const body = $('results-body');
  body.replaceChildren();
  const runs = [state.som, state.google];
  for (const run of runs) {
    const row = document.createElement('tr');
    const timing = stats(run?.samples ?? []);
    const correct = (run?.samples ?? []).filter((sample) => sample.correct).length;
    const accuracy = run?.samples?.length ? `${((correct / run.samples.length) * 100).toFixed(1)}%` : '—';
    const values = [
      run?.engine === 'som' ? 'SOM WebCore' : 'Google MediaPipe',
      run?.status === 'ok' ? String(timing.n) : `failed (${run?.samples?.length ?? 0})`,
      timing.p50?.toFixed(1) ?? '—',
      timing.p95?.toFixed(1) ?? '—',
      timing.mean?.toFixed(1) ?? '—',
      accuracy,
      run?.loadMs ? seconds(run.loadMs) : '—',
    ];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      if (value !== values[0]) cell.className = 'numeric';
      row.append(cell);
    }
    body.append(row);
  }
  const common = new Set((state.som?.samples ?? []).map((sample) => sample.id));
  const commonIds = new Set((state.google?.samples ?? []).map((sample) => sample.id).filter((id) => common.has(id)));
  const somLabels = new Map((state.som?.samples ?? []).map((sample) => [sample.id, sample.label]));
  const googleLabels = new Map((state.google?.samples ?? []).map((sample) => [sample.id, sample.label]));
  let agree = 0;
  for (const id of commonIds) if (somLabels.get(id) === googleLabels.get(id)) agree += 1;
  const note = $('results-note');
  note.textContent = `${commonIds.size} corpus items measured by both engines; label agreement on those: ${commonIds.size ? ((agree / commonIds.size) * 100).toFixed(2) : '—'}%. Accuracy is computed from the public answer key.`;
  $('results').hidden = false;
  $('consent-box').hidden = !state.session;
  const canSubmit = Boolean(state.session) && state.som?.status === 'ok' && state.google?.status === 'ok' && state.som.samples.length > 0 && state.google.samples.length > 0;
  const submit = $('submit-results');
  submit.disabled = !canSubmit;
  submit.title = canSubmit ? '' : 'Submission requires both engines to complete and the result database to be configured.';
  setText('submit-status', '');
}

function buildPayload() {
  return {
    protocol: state.corpus.protocol,
    version: state.corpus.version,
    corpusHash: state.corpus.hash,
    budgetSeconds: state.budgetSeconds,
    sessionId: state.session?.sessionId ?? null,
    token: state.session?.token ?? null,
    startedAt: state.startedAt,
    finishedAt: nowIso(),
    order: ['som', 'google'],
    environment: state.environment,
    engines: { som: summarizeRun(state.som), google: summarizeRun(state.google) },
  };
}

function downloadResults() {
  if (!state.som || !state.google) return;
  const payload = buildPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `som-webcore-benchmark-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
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
    setText('submit-status', `Received. Run id: ${body.id ?? body.runId ?? 'unknown'}. Thank you — the aggregated comparison becomes more reliable with every run.`);
    button.disabled = true;
  } catch (error) {
    const problem = describeError(error);
    setText('submit-status', `Could not send: ${problem.message}. You can still download the JSON.`);
    button.disabled = false;
  }
}

function updateBudget() {
  const checked = document.querySelector('input[name="budget"]:checked');
  state.budgetSeconds = Number(checked?.value ?? 60);
}

async function startBenchmark() {
  if (state.phase === 'running') return;
  if (!state.deviceSupport?.ok) {
    setStatus('This device does not meet the benchmark requirements; see the device check above.', false);
    return;
  }
  const runLock = acquireRunLock();
  if (!runLock) {
    setStatus('Another benchmark run is active in this browser. Wait for it to finish before starting a new one.', false);
    return;
  }
  state.runLock = runLock;
  state.phase = 'running';
  state.cancelRequested = false;
  state.session = null;
  state.som = null;
  state.google = null;
  state.error = null;
  state.startedAt = nowIso();
  state.finishedAt = null;
  updateBudget();
  const budgetMs = state.budgetSeconds * 1000;
  $('start-benchmark').disabled = true;
  $('cancel-benchmark').hidden = false;
  $('run').hidden = false;
  $('results').hidden = true;
  setStatus(`Preparing the ${state.budgetSeconds}-second budget per engine…`);
  setCard('som', 'pending', 'Waiting…');
  setCard('google', 'pending', 'Waiting…');
  setProgress('som', 0);
  setProgress('google', 0);
  try {
    // The session is requested in parallel with the first model load; the API issues the signed
    // session before the measured decisions start. Without a database the page still measures and
    // offers the JSON download, but the submit button stays disabled.
    const sessionPromise = state.health?.ok && state.health?.database === 'configured'
      ? requestSession(state.budgetSeconds).catch((error) => ({ error: describeError(error) }))
      : Promise.resolve(null);
    const somPromise = runSom(state.corpus, budgetMs, (progress) => {
      if (progress.phase === 'download') {
        setCard('som', 'running', `Loading model… ${Math.round((progress.loaded ?? 0) * 100)}%`);
        setProgress('som', progress.loaded ?? 0);
      } else {
        setCard('som', 'running', `${progress.decisions} decisions · ${seconds(progress.elapsedMs ?? 0)} s`);
        setProgress('som', Math.min(1, (progress.elapsedMs ?? 0) / budgetMs));
      }
    }, () => state.cancelRequested);
    const session = await sessionPromise;
    if (session?.token) state.session = session;
    else if (session?.error) state.error = { stage: 'session', ...session.error };
    const som = await somPromise;
    state.som = som;
    setCard('som', som.status === 'ok' ? 'done' : 'failed', som.status === 'ok' ? `${som.samples.length} decisions · ${seconds(som.durationMs)} s` : `failed: ${som.error?.message ?? 'unknown'}`);
    if (state.cancelRequested) throw new Error('Cancelled by the user');
    if (som.status !== 'ok') {
      state.phase = 'failed';
      state.error = { stage: 'som', ...(som.error ?? { name: 'Error', message: 'SOM WebCore failed' }) };
      state.finishedAt = nowIso();
      renderResults();
      setStatus(`SOM WebCore failed: ${som.error?.message ?? 'unknown error'}. Google was not started, so the two models never compete for memory. Fix the cause and retry.`, false);
      return;
    }
    // Let the first engine's GPU buffers and worker resources be released before the second model
    // is loaded. The page never runs the two engines at the same time.
    setStatus('SOM WebCore done; releasing its model before starting Google…');
    await sleep(1200);
    setStatus('Loading Google kit and model — the first run downloads ≈678 MB; keep the tab visible…');
    const google = await runGoogle(state.corpus, budgetMs, (progress) => {
      if (progress.phase === 'download') {
        setCard('google', 'running', 'Loading kit and model…');
        setProgress('google', 0.05);
      } else {
        setCard('google', 'running', `${progress.decisions} decisions · ${seconds(progress.elapsedMs ?? 0)} s`);
        setProgress('google', Math.min(1, (progress.elapsedMs ?? 0) / budgetMs));
      }
    }, () => state.cancelRequested);
    state.google = google;
    setCard('google', google.status === 'ok' ? 'done' : 'failed', google.status === 'ok' ? `${google.samples.length} decisions · ${seconds(google.durationMs)} s` : `failed: ${google.error?.message ?? 'unknown'}`);
    state.finishedAt = nowIso();
    state.phase = 'done';
    renderResults();
    const both = state.som?.status === 'ok' && state.google?.status === 'ok';
    setStatus(both ? 'Benchmark finished. Review the results and submit if you agree. To try another budget, reload the page — the models stay cached.' : 'Benchmark finished with a failed engine; submission is disabled. Reload the page to retry.', both);
  } catch (error) {
    state.phase = 'failed';
    state.error = { stage: 'run', ...describeError(error) };
    setStatus(`Benchmark stopped: ${describeError(error).message}`, false);
    if (state.som || state.google) renderResults();
  } finally {
    releaseRunLock();
    $('start-benchmark').disabled = false;
    $('cancel-benchmark').hidden = true;
    state.finishedAt = state.finishedAt ?? nowIso();
  }
}

function cancelBenchmark() {
  state.cancelRequested = true;
  setStatus('Cancel requested; finishing the current decision…');
}

async function init() {
  document.body.dataset.state = 'loading';
  updateBudget();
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
  renderQuestions(corpus);
  state.deviceSupport = evaluateDeviceSupport(state.environment);
  renderDeviceCheck(state.deviceSupport);
  const webgpuOk = Boolean(state.environment.webgpu.adapter);
  const badge = $('environment-badge');
  badge.textContent = webgpuOk
    ? `WebGPU ready · ${state.environment.webgpu.adapter.info?.vendor ?? 'adapter'} · ${state.environment.webgpu.adapter.info?.architecture ?? 'unknown'}`
    : 'WebGPU unavailable — this benchmark needs a WebGPU adapter';
  badge.dataset.ok = String(webgpuOk);
  if (!webgpuOk || !state.deviceSupport.ok) $('start-benchmark').disabled = true;
  const dbOk = health?.ok === true && health?.database === 'configured';
  setDatabaseStatus(dbOk ? 'Result database ready. Submitted runs are stored after you consent.' : 'Result database not configured yet: you can measure and download the JSON, but not submit. The site owner must configure DATABASE_URL.', dbOk);
  document.body.dataset.state = 'ready';
  state.phase = 'idle';
  // Stable automation hook: the functions and selectors are the contract.
  window.__somBenchmark = Object.freeze({
    start: () => startBenchmark(),
    cancel: () => cancelBenchmark(),
    getState: () => JSON.parse(JSON.stringify({ phase: state.phase, budgetSeconds: state.budgetSeconds, environment: state.environment, health: state.health, deviceSupport: state.deviceSupport, som: state.som ? summarizeRun(state.som) : null, google: state.google ? summarizeRun(state.google) : null, localOnly: state.localOnly })),
    getDeviceSupport: () => JSON.parse(JSON.stringify(state.deviceSupport)),
    getResults: () => (state.som && state.google ? buildPayload() : null),
    download: () => downloadResults(),
    submit: () => submitResults(),
    corpus: () => state.corpus,
    selectors: SELECTORS,
  });
}

$('start-benchmark').addEventListener('click', () => startBenchmark());
$('cancel-benchmark').addEventListener('click', () => cancelBenchmark());
$('download-results').addEventListener('click', () => downloadResults());
$('submit-results').addEventListener('click', () => submitResults());
$('budget-form').addEventListener('change', () => updateBudget());
window.addEventListener('beforeunload', () => releaseRunLock());
init().catch((error) => {
  state.phase = 'failed';
  state.error = describeError(error);
  document.body.dataset.state = 'failed';
  setStatus(`Could not start the benchmark: ${describeError(error).message}`, false);
  const badge = $('environment-badge');
  badge.textContent = 'Page failed to initialize';
  badge.dataset.ok = 'false';
});
