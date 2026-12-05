/* Two-document run flow and crash recovery (2026-12-05).
 *
 * Why: SOM WebCore and Google's 678 MB kit used to run in one document. After SOM, the Google model
 * was grown into a Wasm heap in a tab that still held the first engine's freed-but-not-returned
 * memory, and a memory-tight tab (iPhone/iPad Safari) was killed at google-create. Safari reloaded
 * the page and the run — SOM's results included — was gone: "an error, then a restart".
 *
 * Contract:
 *   - each engine runs in its own document. SOM runs in the page the user started from; the run
 *     and SOM's result are persisted (sessionStorage; IndexedDB when the payload is too large for
 *     it) and the same tab is navigated with location.replace('?run=<id>&phase=google'), so Google
 *     starts in a fresh document with no SOM worker, GPU device or JS heap left;
 *   - a durable phase marker { runId, phase, status, stage, startedAt } is written to
 *     sessionStorage and localStorage before an engine allocates its model. A page load that finds a
 *     marker still "running" (and no live runner in another tab) knows the previous document died
 *     in the middle of that phase;
 *   - a killed phase is never restarted automatically. Only a "pending" marker — written by the SOM
 *     handoff or by the explicit "Try Google again" button — starts Google, and the new document
 *     flips it to "running" synchronously, before it awaits anything. A reload after a kill therefore
 *     always lands on the recovery view, never on a second attempt.
 *
 * DOM-free on purpose: the decision table and the storage fallbacks are unit-tested in
 * scripts/benchmark-run-flow.test.mjs.
 */

export const RUN_PARAM = 'run';
export const PHASE_PARAM = 'phase';
export const CRASH_TEST_PARAM = 'crash';
export const MARKER_KEY = 'som-webcore-benchmark-phase-v1';
export const RUN_KEY_PREFIX = 'som-webcore-benchmark-run-v1:';
export const IDB_NAME = 'som-webcore-benchmark';
export const IDB_STORE = 'runs';
export const IDB_FLAG_KEY = 'som-webcore-benchmark-idb-v1';
/** sessionStorage holds ~5 MB of UTF-16 per origin; larger records go to IndexedDB. */
export const MAX_INLINE_CHARS = 1_000_000;
export const RECORD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** A handoff is continued within seconds; a pending marker older than this is stale. */
export const PENDING_TTL_MS = 30 * 60 * 1000;
/** An interrupted phase is still worth explaining the next day, not the next week. */
export const RUNNING_TTL_MS = 24 * 60 * 60 * 1000;
const RUN_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const STAGE_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PHASES = new Set(['som', 'google']);

export function newRunId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isRunId(value) {
  return typeof value === 'string' && RUN_ID_RE.test(value);
}

/** `?run=<id>&phase=google` (and the `?crash=<stage>` test hook) from a page URL. */
export function parseRunUrl(href) {
  try {
    const url = new URL(href);
    const runId = url.searchParams.get(RUN_PARAM);
    const phase = url.searchParams.get(PHASE_PARAM);
    const crash = url.searchParams.get(CRASH_TEST_PARAM);
    return {
      runId: isRunId(runId) ? runId : null,
      phase: phase === 'google' ? 'google' : null,
      crashTest: crash && STAGE_RE.test(crash) ? crash : null,
    };
  } catch {
    return { runId: null, phase: null, crashTest: null };
  }
}

/**
 * The URL of a run phase, relative to the page: other parameters (`diag=off`, the `crash` test hook)
 * survive, the hash does not (it would reopen a disclosure in the new document).
 */
export function phaseUrl(href, { runId, phase = 'google', keepCrashTest = true } = {}) {
  const url = new URL(href);
  url.hash = '';
  url.searchParams.set(RUN_PARAM, runId);
  if (phase) url.searchParams.set(PHASE_PARAM, phase);
  else url.searchParams.delete(PHASE_PARAM);
  if (!keepCrashTest) url.searchParams.delete(CRASH_TEST_PARAM);
  return `${url.pathname}${url.search}`;
}

/**
 * The page URL without the run parameters (a fresh page), optionally keeping `run=<id>` (a reload
 * shows that run's results again). The crash test hook is dropped unless asked otherwise.
 */
