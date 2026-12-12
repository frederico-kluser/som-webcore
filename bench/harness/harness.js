// The benchmark harness (P-11): one protocol for every engine behind the Decisions API — the
// library (engine=core-som), the ONNX Runtime baseline (ort-wasm, ort-webgpu), the T-milestone
// engines and the browser's own DecisionModel (native). The page only calls the Decisions API.
//
// It measures, and writes as a report of bench/schema/report.schema.json:
//   cold start (navigation → first decision, and each create()), first pass over the corpus,
//   warm latency (p50, p95, p99 over N ≥ 200 decisions, round-robin), the worst frame and the long
//   tasks while deciding (a requestAnimationFrame loop and a PerformanceObserver), bytes by category
//   (Resource Timing), memory (JS heap; GPU bytes from the engine's statistics when it has them;
//   the runners add PSS on Android and RSS on desktop), and the locks: `sessions` consecutive
//   sessions in the same tab (create → decisions → destroy) until the first failure, and `rounds`
//   pages in a row in the same tab (one renderer process).
// Query: ?engine=core-som&warm=200&sessions=20&rounds=1&name=<file>

import { probeEnvironment } from '/env.js';
import { getDecisionModel } from '/engines/registry.js';

// A URL copied out of an HTML page arrives with its separators escaped (`&amp;`), which turns
// `engine=…` into `amp;engine=…` and loses every parameter after the first: read both spellings.
const params = new URLSearchParams([...new URLSearchParams(location.search)].map(([key, value]) => [key.startsWith('amp;') ? key.slice(4) : key, value]));
const config = {
  engine: params.get('engine'),
  model: params.get('model') ?? 'ts-ettin-17m',
  variant: params.get('variant'),
  threads: Number(params.get('threads') ?? 1),
  // opt=basic|disabled|all: ONNX Runtime's graph optimization level (engine=ort-*), default "all".
  optimization: params.get('opt'),
  // preference=capability|speed|auto: the Decisions API option every create() gets (core-som: which tier
  // of the runtime catalog — capability picks the largest, Laya).
  preference: params.get('preference'),
  // languages=pt,en: the expected input languages of every schema that declares none (the corpus's
  // Portuguese schemas): with core-som, a model that covers them is picked (laya-multilingual).
  languages: params.get('languages')?.split(',').map((l) => l.trim()).filter(Boolean) ?? null,
  // schemas=pt-: only the corpus schemas whose id starts with one of these prefixes (each model the
  // library picks needs its own download gesture; one prefix keeps a run to one model).
  schemas: params.get('schemas')?.split(',').map((p) => p.trim()).filter(Boolean) ?? null,
  warmup: Number(params.get('warmup') ?? 3),
  warm: Number(params.get('warm') ?? 200),
  sessions: Number(params.get('sessions') ?? 20),
  sessionDecisions: Number(params.get('sessionDecisions') ?? 5),
  rounds: Number(params.get('rounds') ?? 1),
  round: Number(params.get('round') ?? 1),
  // frames=0: no requestAnimationFrame loop while deciding (to see what the frames themselves cost).
  frames: params.get('frames') !== '0',
  // profile=iphone: the run is judged against bench/harness/profiles/<profile>.json (ADR 0007).
  profile: params.get('profile'),
  // band=<MiB>: the device's memory band for the library (configure({ memoryBudgetBytes }), C-08): a
  // smaller band forces the out-of-core mode on a computer (C-07).
  band: params.get('band') ? Number(params.get('band')) : null,
  // snapshotEvery=N: a memory snapshot (heap, GPU bytes) every N warm decisions — for long runs (A-01).
  snapshotEvery: Number(params.get('snapshotEvery') ?? 0),
  // A session that takes longer than this is the first failure (a hang must not stop the report).
  sessionTimeoutMs: Number(params.get('sessionTimeout') ?? 120) * 1000,
};
/** The schema with the run's preference and languages, when the query sets them. @param {any} schema */
const withPreference = (schema) => {
  let out = config.preference ? { ...schema, preference: config.preference } : schema;
  const declared = (schema.expectedInputs ?? []).some((/** @type {any} */ e) => e.languages?.length);
  if (config.languages && !declared) out = { ...out, expectedInputs: [{ type: 'text', languages: config.languages }] };
  return out;
};
// Where the page is, for whoever looks from outside (the DevTools protocol, the device lab's logs).
const stage = /** @type {any} */ (window).__harness = { stage: 'start', session: null, since: 0 };

