/* Benchmark diagnostics: a small, fail-open event stream that records a run *while it happens*.
 *
 * Why this exists (2026-12-03): the page measured SOM first and only rendered results after Google
 * finished. When the Google stage stalled (a 678 MB download on a phone, a WebGPU call, or the tab
 * being killed for memory), the page showed nothing, Cancel could not interrupt the pending promise,
 * and the browser-local run lock kept the next attempt blocked. The stream below is written before
 * and during the run, so the database knows the last stage a run reached even when the tab dies.
 *
 * Contract:
 *   - never throws and never blocks the run: every request is fire-and-forget, bounded and dropped
 *     when the endpoint is unavailable (the page still measures and offers the JSON download);
 *   - one event stream per page (mode "page") that becomes the run attempt (mode "run") when the
 *     benchmark starts, with `seq` strictly increasing, so out-of-order or repeated delivery cannot
 *     move an attempt backwards or revive a finished one;
 *   - the current attempt is mirrored in this tab's sessionStorage (localStorage only where
 *     sessionStorage is unavailable); the next page load of the tab reports the previous one as
 *     `abandoned` (run) or `finished`/`page` (a closed page that never ran) with the last stage. The
 *     copy is per tab on purpose: a slot shared by all tabs let an idle second tab overwrite the run
 *     tab's attempt, and the run tab's kill was then never reported;
 *   - a run spans two documents (2026-12-05, run-flow.js): `handoff()` marks the attempt as
 *     continuing in the next page (no `abandoned` on this page's pagehide) and `resume()` continues
 *     the same attempt id and `seq` there. When the second page is killed, the next load's
 *     `recover({ crash })` reports it as `abandoned` with the reason the page could establish
 *     (`TabKilled`, `TabDiscarded`, `PageClosed`) and the last stage;
 *   - no IP address is ever part of a payload: the server rate-limits in memory and stores no IP.
 */

const ATTEMPT_KEY = 'som-webcore-benchmark-attempt-v1';
const MAX_QUEUE = 30;
const FLUSH_TIMEOUT_MS = 8000;
const HEARTBEAT_INTERVAL_MS = 15000;
const MAX_HISTORY = 80;
const TERMINAL = new Set(['finished', 'failed', 'canceled', 'abandoned']);
const DROP_STATUSES = new Set([400, 401, 403, 404, 405, 409, 413, 422, 429, 501, 503]);
const TERMINAL_KINDS = new Set(['finish', 'error', 'cancel']);

const nowIso = () => new Date().toISOString();

