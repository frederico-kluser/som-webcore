// The local store's reads of a stored file that stop (resumableBody): Chromium 160 on Android left a
// Cache Storage read of the weights waiting forever at 6 MiB (docs/reports/harness-de-benchmark.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createStore, resumableBody } from '../src/store.js';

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

// Large files in parts: Chromium 160 on Android refuses one Cache Storage entry of 500 MB (2026-12-01).

/** Cache Storage in memory: put reads the whole body (a body that errors makes put fail, as in Chromium). */
function memoryCaches() {
  /** @type {Map<string, Map<string, Uint8Array>>} */
  const caches = new Map();
  return {
    caches,
    async open(/** @type {string} */ name) {
      if (!caches.has(name)) caches.set(name, new Map());
      const entries = /** @type {Map<string, Uint8Array>} */ (caches.get(name));
      return {
        async match(/** @type {string} */ url) {
          const data = entries.get(String(url));
          return data ? new Response(data.slice()) : undefined;
        },
        async put(/** @type {string} */ url, /** @type {Response} */ r) {
          entries.set(String(url), new Uint8Array(await r.arrayBuffer()));
        },
        async delete(/** @type {string} */ url) {
          return entries.delete(String(url));
        },
      };
    },
  };
}

/**
 * A file server with byte ranges (or without), whose `failRange` request (the n-th range, counting
 * from 1) breaks after 10 bytes, once.
 * @param {Map<string, Uint8Array>} files
 * @param {{ ranges?: boolean, failRange?: number }} [o]
 */
