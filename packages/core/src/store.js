// The local store of model files: Cache Storage, in the page or in the worker. What it gives the
// library (RFC-0001 §2.3): "available" means every file is here; a model unloaded for idleness or
// on pagehide comes back from here without the network; the download streams to disk (the file is
// never whole in memory) and reports its progress for the create() monitor.
// Integrity: the small files are checked by SHA-256 when read; the weights, block by block against
// their manifest, as they stream to the GPU (packages/engine, K-03). A file that fails is dropped.
// A stored file that stops arriving is opened again and resumed at the same byte (resumableBody).
// OPFS, resumable downloads and quota handling come with A-02.

/** @typedef {import('./catalog.js').CatalogModel} CatalogModel */
/** @typedef {import('./catalog.js').CatalogFile} CatalogFile */

/** @param {CatalogModel} m */
const filesOf = (m) => [m.files.config, ...(m.files.agentConfig ? [m.files.agentConfig] : []), m.files.tokenizer, m.files.tokenizerConfig, m.files.weights.manifest, m.files.weights];
// The "complete" marker of a model. A query, not a fragment: Cache Storage ignores fragments when it
// matches URLs, and a fragment here would overwrite the weights' own entry.
const marker = (/** @type {CatalogModel} */ m) => `${m.files.weights.url}${m.files.weights.url.includes('?') ? '&' : '?'}som-complete=${m.files.weights.sha256}`;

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

/** @param {ArrayBuffer | Uint8Array} bytes */
async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', /** @type {BufferSource} */ (bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {{ cacheName?: string, fetcher?: typeof fetch, cacheStorage?: CacheStorage, stallMs?: number }} [options]
 *   stallMs: how long a read of a stored file may go without a byte before it is resumed (10 s)
 */
export function createStore(options = {}) {
  const cacheName = options.cacheName ?? 'som-models-v1';
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  const storage = options.cacheStorage ?? /** @type {CacheStorage | undefined} */ (globalThis.caches);
  /** @type {Map<string, Promise<void>>} */
  const downloads = new Map();
  const open = () => /** @type {CacheStorage} */ (storage).open(cacheName);
  const stallMs = options.stallMs ?? 10_000;
  /** Diagnostics: reads of a stored file that stopped and were resumed. */
  const stats = { stalls: 0 };

  return {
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
        for (const f of files) {
          if (await present(cache, f.url)) {
            done += f.size;
            onProgress?.(done / total);
            continue;
          }
          const response = await fetcher(f.url);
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
      const stored = storage ? await (await open()).match(f.url) : undefined;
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

    /** Drops every file of a model (after an integrity failure). @param {CatalogModel} m */
    async forget(m) {
      if (!storage) return;
      const cache = await open();
      await Promise.all([marker(m), ...filesOf(m).map((f) => f.url)].map((u) => cache.delete(u)));
    },
  };
}