/** Strip query strings from URLs that end up in a message or stack (signed model URLs). */
function scrub(value) {
  return String(value ?? '').replace(/([^\s"'()<>]+)\?[^\s"'()<>]*/g, '$1');
}

function describeError(error) {
  if (!error) return { name: 'Error', message: 'unknown error' };
  return {
    name: String(error.name ?? typeof error).slice(0, 80),
    message: scrub(error.message ?? error).slice(0, 500),
    stack: typeof error.stack === 'string' ? scrub(error.stack).slice(0, 4000) : undefined,
  };
}

function randomId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `attempt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** This tab's storage for the attempt: sessionStorage, or localStorage where it is unavailable. */
function attemptStorage() {
  try { if (globalThis.sessionStorage) return globalThis.sessionStorage; } catch { /* sandboxed */ }
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function readStoredAttempt() {
  try {
    const raw = attemptStorage()?.getItem(ATTEMPT_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return value && typeof value.id === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Before 2026-12-05 the attempt lived in localStorage, shared by all tabs: that copy is dropped. */
function dropLegacyAttempt() {
  try {
    const storage = attemptStorage();
    if (storage && storage !== globalThis.localStorage) globalThis.localStorage?.removeItem(ATTEMPT_KEY);
  } catch { /* unavailable */ }
}

/** A JSON POST that survives a page unload when the browser supports `keepalive`/`sendBeacon`. */
function send(api, payload, { beacon = false } = {}) {
  const body = JSON.stringify(payload);
  if (beacon && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon(api, blob)) return Promise.resolve({ ok: true, status: 202 });
    } catch { /* fall through to fetch */ }
  }
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body,
    keepalive: beacon,
    credentials: 'same-origin',
  };
  if (typeof AbortSignal?.timeout === 'function') options.signal = AbortSignal.timeout(FLUSH_TIMEOUT_MS);
  return fetch(api, options)
    .then((response) => ({ ok: response.ok, status: response.status }))
    .catch(() => ({ ok: false, status: 0 }));
}

export function createTelemetry({ api = '/api/benchmark/attempt', enabled = true } = {}) {
  if (!enabled) {
    const noop = () => null;
    return {
      enabled: false,
      createAttemptId: randomId,
      startPage: noop,
      beginRun: noop,
      stage: noop,
      metric: noop,
      progress: noop,
      error: noop,
      note: noop,
      finish: noop,
      cancel: noop,
      pagehide: noop,
      freeze: noop,
      handoff: noop,
      resume: noop,
      peek: () => null,
      recover: () => null,
      getAttempt: () => null,
      export: () => ({ attempt: null, events: [], terminal: true }),
    };
  }
  let attempt = null;
  let queue = [];
  let sending = false;
  let terminal = false;
  let lastHeartbeatAt = 0;
  let lastProgress = {};
  let unavailable = false;
  let history = [];
  // Set by handoff(): the next document continues this attempt, so this page's pagehide is not an
  // abandoned run.
  let handingOff = false;
  // Set by freeze() (the `?crash=` test hook): the page behaves like a killed tab from here on.
  let frozen = false;

  function persist() {
    if (!attempt) return;
    try { attemptStorage()?.setItem(ATTEMPT_KEY, JSON.stringify(attempt)); } catch { /* private mode */ }
  }
  function forget() {
    try { attemptStorage()?.removeItem(ATTEMPT_KEY); } catch { /* private mode */ }
  }

  async function flush() {
    if (sending || unavailable || !queue.length) return;
    sending = true;
    try {
      while (queue.length) {
        const payload = queue[0];
        const result = await send(api, payload);
        if (result.ok) {
          queue.shift();
          continue;
        }
        if (result.status === 404 || result.status === 405 || result.status === 501) unavailable = true;
        if (DROP_STATUSES.has(result.status)) queue.shift();
        break;
      }
    } finally {
      sending = false;
    }
  }

  function enqueue(payload) {
    if (unavailable) return;
    queue.push(payload);
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
    void flush();
  }

  function statusFor(kind) {
    if (kind === 'start') return 'started';
    if (kind === 'error') return 'failed';
    if (kind === 'cancel') return 'canceled';
    if (kind === 'abandoned' || kind === 'pagehide') return 'abandoned';
    return 'running';
  }

  function buildPayload(kind, data = {}) {
    const stage = data.stage || attempt.stage || 'unknown';
    attempt.stage = stage;
    if (data.engine !== undefined) attempt.engine = data.engine;
    if (data.mode) attempt.mode = data.mode;
    const payload = {
      id: attempt.id,
      seq: attempt.seq,
      kind,
      status: data.status || statusFor(kind),
      stage,
      mode: attempt.mode ?? 'page',
      engine: attempt.engine ?? null,
      at: nowIso(),
    };
    for (const key of ['protocol', 'corpusVersion', 'corpusHash', 'budgetSeconds', 'environment', 'progress', 'metrics', 'error', 'message', 'sessionId', 'source', 'phase']) {
      if (data[key] !== undefined) payload[key] = data[key];
    }
    return payload;
  }

  function event(kind, data = {}) {
    // After a handoff the next document owns the attempt's sequence numbers.
    if (!attempt || terminal || handingOff || frozen) return null;
    attempt.seq = Number(attempt.seq || 0) + 1;
    const payload = buildPayload(kind, data);
    persist();
    if (history.length < MAX_HISTORY) history.push(payload);
    // A terminal event must survive an immediate tab close. sendBeacon goes out now instead of
    // waiting behind the queue (and behind the page unload); the seq guard makes a duplicate safe.
    if (TERMINAL_KINDS.has(kind)) {
      void send(api, payload, { beacon: true });
    } else {
      enqueue(payload);
    }
    return payload;
  }

  return {
    enabled: true,
    /** Generates the attempt id before the lock is taken (the lock stores it for recovery). */
    createAttemptId: randomId,

    /**
     * A page load is its own diagnostics session (mode "page"), so errors before any run are
     * recorded too. Synchronous: the first model download must keep the click's activation.
     */
    startPage({ id, environment, page, protocol, corpusVersion, corpusHash } = {}) {
      if (attempt && !terminal) {
        attempt.mode = 'page';
      } else {
        attempt = {
          id: id ?? randomId(),
          seq: 0,
          stage: 'boot',
          status: 'started',
          mode: 'page',
          startedAt: nowIso(),
          engine: null,
        };
      }
      terminal = false;
      unavailable = false;
      queue = [];
      history = [];
      lastHeartbeatAt = performance.now();
      lastProgress = {};
      persist();
      event('start', {
        status: 'started',
        stage: 'boot',
        mode: 'page',
        environment,
        protocol,
        corpusVersion,
        corpusHash,
        message: typeof page === 'object' ? JSON.stringify(page).slice(0, 400) : undefined,
      });
      return attempt.id;
    },

    /**
     * The first benchmark run reuses the page session id: the attempt row already holds the device
     * and the errors seen while the page loaded.
     */
    beginRun({ budgetSeconds, protocol, corpusVersion, corpusHash, environment, stage = 'session', message } = {}) {
      handingOff = false;
      // A finished attempt is immutable on the server: a new run in the same page (for example
      // "Try Google again" after a failure) gets a new attempt.
      if (!attempt || terminal) {
        attempt = { id: randomId(), seq: 0, stage, status: 'started', mode: 'run', startedAt: nowIso(), engine: null };
        terminal = false;
        history = [];
        persist();
        event('start', { status: 'started', stage, mode: 'run', budgetSeconds, protocol, corpusVersion, corpusHash, environment, message });
        return attempt.id;
      }
      terminal = false;
      attempt.mode = 'run';
      attempt.status = 'running';
      persist();
      event('stage', {
        status: 'running',
        stage,
        mode: 'run',
        budgetSeconds,
        protocol,
        corpusVersion,
        corpusHash,
        message,
      });
      return attempt.id;
    },

    /**
     * The run continues in a fresh document (same tab, `location.replace`). The attempt stays open:
     * the handoff is persisted for the next page's `resume()`, queued events go out as beacons
     * (they must survive the navigation) and this page's pagehide no longer reports `abandoned`.
     */
    handoff({ runId, stage = 'google-handoff', message = 'continuing in a fresh document', progress } = {}) {
      if (!attempt || terminal) return null;
      const payload = event('stage', { stage, message, progress });
      attempt.handoff = { runId: runId ?? null, at: nowIso() };
      persist();
      // queue[0] may already be in flight as a plain fetch, which the navigation can cancel: every
      // queued event is re-sent as a beacon (the server ignores a repeated attempt id + seq).
      const pending = queue.splice(0, queue.length);
      for (const item of pending) void send(api, item, { beacon: true });
      if (payload && !pending.includes(payload)) void send(api, payload, { beacon: true });
      handingOff = true;
      return payload;
    },

    /**
     * Continues the attempt handed off by the previous document of the same run: same id, `seq`
     * strictly increasing. Returns the attempt id, or null when there is nothing to continue (the
     * caller then starts a new run attempt).
     */
    resume({ runId, attempt: carried = null, stage = 'google-resume', engine = 'google', message = 'continued in a fresh document' } = {}) {
      let stored = readStoredAttempt();
      const usable = (value) => Boolean(value && !TERMINAL.has(String(value.status)) && value.handoff
        && (!runId || !value.handoff.runId || value.handoff.runId === runId));
      if (usable(stored)) {
        // The run record (this tab's sessionStorage) can only raise the sequence, never lower it.
        if (carried?.id === stored.id) stored = { ...stored, seq: Math.max(Number(stored.seq) || 0, Number(carried.seq) || 0) };
      } else if (carried && typeof carried.id === 'string' && Number.isFinite(Number(carried.seq))) {
        // The stored copy is missing or is not this run's: the run record carries this tab's attempt.
        stored = { ...carried, mode: 'run', status: 'running', handoff: { runId: runId ?? null } };
      } else {
        return null;
      }
      attempt = { ...stored, mode: 'run', status: 'running' };
      delete attempt.handoff;
      terminal = false;
      handingOff = false;
      unavailable = false;
      queue = [];
      history = [];
      lastHeartbeatAt = performance.now();
      lastProgress = {};
      persist();
      event('stage', { stage, message, mode: 'run', engine });
      return attempt.id;
    },

    /**
     * `?crash=<stage>` test hook: a tab killed by the browser sends nothing more and clears
     * nothing, so the next load must find the attempt exactly as the dead page left it.
     */
    freeze() {
      frozen = true;
      queue = [];
    },

    /** The attempt left by a previous page of this tab, without reporting or clearing it. */
    peek() {
      const stored = readStoredAttempt();
      return stored ? { ...stored } : null;
    },

    /** A meaningful transition (download → create → decisions). Persisted before the request. */
    stage(stage, data = {}) {
      return event('stage', { ...data, stage });
    },

    /** Performance snapshot; stored in the attempt row even if the run never submits. */
    metric(name, metrics, data = {}) {
      return event('metric', { ...data, stage: data.stage || attempt?.stage || 'metric', message: name, metrics });
    },

    /** Progress is coalesced: at most one heartbeat every 15 s, with the latest counters. */
    progress(data = {}) {
      lastProgress = { ...lastProgress, ...(data.progress ?? {}) };
      if (!attempt || terminal) return null;
      const now = performance.now();
      if (now - lastHeartbeatAt < HEARTBEAT_INTERVAL_MS) return null;
      lastHeartbeatAt = now;
      return event('heartbeat', { ...data, stage: data.stage || attempt.stage, progress: lastProgress });
    },

    error(stage, error, data = {}) {
      if (frozen) return null;
      const payload = event('error', { ...data, stage, status: 'failed', error: describeError(error) });
      terminal = true;
      forget();
      return payload;
    },

    /** A non-fatal error: recorded, but the run keeps going and can still finish. */
    note(stage, error, data = {}) {
      if (!attempt || frozen) return null;
      if (terminal) {
        // A page error after the run finished: append it to the same attempt's event trail. The
        // server keeps a terminal attempt row immutable but always appends the event.
        attempt.seq = Number(attempt.seq || 0) + 1;
        const payload = buildPayload('error', { ...data, stage, status: 'running', error: describeError(error) });
        if (history.length < MAX_HISTORY) history.push(payload);
        void send(api, payload, { beacon: true });
        return payload;
      }
      return event('error', { ...data, stage, status: 'running', error: describeError(error) });
    },

    finish(status = 'finished', data = {}) {
      if (frozen) return null;
      const payload = event('finish', { ...data, status });
      terminal = true;
      forget();
      return payload;
    },

    cancel(data = {}) {
      if (frozen) return null;
      const payload = event('cancel', { ...data, status: 'canceled' });
      terminal = true;
      forget();
      return payload;
    },

    /**
     * Called from `visibilitychange`/`pagehide`. For a page session that never ran, the page is
     * finished, not abandoned; for a run, it is abandoned. `visibilitychange` is the reliable
     * end-of-session signal on mobile (beforeunload/pagehide are unreliable).
     */
    pagehide(reason = 'The page was closed or navigated away before the run finished', metrics = null) {
      if (!attempt || terminal || handingOff || frozen) return null;
      if (attempt.mode === 'page') {
        const payload = {
          id: attempt.id,
          seq: Number(attempt.seq || 0) + 1,
          kind: 'finish',
          status: 'finished',
          stage: 'page',
          mode: 'page',
          engine: attempt.engine ?? null,
          at: nowIso(),
          message: 'The page was closed before a benchmark run.',
          ...(metrics ? { metrics } : {}),
        };
        void send(api, payload, { beacon: true });
        terminal = true;
        forget();
        return payload;
      }
      attempt.seq = Number(attempt.seq || 0) + 1;
      const payload = {
        id: attempt.id,
        seq: attempt.seq,
        kind: 'pagehide',
        status: 'abandoned',
        stage: attempt.stage || 'unknown',
        mode: 'run',
        engine: attempt.engine ?? null,
        at: nowIso(),
        message: reason,
        progress: lastProgress,
        ...(metrics ? { metrics } : {}),
        error: { name: 'PageClosed', message: reason },
      };
      void send(api, payload, { beacon: true });
      terminal = true;
      forget();
      return payload;
    },

    /**
     * Reads an attempt left by a previous page. A run is reported as `abandoned` with the last stage
     * the page had persisted; a page session that never ran is closed as `finished`/`page`. That is
     * the only way to observe an OOM kill from the page side.
     */
    recover(extra = {}, { continueRunId = null, crash = null } = {}) {
      dropLegacyAttempt();
      const stored = readStoredAttempt();
      if (!stored) return null;
      // The run continues in this page: nothing was abandoned, `resume()` takes the attempt over.
      if (continueRunId && stored.handoff?.runId === continueRunId && !TERMINAL.has(String(stored.status))) {
        return { ...stored, interrupted: false, handoff: true };
      }
      forget();
      if (!TERMINAL.has(String(stored.status))) {
        const run = stored.mode === 'run';
        const stage = crash?.stage || stored.stage || 'unknown';
        const payload = {
          id: stored.id,
          seq: Number(stored.seq || 0) + 1,
          kind: run ? 'abandoned' : 'finish',
          status: run ? 'abandoned' : 'finished',
          stage: run ? stage : 'page',
          mode: run ? 'run' : 'page',
          engine: crash?.phase ?? stored.engine ?? null,
          at: nowIso(),
          message: run
            ? (crash?.message
              ? scrub(crash.message).slice(0, 500)
              : stored.handoff
                ? 'The run was handed off to a fresh page that never continued it.'
                : 'The previous page ended without finishing this run (tab closed, crash or OOM kill).')
            : 'The previous page was closed before a benchmark run.',
          recoveredAt: nowIso(),
          startedAt: stored.startedAt,
          progress: { lastStage: stage, ...(crash?.reason ? { reason: crash.reason } : {}), ...extra },
          error: run
            ? (crash?.name
              ? { name: String(crash.name).slice(0, 80), message: scrub(crash.message ?? '').slice(0, 500) }
              : { name: 'InterruptedRun', message: `The page stopped at stage "${stage}" before the run finished.` })
            : undefined,
        };
        void send(api, payload, { beacon: true });
        return { ...stored, stage, interrupted: run };
      }
      return { ...stored, interrupted: false };
    },

    getAttempt() {
      return attempt ? { ...attempt } : null;
    },

    /** The local trail of this page (the same events sent to the API), for a one-click download. */
    export() {
      return {
        attempt: attempt ? { ...attempt } : null,
        events: history.slice(),
        terminal,
      };
    },
  };
}
