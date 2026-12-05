/* Browser-side monitor for the public benchmark: every error, every stall, every cost.
 *
 * Why: the benchmark page runs two engines that download ~1.3 GB, allocate models in the Wasm heap
 * and use WebGPU. A failure could be an exception, a rejected promise, a failed fetch, a worker
 * error, a long task, a frozen tab or an out-of-memory kill. The page must record all of them —
 * with the device context and without ever storing the IP — so the database has the evidence even
 * when the tab dies.
 *
 * Contract:
 *   - never throws into the page; every observer/handler is wrapped;
 *   - no request bodies, headers, cookies or URLs with query strings (signed model URLs);
 *   - errors are deduplicated and rate-limited; metrics are aggregated, not stored per event;
 *   - the monitor never sends anything itself: `onEvent` is the page's transport (telemetry.js).
 *
 * Metric definitions (docs/benchmark-metrics.md):
 *   longTasks.blockingMs = Σ max(0, duration - 50) over tasks >= 50 ms (TBT-style);
 *   loaf.blockingMs      = Σ blockingDuration of long animation frames;
 *   lag.p95              = p95 of (actual interval - expected interval) of a 250 ms timer;
 *   frames.jankPct       = frames with delta >= 50 ms / frames;
 *   pressure.worst       = worst Compute Pressure CPU state seen (nominal < fair < serious < critical).
 */

export const MONITOR_VERSION = 1;
const LONG_TASK_MS = 50;
const LONG_FRAME_MS = 100;
const JANK_FRAME_MS = 50;
const MAX_ERRORS = 80;
const MAX_ERRORS_PER_MINUTE = 20;
const MAX_LAG_SAMPLES = 240;
const MAX_FRAME_SAMPLES = 240;
const MAX_STRING = 1000;

