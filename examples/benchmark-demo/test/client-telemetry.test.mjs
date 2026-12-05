// Unit invariants of the page-side diagnostics stream across the two documents of one run
// (examples/benchmark-demo/telemetry.js): the hand-off keeps the attempt open, the Google page
// continues the same attempt with a higher seq, and a tab killed while Google loads is reported by
// the next load as `abandoned` with the crash reason — once. The attempt lives in the tab's
// sessionStorage, never in a slot another tab can overwrite. No browser: the storages and fetch are
// in-memory doubles, and every request is recorded instead of sent.
// Ported from the website repo, scripts/benchmark-client-telemetry.test.mjs at 54a1e85 (the same suite
// guards the deployed copy of this page); only the import path differs.
import assert from 'node:assert/strict';
import test from 'node:test';

const RUN = '0b7f4c2e-9d1a-4c3e-8f0a-2b6d5e4c1a90';
const ATTEMPT_KEY = 'som-webcore-benchmark-attempt-v1';

/** A Web Storage double over a Map. */
function storageOver(map) {
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}
// `storage` is the current tab's sessionStorage; `shared` is localStorage (all tabs).
let storage = new Map();
const shared = new Map();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => storageOver(storage) });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storageOver(shared) });
let sent = [];
globalThis.fetch = async (_url, options) => {
  sent.push(JSON.parse(options.body));
  return { ok: true, status: 204 };
};

const { createTelemetry } = await import(new URL('../telemetry.js', import.meta.url).href);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function reset() {
  storage = new Map();
  shared.clear();
  sent = [];
}

/** The SOM page of a run: page session → run → SOM stage → hand-off to the Google page. */
async function somPage() {
  const page = createTelemetry({ api: '/api/benchmark/attempt' });
  const id = page.startPage({ page: { path: '/' } });
  page.beginRun({ budgetSeconds: 60 });
  page.stage('som-decisions');
  const handoff = page.handoff({ runId: RUN });
  await settle();
  return { page, id, handoff };
}

test('the hand-off keeps the attempt open and silences the SOM page', async () => {
  reset();
  const { page, id, handoff } = await somPage();
  assert.equal(handoff.stage, 'google-handoff');
  assert.equal(JSON.parse(storage.get(ATTEMPT_KEY)).handoff.runId, RUN, 'the hand-off is persisted for the next page');
  assert.equal(page.stage('late-stage'), null, 'the next page owns the sequence after a hand-off');
  assert.equal(page.pagehide(), null, 'a hand-off is not an abandoned run');
  await settle();
  assert.ok(sent.every((event) => event.id === id && event.status !== 'abandoned'));
});

test('the Google page continues the same attempt with a higher seq', async () => {
  reset();
  const { id, handoff } = await somPage();
  const google = createTelemetry({ api: '/api/benchmark/attempt' });
  const recovered = google.recover({}, { continueRunId: RUN });
  assert.equal(recovered.handoff, true);
  assert.equal(recovered.interrupted, false);
  assert.ok(storage.has(ATTEMPT_KEY), 'a continued attempt is not cleared by recover()');
  assert.equal(google.resume({ runId: RUN }), id, 'same attempt id across the two pages');
  await settle();
  const resume = sent.at(-1);
  assert.equal(resume.stage, 'google-resume');
  assert.equal(resume.engine, 'google');
  assert.ok(resume.seq > handoff.seq, 'seq keeps increasing across the documents');
  google.stage('google-create');
  const finish = google.finish('finished', { stage: 'google-decisions' });
  assert.equal(finish.id, id);
  assert.equal(finish.status, 'finished');
  assert.equal(storage.has(ATTEMPT_KEY), false, 'a finished attempt is forgotten');
});

test('a tab killed while Google loads is reported once, with the crash reason', async () => {
  reset();
  const { id } = await somPage();
  const google = createTelemetry({ api: '/api/benchmark/attempt' });
  google.resume({ runId: RUN });
  const create = google.stage('google-create');
  await settle();
  // The tab dies here: no pagehide. The browser reloads the page, which recovers the run.
  const next = createTelemetry({ api: '/api/benchmark/attempt' });
  const crash = {
    name: 'TabKilled',
    message: "The browser closed the tab while loading Google's 678 MB model (out of memory on this device).",
    stage: 'google-create',
    phase: 'google',
    reason: 'killed',
  };
  sent = [];
  next.recover({ page: '/' }, { crash });
  await settle();
  assert.equal(sent.length, 1);
  const [report] = sent;
  assert.equal(report.id, id);
  assert.equal(report.kind, 'abandoned');
  assert.equal(report.status, 'abandoned');
  assert.equal(report.stage, 'google-create');
  assert.equal(report.engine, 'google');
  assert.equal(report.error.name, 'TabKilled');
  assert.match(report.message, /out of memory on this device/);
  assert.equal(report.progress.reason, 'killed');
  assert.ok(report.seq > create.seq);
  assert.equal(storage.has(ATTEMPT_KEY), false);
  sent = [];
  assert.equal(createTelemetry({ api: '/api/benchmark/attempt' }).recover({}, { crash }), null, 'reported only once');
  assert.equal(sent.length, 0);
});