export function cleanUrl(href, { keepRun = null, keepCrashTest = false } = {}) {
  const url = new URL(href);
  url.hash = '';
  url.searchParams.delete(RUN_PARAM);
  url.searchParams.delete(PHASE_PARAM);
  if (!keepCrashTest) url.searchParams.delete(CRASH_TEST_PARAM);
  if (keepRun) url.searchParams.set(RUN_PARAM, keepRun);
  return `${url.pathname}${url.search}`;
}

/** `sessionStorage`/`localStorage`, or null where reading the property itself throws (sandboxed). */
function safeStorage(name) {
  try { return globalThis[name] ?? null; } catch { return null; }
}

function safeGet(storage, key) {
  try { return storage?.getItem(key) ?? null; } catch { return null; }
}
function safeSet(storage, key, value) {
  try {
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
function safeRemove(storage, key) {
  try { storage?.removeItem(key); } catch { /* private mode */ }
}
function parseJson(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function validMarker(value) {
  return Boolean(value && typeof value === 'object' && isRunId(value.runId) && PHASES.has(value.phase)
    && (value.status === 'pending' || value.status === 'running'));
}

/** A run is never kept forever: a record older than the TTL is ignored and pruned. */
function fresh(value, now, ttlMs = RECORD_TTL_MS) {
  const at = Date.parse(value?.updatedAt ?? value?.startedAt ?? '');
  return Number.isFinite(at) ? now - at < ttlMs : true;
}

function markerFresh(marker, now) {
  return fresh(marker, now, marker.status === 'pending' ? PENDING_TTL_MS : RUNNING_TTL_MS);
}

/** IndexedDB adapter (browser only). `null` when IndexedDB is unavailable. */
export function browserIdb(indexedDBImpl = safeStorage('indexedDB')) {
  if (!indexedDBImpl?.open) return null;
  let opening = null;
  const open = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDBImpl.open(IDB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
        request.onblocked = () => reject(new Error('IndexedDB open blocked'));
      }).catch((error) => {
        opening = null;
        throw error;
      });
    }
    return opening;
  };
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const store = tx.objectStore(IDB_STORE);
      let result;
      const request = fn(store);
      if (request) request.onsuccess = () => { result = request.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  };
  return {
    put: (record) => run('readwrite', (store) => store.put(record)),
    get: (id) => run('readonly', (store) => store.get(id)),
    delete: (id) => run('readwrite', (store) => store.delete(id)),
    keys: () => run('readonly', (store) => store.getAllKeys()),
  };
}

/**
 * The run store: the phase marker (sync, tiny, duplicated in sessionStorage and localStorage) and
 * the run record (sessionStorage when it fits, IndexedDB otherwise, with a stub left in
 * sessionStorage that says where the record went).
 */