/**
 * The emulated device's locks in this page (profile=..., ADR 0007), installed before any engine code
 * runs:
 *   - Wasm memory slots, by the rule the device lab measured on the iPhone (profile.memory.sharedWasm):
 *     at most 3 live shared memories with a large maximum; the 4th fails with "RangeError: Out of
 *     memory"; a slot comes back when its memory is collected (and after a navigation); shared
 *     memories with a maximum of 0 and memories that are not shared take no slot
 *     (docs/reports/orcamento-memoria.md, section 2). Every descriptor is recorded.
 *   - a GPU ledger over the page's devices (createBuffer / destroy), against the tab's GPU budget: an
 *     engine in the page (ONNX Runtime) is seen; the library's worker reports its own bytes.
 * @param {any} profile
 */
function installProfileLocks(profile) {
  const rule = profile.memory?.sharedWasm ?? null;
  const locks = {
    sharedWasm: { rule, live: 0, peakLive: 0, counted: 0, collected: 0, refused: 0, descriptors: /** @type {any[]} */ ([]) },
    gpu: { budget: profile.memory?.gpuBudgetBytes ?? null, live: 0, peak: 0, refused: 0 },
  };
  if (rule) {
    const Real = WebAssembly.Memory;
    const collected = new FinalizationRegistry(() => {
      locks.sharedWasm.live -= 1;
      locks.sharedWasm.collected += 1;
    });
    const Wrapped = /** @type {any} */ (function Memory(/** @type {WebAssembly.MemoryDescriptor} */ descriptor) {
      const counts = !!descriptor?.shared && (descriptor.maximum ?? 0) >= rule.minMaximumPages;
      const entry = { initial: descriptor?.initial ?? null, maximum: descriptor?.maximum ?? null, shared: !!descriptor?.shared, counts, refused: false };
      locks.sharedWasm.descriptors.push(entry);
      if (counts && locks.sharedWasm.live >= rule.slots) {
        entry.refused = true;
        locks.sharedWasm.refused += 1;
        throw new RangeError(`Out of memory (emulated ${profile.id}: a ${rule.slots + 1}th live shared Wasm memory with a large maximum)`);
      }
      const memory = new Real(descriptor);
      if (counts) {
        locks.sharedWasm.live += 1;
        locks.sharedWasm.counted += 1;
        locks.sharedWasm.peakLive = Math.max(locks.sharedWasm.peakLive, locks.sharedWasm.live);
        collected.register(memory, null);
      }
      return memory;
    });
    Wrapped.prototype = Real.prototype;
    /** @type {any} */ (WebAssembly).Memory = Wrapped;
  }
  const gpuDevice = /** @type {any} */ (globalThis).GPUDevice;
  if (locks.gpu.budget !== null && gpuDevice) {
    const create = gpuDevice.prototype.createBuffer;
    gpuDevice.prototype.createBuffer = function createBuffer(/** @type {GPUBufferDescriptor} */ descriptor) {
      if (locks.gpu.live + descriptor.size > /** @type {number} */ (locks.gpu.budget)) {
        locks.gpu.refused += 1;
        throw new RangeError(`emulated ${profile.id} tab kill: ${((locks.gpu.live + descriptor.size) / 1048576).toFixed(1)} MiB of GPU in the page`);
      }
      const buffer = create.call(this, descriptor);
      locks.gpu.live += descriptor.size;
      locks.gpu.peak = Math.max(locks.gpu.peak, locks.gpu.live);
      const destroy = buffer.destroy;
      let gone = false;
      buffer.destroy = function () {
        if (!gone) {
          gone = true;
          locks.gpu.live -= descriptor.size;
        }
        return destroy.call(this);
      };
      return buffer;
    };
  }
  return locks;
}
/** @type {any} */
let profileLocks = null;
  const setStage = (/** @type {string} */ name, /** @type {number | null} */ session = null) => {
    Object.assign(stage, { stage: name, session, since: Math.round(performance.now()) });
    const el = document.getElementById('progress-stage');
    if (el) el.textContent = `stage: ${name}${session ? ` ${session}` : ''}`;
  };
  const out = document.getElementById('out');
  const log = (/** @type {string} */ line) => { out.textContent += `\n${line}`; };
  // The model download on the screen: a run started by hand on a phone downloads 678 MB over Wi-Fi,
  // so the page shows the bytes as they are stored (the library's RFC-0006 registry: bytes, rate and
  // remaining time; the native path only has the monitor's fraction, and then only "%" is shown).
  const ui = {
    box: /** @type {HTMLElement | null} */ (document.getElementById('progress')),
    fill: /** @type {HTMLElement | null} */ (document.getElementById('progress-fill')),
    line: /** @type {HTMLElement | null} */ (document.getElementById('progress-line')),
  };
  const megabytes = (/** @type {number} */ n) => `${(n / 1e6).toFixed(1)} MB`;
  const minutes = (/** @type {number} */ ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  // The page runs for minutes with the model already stored (create, first pass, warm): with no
  // download to show, the line is a clock plus the stage and its counter, so the screen is never
  // silent. A download owns the line while it lasts (showProgress) and the clock stays out of it.
  let downloading = false;
  let stageNote = '';
  // Which browser this is: on a phone the same URL lands in the default browser (or in Safari), and
  // the run is attributed to whoever opened it. It is on screen so nobody has to guess.
  const browserName = /Brave/.test(navigator.userAgent) ? 'Brave'
    : /Edg\//.test(navigator.userAgent) ? 'Edge'
      : /Firefox\//.test(navigator.userAgent) ? 'Firefox'
        : /Chrome\//.test(navigator.userAgent) ? 'Chrome'
          : /Safari\//.test(navigator.userAgent) ? 'Safari' : 'unknown';
  const clock = setInterval(() => {
    if (!ui.box || !ui.line || downloading) return;
    ui.box.hidden = false;
    const elapsed = minutes(performance.now() - started);
    ui.line.textContent = `${elapsed} · ${browserName} · ${stage.stage}${stage.session ? ` ${stage.session}` : ''}${stageNote ? ` · ${stageNote}` : ''}`;
  }, 500);
  const showProgress = (/** @type {any} */ p) => {
    if (!ui.box || !ui.fill || !ui.line) return;
    downloading = p.state === 'downloading';
    ui.box.hidden = false;
    ui.fill.style.width = `${Math.round(Math.min(1, Math.max(0, p.fraction ?? 0)) * 100)}%`;
    if (p.state === 'none') {
      ui.line.textContent = 'waiting for the button…';
      return;
    }
    if (p.state === 'error') {
      ui.line.textContent = `download failed: ${p.error ?? 'error'}`;
      return;
    }
    if (p.state === 'complete') {
      ui.line.textContent = `downloaded${p.bytes ? `: ${megabytes(p.bytes.total)}` : ''} — loading the model into the GPU…`;
      return;
    }
    /** @type {string[]} */
    const parts = [`${Math.round((p.fraction ?? 0) * 100)}%`];
    if (p.bytes) parts.push(`${megabytes(p.bytes.loaded)} of ${megabytes(p.bytes.total)}`);
    if (p.bytesPerSecond) parts.push(`${(p.bytesPerSecond / 1e6).toFixed(1)} MB/s`);
    if (p.remainingMs !== undefined) parts.push(`${minutes(p.remainingMs)} left`);
    ui.line.textContent = parts.join(' · ');
  };
const started = performance.now();
// The page's visibility (A-04, a tab in the background): when it changed, and the warm decisions made
// with the page hidden from start to end.
const visibility = { atStart: document.visibilityState, changes: /** @type {{ atMs: number, state: string }[]} */ ([]), hiddenMs: /** @type {number[]} */ ([]), visible: 0 };
document.addEventListener('visibilitychange', () => visibility.changes.push({ atMs: performance.now() - started, state: document.visibilityState }));

/** @param {number[]} sorted @param {number} q */
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
/** @param {number[]} samples */
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  return { n: s.length, p50: quantile(s, 0.5), p95: quantile(s, 0.95), p99: quantile(s, 0.99), mean: s.reduce((a, b) => a + b, 0) / (s.length || 1), min: s[0] ?? null, max: s[s.length - 1] ?? null };
}
const describeError = (/** @type {any} */ e) => ({ name: e?.name ?? typeof e, message: String(e?.message ?? e) });

