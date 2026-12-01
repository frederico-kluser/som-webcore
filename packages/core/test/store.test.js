// The local store's reads of a stored file that stop (resumableBody): Chromium 160 on Android left a
// Cache Storage read of the weights waiting forever at 6 MiB (docs/reports/harness-de-benchmark.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resumableBody } from '../src/store.js';

const bytes = (/** @type {number} */ n) => Uint8Array.from({ length: n }, (_, i) => i % 251);

/**
 * A response whose body gives `data` in chunks and, when `stallAt` is set, stops for good there.
 * @param {Uint8Array} data
 * @param {{ chunk?: number, stallAt?: number | null, failAt?: number | null }} [options]
 */
function response(data, { chunk = 7, stallAt = null, failAt = null } = {}) {
  let at = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (failAt !== null && at >= failAt) {
        controller.error(Object.assign(new Error('disk error'), { name: 'NotReadableError' }));
        return undefined;
      }
      if (stallAt !== null && at >= stallAt) return new Promise(() => {}); // never resolves
      if (at >= data.length) {
        controller.close();
        return undefined;
      }
      const end = Math.min(data.length, at + chunk, stallAt ?? Infinity);
      controller.enqueue(data.slice(at, end));
      at = end;
      return undefined;
    },
  }));
}

/** @param {ReadableStream<Uint8Array>} stream */
async function readAll(stream) {
  /** @type {Uint8Array[]} */
  const parts = [];
  for await (const part of stream) parts.push(part);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

test('a read that does not stop passes through untouched', async () => {
  const data = bytes(1000);
  let reopened = 0;
  const body = resumableBody(response(data), async () => {
    reopened += 1;
    return response(data);
  }, { stallMs: 50 });
  assert.deepEqual(await readAll(body), data);
  assert.equal(reopened, 0);
});

test('a read that stops is resumed at the same byte, every byte once and in order', async () => {
  const data = bytes(1000);
  /** @type {number[]} */
  const stalls = [];
  const opens = [response(data, { stallAt: 300 }), response(data, { stallAt: 650, chunk: 64 }), response(data, { chunk: 13 })];
  const body = resumableBody(opens[0], async () => opens.splice(1, 1)[0] ?? opens[opens.length - 1], { stallMs: 30, onStall: (at) => stalls.push(at) });
  assert.deepEqual(await readAll(body), data);
  assert.deepEqual(stalls, [300, 650]);
});

test('after the given number of stalls in a row the stream fails with a TimeoutError', async () => {
  const data = bytes(500);
  const body = resumableBody(response(data, { stallAt: 100 }), async () => response(data, { stallAt: 100 }), { stallMs: 20, attempts: 2 });
  await assert.rejects(readAll(body), { name: 'TimeoutError' });
});

test('an error that is not a stall is not retried', async () => {
  const data = bytes(500);
  let reopened = 0;
  const body = resumableBody(response(data, { failAt: 70 }), async () => {
    reopened += 1;
    return response(data);
  }, { stallMs: 20 });
  await assert.rejects(readAll(body), { name: 'NotReadableError' });
  assert.equal(reopened, 0);
});

test('a file shorter on the second read is an error, not a silent truncation', async () => {
  const data = bytes(500);
  const body = resumableBody(response(data, { stallAt: 300 }), async () => response(data.slice(0, 200)), { stallMs: 20 });
  await assert.rejects(readAll(body), /shorter on a second read/);
});