export function createRunStore({
  session = safeStorage('sessionStorage'),
  local = safeStorage('localStorage'),
  idb = browserIdb(),
  maxInlineChars = MAX_INLINE_CHARS,
  now = () => Date.now(),
} = {}) {
  const recordKey = (runId) => `${RUN_KEY_PREFIX}${runId}`;
  // IndexedDB is opened only when a record ever needed it: most runs fit in sessionStorage, and a
  // page must not create a database on every visitor's browser for nothing.
  const idbUsed = () => safeGet(local, IDB_FLAG_KEY) === '1';

  /** The marker of this tab (sessionStorage) first, then one left by any tab (localStorage). */
  function readMarker() {
    let found = { marker: null, source: null };
    for (const [storage, source] of [[session, 'session'], [local, 'local']]) {
      const value = parseJson(safeGet(storage, MARKER_KEY));
      if (!value) continue;
      if (!validMarker(value) || !markerFresh(value, now())) {
        safeRemove(storage, MARKER_KEY); // expired or malformed: never acted on, never kept
        continue;
      }
      if (!found.marker) found = { marker: value, source };
    }
    return found;
  }

  /**
   * Synchronous and durable before the next line runs; true when at least one copy was written, or,
   * with `requireSession`, when this tab's copy was. A copy that could not be written is removed
   * (removing needs no quota): `readMarker` prefers the sessionStorage copy, and an older "pending"
   * one left there by a failed write would start Google again on every load of this tab.
   */
  function writeMarker(marker, { requireSession = false } = {}) {
    const value = JSON.stringify({ v: 1, ...marker, updatedAt: new Date(now()).toISOString() });
    // The shared copy may be another tab's marker: only this run's is ever removed.
    const removeLocalCopy = () => {
      if (parseJson(safeGet(local, MARKER_KEY))?.runId === marker?.runId) safeRemove(local, MARKER_KEY);
    };
    const inSession = safeSet(session, MARKER_KEY, value);
    if (!inSession) safeRemove(session, MARKER_KEY);
    if (requireSession && !inSession) {
      // Only this tab's copy can start or continue a phase: without it, no copy of it is left.
      removeLocalCopy();
      return false;
    }
    const inLocal = safeSet(local, MARKER_KEY, value);
    if (!inLocal) removeLocalCopy();
    return inSession || inLocal;
  }

  /** Updates the marker of `runId` only; another run's marker is never touched. */
  function patchMarker(runId, patch) {
    const current = readMarker().marker;
    if (!current || current.runId !== runId) return false;
    return writeMarker({ ...current, ...patch });
  }

  function clearMarker(runId) {
    for (const storage of [session, local]) {
      const value = parseJson(safeGet(storage, MARKER_KEY));
      if (!value || !runId || value.runId === runId) safeRemove(storage, MARKER_KEY);
    }
  }

  /**
   * Writes the record. The sessionStorage write happens synchronously, before the returned promise
   * settles, so `void save(...)` is already durable when the next statement runs.
   */
  async function save(record) {
    if (!record || !isRunId(record.id)) return { storedIn: 'none', chars: 0 };
    const value = { v: 1, ...record, updatedAt: new Date(now()).toISOString() };
    const json = JSON.stringify(value);
    const previous = parseJson(safeGet(session, recordKey(record.id)));
    if (json.length <= maxInlineChars && safeSet(session, recordKey(record.id), json)) {
      // A previous large copy of the same run must not shadow the new one.
      if (previous?.storedIn === 'idb' && idb) { try { await idb.delete(record.id); } catch { /* ignore */ } }
      return { storedIn: 'session', chars: json.length };
    }
    if (idb) {
      try {
        await idb.put(value);
        safeSet(local, IDB_FLAG_KEY, '1');
        safeSet(session, recordKey(record.id), JSON.stringify({ v: 1, id: record.id, storedIn: 'idb', updatedAt: value.updatedAt }));
        return { storedIn: 'idb', chars: json.length };
      } catch { /* fall through */ }
    }
    return { storedIn: 'none', chars: json.length };
  }

  async function load(runId) {
    if (!isRunId(runId)) return null;
    const inline = parseJson(safeGet(session, recordKey(runId)));
    if (inline && inline.storedIn !== 'idb' && inline.id === runId) return fresh(inline, now()) ? inline : null;
    if (idb && (inline?.storedIn === 'idb' || idbUsed())) {
      try {
        const stored = await idb.get(runId);
        if (stored && stored.id === runId && fresh(stored, now())) return stored;
      } catch { /* unavailable */ }
    }
    return null;
  }

  async function remove(runId) {
    const inline = parseJson(safeGet(session, recordKey(runId)));
    safeRemove(session, recordKey(runId));
    if (idb && (inline?.storedIn === 'idb' || idbUsed())) { try { await idb.delete(runId); } catch { /* ignore */ } }
  }

  /** Keeps this tab's sessionStorage to the current run: older run records are removed. */
  function pruneSession(keepId = null) {
    const stale = [];
    try {
      for (let index = 0; index < (session?.length ?? 0); index += 1) {
        const key = session.key(index);
        if (key?.startsWith(RUN_KEY_PREFIX) && key !== recordKey(keepId)) stale.push(key);
      }
    } catch { /* unavailable */ }
    for (const key of stale) safeRemove(session, key);
    return stale.length;
  }

  /** Best effort: IndexedDB records outlive the tab, so old ones are deleted on page load. */
  async function prune() {
    if (!idb?.keys || !idbUsed()) return 0;
    let removed = 0;
    try {
      const keys = await idb.keys();
      for (const id of keys) {
        const record = await idb.get(id).catch(() => null);
        if (!record || !fresh(record, now())) {
          await idb.delete(id).catch(() => {});
          removed += 1;
        }
      }
      if (removed === keys.length) safeRemove(local, IDB_FLAG_KEY);
    } catch { /* ignore */ }
    return removed;
  }

  return { readMarker, writeMarker, patchMarker, clearMarker, save, load, remove, pruneSession, prune };
}