/**
 * Back to the event loop between two decisions, as an application deciding on events does: without
 * it, an engine whose decide() settles in microtasks (ONNX Runtime Wasm on the main thread) would run
 * the whole loop as one task, and no frame could be drawn whatever the engine did.
 */
const yieldToEventLoop = () => {
  const scheduler = /** @type {any} */ (globalThis).scheduler;
  return scheduler?.yield ? scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0));
};

/**
 * Frames and long tasks while `work` runs. The worst frame is the longest time without a frame:
 * from the start to the first frame, between frames, and from the last frame to the end.
 */
async function watchFrames(work) {
  if (!config.frames) return { value: await work(), frames: null };
  const deltas = [];
  let last = performance.now();
  let running = true;
  const tick = (/** @type {number} */ now) => {
    if (!running) return;
    deltas.push(Math.max(0, now - last));
    last = Math.max(last, now);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  let longTasks = 0;
  let longest = 0;
  let observer = null;
  try {
    observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        longTasks += 1;
        longest = Math.max(longest, e.duration);
      }
    });
    observer.observe({ type: 'longtask', buffered: false });
  } catch {
    observer = null;
  }
  try {
    const value = await work();
    deltas.push(Math.max(0, performance.now() - last)); // the tail: the last frame to the end
    for (const e of observer?.takeRecords() ?? []) {
      longTasks += 1;
      longest = Math.max(longest, e.duration);
    }
    return { value, frames: { ...stats(deltas), worstMs: deltas.reduce((a, b) => Math.max(a, b), 0), longTasks: observer ? longTasks : null, longestTaskMs: observer ? longest : null, method: 'the longest time without a requestAnimationFrame callback while deciding (start, between frames and end), one decision per task; long tasks from PerformanceObserver("longtask")' } };
  } finally {
    running = false;
    observer?.disconnect();
  }
}

