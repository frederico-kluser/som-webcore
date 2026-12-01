// The OPFS store of A-02 (src/opfs-store.js), over an OPFS in memory: what the roadmap asks of the
// production store — a second visit without network for the weights, an interrupted download that
// resumes at the right byte, a corrupted block caught while downloading, a typed error when the quota
// does not fit, storage the browser cleared downloaded again without an error, no hang without OPFS,
// the models of the Cache Storage store of before still read, and the storage shared across sites.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { createModelStore, createOpfsStore } from '../src/opfs-store.js';
import { createStore } from '../src/store.js';

const bytes = (/** @type {number} */ n, seed = 0) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) % 251);
const hex = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest('hex');

/** @param {ReadableStream<Uint8Array>} stream */
async function readAll(stream) {
  /** @type {number[]} */
  const out = [];
  for await (const part of stream) out.push(...part);
  return Uint8Array.from(out);
}

/**
 * An OPFS in memory: a file exists, empty, from getFileHandle({ create: true }); a writable replaces
 * it on close and leaves it as it was on abort, like FileSystemWritableFileStream.
 * @param {{ quota?: number, usage?: number, refuse?: boolean }} [o]
 */
function memoryOpfs({ quota = 1e12, usage = 0, refuse = false } = {}) {
  /** @type {Map<string, Uint8Array>} */
  const files = new Map();
  const counts = { persist: 0, estimate: 0 };
  const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
  const dir = {
    async getFileHandle(/** @type {string} */ name, /** @type {{ create?: boolean }} */ { create = false } = {}) {
      if (!files.has(name)) {
        if (!create) throw notFound();
        files.set(name, new Uint8Array(0));
      }
      return {
        async getFile() {
          const data = files.get(name);
          if (!data) throw notFound();
          return new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (data)]);
        },
        async createWritable() {
          /** @type {number[]} */
          const chunks = [];
          return new WritableStream({
            write(/** @type {Uint8Array} */ chunk) {
              chunks.push(...chunk);
            },
            close() {
              files.set(name, Uint8Array.from(chunks));
            },
          });
        },
      };
    },
    async removeEntry(/** @type {string} */ name) {
      if (!files.delete(name)) throw notFound();
    },
  };
  return {
    files,
    counts,
    storage: /** @type {any} */ ({
      async getDirectory() {
        if (refuse) throw Object.assign(new Error('refused'), { name: 'SecurityError' });
        return { async getDirectoryHandle() { return dir; } };
      },
      async estimate() {
        counts.estimate += 1;
        return { quota, usage };
      },
      async persist() {
        counts.persist += 1;
        return true;
      },
    }),
  };
}

/** Cache Storage in memory (the store of before). */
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
          return data ? new Response(/** @type {Uint8Array<ArrayBuffer>} */ (data.slice())) : undefined;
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
 * A file server with byte ranges whose `failRange`-th range breaks after 10 bytes, once, and that can
 * flip one byte of the weights (`corrupt`: the offset) in every response.
 * @param {Map<string, Uint8Array>} files @param {{ failRange?: number, corrupt?: number | null }} [o]
 */
