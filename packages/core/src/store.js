// The local store of model files: Cache Storage, in the page or in the worker. What it gives the
// library (RFC-0001 §2.3): "available" means every file is here; a model unloaded for idleness or
// on pagehide comes back from here without the network; the download streams to disk (the file is
// never whole in memory) and reports its progress for the create() monitor.
// Integrity: the small files are checked by SHA-256 when read; the weights, block by block against
// their manifest, as they stream to the GPU (packages/engine, K-03). A file that fails is dropped.
// OPFS, resumable downloads and quota handling come with A-02.

/** @typedef {import('./catalog.js').CatalogModel} CatalogModel */
/** @typedef {import('./catalog.js').CatalogFile} CatalogFile */

/** @param {CatalogModel} m */
const filesOf = (m) => [m.files.config, m.files.tokenizer, m.files.tokenizerConfig, m.files.weights.manifest, m.files.weights];
// The "complete" marker of a model. A query, not a fragment: Cache Storage ignores fragments when it
// matches URLs, and a fragment here would overwrite the weights' own entry.
const marker = (/** @type {CatalogModel} */ m) => `${m.files.weights.url}${m.files.weights.url.includes('?') ? '&' : '?'}som-complete=${m.files.weights.sha256}`;

/** @param {ArrayBuffer | Uint8Array} bytes */
async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', /** @type {BufferSource} */ (bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {{ cacheName?: string, fetcher?: typeof fetch, cacheStorage?: CacheStorage }} [options]
 */
export function createStore(options = {}) {
  const cacheName = options.cacheName ?? 'som-models-v1';
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  const storage = options.cacheStorage ?? /** @type {CacheStorage | undefined} */ (globalThis.caches);
  /** @type {Map<string, Promise<void>>} */
  const downloads = new Map();
  const open = () => /** @type {CacheStorage} */ (storage).open(cacheName);

  return {
    /** Whether files can be kept at all (Cache Storage exists in secure contexts). */
    persistent: !!storage,

    /** Every file of the model is here. @param {CatalogModel} m */
    async has(m) {
      if (!storage) return false;
      return !!(await (await open()).match(marker(m)));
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
          if (await cache.match(f.url)) {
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

    /** A file as a byte stream (the weights: checked block by block by the engine). @param {CatalogFile} f */
    async stream(f) {
      const response = (storage && (await (await open()).match(f.url))) || (await fetcher(f.url));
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