function category(/** @type {string} */ url) {
  const path = new URL(url).pathname;
  if (path.startsWith('/models/')) return /\/(tokenizer|tokenizer_config)\.json$/.test(path) ? 'tokenizer' : /\/(config|catalog)\.json$/.test(path) ? 'modelConfig' : 'weights';
  if (path.startsWith('/node_modules/') || path.startsWith('/packages/')) return 'runtime';
  if (path.startsWith('/engines/') || path.startsWith('/polyfill/')) return 'adapter';
  if (path.startsWith('/api/')) return 'api';
  return 'page';
}
/** Bytes by category: the page's Resource Timing plus what the engine's worker fetched. @param {any[]} workerEntries */
function bytes(workerEntries) {
  /** @type {Record<string, { transferSize: number, encodedBodySize: number, decodedBodySize: number, files: number, paths: { path: string, encodedBodySize: number, decodedBodySize: number, worker: boolean }[] }>} */
  const byCategory = {};
  const page = /** @type {PerformanceResourceTiming[]} */ (performance.getEntriesByType('resource'));
  for (const e of [...page.map((p) => ({ name: p.name, transferSize: p.transferSize, encodedBodySize: p.encodedBodySize, decodedBodySize: p.decodedBodySize, worker: false })), ...workerEntries.map((w) => ({ ...w, worker: true }))]) {
    const c = category(e.name);
    byCategory[c] ??= { transferSize: 0, encodedBodySize: 0, decodedBodySize: 0, files: 0, paths: [] };
    byCategory[c].transferSize += e.transferSize;
    byCategory[c].encodedBodySize += e.encodedBodySize;
    byCategory[c].decodedBodySize += e.decodedBodySize;
    byCategory[c].files += 1;
    byCategory[c].paths.push({ path: new URL(e.name).pathname, encodedBodySize: e.encodedBodySize, decodedBodySize: e.decodedBodySize, worker: e.worker });
  }
  const sum = (/** @type {string[]} */ cats) => cats.reduce((n, c) => n + (byCategory[c]?.encodedBodySize ?? 0), 0);
  return {
    method: 'Resource Timing of the page and of the engine\'s worker; encodedBodySize = bytes on the wire (0 for what came from the HTTP cache or Cache Storage)',
    byCategory,
    bundleEncoded: sum(['runtime', 'adapter']),
    firstVisitEncoded: sum(['runtime', 'adapter', 'weights', 'tokenizer', 'modelConfig']),
    workerEntries: workerEntries.length,
  };
}

