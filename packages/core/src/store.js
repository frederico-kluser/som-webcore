// The local store of model files: Cache Storage, in the page or in the worker. What it gives the
// library (RFC-0001 §2.3): "available" means every file is here; a model unloaded for idleness or
// on pagehide comes back from here without the network; the download streams to disk (the file is
// never whole in memory) and reports its progress for the create() monitor.
// Integrity: the small files are checked by SHA-256 when read; the weights, block by block against
// their manifest, as they stream to the GPU (packages/engine, K-03). A file that fails is dropped.
// A stored file that stops arriving is opened again and resumed at the same byte (resumableBody).
// A file larger than PART_BYTES is stored in parts, each fetched with a byte range: Chromium on
// Android refuses one Cache Storage entry of Laya's size, and an interrupted download resumes from
// the parts it already has. OPFS and quota handling come with A-02.
// One download serves every site (A-11, ADR 0012): where the browser offers the Cross-Origin
// Storage (`navigator.crossOriginStorage`, a proposal; a polyfill extension today), the weights are
// looked up there by their SHA-256 before a download, and offered there after one. A lookup happens
// only when the weights are not stored here yet, so the browser's budget of cross-site lookups is
// spent once per model and site; a miss, a refusal (they look the same) or no answer in a short
// time is just the network, as always. The weights from there still pass the engine's block-by-block
// check against the manifest before the GPU, and the browser checks the hash of what is offered.

/** @typedef {import('./catalog.js').CatalogModel} CatalogModel */
/** @typedef {import('./catalog.js').CatalogFile} CatalogFile */

/** Every file of a model, the weights last (their manifest is read before them). @param {CatalogModel} m */
export const filesOf = (m) => [m.files.config, ...(m.files.agentConfig ? [m.files.agentConfig] : []), ...(m.files.decisionConfig ? [m.files.decisionConfig] : []), ...(m.files.readout ? [m.files.readout] : []), m.files.tokenizer, m.files.tokenizerConfig, m.files.weights.manifest, m.files.weights];
// The "complete" marker of a model. A query, not a fragment: Cache Storage ignores fragments when it
// matches URLs, and a fragment here would overwrite the weights' own entry.
const marker = (/** @type {CatalogModel} */ m) => `${m.files.weights.url}${m.files.weights.url.includes('?') ? '&' : '?'}som-complete=${m.files.weights.sha256}`;

/**
 * Files above this size are stored in parts of this size. Chromium 160 on Android (emulator,
 * 2026-12-01) stores a 300 MB Cache Storage entry but refuses one of 500 MB with "Cache.put()
 * encountered a network error", with 8.6 GB of quota free; Laya's weights are 842 MB.
 */
export const PART_BYTES = 128 * 1024 * 1024;

/** The key of part `i` of a file: a query, not a fragment (Cache Storage ignores fragments). @param {string} url @param {number} i */
const partUrl = (url, i) => `${url}${url.includes('?') ? '&' : '?'}som-part=${i}`;

/** Whether the store has the URL; the body of the match, never read, is released at once. @param {Cache} cache @param {string} url */
async function present(cache, url) {
  const response = await cache.match(url);
  response?.body?.cancel().catch(() => {});
  return !!response;
}

/**
 * A stored file's body that never hangs: when no byte arrives for `stallMs`, the read is given up,
 * the file is opened again and the stream goes on from the same byte (the bytes already delivered
 * are skipped). After `attempts` stalls in a row it fails with a TimeoutError. Chromium 160 on
 * Android (2026-11-30): in a context that had just downloaded and stored the weights, the third read
 * of the entry stopped for good at 6 MiB, while a new read of the same entry, opened then, went to the
 * end (docs/reports/harness-de-benchmark.md, section 4).
 * @param {Response} first the response to read
 * @param {() => Promise<Response | undefined>} reopen the same file again
 * @param {{ stallMs?: number, attempts?: number, onStall?: (at: number) => void }} [options]
 * @returns {ReadableStream<Uint8Array>}
 */
