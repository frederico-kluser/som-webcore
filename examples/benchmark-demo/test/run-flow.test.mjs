// Unit invariants of the two-document run flow (examples/benchmark-demo/run-flow.js): the URL
// contract, the run store (sessionStorage with an IndexedDB fallback), the phase marker that
// survives a killed tab, and the startup decision table that never restarts Google on its own.
// No DOM, no browser: storages and IndexedDB are in-memory fakes.
// Ported from the website repo, scripts/benchmark-run-flow.test.mjs at 54a1e85 (the same suite
// guards the deployed copy of this page); only the import path differs.
import assert from 'node:assert/strict';
import test from 'node:test';

const flow = await import(new URL('../run-flow.js', import.meta.url).href);

const PAGE = 'https://example.test/som-webcore-benchmark/';
const RUN = '0b7f4c2e-9d1a-4c3e-8f0a-2b6d5e4c1a90';

/** A Web Storage double; `quota` (characters) makes setItem throw like a full storage. */
function memoryStorage({ quota = Infinity } = {}) {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      const size = [...map.entries()].reduce((sum, [k, v]) => (k === key ? sum : sum + v.length), 0) + String(value).length;
      if (size > quota) throw new DOMException('quota', 'QuotaExceededError');
      map.set(key, String(value));
    },
    removeItem: (key) => { map.delete(key); },
    dump: () => Object.fromEntries(map),
  };
}

function memoryIdb() {
  const map = new Map();
  const calls = [];
  return {
    calls,
    map,
    put: async (record) => { calls.push('put'); map.set(record.id, structuredClone(record)); },
    get: async (id) => { calls.push('get'); return map.has(id) ? structuredClone(map.get(id)) : undefined; },
    delete: async (id) => { calls.push('delete'); map.delete(id); },
    keys: async () => { calls.push('keys'); return [...map.keys()]; },
  };
}

function store(options = {}) {
  const session = options.session ?? memoryStorage();
  const local = options.local ?? memoryStorage();
  const idb = options.idb === undefined ? memoryIdb() : options.idb;
  let clock = options.now ?? Date.parse('2026-12-05T12:00:00Z');
  const runStore = flow.createRunStore({ session, local, idb, maxInlineChars: options.maxInlineChars, now: () => clock });
  return { runStore, session, local, idb, tick: (ms) => { clock += ms; } };
}

test('the run URL carries the run id, the phase and the crash test hook', () => {
  assert.deepEqual(flow.parseRunUrl(`${PAGE}?run=${RUN}&phase=google`), { runId: RUN, phase: 'google', crashTest: null });
  assert.deepEqual(flow.parseRunUrl(`${PAGE}?run=${RUN}&crash=google-create`), { runId: RUN, phase: null, crashTest: 'google-create' });
  assert.deepEqual(flow.parseRunUrl(`${PAGE}?run=x&phase=som&crash=Bad Stage`), { runId: null, phase: null, crashTest: null });
  assert.deepEqual(flow.parseRunUrl('not a url'), { runId: null, phase: null, crashTest: null });
});

test('the Google page URL keeps diag=off and the crash hook, and drops the hash', () => {
  const url = flow.phaseUrl(`${PAGE}?diag=off&crash=google-create#privacy`, { runId: RUN });
  assert.equal(url, `/som-webcore-benchmark/?diag=off&crash=google-create&run=${RUN}&phase=google`);
  const retry = flow.phaseUrl(`${PAGE}?run=${RUN}&crash=google-create`, { runId: RUN, keepCrashTest: false });
  assert.equal(retry, `/som-webcore-benchmark/?run=${RUN}&phase=google`);
});

test('a clean URL drops the run, the phase and (by default) the crash hook', () => {
  assert.equal(flow.cleanUrl(`${PAGE}?diag=off&run=${RUN}&phase=google&crash=google-create#x`), '/som-webcore-benchmark/?diag=off');
  assert.equal(flow.cleanUrl(`${PAGE}?run=${RUN}&phase=google`, { keepRun: RUN }), `/som-webcore-benchmark/?run=${RUN}`);
  assert.equal(flow.cleanUrl(`${PAGE}?run=${RUN}&crash=google-create`, { keepCrashTest: true }), '/som-webcore-benchmark/?crash=google-create');
});

