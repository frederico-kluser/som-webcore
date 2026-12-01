// Engine memory bench (K-03, K-04) in a browser: the decision engine of packages/engine, loaded
// with the multilingual Laya from the local server (the repository's only model, ADR 0014), measured
// the way the roadmap asks:
//   K-03  `loads` loads in a row in one tab: time, the JS heap's peak above its baseline during each
//         load (performance.memory, precise with --enable-precise-memory-info), live GPU bytes
//         after destroy() (a ledger over createBuffer/destroy);
//   K-04  `cycles` cycles of load → `decisions` decisions → destroy(): heap and GPU bytes, buffers
//         and bind groups created after the warm-up;
//   `rounds` pages in a row in the same tab (one renderer process), each posting its own file.
// ?profile=iphone runs under what the iPhone has (ADR 0007, decision 4; bench/harness/profiles/iphone.json): a device with no optional
// feature and the default limits (within the iPhone's, measured in bench/results/2026-11-23-iphone-2011-sonda.json),
// and a GPU budget of 1,664 MiB (docs/reports/orcamento-memoria.md): above it, the run fails as the
// iPhone would kill the tab. Query: ?loads=10&cycles=5&decisions=200&rounds=3&profile=iphone&name=<file>

import { Tokenizer } from '@huggingface/tokenizers';

import { createLayaModel, LayaCodec, loadWebGpuEncoder, modernBertSpec } from '/packages/engine/src/index.js';

const MiB = 1024 * 1024;
const params = new URLSearchParams(location.search);
const opt = {
  model: params.get('model') ?? 'laya-multilingual',
  loads: Number(params.get('loads') ?? 10),
  cycles: Number(params.get('cycles') ?? 5),
  decisions: Number(params.get('decisions') ?? 200),
  rounds: Number(params.get('rounds') ?? 1),
  round: Number(params.get('round') ?? 1),
  profile: params.get('profile') ?? 'none',
  name: params.get('name'),
};
/** @type {Record<string, { gpuBudgetBytes: number | null, note: string, source?: string }>} */
const PROFILES = {
  none: { gpuBudgetBytes: null, note: 'the device as the browser grants it with default limits' },
};
// The emulated iPhone and any other profile: versioned data of the harness (ADR 0007; made from the
// lab's measurements by bench/harness/profiles/make-iphone.mjs).
if (opt.profile !== 'none') {
  const response = await fetch(`/harness/profiles/${encodeURIComponent(opt.profile)}.json`);
  if (response.ok) {
    const p = await response.json();
    PROFILES[opt.profile] = { gpuBudgetBytes: p.memory.gpuBudgetBytes, note: p.description, source: `bench/harness/profiles/${opt.profile}.json` };
  }
}
const out = document.getElementById('out');
const log = (/** @type {string} */ line) => { out.textContent += `\n${line}`; };
out.textContent = `engine bench, round ${opt.round}/${opt.rounds}`;

const heap = () => /** @type {any} */ (performance).memory?.usedJSHeapSize ?? null;
/** The heap after a full collection, when the page may force one (--js-flags=--expose-gc); else null. */
const settled = () => {
  const g = /** @type {any} */ (globalThis).gc;
  if (typeof g !== 'function') return null;
  g();
  g();
  return heap();
};

/** A GPU ledger over the device: live and peak bytes of every buffer the engine makes. */
function ledgerOn(device, budget) {
  const ledger = { live: 0, peak: 0, created: 0, killed: null };
  const create = device.createBuffer.bind(device);
  device.createBuffer = (/** @type {GPUBufferDescriptor} */ desc) => {
    if (budget !== null && ledger.live + desc.size > budget) {
      ledger.killed = `emulated tab kill: ${((ledger.live + desc.size) / MiB).toFixed(1)} MiB of GPU above the ${(budget / MiB).toFixed(0)} MiB budget`;
      throw new Error(ledger.killed);
    }
    const buffer = create(desc);
    ledger.live += desc.size;
    ledger.created += 1;
    ledger.peak = Math.max(ledger.peak, ledger.live);
    const destroy = buffer.destroy.bind(buffer);
    let gone = false;
    buffer.destroy = () => {
      if (!gone) {
        gone = true;
        ledger.live -= desc.size;
      }
      destroy();
    };
    return buffer;
  };
  return ledger;
}

/** Samples the JS heap every few milliseconds while `work` runs; returns its result and the peak. */
async function sampledPeak(work) {
  const base = heap();
  let peak = base;
  const timer = setInterval(() => { const h = heap(); if (h !== null && h > peak) peak = h; }, 2);
  try {
    const value = await work();
    const h = heap();
    if (h !== null && h > peak) peak = h;
    return { value, base, peak };
  } finally {
    clearInterval(timer);
  }
}