export function percentile(values, q) {
  if (!values || !values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function sanitizeUrl(value) {
  const text = String(value ?? '');
  if (!text) return '';
  // Only absolute URLs and same-origin paths are worth resolving; arbitrary text is kept as-is.
  if (!/^(https?:)?\/\//i.test(text) && !text.startsWith('/')) {
    return text.split('?')[0].split('#')[0].slice(0, 300);
  }
  try {
    const url = new URL(text, globalThis.location?.href ?? 'https://benchmark.invalid');
    return `${url.origin}${url.pathname}`.slice(0, 300);
  } catch {
    return text.split('?')[0].split('#')[0].slice(0, 300);
  }
}

export function summarizeFrames(deltas) {
  const valid = (deltas ?? []).filter((value) => Number.isFinite(value) && value > 0);
  if (!valid.length) return { frames: 0, fpsAvg: null, fpsMin: null, jankFrames: 0, longFrames: 0, jankPct: 0, p95DeltaMs: null };
  let jank = 0;
  let long = 0;
  let sum = 0;
  for (const delta of valid) {
    sum += delta;
    if (delta >= JANK_FRAME_MS) jank += 1;
    if (delta >= LONG_FRAME_MS) long += 1;
  }
  const activeMs = sum;
  return {
    frames: valid.length,
    fpsAvg: activeMs > 0 ? Math.round((valid.length / (activeMs / 1000)) * 10) / 10 : null,
    fpsMin: null,
    jankFrames: jank,
    longFrames: long,
    jankPct: Math.round((jank / valid.length) * 1000) / 10,
    p95DeltaMs: Math.round((percentile(valid, 0.95) ?? 0) * 10) / 10,
  };
}

export function createEmptyBucket() {
  return {
    longTasks: { count: 0, totalMs: 0, maxMs: 0, blockingMs: 0 },
    loaf: { count: 0, totalMs: 0, maxMs: 0, blockingMs: 0 },
    lag: { samples: 0, p50: null, p95: null, max: null },
    frames: { frames: 0, fpsAvg: null, fpsMin: null, jankFrames: 0, longFrames: 0, jankPct: 0, p95DeltaMs: null },
    memory: { supported: false, samples: 0, usedHeapStartMb: null, usedHeapPeakMb: null, usedHeapEndMb: null, jsHeapLimitMb: null },
    pressure: { supported: false, samples: 0, nominal: 0, fair: 0, serious: 0, critical: 0, worst: 'unknown' },
    eventTiming: { count: 0, maxMs: 0 },
    network: { requests: 0, failures: 0, bytes: 0, cacheHits: 0, duringDecisions: 0 },
    errors: { count: 0 },
  };
}

function round(value, digits = 1) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

const PRESSURE_RANK = { unknown: -1, nominal: 0, fair: 1, serious: 2, critical: 3 };
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
// null/undefined mean "not measured" (Number(null) would be 0 and turn a missing peak into 0).
const maxOf = (...values) => {
  const finite = values.filter((value) => value !== null && value !== undefined).map(Number).filter(Number.isFinite);
  return finite.length ? Math.max(...finite) : null;
};
const minOf = (...values) => {
  const finite = values.filter((value) => value !== null && value !== undefined).map(Number).filter(Number.isFinite);
  return finite.length ? Math.min(...finite) : null;
};
const weighted = (a, wa, b, wb) => {
  const parts = [[a, num(wa)], [b, num(wb)]].filter(([value, weight]) => Number.isFinite(Number(value)) && value !== null && weight > 0);
  const weight = parts.reduce((sum, [, w]) => sum + w, 0);
  return weight ? round(parts.reduce((sum, [value, w]) => sum + Number(value) * w, 0) / weight) : null;
};

/**
 * Two buckets of the same run measured by two documents. Counts and times add up; peaks take the
 * larger value; percentiles cannot be merged exactly from summaries, so p95/max take the larger of
 * the two (conservative) and p50/FPS are weighted by their sample counts.
 */
export function mergeBuckets(first, second) {
  if (!first) return second ?? null;
  if (!second) return first;
  const empty = createEmptyBucket();
  const a = { ...empty, ...first };
  const b = { ...empty, ...second };
  const timed = (x, y) => ({
    count: num(x?.count) + num(y?.count),
    totalMs: round(num(x?.totalMs) + num(y?.totalMs)),
    maxMs: round(maxOf(x?.maxMs, y?.maxMs) ?? 0),
    blockingMs: round(num(x?.blockingMs) + num(y?.blockingMs)),
  });
  const frames = num(a.frames?.frames) + num(b.frames?.frames);
  const jankFrames = num(a.frames?.jankFrames) + num(b.frames?.jankFrames);
  const worst = (PRESSURE_RANK[b.pressure?.worst] ?? -1) > (PRESSURE_RANK[a.pressure?.worst] ?? -1) ? b.pressure?.worst : a.pressure?.worst;
  return {
    longTasks: timed(a.longTasks, b.longTasks),
    loaf: timed(a.loaf, b.loaf),
    lag: {
      samples: num(a.lag?.samples) + num(b.lag?.samples),
      p50: weighted(a.lag?.p50, a.lag?.samples, b.lag?.p50, b.lag?.samples),
      p95: maxOf(a.lag?.p95, b.lag?.p95),
      max: maxOf(a.lag?.max, b.lag?.max),
    },
    frames: {
      frames,
      fpsAvg: weighted(a.frames?.fpsAvg, a.frames?.frames, b.frames?.fpsAvg, b.frames?.frames),
      fpsMin: minOf(a.frames?.fpsMin, b.frames?.fpsMin),
      jankFrames,
      longFrames: num(a.frames?.longFrames) + num(b.frames?.longFrames),
      jankPct: frames ? round((jankFrames / frames) * 100, 1) : 0,
      p95DeltaMs: maxOf(a.frames?.p95DeltaMs, b.frames?.p95DeltaMs),
    },
    memory: {
      supported: Boolean(a.memory?.supported || b.memory?.supported),
      samples: num(a.memory?.samples) + num(b.memory?.samples),
      usedHeapStartMb: a.memory?.usedHeapStartMb ?? b.memory?.usedHeapStartMb ?? null,
      usedHeapPeakMb: maxOf(a.memory?.usedHeapPeakMb, b.memory?.usedHeapPeakMb),
      usedHeapEndMb: b.memory?.usedHeapEndMb ?? a.memory?.usedHeapEndMb ?? null,
      jsHeapLimitMb: maxOf(a.memory?.jsHeapLimitMb, b.memory?.jsHeapLimitMb),
    },
    pressure: {
      supported: Boolean(a.pressure?.supported || b.pressure?.supported),
      samples: num(a.pressure?.samples) + num(b.pressure?.samples),
      nominal: num(a.pressure?.nominal) + num(b.pressure?.nominal),
      fair: num(a.pressure?.fair) + num(b.pressure?.fair),
      serious: num(a.pressure?.serious) + num(b.pressure?.serious),
      critical: num(a.pressure?.critical) + num(b.pressure?.critical),
      worst: worst ?? 'unknown',
    },
    eventTiming: { count: num(a.eventTiming?.count) + num(b.eventTiming?.count), maxMs: round(maxOf(a.eventTiming?.maxMs, b.eventTiming?.maxMs) ?? 0) },
    network: {
      requests: num(a.network?.requests) + num(b.network?.requests),
      failures: num(a.network?.failures) + num(b.network?.failures),
      bytes: num(a.network?.bytes) + num(b.network?.bytes),
      cacheHits: num(a.network?.cacheHits) + num(b.network?.cacheHits),
      duringDecisions: num(a.network?.duringDecisions) + num(b.network?.duringDecisions),
    },
    errors: { count: num(a.errors?.count) + num(b.errors?.count) },
  };
}

/**
 * One run, two documents (run-flow.js): the SOM page's snapshot and the Google page's snapshot
 * become one, with the same shape the page, the payload and the database already use. The SOM
 * document owns `load`/`som`; the Google document owns `google`/`done`, and its own page load is
 * reported as `handoff` (the cost of the fresh document).
 */
export function mergeSnapshots(first, second) {
  if (!first) return second ?? null;
  if (!second) return first;
  const phases = {};
  if (first.phases?.load) phases.load = first.phases.load;
  if (first.phases?.som) phases.som = first.phases.som;
  if (second.phases?.load) phases.handoff = second.phases.load;
  if (second.phases?.google) phases.google = second.phases.google;
  if (second.phases?.done) phases.done = second.phases.done;
  const byName = { ...(first.errors?.byName ?? {}) };
  for (const [name, count] of Object.entries(second.errors?.byName ?? {})) byName[name] = num(byName[name]) + num(count);
  const lifecycle = {};
  for (const key of ['visibilityChanges', 'hiddenMs', 'freezes', 'resumes', 'onlineChanges']) {
    lifecycle[key] = round(num(first.lifecycle?.[key]) + num(second.lifecycle?.[key]));
  }
  lifecycle.wasDiscarded = Boolean(first.lifecycle?.wasDiscarded || second.lifecycle?.wasDiscarded);
  const supported = {};
  for (const key of new Set([...Object.keys(first.supported ?? {}), ...Object.keys(second.supported ?? {})])) {
    supported[key] = Boolean(first.supported?.[key] || second.supported?.[key]);
  }
  return {
    version: MONITOR_VERSION,
    documents: 2,
    startedAt: first.startedAt ?? second.startedAt ?? null,
    endedAt: second.endedAt ?? first.endedAt ?? null,
    durationMs: round(num(first.durationMs) + num(second.durationMs)),
    phase: second.phase ?? first.phase ?? null,
    total: mergeBuckets(first.total, second.total),
    phases,
    lifecycle,
    errors: { count: num(first.errors?.count) + num(second.errors?.count), byName },
    navigation: { ...(first.navigation ?? {}) },
    handoffNavigation: { ...(second.navigation ?? {}) },
    downloads: [...(first.downloads ?? []), ...(second.downloads ?? [])].slice(-12),
    supported,
    deviceMemoryGb: second.deviceMemoryGb ?? first.deviceMemoryGb ?? null,
  };
}

function clampText(value, max = MAX_STRING) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function errorDescription(value) {
  if (!value) return { name: 'Error', message: 'unknown error' };
  const scrub = (text) => String(text ?? '').replace(/([^\s"'()<>]+)\?[^\s"'()<>]*/g, '$1');
  if (typeof value === 'string') return { name: 'Error', message: clampText(scrub(value)) };
  return {
    name: clampText(value.name ?? typeof value, 80),
    message: clampText(scrub(value.message ?? value), 500),
    stack: typeof value.stack === 'string' ? clampText(scrub(value.stack), 4000) : undefined,
  };
}

/**
 * @param {{ onEvent?: (event: object) => void, now?: () => number }} options
 */
export function createMonitor({ onEvent = () => {}, now = () => performance.now() } = {}) {
  const buckets = new Map();
  const startedAtWall = Date.now();
  let startedAt = now();
  let currentPhase = 'load';
  let running = false;
  let deciding = false;
  let rafId = null;
  let lastFrameAt = null;
  let lagTimer = null;
  let lagExpected = 0;
  let memoryTimer = null;
  let pressureObserver = null;
  let hiddenSince = null;
  let hiddenMs = 0;
  let freezes = 0;
  let resumes = 0;
  let visibilityChanges = 0;
  let onlineChanges = 0;
  let eventTimingMax = 0;
  let errorCount = 0;
  let errorsThisMinute = 0;
  let minuteStartedAt = Date.now();
  const errorsByName = {};
  const errorFingerprints = new Map();
  const downloads = [];
  const navigation = {};
  const lifecycle = [];
  const observers = [];
  let deviceMemoryGb = null;

  function bucket(phase) {
    if (!buckets.has(phase)) {
      buckets.set(phase, {
        metrics: createEmptyBucket(),
        lagSamples: [],
        frameDeltas: [],
        frameWindow: { start: now(), frames: 0, fpsMin: null },
      });
    }
    return buckets.get(phase);
  }

  function eachBucket(fn) {
    fn(bucket('total'));
    fn(bucket(currentPhase));
  }

  function emit(event) {
    try { onEvent(event); } catch { /* never break the page */ }
  }

  function emitError(source, error, extra = {}) {
    const nowMs = Date.now();
    if (nowMs - minuteStartedAt > 60_000) {
      minuteStartedAt = nowMs;
      errorsThisMinute = 0;
    }
    if (errorsThisMinute >= MAX_ERRORS_PER_MINUTE || errorCount >= MAX_ERRORS) return;
    const description = errorDescription(error);
    if (description.name === 'AbortError' || /AbortError/.test(description.message)) return;
    const fingerprint = `${source}|${description.name}|${description.message}|${extra.url ?? ''}`.slice(0, 400);
    const seen = errorFingerprints.get(fingerprint);
    if (seen && nowMs - seen < 5000) return;
    errorFingerprints.set(fingerprint, nowMs);
    if (errorFingerprints.size > 200) {
      const oldest = [...errorFingerprints.entries()].sort((a, b) => a[1] - b[1]).slice(0, 100).map(([key]) => key);
      for (const key of oldest) errorFingerprints.delete(key);
    }
    errorsThisMinute += 1;
    errorCount += 1;
    errorsByName[description.name] = (errorsByName[description.name] ?? 0) + 1;
    eachBucket((entry) => { entry.metrics.errors.count += 1; });
    emit({
      type: 'error',
      source,
      phase: currentPhase,
      at: new Date(nowMs).toISOString(),
      error: { ...description, ...extra },
    });
  }

  function addLag(lagMs) {
    const value = Math.max(0, Math.min(10_000, lagMs));
    eachBucket((entry) => {
      entry.metrics.lag.samples += 1;
      entry.lagSamples.push(value);
      if (entry.lagSamples.length > MAX_LAG_SAMPLES) entry.lagSamples.shift();
    });
  }

  function addFrame(deltaMs) {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return;
    const delta = Math.min(10_000, deltaMs);
    eachBucket((entry) => {
      entry.metrics.frames.frames += 1;
      entry.frameActiveMs = (entry.frameActiveMs ?? 0) + delta;
      entry.frameDeltas.push(delta);
      if (entry.frameDeltas.length > MAX_FRAME_SAMPLES) entry.frameDeltas.shift();
      if (delta >= JANK_FRAME_MS) entry.metrics.frames.jankFrames += 1;
      if (delta >= LONG_FRAME_MS) entry.metrics.frames.longFrames += 1;
      const window = entry.frameWindow;
      window.frames += 1;
      const elapsed = now() - window.start;
      if (elapsed >= 1000 && window.frames >= 5) {
        const fps = round((window.frames * 1000) / elapsed, 1);
        if (fps !== null && (window.fpsMin === null || fps < window.fpsMin)) window.fpsMin = fps;
        window.start = now();
        window.frames = 0;
      } else if (elapsed >= 1000) {
        window.start = now();
        window.frames = 0;
      }
    });
  }

  function finalizeFrames() {
    for (const entry of buckets.values()) {
      const frames = entry.metrics.frames;
      frames.p95DeltaMs = round(percentile(entry.frameDeltas, 0.95) ?? 0);
      frames.fpsAvg = entry.frameActiveMs > 0 ? round((frames.frames * 1000) / entry.frameActiveMs, 1) : null;
      frames.jankPct = frames.frames ? round((frames.jankFrames / frames.frames) * 100, 1) : 0;
      frames.fpsMin = entry.frameWindow.fpsMin;
    }
  }

  function addMemory() {
    const memory = globalThis.performance?.memory;
    if (!memory || !Number.isFinite(memory.usedJSHeapSize)) return;
    const used = memory.usedJSHeapSize / 1e6;
    const limit = memory.jsHeapSizeLimit / 1e6;
    eachBucket((entry) => {
      const m = entry.metrics.memory;
      m.supported = true;
      m.samples += 1;
      if (m.usedHeapStartMb === null) m.usedHeapStartMb = round(used);
      m.usedHeapEndMb = round(used);
      if (m.usedHeapPeakMb === null || used > m.usedHeapPeakMb) m.usedHeapPeakMb = round(used);
      m.jsHeapLimitMb = round(limit);
    });
  }

  function addPressure(state) {
    const rank = { nominal: 0, fair: 1, serious: 2, critical: 3 };
    eachBucket((entry) => {
      const p = entry.metrics.pressure;
      p.samples += 1;
      if (state in p) p[state] += 1;
      if ((rank[state] ?? -1) > (rank[p.worst] ?? -1)) p.worst = state;
    });
  }

  function addLongTask(entry) {
    const duration = Number(entry?.duration ?? 0);
    if (!(duration >= LONG_TASK_MS)) return;
    eachBucket((target) => {
      target.metrics.longTasks.count += 1;
      target.metrics.longTasks.totalMs += duration;
      target.metrics.longTasks.maxMs = Math.max(target.metrics.longTasks.maxMs, duration);
      target.metrics.longTasks.blockingMs += duration - LONG_TASK_MS;
    });
  }

  function addLoaf(entry) {
    const duration = Number(entry?.duration ?? 0);
    if (!(duration >= LONG_TASK_MS)) return;
    const blocking = Number(entry?.blockingDuration ?? 0);
    eachBucket((target) => {
      target.metrics.loaf.count += 1;
      target.metrics.loaf.totalMs += duration;
      target.metrics.loaf.maxMs = Math.max(target.metrics.loaf.maxMs, duration);
      target.metrics.loaf.blockingMs += Number.isFinite(blocking) ? blocking : 0;
    });
  }

  function addEventTiming(entry) {
    const duration = Number(entry?.duration ?? 0);
    if (!(duration > 0)) return;
    eventTimingMax = Math.max(eventTimingMax, duration);
    eachBucket((target) => {
      target.metrics.eventTiming.count += 1;
      target.metrics.eventTiming.maxMs = Math.max(target.metrics.eventTiming.maxMs, duration);
    });
  }

  function addResource(entry) {
    const name = sanitizeUrl(entry?.name);
    if (!name) return;
    const transfer = Number(entry?.transferSize ?? 0);
    const encoded = Number(entry?.encodedBodySize ?? 0);
    const cached = transfer === 0 && encoded > 0;
    eachBucket((target) => {
      target.metrics.network.bytes += Number.isFinite(transfer) ? transfer : 0;
      if (cached) target.metrics.network.cacheHits += 1;
    });
    if (/laya|\.task|decision_bundle|tasks-decision|wasm/i.test(name)) {
      downloads.push({ url: name, bytes: transfer || encoded || 0, cached, durationMs: round(Number(entry?.duration ?? 0)) });
    }
  }

  function addRequest({ url, method, status, durationMs, failed, error, duringDecisions = false }) {
    const name = sanitizeUrl(url);
    eachBucket((target) => {
      target.metrics.network.requests += 1;
      if (failed) target.metrics.network.failures += 1;
      if (duringDecisions) target.metrics.network.duringDecisions += 1;
    });
    if (failed) {
      emitError('network', error ?? new Error(`HTTP ${status ?? 'failed'} on ${name}`), {
        url: name,
        method: method ?? 'GET',
        status: status ?? null,
        durationMs: round(durationMs ?? 0),
      });
    }
  }

  function emitLifecycle(name, data = {}) {
    lifecycle.push({ name, at: new Date().toISOString(), ...data });
    emit({ type: 'lifecycle', name, phase: currentPhase, data });
  }

  function installErrorCapture() {
    const onWindowError = (event) => {
      const target = event.target;
      if (target && target !== globalThis && (target.src || target.href)) {
        emitError('resource', new Error(`Failed to load ${target.tagName ?? 'resource'}`), {
          tag: String(target.tagName ?? '').toLowerCase(),
          url: sanitizeUrl(target.src || target.href),
        });
        return;
      }
      emitError('window', event.error ?? new Error(event.message ?? 'script error'), {
        url: sanitizeUrl(event.filename),
        line: event.lineno ?? null,
        col: event.colno ?? null,
      });
    };
    globalThis.addEventListener?.('error', onWindowError, true);
    globalThis.addEventListener?.('unhandledrejection', (event) => {
      emitError('unhandledrejection', event.reason ?? new Error('unhandled rejection'));
    });
    globalThis.addEventListener?.('securitypolicyviolation', (event) => {
      emitError('csp', new Error(`CSP violation: ${event.violatedDirective ?? 'unknown directive'}`), {
        directive: clampText(event.violatedDirective, 120),
        url: sanitizeUrl(event.blockedURI),
      });
    });
    const originalConsoleError = console.error;
    console.error = (...args) => {
      try {
        const message = args.map((arg) => (typeof arg === 'string' ? arg : arg?.message ?? '')).join(' ').slice(0, 1000);
        if (message) emitError('console', new Error(message));
      } catch { /* ignore */ }
      try { originalConsoleError.apply(console, args); } catch { /* ignore */ }
    };
    // Worker errors do not bubble to the window; wrap the constructor so every worker the engine
    // creates reports its uncaught errors.
    try {
      const NativeWorker = globalThis.Worker;
      if (NativeWorker) {
        globalThis.Worker = class MonitoredWorker extends NativeWorker {
          constructor(...args) {
            super(...args);
            this.addEventListener('error', (event) => {
              emitError('worker', event.error ?? new Error(event.message ?? 'worker error'), {
                url: sanitizeUrl(event.filename),
                line: event.lineno ?? null,
                col: event.colno ?? null,
              });
            });
            this.addEventListener('messageerror', () => {
              emitError('worker', new Error('worker messageerror'));
            });
          }
        };
      }
    } catch { /* the page still works without worker monitoring */ }
    // fetch failures and HTTP errors. The telemetry endpoint is excluded to avoid recursion, and
    // query strings are stripped before anything is stored.
    try {
      const nativeFetch = globalThis.fetch;
      if (nativeFetch) {
        globalThis.fetch = function monitoredFetch(input, init) {
          const url = typeof input === 'string' ? input : input?.url ?? String(input);
          const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase();
          const started = now();
          const startedWhileDeciding = deciding;
          return nativeFetch.call(this, input, init).then(
            (response) => {
              if (!response.ok) {
                if (!/\/api\/benchmark\/attempt/.test(url)) {
                  addRequest({ url, method, status: response.status, durationMs: now() - started, failed: true, duringDecisions: startedWhileDeciding });
                }
              } else if (!/\/api\/benchmark\/attempt/.test(url)) {
                addRequest({ url, method, status: response.status, durationMs: now() - started, failed: false, duringDecisions: startedWhileDeciding });
              }
              return response;
            },
            (error) => {
              if (!/\/api\/benchmark\/attempt/.test(url)) {
                addRequest({ url, method, durationMs: now() - started, failed: true, error, duringDecisions: startedWhileDeciding });
              }
              throw error;
            },
          );
        };
      }
    } catch { /* ignore */ }
  }

  function installPerformanceObservers() {
    const supported = globalThis.PerformanceObserver?.supportedEntryTypes ?? [];
    const observe = (type, callback) => {
      try {
        const observer = new PerformanceObserver((list) => {
          try { for (const entry of list.getEntries()) callback(entry); } catch { /* ignore */ }
        });
        observer.observe({ type, buffered: true });
        observers.push(observer);
      } catch { /* unsupported type */ }
    };
    if (supported.includes('longtask')) observe('longtask', addLongTask);
    if (supported.includes('long-animation-frame')) observe('long-animation-frame', addLoaf);
    if (supported.includes('event')) observe('event', addEventTiming);
    if (supported.includes('resource')) observe('resource', addResource);
    if (supported.includes('navigation')) {
      observe('navigation', (entry) => {
        navigation.ttfbMs = round(entry.responseStart);
        navigation.domContentLoadedMs = round(entry.domContentLoadedEventEnd);
        navigation.loadMs = round(entry.loadEventEnd);
        navigation.transferSize = entry.transferSize ?? null;
        navigation.nextHopProtocol = entry.nextHopProtocol ?? null;
      });
    }
    if (supported.includes('paint')) {
      observe('paint', (entry) => {
        if (entry.name === 'first-contentful-paint') navigation.fcpMs = round(entry.startTime);
      });
    }
  }

  function installPressure() {
    const Pressure = globalThis.PressureObserver;
    if (!Pressure) return;
    try {
      pressureObserver = new Pressure((records) => {
        for (const record of records) addPressure(record.state);
      });
      for (const source of ['cpu', 'thermals']) {
        try {
          if (!Pressure.knownSources || Pressure.knownSources.includes(source)) {
            const result = pressureObserver.observe(source, { sampleInterval: 1000 });
            if (result && typeof result.catch === 'function') result.catch(() => {});
          }
        } catch { /* unsupported source */ }
      }
      for (const entry of buckets.values()) entry.metrics.pressure.supported = true;
    } catch { /* none of the sources are supported */ }
  }

  function installLifecycle() {
    const visibility = () => {
      visibilityChanges += 1;
      if (document.visibilityState === 'hidden') hiddenSince = now();
      else if (hiddenSince !== null) { hiddenMs += now() - hiddenSince; hiddenSince = null; }
      emitLifecycle('visibilitychange', { state: document.visibilityState });
    };
    document.addEventListener?.('visibilitychange', visibility);
    document.addEventListener?.('freeze', () => { freezes += 1; emitLifecycle('freeze'); });
    document.addEventListener?.('resume', () => { resumes += 1; emitLifecycle('resume'); });
    globalThis.addEventListener?.('pagehide', (event) => emitLifecycle('pagehide', { persisted: Boolean(event.persisted) }));
    globalThis.addEventListener?.('pageshow', (event) => emitLifecycle('pageshow', { persisted: Boolean(event.persisted) }));
    globalThis.addEventListener?.('online', () => { onlineChanges += 1; emitLifecycle('online'); });
    globalThis.addEventListener?.('offline', () => { onlineChanges += 1; emitLifecycle('offline'); });
  }

  function frameLoop(timestamp) {
    if (!running) return;
    if (document.visibilityState === 'visible') {
      if (lastFrameAt !== null) addFrame(timestamp - lastFrameAt);
      lastFrameAt = timestamp;
    } else {
      lastFrameAt = null;
    }
    rafId = globalThis.requestAnimationFrame?.(frameLoop) ?? null;
    if (rafId === null) {
      // No rAF (very old browser): the event-loop lag metric still runs.
    }
  }

  function startLagProbe() {
    lagExpected = now();
    lagTimer = setInterval(() => {
      const actual = now();
      const lag = actual - lagExpected - 250;
      lagExpected = actual;
      if (lag > 5000) { lagExpected = now(); return; }
      addLag(lag);
    }, 250);
  }

  function drainBootstrap() {
    const buffer = globalThis.__somEarlyErrors;
    if (!Array.isArray(buffer)) return;
    for (const entry of buffer) {
      try {
        if (entry.source === 'resource') {
          emitError('resource', new Error(`Failed to load ${entry.tag ?? 'resource'}`), { tag: entry.tag, url: sanitizeUrl(entry.url) });
        } else if (entry.source === 'unhandledrejection') {
          emitError('unhandledrejection', entry);
        } else if (entry.source === 'csp') {
          emitError('csp', new Error(`CSP violation: ${entry.directive ?? 'unknown'}`), { directive: entry.directive, url: sanitizeUrl(entry.blockedURI) });
        } else if (entry.source === 'console') {
          emitError('console', new Error(entry.message ?? 'console error'));
        } else {
          emitError('window', entry, { url: sanitizeUrl(entry.filename), line: entry.lineno ?? null, col: entry.colno ?? null });
        }
      } catch { /* ignore */ }
    }
    try { globalThis.__somEarlyErrors = []; } catch { /* ignore */ }
  }

  function snapshot() {
    finalizeFrames();
    const result = {
      version: MONITOR_VERSION,
      startedAt: new Date(startedAtWall).toISOString(),
      endedAt: new Date().toISOString(),
      durationMs: round(now() - startedAt),
      phase: currentPhase,
      total: null,
      phases: {},
      lifecycle: {
        visibilityChanges,
        hiddenMs: round(hiddenMs + (hiddenSince !== null ? now() - hiddenSince : 0)),
        freezes,
        resumes,
        onlineChanges,
        wasDiscarded: Boolean(document.wasDiscarded),
      },
      errors: { count: errorCount, byName: { ...errorsByName } },
      navigation: { ...navigation },
      downloads: downloads.slice(-12),
      supported: {
        longtask: (globalThis.PerformanceObserver?.supportedEntryTypes ?? []).includes('longtask'),
        loaf: (globalThis.PerformanceObserver?.supportedEntryTypes ?? []).includes('long-animation-frame'),
        eventTiming: (globalThis.PerformanceObserver?.supportedEntryTypes ?? []).includes('event'),
        pressure: Boolean(globalThis.PressureObserver),
        memory: Boolean(globalThis.performance?.memory),
        raf: Boolean(globalThis.requestAnimationFrame),
      },
      deviceMemoryGb,
    };
    for (const [phase, entry] of buckets.entries()) {
      const m = entry.metrics;
      const lagValues = entry.lagSamples;
      m.lag = {
        samples: m.lag.samples,
        p50: round(percentile(lagValues, 0.5) ?? 0),
        p95: round(percentile(lagValues, 0.95) ?? 0),
        max: round(Math.max(0, ...lagValues)),
      };
      m.eventTiming.maxMs = round(m.eventTiming.maxMs);
      m.longTasks.totalMs = round(m.longTasks.totalMs);
      m.longTasks.maxMs = round(m.longTasks.maxMs);
      m.longTasks.blockingMs = round(m.longTasks.blockingMs);
      m.loaf.totalMs = round(m.loaf.totalMs);
      m.loaf.maxMs = round(m.loaf.maxMs);
      m.loaf.blockingMs = round(m.loaf.blockingMs);
      const clean = JSON.parse(JSON.stringify(m));
      if (phase === 'total') result.total = clean;
      else result.phases[phase] = clean;
    }
    return result;
  }

  return {
    start({ deviceMemory = null } = {}) {
      if (running) return;
      running = true;
      startedAt = now();
      deviceMemoryGb = Number.isFinite(deviceMemory) ? deviceMemory : null;
      bucket('load');
      bucket('som');
      bucket('google');
      bucket('done');
      bucket('total');
      if (globalThis.performance?.memory) {
        for (const entry of buckets.values()) entry.metrics.memory.supported = true;
      }
      drainBootstrap();
      installErrorCapture();
      installPerformanceObservers();
      installPressure();
      installLifecycle();
      startLagProbe();
      addMemory();
      memoryTimer = setInterval(addMemory, 2000);
      if (globalThis.requestAnimationFrame) rafId = globalThis.requestAnimationFrame(frameLoop);
      emitLifecycle('monitor-start');
    },
    mark(phase) {
      if (!phase) return;
      currentPhase = phase;
      bucket(phase);
    },
    setDeciding(value) {
      deciding = Boolean(value);
    },
    recordDownload(name, bytes, cached = null) {
      downloads.push({ name: clampText(name, 80), bytes: Number.isFinite(bytes) ? bytes : null, cached, at: new Date().toISOString() });
    },
    noteUserInteraction(label) {
      emitLifecycle('interaction', { label: clampText(label, 40) });
    },
    snapshot,
    stop() {
      if (!running) return snapshot();
      running = false;
      deciding = false;
      try { if (rafId !== null) globalThis.cancelAnimationFrame?.(rafId); } catch { /* ignore */ }
      rafId = null;
      if (lagTimer) clearInterval(lagTimer);
      lagTimer = null;
      if (memoryTimer) clearInterval(memoryTimer);
      memoryTimer = null;
      for (const observer of observers) { try { observer.disconnect(); } catch { /* ignore */ } }
      observers.length = 0;
      try { pressureObserver?.disconnect?.(); } catch { /* ignore */ }
      pressureObserver = null;
      return snapshot();
    },
    getErrorCount: () => errorCount,
  };
}