test('the marker is written to sessionStorage and localStorage, and this tab’s copy wins', () => {
  const { runStore, session, local } = store();
  assert.equal(runStore.writeMarker({ runId: RUN, phase: 'som', status: 'running', stage: 'session' }), true);
  assert.ok(session.getItem(flow.MARKER_KEY));
  assert.ok(local.getItem(flow.MARKER_KEY));
  assert.equal(runStore.readMarker().source, 'session');
  session.removeItem(flow.MARKER_KEY);
  assert.equal(runStore.readMarker().source, 'local');
  assert.equal(runStore.readMarker().marker.runId, RUN);
});

/** A storage whose writes start failing (a full sessionStorage) when `full` is set. */
function fillableStorage() {
  const inner = memoryStorage();
  let full = false;
  return {
    ...inner,
    get length() { return inner.length; },
    setItem: (key, value) => {
      if (full) throw new DOMException('quota', 'QuotaExceededError');
      inner.setItem(key, value);
    },
    fill: () => { full = true; },
  };
}

test('a failed sessionStorage write leaves no older copy of the marker behind', () => {
  const session = fillableStorage();
  const { runStore, local } = store({ session });
  runStore.writeMarker({ runId: RUN, phase: 'google', status: 'pending', stage: 'google-handoff' });
  session.fill();
  // The claim (pending → running) cannot be written to this tab's copy.
  const claimed = runStore.writeMarker({ runId: RUN, phase: 'google', status: 'running', stage: 'google-boot' }, { requireSession: true });
  assert.equal(claimed, false, 'a claim needs this tab’s copy');
  assert.equal(session.getItem(flow.MARKER_KEY), null, 'the pending copy is gone: it cannot start Google again');
  assert.equal(local.getItem(flow.MARKER_KEY), null, 'and the shared copy of the same run too');
  const boot = runStore.readMarker();
  const decision = flow.decideStartup({ url: flow.parseRunUrl(`${PAGE}?run=${RUN}&phase=google`), marker: boot.marker, source: boot.source });
  assert.notEqual(decision.action, 'continue-google', 'three loads in a row would otherwise continue Google three times');
});

test('a failed write keeps another tab’s shared marker and reports a stage update written to one copy', () => {
  const session = fillableStorage();
  const { runStore, local } = store({ session });
  const other = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
  local.setItem(flow.MARKER_KEY, JSON.stringify({ v: 1, runId: other, phase: 'google', status: 'running', stage: 'google-create', updatedAt: '2026-12-05T11:59:00Z' }));
  session.fill();
  assert.equal(runStore.writeMarker({ runId: RUN, phase: 'google', status: 'pending', stage: 'google-handoff' }, { requireSession: true }), false);
  assert.equal(JSON.parse(local.getItem(flow.MARKER_KEY)).runId, other, 'another run’s marker is never removed');
  // Without requireSession a stage update is best effort: the shared copy is enough.
  assert.equal(runStore.writeMarker({ runId: RUN, phase: 'som', status: 'running', stage: 'som-decisions' }), true);
  assert.equal(runStore.readMarker().source, 'local');
});

test('a marker is patched only for its own run and cleared when the phase ends', () => {
  const { runStore } = store();
  runStore.writeMarker({ runId: RUN, phase: 'google', status: 'running', stage: 'google-boot' });
  assert.equal(runStore.patchMarker('another-run-id', { stage: 'google-create' }), false);
  assert.equal(runStore.patchMarker(RUN, { stage: 'google-create' }), true);
  assert.equal(runStore.readMarker().marker.stage, 'google-create');
  runStore.clearMarker(RUN);
  assert.equal(runStore.readMarker().marker, null);
});

