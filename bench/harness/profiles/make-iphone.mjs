#!/usr/bin/env node
// Writes bench/harness/profiles/iphone.json, the emulated iPhone profile (ADR 0007, decision 4), from
// the measurements themselves — no number typed by hand:
//   - the adapter (features and limits) of the owner's iPhone: bench/results/2026-11-23-iphone-2011-sonda.json;
//   - the tab's GPU budget: the lowest GPU total the iPhone reached before the 64 MiB step that killed the
//     tab, from the gpu-rampa markers of bench/results/2026-11-23-iphone-2011-logs.jsonl
//     (docs/reports/orcamento-memoria.md, section 1: 1,664 to 1,792 MiB);
//   - the shared Wasm memories per Safari process (3, same report, section 2).
// The harness (?profile=iphone) and the engine memory bench (engine-bench.js) read the file.
//
//   node bench/harness/profiles/make-iphone.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const probeFile = 'bench/results/2026-11-23-iphone-2011-sonda.json';
const probe = JSON.parse(readFileSync(join(ROOT, probeFile), 'utf8'));
const adapter = probe.environment.webgpu['high-performance'];
if (!adapter?.adapter) throw new Error(`${probeFile}: no high-performance adapter`);

const MiB = 1024 * 1024;
// The GPU ramp (lab/memoria.js, variant "simples": 64 MiB STORAGE buffers, nothing else): per page,
// the last GPU total the iPhone confirmed before the step that killed the tab. The budget is the
// lowest of them.
const logs = readFileSync(join(ROOT, 'bench/results/2026-11-23-iphone-2011-logs.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
/** @type {Map<string, number>} */
const lastConfirmed = new Map();
for (const e of logs) {
  const d = e.data ?? {};
  if (e.kind !== 'marker' || e.step !== 'gpu-rampa' || d.fase !== 'gpu' || d.variante !== 'simples') continue;
  lastConfirmed.set(e.page, Math.max(lastConfirmed.get(e.page) ?? 0, Number(d.confirmadoMiB)));
}
const ramps = [...lastConfirmed.values()];
if (ramps.length < 3) throw new Error(`only ${ramps.length} GPU ramps in the logs`);
const budgetMiB = Math.min(...ramps);

// Wasm slots: how many shared memories with a large maximum the iPhone created before the
// RangeError, in the lab's "vagas" experiments (lab/memoria.js: "ort" has maximum 65,536 pages,
// "max1g" 16,384, "shim" 0).
const slotRuns = ['bench/results/2026-11-23-iphone-2011-vagas-ort.json', 'bench/results/2026-11-23-iphone-2124-vagas-max1g.json'].map((file) => {
  const run = JSON.parse(readFileSync(join(ROOT, file), 'utf8'));
  const m = String(run.resumo).match(/(\d+) mem/);
  if (!m || !/Out of memory/.test(String(run.erro))) throw new Error(`${file}: no slot count before an Out of memory`);
  return Number(m[1]);
});
const slots = Math.min(...slotRuns);

const profile = {
  id: 'iphone',
  description: 'Emulated iPhone (ADR 0007, decision 4): what the owner\'s iPhone has, measured by the device lab; the engine runs under it in Chromium (desktop and Android emulator). It is not an iPhone measurement.',
  sources: [probeFile, 'bench/results/2026-11-23-iphone-2011-logs.jsonl', 'docs/reports/orcamento-memoria.md'],
  browser: probe.environment.userAgent,
  adapter: { info: adapter.info, features: adapter.features, limits: adapter.limits },
  device: {
    requiredFeatures: [],
    requiredLimits: {},
    note: 'the engine asks for the WebGPU defaults only (ROADMAP §6.2, decision 10), all within the adapter limits above',
  },
  memory: {
    gpuBudgetBytes: budgetMiB * MiB,
    rampsMiB: ramps,
    note: 'the lowest GPU total of 64 MiB STORAGE buffers the iPhone held before the step that killed the tab, over the GPU ramps of the lab (rampsMiB); above it the run fails, as the iPhone kills the tab',
    sharedWasm: {
      slots,
      minMaximumPages: 16384,
      note: 'live shared memories with a maximum of 16,384 pages (1 GiB) or more: 3, the 4th fails with RangeError: Out of memory; a slot comes back when the memory is collected and after a navigation; shared memories with maximum 0 and memories that are not shared took no slot (16 of 16). Measured descriptors: maximum 65,536 and 16,384 pages counted, 0 did not; smaller maximums were not measured.',
      sources: ['bench/results/2026-11-23-iphone-2011-vagas-ort.json', 'bench/results/2026-11-23-iphone-2124-vagas-max1g.json', 'bench/results/2026-11-23-iphone-2124-vagas-shim.json', 'bench/results/2026-11-23-iphone-2124-vagas-minima.json', 'bench/results/2026-11-23-iphone-2124-vagas-naocompart.json'],
    },
  },
};

// The defaults the engine asks for must fit in the adapter, or the profile would not be the iPhone's.
const DEFAULTS = { maxStorageBufferBindingSize: 134217728, maxBufferSize: 268435456, maxComputeWorkgroupStorageSize: 16384, maxComputeInvocationsPerWorkgroup: 256 };
for (const [name, value] of Object.entries(DEFAULTS)) {
  if (!(adapter.limits[name] >= value)) throw new Error(`the iPhone adapter's ${name} (${adapter.limits[name]}) is below the WebGPU default ${value}`);
}
if (adapter.features.includes('subgroups')) throw new Error('the probe says the iPhone has subgroups: the profile notes would be wrong');
writeFileSync(join(HERE, 'iphone.json'), `${JSON.stringify(profile, null, 2)}\n`);
console.log(`bench/harness/profiles/iphone.json: ${adapter.features.length} features, ${Object.keys(adapter.limits).length} limits, budget ${budgetMiB} MiB`);