test('a hand-off that no page continued is reported as such', async () => {
  reset();
  const { id } = await somPage();
  sent = [];
  createTelemetry({ api: '/api/benchmark/attempt' }).recover({});
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, id);
  assert.equal(sent[0].status, 'abandoned');
  assert.match(sent[0].message, /handed off to a fresh page that never continued it/);
});

test('the run record carries the attempt when the stored copy is not this run’s', async () => {
  reset();
  const { id, handoff } = await somPage();
  const carried = JSON.parse(storage.get(ATTEMPT_KEY));
  storage.set(ATTEMPT_KEY, JSON.stringify({ id: 'other-tab-attempt-0001', seq: 3, status: 'running', mode: 'page' }));
  const google = createTelemetry({ api: '/api/benchmark/attempt' });
  assert.equal(google.resume({ runId: RUN, attempt: carried }), id);
  await settle();
  assert.ok(sent.at(-1).seq > handoff.seq);
  assert.equal(createTelemetry().resume({ runId: RUN }), null, 'nothing to continue without a hand-off');
});

test('a retry after a finished attempt starts a new attempt', async () => {
  reset();
  const page = createTelemetry({ api: '/api/benchmark/attempt' });
  const first = page.startPage({});
  page.beginRun({ budgetSeconds: 60 });
  page.finish('finished');
  const retry = page.beginRun({ budgetSeconds: 60, stage: 'google-retry' });
  assert.notEqual(retry, first, 'the server keeps a finished attempt immutable');
  await settle();
  const start = sent.find((event) => event.id === retry);
  assert.equal(start.kind, 'start');
  assert.equal(start.stage, 'google-retry');
});

test('the ?crash= hook freezes the stream like a dead tab: nothing sent, nothing cleared', async () => {
  reset();
  const { id } = await somPage();
  const google = createTelemetry({ api: '/api/benchmark/attempt' });
  google.resume({ runId: RUN });
  google.stage('google-create');
  await settle();
  sent = [];
  google.freeze();
  assert.equal(google.stage('google-decisions'), null);
  assert.equal(google.finish('finished'), null, 'a frozen page cannot finish the attempt');
  assert.equal(google.pagehide(), null);
  await settle();
  assert.equal(sent.length, 0);
  assert.equal(JSON.parse(storage.get(ATTEMPT_KEY)).stage, 'google-create', 'the attempt is left as the dead page had it');
  createTelemetry({ api: '/api/benchmark/attempt' }).recover({}, { crash: { name: 'TabKilled', message: 'simulated', stage: 'google-create', phase: 'google', reason: 'killed' } });
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, id);
  assert.equal(sent[0].status, 'abandoned');
});

test('each tab keeps its own attempt: an idle second tab cannot hide the run tab’s kill', async () => {
  reset();
  const { id } = await somPage();
  const runTab = storage;
  const google = createTelemetry({ api: '/api/benchmark/attempt' });
  google.resume({ runId: RUN });
  google.stage('google-create');
  // A second tab opens the page (its own sessionStorage) and starts its page session.
  storage = new Map();
  const idle = createTelemetry({ api: '/api/benchmark/attempt' });
  const idleId = idle.startPage({ page: { path: '/' } });
  await settle();
  assert.notEqual(idleId, id);
  // The run tab is killed and reloaded: its own copy still names the run's attempt.
  storage = runTab;
  sent = [];
  createTelemetry({ api: '/api/benchmark/attempt' }).recover({}, {
    crash: { name: 'TabKilled', message: 'killed', stage: 'google-create', phase: 'google', reason: 'killed' },
  });
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, id, 'the kill is reported for the run, not for the idle tab');
  assert.equal(sent[0].error.name, 'TabKilled');
});

test('the attempt copy an older page left in localStorage is dropped, not reported', async () => {
  reset();
  shared.set(ATTEMPT_KEY, JSON.stringify({ id: 'legacy-attempt-0001', seq: 4, status: 'running', mode: 'run', stage: 'google-create' }));
  assert.equal(createTelemetry({ api: '/api/benchmark/attempt' }).recover({}), null);
  await settle();
  assert.equal(shared.has(ATTEMPT_KEY), false);
  assert.equal(sent.length, 0);
});