test('expired and malformed markers are ignored and removed', () => {
  const { runStore, local, tick } = store();
  runStore.writeMarker({ runId: RUN, phase: 'google', status: 'pending', stage: 'google-handoff' });
  tick(flow.PENDING_TTL_MS + 1000);
  assert.equal(runStore.readMarker().marker, null, 'a stale pending handoff is never continued');
  assert.equal(local.getItem(flow.MARKER_KEY), null);
  local.setItem(flow.MARKER_KEY, '{"runId":"short","phase":"x","status":"running"}');
  assert.equal(runStore.readMarker().marker, null);
  assert.equal(local.getItem(flow.MARKER_KEY), null);
});

test('a small record stays in sessionStorage and never opens IndexedDB', async () => {
  const { runStore, idb } = store();
  const saved = await runStore.save({ id: RUN, phase: 'google-pending', som: { samples: [1, 2, 3] } });
  assert.equal(saved.storedIn, 'session');
  const loaded = await runStore.load(RUN);
  assert.equal(loaded.phase, 'google-pending');
  assert.deepEqual(loaded.som.samples, [1, 2, 3]);
  assert.deepEqual(idb.calls, [], 'IndexedDB must not be touched for a record that fits');
});

test('a record too large for sessionStorage goes to IndexedDB with a stub', async () => {
  const { runStore, session, local, idb } = store({ maxInlineChars: 200 });
  const big = { id: RUN, phase: 'google-pending', som: { samples: Array.from({ length: 100 }, (_, i) => ({ id: i, ms: i })) } };
  const saved = await runStore.save(big);
  assert.equal(saved.storedIn, 'idb');
  assert.equal(JSON.parse(session.getItem(`${flow.RUN_KEY_PREFIX}${RUN}`)).storedIn, 'idb');
  assert.equal(local.getItem(flow.IDB_FLAG_KEY), '1');
  const loaded = await runStore.load(RUN);
  assert.equal(loaded.som.samples.length, 100);
  // Back under the limit: the inline copy replaces the IndexedDB one.
  const small = await runStore.save({ id: RUN, phase: 'done' });
  assert.equal(small.storedIn, 'session');
  assert.equal(idb.map.has(RUN), false);
});

test('a full sessionStorage falls back to IndexedDB, and no storage at all is reported', async () => {
  const full = store({ session: memoryStorage({ quota: 10 }) });
  assert.equal((await full.runStore.save({ id: RUN, phase: 'google-pending' })).storedIn, 'idb');
  assert.equal((await full.runStore.load(RUN)).phase, 'google-pending');
  const none = store({ session: memoryStorage({ quota: 10 }), idb: null });
  assert.equal((await none.runStore.save({ id: RUN, phase: 'google-pending' })).storedIn, 'none');
  assert.equal(await none.runStore.load(RUN), null);
});

test('old IndexedDB records are pruned and the tab keeps only its current run', async () => {
  const { runStore, idb, session, tick } = store({ maxInlineChars: 10 });
  await runStore.save({ id: RUN, phase: 'done' });
  tick(flow.RECORD_TTL_MS + 1);
  assert.equal(await runStore.load(RUN), null, 'an expired record is never shown');
  assert.equal(await runStore.prune(), 1);
  assert.equal(idb.map.size, 0);
  session.setItem(`${flow.RUN_KEY_PREFIX}old-run-0001`, '{}');
  session.setItem(`${flow.RUN_KEY_PREFIX}${RUN}`, '{}');
  assert.equal(runStore.pruneSession(RUN), 1);
  assert.ok(session.getItem(`${flow.RUN_KEY_PREFIX}${RUN}`));
});