const ENGINE_LABEL = { som: 'SOM WebCore', google: 'Google' };
const MODEL_SIZE = { som: '644 MB', google: '678 MB' };

/**
 * Why the previous document stopped in the middle of a phase. A page that is reloaded or closed
 * fires `pagehide` (recorded as `closedAt`); a tab killed for memory or discarded fires nothing.
 */
export function describeInterruption(marker) {
  const phase = PHASES.has(marker?.phase) ? marker.phase : 'google';
  const stage = typeof marker?.stage === 'string' && STAGE_RE.test(marker.stage) ? marker.stage : `${phase}-boot`;
  const running = /decisions$/.test(stage);
  const engine = ENGINE_LABEL[phase];
  const what = phase === 'google'
    ? (running ? "while Google's 678 MB model was running" : "while loading Google's 678 MB model")
    : (running ? `while ${engine}'s ${MODEL_SIZE.som} model was running` : `while loading ${engine}'s ${MODEL_SIZE.som} model`);
  const simulated = marker?.simulated ? ` This was simulated with ?${CRASH_TEST_PARAM}=${marker.simulated}.` : '';
  if (marker?.closedAt) {
    return {
      reason: 'closed',
      name: 'PageClosed',
      phase,
      stage,
      title: `${engine} was interrupted`,
      message: `The page was reloaded or closed ${what} (stage ${stage}), so ${engine} did not finish.${simulated}`,
    };
  }
  if (marker?.hiddenAt) {
    return {
      reason: 'background',
      name: 'TabDiscarded',
      phase,
      stage,
      title: `The browser closed the tab in the background`,
      message: `The browser closed the tab in the background ${what} (stage ${stage}). Keep the tab visible while a model loads.${simulated}`,
    };
  }
  return {
    reason: 'killed',
    name: 'TabKilled',
    phase,
    stage,
    title: `The browser closed the tab`,
    message: `The browser closed the tab ${what} (out of memory on this device).${simulated}`,
  };
}

/**
 * What a page load must do, from the URL, the marker found at boot and the cross-tab lock probe.
 *   - `continue-google`: a pending handoff of this tab (sessionStorage) for this exact URL, or the
 *     same marker already claimed by this document's inline boot script (`claimedRunId`);
 *   - `recover`: a running marker and no live runner — the previous document died mid-phase. It is
 *     explained, never restarted;
 *   - `busy`: a live tab still runs that phase; `show-run`: a reload of `?run=<id>` (or this tab's
 *     handoff that never reached the Google page); `fresh`: anything else.
 */
export function decideStartup({ url, marker = null, source = null, liveRunner = false, claimedRunId = null } = {}) {
  const parsed = url ?? { runId: null, phase: null };
  if (validMarker(marker)) {
    const continues = source === 'session' && marker.phase === 'google' && parsed.phase === 'google' && parsed.runId === marker.runId;
    if (marker.status === 'pending') {
      if (continues) return { action: 'continue-google', runId: marker.runId };
      // This tab handed the run off but never reached the Google page: show what was saved.
      if (source === 'session') return { action: 'show-run', runId: marker.runId, stalePending: marker.runId };
      // Another tab's handoff (in flight or stale) is not this page's business.
      return parsed.runId ? { action: 'show-run', runId: parsed.runId } : { action: 'fresh' };
    }
    if (continues && claimedRunId === marker.runId) return { action: 'continue-google', runId: marker.runId, claimed: true };
    if (liveRunner) return { action: 'busy', runId: marker.runId };
    return {
      action: 'recover',
      runId: marker.runId,
      phase: marker.phase,
      sameTab: source === 'session',
      interruption: describeInterruption(marker),
    };
  }
  if (parsed.runId) return { action: 'show-run', runId: parsed.runId };
  return { action: 'fresh' };
}
