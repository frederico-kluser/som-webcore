// The production store of model files (A-02): the Origin Private File System, in the page or in the
// worker. The same contract as the Cache Storage store (store.js) — `has`, `download`, `bytes`,
// `stream`, `share`, `forget` — with these properties:
//
// - Files are named by their SHA-256 (versioned by content: a new revision is a new name), in the
//   folder `som-models-v1`. A large file is kept in parts of PART_BYTES (`<sha256>.<i>`): a part is
//   written whole and committed when its stream closes, so an interrupted download keeps the parts it
//   finished and resumes, with a byte range, at the first missing one.
// - The weights are checked while they download: every block against the manifest (the same blocks
//   the engine checks again before the GPU, K-03). A block that does not match stops the download
//   with an IntegrityError and nothing of its part is kept. Small files are checked by SHA-256.
// - Before a download, the free quota is checked (navigator.storage.estimate): a model that does not
//   fit fails at once with a QuotaExceededError, instead of halfway; the first download asks for
//   persistent storage (navigator.storage.persist), best effort.
// - A model is here only if every file (every part) is here with its size, so storage the browser
//   cleared (Safari, after 7 days without interaction) just reads as "not here": the next create()
//   downloads again, without an error.
// - Models stored by an earlier version in Cache Storage are still read from there (`legacy`), and
//   where there is no OPFS (or the browser refuses it) everything goes to `legacy`: the network or
//   Cache Storage, never a hang.
// - The storage shared across sites (A-11) works as in store.js: the weights are looked up there
//   when they are missing, and offered there after a download from the network.
// The file is never whole in JavaScript memory: one block (4 MiB) at a time.

import { createSharedStorage, createStore, filesOf, PART_BYTES, sha256, splitter } from './store.js';

/** @typedef {import('./catalog.js').CatalogModel} CatalogModel */
/** @typedef {import('./catalog.js').CatalogFile} CatalogFile */
/** @typedef {ReturnType<typeof import('./store.js').createStore>} Store */

const FOLDER = 'som-models-v1';

/** An error with a DOMException-like name. @param {string} name @param {string} message */
const named = (name, message) => Object.assign(new Error(message), { name });

/**
 * @param {{ fetcher?: typeof fetch, storage?: StorageManager | null, partBytes?: number, legacy: Store, crossOriginStorage?: import('./store.js').CrossOriginStorage | null, sharedLookupMs?: number, quotaMargin?: number }} options
 *   storage: the StorageManager with OPFS (default `navigator.storage`); legacy: the Cache Storage store
 *   (its models are still read, and it takes over without OPFS); quotaMargin: bytes left free after a
 *   download (default 64 MiB)
 */