test('a killed tab is told apart from a closed or backgrounded one', () => {
  const killed = flow.describeInterruption({ runId: RUN, phase: 'google', status: 'running', stage: 'google-create' });
  assert.equal(killed.reason, 'killed');
  assert.equal(killed.name, 'TabKilled');
  assert.equal(killed.message, "The browser closed the tab while loading Google's 678 MB model (out of memory on this device).");
  const running = flow.describeInterruption({ runId: RUN, phase: 'google', status: 'running', stage: 'google-decisions' });
  assert.match(running.message, /while Google's 678 MB model was running/);
  const closed = flow.describeInterruption({ runId: RUN, phase: 'google', status: 'running', stage: 'google-download', closedAt: '2026-12-05T12:00:00Z' });
  assert.equal(closed.reason, 'closed');
  assert.equal(closed.name, 'PageClosed');
  const background = flow.describeInterruption({ runId: RUN, phase: 'google', status: 'running', stage: 'google-create', hiddenAt: '2026-12-05T12:00:00Z' });
  assert.equal(background.reason, 'background');
  const som = flow.describeInterruption({ runId: RUN, phase: 'som', status: 'running', stage: 'som-download' });
  assert.match(som.message, /SOM WebCore's 644 MB model/);
  const simulated = flow.describeInterruption({ runId: RUN, phase: 'google', status: 'running', stage: 'google-create', simulated: 'google-create' });
  assert.match(simulated.message, /simulated with \?crash=google-create/);
});

test('only a pending handoff of this tab, at its URL, continues Google', () => {
  const url = flow.parseRunUrl(`${PAGE}?run=${RUN}&phase=google`);
  const pending = { runId: RUN, phase: 'google', status: 'pending', stage: 'google-handoff' };
  assert.deepEqual(flow.decideStartup({ url, marker: pending, source: 'session' }), { action: 'continue-google', runId: RUN });
  // Another tab's pending handoff (localStorage only) is never continued here.
  assert.equal(flow.decideStartup({ url, marker: pending, source: 'local' }).action, 'show-run');
  assert.equal(flow.decideStartup({ url: flow.parseRunUrl(PAGE), marker: pending, source: 'local' }).action, 'fresh');
  // This tab handed off but never reached the Google page: its saved results are shown.
  assert.deepEqual(flow.decideStartup({ url: flow.parseRunUrl(PAGE), marker: pending, source: 'session' }), { action: 'show-run', runId: RUN, stalePending: RUN });
});

test('a running marker is recovered, never restarted — even at the Google URL', () => {
  const url = flow.parseRunUrl(`${PAGE}?run=${RUN}&phase=google`);
  const running = { runId: RUN, phase: 'google', status: 'running', stage: 'google-create' };
  const decision = flow.decideStartup({ url, marker: running, source: 'session' });
  assert.equal(decision.action, 'recover');
  assert.equal(decision.phase, 'google');
  assert.equal(decision.sameTab, true);
  assert.equal(decision.interruption.reason, 'killed');
  // The same marker claimed by this document's inline boot script continues (one claim per handoff).
  assert.equal(flow.decideStartup({ url, marker: running, source: 'session', claimedRunId: RUN }).action, 'continue-google');
  assert.equal(flow.decideStartup({ url, marker: running, source: 'local', claimedRunId: RUN }).action, 'recover');
  // A live runner in another tab owns it: this page leaves it alone.
  assert.deepEqual(flow.decideStartup({ url, marker: running, source: 'local', liveRunner: true }), { action: 'busy', runId: RUN });
});

test('a reload loop cannot restart Google: claim, kill, reload ends in recovery', () => {
  const { runStore } = store();
  const url = flow.parseRunUrl(`${PAGE}?run=${RUN}&phase=google`);
  runStore.writeMarker({ runId: RUN, phase: 'google', status: 'pending', stage: 'google-handoff' });
  // First load of the Google page: continue and claim (pending → running) before anything else.
  let boot = runStore.readMarker();
  assert.equal(flow.decideStartup({ url, ...boot }).action, 'continue-google');
  runStore.writeMarker({ ...boot.marker, status: 'running', stage: 'google-boot' });
  runStore.patchMarker(RUN, { stage: 'google-create' });
  // The browser kills the tab and reloads the same URL: no pagehide, the marker is still running.
  boot = runStore.readMarker();
  const decision = flow.decideStartup({ url, ...boot });
  assert.equal(decision.action, 'recover');
  assert.equal(decision.interruption.stage, 'google-create');
});

test('no marker: a run URL shows the saved run, anything else is a fresh page', () => {
  assert.deepEqual(flow.decideStartup({ url: flow.parseRunUrl(`${PAGE}?run=${RUN}`) }), { action: 'show-run', runId: RUN });
  assert.deepEqual(flow.decideStartup({ url: flow.parseRunUrl(PAGE) }), { action: 'fresh' });
});