/** @param {any} report filled as the run goes, so a failure keeps what was measured before it */
async function main(report) {
  if (!config.engine) throw new Error('no ?engine= (the harness never picks one by itself)');
  /** @type {any} */
  let profileDef = null;
  if (config.profile) {
    const response = await fetch(`/harness/profiles/${encodeURIComponent(config.profile)}.json`);
    if (!response.ok) throw new Error(`unknown profile ${config.profile}`);
    const profile = await response.json();
    profileDef = profile;
    report.profile = { id: profile.id, gpuBudgetBytes: profile.memory.gpuBudgetBytes, source: `bench/harness/profiles/${config.profile}.json` };
    profileLocks = installProfileLocks(profile);
  }
  report.environment = await probeEnvironment();
  // The emulated device's identity, for the library's band (C-08): its user agent, no deviceMemory
  // (Safari has none) and a touch screen. The environment above stays the real one.
  if (profileDef?.browser) {
    Object.defineProperty(navigator, 'userAgent', { value: profileDef.browser, configurable: true });
    Object.defineProperty(navigator, 'deviceMemory', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    report.profile.identity = { userAgent: profileDef.browser, deviceMemory: null, maxTouchPoints: 5 };
  }
  const binding = await getDecisionModel({ engine: config.engine, model: config.model, variant: config.variant, threads: config.threads, optimization: config.optimization, band: config.band });
  const { DecisionModel } = binding;
  const engineInfo = async () => (binding.describe ? await binding.describe() : null);
  // The device lab's ledgers (lab/hook.js), when the page runs in a lab session: GPU bytes of every
  // device of the page (an engine without statistics, such as ONNX Runtime, too) and Wasm memories.
  const lab = /** @type {any} */ (window).__somLab ?? null;
  const snapshot = async (/** @type {string} */ label) => {
    const info = await engineInfo();
    const tier = info?.stats ? /** @type {any} */ (Object.values(info.stats)[0] ?? null) : null;
    report.memory.push({
      label,
      t: performance.now() - started,
      jsHeapUsed: /** @type {any} */ (performance).memory?.usedJSHeapSize ?? null,
      gpuLiveBytes: info?.gpuLiveBytes ?? null,
      buffersCreated: tier?.buffersCreated ?? null,
      bindGroupsCreated: tier?.bindGroupsCreated ?? null,
      ...(lab ? { labLedger: lab.ledger.summary() } : {}),
    });
  };
  const corpus = await (await fetch('/corpus.json')).json();
  if (config.schemas) {
    const wanted = (/** @type {string} */ id) => /** @type {string[]} */ (config.schemas).some((prefix) => id.startsWith(prefix));
    corpus.schemas = Object.fromEntries(Object.entries(corpus.schemas).filter(([id]) => wanted(id)));
    corpus.items = corpus.items.filter((/** @type {any} */ i) => wanted(i.schema));
  }
  const items = corpus.items.map((/** @type {any} */ i) => ({ ...i, schema: corpus.schemas[i.schema], schemaId: i.schema }));
  await snapshot('start');

  // A model still to download needs a user gesture (Chrome's rule, which the library and the native
  // API follow): wait for a click on #go, which the runners give through the DevTools protocol
  // (--click "#go"). The T-milestone polyfill of the other engines does not ask for one.
  const firstSchema = /** @type {any} */ (Object.values(corpus.schemas)[0]);
  report.availabilityAtStart = await DecisionModel.availability(withPreference(firstSchema));
  // The bar follows the model availability() chose, with the same options it was asked with.
  // A consult every 300 ms, not watchDownloadProgress(): the watch stops when the download has not
  // started yet, and here it starts inside create(), after the gesture.
  /** @type {ReturnType<typeof setInterval> | null} */
  let progressTimer = null;
  const progressRegistry = /** @type {any} */ (binding).progress;
  if (progressRegistry && (report.availabilityAtStart === 'downloadable' || report.availabilityAtStart === 'downloading')) {
    const options = withPreference(firstSchema);
    progressTimer = setInterval(() => {
      /** @type {Promise<any>} */ (progressRegistry.downloadProgress(options)).then((snapshot) => {
        showProgress(snapshot);
        if ((snapshot.state === 'complete' || snapshot.state === 'error') && progressTimer) {
          clearInterval(progressTimer);
          progressTimer = null;
        }
      }).catch((error) => {
        if (progressTimer) clearInterval(progressTimer);
        progressTimer = null;
        log(`download progress unavailable: ${describeError(error)}`);
      });
    }, 300);
  }
  const asksForGesture = config.engine === 'native' || String(config.engine).startsWith('core-');
  const labNoGesture = new URLSearchParams(location.search).get('lab') === 'no-gesture';
  if (!labNoGesture && asksForGesture && (report.availabilityAtStart === 'downloadable' || report.availabilityAtStart === 'downloading')) {
    const button = /** @type {HTMLButtonElement} */ (document.getElementById('go'));
    const clicked = new Promise((resolve) => button.addEventListener('click', resolve, { once: true }));
    button.hidden = false;
    log('the model must be downloaded: waiting for a click on the button…');
    report.waiting = 'gesture';
    await post(report, false);
    await clicked;
    delete report.waiting;
    button.hidden = true;
    report.timings.gestureAtMs = performance.now() - started;
  }
  /** @type {Map<string, any>} */
  const sessions = new Map();
  for (const [id, schema] of Object.entries(corpus.schemas)) {
    const t0 = performance.now();
    try {
      sessions.set(id, await DecisionModel.create(/** @type {any} */ (withPreference(schema))));
      report.timings.createMs.push({ schema: id, ms: performance.now() - t0 });
    } catch (error) {
      report.failures.push({ stage: 'create', item: id, error: describeError(error) });
    }
  }
  if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  if (ui.line && ui.box && !ui.box.hidden) ui.line.textContent = 'model loaded';
  await snapshot('after-create');
  const decide = async (/** @type {any} */ item) => {
    const session = sessions.get(item.schemaId);
    if (!session) throw new Error(`no session for ${item.schemaId}`);
    const t0 = performance.now();
    const result = await session.decide(item.input);
    return { ms: performance.now() - t0, result };
  };

  // Cold start and the first pass: every item once, the answers kept for compare.py.
  setStage('first-pass');
  const first = [];
  for (const item of items) {
    stageNote = `${first.length + 1}/${items.length}`;
    try {
      const { ms, result } = await decide(item);
      if (report.timings.firstDecisionMs === undefined) report.timings.firstDecisionMs = performance.now() - started;
      first.push(ms);
      report.answers.push({ item: item.id, lang: item.lang, schema: item.schemaId, status: 'ok', ms, result });
    } catch (error) {
      report.answers.push({ item: item.id, lang: item.lang, schema: item.schemaId, status: 'failed', error: describeError(error) });
      report.failures.push({ stage: 'first-pass', item: item.id, error: describeError(error) });
    }
    await yieldToEventLoop();
  }
  report.latency.firstPass = stats(first);
  log(`first pass: n=${first.length} p50=${report.latency.firstPass.p50?.toFixed(2)} ms`);

  // Warm latency, with the frames watched.
  const runnable = items.filter((/** @type {any} */ i) => sessions.has(i.schemaId));
  if (!runnable.length) {
    report.status = 'failed';
    report.engineInfo = await engineInfo();
    return report; // no session could be created: the failures above say why
  }
  setStage('warm');
  for (let i = 0; i < config.warmup; i += 1) {
    await decide(runnable[i % runnable.length]);
    await yieldToEventLoop();
  }
  await new Promise((resolve) => setTimeout(resolve, 100)); // what ran before ends before the frames are watched
  const warm = [];
  const watched = await watchFrames(async () => {
    for (let i = 0; i < config.warm; i += 1) {
      stageNote = `${i + 1}/${config.warm}`;
      const hiddenBefore = document.visibilityState === 'hidden';
      const { ms } = await decide(runnable[i % runnable.length]);
      warm.push(ms);
      if (hiddenBefore && document.visibilityState === 'hidden') visibility.hiddenMs.push(ms);
      else visibility.visible += 1;
      await yieldToEventLoop();
      if (config.snapshotEvery && (i + 1) % config.snapshotEvery === 0) await snapshot(`warm-${i + 1}`);
    }
  });
  report.latency.warm = { ...stats(warm), samplesMs: warm };
  report.visibility = { atStart: visibility.atStart, changes: visibility.changes, warmHidden: visibility.hiddenMs.length ? stats(visibility.hiddenMs) : null, warmVisible: visibility.visible };
  report.frames = watched.frames;
  await snapshot('after-warm');
  log(`warm: n=${warm.length} p50=${report.latency.warm.p50?.toFixed(2)} p95=${report.latency.warm.p95?.toFixed(2)} ms${report.frames ? `; worst frame ${report.frames.worstMs.toFixed(1)} ms` : ''}`);
  for (const s of sessions.values()) s.destroy();

  // Locks: consecutive sessions in this tab until the first failure (an error, or a session that
  // does not finish in sessionTimeout seconds).
  const pick = runnable.slice(0, Math.max(1, config.sessionDecisions));
  const perSession = [];
  let firstFailure = null;
  stageNote = `${config.sessions} sessions`;
  for (let n = 1; n <= config.sessions; n += 1) {
    const t0 = performance.now();
    setStage('sessions:create', n);
    const one = (async () => {
      const s = await DecisionModel.create(/** @type {any} */ (withPreference(pick[0].schema)));
      setStage('sessions:decide', n);
      for (const item of pick.filter((/** @type {any} */ i) => i.schemaId === pick[0].schemaId)) await s.decide(item.input);
      setStage('sessions:destroy', n);
      s.destroy();
    })();
    try {
      await Promise.race([one, new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(`session ${n} did not finish in ${config.sessionTimeoutMs / 1000} s (stage ${stage.stage})`), { name: 'TimeoutError' })), config.sessionTimeoutMs))]);
      perSession.push(performance.now() - t0);
      log(`session ${n}: ${(performance.now() - t0).toFixed(0)} ms`);
    } catch (error) {
      firstFailure = { session: n, stage: stage.stage, error: describeError(error) };
      report.failures.push({ stage: 'sessions', item: String(n), error: describeError(error) });
      log(`session ${n} failed: ${describeError(error).message}`);
      break;
    }
    if (n % 10 === 0) await snapshot(`after-${n}-sessions`);
  }
  setStage('end');
  report.sessions = { attempted: config.sessions, completed: perSession.length, firstFailure, msPerSession: stats(perSession) };
  await snapshot('end');
  // The profile's budget: the GPU bytes the run held (the engine's own count, the lab's ledger when
  // present) against what the emulated device holds before its tab is killed.
  if (report.profile?.gpuBudgetBytes) {
    const MiB = 1024 * 1024;
    report.profile.locks = profileLocks;
    const peak = Math.max(profileLocks?.gpu?.peak ?? 0, ...report.memory.map((/** @type {any} */ m) => Math.max(m.gpuLiveBytes ?? 0, (m.labLedger?.gpu?.peakMiB ?? 0) * MiB)));
    report.profile.gpuPeakBytes = peak;
    report.profile.within = peak <= report.profile.gpuBudgetBytes;
    if (!report.profile.within) report.failures.push({ stage: 'profile', item: report.profile.id, error: { name: 'QuotaExceededError', message: `emulated tab kill: ${(peak / MiB).toFixed(1)} MiB of GPU above the ${(report.profile.gpuBudgetBytes / MiB).toFixed(0)} MiB budget` } });
  }
  report.engineInfo = await engineInfo();
  report.bytes = bytes(report.engineInfo?.resources ?? []);
  if (report.engineInfo) delete report.engineInfo.resources;
  await binding.dispose?.();
  report.status = report.failures.length ? 'failed' : 'ok';
  return report;
}