export function resumableBody(first, reopen, options = {}) {
  const stallMs = options.stallMs ?? 10_000;
  const attempts = options.attempts ?? 3;
  /** @type {ReadableStreamDefaultReader<Uint8Array> | null} */
  let reader = /** @type {ReadableStream<Uint8Array>} */ (first.body).getReader();
  let delivered = 0;
  let stalls = 0;
  /** @type {Uint8Array | null} */
  let carry = null;

  /** @template T @param {Promise<T>} promise @returns {Promise<T>} */
  const timed = (promise) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const stall = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`no data for ${stallMs} ms`), { name: 'TimeoutError' })), stallMs);
    });
    return /** @type {Promise<T>} */ (Promise.race([promise, stall]).finally(() => clearTimeout(timer)));
  };

  /** @param {number} offset */
  const reopenAt = async (offset) => {
    const response = await timed(reopen());
    if (!response?.body) throw new Error('the stored file is gone');
    const next = response.body.getReader();
    let skipped = 0;
    while (skipped < offset) {
      const { value, done } = await timed(next.read());
      if (done) throw new Error('the stored file is shorter on a second read');
      const take = Math.min(value.byteLength, offset - skipped);
      skipped += take;
      if (take < value.byteLength) carry = value.subarray(take);
    }
    return next;
  };

  return new ReadableStream({
    async pull(controller) {
      for (;;) {
        try {
          if (carry) {
            const chunk = carry;
            carry = null;
            delivered += chunk.byteLength;
            controller.enqueue(chunk);
            return;
          }
          if (!reader) {
            reader = await reopenAt(delivered);
            continue; // the rest of the chunk that crossed the offset goes first
          }
          const { value, done } = await timed(reader.read());
          if (done) {
            controller.close();
            return;
          }
          delivered += value.byteLength;
          stalls = 0;
          controller.enqueue(value);
          return;
        } catch (error) {
          if (/** @type {Error} */ (error)?.name !== 'TimeoutError' || stalls >= attempts) {
            controller.error(error);
            return;
          }
          stalls += 1;
          options.onStall?.(delivered);
          const stuck = reader;
          reader = null;
          try {
            stuck?.cancel().catch(() => {});
          } catch {
            /* already released */
          }
        }
      }
    },
    cancel(reason) {
      return reader?.cancel(reason);
    },
  });
}

/** The SHA-256 of some bytes, in lower-case hex. @param {ArrayBuffer | Uint8Array} bytes */
export async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', /** @type {BufferSource} */ (bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The bytes of `body` in consecutive pieces of the given sizes: a stream per piece, read in order
 * (each one is consumed before the next is asked for).
 * @param {ReadableStream<Uint8Array>} body
 */