function server(files, { failRange = 0, corrupt = null } = {}) {
  let count = 0;
  const log = /** @type {string[]} */ ([]);
  const state = { corrupt };
  const fetcher = /** @type {typeof fetch} */ (async (url, init) => {
    const data = files.get(String(url));
    if (!data) return new Response('', { status: 404 });
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '');
    if (!range) {
      log.push(`${url} 200`);
      return new Response(/** @type {Uint8Array<ArrayBuffer>} */ (data.slice()));
    }
    count += 1;
    const [start, end] = [Number(range[1]), Number(range[2])];
    log.push(`${url} ${start}-${end}`);
    const slice = data.slice(start, end + 1);
    if (state.corrupt !== null && state.corrupt >= start && state.corrupt <= end) slice[state.corrupt - start] ^= 0x40;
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
  return { fetcher, log, state };
}

/** A model whose weights (`size` bytes) have a block manifest of 256-byte blocks, like the K-03 manifests. */
function model(size = 2500) {
  const weights = bytes(size, 3);
  const small = bytes(40);
  const blocks = [];
  for (let i = 0; i < weights.length; i += 256) blocks.push(hex(weights.subarray(i, i + 256)));
  const manifestBytes = new TextEncoder().encode(JSON.stringify({ size: weights.length, sha256: hex(weights), blockSize: 256, blocks }));
  const file = (/** @type {string} */ url, /** @type {Uint8Array} */ data) => ({ url, size: data.length, sha256: hex(data) });
  const files = new Map([
    ['https://m.test/config.json', small], ['https://m.test/tokenizer.json', small], ['https://m.test/tokenizer_config.json', small],
    ['https://m.test/weights.manifest.json', manifestBytes], ['https://m.test/model.safetensors', weights],
  ]);
  const m = /** @type {any} */ ({
    tier: 'laya-en/original',
    files: {
      config: file('https://m.test/config.json', small),
      tokenizer: file('https://m.test/tokenizer.json', small),
      tokenizerConfig: file('https://m.test/tokenizer_config.json', small),
      weights: { ...file('https://m.test/model.safetensors', weights), manifest: file('https://m.test/weights.manifest.json', manifestBytes) },
    },
  });
  return { m, files, weights };
}

/** An OPFS store over `opfs`, with a Cache Storage store of before behind it. */
const opfsStore = (/** @type {ReturnType<typeof memoryOpfs>} */ opfs, /** @type {typeof fetch} */ fetcher, extra = {}) =>
  createOpfsStore({ fetcher, storage: opfs.storage, partBytes: 1024, crossOriginStorage: null, legacy: createStore({ fetcher, cacheStorage: /** @type {any} */ (memoryCaches()), crossOriginStorage: null }), ...extra });

test('the weights are stored in parts, checked block by block, and the second visit needs no network for them', async () => {
  const { m, files, weights } = model();
  const { fetcher, log } = server(files);
  const opfs = memoryOpfs();
  const store = opfsStore(opfs, fetcher);
  assert.equal(await store.has(m), false);
  const progress = /** @type {number[]} */ ([]);
  await store.download(m, (f) => progress.push(f));
  assert.ok(await store.has(m));
  assert.deepEqual(log.filter((l) => l.includes('model')), ['https://m.test/model.safetensors 0-1023', 'https://m.test/model.safetensors 1024-2047', 'https://m.test/model.safetensors 2048-2499']);
  assert.equal(store.stats.blocksVerified, 10, 'every block of 256 bytes against the manifest');
  const sha = m.files.weights.sha256;
  assert.deepEqual([...opfs.files.keys()].filter((k) => k.startsWith(sha)).sort(), [`${sha}.0`, `${sha}.1`, `${sha}.2`], 'named by SHA-256, in parts');
  assert.equal(opfs.counts.persist, 1, 'persistent storage asked once');
  assert.equal(progress.at(-1), 1);
  for (let i = 1; i < progress.length; i += 1) assert.ok(progress[i] >= progress[i - 1], 'progress never goes back');
  // A second visit: a new store (a new page) over the same folder.
  const before = log.length;
  const again = opfsStore(opfs, fetcher);
  assert.ok(await again.has(m));
  await again.download(m);
  assert.deepEqual(await readAll(await again.stream(m.files.weights)), weights);
  assert.deepEqual(await again.bytes(m.files.config), bytes(40));
  assert.equal(log.length, before, 'no request at all on the second visit');
});

test('an interrupted download keeps the parts it finished and resumes at the first missing one', async () => {
  const { m, files, weights } = model();
  const { fetcher, log } = server(files, { failRange: 2 });
  const opfs = memoryOpfs();
  const store = opfsStore(opfs, fetcher);
  await assert.rejects(store.download(m), /network error/);
  const sha = m.files.weights.sha256;
  assert.ok(opfs.files.has(`${sha}.0`), 'the finished part stays');
  assert.ok(!opfs.files.has(`${sha}.1`), 'the broken part leaves nothing');
  await store.download(m);
  assert.deepEqual(log.filter((l) => l.includes('model')).slice(-2), ['https://m.test/model.safetensors 1024-2047', 'https://m.test/model.safetensors 2048-2499'], 'resumed at part 1');
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
});

test('a corrupted block is caught while downloading; nothing of its part is kept, and a new download completes', async () => {
  const { m, files, weights } = model();
  const { fetcher, state } = server(files, { corrupt: 1500 });
  const opfs = memoryOpfs();
  const store = opfsStore(opfs, fetcher);
  await assert.rejects(store.download(m), (e) => /** @type {Error} */ (e).name === 'IntegrityError' && /block 5/.test(/** @type {Error} */ (e).message));
  const sha = m.files.weights.sha256;
  assert.ok(opfs.files.has(`${sha}.0`) && !opfs.files.has(`${sha}.1`), 'the good part stays, the corrupted one does not');
  assert.equal(await store.has(m), false);
  state.corrupt = null;
  await store.download(m);
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
  // A stored small file that went bad is caught when read, and dropped.
  opfs.files.set(m.files.config.sha256, bytes(40, 9));
  await assert.rejects(store.bytes(m.files.config), (e) => /** @type {Error} */ (e).name === 'IntegrityError');
  assert.equal(await store.has(m), false, 'a model with a dropped file is downloaded again');
});

test('a model that does not fit the quota fails at once with a QuotaExceededError', async () => {
  const { m, files } = model();
  const { fetcher, log } = server(files);
  const opfs = memoryOpfs({ quota: 64 * 1024 * 1024 + 1000, usage: 0 });
  const store = opfsStore(opfs, fetcher);
  await assert.rejects(store.download(m), (e) => /** @type {Error} */ (e).name === 'QuotaExceededError');
  assert.equal(log.length, 0, 'before any request');
  const roomy = opfsStore(memoryOpfs({ quota: 1e9, usage: 0 }), fetcher);
  await roomy.download(m);
});

test('storage the browser cleared reads as "not here" and is downloaded again without an error', async () => {
  const { m, files, weights } = model();
  const { fetcher } = server(files);
  const opfs = memoryOpfs();
  const store = opfsStore(opfs, fetcher);
  await store.download(m);
  opfs.files.clear(); // Safari, after 7 days without interaction
  assert.equal(await store.has(m), false);
  await store.download(m);
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
});

test('without OPFS, or with OPFS refused, the Cache Storage store does it all, without a hang', async () => {
  const { m, files, weights } = model();
  const { fetcher } = server(files);
  const caches = memoryCaches();
  const plain = createModelStore({ fetcher, storage: /** @type {any} */ ({}), cacheStorage: /** @type {any} */ (caches), partBytes: 1024, crossOriginStorage: null });
  assert.equal(/** @type {any} */ (plain).stats.opfs, undefined, 'no OPFS: the Cache Storage store itself');
  await plain.download(m);
  assert.ok(await plain.has(m));
  const refused = createModelStore({ fetcher, storage: memoryOpfs({ refuse: true }).storage, cacheStorage: /** @type {any} */ (memoryCaches()), partBytes: 1024, crossOriginStorage: null });
  await refused.download(m);
  assert.ok(await refused.has(m));
  assert.equal(/** @type {any} */ (refused).stats.opfs, false);
  assert.deepEqual(await readAll(await refused.stream(m.files.weights)), weights);
});

test('a model an earlier version stored in Cache Storage is read from there, without a download', async () => {
  const { m, files, weights } = model();
  const { fetcher, log } = server(files);
  const caches = memoryCaches();
  await createStore({ fetcher, cacheStorage: /** @type {any} */ (caches), partBytes: 1024, crossOriginStorage: null }).download(m);
  const before = log.length;
  const store = createModelStore({ fetcher, storage: memoryOpfs().storage, cacheStorage: /** @type {any} */ (caches), partBytes: 1024, crossOriginStorage: null });
  assert.ok(await store.has(m));
  await store.download(m);
  assert.deepEqual(await readAll(await store.stream(m.files.weights)), weights);
  assert.deepEqual(await store.bytes(m.files.config), bytes(40));
  assert.equal(log.length, before, 'no request');
});

test('a model an earlier version stored in Cache Storage moves into the folder, checked, and then reads at any offset (C-07)', async () => {
  const { m, files, weights } = model();
  const { fetcher, log } = server(files);
  const caches = memoryCaches();
  await createStore({ fetcher, cacheStorage: /** @type {any} */ (caches), partBytes: 1024, crossOriginStorage: null }).download(m);
  const before = log.length;
  const store = /** @type {any} */ (createModelStore({ fetcher, storage: memoryOpfs().storage, cacheStorage: /** @type {any} */ (caches), partBytes: 1024, crossOriginStorage: null }));
  assert.equal(await store.reader(m.files.weights), null, 'in Cache Storage: no reader');
  assert.equal(await store.migrate(m), true, 'moved');
  assert.equal(log.length, before, 'from the local copy: no request');
  assert.equal(store.stats.migrated, 1);
  assert.ok(store.stats.blocksVerified > 0, 'the weights checked block by block on the way');
  const reader = await store.reader(m.files.weights);
  const into = new Uint8Array(400);
  await reader.read(2040, into);
  assert.deepEqual(into, weights.subarray(2040, 2440), 'read at any offset, from the folder');
  reader.close();
  assert.equal(await createStore({ fetcher, cacheStorage: /** @type {any} */ (caches), partBytes: 1024, crossOriginStorage: null }).has(m), false, 'the copy in Cache Storage is gone');
  assert.equal(await store.migrate(m), false, 'nothing left to move');
  assert.deepEqual(await store.bytes(m.files.config), bytes(40));
});

test('the weights from the storage shared across sites are checked block by block too, and the downloaded ones offered', async () => {
  const { m, files, weights } = model();
  const { fetcher, log } = server(files);
  const offered = /** @type {Map<string, Uint8Array>} */ (new Map());
  const shared = {
    async getFileHandle(/** @type {{ value: string }} */ hash, /** @type {{ create?: boolean }} */ o = {}) {
      if (o.create) {
        /** @type {number[]} */
        const chunks = [];
        return { async getFile() { throw new Error('not yet'); }, async createWritable() { return new WritableStream({ write(/** @type {Uint8Array} */ c) { chunks.push(...c); }, close() { offered.set(hash.value, Uint8Array.from(chunks)); } }); } };
      }
      if (hash.value !== m.files.weights.sha256 || !offered.has(hash.value)) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      return { async getFile() { return new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (offered.get(hash.value))]); }, async createWritable() { throw new Error('read only'); } };
    },
  };
  // Site A: from the network, then offered.
  const a = opfsStore(memoryOpfs(), fetcher, { crossOriginStorage: shared });
  await a.download(m);
  assert.equal(await a.share(m), true);
  assert.deepEqual(offered.get(m.files.weights.sha256), weights);
  // Site B: from the shared storage, every block checked, no request for the weights.
  const before = log.filter((l) => l.includes('model')).length;
  const b = opfsStore(memoryOpfs(), fetcher, { crossOriginStorage: shared });
  await b.download(m);
  assert.equal(log.filter((l) => l.includes('model')).length, before);
  assert.equal(b.stats.shared.hits, 1);
  assert.equal(b.stats.blocksVerified, 10);
  assert.deepEqual(await readAll(await b.stream(m.files.weights)), weights);
  // A shared copy that went bad is caught by the blocks, not used.
  offered.get(m.files.weights.sha256)?.fill(0, 600, 700);
  const c = opfsStore(memoryOpfs(), fetcher, { crossOriginStorage: shared });
  await assert.rejects(c.download(m), (e) => /** @type {Error} */ (e).name === 'IntegrityError');
});

test('reader(): random access to a stored file, across its parts (C-03)', async () => {
  const { m, files, weights } = model();
  const { fetcher } = server(files);
  const store = opfsStore(memoryOpfs(), fetcher);
  assert.equal(await store.reader(m.files.weights), null, 'nothing stored yet');
  await store.download(m);
  const reader = /** @type {NonNullable<Awaited<ReturnType<typeof store.reader>>>} */ (await store.reader(m.files.weights));
  for (const [offset, length] of [[0, 16], [1000, 48], [1024, 10], [2040, 400], [2490, 10]]) {
    const into = new Uint8Array(length);
    await reader.read(offset, into);
    assert.deepEqual(into, weights.subarray(offset, offset + length), `${length} bytes at ${offset}`);
  }
  reader.close();
});
