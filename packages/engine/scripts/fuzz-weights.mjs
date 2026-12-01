#!/usr/bin/env node
// Fuzzing of the engine's weights reader (A-06; docs/spec/weights-format.md, section 7). Inputs are
// the conformance vectors (tests/fixtures/weights-format/) mutated byte by byte, in the header's JSON
// and in the manifest. Each is read the way the engine reads: readSafetensors, through verifiedBlocks
// when a manifest goes with it, in pieces of random sizes. The reader may accept, or refuse with the
// errors of the specification (TypeError or RangeError for the format, IntegrityError for the
// manifest); any other exception, or a read stuck for more than 5 s, is a finding, and its input is
// saved. The cases run in a worker thread, watched from the main one.
//
//   node packages/engine/scripts/fuzz-weights.mjs [--minutes 60] [--seed 1] [--out <dir>] [--result <bench/results name>]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const VECTORS = join(ROOT, 'tests', 'fixtures', 'weights-format');
const STUCK_MS = 5000;

/** A small deterministic generator (mulberry32). @param {number} seed */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

if (!isMainThread) {
  // The worker: mutate and read, case after case, telling the main thread before and after each.
  const { IntegrityError, verifiedBlocks } = await import('../src/integrity.js');
  const { readSafetensors } = await import('../src/safetensors.js');
  const index = JSON.parse(readFileSync(join(VECTORS, 'vectors.json'), 'utf8'));
  const seeds = index.vectors.map((/** @type {any} */ v) => ({ data: new Uint8Array(readFileSync(join(VECTORS, v.file))), manifest: v.manifest ? readFileSync(join(VECTORS, v.manifest), 'utf8') : null }));
  const rand = random(workerData.seed);
  const int = (/** @type {number} */ n) => Math.floor(rand() * n);
  const pick = (/** @type {any[]} */ list) => list[int(list.length)];
  const NUMBERS = ['-1', '0', '1', '2', '3', '4', '7', '8', '63', '64', '255', '256', '1.5', '2.0', '1e2', '-0', '9007199254740991', '9007199254740992', '1e308', '4294967296', '18446744073709551615', 'null', 'true', '"x"', '[]', '{}'];
  const DTYPES = ['"F32"', '"F16"', '"BF16"', '"I8"', '"U8"', '"I32"', '"F64"', '"constructor"', '"__proto__"', '""', '1', 'null'];

  /** Byte-level mutations. @param {Uint8Array} d */
  function bytes(d) {
    let out = d.slice();
    const kind = int(7);
    const at = out.length ? int(out.length) : 0;
    if (kind === 0 && out.length) out[at] ^= 1 << int(8);
    else if (kind === 1 && out.length) out[at] = pick([0, 0xff, 0x7f, 0x80, 0x20, 0x22, 0x7b, 0x7d]);
    else if (kind === 2) out = out.slice(0, int(out.length + 1));
    else if (kind === 3) {
      const extra = Uint8Array.from({ length: 1 + int(16) }, () => int(256));
      out = new Uint8Array([...out.subarray(0, at), ...extra, ...out.subarray(at)]);
    } else if (kind === 4) out = new Uint8Array([...out.subarray(0, at), ...out.subarray(Math.min(out.length, at + 1 + int(16)))]);
    else if (kind === 5) {
      const n = Math.min(out.length - at, 1 + int(32));
      out = new Uint8Array([...out.subarray(0, at + n), ...out.subarray(at, at + n), ...out.subarray(at + n)]);
    } else if (out.length >= 8) {
      // The header length: a boundary or a near value.
      const view = new DataView(out.buffer, out.byteOffset, 8);
      const n = Number(view.getBigUint64(0, true));
      const value = pick([0, 1, 2, n - 1, n + 1, n * 2, 1 << 20, (1 << 20) + 1, 2 ** 32, 2 ** 53]);
      view.setBigUint64(0, BigInt(Math.max(0, Math.min(value, 2 ** 63))), true);
    }
    return out;
  }

  /** Mutations of the header's JSON, the length fixed after. @param {Uint8Array} d */
  function header(d) {
    if (d.length < 8) return bytes(d);
    const n = Number(new DataView(d.buffer, d.byteOffset, 8).getBigUint64(0, true));
    if (n > d.length - 8) return bytes(d);
    let text = new TextDecoder().decode(d.subarray(8, 8 + n));
    const numbers = [...text.matchAll(/-?\d+(\.\d+)?(e[+-]?\d+)?/gi)];
    const dtypes = [...text.matchAll(/"(F32|F16|BF16|I8|U8|I32)"/g)];
    const kind = int(4);
    if (kind === 0 && numbers.length) {
      const m = pick(numbers);
      text = text.slice(0, m.index) + pick(NUMBERS) + text.slice(/** @type {number} */ (m.index) + m[0].length);
    } else if (kind === 1 && dtypes.length) {
      const m = pick(dtypes);
      text = text.slice(0, m.index) + pick(DTYPES) + text.slice(/** @type {number} */ (m.index) + m[0].length);
    } else if (kind === 2 && text.length) {
      const at = int(text.length);
      text = text.slice(0, at) + text.slice(at + 1);
    } else {
      text = text.replace(/\}\s*$/, pick([',"__metadata__":{"k":1}}', ',"x":{"dtype":"U8","shape":[1],"data_offsets":[0,1]}}', ',"__metadata__":null}', '}']));
    }
    const head = new TextEncoder().encode(text);
    const out = new Uint8Array(8 + head.length + d.length - 8 - n);
    new DataView(out.buffer).setBigUint64(0, BigInt(head.length), true);
    out.set(head, 8);
    out.set(d.subarray(8 + n), 8 + head.length);
    return out;
  }

  /** Mutations of a manifest's JSON. @param {string} text */
  function manifest(text) {
    const m = JSON.parse(text);
    const field = pick(['blockSize', 'size', 'blocks', 'sha256', 'format', 'block']);
    if (field === 'block' && m.blocks.length) m.blocks[int(m.blocks.length)] = pick(['', '0'.repeat(64), 'x', null, 7]);
    else m[field] = pick([0, 1, 3, 4, 63, 64, 65, 128 * 1024 * 1024, -1, 2 ** 53, 1.5, null, 'x', [], {}]);
    return JSON.stringify(m);
  }

  for (let i = 0; ; i += 1) {
    const seed = pick(seeds);
    let data = seed.data;
    let man = seed.manifest;
    for (let k = 0, rounds = 1 + int(3); k < rounds; k += 1) data = rand() < 0.5 ? bytes(data) : header(data);
    if (man && rand() < 0.2) man = manifest(man);
    const piece = 1 + int(rand() < 0.5 ? 16 : 4096);
    parentPort?.postMessage({ start: i, data, manifest: man, piece });
    let outcome = 'ok';
    try {
      const chunks = (async function* () {
        for (let at = 0; at < data.length; at += piece) yield data.slice(at, at + piece);
      })();
      const source = man ? verifiedBlocks(chunks, JSON.parse(man)) : chunks;
      await readSafetensors(source, { header() {}, data() {} });
    } catch (error) {
      const e = /** @type {any} */ (error);
      outcome = e instanceof IntegrityError ? 'IntegrityError' : e instanceof TypeError ? 'TypeError' : e instanceof RangeError ? 'RangeError' : `other:${e?.name}:${String(e?.message).slice(0, 200)}`;
    }
    parentPort?.postMessage({ done: i, outcome });
  }
} else {
  // The main thread: the clock, the counts, the findings.
  const argv = process.argv.slice(2);
  const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
  };
  const minutes = Number(opt('minutes', '60'));
  let seed = Number(opt('seed', '1'));
  const out = resolve(opt('out', join(ROOT, 'bench', 'results', 'fuzz-findings')));
  const resultName = opt('result', '');
  const startedAt = new Date().toISOString();
  const end = Date.now() + minutes * 60_000;
  /** @type {Record<string, number>} */
  const outcomes = { ok: 0, TypeError: 0, RangeError: 0, IntegrityError: 0 };
  /** @type {{ kind: string, outcome?: string, file: string }[]} */
  const findings = [];
  let iterations = 0;
  /** @type {any} */
  let current = null;
  let since = Date.now();
  const save = (/** @type {string} */ kind, /** @type {any} */ c, /** @type {string} */ outcome) => {
    mkdirSync(out, { recursive: true });
    const file = join(out, `finding-${findings.length + 1}.json`);
    writeFileSync(file, JSON.stringify({ kind, outcome, piece: c.piece, manifest: c.manifest, data: Buffer.from(c.data).toString('base64') }, null, 1));
    findings.push({ kind, outcome, file });
    console.log(`finding ${findings.length}: ${kind} ${outcome ?? ''} → ${file}`);
  };
  /** @type {Worker} */
  let worker;
  const start = () => {
    worker = new Worker(fileURLToPath(import.meta.url), { workerData: { seed } });
    worker.on('message', (m) => {
      if (m.start !== undefined) {
        current = m;
        since = Date.now();
      } else {
        iterations += 1;
        if (m.outcome.startsWith('other:')) save('exception', current, m.outcome);
        else outcomes[m.outcome] += 1;
        current = null;
      }
    });
    worker.on('error', (e) => {
      if (current) save('crash', current, `${e.name}: ${e.message}`);
      seed += 1000;
      start();
    });
  };
  start();
  const timer = setInterval(async () => {
    if (current && Date.now() - since > STUCK_MS) {
      save('stuck', current, `more than ${STUCK_MS} ms`);
      current = null;
      await worker.terminate();
      seed += 1000;
      start();
    }
    if (Date.now() >= end) {
      clearInterval(timer);
      await worker.terminate();
      const summary = { kind: 'fuzz-run', target: 'packages/engine readSafetensors + verifiedBlocks', spec: 'docs/spec/weights-format.md', startedAt, finishedAt: new Date().toISOString(), minutes, firstSeed: Number(opt('seed', '1')), iterations, outcomes, findings };
      if (resultName) writeFileSync(join(ROOT, 'bench', 'results', `${resultName}.json`), `${JSON.stringify(summary, null, 1)}\n`);
      console.log(JSON.stringify({ iterations, outcomes, findings: findings.length }));
      process.exit(findings.length ? 1 : 0);
    }
  }, 500);
}