function server(files, { ranges = true, failRange = 0 } = {}) {
  let count = 0;
  const log = /** @type {string[]} */ ([]);
  const fetcher = /** @type {typeof fetch} */ (async (url, init) => {
    const data = files.get(String(url));
    if (!data) return new Response('', { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '');
    if (!range || !ranges) {
      log.push(`${url} 200`);
      return new Response(data.slice());
    }
    count += 1;
    const [start, end] = [Number(range[1]), Number(range[2])];
    log.push(`${url} ${start}-${end}`);
    const slice = data.slice(start, end + 1);
    const breaks = count === failRange;
    const body = new ReadableStream({
      start(controller) {
        if (breaks) {
          controller.enqueue(slice.slice(0, 10));
          controller.error(new TypeError('network error'));
          return;
        }
        controller.enqueue(slice);
        controller.close();
      },
    });
    return new Response(body, { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${data.length}` } });
  });
  return { fetcher, log };
}

const fileOf = (/** @type {string} */ url, /** @type {Uint8Array} */ data) => ({ url, size: data.length, sha256: '0'.repeat(64) });
function modelWith(/** @type {Uint8Array} */ weights) {
  const small = bytes(40);
  const files = new Map([
    ['https://m.test/config.json', small], ['https://m.test/tokenizer.json', small], ['https://m.test/tokenizer_config.json', small],
    ['https://m.test/weights.manifest.json', small], ['https://m.test/model.safetensors', weights],
  ]);
  const m = /** @type {any} */ ({
    tier: 'laya-en/original',
    files: {
      config: fileOf('https://m.test/config.json', small),
      tokenizer: fileOf('https://m.test/tokenizer.json', small),
      tokenizerConfig: fileOf('https://m.test/tokenizer_config.json', small),
      weights: { ...fileOf('https://m.test/model.safetensors', weights), manifest: fileOf('https://m.test/weights.manifest.json', small) },
    },
  });
  return { m, files };
}

test('a file above the part size is stored in parts, each fetched with a byte range, and read back whole', async () => {
  const weights = bytes(2500);
  const { m, files } = modelWith(weights);
  const { fetcher, log } = server(files);
  const caches = memoryCaches();
  const store = createStore({ fetcher, cacheStorage: /** @type {any} */ (caches), partBytes: 1000 });
  const progress = /** @type {number[]} */ ([]);
  await store.download(m, (f) => progress.push(f));
  assert.ok(await store.has(m));
  assert.equal(store.stats.ranges, 3);
  assert.deepEqual(log.filter((l) => l.includes('model')), ['https://m.test/model.safetensors 0-999', 'https://m.test/model.safetensors 1000-1999', 'https://m.test/model.safetensors 2000-2499']);
  const keys = [...(/** @type {Map<string, Uint8Array>} */ (caches.caches.get('som-models-v1'))).keys()];
  assert.ok(!keys.includes('https://m.test/model.safetensors'), 'the whole file is never one entry');
  assert.equal(keys.filter((k) => k.includes('som-part=')).length, 3);
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
  assert.equal(progress.at(-1), 1);
  for (let i = 1; i < progress.length; i += 1) assert.ok(progress[i] >= progress[i - 1], 'progress never goes back');
  await store.forget(m);
  assert.equal(caches.caches.get('som-models-v1')?.size, 0, 'forget drops every part and the marker');
});

test('an interrupted download resumes from the parts it already stored', async () => {
  const weights = bytes(2500);
  const { m, files } = modelWith(weights);
  const { fetcher, log } = server(files, { failRange: 2 });
  const store = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000 });
  await assert.rejects(store.download(m));
  assert.equal(await store.has(m), false);
  log.length = 0;
  await store.download(m);
  assert.deepEqual(log.filter((l) => l.includes('model')), ['https://m.test/model.safetensors 1000-1999', 'https://m.test/model.safetensors 2000-2499'], 'part 0 is not fetched again');
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
});

test('a server that answers a range with the whole file is read once and split', async () => {
  const weights = bytes(2500);
  const { m, files } = modelWith(weights);
  const { fetcher, log } = server(files, { ranges: false });
  const store = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000 });
  await store.download(m);
  assert.deepEqual(log.filter((l) => l.includes('model')), ['https://m.test/model.safetensors 200']);
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
});


/**
 * The Cross-Origin Storage in memory (A-11): `files` by SHA-256; `mode` answers every lookup with a
 * refusal (NotAllowedError) or never; writes are kept in `written` when the stream closes.
 * @param {{ files?: Map<string, Uint8Array>, mode?: 'ok' | 'refuse' | 'hang' }} [o]
 */
function fakeShared({ files = new Map(), mode = 'ok' } = {}) {
  const calls = /** @type {{ hash: string, create: boolean, origins: unknown }[]} */ ([]);
  const written = /** @type {Map<string, Uint8Array>} */ (new Map());
  return {
    calls,
    written,
    async getFileHandle(/** @type {{ algorithm: string, value: string }} */ hash, /** @type {{ create?: boolean, origins?: unknown }} */ options = {}) {
      calls.push({ hash: hash.value, create: !!options.create, origins: options.origins });
      assert.equal(hash.algorithm, 'SHA-256');
      if (mode === 'refuse') throw Object.assign(new Error('declined'), { name: 'NotAllowedError' });
      if (mode === 'hang') return new Promise(() => {});
      if (options.create) {
        /** @type {Uint8Array[]} */
        const chunks = [];
        return {
          async getFile() {
            throw Object.assign(new Error('not written yet'), { name: 'NotAllowedError' });
          },
          async createWritable() {
            return new WritableStream({
              write(/** @type {Uint8Array} */ chunk) {
                chunks.push(chunk);
              },
              close() {
                written.set(hash.value, Uint8Array.from(chunks.flatMap((c) => Array.from(c))));
              },
            });
          },
        };
      }
      const data = files.get(hash.value);
      if (!data) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      return {
        async getFile() {
          return new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (data)]);
        },
        async createWritable() {
          throw new Error('read only');
        },
      };
    },
  };
}

/** A model whose weights have their own SHA-256, so the shared storage keys them apart. @param {Uint8Array} weights */
function sharedModel(weights) {
  const { m, files } = modelWith(weights);
  m.files.weights.sha256 = 'a'.repeat(64);
  return { m, files };
}

test('weights the shared storage has come from it: no request for them, stored in parts here', async () => {
  const weights = bytes(2500);
  const { m, files } = sharedModel(weights);
  const { fetcher, log } = server(files);
  const cos = fakeShared({ files: new Map([[m.files.weights.sha256, weights]]) });
  const store = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000, crossOriginStorage: cos });
  await store.download(m);
  assert.ok(await store.has(m));
  assert.deepEqual(log.filter((l) => l.includes('model')), [], 'no byte of the weights from the network');
  assert.equal(log.length, 4, 'the small files still come from the network');
  assert.deepEqual(cos.calls, [{ hash: m.files.weights.sha256, create: false, origins: undefined }], 'one lookup, for the weights only');
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
  assert.deepEqual(store.stats.shared, { hits: 1, misses: 0, written: 0, writeErrors: 0 });
  assert.equal(await store.share(m), false, 'weights from the shared storage are not offered back');
});

test('a miss, a refusal, no answer in time or another size is the network, as always', async () => {
  const weights = bytes(2500);
  for (const [what, cos] of /** @type {[string, ReturnType<typeof fakeShared>][]} */ ([
    ['miss', fakeShared()],
    ['refusal', fakeShared({ mode: 'refuse' })],
    ['no answer', fakeShared({ mode: 'hang' })],
    ['another size', fakeShared({ files: new Map([['a'.repeat(64), bytes(100)]]) })],
  ])) {
    const { m, files } = sharedModel(weights);
    const { fetcher, log } = server(files);
    const store = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000, crossOriginStorage: cos, sharedLookupMs: 50 });
    const started = Date.now();
    await store.download(m);
    assert.ok(Date.now() - started < 2000, `${what}: the download does not wait long`);
    assert.equal(log.filter((l) => l.includes('model')).length, 3, `${what}: the weights from the network`);
    assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights, what);
    assert.equal(store.stats.shared.misses, 1, what);
  }
});

test('weights from the network are offered to the shared storage once, to every site, after the load', async () => {
  const weights = bytes(2500);
  const { m, files } = sharedModel(weights);
  const { fetcher } = server(files);
  const cos = fakeShared();
  const store = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000, crossOriginStorage: cos });
  await store.download(m);
  assert.equal(cos.written.size, 0, 'nothing is written while downloading');
  assert.equal(await store.share(m), true);
  assert.deepEqual(cos.calls.at(-1), { hash: m.files.weights.sha256, create: true, origins: '*' });
  assert.deepEqual(cos.written.get(m.files.weights.sha256), weights, 'the stored file, whole');
  assert.equal(await store.share(m), false, 'only once');
  assert.deepEqual(store.stats.shared, { hits: 0, misses: 1, written: 1, writeErrors: 0 });
  // A refused offer is not an error for the caller.
  const refusing = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000, crossOriginStorage: fakeShared({ mode: 'refuse' }) });
  await refusing.download(m);
  assert.equal(await refusing.share(m), false);
  assert.equal(refusing.stats.shared.writeErrors, 1);
});

test('no lookup when the weights are already here, and none without the API', async () => {
  const weights = bytes(2500);
  const { m, files } = sharedModel(weights);
  const { fetcher } = server(files);
  const caches = memoryCaches();
  const cos = fakeShared();
  await createStore({ fetcher, cacheStorage: /** @type {any} */ (caches), partBytes: 1000, crossOriginStorage: cos }).download(m);
  assert.equal(cos.calls.length, 1);
  // Another context with the same storage, whose marker went missing: the weights are all here.
  await (await caches.open('som-models-v1')).delete(`${m.files.weights.url}?som-complete=${m.files.weights.sha256}`);
  const again = createStore({ fetcher, cacheStorage: /** @type {any} */ (caches), partBytes: 1000, crossOriginStorage: cos });
  await again.download(m);
  assert.equal(cos.calls.length, 1, 'the lookup budget is not spent on weights already stored');
  const none = createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1000, crossOriginStorage: null });
  await none.download(m);
  assert.deepEqual(none.stats.shared, { hits: 0, misses: 0, written: 0, writeErrors: 0 });
  assert.equal(await none.share(m), false);
});
