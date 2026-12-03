// Google MediaPipe Decision Maker (@mediapipe/tasks-decision 1.2.3) over the same corpus/schema/protocol
// as bench/harness (P-11), so the two implementations can be compared item by item.
//
// Query: ?name=<result>&warm=100&warmup=3&delegate=GPU|CPU|auto&maxNumTokens=256&coi=1
// The page posts a `kit-bench-report` to /api/results?name=<result>. No user gesture is required
// (the model is fetched with a normal fetch, unlike the native Decisions API).

import { DecisionMaker, FilesetResolver } from '/node_modules/@mediapipe/tasks-decision/decision_bundle.mjs';

const params = new URLSearchParams(location.search);
const config = {
  name: params.get('name'),
  warm: Number(params.get('warm') ?? 100),
  warmup: Number(params.get('warmup') ?? 3),
  delegate: params.get('delegate') ?? 'auto',
  maxNumTokens: Number(params.get('maxNumTokens') ?? 256),
  limit: Number(params.get('limit') ?? 0),
  model: params.get('model') ?? '/models/kit/laya_s256.task',
  wasm: params.get('wasm') ?? '/node_modules/@mediapipe/tasks-decision/wasm',
};
const started = performance.now();
const out = document.getElementById('out');
const log = (line) => { out.textContent += `\n${line}`; };
const now = () => performance.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const yieldToEventLoop = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : sleep(0));
const describeError = (e) => ({ name: e?.name ?? typeof e, message: String(e?.message ?? e) });
const progress = (stage, extra = {}) => {
  const line = `[kit] ${stage} ${JSON.stringify(extra)}`;
  console.log(line);
  fetch(`/api/progress?name=${encodeURIComponent(config.name || 'kit-progress')}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage, t: Math.round(now() - started), ...extra }),
  }).catch(() => {});
  fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: line }).catch(() => {});
};
window.addEventListener('error', (e) => progress('window-error', { message: String(e.message), source: `${e.filename}:${e.lineno}` }));
window.addEventListener('unhandledrejection', (e) => progress('unhandled-rejection', { message: String(e.reason?.message ?? e.reason) }));

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return { n: s.length, p50: quantile(s, 0.5), p95: quantile(s, 0.95), p99: quantile(s, 0.99), mean: sum / (s.length || 1), min: s[0] ?? null, max: s[s.length - 1] ?? null };
}

async function probeEnvironment() {
  const env = {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    language: navigator.language,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: navigator.deviceMemory ?? null,
    isSecureContext: isSecureContext,
    crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    performanceMemory: performance.memory ? { jsHeapSizeLimit: performance.memory.jsHeapSizeLimit, totalJSHeapSize: performance.memory.totalJSHeapSize, usedJSHeapSize: performance.memory.usedJSHeapSize } : null,
    webgpu: { hasNavigatorGpu: !!navigator.gpu },
  };
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      env.webgpu.adapter = adapter ? { info: adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, device: adapter.info.device, description: adapter.info.description, isFallbackAdapter: adapter.info.isFallbackAdapter } : null, features: [...adapter.features].slice(0, 20) } : null;
    } catch (e) { env.webgpu.error = describeError(e); }
  }
  return env;
}

const snapshot = async (label) => {
  const entry = { label, t: now() - started, jsHeapUsed: performance.memory?.usedJSHeapSize ?? null, jsHeapTotal: performance.memory?.totalJSHeapSize ?? null };
  if (performance.measureUserAgentSpecificMemory && (globalThis.crossOriginIsolated ?? false)) {
    try { const m = await performance.measureUserAgentSpecificMemory(); entry.uaSpecificMemory = m.bytes; } catch (e) { entry.uaSpecificMemory = null; entry.uaMemoryError = describeError(e); }
  }
  return entry;
};

// ClassifierDecision -> the Decisions API result shape used by bench/harness.
function normalizeDecision(id, d) {
  const probabilities = {};
  if (Array.isArray(d?.probabilities)) for (const p of d.probabilities) probabilities[p.label] = p.probability;
  else if (d?.probabilities && typeof d.probabilities === 'object') Object.assign(probabilities, d.probabilities);
  if (typeof d?.probability === 'number') {
    probabilities.true = d.probability;
    probabilities.false = 1 - d.probability;
  }
  const result = { id, label: d?.label ?? null, confidence: d?.confidence ?? null, probabilities };
  if (typeof d?.expectedScore === 'number') result.expectedScore = d.expectedScore;
  if (Array.isArray(d?.predictionSet)) result.predictionSet = d.predictionSet;
  return result;
}

function kitSchema(schema) {
  return { questions: schema.questions.map((q) => ({ id: q.id, type: q.type, prompt: q.prompt, ...(q.options ? { options: q.options } : {}), ...(q.threshold !== undefined ? { threshold: q.threshold } : {}), ...(q.temperature !== undefined ? { temperature: q.temperature } : {}) })) };
}

async function createMaker() {
  const fileset = await FilesetResolver.forDecisionTasks(config.wasm);
  const attempts = config.delegate === 'auto' ? ['GPU', 'CPU'] : [config.delegate];
  const failures = [];
  for (const delegate of attempts) {
    const t0 = now();
    try {
      const maker = await DecisionMaker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: config.model, delegate },
        maxNumTokens: config.maxNumTokens,
      });
      return { maker, delegate, createMs: now() - t0, failures };
    } catch (e) {
      failures.push({ delegate, error: describeError(e), ms: now() - t0 });
      log(`create with ${delegate} failed: ${describeError(e).message}`);
    }
  }
  throw Object.assign(new Error(`DecisionMaker.createFromOptions failed for ${attempts.join(', ')}`), { failures });
}

async function main(report) {
  progress('main-start');
  report.environment = await probeEnvironment();
  report.memory.push(await snapshot('start'));
  progress('environment-done');
  log('loading corpus…');
  const corpus = await (await fetch('/corpus.json')).json();
  progress('corpus-done', { items: corpus.items.length });
  report.corpus = { schemas: Object.keys(corpus.schemas).length, items: corpus.items.length };
  const allItems = corpus.items.map((i) => ({ ...i, fullSchema: corpus.schemas[i.schema] }));
  const items = config.limit > 0 ? allItems.slice(0, config.limit) : allItems;
  report.corpus = { schemas: Object.keys(corpus.schemas).length, items: allItems.length, runItems: items.length };
  log('creating DecisionMaker (laya_s256.task, WebGPU)…');
  progress('create-start', { model: config.model, delegate: config.delegate });
  const { maker, delegate, createMs, failures } = await createMaker();
  progress('create-done', { delegate, createMs: Math.round(createMs) });
  report.model = { path: config.model, bytes: 678477844, maxNumTokens: config.maxNumTokens, delegate, createMs, createFailures: failures, contextWindow: maker.contextWindow ?? null };
  report.timings.createMs = createMs;
  report.memory.push(await snapshot('after-create'));
  log(`DecisionMaker ready (${delegate}, ${createMs.toFixed(0)} ms, contextWindow=${maker.contextWindow})`);

  const first = [];
  const runnable = [];
  for (const item of items) {
    const schema = kitSchema(item.fullSchema);
    if (params.get('debug') === '1') progress('first-pass-item-start', { item: item.id, maxNumTokens: config.maxNumTokens });
    const t0 = now();
    try {
      const raw = await maker.evaluate(item.input, schema);
      const ms = now() - t0;
      if (report.timings.firstDecisionMs === undefined) report.timings.firstDecisionMs = now() - started;
      first.push(ms);
      const result = {};
      for (const q of item.fullSchema.questions) result[q.id] = normalizeDecision(q.id, raw[q.id]);
      report.answers.push({ item: item.id, lang: item.lang, schema: item.schema, status: 'ok', ms, result });
      runnable.push({ ...item, schema });
    } catch (e) {
      report.answers.push({ item: item.id, lang: item.lang, schema: item.schema, status: 'failed', error: describeError(e) });
      report.failures.push({ stage: 'first-pass', item: item.id, error: describeError(e) });
    }
    if (params.get('debug') === '1') progress('first-pass-item-done', { item: item.id, ms: Math.round(now() - t0) });
    await yieldToEventLoop();
  }
  progress('first-pass-done', { n: first.length });
  report.latency.firstPass = stats(first);
  report.memory.push(await snapshot('after-first-pass'));
  log(`first pass: n=${first.length} p50=${report.latency.firstPass.p50?.toFixed(2)} ms`);

  if (!runnable.length) { report.status = 'failed'; return report; }
  for (let i = 0; i < config.warmup; i += 1) { await maker.evaluate(runnable[i % runnable.length].input, runnable[i % runnable.length].schema); await yieldToEventLoop(); }
  report.memory.push(await snapshot('after-warmup'));
  const warm = [];
  for (let i = 0; i < config.warm; i += 1) {
    const item = runnable[i % runnable.length];
    const t0 = now();
    try {
      await maker.evaluate(item.input, item.schema);
      warm.push(now() - t0);
    } catch (e) {
      report.failures.push({ stage: 'warm', item: item.id, error: describeError(e) });
    }
    await yieldToEventLoop();
  }
  report.latency.warm = { ...stats(warm), samplesMs: warm };
  report.memory.push(await snapshot('after-warm'));
  log(`warm: n=${warm.length} p50=${report.latency.warm.p50?.toFixed(2)} p95=${report.latency.warm.p95?.toFixed(2)} ms`);
  maker.close();
  report.memory.push(await snapshot('end'));
  report.status = report.failures.length ? 'failed' : 'ok';
  return report;
}

const report = {
  kind: 'kit-bench-report',
  schemaVersion: 1,
  startedAt: new Date().toISOString(),
  page: location.href,
  config,
  status: 'running',
  failures: [],
  timings: {},
  latency: {},
  memory: [],
  answers: [],
};
try {
  await main(report);
} catch (e) {
  report.status = 'failed';
  report.failures.push({ stage: 'setup', item: null, error: describeError(e), failures: e?.failures ?? null });
}
report.finishedAt = new Date().toISOString();
log(JSON.stringify({ status: report.status, failures: report.failures.slice(0, 3) }));
if (config.name) {
  try {
    const r = await fetch(`/api/results?name=${encodeURIComponent(config.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) });
    document.title = r.ok ? 'posted' : 'post failed';
    log(r.ok ? 'posted' : `post failed: ${r.status}`);
  } catch (e) {
    document.title = 'post failed';
    log(`post failed: ${describeError(e).message}`);
  }
}