async function main() {
  const report = { kind: 'engine-memory-browser', startedAt: new Date().toISOString(), page: location.href, options: opt, userAgent: navigator.userAgent, crossOriginIsolated, profile: PROFILES[opt.profile] ?? null, loads: [], cycles: [], fatal: null };
  if (!report.profile) throw new Error(`unknown profile ${opt.profile}`);
  const manifestModels = await (await fetch('models.json', { cache: 'no-store' })).json();
  const entry = manifestModels.models.find((m) => m.id === opt.model);
  if (!entry) throw new Error(`unknown model ${opt.model} in models.json`);
  const base = `/models/${entry.repo}/${entry.revision}`;
  // Laya: the published F16 file and this project's block manifest of it (tools/convert/manifest.py).
  const weightsUrl = `${base}/multilingual/model.safetensors`;
  const manifestUrl = `/models/derived/${entry.repo}/${entry.revision}/som/${entry.id}/original.manifest.json`;
  const [config, agentConfig, tokenizerJson, tokenizerConfig, weightsManifest, corpus] = await Promise.all([
    fetch(`${base}/multilingual/encoder/config.json`).then((r) => r.json()),
    fetch(`${base}/multilingual/rl_agent_config.json`).then((r) => r.json()),
    fetch(`${base}/multilingual/tokenizer/tokenizer.json`).then((r) => r.json()),
    fetch(`${base}/multilingual/tokenizer/tokenizer_config.json`).then((r) => r.json()),
    fetch(manifestUrl).then((r) => r.json()),
    fetch('corpus.json').then((r) => r.json()),
  ]);
  const spec = modernBertSpec(config);
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('no WebGPU adapter');
  const device = await adapter.requestDevice(); // default limits, no optional feature
  report.adapter = { vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, description: adapter.info?.description };
  const ledger = ledgerOn(device, report.profile.gpuBudgetBytes);
  let lost = null;
  device.lost.then((info) => { lost = info.message || 'lost'; });
  const codec = new LayaCodec(agentConfig, new Tokenizer(tokenizerJson, tokenizerConfig), { maxSeqLen: spec.maxTokens });
  const requests = corpus.items.flatMap((item) => corpus.schemas[item.schema].questions.map((q) => ({ question: q, input: item.input })));

  const load = async () => {
    const res = await fetch(weightsUrl);
    if (!res.ok || !res.body) throw new Error(`weights: HTTP ${res.status}`);
    return loadWebGpuEncoder({ device, spec, source: res.body, manifest: weightsManifest, head: 'laya' });
  };

  // K-03: loads in a row.
  for (let i = 1; i <= opt.loads; i += 1) {
    const t0 = performance.now();
    const { value, base: h0, peak } = await sampledPeak(load);
    const ms = performance.now() - t0;
    const stats = value.encoder.stats;
    value.encoder.destroy();
    await device.queue.onSubmittedWorkDone();
    report.loads.push({ load: i, ms: Math.round(ms), heapBase: h0, heapPeakAboveBaseMiB: h0 === null ? null : (peak - h0) / MiB, gpuWeightBytes: stats.weightBytes, ledgerPeakBytes: ledger.peak, ledgerLiveAfterDestroy: ledger.live, engineLiveAfterDestroy: value.encoder.stats.liveBytes, lost });
    log(`load ${i}: ${Math.round(ms)} ms, heap peak +${h0 === null ? '?' : ((peak - h0) / MiB).toFixed(2)} MiB, GPU live after destroy ${ledger.live}`);
  }

  // K-04: cycles of load → decisions → destroy().
  for (let c = 1; c <= opt.cycles; c += 1) {
    const h0 = heap();
    const { encoder } = await load();
    const model = createLayaModel({ codec, encoder });
    const compiled = requests.map((r) => model.compile(r.question));
    for (let i = 0; i < Math.min(requests.length, opt.decisions); i += 1) await model.score([compiled[i]], requests[i].input); // warm-up
    const warm = { ...encoder.stats };
    const s0 = settled();
    const drift = [];
    let collecting = 0; // time spent in the forced collections, left out of the decision time
    const t0 = performance.now();
    for (let i = 0; i < opt.decisions; i += 1) {
      const k = i % requests.length;
      await model.score([compiled[k]], requests[k].input);
      if (s0 !== null && (i + 1) % 100 === 0) {
        const g0 = performance.now();
        drift.push((/** @type {number} */ (settled()) - s0) / MiB);
        collecting += performance.now() - g0;
      }
    }
    const ms = performance.now() - t0 - collecting;
    const end = { ...encoder.stats };
    model.unload();
    await device.queue.onSubmittedWorkDone();
    const h1 = heap();
    report.cycles.push({ cycle: c, decisions: opt.decisions, msPerDecision: ms / opt.decisions, buffersAfterWarm: end.buffersCreated - warm.buffersCreated, bindGroupsAfterWarm: end.bindGroupsCreated - warm.bindGroupsCreated, settledHeapDriftMiB: drift, gpuBytesWarm: warm.liveBytes, gpuBytesEnd: end.liveBytes, ledgerLiveAfterDestroy: ledger.live, heapBefore: h0, heapAfter: h1, lost });
    log(`cycle ${c}: ${(ms / opt.decisions).toFixed(2)} ms/decision, +${end.buffersCreated - warm.buffersCreated} buffers, +${end.bindGroupsCreated - warm.bindGroupsCreated} bind groups, GPU live after destroy ${ledger.live}`);
  }
  report.ledger = { peakBytes: ledger.peak, liveBytes: ledger.live, created: ledger.created, killed: ledger.killed };
  report.lost = lost;
  device.destroy();
  return report;
}

async function post(report) {
  if (!opt.name) return;
  const name = opt.rounds > 1 ? `${opt.name}-pagina-${opt.round}` : opt.name;
  const r = await fetch(`/api/results?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report, null, 1) });
  document.title = r.ok ? 'posted' : 'post failed';
}

let report;
try {
  report = await main();
} catch (error) {
  report = { kind: 'engine-memory-browser', page: location.href, options: opt, fatal: { name: error?.name, message: String(error?.message ?? error) } };
}
report.finishedAt = new Date().toISOString();
log(JSON.stringify({ fatal: report.fatal, ledger: report.ledger }, null, 1));
await post(report);
if (opt.round < opt.rounds) {
  const next = new URL(location.href);
  next.searchParams.set('round', String(opt.round + 1));
  location.href = next.href; // the same tab: the same renderer process
}
