// The page served by a plain static server (this example's `_site-benchmark/`, with no /api): the
// corpus falls back to ./corpus.json, the health check and the diagnostics stream fail open, and the
// results say plainly that nothing can be submitted. Example-only checks; the suites ported from
// the website repo are kept apart so that a re-sync stays a plain copy.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const js = readFileSync(new URL('../benchmark.js', import.meta.url), 'utf8');

/** A Web Storage double over a Map. */
function storageOver(map) {
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storageOver(new Map()) });
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storageOver(new Map()) });
let answer = async () => ({ ok: false, status: 501 });
let requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ url, kind: JSON.parse(options.body).kind });
  return answer();
};
const { createTelemetry } = await import(new URL('../telemetry.js', import.meta.url).href);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

for (const [server, reply] of [
  ['python -m http.server (POST → 501)', async () => ({ ok: false, status: 501 })],
  ['a static host (POST → 404)', async () => ({ ok: false, status: 404 })],
  ['a host that refuses the method (405)', async () => ({ ok: false, status: 405 })],
]) {
  test(`diagnostics stop after one refused request on ${server}, and never throw`, async () => {
    answer = reply;
    requests = [];
    const telemetry = createTelemetry({ api: '/api/benchmark/attempt' });
    assert.ok(telemetry.startPage({ page: { path: '/som-webcore-benchmark/' } }));
    await settle();
    assert.equal(requests.length, 1, 'the page session is offered once');
    telemetry.beginRun({ budgetSeconds: 60 });
    for (const stage of ['som-import', 'som-download', 'som-decisions']) telemetry.stage(stage);
    await settle();
    assert.equal(requests.length, 1, 'after the refusal the stream stops queuing events');
    // A terminal event still goes out once (a beacon in a browser), and its refusal is harmless.
    assert.ok(telemetry.finish('finished', { stage: 'som-decisions' }));
    await settle();
    assert.deepEqual(requests.map((request) => request.kind), ['start', 'finish']);
  });
}

test('an offline network (fetch rejects) is swallowed, not thrown into the run', async () => {
  answer = async () => { throw new TypeError('Failed to fetch'); };
  requests = [];
  const telemetry = createTelemetry({ api: '/api/benchmark/attempt' });
  telemetry.startPage({ page: { path: '/som-webcore-benchmark/' } });
  telemetry.beginRun({ budgetSeconds: 60 });
  telemetry.stage('som-download');
  await settle();
  assert.ok(requests.length >= 1);
  assert.ok(telemetry.finish('finished', { stage: 'som-download' }));
  await settle();
});

test('without /api the corpus comes from ./corpus.json and the health check reports, not throws', () => {
  assert.match(js, /fetchCorpus\(\)\.catch\(async \(apiError\) => \{\s*state\.localOnly = true;\s*return fetchLocalCorpus\(\)\.catch\(\(\) => \{ throw apiError; \}\);/);
  assert.match(js, /await fetch\('\.\/corpus\.json'/, 'the fallback is relative to the page folder');
  assert.match(js, /return \{ ok: false, database: 'unreachable', error: describeError\(error\) \};/);
  assert.match(js, /const sessionPromise = state\.health\?\.ok && state\.health\?\.database === 'configured'\s*\? requestSession/, 'no session is requested from a site without the database');
});

test('without a signed session the results say nothing is sent instead of inviting a submission', () => {
  assert.match(js, /const canSubmit = Boolean\(state\.session\) &&/);
  assert.match(js, /submit\.hidden = !canSubmit && !state\.submittedAt;/, 'Send results stays hidden, as on the website');
  assert.match(js, /setDatabaseStatus\(dbOk \? 'Submission ready' : 'Submission off'/);
  assert.match(js, /You can still measure and download the JSON; submission stays disabled/);
  const line = js.match(/const submitLine = state\.session\s*\?\s*'([^']+)'\s*:\s*'([^']+)';/);
  assert.ok(line, 'the final line depends on the signed session');
  assert.equal(line[1], 'Review the results and submit if you agree.');
  assert.match(line[2], /Submission is off/);
  assert.match(line[2], /nothing is sent/);
  assert.match(line[2], /download the JSON/);
  assert.match(js, /\? `Benchmark finished\. \$\{submitLine\}`/);
});