export function splitter(body) {
  const reader = body.getReader();
  /** @type {Uint8Array | null} */
  let carry = null;
  return {
    /** The next `length` bytes as a stream. @param {number} length */
    next(length) {
      let left = length;
      return new ReadableStream({
        async pull(controller) {
          if (left === 0) {
            controller.close();
            return;
          }
          let chunk = carry;
          carry = null;
          if (!chunk) {
            const { value, done } = await reader.read();
            if (done) {
              controller.error(new Error(`the response ended ${left} bytes early`));
              return;
            }
            chunk = value;
          }
          if (chunk.byteLength > left) {
            carry = chunk.subarray(left);
            chunk = chunk.subarray(0, left);
          }
          left -= chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
    },
    cancel() {
      return reader.cancel().catch(() => {});
    },
  };
}

/**
 * The Cross-Origin Storage, as far as the store uses it.
 * @typedef {{ getFileHandle(hash: { algorithm: string, value: string }, options?: { create?: boolean, origins?: string | string[] }): Promise<{ getFile(): Promise<Blob>, createWritable(): Promise<WritableStream<Uint8Array>> }> }} CrossOriginStorage
 */

/**
 * The storage shared across sites (A-11), for either store: a lookup that never waits long and
 * never fails (a miss, a refusal, no answer in time or another size are all `null`), and an offer
 * that never throws. `stats` gets hits, misses, written and writeErrors.
 * @param {{ crossOriginStorage?: CrossOriginStorage | null, sharedLookupMs?: number }} options
 * @param {{ hits: number, misses: number, written: number, writeErrors: number }} stats
 */
export function createSharedStorage(options, stats) {
  const shared = options.crossOriginStorage === undefined
    ? /** @type {CrossOriginStorage | undefined} */ (/** @type {any} */ (globalThis.navigator)?.crossOriginStorage) ?? null
    : options.crossOriginStorage;
  const lookupMs = options.sharedLookupMs ?? 3000;
  const hashOf = (/** @type {CatalogFile} */ f) => ({ algorithm: 'SHA-256', value: f.sha256 });
  return {
    available: !!shared && typeof shared.getFileHandle === 'function',
    /** @param {CatalogFile} f @returns {Promise<Blob | null>} */
    async lookup(f) {
      if (!shared || typeof shared.getFileHandle !== 'function') return null;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      try {
        const handle = await Promise.race([
          shared.getFileHandle(hashOf(f)),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('no answer from the shared storage')), lookupMs);
          }),
        ]);
        const file = await /** @type {{ getFile(): Promise<Blob> }} */ (handle).getFile();
        if (file.size !== f.size) throw new Error('another size');
        stats.hits += 1;
        return file;
      } catch {
        stats.misses += 1;
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
    /**
     * Writes the file there for every site (`origins: '*'`); the browser hashes it when the stream
     * closes and keeps it only if it matches. Resolves to whether it was written.
     * @param {CatalogFile} f @param {() => Promise<ReadableStream<Uint8Array>>} read
     */
    async offer(f, read) {
      if (!shared) return false;
      try {
        const handle = await shared.getFileHandle(hashOf(f), { create: true, origins: '*' });
        const writable = await handle.createWritable();
        await (await read()).pipeTo(writable);
        stats.written += 1;
        return true;
      } catch {
        stats.writeErrors += 1;
        return false;
      }
    },
  };
}

/**
 * @param {{ cacheName?: string, fetcher?: typeof fetch, cacheStorage?: CacheStorage, stallMs?: number, partBytes?: number, crossOriginStorage?: CrossOriginStorage | null, sharedLookupMs?: number }} [options]
 *   stallMs: how long a read of a stored file may go without a byte before it is resumed (10 s);
 *   partBytes: the size of the parts a large file is stored in (PART_BYTES);
 *   crossOriginStorage: the storage shared across sites (default `navigator.crossOriginStorage`,
 *   where the browser has it; null turns it off); sharedLookupMs: how long a lookup there may take
 *   before the download goes to the network (3 s)
 */
export function createStore(options = {}) {
  const cacheName = options.cacheName ?? 'som-models-v1';
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  const storage = options.cacheStorage ?? /** @type {CacheStorage | undefined} */ (globalThis.caches);
  /** @type {Map<string, Promise<void>>} */
  const downloads = new Map();
  const open = () => /** @type {CacheStorage} */ (storage).open(cacheName);
  const stallMs = options.stallMs ?? 10_000;
  const partBytes = options.partBytes ?? PART_BYTES;
  /** How many parts a file is stored in (0: one entry). @param {CatalogFile} f */
  const partsOf = (f) => (f.size > partBytes ? Math.ceil(f.size / partBytes) : 0);
  /**
   * Diagnostics: reads of a stored file that stopped and were resumed; byte-range requests made; the
   * shared storage: weights found there, lookups that found nothing, weights offered there, offers
   * that failed.
   */
  const stats = { stalls: 0, ranges: 0, shared: { hits: 0, misses: 0, written: 0, writeErrors: 0 } };
  const sharedStorage = createSharedStorage(options, stats.shared);
  const shared = sharedStorage.available;
  const sharedFile = sharedStorage.lookup;
  /** Weights this context took from the network, still to be offered to the shared storage. @type {Set<string>} */
  const toShare = new Set();

  /**
   * Stores a large file in parts, each fetched with a byte range; the parts already stored are kept,
   * so an interrupted download resumes where it stopped. A server that answers a range with the
   * whole file (HTTP 200) is read once and split. With `from` (the file from the shared storage),
   * the parts come from it instead of the network.
   * @param {Cache} cache @param {CatalogFile} f @param {(bytes: number) => void} progress @param {Blob | null} [from]
   */
  const downloadParts = async (cache, f, progress, from = null) => {
    const parts = partsOf(f);
    /** @type {ReturnType<typeof splitter> | null} */
    let whole = null;
    try {
      for (let i = 0; i < parts; i += 1) {
        const key = partUrl(f.url, i);
        const start = i * partBytes;
        const length = Math.min(partBytes, f.size - start);
        const stored = await present(cache, key);
        let body;
        if (whole) {
          body = whole.next(length);
          if (stored) {
            await body.pipeTo(new WritableStream());
            progress(length);
            continue;
          }
        } else {
          if (stored) {
            progress(length);
            continue;
          }
          if (from) {
            body = /** @type {ReadableStream<Uint8Array>} */ (from.slice(start, start + length).stream());
          }
        }
        if (!body) {
          const response = await fetcher(f.url, { headers: { Range: `bytes=${start}-${start + length - 1}` } });
          stats.ranges += 1;
          if (response.status === 206) {
            const expected = `bytes ${start}-${start + length - 1}/${f.size}`;
            const got = response.headers.get('Content-Range');
            if (got && got !== expected) throw new Error(`download ${f.url}: Content-Range ${got}, expected ${expected}`);
            body = /** @type {ReadableStream<Uint8Array>} */ (response.body);
          } else if (response.ok && response.body) {
            whole = splitter(response.body);
            if (start > 0) await whole.next(start).pipeTo(new WritableStream());
            body = whole.next(length);
          } else {
            throw new Error(`download ${f.url}: HTTP ${response.status}`);
          }
        }
        let got = 0;
        const counted = body.pipeThrough(new TransformStream({
          transform(chunk, controller) {
            got += chunk.byteLength;
            progress(chunk.byteLength);
            controller.enqueue(chunk);
          },
        }));
        await cache.put(key, new Response(counted, { headers: { 'Content-Type': 'application/octet-stream', 'X-Som-Part': `${i}/${parts}` } }));
        if (got !== length) {
          await cache.delete(key);
          throw new Error(`download ${f.url}: part ${i} has ${got} bytes, expected ${length}`);
        }
      }
    } finally {
      await whole?.cancel();
    }
  };

  /** Whether every part of a file is stored. @param {Cache} cache @param {CatalogFile} f */
  const allPresent = async (cache, f) => {
    for (let i = 0; i < partsOf(f); i += 1) if (!(await present(cache, partUrl(f.url, i)))) return false;
    return true;
  };

  const store = {
    /** Whether files can be kept at all (Cache Storage exists in secure contexts). */
    persistent: !!storage,
    stats,

    /** Every file of the model is here. @param {CatalogModel} m */
    async has(m) {
      if (!storage) return false;
      return present(await open(), marker(m));
    },

    /** A download of this model is running in this context. @param {CatalogModel} m */
    downloading(m) {
      return downloads.has(m.tier);
    },

    /**
     * Downloads what is missing, streaming to the cache, and marks the model complete.
     * @param {CatalogModel} m
     * @param {(fraction: number) => void} [onProgress]
     */
    download(m, onProgress) {
      const running = downloads.get(m.tier);
      if (running) return running;
      const job = (async () => {
        if (!storage) return; // no store: every read goes to the network
        const cache = await open();
        const files = filesOf(m);
        const total = files.reduce((n, f) => n + f.size, 0);
        let done = 0;
        onProgress?.(0);
        // The weights from the storage shared across sites, when they are not here yet and it has them.
        const w = m.files.weights;
        const wMissing = partsOf(w) ? !(await allPresent(cache, w)) : !(await present(cache, w.url));
        const from = wMissing ? await sharedFile(w) : null;
        for (const f of files) {
          const source = f === w ? from : null;
          if (partsOf(f)) {
            await downloadParts(cache, f, (bytes) => {
              done += bytes;
              onProgress?.(Math.min(1, done / total));
            }, source);
            continue;
          }
          if (await present(cache, f.url)) {
            done += f.size;
            onProgress?.(done / total);
            continue;
          }
          const response = source ? new Response(source.stream()) : await fetcher(f.url);
          if (!response.ok || !response.body) throw new Error(`download ${f.url}: HTTP ${response.status}`);
          let got = 0;
          const counted = response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) {
              got += chunk.byteLength;
              onProgress?.(Math.min(1, (done + got) / total));
              controller.enqueue(chunk);
            },
          }));
          await cache.put(f.url, new Response(counted, { headers: { 'Content-Type': 'application/octet-stream', 'X-Som-Sha256': f.sha256 } }));
          if (got !== f.size) {
            await cache.delete(f.url);
            throw new Error(`download ${f.url}: ${got} bytes, the catalog says ${f.size}`);
          }
          done += f.size;
        }
        await cache.put(marker(m), new Response(JSON.stringify({ tier: m.tier, sha256: m.files.weights.sha256 })));
        // Weights that came from the network are offered to the shared storage once the model has loaded (share()).
        if (wMissing && !from && shared) toShare.add(w.sha256);
        onProgress?.(1);
      })();
      downloads.set(m.tier, job);
      job.then(() => downloads.delete(m.tier), () => downloads.delete(m.tier));
      return job;
    },

    /** A file's bytes, checked by SHA-256 (small files only). @param {CatalogFile} f */
    async bytes(f) {
      const response = (storage && (await (await open()).match(f.url))) || (await fetcher(f.url));
      if (!response.ok) throw new Error(`${f.url}: HTTP ${response.status}`);
      const data = new Uint8Array(await response.arrayBuffer());
      const got = await sha256(data);
      if (got !== f.sha256) {
        if (storage) await (await open()).delete(f.url);
        const error = new Error(`${f.url}: SHA-256 ${got}, the catalog says ${f.sha256}`);
        error.name = 'IntegrityError';
        throw error;
      }
      return data;
    },

    /**
     * A file as a byte stream (the weights: checked block by block by the engine). From the store, a
     * read that stops is resumed (resumableBody); from the network, as it comes.
     * @param {CatalogFile} f
     */
    async stream(f) {
      const parts = partsOf(f);
      if (parts && storage && (await present(await open(), partUrl(f.url, 0)))) {
        // The parts, one after the other, each read with resumableBody.
        let i = 0;
        /** @type {ReadableStreamDefaultReader<Uint8Array> | null} */
        let reader = null;
        return new ReadableStream({
          async pull(controller) {
            for (;;) {
              if (!reader) {
                if (i >= parts) {
                  controller.close();
                  return;
                }
                const key = partUrl(f.url, i);
                const first = await (await open()).match(key);
                if (!first?.body) {
                  controller.error(new Error(`${key}: a stored part is missing`));
                  return;
                }
                reader = resumableBody(first, async () => (await open()).match(key), {
                  stallMs,
                  onStall: () => {
                    stats.stalls += 1;
                  },
                }).getReader();
              }
              const { value, done } = await reader.read();
              if (done) {
                reader = null;
                i += 1;
                continue;
              }
              controller.enqueue(value);
              return;
            }
          },
          cancel(reason) {
            return reader?.cancel(reason);
          },
        });
      }
      const stored = !parts && storage ? await (await open()).match(f.url) : undefined;
      if (stored?.ok && stored.body) {
        return resumableBody(stored, async () => (await open()).match(f.url), {
          stallMs,
          onStall: () => {
            stats.stalls += 1;
          },
        });
      }
      const response = await fetcher(f.url);
      if (!response.ok || !response.body) throw new Error(`${f.url}: HTTP ${response.status}`);
      return response.body;
    },

    /**
     * Offers the weights this context downloaded to the storage shared across sites (`origins: '*'`),
     * so the next site that needs them finds them there. The browser hashes what is written and keeps
     * it only if it matches; a refusal or any error just leaves things as they were. Called after the
     * model has loaded, so it never delays a decision. Resolves to whether they were written.
     * @param {CatalogModel} m
     */
    async share(m) {
      const f = m.files.weights;
      if (!shared || !toShare.has(f.sha256)) return false;
      toShare.delete(f.sha256);
      return sharedStorage.offer(f, () => store.stream(f)); // closing it makes the browser check the hash
    },

    /**
     * A stored file as one Blob, its parts joined (the Cache Storage keeps the bytes on disk): for a
     * copy into the OPFS folder (opfs-store.js migrate). Null when it is not all here.
     * @param {CatalogFile} f
     * @returns {Promise<Blob | null>}
     */
    async blob(f) {
      if (!storage) return null;
      const cache = await open();
      const parts = partsOf(f);
      /** @type {Blob[]} */
      const pieces = [];
      for (const key of parts ? Array.from({ length: parts }, (_, i) => partUrl(f.url, i)) : [f.url]) {
        const response = await cache.match(key);
        if (!response) return null;
        pieces.push(await response.blob());
      }
      const whole = new Blob(pieces);
      return whole.size === f.size ? whole : null;
    },

    /** Drops every file of a model (after an integrity failure). @param {CatalogModel} m */
    async forget(m) {
      if (!storage) return;
      const cache = await open();
      const urls = filesOf(m).flatMap((f) => [f.url, ...Array.from({ length: partsOf(f) }, (_, i) => partUrl(f.url, i))]);
      await Promise.all([marker(m), ...urls].map((u) => cache.delete(u)));
    },
  };
  return store;
}