/**
 * Posts the report to serve.mjs (?name=). The final post sets the title the device lab waits for
 * ("posted"); a partial post (waiting for the gesture) does not.
 * @param {any} report @param {boolean} final
 */
async function post(report, final) {
  const name = params.get('name');
  if (!name) return;
  const file = config.rounds > 1 ? `${name}-pagina-${config.round}` : name;
  const r = await fetch(`/api/results?name=${encodeURIComponent(file)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) });
  if (final) document.title = r.ok ? 'posted' : 'post failed';
}

const report = /** @type {any} */ ({ kind: 'som-bench-report', schemaVersion: 1, startedAt: new Date().toISOString(), page: location.href, config, status: 'running', failures: [], timings: { createMs: [] }, latency: {}, frames: null, memory: [], sessions: null, answers: [] });
try {
  await main(report);
} catch (error) {
  report.status = 'failed';
  report.failures.push({ stage: `setup (${stage.stage})`, item: null, error: describeError(error) });
}
if (report.profile && profileLocks) report.profile.locks = profileLocks;
report.finishedAt = new Date().toISOString();
log(JSON.stringify({ status: report.status, failures: report.failures.slice(0, 3) }));
await post(report, true);
// Pages in a row in the same tab (one renderer process): for the runners; a lab step is one page.
if (config.round < config.rounds && !(/** @type {any} */ (window).__somLab?.step)) {
  const next = new URL(location.href);
  next.searchParams.set('round', String(config.round + 1));
  location.href = next.href;
}