export function createOpfsStore(options) {
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  const storage = options.storage === undefined ? /** @type {StorageManager | undefined} */ (globalThis.navigator?.storage) ?? null : options.storage;
  const partBytes = options.partBytes ?? PART_BYTES;
  const legacy = options.legacy;
  const quotaMargin = options.quotaMargin ?? 64 * 1024 * 1024;
  /** Diagnostics, as in store.js, and the blocks checked while downloading. */
  const stats = { stalls: 0, ranges: 0, blocksVerified: 0, opfs: true, migrated: 0, shared: { hits: 0, misses: 0, written: 0, writeErrors: 0 } };
  const sharedStorage = createSharedStorage(options, stats.shared);
  /** @type {Map<string, Promise<void>>} */
  const downloads = new Map();
  /** @type {Set<string>} */
  const toShare = new Set();
  let persistAsked = false;

  /** @type {Promise<FileSystemDirectoryHandle | null> | null} */
  let folderPromise = null;
  /** The folder, or null where there is no OPFS or the browser refuses it (then `legacy` does it all). */
  const folder = () => {
    folderPromise ??= (async () => {
      try {
        if (!storage || typeof storage.getDirectory !== 'function') return null;
        return await (await storage.getDirectory()).getDirectoryHandle(FOLDER, { create: true });
      } catch {
        stats.opfs = false; // refused (Firefox in private browsing, for one): `legacy` does it all
        return null;
      }
    })();
    return folderPromise;
  };
  if (!storage || typeof storage.getDirectory !== 'function') stats.opfs = false;

  /** How many parts a file is kept in (0: one file). @param {CatalogFile} f */
  const partsOf = (f) => (f.size > partBytes ? Math.ceil(f.size / partBytes) : 0);
  /** The names of a file in the folder. @param {CatalogFile} f */
  const namesOf = (f) => (partsOf(f) ? Array.from({ length: partsOf(f) }, (_, i) => `${f.sha256}.${i}`) : [f.sha256]);
  /** The expected size of each name. @param {CatalogFile} f */
  const sizesOf = (f) => (partsOf(f) ? Array.from({ length: partsOf(f) }, (_, i) => Math.min(partBytes, f.size - i * partBytes)) : [f.size]);

  /** A stored file's size, or -1. @param {FileSystemDirectoryHandle} dir @param {string} name */
  const sizeOf = async (dir, name) => {
    try {
      return (await (await dir.getFileHandle(name)).getFile()).size;
    } catch {
      return -1;
    }
  };
  /** Whether every name of the file is here with its size. @param {FileSystemDirectoryHandle} dir @param {CatalogFile} f */
  const complete = async (dir, f) => {
    const names = namesOf(f);
    const sizes = sizesOf(f);
    for (let i = 0; i < names.length; i += 1) if ((await sizeOf(dir, names[i])) !== sizes[i]) return false;
    return true;
  };
  /** The bytes of a stored file, or null. @param {FileSystemDirectoryHandle} dir @param {string} name */
  const fileOf = async (dir, name) => {
    try {
      return await (await dir.getFileHandle(name)).getFile();
    } catch {
      return null;
    }
  };

  /**
   * Writes one name from a stream, whole or not at all: the writable commits on close and is
   * aborted on any error. With `blocks`, every block of `blockSize` bytes is checked against its
   * SHA-256 as it passes (the first block of this piece is `firstBlock`).
   * @param {FileSystemDirectoryHandle} dir @param {string} name @param {ReadableStream<Uint8Array>} body @param {number} length
   * @param {(bytes: number) => void} progress
   * @param {{ blocks: string[], blockSize: number, firstBlock: number } | null} check
   */
  const writeName = async (dir, name, body, length, progress, check) => {
    // Through a writer: a FileSystemWritableFileStream is a WritableStream, and close() commits it.
    const writer = /** @type {WritableStream<Uint8Array>} */ (await (await dir.getFileHandle(name, { create: true })).createWritable()).getWriter();
    const reader = body.getReader();
    const blockSize = check ? check.blockSize : Math.min(length, 4 * 1024 * 1024);
    let block = new Uint8Array(Math.min(blockSize, length));
    let fill = 0;
    let written = 0;
    let index = check ? check.firstBlock : 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (let at = 0; at < value.byteLength;) {
          if (written + fill >= length) throw new Error(`${name}: more than the ${length} bytes expected`);
          const n = Math.min(value.byteLength - at, block.length - fill);
          block.set(value.subarray(at, at + n), fill);
          fill += n;
          at += n;
          if (fill === block.length) {
            if (check) {
              const got = await sha256(block);
              if (got !== check.blocks[index]) throw named('IntegrityError', `${name}: block ${index} has SHA-256 ${got}, the manifest says ${check.blocks[index]}`);
              stats.blocksVerified += 1;
            }
            await writer.write(block);
            written += fill;
            progress(fill);
            index += 1;
            fill = 0;
            const left = length - written;
            if (left > 0 && left < block.length) block = new Uint8Array(left);
            else if (left > 0) block = new Uint8Array(block.length);
          }
        }
      }
      if (written !== length) throw new Error(`${name}: ${written} bytes, expected ${length}`);
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      await reader.cancel().catch(() => {});
      await dir.removeEntry(name).catch(() => {});
      throw error;
    }
  };

  /** The weights manifest of a model, from the folder (it is downloaded before the weights). @param {FileSystemDirectoryHandle} dir @param {CatalogModel} m */
  const manifestOf = async (dir, m) => {
    const file = await fileOf(dir, m.files.weights.manifest.sha256);
    if (!file) throw new Error('the weights manifest is not stored');
    const manifest = JSON.parse(await file.text());
    if (manifest.sha256 !== m.files.weights.sha256 || manifest.size !== m.files.weights.size) throw named('IntegrityError', 'the weights manifest does not match the catalog');
    if (partBytes % manifest.blockSize !== 0) throw new Error(`parts of ${partBytes} bytes do not hold whole blocks of ${manifest.blockSize}`);
    return manifest;
  };

  /**
   * The weights, part by part, each from a byte range (or from `from`, the file of the shared storage);
   * the parts already here are kept. A server that answers a range with the whole file is read once.
   * @param {FileSystemDirectoryHandle} dir @param {CatalogModel} m @param {(bytes: number) => void} progress @param {Blob | null} from
   */
  const downloadWeights = async (dir, m, progress, from) => {
    const f = m.files.weights;
    const manifest = await manifestOf(dir, m);
    const names = namesOf(f);
    const sizes = sizesOf(f);
    /** @type {ReturnType<typeof splitter> | null} */
    let whole = null;
    try {
      for (let i = 0; i < names.length; i += 1) {
        const start = i * partBytes;
        const length = sizes[i];
        const here = (await sizeOf(dir, names[i])) === length;
        if (whole) {
          const piece = whole.next(length);
          if (here) {
            await piece.pipeTo(new WritableStream());
            progress(length);
            continue;
          }
          await writeName(dir, names[i], piece, length, progress, { blocks: manifest.blocks, blockSize: manifest.blockSize, firstBlock: start / manifest.blockSize });
          continue;
        }
        if (here) {
          progress(length);
          continue;
        }
        /** @type {ReadableStream<Uint8Array>} */
        let body;
        if (from) {
          body = /** @type {ReadableStream<Uint8Array>} */ (from.slice(start, start + length).stream());
        } else {
          const ranged = names.length > 1;
          const response = await fetcher(f.url, ranged ? { headers: { Range: `bytes=${start}-${start + length - 1}` } } : undefined);
          if (ranged) stats.ranges += 1;
          if (response.status === 206) {
            const expected = `bytes ${start}-${start + length - 1}/${f.size}`;
            const got = response.headers.get('Content-Range');
            if (got && got !== expected) throw new Error(`download ${f.url}: Content-Range ${got}, expected ${expected}`);
            body = /** @type {ReadableStream<Uint8Array>} */ (response.body);
          } else if (response.ok && response.body) {
            if (!ranged) {
              body = response.body;
            } else {
              whole = splitter(response.body);
              if (start > 0) await whole.next(start).pipeTo(new WritableStream());
              body = whole.next(length);
            }
          } else {
            throw new Error(`download ${f.url}: HTTP ${response.status}`);
          }
        }
        await writeName(dir, names[i], body, length, progress, { blocks: manifest.blocks, blockSize: manifest.blockSize, firstBlock: start / manifest.blockSize });
      }
    } finally {
      await whole?.cancel();
    }
  };

  const store = {
    /** Whether files can be kept at all. */
    persistent: !!(storage && typeof storage.getDirectory === 'function') || legacy.persistent,
    stats,

    /** Every file of the model is here (or in the Cache Storage of an earlier version). @param {CatalogModel} m */
    async has(m) {
      const dir = await folder();
      if (dir) {
        let all = true;
        for (const f of filesOf(m)) {
          if (!(await complete(dir, f))) {
            all = false;
            break;
          }
        }
        if (all) return true;
      }
      return legacy.has(m);
    },

    /** A download of this model is running in this context. @param {CatalogModel} m */
    downloading(m) {
      return downloads.has(m.tier) || legacy.downloading(m);
    },

    /**
     * Downloads what is missing into the folder: the quota first, then every file, the weights
     * block by block against their manifest.
     * @param {CatalogModel} m
     * @param {(fraction: number) => void} [onProgress]
     */
    download(m, onProgress) {
      const running = downloads.get(m.tier);
      if (running) return running;
      const job = (async () => {
        const dir = await folder();
        if (!dir) {
          stats.opfs = false;
          await legacy.download(m, onProgress);
          return;
        }
        if (await legacy.has(m)) {
          onProgress?.(1); // an earlier version stored it in Cache Storage: it is read from there
          return;
        }
        const files = filesOf(m);
        /** @type {Map<CatalogFile, boolean>} */
        const missing = new Map();
        let needed = 0;
        for (const f of files) {
          const names = namesOf(f);
          const sizes = sizesOf(f);
          let lacking = false;
          for (let i = 0; i < names.length; i += 1) {
            if ((await sizeOf(dir, names[i])) !== sizes[i]) {
              needed += sizes[i];
              lacking = true;
            }
          }
          missing.set(f, lacking);
        }
        if (needed > 0 && typeof storage?.estimate === 'function') {
          const { quota, usage } = await storage.estimate().catch(() => ({ quota: undefined, usage: undefined }));
          if (quota !== undefined && usage !== undefined && quota - usage < needed + quotaMargin) {
            throw named('QuotaExceededError', `The model needs ${needed} bytes of storage; ${Math.max(0, quota - usage)} are free.`);
          }
        }
        if (needed > 0 && !persistAsked && typeof storage?.persist === 'function') {
          persistAsked = true;
          storage.persist().catch(() => false);
        }
        const total = files.reduce((n, f) => n + f.size, 0);
        let done = 0;
        const progress = (/** @type {number} */ bytes) => {
          done += bytes;
          onProgress?.(Math.min(1, done / total));
        };
        onProgress?.(0);
        const w = m.files.weights;
        const from = missing.get(w) ? await sharedStorage.lookup(w) : null;
        for (const f of files) {
          if (!missing.get(f)) {
            progress(f.size);
            continue;
          }
          if (f === w) {
            await downloadWeights(dir, m, progress, from);
            continue;
          }
          // A small file: from the network, whole, checked by SHA-256, then written.
          const response = await fetcher(f.url);
          if (!response.ok) throw new Error(`download ${f.url}: HTTP ${response.status}`);
          const data = new Uint8Array(await response.arrayBuffer());
          if (data.byteLength !== f.size) throw new Error(`download ${f.url}: ${data.byteLength} bytes, the catalog says ${f.size}`);
          const got = await sha256(data);
          if (got !== f.sha256) throw named('IntegrityError', `${f.url}: SHA-256 ${got}, the catalog says ${f.sha256}`);
          await writeName(dir, f.sha256, new Blob([data]).stream(), f.size, progress, null);
        }
        if (missing.get(w) && !from && sharedStorage.available) toShare.add(w.sha256);
        onProgress?.(1);
      })();
      downloads.set(m.tier, job);
      job.then(() => downloads.delete(m.tier), () => downloads.delete(m.tier));
      return job;
    },

    /**
     * A stored file as one Blob (its parts in the folder joined; or the Cache Storage's copy). Null when
     * it is not all here.
     * @param {CatalogFile} f
     * @returns {Promise<Blob | null>}
     */
    async blob(f) {
      const dir = await folder();
      if (dir && (await complete(dir, f))) {
        /** @type {Blob[]} */
        const parts = [];
        for (const name of namesOf(f)) parts.push(await (await dir.getFileHandle(name)).getFile());
        return new Blob(parts);
      }
      return /** @type {any} */ (legacy).blob ? /** @type {any} */ (legacy).blob(f) : null;
    },

    /**
     * Moves a model an earlier version stored in the Cache Storage into the folder: the same writes as
     * a download, the weights checked block by block against their manifest, from the local copy (no
     * network); then the copy in the Cache Storage is forgotten. In the folder, the stored file can be
     * read at any offset: the embedding rows (C-03) and the layers out of core (C-07) need that. False
     * when there is nothing to move, or the move failed (the copy stays where it was).
     * @param {CatalogModel} m
     */
    async migrate(m) {
      const dir = await folder();
      const legacyBlob = /** @type {any} */ (legacy).blob;
      if (!dir || typeof legacyBlob !== 'function') return false;
      /** @type {CatalogFile[]} */
      const lacking = [];
      for (const f of filesOf(m)) if (!(await complete(dir, f))) lacking.push(f);
      if (!lacking.length || !(await legacy.has(m))) return false;
      try {
        for (const f of lacking) {
          const from = await legacyBlob(f);
          if (!from) return false;
          if (f === m.files.weights) {
            await downloadWeights(dir, m, () => {}, from);
          } else {
            const data = new Uint8Array(await from.arrayBuffer());
            const got = await sha256(data);
            if (got !== f.sha256) throw named('IntegrityError', `${f.url}: SHA-256 ${got}, the catalog says ${f.sha256}`);
            await writeName(dir, f.sha256, new Blob([data]).stream(), f.size, () => {}, null);
          }
        }
      } catch {
        return false; // no room for the copy, or a part failed: the Cache Storage keeps serving it
      }
      await legacy.forget(m);
      stats.migrated += 1;
      return true;
    },

    /** A small file's bytes, checked by SHA-256: from the folder, the Cache Storage of before, or the network. @param {CatalogFile} f */
    async bytes(f) {
      const dir = await folder();
      const file = dir ? await fileOf(dir, f.sha256) : null;
      if (!file || file.size !== f.size) return legacy.bytes(f);
      const data = new Uint8Array(await file.arrayBuffer());
      const got = await sha256(data);
      if (got !== f.sha256) {
        await dir?.removeEntry(f.sha256).catch(() => {});
        throw named('IntegrityError', `${f.url}: SHA-256 ${got}, the catalog says ${f.sha256}`);
      }
      return data;
    },

    /**
     * A file as a byte stream: its parts one after the other from the folder (the engine checks the
     * weights block by block), or what `legacy` gives (Cache Storage of before, or the network).
     * @param {CatalogFile} f
     */
    async stream(f) {
      const dir = await folder();
      if (!dir || !(await complete(dir, f))) return legacy.stream(f);
      const names = namesOf(f);
      let i = 0;
      /** @type {ReadableStreamDefaultReader<Uint8Array> | null} */
      let reader = null;
      return new ReadableStream({
        async pull(controller) {
          for (;;) {
            if (!reader) {
              if (i >= names.length) {
                controller.close();
                return;
              }
              const file = await fileOf(dir, names[i]);
              if (!file) {
                controller.error(new Error(`${names[i]}: a stored part is missing`));
                return;
              }
              reader = /** @type {ReadableStream<Uint8Array>} */ (file.stream()).getReader();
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
    },

    /**
     * Random access to a stored file (C-03: the rows of an embedding table kept off the GPU), or null
     * when it is not in the folder. In a worker, a synchronous access handle per part (500 reads of
     * 1.5 kB in ~1.4 ms in Chrome); in the page, or when another tab holds the handle, Blob slices
     * (~0.4 ms a read). `close()` releases the handles.
     * @param {CatalogFile} f
     * @returns {Promise<{ read(offset: number, into: Uint8Array): Promise<void>, close(): void } | null>}
     */
    async reader(f) {
      const dir = await folder();
      if (!dir || !(await complete(dir, f))) return null;
      const names = namesOf(f);
      const sizes = sizesOf(f);
      const span = names.length > 1 ? partBytes : f.size;
      /** @type {Map<number, { sync?: any, file?: Blob }>} */
      const open = new Map();
      const part = async (/** @type {number} */ i) => {
        let h = open.get(i);
        if (!h) {
          const handle = /** @type {any} */ (await dir.getFileHandle(names[i]));
          if (typeof handle.createSyncAccessHandle === 'function') {
            try {
              h = { sync: await handle.createSyncAccessHandle() };
            } catch {
              h = undefined; // held by another tab: Blob slices
            }
          }
          h ??= { file: await handle.getFile() };
          open.set(i, h);
        }
        return h;
      };
      return {
        async read(offset, into) {
          for (let at = 0; at < into.length;) {
            const pos = offset + at;
            const i = Math.floor(pos / span);
            const local = pos - i * span;
            const n = Math.min(into.length - at, sizes[i] - local);
            const h = await part(i);
            if (h.sync) h.sync.read(into.subarray(at, at + n), { at: local });
            else into.set(new Uint8Array(await /** @type {Blob} */ (h.file).slice(local, local + n).arrayBuffer()), at);
            at += n;
          }
        },
        close() {
          for (const h of open.values()) h.sync?.close();
          open.clear();
        },
      };
    },

    /** Offers the weights downloaded here to the storage shared across sites (see store.js). @param {CatalogModel} m */
    async share(m) {
      const f = m.files.weights;
      if (!toShare.has(f.sha256)) return legacy.share(m);
      toShare.delete(f.sha256);
      return sharedStorage.offer(f, () => store.stream(f));
    },

    /** Drops every file of a model (after an integrity failure), here and in the Cache Storage of before. @param {CatalogModel} m */
    async forget(m) {
      const dir = await folder();
      if (dir) await Promise.all(filesOf(m).flatMap((f) => namesOf(f)).map((name) => dir.removeEntry(name).catch(() => {})));
      await legacy.forget(m);
    },
  };
  return store;
}

/**
 * The store the library uses: OPFS where the browser has it (with the Cache Storage store of earlier
 * versions behind it), the Cache Storage store otherwise.
 * @param {{ fetcher?: typeof fetch, storage?: StorageManager | null, cacheStorage?: CacheStorage, partBytes?: number, crossOriginStorage?: import('./store.js').CrossOriginStorage | null, sharedLookupMs?: number, stallMs?: number }} [options]
 */
export function createModelStore(options = {}) {
  const legacy = createStore(options);
  const storage = options.storage === undefined ? globalThis.navigator?.storage ?? null : options.storage;
  if (!storage || typeof storage.getDirectory !== 'function') return legacy;
  return createOpfsStore({ ...options, storage, legacy });
}
